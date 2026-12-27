import type { WaSendMessageOptions } from '@client/types'
import type { WaMessagePublishResult, WaSendMessageContent } from '@message/types'
import { isBroadcastJid, isNewsletterJid, normalizeRecipientJid } from '@protocol/jid'
import type { ChatstateMedia, ChatstateState } from '@transport/node/builders/chatstate'

export interface WaSendQueueClientLike {
    readonly message: {
        readonly send: (
            to: string,
            content: WaSendMessageContent,
            options?: WaSendMessageOptions
        ) => Promise<WaMessagePublishResult>
    }
    readonly presence?: {
        readonly sendChatstate: (
            jid: string,
            options: { readonly state: ChatstateState; readonly media?: ChatstateMedia }
        ) => Promise<void>
    }
}

export interface WaSendQueueTypingOptions {
    readonly enabled?: boolean
    readonly minMs?: number
    readonly maxMs?: number
    readonly msPerChar?: number
    readonly sendPaused?: boolean
}

export type WaSendQueueOverflowPolicy = 'reject' | 'drop-oldest'

export type WaSendQueueErrorCode = 'SEND_QUEUE_FULL' | 'SEND_QUEUE_EVICTED' | 'SEND_QUEUE_CLEARED'

export class WaSendQueueError extends Error {
    public readonly code: WaSendQueueErrorCode

    public constructor(code: WaSendQueueErrorCode, message: string) {
        super(message)
        this.name = 'WaSendQueueError'
        this.code = code
    }
}

export interface WaSendQueueOptions {
    readonly minGlobalDelayMs?: number
    readonly minPerChatDelayMs?: number
    readonly maxPerMinute?: number
    readonly jitterMs?: number
    readonly maxQueueSize?: number
    readonly overflowPolicy?: WaSendQueueOverflowPolicy
    readonly typing?: boolean | WaSendQueueTypingOptions
    readonly now?: () => number
    readonly sleep?: (ms: number) => Promise<void>
    readonly random?: () => number
}

export interface WaQueuedSendOptions extends WaSendMessageOptions {
    readonly typing?: boolean | WaSendQueueTypingOptions
    readonly priority?: 'high' | 'normal'
    readonly bypassRateLimit?: boolean
}

export interface WaEnqueueOptions {
    readonly priority?: 'high' | 'normal'
    readonly bypassRateLimit?: boolean
}

export interface WaSendQueueStats {
    readonly pending: number
    readonly processing: boolean
    readonly sentCount: number
    readonly sentLastMinute: number
    readonly droppedCount: number
}

export interface WaSendQueue {
    readonly send: (
        to: string,
        content: string | WaSendMessageContent,
        options?: WaQueuedSendOptions
    ) => Promise<WaMessagePublishResult>
    readonly sendWithTyping: (
        to: string,
        content: string | WaSendMessageContent,
        options?: WaQueuedSendOptions
    ) => Promise<WaMessagePublishResult>
    readonly enqueue: <T>(
        chatJid: string,
        task: () => Promise<T>,
        options?: WaEnqueueOptions
    ) => Promise<T>
    readonly clear: (reason?: string) => number
    readonly stats: () => WaSendQueueStats
    readonly size: number
}

interface QueuedTask {
    readonly chatJid: string
    readonly priority: 'high' | 'normal'
    readonly bypassRateLimit: boolean
    readonly run: () => Promise<unknown>
    readonly resolve: (value: unknown) => void
    readonly reject: (reason: unknown) => void
}

interface NormalizedTypingConfig {
    readonly enabled: boolean
    readonly minMs: number
    readonly maxMs: number
    readonly msPerChar: number
    readonly sendPaused: boolean
}

const DEFAULT_MIN_GLOBAL_DELAY_MS = 350
const DEFAULT_MIN_PER_CHAT_DELAY_MS = 1_200
const DEFAULT_MAX_PER_MINUTE = 30
const DEFAULT_JITTER_MS = 250
const DEFAULT_MAX_QUEUE_SIZE = 200
const DEFAULT_TYPING_MIN_MS = 400
const DEFAULT_TYPING_MAX_MS = 2_500
const DEFAULT_TYPING_MS_PER_CHAR = 25
const MAX_TRACKED_CHATS = 1_000
const WINDOW_MS = 60_000

function defaultSleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve()
    return new Promise((resolve) => {
        setTimeout(resolve, ms)
    })
}

function normalizeTypingConfig(
    base: boolean | WaSendQueueTypingOptions | undefined,
    override: boolean | WaSendQueueTypingOptions | undefined
): NormalizedTypingConfig {
    const mergeSource = (
        input: boolean | WaSendQueueTypingOptions | undefined
    ): Partial<NormalizedTypingConfig> => {
        if (input === undefined) return {}
        if (typeof input === 'boolean') return { enabled: input }
        return {
            enabled: input.enabled ?? true,
            minMs: input.minMs,
            maxMs: input.maxMs,
            msPerChar: input.msPerChar,
            sendPaused: input.sendPaused
        }
    }

    const baseCfg = mergeSource(base)
    const overrideCfg = mergeSource(override)
    const minMs = Math.max(0, overrideCfg.minMs ?? baseCfg.minMs ?? DEFAULT_TYPING_MIN_MS)
    const maxMs = Math.max(minMs, overrideCfg.maxMs ?? baseCfg.maxMs ?? DEFAULT_TYPING_MAX_MS)
    const msPerChar = Math.max(
        0,
        overrideCfg.msPerChar ?? baseCfg.msPerChar ?? DEFAULT_TYPING_MS_PER_CHAR
    )

    return {
        enabled: overrideCfg.enabled ?? baseCfg.enabled ?? false,
        minMs,
        maxMs,
        msPerChar,
        sendPaused: overrideCfg.sendPaused ?? baseCfg.sendPaused ?? true
    }
}

function extractContentTextLength(content: string | WaSendMessageContent): number {
    if (typeof content === 'string') {
        return content.trim().length
    }
    if ('type' in content) {
        if (content.type === 'text') {
            return content.text.trim().length
        }
        if ('caption' in content && typeof content.caption === 'string') {
            return content.caption.trim().length
        }
        return 0
    }
    if (typeof content.conversation === 'string') {
        return content.conversation.trim().length
    }
    if (typeof content.extendedTextMessage?.text === 'string') {
        return content.extendedTextMessage.text.trim().length
    }
    return 0
}

function resolveChatstateMedia(content: string | WaSendMessageContent): ChatstateMedia | undefined {
    if (typeof content !== 'string' && 'type' in content && content.type === 'audio') {
        return 'audio'
    }
    return undefined
}

export function computeTypingDurationMs(
    content: string | WaSendMessageContent,
    options: WaSendQueueTypingOptions = {}
): number {
    const minMs = Math.max(0, options.minMs ?? DEFAULT_TYPING_MIN_MS)
    const maxMs = Math.max(minMs, options.maxMs ?? DEFAULT_TYPING_MAX_MS)
    const msPerChar = Math.max(0, options.msPerChar ?? DEFAULT_TYPING_MS_PER_CHAR)
    const chars = extractContentTextLength(content)
    if (chars === 0) {
        return minMs
    }
    return Math.min(maxMs, Math.max(minMs, Math.round(chars * msPerChar)))
}

export function createSendQueue(
    client: WaSendQueueClientLike,
    options: WaSendQueueOptions = {}
): WaSendQueue {
    const minGlobalDelayMs = Math.max(0, options.minGlobalDelayMs ?? DEFAULT_MIN_GLOBAL_DELAY_MS)
    const minPerChatDelayMs = Math.max(
        0,
        options.minPerChatDelayMs ?? DEFAULT_MIN_PER_CHAT_DELAY_MS
    )
    const maxPerMinute = Math.max(0, options.maxPerMinute ?? DEFAULT_MAX_PER_MINUTE)
    const jitterMs = Math.max(0, options.jitterMs ?? DEFAULT_JITTER_MS)
    const maxQueueSize = Math.max(1, options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE)
    const overflowPolicy: WaSendQueueOverflowPolicy = options.overflowPolicy ?? 'reject'
    const now = options.now ?? (() => Date.now())
    const sleep = options.sleep ?? defaultSleep
    const random = options.random ?? Math.random

    const queue: QueuedTask[] = []
    const sentTimestamps: number[] = []
    const lastSentByChat = new Map<string, number>()

    let processing = false
    let lastGlobalSentMs = -Infinity
    let sentCount = 0
    let droppedCount = 0

    const pruneWindow = (currentMs: number): void => {
        while (sentTimestamps.length > 0 && currentMs - sentTimestamps[0] >= WINDOW_MS) {
            sentTimestamps.shift()
        }
    }

    const recordSendTimestamp = (chatJid: string, timestampMs: number): void => {
        lastGlobalSentMs = timestampMs
        sentCount += 1
        sentTimestamps.push(timestampMs)
        pruneWindow(timestampMs)

        lastSentByChat.delete(chatJid)
        lastSentByChat.set(chatJid, timestampMs)
        while (lastSentByChat.size > MAX_TRACKED_CHATS) {
            const oldestKey = lastSentByChat.keys().next().value
            if (oldestKey === undefined) break
            lastSentByChat.delete(oldestKey)
        }
    }

    const computeWaitMs = (chatJid: string): number => {
        const currentMs = now()
        pruneWindow(currentMs)

        let waitMs = 0
        if (minGlobalDelayMs > 0 && lastGlobalSentMs !== -Infinity) {
            const globalRemaining = minGlobalDelayMs - (currentMs - lastGlobalSentMs)
            if (globalRemaining > waitMs) {
                waitMs = globalRemaining
            }
        }

        const lastChatMs = lastSentByChat.get(chatJid)
        if (minPerChatDelayMs > 0 && lastChatMs !== undefined) {
            const chatRemaining = minPerChatDelayMs - (currentMs - lastChatMs)
            if (chatRemaining > waitMs) {
                waitMs = chatRemaining
            }
        }

        if (maxPerMinute > 0 && sentTimestamps.length >= maxPerMinute) {
            const windowRemaining = WINDOW_MS - (currentMs - sentTimestamps[0])
            if (windowRemaining > waitMs) {
                waitMs = windowRemaining
            }
        }

        if (waitMs > 0 && jitterMs > 0) {
            waitMs += Math.round(random() * jitterMs)
        }

        return Math.max(0, Math.round(waitMs))
    }

    const sendBestEffortChatstate = async (
        chatJid: string,
        state: ChatstateState,
        media?: ChatstateMedia
    ): Promise<void> => {
        if (!client.presence || isNewsletterJid(chatJid) || isBroadcastJid(chatJid)) {
            return
        }
        try {
            await client.presence.sendChatstate(chatJid, media ? { state, media } : { state })
        } catch {
            // Best-effort presence hint; never block the outgoing message.
        }
    }

    const drain = async (): Promise<void> => {
        if (processing) return
        processing = true
        try {
            while (queue.length > 0) {
                const item = queue.shift()
                if (!item) break

                if (!item.bypassRateLimit) {
                    const waitMs = computeWaitMs(item.chatJid)
                    if (waitMs > 0) {
                        await sleep(waitMs)
                    }
                }

                try {
                    const result = await item.run()
                    recordSendTimestamp(item.chatJid, now())
                    item.resolve(result)
                } catch (error) {
                    item.reject(error)
                }
            }
        } finally {
            processing = false
        }
    }

    const enqueueImpl = <T>(
        chatJid: string,
        task: () => Promise<T>,
        enqueueOptions: WaEnqueueOptions = {}
    ): Promise<T> => {
        const priority = enqueueOptions.priority ?? 'normal'
        const bypassRateLimit = enqueueOptions.bypassRateLimit === true

        if (queue.length >= maxQueueSize) {
            if (overflowPolicy === 'drop-oldest') {
                const evictIdx =
                    priority === 'high'
                        ? queue.findIndex((entry) => entry.priority !== 'high')
                        : 0
                if (evictIdx === -1) {
                    const evicted = queue.shift()
                    if (evicted) {
                        droppedCount += 1
                        evicted.reject(
                            new WaSendQueueError(
                                'SEND_QUEUE_EVICTED',
                                `evicted oldest queued send (maxQueueSize=${maxQueueSize})`
                            )
                        )
                    }
                } else if (priority === 'normal' && queue[evictIdx]?.priority === 'high') {
                    droppedCount += 1
                    return Promise.reject(
                        new WaSendQueueError(
                            'SEND_QUEUE_FULL',
                            `send queue full of high-priority items (maxQueueSize=${maxQueueSize})`
                        )
                    )
                } else {
                    const [evicted] = queue.splice(evictIdx, 1)
                    if (evicted) {
                        droppedCount += 1
                        evicted.reject(
                            new WaSendQueueError(
                                'SEND_QUEUE_EVICTED',
                                `evicted oldest queued send (maxQueueSize=${maxQueueSize})`
                            )
                        )
                    }
                }
            } else {
                droppedCount += 1
                return Promise.reject(
                    new WaSendQueueError(
                        'SEND_QUEUE_FULL',
                        `send queue is full (maxQueueSize=${maxQueueSize})`
                    )
                )
            }
        }

        const normalizedChat = normalizeRecipientJid(chatJid)

        return new Promise<T>((resolve, reject) => {
            const item: QueuedTask = {
                chatJid: normalizedChat,
                priority,
                bypassRateLimit,
                run: task,
                resolve: resolve as (value: unknown) => void,
                reject
            }

            if (priority === 'high') {
                const firstNormalIdx = queue.findIndex((entry) => entry.priority !== 'high')
                if (firstNormalIdx === -1) {
                    queue.push(item)
                } else {
                    queue.splice(firstNormalIdx, 0, item)
                }
            } else {
                queue.push(item)
            }

            void drain()
        })
    }

    const sendImpl = (
        to: string,
        content: string | WaSendMessageContent,
        sendOptions: WaQueuedSendOptions = {}
    ): Promise<WaMessagePublishResult> => {
        const { typing: typingOverride, priority, bypassRateLimit, ...messageOptions } = sendOptions
        const typingCfg = normalizeTypingConfig(options.typing, typingOverride)
        const normalizedContent: WaSendMessageContent =
            typeof content === 'string' ? { type: 'text', text: content } : content
        const normalizedTo = normalizeRecipientJid(to)

        return enqueueImpl(
            normalizedTo,
            async () => {
                if (typingCfg.enabled) {
                    const media = resolveChatstateMedia(normalizedContent)
                    await sendBestEffortChatstate(normalizedTo, 'composing', media)
                    const durationMs = computeTypingDurationMs(normalizedContent, typingCfg)
                    if (durationMs > 0) {
                        await sleep(durationMs)
                    }
                    if (typingCfg.sendPaused) {
                        await sendBestEffortChatstate(normalizedTo, 'paused')
                    }
                }
                return client.message.send(normalizedTo, normalizedContent, messageOptions)
            },
            { priority, bypassRateLimit }
        )
    }

    return {
        send: sendImpl,
        sendWithTyping: (to, content, sendOptions = {}) => {
            const typingOption =
                typeof sendOptions.typing === 'object'
                    ? { ...sendOptions.typing, enabled: true }
                    : true
            return sendImpl(to, content, { ...sendOptions, typing: typingOption })
        },
        enqueue: enqueueImpl,
        clear: (reason = 'send queue cleared') => {
            const count = queue.length
            while (queue.length > 0) {
                const item = queue.shift()
                item?.reject(new WaSendQueueError('SEND_QUEUE_CLEARED', reason))
            }
            return count
        },
        stats: () => {
            pruneWindow(now())
            return {
                pending: queue.length,
                processing,
                sentCount,
                sentLastMinute: sentTimestamps.length,
                droppedCount
            }
        },
        get size(): number {
            return queue.length
        }
    }
}
