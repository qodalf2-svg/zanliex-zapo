import { sha256 } from '@crypto'
import type { WaDecodedAddon } from '@message/crypto/addon-crypto'
import { unwrapMessage } from '@message/encode/content'
import type { WaIncomingMessageLike, WaMessageKeyLike } from '@message/kinds/serializer'
import type { Proto } from '@proto'
import { bytesToHex, TEXT_ENCODER } from '@util/bytes'

export type WaPollCreationVersion = 'v1' | 'v2' | 'v3' | 'v5'

export interface WaExtractedPollCreation {
    readonly name: string
    readonly options: readonly string[]
    readonly selectableCount: number
    readonly version: WaPollCreationVersion
}

export interface WaPollVoteAddonEventLike {
    readonly key: WaMessageKeyLike
    readonly kind: string
    readonly targetMessageId: string
    readonly decrypted: WaDecodedAddon
    readonly timestampSeconds?: number
}

export type WaPollOptionsSource =
    | readonly string[]
    | Proto.IMessage
    | WaIncomingMessageLike
    | WaExtractedPollCreation

export interface WaParsedPollVote {
    readonly pollMessageId: string
    readonly chatJid: string
    readonly voterJid: string
    readonly fromMe: boolean
    readonly isGroup: boolean
    readonly selectedHashes: readonly string[]
    readonly selectedOptions: readonly string[]
    readonly unresolvedHashes: readonly string[]
    readonly isCleared: boolean
    readonly timestampMs: number
}

export interface WaPollOptionTally {
    readonly name: string
    readonly count: number
    readonly voters: readonly string[]
}

export interface WaPollTally {
    readonly pollMessageId: string
    readonly name: string | null
    readonly totalVoters: number
    readonly totalVotes: number
    readonly options: readonly WaPollOptionTally[]
    readonly votesByVoter: Readonly<Record<string, readonly string[]>>
}

export interface WaPollVoteRecordResult {
    readonly vote: WaParsedPollVote
    readonly tally: WaPollTally
}

export interface WaPollVoteTrackerOptions {
    readonly maxPolls?: number
}

export interface WaPollVoteTracker {
    readonly registerPoll: (
        pollMessageId: string,
        sourceOrName: string | Proto.IMessage | WaIncomingMessageLike | WaExtractedPollCreation,
        options?: readonly string[]
    ) => WaPollTally | null
    readonly recordVote: (event: WaPollVoteAddonEventLike) => WaPollVoteRecordResult | null
    readonly getTally: (pollMessageId: string) => WaPollTally | null
    readonly deletePoll: (pollMessageId: string) => boolean
    readonly clear: () => void
    readonly size: number
}

interface InternalPollEntry {
    name: string | null
    options: string[]
    readonly votesByVoter: Map<string, readonly string[]>
}

const DEFAULT_MAX_POLLS = 200

export function hashPollOptionName(optionName: string): string {
    return bytesToHex(sha256(TEXT_ENCODER.encode(optionName)))
}

function isExtractedPollCreation(value: unknown): value is WaExtractedPollCreation {
    if (!value || typeof value !== 'object') return false
    const candidate = value as Record<string, unknown>
    return (
        typeof candidate.name === 'string' &&
        Array.isArray(candidate.options) &&
        typeof candidate.version === 'string'
    )
}

function isIncomingMessageLike(value: unknown): value is WaIncomingMessageLike {
    return Boolean(value && typeof value === 'object' && 'key' in value)
}

export function extractPollCreation(
    input: Proto.IMessage | WaIncomingMessageLike | null | undefined
): WaExtractedPollCreation | null {
    if (!input) return null
    const rawMessage = isIncomingMessageLike(input) ? input.message : input
    if (!rawMessage) return null

    const unwrapped = unwrapMessage(rawMessage)
    const variants: readonly (readonly [
        WaPollCreationVersion,
        Proto.Message.IPollCreationMessage | null | undefined
    ])[] = [
        ['v3', unwrapped.pollCreationMessageV3],
        ['v2', unwrapped.pollCreationMessageV2],
        ['v5', unwrapped.pollCreationMessageV5],
        ['v1', unwrapped.pollCreationMessage]
    ]

    for (const [version, poll] of variants) {
        if (!poll) continue
        const options: string[] = []
        for (const opt of poll.options ?? []) {
            if (typeof opt.optionName === 'string' && opt.optionName.length > 0) {
                options.push(opt.optionName)
            }
        }
        return {
            name: poll.name ?? '',
            options,
            selectableCount: poll.selectableOptionsCount ?? 0,
            version
        }
    }

    return null
}

function resolveOptionNameList(
    source: WaPollOptionsSource | null | undefined
): readonly string[] | null {
    if (!source) return null
    if (Array.isArray(source)) {
        return source
    }
    if (isExtractedPollCreation(source)) {
        return source.options
    }
    return extractPollCreation(source as Proto.IMessage | WaIncomingMessageLike)?.options ?? null
}

export function parsePollVote(
    event: WaPollVoteAddonEventLike,
    pollOptions?: WaPollOptionsSource | null
): WaParsedPollVote | null {
    if (event.kind !== 'poll_vote' || event.decrypted.kind !== 'poll_vote') {
        return null
    }

    const rawHashes = event.decrypted.pollVote.selectedOptions ?? []
    const selectedHashes = rawHashes.map((entry) => bytesToHex(entry))
    const preResolved = event.decrypted.selectedOptionNames
    const selectedOptions: string[] = []
    const unresolvedHashes: string[] = []

    if (preResolved && preResolved.length === selectedHashes.length) {
        selectedOptions.push(...preResolved)
    } else {
        const optionList = resolveOptionNameList(pollOptions)
        const hashMap = new Map<string, string>()
        if (optionList) {
            for (const name of optionList) {
                hashMap.set(hashPollOptionName(name), name)
            }
        }
        for (const hash of selectedHashes) {
            const name = hashMap.get(hash)
            if (name !== undefined) {
                selectedOptions.push(name)
            } else {
                unresolvedHashes.push(hash)
            }
        }
    }

    const voterJid = event.key.participant ?? event.key.remoteJid
    const timestampMs =
        event.timestampSeconds !== undefined ? event.timestampSeconds * 1000 : Date.now()

    return {
        pollMessageId: event.targetMessageId,
        chatJid: event.key.remoteJid,
        voterJid,
        fromMe: event.key.fromMe,
        isGroup: event.key.isGroup,
        selectedHashes,
        selectedOptions,
        unresolvedHashes,
        isCleared: selectedHashes.length === 0,
        timestampMs
    }
}

function buildPollTally(pollMessageId: string, entry: InternalPollEntry): WaPollTally {
    const orderedOptions = new Map<string, string[]>()
    for (const optionName of entry.options) {
        if (!orderedOptions.has(optionName)) {
            orderedOptions.set(optionName, [])
        }
    }

    const votesByVoter: Record<string, readonly string[]> = {}
    let totalVotes = 0

    for (const [voterJid, choices] of entry.votesByVoter.entries()) {
        votesByVoter[voterJid] = choices
        for (const choice of choices) {
            let voters = orderedOptions.get(choice)
            if (!voters) {
                voters = []
                orderedOptions.set(choice, voters)
            }
            voters.push(voterJid)
            totalVotes += 1
        }
    }

    const options: WaPollOptionTally[] = []
    for (const [name, voters] of orderedOptions.entries()) {
        options.push({
            name,
            count: voters.length,
            voters
        })
    }

    return {
        pollMessageId,
        name: entry.name,
        totalVoters: entry.votesByVoter.size,
        totalVotes,
        options,
        votesByVoter
    }
}

export function createPollVoteTracker(options: WaPollVoteTrackerOptions = {}): WaPollVoteTracker {
    const maxPolls = Math.max(1, options.maxPolls ?? DEFAULT_MAX_POLLS)
    const polls = new Map<string, InternalPollEntry>()

    const touch = (pollMessageId: string, entry: InternalPollEntry): void => {
        polls.delete(pollMessageId)
        polls.set(pollMessageId, entry)
        while (polls.size > maxPolls) {
            const oldestKey = polls.keys().next().value
            if (oldestKey === undefined) break
            polls.delete(oldestKey)
        }
    }

    const getOrCreate = (pollMessageId: string): InternalPollEntry => {
        const existing = polls.get(pollMessageId)
        if (existing) {
            touch(pollMessageId, existing)
            return existing
        }
        const created: InternalPollEntry = {
            name: null,
            options: [],
            votesByVoter: new Map()
        }
        touch(pollMessageId, created)
        return created
    }

    return {
        registerPoll: (pollMessageId, sourceOrName, explicitOptions) => {
            if (!pollMessageId) return null
            let name: string | null = null
            let resolvedOptions: readonly string[] = []

            if (typeof sourceOrName === 'string') {
                name = sourceOrName
                resolvedOptions = explicitOptions ?? []
            } else if (isExtractedPollCreation(sourceOrName)) {
                name = sourceOrName.name
                resolvedOptions = sourceOrName.options
            } else {
                const extracted = extractPollCreation(sourceOrName)
                if (!extracted) return null
                name = extracted.name
                resolvedOptions = extracted.options
            }

            const entry = getOrCreate(pollMessageId)
            entry.name = name
            entry.options = [...resolvedOptions]
            return buildPollTally(pollMessageId, entry)
        },

        recordVote: (event) => {
            const existing = polls.get(event.targetMessageId)
            const vote = parsePollVote(event, existing?.options ?? null)
            if (!vote) return null

            const entry = getOrCreate(vote.pollMessageId)
            if (vote.isCleared) {
                entry.votesByVoter.delete(vote.voterJid)
            } else {
                const chosen =
                    vote.selectedOptions.length > 0 ? vote.selectedOptions : vote.selectedHashes
                entry.votesByVoter.set(vote.voterJid, [...chosen])
            }

            return {
                vote,
                tally: buildPollTally(vote.pollMessageId, entry)
            }
        },

        getTally: (pollMessageId) => {
            const entry = polls.get(pollMessageId)
            return entry ? buildPollTally(pollMessageId, entry) : null
        },

        deletePoll: (pollMessageId) => polls.delete(pollMessageId),

        clear: () => {
            polls.clear()
        },

        get size(): number {
            return polls.size
        }
    }
}
