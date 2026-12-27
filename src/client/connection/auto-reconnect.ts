import type { WaConnectionEvent } from '@client/types'
import {
    WA_DISCONNECT_REASONS,
    WA_FAILURE_REASONS,
    WA_STREAM_SIGNALING,
    type WaDisconnectReason
} from '@protocol/stream'

export type WaConnectionCloseEvent = Extract<WaConnectionEvent, { readonly status: 'close' }>

export interface WaAutoReconnectClientLike {
    readonly connect: () => Promise<void>
    readonly on: (event: 'connection', listener: (ev: WaConnectionEvent) => void) => unknown
    readonly off: (event: 'connection', listener: (ev: WaConnectionEvent) => void) => unknown
}

export interface WaReconnectBackoffOptions {
    readonly baseDelayMs?: number
    readonly maxDelayMs?: number
    readonly factor?: number
    readonly jitterRatio?: number
    readonly random?: () => number
}

export interface WaReconnectScheduledEvent {
    readonly attempt: number
    readonly delayMs: number
    readonly isImmediateRestart: boolean
    readonly closeEvent: WaConnectionCloseEvent
}

export type WaReconnectGiveUpReason = 'terminal' | 'max_attempts' | 'stopped'

export interface WaReconnectGiveUpEvent {
    readonly reason: WaReconnectGiveUpReason
    readonly attempt: number
    readonly closeEvent: WaConnectionCloseEvent | null
}

export interface WaAutoReconnectOptions extends WaReconnectBackoffOptions {
    readonly restartDelayMs?: number
    readonly maxAttempts?: number
    readonly shouldReconnect?: (event: WaConnectionCloseEvent, attempt: number) => boolean
    readonly onSchedule?: (info: WaReconnectScheduledEvent) => void
    readonly onReconnectError?: (error: unknown, info: WaReconnectScheduledEvent) => void
    readonly onGiveUp?: (info: WaReconnectGiveUpEvent) => void
}

export interface WaAutoReconnectController {
    readonly stop: () => void
    readonly cancelPending: () => void
    readonly attempts: number
    readonly isActive: boolean
    readonly isPending: boolean
}

const DEFAULT_BASE_DELAY_MS = 1_500
const DEFAULT_MAX_DELAY_MS = 60_000
const DEFAULT_FACTOR = 2
const DEFAULT_JITTER_RATIO = 0.2
const DEFAULT_RESTART_DELAY_MS = 250

const TERMINAL_DISCONNECT_REASONS = new Set<WaDisconnectReason>([
    WA_DISCONNECT_REASONS.CLIENT_DISCONNECTED,
    WA_DISCONNECT_REASONS.COMMS_STOPPED,
    WA_DISCONNECT_REASONS.STREAM_ERROR_REPLACED,
    WA_DISCONNECT_REASONS.STREAM_ERROR_DEVICE_REMOVED,
    WA_DISCONNECT_REASONS.STREAM_ERROR_FORCE_LOGOUT,
    WA_DISCONNECT_REASONS.FAILURE_LOCKED,
    WA_DISCONNECT_REASONS.FAILURE_NOT_AUTHORIZED,
    WA_DISCONNECT_REASONS.FAILURE_BANNED,
    WA_DISCONNECT_REASONS.FAILURE_BAD_USER_AGENT,
    WA_DISCONNECT_REASONS.PRIMARY_IDENTITY_KEY_CHANGE
])

const TERMINAL_CONNECTION_CODES = new Set<number>([
    WA_FAILURE_REASONS.NOT_AUTHORIZED,
    WA_FAILURE_REASONS.TEMP_BANNED,
    WA_FAILURE_REASONS.LOCKED,
    WA_FAILURE_REASONS.BANNED,
    WA_FAILURE_REASONS.BAD_USER_AGENT,
    WA_STREAM_SIGNALING.FORCE_LOGOUT_CODE
])

export function isImmediateRestartCloseEvent(event: WaConnectionCloseEvent): boolean {
    return (
        !event.isLogout &&
        (event.reason === WA_DISCONNECT_REASONS.STREAM_ERROR_FORCE_LOGIN ||
            event.code === WA_STREAM_SIGNALING.FORCE_LOGIN_CODE)
    )
}

export function isReconnectableCloseEvent(event: WaConnectionCloseEvent): boolean {
    if (event.isLogout) {
        return false
    }
    if (TERMINAL_DISCONNECT_REASONS.has(event.reason)) {
        return false
    }
    if (event.code !== null && TERMINAL_CONNECTION_CODES.has(event.code)) {
        return false
    }
    return true
}

export function computeReconnectDelayMs(
    attempt: number,
    options: WaReconnectBackoffOptions = {}
): number {
    const safeAttempt = Math.max(1, Math.floor(attempt))
    const baseDelayMs = Math.max(0, options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS)
    const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS)
    const factor = Math.max(1, options.factor ?? DEFAULT_FACTOR)
    const jitterRatio = Math.min(1, Math.max(0, options.jitterRatio ?? DEFAULT_JITTER_RATIO))
    const random = options.random ?? Math.random

    const rawDelay = Math.min(maxDelayMs, baseDelayMs * factor ** (safeAttempt - 1))
    if (jitterRatio === 0 || rawDelay === 0) {
        return Math.round(rawDelay)
    }

    const offset = (random() * 2 - 1) * jitterRatio * rawDelay
    return Math.max(0, Math.round(Math.min(maxDelayMs, rawDelay + offset)))
}

export function attachAutoReconnect(
    client: WaAutoReconnectClientLike,
    options: WaAutoReconnectOptions = {}
): WaAutoReconnectController {
    const restartDelayMs = Math.max(0, options.restartDelayMs ?? DEFAULT_RESTART_DELAY_MS)
    const maxAttempts = options.maxAttempts ?? Number.POSITIVE_INFINITY
    const shouldReconnect =
        options.shouldReconnect ??
        ((event: WaConnectionCloseEvent) => isReconnectableCloseEvent(event))

    let active = true
    let attempts = 0
    let connecting = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastCloseEvent: WaConnectionCloseEvent | null = null

    const cancelPendingImpl = (): void => {
        if (timer !== null) {
            clearTimeout(timer)
            timer = null
        }
    }

    const scheduleNext = (
        closeEvent: WaConnectionCloseEvent,
        allowImmediateRestart: boolean
    ): void => {
        if (!active || connecting || timer !== null) {
            return
        }

        const nextAttempt = attempts + 1
        if (nextAttempt > maxAttempts) {
            options.onGiveUp?.({
                reason: 'max_attempts',
                attempt: attempts,
                closeEvent
            })
            return
        }

        if (!shouldReconnect(closeEvent, nextAttempt)) {
            options.onGiveUp?.({
                reason: 'terminal',
                attempt: attempts,
                closeEvent
            })
            return
        }

        attempts = nextAttempt
        const isImmediateRestart =
            allowImmediateRestart && nextAttempt === 1 && isImmediateRestartCloseEvent(closeEvent)
        const delayMs = isImmediateRestart
            ? restartDelayMs
            : computeReconnectDelayMs(nextAttempt, options)

        const info: WaReconnectScheduledEvent = {
            attempt: nextAttempt,
            delayMs,
            isImmediateRestart,
            closeEvent
        }
        options.onSchedule?.(info)

        timer = setTimeout(() => {
            timer = null
            if (!active) {
                return
            }
            connecting = true
            void client
                .connect()
                .then(() => {
                    connecting = false
                })
                .catch((error: unknown) => {
                    connecting = false
                    options.onReconnectError?.(error, info)
                    if (active && lastCloseEvent) {
                        scheduleNext(lastCloseEvent, false)
                    }
                })
        }, delayMs)
    }

    const onConnection = (event: WaConnectionEvent): void => {
        if (!active) {
            return
        }
        if (event.status === 'open') {
            cancelPendingImpl()
            attempts = 0
            lastCloseEvent = null
            return
        }

        lastCloseEvent = event
        if (!shouldReconnect(event, attempts + 1)) {
            cancelPendingImpl()
            options.onGiveUp?.({
                reason: 'terminal',
                attempt: attempts,
                closeEvent: event
            })
            return
        }

        scheduleNext(event, true)
    }

    client.on('connection', onConnection)

    return {
        stop: () => {
            if (!active) {
                return
            }
            active = false
            cancelPendingImpl()
            client.off('connection', onConnection)
            options.onGiveUp?.({
                reason: 'stopped',
                attempt: attempts,
                closeEvent: lastCloseEvent
            })
        },
        cancelPending: cancelPendingImpl,
        get attempts(): number {
            return attempts
        },
        get isActive(): boolean {
            return active
        },
        get isPending(): boolean {
            return timer !== null
        }
    }
}
