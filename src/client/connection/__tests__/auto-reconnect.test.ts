import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import {
    attachAutoReconnect,
    computeReconnectDelayMs,
    isImmediateRestartCloseEvent,
    isReconnectableCloseEvent,
    type WaConnectionCloseEvent,
    type WaReconnectGiveUpEvent,
    type WaReconnectScheduledEvent
} from '@client/connection/auto-reconnect'
import type { WaConnectionEvent } from '@client/types'
import { WA_DISCONNECT_REASONS, WA_FAILURE_REASONS, WA_STREAM_SIGNALING } from '@protocol/stream'

function makeCloseEvent(overrides: Partial<WaConnectionCloseEvent> = {}): WaConnectionCloseEvent {
    return {
        status: 'close',
        reason: overrides.reason ?? WA_DISCONNECT_REASONS.STREAM_ERROR_OTHER,
        code: overrides.code !== undefined ? overrides.code : null,
        isLogout: overrides.isLogout ?? false,
        isNewLogin: false
    }
}

class FakeReconnectClient extends EventEmitter {
    public connectCalls = 0
    private readonly onConnect: (callIndex: number) => Promise<void>

    public constructor(onConnect: (callIndex: number) => Promise<void>) {
        super()
        this.onConnect = onConnect
    }

    public async connect(): Promise<void> {
        this.connectCalls += 1
        await this.onConnect(this.connectCalls)
    }

    public emitConnection(event: WaConnectionEvent): void {
        this.emit('connection', event)
    }
}

test('close event classifiers separate immediate 515 restarts, retryables, and terminals', () => {
    const restart515 = makeCloseEvent({
        reason: WA_DISCONNECT_REASONS.STREAM_ERROR_FORCE_LOGIN,
        code: WA_STREAM_SIGNALING.FORCE_LOGIN_CODE
    })
    assert.equal(isImmediateRestartCloseEvent(restart515), true)
    assert.equal(isReconnectableCloseEvent(restart515), true)

    assert.equal(
        isReconnectableCloseEvent(
            makeCloseEvent({
                reason: WA_DISCONNECT_REASONS.FAILURE_SERVICE_UNAVAILABLE,
                code: WA_FAILURE_REASONS.SERVICE_UNAVAILABLE
            })
        ),
        true
    )

    const terminals = [
        makeCloseEvent({ isLogout: true }),
        makeCloseEvent({ reason: WA_DISCONNECT_REASONS.CLIENT_DISCONNECTED }),
        makeCloseEvent({ reason: WA_DISCONNECT_REASONS.STREAM_ERROR_REPLACED }),
        makeCloseEvent({ reason: WA_DISCONNECT_REASONS.STREAM_ERROR_DEVICE_REMOVED }),
        makeCloseEvent({
            reason: WA_DISCONNECT_REASONS.FAILURE_NOT_AUTHORIZED,
            code: WA_FAILURE_REASONS.NOT_AUTHORIZED
        }),
        makeCloseEvent({
            reason: WA_DISCONNECT_REASONS.FAILURE_BANNED,
            code: WA_FAILURE_REASONS.BANNED
        }),
        makeCloseEvent({
            reason: WA_DISCONNECT_REASONS.STREAM_ERROR_OTHER,
            code: WA_FAILURE_REASONS.TEMP_BANNED
        })
    ]

    for (const ev of terminals) {
        assert.equal(isReconnectableCloseEvent(ev), false)
    }
})

test('computeReconnectDelayMs applies exponential backoff, cap, and deterministic jitter', () => {
    const noJitter = { baseDelayMs: 1000, maxDelayMs: 5000, factor: 2, jitterRatio: 0 }
    assert.equal(computeReconnectDelayMs(1, noJitter), 1000)
    assert.equal(computeReconnectDelayMs(2, noJitter), 2000)
    assert.equal(computeReconnectDelayMs(3, noJitter), 4000)
    assert.equal(computeReconnectDelayMs(4, noJitter), 5000)

    assert.equal(
        computeReconnectDelayMs(1, {
            baseDelayMs: 1000,
            maxDelayMs: 5000,
            jitterRatio: 0.25,
            random: () => 0
        }),
        750
    )
    assert.equal(
        computeReconnectDelayMs(1, {
            baseDelayMs: 1000,
            maxDelayMs: 5000,
            jitterRatio: 0.25,
            random: () => 1
        }),
        1250
    )
})

test('attachAutoReconnect handles 515 restart, connect failure retry, and reset', async () => {
    const scheduled: WaReconnectScheduledEvent[] = []
    const errors: unknown[] = []
    let resolveOpen!: () => void
    const opened = new Promise<void>((resolve) => {
        resolveOpen = resolve
    })

    const client = new FakeReconnectClient(async (call) => {
        if (call === 1) {
            throw new Error('temporary dns failure')
        }
        client.emitConnection({
            status: 'open',
            reason: 'reconnected',
            code: null,
            isLogout: false,
            isNewLogin: false
        })
        resolveOpen()
    })

    const controller = attachAutoReconnect(client, {
        restartDelayMs: 5,
        baseDelayMs: 10,
        maxDelayMs: 50,
        jitterRatio: 0,
        onSchedule: (info) => scheduled.push(info),
        onReconnectError: (err) => errors.push(err)
    })

    client.emitConnection(
        makeCloseEvent({
            reason: WA_DISCONNECT_REASONS.STREAM_ERROR_FORCE_LOGIN,
            code: WA_STREAM_SIGNALING.FORCE_LOGIN_CODE
        })
    )

    await opened
    assert.equal(client.connectCalls, 2)
    assert.equal(scheduled.length, 2)
    assert.equal(scheduled[0].isImmediateRestart, true)
    assert.equal(scheduled[0].delayMs, 5)
    assert.equal(scheduled[1].isImmediateRestart, false)
    assert.equal(scheduled[1].delayMs, 20)
    assert.equal(errors.length, 1)
    assert.equal(controller.attempts, 0)
    assert.equal(controller.isPending, false)

    controller.stop()
    assert.equal(controller.isActive, false)
})

test('attachAutoReconnect stops on terminal disconnect and respects maxAttempts', async () => {
    const giveUps: WaReconnectGiveUpEvent[] = []
    let resolveGiveUp!: () => void
    const gaveUp = new Promise<void>((resolve) => {
        resolveGiveUp = resolve
    })

    const client = new FakeReconnectClient(async () => {
        throw new Error('still offline')
    })

    const controller = attachAutoReconnect(client, {
        baseDelayMs: 5,
        maxDelayMs: 20,
        jitterRatio: 0,
        maxAttempts: 2,
        onGiveUp: (info) => {
            giveUps.push(info)
            if (info.reason === 'max_attempts') {
                resolveGiveUp()
            }
        }
    })

    client.emitConnection(makeCloseEvent({ isLogout: true }))
    assert.equal(client.connectCalls, 0)
    assert.equal(giveUps[0]?.reason, 'terminal')

    client.emitConnection(makeCloseEvent({ reason: WA_DISCONNECT_REASONS.STREAM_ERROR_OTHER }))
    await gaveUp
    assert.equal(client.connectCalls, 2)
    assert.equal(giveUps[1]?.reason, 'max_attempts')
    assert.equal(giveUps[1]?.attempt, 2)

    controller.stop()
})
