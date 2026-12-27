import assert from 'node:assert/strict'
import test from 'node:test'

import {
    computeTypingDurationMs,
    createSendQueue,
    type WaSendQueueClientLike,
    WaSendQueueError
} from '@client/messaging/send-queue'
import type { WaSendMessageOptions } from '@client/types'
import type { WaMessagePublishResult, WaSendMessageContent } from '@message/types'
import type { ChatstateMedia, ChatstateState } from '@transport/node/builders/chatstate'

interface FakeSentRecord {
    readonly to: string
    readonly content: WaSendMessageContent
    readonly options: WaSendMessageOptions
    readonly atMs: number
}

interface FakeChatstateRecord {
    readonly jid: string
    readonly state: ChatstateState
    readonly media?: ChatstateMedia
    readonly atMs: number
}

function createFakeQueueHarness(initialMs = 10_000) {
    let clockMs = initialMs
    const sleeps: number[] = []
    const sent: FakeSentRecord[] = []
    const chatstates: FakeChatstateRecord[] = []

    const client: WaSendQueueClientLike = {
        message: {
            send: async (
                to: string,
                content: WaSendMessageContent,
                options: WaSendMessageOptions = {}
            ): Promise<WaMessagePublishResult> => {
                sent.push({ to, content, options, atMs: clockMs })
                return {
                    id: `MSG_${sent.length}`,
                    attempts: 1,
                    ackNode: { tag: 'ack', attrs: { id: `MSG_${sent.length}` } },
                    ack: { refreshLid: false }
                }
            }
        },
        presence: {
            sendChatstate: async (jid, opts) => {
                chatstates.push({ jid, state: opts.state, media: opts.media, atMs: clockMs })
            }
        }
    }

    const sleep = async (ms: number): Promise<void> => {
        sleeps.push(ms)
        clockMs += ms
    }

    return {
        client,
        sent,
        chatstates,
        sleeps,
        now: () => clockMs,
        sleep
    }
}

test('computeTypingDurationMs scales by text length and clamps to bounds', () => {
    assert.equal(computeTypingDurationMs('', { minMs: 400, maxMs: 2000, msPerChar: 30 }), 400)
    assert.equal(computeTypingDurationMs('halo', { minMs: 400, maxMs: 2000, msPerChar: 30 }), 400)
    assert.equal(
        computeTypingDurationMs('a'.repeat(40), { minMs: 400, maxMs: 2000, msPerChar: 30 }),
        1200
    )
    assert.equal(
        computeTypingDurationMs('a'.repeat(200), { minMs: 400, maxMs: 2000, msPerChar: 30 }),
        2000
    )
    assert.equal(
        computeTypingDurationMs(
            { type: 'image', media: new Uint8Array([1]), caption: 'a'.repeat(30) },
            { minMs: 400, maxMs: 2000, msPerChar: 30 }
        ),
        900
    )
})

test('createSendQueue enforces per-chat, global, jitter, and per-minute limits', async () => {
    const h = createFakeQueueHarness(10_000)
    const queue = createSendQueue(h.client, {
        minGlobalDelayMs: 300,
        minPerChatDelayMs: 1_000,
        maxPerMinute: 3,
        jitterMs: 100,
        now: h.now,
        sleep: h.sleep,
        random: () => 0.5
    })

    // Msg 1 to Chat A: immediate
    await queue.send('628111@s.whatsapp.net', 'first')
    // Msg 2 to Chat B: global delay (300 + 50 jitter = 350)
    await queue.send('628222@s.whatsapp.net', 'second')
    // Msg 3 to Chat A: per-chat delay remaining (1000 - 350 = 650, + 50 jitter = 700)
    await queue.send('628111@s.whatsapp.net', 'third')
    // Msg 4 to Chat C: sliding 60s window full (3/3), waits until Msg 1 ages out
    await queue.send('628333@s.whatsapp.net', 'fourth')

    assert.equal(h.sent.length, 4)
    assert.equal(h.sent[0].atMs, 10_000)
    assert.equal(h.sent[1].atMs, 10_350)
    assert.equal(h.sent[2].atMs, 11_050)
    assert.ok(h.sent[3].atMs >= 70_000)
    assert.equal(queue.stats().sentCount, 4)
})

test('sendWithTyping emits composing/paused chatstate and skips newsletter jids', async () => {
    const h = createFakeQueueHarness(5_000)
    const queue = createSendQueue(h.client, {
        minGlobalDelayMs: 0,
        minPerChatDelayMs: 0,
        maxPerMinute: 0,
        jitterMs: 0,
        now: h.now,
        sleep: h.sleep
    })

    await queue.sendWithTyping('628111@s.whatsapp.net', 'a'.repeat(20), {
        typing: { minMs: 300, maxMs: 1000, msPerChar: 25 }
    })

    assert.deepEqual(h.chatstates, [
        { jid: '628111@s.whatsapp.net', state: 'composing', media: undefined, atMs: 5_000 },
        { jid: '628111@s.whatsapp.net', state: 'paused', media: undefined, atMs: 5_500 }
    ])
    assert.equal(h.sent[0].atMs, 5_500)

    await queue.sendWithTyping('628111@s.whatsapp.net', {
        type: 'audio',
        media: new Uint8Array([1, 2]),
        ptt: true
    })
    assert.equal(h.chatstates[2].media, 'audio')

    const beforeNewsletter = h.chatstates.length
    await queue.sendWithTyping('120363000000001@newsletter', 'channel post')
    assert.equal(h.chatstates.length, beforeNewsletter)
})

test('createSendQueue supports high priority, maxQueueSize, clear, and enqueue', async () => {
    const h = createFakeQueueHarness(1_000)
    const order: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve
    })

    const queue = createSendQueue(h.client, {
        minGlobalDelayMs: 0,
        minPerChatDelayMs: 0,
        maxPerMinute: 0,
        jitterMs: 0,
        maxQueueSize: 2,
        now: h.now,
        sleep: h.sleep
    })

    const p1 = queue.enqueue('628111@s.whatsapp.net', async () => {
        await firstGate
        order.push('first')
        return 'r1'
    })
    const p2 = queue.enqueue('628222@s.whatsapp.net', async () => {
        order.push('normal')
        return 'r2'
    })
    const p3 = queue.enqueue(
        '628333@s.whatsapp.net',
        async () => {
            order.push('urgent')
            return 'r3'
        },
        { priority: 'high' }
    )

    // Queue now holds 2 pending items (p2, p3); next item must reject with SEND_QUEUE_FULL
    await assert.rejects(
        () => queue.send('628444@s.whatsapp.net', 'overflow'),
        (err: unknown) => err instanceof WaSendQueueError && err.code === 'SEND_QUEUE_FULL'
    )
    assert.equal(queue.stats().droppedCount, 1)

    releaseFirst()
    assert.deepEqual(await Promise.all([p1, p2, p3]), ['r1', 'r2', 'r3'])
    assert.deepEqual(order, ['first', 'urgent', 'normal'])

    // Verify clear() rejects pending items cleanly
    let releaseBlocker!: () => void
    const blocker = new Promise<void>((resolve) => {
        releaseBlocker = resolve
    })
    const activeTask = queue.enqueue('628111@s.whatsapp.net', async () => {
        await blocker
        return 'done'
    })
    const pendingTask = queue.send('628222@s.whatsapp.net', 'will be cancelled')
    assert.equal(queue.clear('shutting down'), 1)
    await assert.rejects(
        () => pendingTask,
        (err: unknown) => err instanceof WaSendQueueError && err.code === 'SEND_QUEUE_CLEARED'
    )
    releaseBlocker()
    assert.equal(await activeTask, 'done')
})

test('createSendQueue drop-oldest evicts oldest normal item for high priority', async () => {
    const h = createFakeQueueHarness(1_000)
    const order: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve
    })

    const queue = createSendQueue(h.client, {
        minGlobalDelayMs: 0,
        minPerChatDelayMs: 0,
        maxPerMinute: 0,
        jitterMs: 0,
        maxQueueSize: 2,
        overflowPolicy: 'drop-oldest',
        now: h.now,
        sleep: h.sleep
    })

    const p1 = queue.enqueue('628111@s.whatsapp.net', async () => {
        await firstGate
        order.push('active')
        return 'active'
    })
    const p2 = queue.enqueue('628222@s.whatsapp.net', async () => {
        order.push('oldest-normal')
        return 'oldest-normal'
    })
    const p3 = queue.enqueue('628333@s.whatsapp.net', async () => {
        order.push('second-normal')
        return 'second-normal'
    })
    const p4 = queue.enqueue(
        '628444@s.whatsapp.net',
        async () => {
            order.push('urgent')
            return 'urgent'
        },
        { priority: 'high' }
    )

    await assert.rejects(
        () => p2,
        (err: unknown) => err instanceof WaSendQueueError && err.code === 'SEND_QUEUE_EVICTED'
    )
    assert.equal(queue.stats().droppedCount, 1)

    releaseFirst()
    assert.deepEqual(await Promise.all([p1, p3, p4]), ['active', 'second-normal', 'urgent'])
    assert.deepEqual(order, ['active', 'urgent', 'second-normal'])
})

test('drop-oldest evicts normal behind high, rejects normal only when all high', async () => {
    const h = createFakeQueueHarness(1_000)
    const order: string[] = []
    let releaseActive!: () => void
    const activeGate = new Promise<void>((resolve) => {
        releaseActive = resolve
    })

    const queue = createSendQueue(h.client, {
        minGlobalDelayMs: 0,
        minPerChatDelayMs: 0,
        maxPerMinute: 0,
        jitterMs: 0,
        maxQueueSize: 2,
        overflowPolicy: 'drop-oldest',
        now: h.now,
        sleep: h.sleep
    })

    const active = queue.enqueue('628111@s.whatsapp.net', async () => {
        await activeGate
        order.push('active')
        return 'active'
    })
    const high1 = queue.enqueue(
        '628222@s.whatsapp.net',
        async () => {
            order.push('high-1')
            return 'high-1'
        },
        { priority: 'high' }
    )
    const normal1 = queue.enqueue('628333@s.whatsapp.net', async () => {
        order.push('normal-1')
        return 'normal-1'
    })
    // Queue is [high-1, normal-1]; incoming normal-2 must evict normal-1, NOT reject on index 0
    const normal2 = queue.enqueue('628444@s.whatsapp.net', async () => {
        order.push('normal-2')
        return 'normal-2'
    })

    await assert.rejects(
        () => normal1,
        (err: unknown) => err instanceof WaSendQueueError && err.code === 'SEND_QUEUE_EVICTED'
    )

    // Incoming high-2 evicts normal-2 -> queue becomes [high-1, high-2] (all high)
    const high2 = queue.enqueue(
        '628555@s.whatsapp.net',
        async () => {
            order.push('high-2')
            return 'high-2'
        },
        { priority: 'high' }
    )
    await assert.rejects(
        () => normal2,
        (err: unknown) => err instanceof WaSendQueueError && err.code === 'SEND_QUEUE_EVICTED'
    )

    // Queue is now 100% high [high-1, high-2]; incoming normal must reject with SEND_QUEUE_FULL
    await assert.rejects(
        () => queue.send('628666@s.whatsapp.net', 'blocked-normal'),
        (err: unknown) => err instanceof WaSendQueueError && err.code === 'SEND_QUEUE_FULL'
    )

    // Incoming high-3 evicts oldest high (high-1) -> queue becomes [high-2, high-3]
    const high3 = queue.enqueue(
        '628777@s.whatsapp.net',
        async () => {
            order.push('high-3')
            return 'high-3'
        },
        { priority: 'high' }
    )
    await assert.rejects(
        () => high1,
        (err: unknown) => err instanceof WaSendQueueError && err.code === 'SEND_QUEUE_EVICTED'
    )

    releaseActive()
    assert.deepEqual(await Promise.all([active, high2, high3]), ['active', 'high-2', 'high-3'])
    assert.deepEqual(order, ['active', 'high-2', 'high-3'])
})
