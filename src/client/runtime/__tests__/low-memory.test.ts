import assert from 'node:assert/strict'
import test from 'node:test'

import {
    createLowMemoryProfile,
    createMemoryWatchdog,
    detectContainerMemoryLimitBytes,
    type WaMemoryPressureEvent,
    type WaMemoryTrimReport,
    type WaMemoryUsageSnapshot
} from '@client/runtime/low-memory'
import { createStore } from '@store'

const MIB = 1024 * 1024

function makeSnapshot(rssMb: number): WaMemoryUsageSnapshot {
    const rss = rssMb * MIB
    return {
        rss,
        heapTotal: Math.floor(rss * 0.6),
        heapUsed: Math.floor(rss * 0.5),
        external: 4 * MIB,
        arrayBuffers: 2 * MIB
    }
}

test('detectContainerMemoryLimitBytes prefers cgroup v2 and ignores unlimited sentinels', () => {
    const v2 = detectContainerMemoryLimitBytes(
        (filePath) => {
            if (filePath.includes('memory.max')) return '536870912\n'
            throw new Error('ENOENT')
        },
        8 * 1024 * MIB
    )
    assert.equal(v2, 512 * MIB)

    const v1Fallback = detectContainerMemoryLimitBytes(
        (filePath) => {
            if (filePath.includes('memory.max')) return 'max\n'
            if (filePath.includes('memory.limit_in_bytes')) return '268435456\n'
            throw new Error('ENOENT')
        },
        8 * 1024 * MIB
    )
    assert.equal(v1Fallback, 256 * MIB)

    const unlimited = detectContainerMemoryLimitBytes(
        (filePath) => {
            if (filePath.includes('memory.max')) return 'max\n'
            if (filePath.includes('memory.limit_in_bytes')) return '9223372036854771712\n'
            throw new Error('ENOENT')
        },
        8 * 1024 * MIB
    )
    assert.equal(unlimited, null)
})

test('createLowMemoryProfile configures tight bounds and preserves caller overrides', async () => {
    const ultra = createLowMemoryProfile({
        tier: 'ultra',
        readContainerLimitFile: () => {
            throw new Error('ENOENT')
        }
    })
    const low = createLowMemoryProfile({
        tier: 'low',
        readContainerLimitFile: (filePath) => {
            if (filePath.includes('memory.max')) return `${256 * MIB}\n`
            throw new Error('ENOENT')
        }
    })
    const balanced = createLowMemoryProfile({
        tier: 'balanced',
        readContainerLimitFile: () => {
            throw new Error('ENOENT')
        }
    })

    assert.ok(ultra.storeMemory.limits.signalSessions < low.storeMemory.limits.signalSessions)
    assert.ok(low.storeMemory.limits.signalSessions < balanced.storeMemory.limits.signalSessions)
    assert.equal(low.detectedContainerLimitBytes, 256 * MIB)
    assert.equal(low.watchdog.maxRssMb, Math.floor(256 * 0.9))
    assert.equal(low.clientOptions.history.enabled, false)
    assert.equal(low.clientOptions.linkPreview.enabled, false)
    assert.equal(low.clientOptions.media.generateThumbnail, false)
    assert.equal(low.helpers.lidPn.maxCacheEntries, 1_024)
    assert.equal(ultra.helpers.inboundGuard.maxDedupEntries, 256)
    assert.equal(low.helpers.inboundGuard.maxCooldownEntries, 128)
    assert.equal(balanced.helpers.inboundGuard.maxDedupEntries, 1_024)
    assert.equal(low.helpers.sendQueue.overflowPolicy, 'drop-oldest')

    const store = createStore({ memory: low.storeMemory })
    try {
        const merged = low.applyToClientOptions({
            store,
            sessionId: 'bot-panel',
            history: { enabled: true },
            media: { generateThumbnail: true }
        })
        assert.equal(merged.history?.enabled, true)
        assert.equal(merged.history?.requireFullSync, false)
        assert.equal(merged.media?.generateThumbnail, true)
        assert.equal(merged.media?.generateWaveform, false)
        assert.equal(merged.linkPreview?.enabled, false)
    } finally {
        await store.destroy()
    }
})

test('createMemoryWatchdog emits warn/critical, clears caches, and obeys cooldown', async () => {
    let nowMs = 1_000
    let rssMb = 100
    let gcCalls = 0
    const cleared: string[] = []
    const pressureEvents: WaMemoryPressureEvent[] = []
    const trimReports: WaMemoryTrimReport[] = []

    const storeSession = {
        groupMetadata: {
            clear: async () => {
                cleared.push('groupMetadata')
            }
        },
        chatMetadata: {
            clear: async () => {
                cleared.push('chatMetadata')
            }
        },
        deviceList: {
            clear: async () => {
                cleared.push('deviceList')
            }
        },
        messageSecret: {
            clear: async () => {
                cleared.push('messageSecret')
            }
        },
        retry: {
            clear: async () => {
                cleared.push('retry')
            }
        }
    }

    const watchdog = createMemoryWatchdog({
        maxRssMb: 200,
        warnRatio: 0.7,
        criticalRatio: 0.85,
        cooldownMs: 10_000,
        storeSession,
        caches: [
            {
                name: 'antiDelete',
                clear: () => {
                    cleared.push('antiDelete')
                    rssMb = 120
                }
            }
        ],
        runGc: true,
        gc: () => {
            gcCalls += 1
        },
        readMemoryUsage: () => makeSnapshot(rssMb),
        now: () => nowMs,
        onPressure: (event) => {
            pressureEvents.push(event)
        },
        onTrim: (report) => {
            trimReports.push(report)
        }
    })

    const okCheck = await watchdog.checkNow()
    assert.equal(okCheck.level, 'ok')
    assert.equal(okCheck.trimReport, null)
    assert.equal(pressureEvents.length, 0)

    rssMb = 150
    nowMs += 1_000
    const warnCheck = await watchdog.checkNow()
    assert.equal(warnCheck.level, 'warn')
    assert.equal(warnCheck.trimReport, null)
    assert.equal(pressureEvents.length, 1)
    assert.equal(pressureEvents[0].level, 'warn')

    rssMb = 180
    nowMs += 1_000
    const criticalCheck = await watchdog.checkNow()
    assert.equal(criticalCheck.level, 'critical')
    assert.ok(criticalCheck.trimReport)
    assert.equal(criticalCheck.trimReport.reason, 'critical')
    assert.equal(criticalCheck.trimReport.gcTriggered, true)
    assert.equal(gcCalls, 1)
    assert.equal(criticalCheck.trimReport.freedBytes, 60 * MIB)
    assert.deepEqual(cleared, [
        'groupMetadata',
        'chatMetadata',
        'deviceList',
        'messageSecret',
        'antiDelete'
    ])
    assert.equal(trimReports.length, 1)

    // Still inside cooldown: reports critical pressure without thrashing caches again.
    rssMb = 185
    nowMs += 5_000
    const throttledCheck = await watchdog.checkNow()
    assert.equal(throttledCheck.level, 'critical')
    assert.equal(throttledCheck.trimReport, null)
    assert.equal(trimReports.length, 1)

    // After cooldown expires: trims again.
    nowMs += 6_000
    const secondCritical = await watchdog.checkNow()
    assert.equal(secondCritical.level, 'critical')
    assert.ok(secondCritical.trimReport)
    assert.equal(trimReports.length, 2)

    const stats = watchdog.getStats()
    assert.equal(stats.running, false)
    assert.equal(stats.checksCount, 5)
    assert.equal(stats.warnCount, 1)
    assert.equal(stats.criticalCount, 3)
    assert.equal(stats.trimCount, 2)
})

test('createMemoryWatchdog isolates failures, supports retry clear, and stops', async () => {
    const errors: string[] = []
    let retryCleared = false
    let healthyCleared = false

    const watchdog = createMemoryWatchdog({
        maxRssMb: 256,
        intervalMs: 100,
        clearRetryCacheOnTrim: true,
        storeSession: {
            retry: {
                clear: () => {
                    retryCleared = true
                }
            }
        },
        caches: [
            {
                name: 'broken',
                clear: () => {
                    throw new Error('disk busy')
                }
            },
            {
                name: 'healthy',
                clear: () => {
                    healthyCleared = true
                }
            }
        ],
        readMemoryUsage: () => makeSnapshot(64),
        onError: (err, source) => {
            errors.push(`${source}:${err.message}`)
        }
    })

    const report = await watchdog.trimNow('manual')
    assert.equal(retryCleared, true)
    assert.equal(healthyCleared, true)
    assert.deepEqual(report.clearedTargets, ['store.retry', 'healthy'])
    assert.equal(report.failures.length, 1)
    assert.equal(report.failures[0].target, 'broken')
    assert.deepEqual(errors, ['trim:broken:disk busy'])

    watchdog.start()
    assert.equal(watchdog.isRunning(), true)
    watchdog.start()
    watchdog.stop()
    assert.equal(watchdog.isRunning(), false)
})

test('createMemoryWatchdog validates invalid options upfront', () => {
    assert.throws(() => createMemoryWatchdog({ maxRssMb: 128, maxRssBytes: 128 * MIB }))
    assert.throws(() => createMemoryWatchdog({ warnRatio: 0.9, criticalRatio: 0.85 }))
    assert.throws(() => createMemoryWatchdog({ intervalMs: 50 }))
    assert.throws(() => createMemoryWatchdog({ cooldownMs: -1 }))
})
