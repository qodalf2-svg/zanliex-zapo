import type { WaAutoReconnectController } from '@client/connection/auto-reconnect'
import type { WaSendQueue, WaSendQueueStats } from '@client/messaging/send-queue'
import {
    detectContainerMemoryLimitBytes,
    type WaMemoryPressureLevel,
    type WaMemoryUsageSnapshot,
    type WaMemoryWatchdog,
    type WaMemoryWatchdogStats
} from '@client/runtime/low-memory'
import { getNativeCryptoBackendKind } from '@crypto/nativeBackend'
import type { Logger } from '@infra/log/types'
import { toError } from '@util/primitives'

const BYTES_PER_MIB = 1024 * 1024
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000
const DEFAULT_SHUTDOWN_SIGNALS: readonly NodeJS.Signals[] = Object.freeze(['SIGTERM', 'SIGINT'])
const DEFAULT_MEMORY_WARN_RATIO = 0.75
const DEFAULT_MEMORY_CRITICAL_RATIO = 0.85

const MODULE_STARTED_AT_MS = Date.now()

export type WaHealthStatus = 'healthy' | 'degraded' | 'unhealthy'

export type WaCryptoBackendKind = 'napi' | 'wasm' | 'js'

export interface WaHealthClientStateLike {
    readonly connected: boolean
    readonly registered: boolean
    readonly hasQr: boolean
    readonly hasPairingCode: boolean
}

export interface WaHealthClientCredentialsLike {
    readonly meJid?: string | null
    readonly meLid?: string | null
}

export interface WaHealthClientLike {
    readonly getState: () => WaHealthClientStateLike
    readonly getCredentials?: () => WaHealthClientCredentialsLike | null
    readonly getClockSkewMs?: () => number | null
}

export interface WaHealthReconnectSnapshot {
    readonly active: boolean
    readonly pending: boolean
    readonly attempts: number
}

export interface WaHealthConnectionSnapshot {
    readonly connected: boolean
    readonly registered: boolean
    readonly hasQr: boolean
    readonly hasPairingCode: boolean
    readonly meJid: string | null
    readonly meLid: string | null
    readonly clockSkewMs: number | null
    readonly connectedForMs: number | null
}

export interface WaHealthMemorySnapshot {
    readonly rssBytes: number
    readonly rssMb: number
    readonly heapUsedBytes: number
    readonly heapUsedMb: number
    readonly heapTotalBytes: number
    readonly externalBytes: number
    readonly arrayBuffersBytes: number
    readonly containerLimitBytes: number | null
    readonly rssRatio: number | null
    readonly pressure: WaMemoryPressureLevel
}

export interface WaHealthCryptoSnapshot {
    readonly backend: WaCryptoBackendKind
    readonly accelerated: boolean
}

export interface WaHealthSnapshot {
    readonly status: WaHealthStatus
    readonly timestampMs: number
    readonly uptimeMs: number
    readonly processUptimeMs: number
    readonly connection: WaHealthConnectionSnapshot
    readonly memory: WaHealthMemorySnapshot
    readonly crypto: WaHealthCryptoSnapshot
    readonly sendQueue: WaSendQueueStats | null
    readonly reconnect: WaHealthReconnectSnapshot | null
    readonly watchdog: WaMemoryWatchdogStats | null
}

export interface WaHealthSnapshotOptions {
    readonly startedAtMs?: number
    readonly connectedAtMs?: number | null
    readonly sendQueue?: Pick<WaSendQueue, 'stats'>
    readonly reconnect?: Pick<WaAutoReconnectController, 'attempts' | 'isActive' | 'isPending'>
    readonly watchdog?: Pick<WaMemoryWatchdog, 'getStats'>
    readonly cryptoBackend?: WaCryptoBackendKind
    readonly readMemoryUsage?: () => WaMemoryUsageSnapshot
    readonly readContainerLimitFile?: (filePath: string) => string
    readonly processUptimeSec?: () => number
    readonly now?: () => number
    readonly memoryWarnRatio?: number
    readonly memoryCriticalRatio?: number
}

export interface WaGracefulShutdownClientLike {
    readonly disconnect: () => Promise<void>
}

export interface WaShutdownStoppableLike {
    readonly stop: () => void | Promise<void>
}

export interface WaShutdownSendQueueLike {
    readonly clear: (reason?: string) => number
}

export interface WaShutdownStoreLike {
    readonly destroy: () => Promise<void>
}

export interface WaShutdownProcessLike {
    readonly on: (signal: NodeJS.Signals, listener: () => void) => unknown
    readonly off: (signal: NodeJS.Signals, listener: () => void) => unknown
    readonly exit: (code?: number) => unknown
}

export interface WaShutdownStepResult {
    readonly name: string
    readonly ok: boolean
    readonly durationMs: number
    readonly error: Error | null
}

export interface WaShutdownReport {
    readonly reason: string
    readonly signal: NodeJS.Signals | null
    readonly ok: boolean
    readonly timedOut: boolean
    readonly startedAtMs: number
    readonly finishedAtMs: number
    readonly durationMs: number
    readonly steps: readonly WaShutdownStepResult[]
}

export interface WaGracefulShutdownOptions {
    readonly signals?: readonly NodeJS.Signals[]
    readonly timeoutMs?: number
    readonly reconnect?: WaShutdownStoppableLike | null
    readonly watchdog?: WaShutdownStoppableLike | null
    readonly sendQueue?: WaShutdownSendQueueLike | null
    readonly store?: WaShutdownStoreLike | null
    readonly beforeShutdown?: (reason: string) => void | Promise<void>
    readonly afterShutdown?: (report: WaShutdownReport) => void | Promise<void>
    readonly onShutdownStart?: (reason: string, signal: NodeJS.Signals | null) => void
    readonly onShutdownComplete?: (report: WaShutdownReport) => void
    readonly exitOnSignal?: boolean
    readonly exitOnManualShutdown?: boolean
    readonly forceExitOnSecondSignal?: boolean
    readonly exitCodeOnSuccess?: number
    readonly exitCodeOnFailure?: number
    readonly forceExitCode?: number
    readonly logger?: Logger
    readonly processTarget?: WaShutdownProcessLike
    readonly now?: () => number
}

export interface WaGracefulShutdownController {
    readonly shutdown: (reason?: string) => Promise<WaShutdownReport>
    readonly detach: () => void
    readonly isAttached: () => boolean
    readonly isShuttingDown: () => boolean
    readonly getReport: () => WaShutdownReport | null
}

function roundMb(bytes: number): number {
    return Math.round((bytes / BYTES_PER_MIB) * 100) / 100
}

function assertRatio(value: number, name: string): number {
    if (!Number.isFinite(value) || value <= 0 || value > 1) {
        throw new Error(`${name} must be a finite number in (0, 1]`)
    }
    return value
}

function assertPositiveSafeInteger(value: number, name: string): number {
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new Error(`${name} must be a positive safe integer`)
    }
    return value
}

function defaultProcessTarget(): WaShutdownProcessLike {
    return {
        on: (signal, listener) => process.on(signal, listener),
        off: (signal, listener) => process.off(signal, listener),
        exit: (code) => process.exit(code)
    }
}

export function getHealthSnapshot(
    client: WaHealthClientLike,
    options: WaHealthSnapshotOptions = {}
): WaHealthSnapshot {
    const warnRatio = assertRatio(
        options.memoryWarnRatio ?? DEFAULT_MEMORY_WARN_RATIO,
        'memoryWarnRatio'
    )
    const criticalRatio = assertRatio(
        options.memoryCriticalRatio ?? DEFAULT_MEMORY_CRITICAL_RATIO,
        'memoryCriticalRatio'
    )
    if (warnRatio >= criticalRatio) {
        throw new Error('memoryWarnRatio must be lower than memoryCriticalRatio')
    }

    const now = options.now ?? Date.now
    const timestampMs = now()
    const startedAtMs = options.startedAtMs ?? MODULE_STARTED_AT_MS
    const uptimeMs = Math.max(0, timestampMs - startedAtMs)
    const processUptimeSec = options.processUptimeSec ?? (() => process.uptime())
    const processUptimeMs = Math.max(0, Math.round(processUptimeSec() * 1000))

    const state = client.getState()
    const credentials = client.getCredentials ? client.getCredentials() : null
    const clockSkewMs = client.getClockSkewMs ? client.getClockSkewMs() : null
    const connectedForMs =
        state.connected && options.connectedAtMs !== undefined && options.connectedAtMs !== null
            ? Math.max(0, timestampMs - options.connectedAtMs)
            : null

    const readMemoryUsage = options.readMemoryUsage ?? (() => process.memoryUsage())
    const mem = readMemoryUsage()
    const containerLimitBytes = detectContainerMemoryLimitBytes(options.readContainerLimitFile)
    const watchdogStats = options.watchdog ? options.watchdog.getStats() : null
    const budgetBytes = watchdogStats ? watchdogStats.maxRssBytes : containerLimitBytes
    const rssRatio = budgetBytes && budgetBytes > 0 ? mem.rss / budgetBytes : null

    let pressure: WaMemoryPressureLevel = 'ok'
    if (watchdogStats && watchdogStats.lastLevel !== null) {
        pressure = watchdogStats.lastLevel
    } else if (rssRatio !== null) {
        if (rssRatio >= criticalRatio) {
            pressure = 'critical'
        } else if (rssRatio >= warnRatio) {
            pressure = 'warn'
        }
    }

    const backend = options.cryptoBackend ?? getNativeCryptoBackendKind()
    const sendQueue = options.sendQueue ? options.sendQueue.stats() : null
    const reconnect: WaHealthReconnectSnapshot | null = options.reconnect
        ? Object.freeze({
              active: options.reconnect.isActive,
              pending: options.reconnect.isPending,
              attempts: options.reconnect.attempts
          })
        : null

    let status: WaHealthStatus
    if (!state.connected) {
        status =
            reconnect?.pending || state.hasQr || state.hasPairingCode ? 'degraded' : 'unhealthy'
    } else {
        status = pressure === 'ok' ? 'healthy' : 'degraded'
    }

    return Object.freeze({
        status,
        timestampMs,
        uptimeMs,
        processUptimeMs,
        connection: Object.freeze({
            connected: state.connected,
            registered: state.registered,
            hasQr: state.hasQr,
            hasPairingCode: state.hasPairingCode,
            meJid: credentials?.meJid ?? null,
            meLid: credentials?.meLid ?? null,
            clockSkewMs,
            connectedForMs
        }),
        memory: Object.freeze({
            rssBytes: mem.rss,
            rssMb: roundMb(mem.rss),
            heapUsedBytes: mem.heapUsed,
            heapUsedMb: roundMb(mem.heapUsed),
            heapTotalBytes: mem.heapTotal,
            externalBytes: mem.external,
            arrayBuffersBytes: mem.arrayBuffers,
            containerLimitBytes,
            rssRatio,
            pressure
        }),
        crypto: Object.freeze({
            backend,
            accelerated: backend !== 'js'
        }),
        sendQueue,
        reconnect,
        watchdog: watchdogStats
    })
}

export function attachGracefulShutdown(
    client: WaGracefulShutdownClientLike,
    options: WaGracefulShutdownOptions = {}
): WaGracefulShutdownController {
    const timeoutMs = assertPositiveSafeInteger(
        options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
        'timeoutMs'
    )
    const signals = [...new Set(options.signals ?? DEFAULT_SHUTDOWN_SIGNALS)]
    const exitOnSignal = options.exitOnSignal ?? true
    const exitOnManualShutdown = options.exitOnManualShutdown ?? false
    const forceExitOnSecondSignal = options.forceExitOnSecondSignal ?? true
    const exitCodeOnSuccess = options.exitCodeOnSuccess ?? 0
    const exitCodeOnFailure = options.exitCodeOnFailure ?? 1
    const forceExitCode = options.forceExitCode ?? 1
    const processTarget = options.processTarget ?? defaultProcessTarget()
    const now = options.now ?? Date.now

    let attached = false
    let shuttingDown = false
    let inFlight: Promise<WaShutdownReport> | null = null
    let lastReport: WaShutdownReport | null = null
    const listeners = new Map<NodeJS.Signals, () => void>()

    const detach = (): void => {
        if (!attached) {
            return
        }
        for (const [signal, listener] of listeners) {
            processTarget.off(signal, listener)
        }
        listeners.clear()
        attached = false
    }

    const executeShutdown = async (
        reason: string,
        signal: NodeJS.Signals | null
    ): Promise<WaShutdownReport> => {
        const startedAtMs = now()
        shuttingDown = true

        try {
            options.onShutdownStart?.(reason, signal)
        } catch (error) {
            options.logger?.warn('graceful shutdown start hook threw', {
                reason,
                message: toError(error).message
            })
        }

        const steps: WaShutdownStepResult[] = []
        let timedOut = false
        let activeStepName: string | null = null

        const plannedSteps: Array<{
            readonly name: string
            readonly run: () => void | Promise<void>
        }> = []

        if (options.beforeShutdown) {
            const hook = options.beforeShutdown
            plannedSteps.push({ name: 'beforeShutdown', run: () => hook(reason) })
        }
        if (options.reconnect) {
            const reconnect = options.reconnect
            plannedSteps.push({ name: 'reconnect.stop', run: () => reconnect.stop() })
        }
        if (options.watchdog) {
            const watchdog = options.watchdog
            plannedSteps.push({ name: 'watchdog.stop', run: () => watchdog.stop() })
        }
        if (options.sendQueue) {
            const sendQueue = options.sendQueue
            plannedSteps.push({
                name: 'sendQueue.clear',
                run: () => {
                    sendQueue.clear(`shutdown: ${reason}`)
                }
            })
        }
        plannedSteps.push({ name: 'client.disconnect', run: () => client.disconnect() })
        if (options.store) {
            const store = options.store
            plannedSteps.push({ name: 'store.destroy', run: () => store.destroy() })
        }

        const runAllSteps = async (): Promise<void> => {
            for (const step of plannedSteps) {
                if (timedOut) {
                    break
                }
                activeStepName = step.name
                const stepStartedAt = now()
                try {
                    await step.run()
                    steps.push(
                        Object.freeze({
                            name: step.name,
                            ok: true,
                            durationMs: Math.max(0, now() - stepStartedAt),
                            error: null
                        })
                    )
                } catch (error) {
                    const err = toError(error)
                    steps.push(
                        Object.freeze({
                            name: step.name,
                            ok: false,
                            durationMs: Math.max(0, now() - stepStartedAt),
                            error: err
                        })
                    )
                    options.logger?.warn('graceful shutdown step failed', {
                        step: step.name,
                        message: err.message
                    })
                } finally {
                    activeStepName = null
                }
            }
        }

        let timeoutHandle: ReturnType<typeof setTimeout> | null = null
        const timeoutPromise = new Promise<void>((resolve) => {
            timeoutHandle = setTimeout(() => {
                timedOut = true
                if (activeStepName !== null) {
                    steps.push(
                        Object.freeze({
                            name: activeStepName,
                            ok: false,
                            durationMs: Math.max(0, now() - startedAtMs),
                            error: new Error(
                                `shutdown timed out after ${timeoutMs}ms during ${activeStepName}`
                            )
                        })
                    )
                }
                resolve()
            }, timeoutMs)
        })

        try {
            await Promise.race([runAllSteps(), timeoutPromise])
        } finally {
            if (timeoutHandle !== null) {
                clearTimeout(timeoutHandle)
                timeoutHandle = null
            }
        }

        const finishedAtMs = now()
        const ok = !timedOut && steps.every((step) => step.ok)
        const report: WaShutdownReport = Object.freeze({
            reason,
            signal,
            ok,
            timedOut,
            startedAtMs,
            finishedAtMs,
            durationMs: Math.max(0, finishedAtMs - startedAtMs),
            steps: Object.freeze([...steps])
        })

        lastReport = report
        shuttingDown = false
        detach()

        if (options.afterShutdown) {
            try {
                await options.afterShutdown(report)
            } catch (error) {
                options.logger?.warn('graceful shutdown afterShutdown hook threw', {
                    message: toError(error).message
                })
            }
        }
        if (options.onShutdownComplete) {
            try {
                options.onShutdownComplete(report)
            } catch (error) {
                options.logger?.warn('graceful shutdown onShutdownComplete hook threw', {
                    message: toError(error).message
                })
            }
        }

        const shouldExit = signal !== null ? exitOnSignal : exitOnManualShutdown
        if (shouldExit) {
            processTarget.exit(ok ? exitCodeOnSuccess : exitCodeOnFailure)
        }

        return report
    }

    const triggerShutdown = (
        reason: string,
        signal: NodeJS.Signals | null
    ): Promise<WaShutdownReport> => {
        if (inFlight !== null) {
            return inFlight
        }
        inFlight = executeShutdown(reason, signal)
        return inFlight
    }

    for (const signal of signals) {
        const listener = (): void => {
            if (inFlight !== null) {
                if (forceExitOnSecondSignal) {
                    processTarget.exit(forceExitCode)
                }
                return
            }
            void triggerShutdown(`signal:${signal}`, signal)
        }
        listeners.set(signal, listener)
        processTarget.on(signal, listener)
    }
    attached = listeners.size > 0

    return Object.freeze({
        shutdown: (reason = 'manual') => triggerShutdown(reason, null),
        detach,
        isAttached: () => attached,
        isShuttingDown: () => shuttingDown,
        getReport: () => lastReport
    })
}
