import assert from 'node:assert/strict'
import test from 'node:test'

import {
    attachGracefulShutdown,
    getHealthSnapshot,
    type WaGracefulShutdownClientLike,
    type WaHealthClientLike,
    type WaShutdownProcessLike,
    type WaShutdownReport
} from '@client/runtime/lifecycle'
import type { WaMemoryUsageSnapshot } from '@client/runtime/low-memory'

const MIB = 1024 * 1024

function createMockProcess(): {
    readonly target: WaShutdownProcessLike
    readonly emit: (signal: NodeJS.Signals) => void
    readonly listenerCount: (signal: NodeJS.Signals) => number
    readonly exitCodes: number[]
} {
    const map = new Map<NodeJS.Signals, Set<() => void>>()
    const exitCodes: number[] = []
    return {
        target: {
            on: (signal, listener) => {
                let set = map.get(signal)
                if (!set) {
                    set = new Set()
                    map.set(signal, set)
                }
                set.add(listener)
            },
            off: (signal, listener) => {
                map.get(signal)?.delete(listener)
            },
            exit: (code = 0) => {
                exitCodes.push(code)
            }
        },
        emit: (signal) => {
            const set = map.get(signal)
            if (!set) return
            for (const listener of [...set]) {
                listener()
            }
        },
        listenerCount: (signal) => map.get(signal)?.size ?? 0,
        exitCodes
    }
}

function makeMemory(rssMb: number, heapUsedMb = 40): WaMemoryUsageSnapshot {
    return {
        rss: rssMb * MIB,
        heapUsed: heapUsedMb * MIB,
        heapTotal: 80 * MIB,
        external: 4 * MIB,
        arrayBuffers: 2 * MIB
    }
}

test('getHealthSnapshot reports healthy connected state with crypto, queue, reconnect, and memory', () => {
    const client: WaHealthClientLike = {
        getState: () => ({
            connected: true,
            registered: true,
            hasQr: false,
            hasPairingCode: false
        }),
        getCredentials: () => ({
            meJid: '6281234567890:1@s.whatsapp.net',
            meLid: '123456789@lid'
        }),
        getClockSkewMs: () => 42
    }

    const snap = getHealthSnapshot(client, {
        startedAtMs: 1_000,
        connectedAtMs: 4_000,
        now: () => 10_000,
        processUptimeSec: () => 12.5,
        cryptoBackend: 'napi',
        readMemoryUsage: () => makeMemory(120, 48),
        readContainerLimitFile: (path) => (path.includes('memory.max') ? String(512 * MIB) : 'max'),
        sendQueue: {
            stats: () => ({
                pending: 2,
                processing: true,
                sentCount: 15,
                sentLastMinute: 4,
                droppedCount: 0
            })
        },
        reconnect: {
            isActive: true,
            isPending: false,
            attempts: 0
        }
    })

    assert.equal(snap.status, 'healthy')
    assert.equal(snap.uptimeMs, 9_000)
    assert.equal(snap.processUptimeMs, 12_500)
    assert.equal(snap.connection.connected, true)
    assert.equal(snap.connection.meJid, '6281234567890:1@s.whatsapp.net')
    assert.equal(snap.connection.meLid, '123456789@lid')
    assert.equal(snap.connection.clockSkewMs, 42)
    assert.equal(snap.connection.connectedForMs, 6_000)
    assert.equal(snap.memory.rssMb, 120)
    assert.equal(snap.memory.heapUsedMb, 48)
    assert.equal(snap.memory.containerLimitBytes, 512 * MIB)
    assert.equal(snap.memory.pressure, 'ok')
    assert.equal(snap.crypto.backend, 'napi')
    assert.equal(snap.crypto.accelerated, true)
    assert.equal(snap.sendQueue?.pending, 2)
    assert.equal(snap.reconnect?.active, true)
})

test('getHealthSnapshot classifies degraded and unhealthy states accurately', () => {
    const disconnectedClient: WaHealthClientLike = {
        getState: () => ({
            connected: false,
            registered: true,
            hasQr: false,
            hasPairingCode: false
        })
    }

    const unhealthy = getHealthSnapshot(disconnectedClient, {
        cryptoBackend: 'js',
        readMemoryUsage: () => makeMemory(100),
        readContainerLimitFile: () => 'max'
    })
    assert.equal(unhealthy.status, 'unhealthy')
    assert.equal(unhealthy.crypto.accelerated, false)
    assert.equal(unhealthy.connection.connectedForMs, null)

    const reconnecting = getHealthSnapshot(disconnectedClient, {
        cryptoBackend: 'wasm',
        readMemoryUsage: () => makeMemory(100),
        readContainerLimitFile: () => 'max',
        reconnect: { isActive: true, isPending: true, attempts: 2 }
    })
    assert.equal(reconnecting.status, 'degraded')
    assert.equal(reconnecting.crypto.accelerated, true)

    const connectedClient: WaHealthClientLike = {
        getState: () => ({
            connected: true,
            registered: true,
            hasQr: false,
            hasPairingCode: false
        })
    }
    const highMem = getHealthSnapshot(connectedClient, {
        cryptoBackend: 'napi',
        readMemoryUsage: () => makeMemory(460),
        readContainerLimitFile: (path) => (path.includes('memory.max') ? String(512 * MIB) : 'max')
    })
    assert.equal(highMem.memory.pressure, 'critical')
    assert.equal(highMem.status, 'degraded')
})

test('attachGracefulShutdown runs ordered teardown on SIGTERM, prevents double run, and exits cleanly', async () => {
    const mockProc = createMockProcess()
    const order: string[] = []
    let completedReport: WaShutdownReport | null = null

    const client: WaGracefulShutdownClientLike = {
        disconnect: async () => {
            order.push('client.disconnect')
        }
    }

    const controller = attachGracefulShutdown(client, {
        processTarget: mockProc.target,
        beforeShutdown: (reason) => {
            order.push(`before:${reason}`)
        },
        reconnect: {
            stop: () => {
                order.push('reconnect.stop')
            }
        },
        watchdog: {
            stop: () => {
                order.push('watchdog.stop')
            }
        },
        sendQueue: {
            clear: (reason) => {
                order.push(`sendQueue.clear:${reason ?? ''}`)
                return 3
            }
        },
        store: {
            destroy: async () => {
                order.push('store.destroy')
            }
        },
        afterShutdown: (report) => {
            order.push(`after:${report.ok}`)
        },
        onShutdownComplete: (report) => {
            completedReport = report
        }
    })

    assert.equal(controller.isAttached(), true)
    assert.equal(mockProc.listenerCount('SIGTERM'), 1)
    assert.equal(mockProc.listenerCount('SIGINT'), 1)

    mockProc.emit('SIGTERM')
    const report = await controller.shutdown('ignored-duplicate')

    assert.equal(report.ok, true)
    assert.equal(report.timedOut, false)
    assert.equal(report.signal, 'SIGTERM')
    assert.equal(report.reason, 'signal:SIGTERM')
    assert.deepEqual(order, [
        'before:signal:SIGTERM',
        'reconnect.stop',
        'watchdog.stop',
        'sendQueue.clear:shutdown: signal:SIGTERM',
        'client.disconnect',
        'store.destroy',
        'after:true'
    ])
    assert.equal(completedReport, report)
    assert.equal(controller.isAttached(), false)
    assert.equal(mockProc.listenerCount('SIGTERM'), 0)
    assert.deepEqual(mockProc.exitCodes, [0])
})

test('attachGracefulShutdown isolates step failures and still flushes store', async () => {
    const mockProc = createMockProcess()
    let storeDestroyed = false

    const client: WaGracefulShutdownClientLike = {
        disconnect: async () => {
            throw new Error('socket already closed')
        }
    }

    const controller = attachGracefulShutdown(client, {
        processTarget: mockProc.target,
        store: {
            destroy: async () => {
                storeDestroyed = true
            }
        }
    })

    const report = await controller.shutdown('manual-stop')
    assert.equal(storeDestroyed, true)
    assert.equal(report.ok, false)
    assert.equal(report.timedOut, false)
    assert.equal(report.steps.length, 2)
    assert.equal(report.steps[0].name, 'client.disconnect')
    assert.equal(report.steps[0].ok, false)
    assert.match(report.steps[0].error?.message ?? '', /socket already closed/)
    assert.equal(report.steps[1].name, 'store.destroy')
    assert.equal(report.steps[1].ok, true)
    assert.deepEqual(mockProc.exitCodes, [])
})

test('attachGracefulShutdown enforces timeout and supports force-exit on second signal', async () => {
    const mockProc = createMockProcess()
    const disconnectGate: { release: (() => void) | null } = { release: null }

    const client: WaGracefulShutdownClientLike = {
        disconnect: () =>
            new Promise<void>((resolve) => {
                disconnectGate.release = resolve
            })
    }

    const controller = attachGracefulShutdown(client, {
        processTarget: mockProc.target,
        timeoutMs: 35,
        forceExitCode: 130,
        exitCodeOnFailure: 2
    })

    mockProc.emit('SIGINT')
    assert.equal(controller.isShuttingDown(), true)

    mockProc.emit('SIGINT')
    assert.deepEqual(mockProc.exitCodes, [130])

    const report = await controller.shutdown()
    assert.equal(report.timedOut, true)
    assert.equal(report.ok, false)
    assert.equal(
        report.steps.some((step) => step.name === 'client.disconnect' && !step.ok),
        true
    )
    assert.deepEqual(mockProc.exitCodes, [130, 2])

    disconnectGate.release?.()
})

test('attachGracefulShutdown detach removes listeners and validates options', () => {
    const mockProc = createMockProcess()
    const client: WaGracefulShutdownClientLike = { disconnect: async () => {} }

    assert.throws(() => attachGracefulShutdown(client, { timeoutMs: 0 }), /timeoutMs/)
    assert.throws(
        () =>
            getHealthSnapshot(
                {
                    getState: () => ({
                        connected: true,
                        registered: true,
                        hasQr: false,
                        hasPairingCode: false
                    })
                },
                { memoryWarnRatio: 0.9, memoryCriticalRatio: 0.8 }
            ),
        /memoryWarnRatio/
    )

    const controller = attachGracefulShutdown(client, {
        processTarget: mockProc.target,
        signals: ['SIGTERM', 'SIGTERM']
    })
    assert.equal(mockProc.listenerCount('SIGTERM'), 1)
    controller.detach()
    assert.equal(controller.isAttached(), false)
    assert.equal(mockProc.listenerCount('SIGTERM'), 0)
})
