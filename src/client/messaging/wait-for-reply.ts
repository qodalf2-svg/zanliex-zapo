import type { EventEmitter } from 'node:events'

import type {
    WaMessageCoordinator,
    WaSerializedMessage
} from '@client/coordinators/WaMessageCoordinator'
import { normalizeUserJidInput, resolveLidPnFromMessageKey } from '@client/messaging/lid-pn'
import type { WaIncomingMessageEvent, WaIncomingMessageKey } from '@client/types'
import { getContextInfo } from '@message/context-info'
import type { WaSerializeMessageOptions } from '@message/kinds/serializer'
import { isGroupJid } from '@protocol/jid'

export type WaReplyTarget = string | Pick<WaIncomingMessageEvent, 'key'>

export interface WaWaitForReplyOptions {
    readonly senderJid?: string
    readonly quotedMessageId?: string
    readonly timeoutMs?: number
    readonly signal?: AbortSignal
    readonly filter?: (message: WaSerializedMessage) => boolean | Promise<boolean>
    readonly serializeOptions?: WaSerializeMessageOptions
}

export type WaWaitForReply = (
    target: WaReplyTarget,
    options?: WaWaitForReplyOptions
) => Promise<WaSerializedMessage>

export type WaWaitForReplyErrorCode =
    | 'REPLY_TIMEOUT'
    | 'REPLY_ABORTED'
    | 'REPLY_DISCONNECTED'
    | 'REPLY_PENDING'

export class WaWaitForReplyError extends Error {
    public constructor(
        public readonly code: WaWaitForReplyErrorCode,
        message: string
    ) {
        super(message)
        this.name = 'WaWaitForReplyError'
    }
}

interface PendingReply {
    readonly receive: (event: WaIncomingMessageEvent) => Promise<void>
    readonly reject: (error: unknown) => void
}

function replyKeys(key: WaIncomingMessageKey): string[] {
    if (key.fromMe || key.isBroadcast || key.isNewsletter || !key.remoteJid) return []
    if (key.isGroup !== isGroupJid(key.remoteJid) || (key.isGroup && !key.participant)) return []
    const { pnJid, lidJid } = resolveLidPnFromMessageKey(key)
    const keys: string[] = []
    for (const jid of [pnJid, lidJid]) {
        if (jid) keys.push(key.isGroup ? `${key.remoteJid}/${jid}` : jid)
    }
    return keys
}

function targetKeys(target: WaReplyTarget, senderJid?: string): string[] {
    if (typeof target !== 'string') {
        if (senderJid !== undefined) {
            throw new TypeError('the message already identifies the sender')
        }
        const keys = replyKeys(target.key)
        if (!keys.length) throw new TypeError('expected an incoming direct or group message')
        return keys
    }
    if (isGroupJid(target)) {
        const sender = senderJid && normalizeUserJidInput(senderJid)
        if (!sender) throw new TypeError('a group requires a valid senderJid')
        return [`${target}/${sender}`]
    }
    const peer = normalizeUserJidInput(target)
    if (!peer || (senderJid !== undefined && normalizeUserJidInput(senderJid) !== peer)) {
        throw new TypeError('expected a direct chat with the specified sender')
    }
    return [peer]
}

type ReplyClient = Pick<EventEmitter, 'prependListener' | 'off'> & {
    readonly message: Pick<WaMessageCoordinator, 'serialize'>
}

export class ReplyWaiters {
    private readonly pending = new Map<string, PendingReply>()

    public constructor(private readonly client: ReplyClient) {}

    private readonly onMessage = (event: WaIncomingMessageEvent): void => {
        if (!event.message || event.offline || event.rawNode.attrs.category === 'peer') return
        for (const key of replyKeys(event.key)) {
            const wait = this.pending.get(key)
            if (wait) {
                void wait.receive(event)
                return
            }
        }
    }

    public disconnect(): void {
        for (const wait of this.pending.values()) {
            wait.reject(new WaWaitForReplyError('REPLY_DISCONNECTED', 'client disconnected'))
        }
    }

    public readonly waitForReply: WaWaitForReply = async (target, options = {}) => {
        const { timeoutMs = 60_000, signal, filter, quotedMessageId, serializeOptions } = options
        if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
            throw new RangeError('timeoutMs must be an integer between 1 and 2147483647')
        }
        if (quotedMessageId !== undefined && !quotedMessageId.trim()) {
            throw new TypeError('quotedMessageId must not be empty')
        }
        const keys = targetKeys(target, options.senderJid)
        const sourceId = typeof target === 'string' ? undefined : target.key.id
        const aborted = () => new WaWaitForReplyError('REPLY_ABORTED', 'reply wait aborted')
        if (signal?.aborted) throw aborted()
        if (keys.some((key) => this.pending.has(key))) {
            throw new WaWaitForReplyError(
                'REPLY_PENDING',
                'already waiting for this sender in this chat'
            )
        }

        return new Promise<WaSerializedMessage>((resolve, reject) => {
            const cleanup = () => {
                if (this.pending.get(keys[0]) !== wait) return
                clearTimeout(timer)
                signal?.removeEventListener('abort', onAbort)
                for (const key of keys) this.pending.delete(key)
                if (!this.pending.size) this.client.off('message', this.onMessage)
            }
            const fail = (error: unknown) => {
                cleanup()
                reject(error)
            }
            const onAbort = () => fail(aborted())
            const timer = setTimeout(() => {
                fail(new WaWaitForReplyError('REPLY_TIMEOUT', 'timed out waiting for a reply'))
            }, timeoutMs)
            const receive = async (event: WaIncomingMessageEvent) => {
                if (sourceId && event.key.id === sourceId) return
                try {
                    const reply = this.client.message.serialize(event, serializeOptions)
                    if (reply.kind === 'protocol' || reply.kind === 'unknown') return
                    if (quotedMessageId) {
                        const context = getContextInfo(reply.unwrappedMessage ?? {})
                        if (context?.stanzaId !== quotedMessageId) return
                    }
                    if (filter) {
                        const accepted = filter(reply)
                        if (!(typeof accepted === 'boolean' ? accepted : await accepted)) return
                    }
                    cleanup()
                    resolve(reply)
                } catch (error) {
                    fail(error)
                }
            }
            const wait: PendingReply = { receive, reject: fail }
            signal?.addEventListener('abort', onAbort, { once: true })
            if (!this.pending.size) this.client.prependListener('message', this.onMessage)
            for (const key of keys) this.pending.set(key, wait)
        })
    }
}
