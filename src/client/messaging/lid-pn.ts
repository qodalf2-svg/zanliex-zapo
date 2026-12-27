import type { WaAuthCredentials } from '@auth/types'
import type { WaGroupMetadata, WaGroupParticipant } from '@client/coordinators/WaGroupCoordinator'
import type { WaIncomingMessageEvent, WaIncomingMessageKey } from '@client/types'
import type { Logger } from '@infra/log/types'
import {
    CANONICAL_USER_JID_OPTIONS,
    isLidJid,
    isUserJid,
    parsePhoneJid,
    parseSignalAddressFromJid,
    toUserJid
} from '@protocol/jid'
import type { SignalUserJidPair } from '@signal/api/SignalDeviceSyncApi'
import type { WaContactStore, WaStoredContactRecord } from '@store/contracts/contact.store'
import type { WaDeviceListStore } from '@store/contracts/device-list.store'
import { setBoundedMapEntry } from '@util/collections'
import { toError } from '@util/primitives'

export const DEFAULT_LID_PN_MAX_CACHE_ENTRIES = 10_000

export type WaLidPnSource =
    | 'self'
    | 'input'
    | 'message_key'
    | 'cache'
    | 'contact'
    | 'device_list'
    | 'group'
    | 'usync'
    | 'none'

export type WaLidPnResolveStatus = 'resolved' | 'not_found' | 'server_error'

export interface WaLidPnPair {
    readonly lidJid: string | null
    readonly pnJid: string | null
    readonly phoneNumber: string | null
}

export interface WaResolvedLidPn extends WaLidPnPair {
    readonly input: string
    readonly source: WaLidPnSource
    readonly status: WaLidPnResolveStatus
    readonly cachedFrom?: WaLidPnSource
    readonly error?: Error
}

export interface WaOwnIdentityInput {
    readonly meJid?: string | null
    readonly meLid?: string | null
}

export interface WaUserJidTargetObject {
    readonly jid?: string | null
    readonly lid?: string | null
    readonly lidJid?: string | null
    readonly phoneNumber?: string | null
    readonly pnJid?: string | null
}

export type WaUserJidTarget =
    | string
    | WaIncomingMessageEvent
    | WaIncomingMessageKey
    | WaLidPnPair
    | WaUserJidTargetObject

export interface WaFindParticipantOptions {
    readonly altJids?: readonly string[]
    readonly knownPair?: WaLidPnPair | null
    readonly selfIdentity?: WaOwnIdentityInput | null
}

export interface WaGroupAdminStatus {
    readonly isAdmin: boolean
    readonly isSuperAdmin: boolean
    readonly isBotAdmin: boolean
    readonly isBotSuperAdmin: boolean
    readonly participant: WaGroupParticipant | null
    readonly botParticipant: WaGroupParticipant | null
    readonly admins: readonly WaGroupParticipant[]
    readonly metadata: WaGroupMetadata
}

export interface WaResolveLidPnOptions {
    readonly groupMetadata?: WaGroupMetadata | null
    readonly groupJid?: string | null
    /** Set `false` to skip network `usync` lookup on PN -> LID misses. Defaults to `true`. */
    readonly fetchFromServer?: boolean
    /** Set `true` to reject instead of returning `status: 'server_error'` when server lookups fail. */
    readonly throwOnServerError?: boolean
}

export interface WaLidPnResolverOptions {
    readonly contactStore?: WaContactStore
    readonly deviceListStore?: WaDeviceListStore
    readonly getCurrentCredentials?: () => WaAuthCredentials | null
    readonly resolveUserJidPair?: (userJid: string) => Promise<SignalUserJidPair>
    readonly queryGroupMetadata?: (groupJid: string) => Promise<WaGroupMetadata>
    readonly persistContact?: (record: WaStoredContactRecord) => void
    readonly logger?: Logger
    readonly maxCacheEntries?: number
}

export interface WaLidPnResolver {
    readonly resolveJid: (
        target: WaUserJidTarget,
        options?: WaResolveLidPnOptions
    ) => Promise<WaResolvedLidPn>
    readonly resolveJids: (
        targets: readonly WaUserJidTarget[],
        options?: WaResolveLidPnOptions
    ) => Promise<readonly WaResolvedLidPn[]>
    readonly resolvePn: (
        target: WaUserJidTarget,
        options?: WaResolveLidPnOptions
    ) => Promise<string | null>
    readonly resolvePhoneNumber: (
        target: WaUserJidTarget,
        options?: WaResolveLidPnOptions
    ) => Promise<string | null>
    readonly resolveLid: (
        target: WaUserJidTarget,
        options?: WaResolveLidPnOptions
    ) => Promise<string | null>
    readonly rememberPair: (lidJid: string, pnJid: string, source?: WaLidPnSource) => void
    readonly observeMessageEvent: (event: WaIncomingMessageEvent) => void
    readonly observeGroupMetadata: (metadata: WaGroupMetadata) => void
    readonly clear: () => void
}

function isPhoneFormattingOnly(input: string): boolean {
    let hasDigit = false
    for (let index = 0; index < input.length; index += 1) {
        const code = input.charCodeAt(index)
        if (code >= 48 && code <= 57) {
            hasDigit = true
            continue
        }
        if (
            code === 43 ||
            code === 45 ||
            code === 32 ||
            code === 40 ||
            code === 41 ||
            code === 46
        ) {
            continue
        }
        return false
    }
    return hasDigit
}

/**
 * Extracts raw phone digits from a phone-number JID (`@s.whatsapp.net` or
 * `@hosted`, with or without `:device`). Returns `null` for `@lid`, groups,
 * broadcasts, newsletters, or invalid JIDs so LIDs are never mistaken for phone
 * numbers.
 */
export function extractPhoneNumber(jid: string): string | null {
    const trimmed = jid.trim()
    if (!trimmed || !trimmed.includes('@')) {
        return null
    }
    let canonical: string
    try {
        canonical = toUserJid(trimmed, CANONICAL_USER_JID_OPTIONS)
    } catch {
        return null
    }
    if (!isUserJid(canonical)) {
        return null
    }
    try {
        const user = parseSignalAddressFromJid(canonical).user
        return user.length > 0 ? user : null
    } catch {
        return null
    }
}

/**
 * Normalizes a user JID (PN or LID, including `:device` and `@hosted` /
 * `@hosted.lid`) or raw phone number string into its canonical bare user JID
 * (`<digits>@s.whatsapp.net` or `<id>@lid`). Returns `null` for non-user JIDs
 * (groups, broadcasts, newsletters) or invalid inputs.
 */
export function normalizeUserJidInput(input: string): string | null {
    const trimmed = input.trim()
    if (trimmed.length === 0) {
        return null
    }
    if (trimmed.includes('@')) {
        let canonical: string
        try {
            canonical = toUserJid(trimmed, CANONICAL_USER_JID_OPTIONS)
        } catch {
            return null
        }
        return isLidJid(canonical) || isUserJid(canonical) ? canonical : null
    }
    if (!isPhoneFormattingOnly(trimmed)) {
        return null
    }
    try {
        return parsePhoneJid(trimmed)
    } catch {
        return null
    }
}

function toCanonicalLid(value: string | null | undefined): string | null {
    if (!value) return null
    const normalized = normalizeUserJidInput(value)
    return normalized && isLidJid(normalized) ? normalized : null
}

function toCanonicalPn(value: string | null | undefined): string | null {
    if (!value) return null
    const normalized = normalizeUserJidInput(value)
    return normalized && isUserJid(normalized) ? normalized : null
}

function buildResolved(
    input: string,
    lidJid: string | null,
    pnJid: string | null,
    source: WaLidPnSource,
    extra?: {
        readonly status?: WaLidPnResolveStatus
        readonly cachedFrom?: WaLidPnSource
        readonly error?: Error
    }
): WaResolvedLidPn {
    const status: WaLidPnResolveStatus =
        extra?.status ??
        (lidJid && pnJid ? 'resolved' : extra?.error ? 'server_error' : 'not_found')
    return {
        input,
        lidJid,
        pnJid,
        phoneNumber: pnJid ? extractPhoneNumber(pnJid) : null,
        source,
        status,
        ...(extra?.cachedFrom ? { cachedFrom: extra.cachedFrom } : {}),
        ...(extra?.error ? { error: extra.error } : {})
    }
}

function isIncomingMessageEvent(value: unknown): value is WaIncomingMessageEvent {
    return (
        typeof value === 'object' &&
        value !== null &&
        'key' in value &&
        typeof (value as { readonly key?: unknown }).key === 'object' &&
        (value as { readonly key?: unknown }).key !== null
    )
}

function isIncomingMessageKey(value: unknown): value is WaIncomingMessageKey {
    return (
        typeof value === 'object' &&
        value !== null &&
        'remoteJid' in value &&
        'isGroup' in value &&
        typeof (value as { readonly isGroup?: unknown }).isGroup === 'boolean'
    )
}

function classifyCandidates(candidates: readonly (string | null | undefined)[]): {
    readonly firstRaw: string
    readonly lidJid: string | null
    readonly pnJid: string | null
} {
    let firstRaw = ''
    let lidJid: string | null = null
    let pnJid: string | null = null
    for (let index = 0; index < candidates.length; index += 1) {
        const raw = candidates[index]
        if (!raw) continue
        if (!firstRaw) {
            firstRaw = raw
        }
        const normalized = normalizeUserJidInput(raw)
        if (!normalized) continue
        if (!lidJid && isLidJid(normalized)) {
            lidJid = normalized
        } else if (!pnJid && isUserJid(normalized)) {
            pnJid = normalized
        }
    }
    return { firstRaw, lidJid, pnJid }
}

/**
 * Checks whether two user JIDs or phone numbers refer to the same WhatsApp
 * account, normalizing `:device` suffixes, hosted servers, raw phone numbers,
 * and an optional LID <-> PN pair.
 */
export function areSameUserJids(
    left: string,
    right: string,
    knownPair?: WaLidPnPair | null
): boolean {
    const normLeft = normalizeUserJidInput(left)
    const normRight = normalizeUserJidInput(right)
    if (!normLeft || !normRight) {
        return false
    }
    if (normLeft === normRight) {
        return true
    }
    if (!knownPair) {
        return false
    }
    const pairLid = toCanonicalLid(knownPair.lidJid)
    const pairPn = toCanonicalPn(knownPair.pnJid ?? knownPair.phoneNumber)
    if (!pairLid || !pairPn) {
        return false
    }
    return (
        (normLeft === pairLid && normRight === pairPn) ||
        (normLeft === pairPn && normRight === pairLid)
    )
}

/**
 * Extracts sender LID/PN identity synchronously from an incoming message event
 * or key (`participant`/`participantAlt` in groups, `remoteJid`/`remoteJidAlt`
 * in 1:1 chats, and `selfIdentity` on self-authored messages).
 */
export function resolveLidPnFromMessageKey(
    input: WaIncomingMessageEvent | WaIncomingMessageKey,
    selfIdentity?: WaOwnIdentityInput | null
): WaResolvedLidPn {
    const event = isIncomingMessageEvent(input) ? input : null
    const key: WaIncomingMessageKey = isIncomingMessageEvent(input) ? input.key : input
    const rawAttrs = event?.rawNode?.attrs

    const candidates: (string | null | undefined)[] = []
    if (key.isGroup || key.isBroadcast) {
        candidates.push(
            key.participant,
            key.participantAlt,
            rawAttrs?.participant,
            rawAttrs?.participant_pn,
            rawAttrs?.participant_lid
        )
        if (key.fromMe && selfIdentity) {
            candidates.push(selfIdentity.meLid, selfIdentity.meJid)
        }
    } else if (key.fromMe) {
        // In 1:1 chats remoteJid is the peer, not the author; never attribute it to self.
        if (rawAttrs?.from) {
            candidates.push(rawAttrs.from)
        }
        if (selfIdentity) {
            candidates.push(selfIdentity.meLid, selfIdentity.meJid)
        }
    } else {
        candidates.push(key.remoteJid, key.remoteJidAlt, rawAttrs?.sender_pn, rawAttrs?.sender_lid)
    }

    const { firstRaw, lidJid, pnJid } = classifyCandidates(candidates)
    const resolvedInput = firstRaw || key.participant || key.remoteJid || ''
    if (!lidJid && !pnJid) {
        return buildResolved(resolvedInput, null, null, 'none')
    }
    const source: WaLidPnSource =
        key.fromMe && selfIdentity && !key.participant && !rawAttrs?.from ? 'self' : 'message_key'
    return buildResolved(resolvedInput, lidJid, pnJid, source)
}

function extractTargetCandidates(
    target: WaUserJidTarget,
    options?: WaFindParticipantOptions
): { readonly input: string; readonly lidJid: string | null; readonly pnJid: string | null } {
    if (typeof target === 'string') {
        const base = classifyCandidates([target, ...(options?.altJids ?? [])])
        return applyKnownPair(target, base.lidJid, base.pnJid, options?.knownPair)
    }
    if (isIncomingMessageEvent(target) || isIncomingMessageKey(target)) {
        const fromKey = resolveLidPnFromMessageKey(target, options?.selfIdentity)
        const base = classifyCandidates([
            fromKey.lidJid,
            fromKey.pnJid,
            ...(options?.altJids ?? [])
        ])
        return applyKnownPair(fromKey.input, base.lidJid, base.pnJid, options?.knownPair)
    }
    const obj = target as WaUserJidTargetObject
    const rawCandidates = [
        obj.jid,
        obj.lid,
        obj.lidJid,
        obj.pnJid,
        obj.phoneNumber,
        ...(options?.altJids ?? [])
    ]
    const base = classifyCandidates(rawCandidates)
    return applyKnownPair(base.firstRaw, base.lidJid, base.pnJid, options?.knownPair)
}

function applyKnownPair(
    input: string,
    lidJid: string | null,
    pnJid: string | null,
    knownPair?: WaLidPnPair | null
): { readonly input: string; readonly lidJid: string | null; readonly pnJid: string | null } {
    if (!knownPair || (lidJid && pnJid)) {
        return { input, lidJid, pnJid }
    }
    const pairLid = toCanonicalLid(knownPair.lidJid)
    const pairPn = toCanonicalPn(knownPair.pnJid ?? knownPair.phoneNumber)
    if (!pairLid || !pairPn) {
        return { input, lidJid, pnJid }
    }
    if (lidJid && lidJid === pairLid && !pnJid) {
        return { input, lidJid, pnJid: pairPn }
    }
    if (pnJid && pnJid === pairPn && !lidJid) {
        return { input, lidJid: pairLid, pnJid }
    }
    return { input, lidJid, pnJid }
}

function extractParticipantPair(participant: WaGroupParticipant): {
    readonly lidJid: string | null
    readonly pnJid: string | null
} {
    const { lidJid, pnJid } = classifyCandidates([
        participant.jid,
        participant.lid,
        participant.phoneNumber
    ])
    return { lidJid, pnJid }
}

function participantMatches(
    participant: WaGroupParticipant,
    lidJid: string | null,
    pnJid: string | null,
    extraSet: ReadonlySet<string> | null
): boolean {
    const pPair = extractParticipantPair(participant)
    if (lidJid && pPair.lidJid === lidJid) return true
    if (pnJid && pPair.pnJid === pnJid) return true
    if (extraSet && extraSet.size > 0) {
        if (pPair.lidJid && extraSet.has(pPair.lidJid)) return true
        if (pPair.pnJid && extraSet.has(pPair.pnJid)) return true
    }
    return false
}

function buildExtraCandidateSet(altJids?: readonly string[]): ReadonlySet<string> | null {
    if (!altJids || altJids.length === 0) return null
    const set = new Set<string>()
    for (let index = 0; index < altJids.length; index += 1) {
        const normalized = normalizeUserJidInput(altJids[index])
        if (normalized) set.add(normalized)
    }
    return set.size > 0 ? set : null
}

/**
 * Finds a participant in `metadata.participants` matching by LID, phone-number
 * JID, device JID, raw phone number, or an incoming message event/key.
 */
export function findGroupParticipant(
    metadata: WaGroupMetadata,
    target: WaUserJidTarget,
    options?: WaFindParticipantOptions
): WaGroupParticipant | null {
    const { lidJid, pnJid } = extractTargetCandidates(target, options)
    const extraSet = buildExtraCandidateSet(options?.altJids)
    if (!lidJid && !pnJid && !extraSet) {
        return null
    }
    const participants = metadata.participants
    for (let index = 0; index < participants.length; index += 1) {
        if (participantMatches(participants[index], lidJid, pnJid, extraSet)) {
            return participants[index]
        }
    }
    return null
}

/**
 * Resolves a user's LID <-> PN pair synchronously from a group metadata
 * snapshot's participant list.
 */
export function resolveLidPnFromGroupMetadata(
    metadata: WaGroupMetadata,
    target: WaUserJidTarget,
    options?: WaFindParticipantOptions
): WaResolvedLidPn {
    const extracted = extractTargetCandidates(target, options)
    const participant = findGroupParticipant(metadata, target, options)
    if (!participant) {
        if (!extracted.lidJid && !extracted.pnJid) {
            return buildResolved(extracted.input, null, null, 'none')
        }
        return buildResolved(extracted.input, extracted.lidJid, extracted.pnJid, 'input')
    }
    const pPair = extractParticipantPair(participant)
    const lidJid = extracted.lidJid ?? pPair.lidJid
    const pnJid = extracted.pnJid ?? pPair.pnJid
    const resolvedFromGroup =
        (pPair.lidJid !== null && extracted.lidJid === null) ||
        (pPair.pnJid !== null && extracted.pnJid === null)
    return buildResolved(extracted.input, lidJid, pnJid, resolvedFromGroup ? 'group' : 'input')
}

/** Returns every admin and superadmin participant in `metadata`. */
export function getGroupAdmins(metadata: WaGroupMetadata): readonly WaGroupParticipant[] {
    const admins: WaGroupParticipant[] = []
    const participants = metadata.participants
    for (let index = 0; index < participants.length; index += 1) {
        if (participants[index].isAdmin) {
            admins.push(participants[index])
        }
    }
    return admins
}

/** Returns `true` when `target` is an admin or superadmin in `metadata`. */
export function isGroupAdmin(
    metadata: WaGroupMetadata,
    target: WaUserJidTarget,
    options?: WaFindParticipantOptions
): boolean {
    return findGroupParticipant(metadata, target, options)?.isAdmin === true
}

/** Returns `true` when `target` is a superadmin (group creator) in `metadata`. */
export function isGroupSuperAdmin(
    metadata: WaGroupMetadata,
    target: WaUserJidTarget,
    options?: WaFindParticipantOptions
): boolean {
    return findGroupParticipant(metadata, target, options)?.isSuperAdmin === true
}

/**
 * Returns `true` when the bot account (`meJid` or `meLid`) is an admin or
 * superadmin in `metadata`, regardless of whether the group uses LID or PN
 * addressing.
 */
export function isGroupBotAdmin(metadata: WaGroupMetadata, identity: WaOwnIdentityInput): boolean {
    const bot = findBotParticipant(metadata, identity)
    return bot?.isAdmin === true
}

function findBotParticipant(
    metadata: WaGroupMetadata,
    identity: WaOwnIdentityInput | null | undefined,
    extraBotPair?: WaLidPnPair | null
): WaGroupParticipant | null {
    if (!identity && !extraBotPair) return null
    const lidJid = toCanonicalLid(identity?.meLid) ?? toCanonicalLid(extraBotPair?.lidJid)
    const pnJid =
        toCanonicalPn(identity?.meJid) ??
        toCanonicalPn(extraBotPair?.pnJid ?? extraBotPair?.phoneNumber)
    if (!lidJid && !pnJid) return null
    const participants = metadata.participants
    for (let index = 0; index < participants.length; index += 1) {
        if (participantMatches(participants[index], lidJid, pnJid, null)) {
            return participants[index]
        }
    }
    return null
}

/**
 * Computes sender admin status, bot admin status, matched participant entries,
 * and the admin list from `metadata` in a single pass.
 */
export function getGroupAdminStatus(
    metadata: WaGroupMetadata,
    identity: WaOwnIdentityInput | null | undefined,
    target?: WaUserJidTarget,
    options?: WaFindParticipantOptions & { readonly botPair?: WaLidPnPair | null }
): WaGroupAdminStatus {
    const targetInfo =
        target !== undefined
            ? extractTargetCandidates(target, {
                  ...options,
                  selfIdentity: options?.selfIdentity ?? identity
              })
            : null
    const targetExtraSet = buildExtraCandidateSet(options?.altJids)

    const botLid = toCanonicalLid(identity?.meLid) ?? toCanonicalLid(options?.botPair?.lidJid)
    const botPn =
        toCanonicalPn(identity?.meJid) ??
        toCanonicalPn(options?.botPair?.pnJid ?? options?.botPair?.phoneNumber)

    const admins: WaGroupParticipant[] = []
    let participant: WaGroupParticipant | null = null
    let botParticipant: WaGroupParticipant | null = null

    const participants = metadata.participants
    for (let index = 0; index < participants.length; index += 1) {
        const entry = participants[index]
        if (entry.isAdmin) {
            admins.push(entry)
        }
        if (
            participant === null &&
            targetInfo !== null &&
            (targetInfo.lidJid || targetInfo.pnJid || targetExtraSet) &&
            participantMatches(entry, targetInfo.lidJid, targetInfo.pnJid, targetExtraSet)
        ) {
            participant = entry
        }
        if (
            botParticipant === null &&
            (botLid || botPn) &&
            participantMatches(entry, botLid, botPn, null)
        ) {
            botParticipant = entry
        }
    }

    return {
        isAdmin: participant?.isAdmin === true,
        isSuperAdmin: participant?.isSuperAdmin === true,
        isBotAdmin: botParticipant?.isAdmin === true,
        isBotSuperAdmin: botParticipant?.isSuperAdmin === true,
        participant,
        botParticipant,
        admins,
        metadata
    }
}

function extractContactPair(record: WaStoredContactRecord | null): {
    readonly lidJid: string | null
    readonly pnJid: string | null
} {
    if (!record) return { lidJid: null, pnJid: null }
    const { lidJid, pnJid } = classifyCandidates([record.jid, record.lid, record.phoneNumber])
    return { lidJid, pnJid }
}

/**
 * Builds a client-backed bidirectional LID <-> PN resolver with a bounded
 * in-memory cache, persistent contact/device-list store lookups, group
 * metadata inspection, and optional `usync` fallback for PN -> LID.
 */
export function createLidPnResolver(options: WaLidPnResolverOptions = {}): WaLidPnResolver {
    const {
        contactStore,
        deviceListStore,
        getCurrentCredentials,
        resolveUserJidPair,
        queryGroupMetadata,
        persistContact,
        logger
    } = options
    const maxCacheEntries =
        options.maxCacheEntries && options.maxCacheEntries > 0
            ? Math.floor(options.maxCacheEntries)
            : DEFAULT_LID_PN_MAX_CACHE_ENTRIES

    interface CachedMappingEntry {
        readonly jid: string
        readonly origin: WaLidPnSource
    }

    const lidToPn = new Map<string, CachedMappingEntry>()
    const pnToLid = new Map<string, CachedMappingEntry>()

    const storeInCache = (lidJid: string, pnJid: string, origin: WaLidPnSource): void => {
        const prevPn = lidToPn.get(lidJid)
        if (prevPn && prevPn.jid !== pnJid && pnToLid.get(prevPn.jid)?.jid === lidJid) {
            pnToLid.delete(prevPn.jid)
        }
        const prevLid = pnToLid.get(pnJid)
        if (prevLid && prevLid.jid !== lidJid && lidToPn.get(prevLid.jid)?.jid === pnJid) {
            lidToPn.delete(prevLid.jid)
        }
        setBoundedMapEntry(
            lidToPn,
            lidJid,
            { jid: pnJid, origin },
            maxCacheEntries,
            (evictedLid, evictedEntry) => {
                if (pnToLid.get(evictedEntry.jid)?.jid === evictedLid) {
                    pnToLid.delete(evictedEntry.jid)
                }
            }
        )
        setBoundedMapEntry(
            pnToLid,
            pnJid,
            { jid: lidJid, origin },
            maxCacheEntries,
            (evictedPn, evictedEntry) => {
                if (lidToPn.get(evictedEntry.jid)?.jid === evictedPn) {
                    lidToPn.delete(evictedEntry.jid)
                }
            }
        )
    }

    const rememberPair = (
        lidInput: string,
        pnInput: string,
        origin: WaLidPnSource = 'input',
        persist = false
    ): void => {
        const lidJid = toCanonicalLid(lidInput)
        const pnJid = toCanonicalPn(pnInput)
        if (!lidJid || !pnJid) return
        const alreadyKnown =
            lidToPn.get(lidJid)?.jid === pnJid && pnToLid.get(pnJid)?.jid === lidJid
        storeInCache(lidJid, pnJid, origin)
        if (persist && !alreadyKnown && persistContact) {
            persistContact({
                jid: lidJid,
                lid: lidJid,
                phoneNumber: pnJid,
                lastUpdatedMs: Date.now()
            })
        }
    }

    const observeGroupMetadata = (metadata: WaGroupMetadata): void => {
        const participants = metadata.participants
        for (let index = 0; index < participants.length; index += 1) {
            const pair = extractParticipantPair(participants[index])
            if (pair.lidJid && pair.pnJid) {
                rememberPair(pair.lidJid, pair.pnJid, 'group', true)
            }
        }
    }

    const observeMessageEvent = (event: WaIncomingMessageEvent): void => {
        const resolved = resolveLidPnFromMessageKey(event, getCurrentCredentials?.())
        if (resolved.lidJid && resolved.pnJid) {
            rememberPair(resolved.lidJid, resolved.pnJid, resolved.source, false)
        }
    }

    const lookupSelf = (
        lidJid: string | null,
        pnJid: string | null
    ): { readonly lidJid: string; readonly pnJid: string } | null => {
        const creds = getCurrentCredentials?.()
        if (!creds) return null
        const meLid = toCanonicalLid(creds.meLid)
        const mePn = toCanonicalPn(creds.meJid)
        if (!meLid || !mePn) return null
        if ((lidJid && lidJid === meLid) || (pnJid && pnJid === mePn)) {
            return { lidJid: meLid, pnJid: mePn }
        }
        return null
    }

    const lookupContactStore = async (
        lidJid: string | null,
        pnJid: string | null
    ): Promise<{ readonly lidJid: string | null; readonly pnJid: string | null }> => {
        if (!contactStore) return { lidJid: null, pnJid: null }
        try {
            if (lidJid) {
                const pair = extractContactPair(await contactStore.getByJid(lidJid))
                if (pair.pnJid) {
                    return { lidJid, pnJid: pair.pnJid }
                }
            }
            if (pnJid) {
                const byJid = extractContactPair(await contactStore.getByJid(pnJid))
                if (byJid.lidJid) {
                    return { lidJid: byJid.lidJid, pnJid }
                }
                const byPn = extractContactPair(await contactStore.getByPhoneNumber(pnJid))
                if (byPn.lidJid) {
                    return { lidJid: byPn.lidJid, pnJid }
                }
            }
        } catch (error) {
            logger?.debug('lid-pn contact store lookup failed', {
                lidJid,
                pnJid,
                message: toError(error).message
            })
        }
        return { lidJid: null, pnJid: null }
    }

    const lookupDeviceListStore = async (
        lidJid: string | null,
        pnJid: string | null
    ): Promise<{ readonly lidJid: string | null; readonly pnJid: string | null }> => {
        if (!deviceListStore) return { lidJid: null, pnJid: null }
        const queryJid = lidJid ?? pnJid
        if (!queryJid) return { lidJid: null, pnJid: null }
        try {
            const snapshot = await deviceListStore.findByAnyUserJid(queryJid)
            if (!snapshot) return { lidJid: null, pnJid: null }
            const pair = classifyCandidates([snapshot.userJid, snapshot.altUserJid])
            return { lidJid: pair.lidJid, pnJid: pair.pnJid }
        } catch (error) {
            logger?.debug('lid-pn device-list lookup failed', {
                queryJid,
                message: toError(error).message
            })
        }
        return { lidJid: null, pnJid: null }
    }

    interface GroupMetadataLoadResult {
        readonly metadata: WaGroupMetadata | null
        readonly error?: Error
    }

    const resolveSingle = async (
        target: WaUserJidTarget,
        resolveOptions: WaResolveLidPnOptions | undefined,
        getGroupMetadataLazy: () => Promise<GroupMetadataLoadResult>
    ): Promise<WaResolvedLidPn> => {
        const selfIdentity = getCurrentCredentials?.() ?? null
        const initial = extractTargetCandidates(target, { selfIdentity })
        const { input, lidJid, pnJid } = initial

        if (!lidJid && !pnJid) {
            return buildResolved(input, null, null, 'none')
        }

        if (lidJid && pnJid) {
            const source: WaLidPnSource =
                isIncomingMessageEvent(target) || isIncomingMessageKey(target)
                    ? 'message_key'
                    : 'input'
            rememberPair(lidJid, pnJid, source, false)
            return buildResolved(input, lidJid, pnJid, source)
        }

        const selfMatch = lookupSelf(lidJid, pnJid)
        if (selfMatch) {
            return buildResolved(input, selfMatch.lidJid, selfMatch.pnJid, 'self')
        }

        if (lidJid) {
            const cachedPn = lidToPn.get(lidJid)
            if (cachedPn) {
                return buildResolved(input, lidJid, cachedPn.jid, 'cache', {
                    cachedFrom: cachedPn.origin
                })
            }
        } else if (pnJid) {
            const cachedLid = pnToLid.get(pnJid)
            if (cachedLid) {
                return buildResolved(input, cachedLid.jid, pnJid, 'cache', {
                    cachedFrom: cachedLid.origin
                })
            }
        }

        if (resolveOptions?.groupMetadata) {
            observeGroupMetadata(resolveOptions.groupMetadata)
            const fromMeta = resolveLidPnFromGroupMetadata(resolveOptions.groupMetadata, target, {
                selfIdentity
            })
            if (fromMeta.lidJid && fromMeta.pnJid) {
                return buildResolved(input, fromMeta.lidJid, fromMeta.pnJid, 'group')
            }
        }

        const fromContact = await lookupContactStore(lidJid, pnJid)
        if (fromContact.lidJid && fromContact.pnJid) {
            rememberPair(fromContact.lidJid, fromContact.pnJid, 'contact', false)
            return buildResolved(input, fromContact.lidJid, fromContact.pnJid, 'contact')
        }

        const fromDeviceList = await lookupDeviceListStore(lidJid, pnJid)
        if (fromDeviceList.lidJid && fromDeviceList.pnJid) {
            rememberPair(fromDeviceList.lidJid, fromDeviceList.pnJid, 'device_list', false)
            return buildResolved(input, fromDeviceList.lidJid, fromDeviceList.pnJid, 'device_list')
        }

        let serverError: Error | undefined

        if (resolveOptions?.groupJid && !resolveOptions.groupMetadata) {
            const groupLoad = await getGroupMetadataLazy()
            if (groupLoad.error) {
                serverError = groupLoad.error
            }
            if (groupLoad.metadata) {
                const fromFetched = resolveLidPnFromGroupMetadata(groupLoad.metadata, target, {
                    selfIdentity
                })
                if (fromFetched.lidJid && fromFetched.pnJid) {
                    return buildResolved(input, fromFetched.lidJid, fromFetched.pnJid, 'group')
                }
            }
        }

        if (pnJid && !lidJid && resolveOptions?.fetchFromServer !== false && resolveUserJidPair) {
            try {
                const pair = await resolveUserJidPair(pnJid)
                const resolvedLid = toCanonicalLid(pair.lidJid)
                const resolvedPn = toCanonicalPn(pair.pnJid) ?? pnJid
                if (resolvedLid) {
                    rememberPair(resolvedLid, resolvedPn, 'usync', true)
                    return buildResolved(input, resolvedLid, resolvedPn, 'usync')
                }
            } catch (error) {
                serverError = toError(error)
                logger?.debug('lid-pn usync resolution failed', {
                    pnJid,
                    message: serverError.message
                })
            }
        }

        if (serverError && resolveOptions?.throwOnServerError) {
            throw serverError
        }

        const fallbackSource: WaLidPnSource =
            isIncomingMessageEvent(target) || isIncomingMessageKey(target) ? 'message_key' : 'input'
        return buildResolved(input, lidJid, pnJid, fallbackSource, {
            status: serverError ? 'server_error' : 'not_found',
            error: serverError
        })
    }

    const createLazyGroupLoader = (
        resolveOptions?: WaResolveLidPnOptions
    ): (() => Promise<GroupMetadataLoadResult>) => {
        let pending: Promise<GroupMetadataLoadResult> | null = null
        return () => {
            if (!resolveOptions?.groupJid || !queryGroupMetadata) {
                return Promise.resolve({ metadata: null })
            }
            if (!pending) {
                const groupJid = resolveOptions.groupJid
                pending = queryGroupMetadata(groupJid)
                    .then((metadata) => {
                        observeGroupMetadata(metadata)
                        return { metadata }
                    })
                    .catch((error) => {
                        const err = toError(error)
                        logger?.debug('lid-pn group metadata lookup failed', {
                            groupJid,
                            message: err.message
                        })
                        return { metadata: null, error: err }
                    })
            }
            return pending
        }
    }

    const resolveJid = (
        target: WaUserJidTarget,
        resolveOptions?: WaResolveLidPnOptions
    ): Promise<WaResolvedLidPn> =>
        resolveSingle(target, resolveOptions, createLazyGroupLoader(resolveOptions))

    const resolveJids = (
        targets: readonly WaUserJidTarget[],
        resolveOptions?: WaResolveLidPnOptions
    ): Promise<readonly WaResolvedLidPn[]> => {
        if (targets.length === 0) return Promise.resolve([])
        const loader = createLazyGroupLoader(resolveOptions)
        return Promise.all(targets.map((target) => resolveSingle(target, resolveOptions, loader)))
    }

    return {
        resolveJid,
        resolveJids,
        resolvePn: async (target, resolveOptions) =>
            (await resolveJid(target, resolveOptions)).pnJid,
        resolvePhoneNumber: async (target, resolveOptions) =>
            (await resolveJid(target, resolveOptions)).phoneNumber,
        resolveLid: async (target, resolveOptions) =>
            (await resolveJid(target, resolveOptions)).lidJid,
        rememberPair: (lidJid, pnJid, source = 'input') =>
            rememberPair(lidJid, pnJid, source, false),
        observeMessageEvent,
        observeGroupMetadata,
        clear: () => {
            lidToPn.clear()
            pnToLid.clear()
        }
    }
}
