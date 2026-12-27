import type { WaIncomingMessageEvent } from '@client/types'
import { CANONICAL_USER_JID_OPTIONS, isLidJid, isUserJid, toUserJid } from '@protocol/jid'

export interface WaInboundGuardOptions {
    readonly dedupTtlMs?: number
    readonly userCooldownMs?: number
    readonly groupCooldownMs?: number
    readonly maxDedupEntries?: number
    readonly maxCooldownEntries?: number
    readonly now?: () => number
}

export type WaInboundDecision = 'allow' | 'duplicate' | 'user_cooldown' | 'group_cooldown'

export interface WaInboundGuardStats {
    readonly duplicates: number
    readonly userLimited: number
    readonly groupLimited: number
    readonly dedupEntries: number
    readonly userEntries: number
    readonly groupEntries: number
}

export interface WaInboundGuard {
    readonly check: (event: WaIncomingMessageEvent) => WaInboundDecision
    readonly stats: () => WaInboundGuardStats
    readonly clear: () => void
}

interface Entry {
    readonly key: string
    readonly alternate?: string
    readonly until: number
}

class ExpiryRing {
    private readonly slots: Entry[] = []
    private readonly index = new Map<string, Entry>()
    private cursor = 0

    public constructor(
        private readonly capacity: number,
        private readonly ttlMs: number
    ) {}

    public get size(): number {
        return this.slots.length
    }

    public has(key: string, alternate: string | undefined, now: number): boolean {
        const entry = this.index.get(key)
        if (entry && entry.until > now) return true
        const other = alternate && this.index.get(alternate)
        return !!other && other.until > now
    }

    public add(key: string, alternate: string | undefined, now: number): void {
        const old = this.slots[this.cursor]
        if (old) {
            if (this.index.get(old.key) === old) this.index.delete(old.key)
            if (old.alternate && this.index.get(old.alternate) === old) {
                this.index.delete(old.alternate)
            }
        }
        const entry = { key, alternate, until: now + this.ttlMs }
        this.slots[this.cursor] = entry
        this.index.set(key, entry)
        if (alternate) this.index.set(alternate, entry)
        this.cursor = (this.cursor + 1) % this.capacity
    }

    public clear(): void {
        this.index.clear()
        this.slots.length = 0
        this.cursor = 0
    }
}

function validateInteger(name: string, value: number, min: number): void {
    if (!Number.isSafeInteger(value) || value < min) {
        throw new RangeError(`${name} must be an integer >= ${min}`)
    }
}

function normalizeJid(jid: string): string {
    try {
        return toUserJid(jid, CANONICAL_USER_JID_OPTIONS)
    } catch {
        return jid
    }
}

function alternateJid(sender: string, other?: string): string | undefined {
    if (!other) return undefined
    const alt = normalizeJid(other)
    if ((isLidJid(sender) && isUserJid(alt)) || (isUserJid(sender) && isLidJid(alt))) {
        return alt
    }
    return undefined
}

export function createInboundGuard(options: WaInboundGuardOptions = {}): WaInboundGuard {
    const {
        dedupTtlMs = 120_000,
        userCooldownMs = 0,
        groupCooldownMs = 0,
        maxDedupEntries = 2_048,
        maxCooldownEntries = 512,
        now = () => performance.now()
    } = options
    validateInteger('dedupTtlMs', dedupTtlMs, 0)
    validateInteger('userCooldownMs', userCooldownMs, 0)
    validateInteger('groupCooldownMs', groupCooldownMs, 0)
    validateInteger('maxDedupEntries', maxDedupEntries, 1)
    validateInteger('maxCooldownEntries', maxCooldownEntries, 1)

    const seen = dedupTtlMs ? new ExpiryRing(maxDedupEntries, dedupTtlMs) : null
    const users = userCooldownMs ? new ExpiryRing(maxCooldownEntries, userCooldownMs) : null
    const groups = groupCooldownMs ? new ExpiryRing(maxCooldownEntries, groupCooldownMs) : null
    let duplicates = 0
    let userLimited = 0
    let groupLimited = 0

    function check(event: WaIncomingMessageEvent): WaInboundDecision {
        const { key, message } = event
        if (
            !message ||
            message.protocolMessage ||
            key.fromMe ||
            key.isBroadcast ||
            key.isNewsletter ||
            !key.remoteJid ||
            event.rawNode.attrs.category === 'peer'
        ) {
            return 'allow'
        }

        const group = key.isGroup ? key.remoteJid : undefined
        const author = group ? key.participant : key.remoteJid
        if (!author) return 'allow'
        const sender = normalizeJid(author)
        const alt = alternateJid(sender, group ? key.participantAlt : key.remoteJidAlt)
        const time = now()

        if (seen && key.id) {
            const id = JSON.stringify([group, sender, key.id])
            const altId = alt && JSON.stringify([group, alt, key.id])
            if (seen.has(id, altId, time)) {
                duplicates++
                return 'duplicate'
            }
            seen.add(id, altId, time)
        }
        if (users?.has(sender, alt, time)) {
            userLimited++
            return 'user_cooldown'
        }
        if (group && groups?.has(group, undefined, time)) {
            groupLimited++
            return 'group_cooldown'
        }

        users?.add(sender, alt, time)
        if (group) groups?.add(group, undefined, time)
        return 'allow'
    }

    return {
        check,
        stats: () => ({
            duplicates,
            userLimited,
            groupLimited,
            dedupEntries: seen?.size ?? 0,
            userEntries: users?.size ?? 0,
            groupEntries: groups?.size ?? 0
        }),
        clear() {
            seen?.clear()
            users?.clear()
            groups?.clear()
            duplicates = userLimited = groupLimited = 0
        }
    }
}
