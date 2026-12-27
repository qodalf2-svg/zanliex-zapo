import {
    parseMessage,
    type WaIncomingMessageLike,
    type WaMessageKeyLike,
    type WaParsedMessage,
    type WaSerializeMessageOptions
} from '@message/kinds/serializer'
import { proto, type Proto } from '@proto'

export interface WaProtocolMessageEventLike<
    TKey extends WaMessageKeyLike = WaMessageKeyLike
> extends WaIncomingMessageLike {
    readonly key: TKey
    readonly protocolMessage: Proto.Message.IProtocolMessage
}

export interface WaRevokedMessageRef {
    readonly targetMessageId: string
    readonly chatJid: string
    readonly deletedByJid: string
    readonly deletedFromMe: boolean
    readonly isGroup: boolean
    readonly targetParticipantJid?: string
    readonly targetFromMe: boolean
}

export interface WaCachedAntiDeleteEntry<
    TEvent extends WaIncomingMessageLike = WaIncomingMessageLike
> {
    readonly cacheKey: string
    readonly id: string
    readonly chatJid: string
    readonly senderJid: string
    readonly fromMe: boolean
    readonly isGroup: boolean
    readonly cachedAtMs: number
    readonly event: TEvent
    readonly parsed: WaParsedMessage<TEvent['key']>
}

export interface WaDetectedDeleteEvent<
    TEvent extends WaIncomingMessageLike = WaIncomingMessageLike,
    TProtocol extends WaProtocolMessageEventLike = WaProtocolMessageEventLike
> {
    readonly targetMessageId: string
    readonly chatJid: string
    readonly deletedByJid: string
    readonly deletedFromMe: boolean
    readonly isGroup: boolean
    readonly deletedAtMs: number
    readonly protocolEvent: TProtocol
    readonly original: WaCachedAntiDeleteEntry<TEvent> | null
}

export interface WaAntiDeleteAttachableClient<
    TMessage extends WaIncomingMessageLike = WaIncomingMessageLike,
    TProtocol extends WaProtocolMessageEventLike = WaProtocolMessageEventLike
> {
    readonly on: {
        (event: 'message', listener: (ev: TMessage) => void): unknown
        (event: 'message_protocol', listener: (ev: TProtocol) => void): unknown
    }
    readonly off: {
        (event: 'message', listener: (ev: TMessage) => void): unknown
        (event: 'message_protocol', listener: (ev: TProtocol) => void): unknown
    }
}

export interface WaAntiDeleteCacheOptions {
    readonly maxEntries?: number
    readonly ttlMs?: number
    readonly includeFromMe?: boolean
    readonly ignoreGroups?: boolean
    readonly serializeOptions?: WaSerializeMessageOptions
    readonly now?: () => number
}

export interface WaAntiDeleteCache<TEvent extends WaIncomingMessageLike = WaIncomingMessageLike> {
    readonly remember: (event: TEvent) => WaCachedAntiDeleteEntry<TEvent> | null
    readonly consumeRevoke: <TProtocol extends WaProtocolMessageEventLike>(
        event: TProtocol
    ) => WaDetectedDeleteEvent<TEvent, TProtocol> | null
    readonly get: (chatJid: string, messageId: string) => WaCachedAntiDeleteEntry<TEvent> | null
    readonly delete: (chatJid: string, messageId: string) => boolean
    readonly prune: () => number
    readonly clear: () => void
    readonly size: number
    readonly attach: <
        TMessage extends TEvent = TEvent,
        TProtocol extends WaProtocolMessageEventLike = WaProtocolMessageEventLike
    >(
        client: WaAntiDeleteAttachableClient<TMessage, TProtocol>,
        onDelete: (deleted: WaDetectedDeleteEvent<TMessage, TProtocol>) => void | Promise<void>
    ) => () => void
}

const DEFAULT_MAX_ENTRIES = 500
const DEFAULT_TTL_MS = 30 * 60 * 1000

function makeCacheKey(chatJid: string, messageId: string): string {
    return `${chatJid}::${messageId}`
}

export function extractRevokedMessageKey(
    event: WaProtocolMessageEventLike
): WaRevokedMessageRef | null {
    const protocol = event.protocolMessage
    if (protocol.type !== proto.Message.ProtocolMessage.Type.REVOKE) {
        return null
    }
    const targetKey = protocol.key
    const targetMessageId = targetKey?.id
    if (!targetMessageId) {
        return null
    }
    const chatJid = targetKey.remoteJid || event.key.remoteJid
    const deletedByJid = event.key.participant ?? event.key.remoteJid
    return {
        targetMessageId,
        chatJid,
        deletedByJid,
        deletedFromMe: event.key.fromMe,
        isGroup: event.key.isGroup,
        targetParticipantJid: targetKey.participant ?? undefined,
        targetFromMe: targetKey.fromMe === true
    }
}

export function createAntiDeleteCache<
    TEvent extends WaIncomingMessageLike = WaIncomingMessageLike
>(options: WaAntiDeleteCacheOptions = {}): WaAntiDeleteCache<TEvent> {
    const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES)
    const ttlMs = Math.max(0, options.ttlMs ?? DEFAULT_TTL_MS)
    const includeFromMe = options.includeFromMe === true
    const ignoreGroups = options.ignoreGroups === true
    const serializeOptions = options.serializeOptions
    const now = options.now ?? (() => Date.now())

    const byKey = new Map<string, WaCachedAntiDeleteEntry<TEvent>>()
    const keyById = new Map<string, string>()

    const isExpired = (entry: WaCachedAntiDeleteEntry<TEvent>, currentMs: number): boolean =>
        ttlMs > 0 && currentMs - entry.cachedAtMs > ttlMs

    const removeEntry = (cacheKey: string): boolean => {
        const existing = byKey.get(cacheKey)
        if (!existing) return false
        byKey.delete(cacheKey)
        if (keyById.get(existing.id) === cacheKey) {
            keyById.delete(existing.id)
        }
        return true
    }

    const pruneImpl = (): number => {
        if (ttlMs <= 0) return 0
        const currentMs = now()
        let removed = 0
        for (const [cacheKey, entry] of byKey.entries()) {
            if (isExpired(entry, currentMs)) {
                removeEntry(cacheKey)
                removed += 1
            } else {
                break
            }
        }
        return removed
    }

    const getImpl = (
        chatJid: string,
        messageId: string
    ): WaCachedAntiDeleteEntry<TEvent> | null => {
        const directKey = makeCacheKey(chatJid, messageId)
        let entry = byKey.get(directKey)
        if (!entry) {
            const fallbackKey = keyById.get(messageId)
            if (fallbackKey) {
                entry = byKey.get(fallbackKey)
            }
        }
        if (!entry) return null
        if (isExpired(entry, now())) {
            removeEntry(entry.cacheKey)
            return null
        }
        return entry
    }

    const rememberImpl = (event: TEvent): WaCachedAntiDeleteEntry<TEvent> | null => {
        if (!event.message || !event.key.id) return null
        if (event.message.protocolMessage) return null
        if (!includeFromMe && event.key.fromMe) return null
        if (ignoreGroups && event.key.isGroup) return null

        pruneImpl()

        const parsed = parseMessage(event, serializeOptions) as WaParsedMessage<TEvent['key']>
        const cacheKey = makeCacheKey(parsed.chatJid, parsed.id)
        const entry: WaCachedAntiDeleteEntry<TEvent> = {
            cacheKey,
            id: parsed.id,
            chatJid: parsed.chatJid,
            senderJid: parsed.senderJid,
            fromMe: parsed.fromMe,
            isGroup: parsed.isGroup,
            cachedAtMs: now(),
            event,
            parsed
        }

        byKey.delete(cacheKey)
        byKey.set(cacheKey, entry)
        keyById.set(entry.id, cacheKey)

        while (byKey.size > maxEntries) {
            const oldestKey = byKey.keys().next().value
            if (oldestKey === undefined) break
            removeEntry(oldestKey)
        }

        return entry
    }

    const consumeRevokeImpl = <TProtocol extends WaProtocolMessageEventLike>(
        event: TProtocol
    ): WaDetectedDeleteEvent<TEvent, TProtocol> | null => {
        const revoked = extractRevokedMessageKey(event)
        if (!revoked) return null

        const original = getImpl(revoked.chatJid, revoked.targetMessageId)
        if (original) {
            removeEntry(original.cacheKey)
        }

        const deletedAtMs =
            event.timestampSeconds !== undefined ? event.timestampSeconds * 1000 : now()

        return {
            targetMessageId: revoked.targetMessageId,
            chatJid: revoked.chatJid,
            deletedByJid: revoked.deletedByJid,
            deletedFromMe: revoked.deletedFromMe,
            isGroup: revoked.isGroup,
            deletedAtMs,
            protocolEvent: event,
            original
        }
    }

    return {
        remember: rememberImpl,
        consumeRevoke: consumeRevokeImpl,
        get: getImpl,
        delete: (chatJid, messageId) => {
            const entry = getImpl(chatJid, messageId)
            return entry ? removeEntry(entry.cacheKey) : false
        },
        prune: pruneImpl,
        clear: () => {
            byKey.clear()
            keyById.clear()
        },
        get size(): number {
            return byKey.size
        },
        attach: <
            TMessage extends TEvent = TEvent,
            TProtocol extends WaProtocolMessageEventLike = WaProtocolMessageEventLike
        >(
            client: WaAntiDeleteAttachableClient<TMessage, TProtocol>,
            onDelete: (deleted: WaDetectedDeleteEvent<TMessage, TProtocol>) => void | Promise<void>
        ) => {
            const handleMessage = (ev: TMessage): void => {
                rememberImpl(ev)
            }
            const handleProtocol = (ev: TProtocol): void => {
                const deleted = consumeRevokeImpl(ev)
                if (deleted) {
                    void onDelete(deleted as WaDetectedDeleteEvent<TMessage, TProtocol>)
                }
            }
            client.on('message', handleMessage)
            client.on('message_protocol', handleProtocol)
            return () => {
                client.off('message', handleMessage)
                client.off('message_protocol', handleProtocol)
            }
        }
    }
}
