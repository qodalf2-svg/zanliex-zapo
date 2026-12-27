import { readFileSync } from 'node:fs'
import { totalmem } from 'node:os'

import type { WaInboundGuardOptions } from '@client/messaging/inbound-guard'
import type { WaLidPnResolverOptions } from '@client/messaging/lid-pn'
import type { WaSendQueueOptions } from '@client/messaging/send-queue'
import type {
    WaAddonOptions,
    WaClientOptions,
    WaHistorySyncOptions,
    WaMediaOptions,
    WaWriteBehindOptions
} from '@client/types'
import type { Logger } from '@infra/log/types'
import type { WaLinkPreviewOptions } from '@message/addons/link-preview/types'
import type { WaAntiDeleteCacheOptions } from '@message/kinds/anti-delete'
import type { WaPollVoteTrackerOptions } from '@message/kinds/poll'
import type { WaCreateStoreOptions, WaStoreMemoryLimitSelection } from '@store/types'
import { toError } from '@util/primitives'

const BYTES_PER_MIB = 1024 * 1024
const CGROUP_V2_MEMORY_MAX_PATH = '/sys/fs/cgroup/memory.max'
const CGROUP_V1_MEMORY_LIMIT_PATH = '/sys/fs/cgroup/memory/memory.limit_in_bytes'
const CGROUP_UNLIMITED_CEILING_BYTES = 1_000_000_000_000_000

const DEFAULT_FALLBACK_MAX_RSS_MB = 384
const DEFAULT_WARN_RATIO = 0.75
const DEFAULT_CRITICAL_RATIO = 0.85
const DEFAULT_INTERVAL_MS = 15_000
const DEFAULT_COOLDOWN_MS = 30_000
const MIN_INTERVAL_MS = 100
const CONTAINER_HEADROOM_FACTOR = 0.9

export type WaLowMemoryTier = 'ultra' | 'low' | 'balanced'

export type WaMemoryPressureLevel = 'ok' | 'warn' | 'critical'

export type WaLowMemoryStoreCacheTtlMs = NonNullable<
    NonNullable<WaCreateStoreOptions['memory']>['cacheTtlMs']
>

export type WaLowMemoryCacheLayerOptions = Pick<
    NonNullable<WaCreateStoreOptions['cacheLayer']>,
    'limits' | 'ttlMs'
>

export interface WaLowMemoryClientOptions {
    readonly history: WaHistorySyncOptions
    readonly chatEvents: NonNullable<WaClientOptions['chatEvents']>
    readonly markOnlineOnConnect: boolean
    readonly writeBehind: WaWriteBehindOptions
    readonly linkPreview: WaLinkPreviewOptions
    readonly media: WaMediaOptions
    readonly addons: WaAddonOptions
}

export interface WaLowMemoryHelperPresets {
    readonly inboundGuard: Pick<WaInboundGuardOptions, 'maxDedupEntries' | 'maxCooldownEntries'>
    readonly lidPn: Pick<WaLidPnResolverOptions, 'maxCacheEntries'>
    readonly antiDelete: Pick<WaAntiDeleteCacheOptions, 'maxEntries' | 'ttlMs'>
    readonly pollTracker: Pick<WaPollVoteTrackerOptions, 'maxPolls'>
    readonly sendQueue: Pick<WaSendQueueOptions, 'maxQueueSize' | 'overflowPolicy'>
}

export interface WaLowMemoryWatchdogDefaults {
    readonly maxRssMb: number
    readonly warnRatio: number
    readonly criticalRatio: number
    readonly intervalMs: number
    readonly cooldownMs: number
}

export interface WaLowMemoryProfileOptions {
    readonly tier?: WaLowMemoryTier
    readonly enableHistorySync?: boolean
    readonly enableLinkPreview?: boolean
    readonly enableAutoDecryptAddons?: boolean
    readonly maxRssMb?: number
    readonly storeMemoryLimits?: Partial<WaStoreMemoryLimitSelection>
    readonly storeCacheTtlMs?: Partial<WaLowMemoryStoreCacheTtlMs>
    readonly readContainerLimitFile?: (filePath: string) => string
}

export interface WaLowMemoryProfile {
    readonly tier: WaLowMemoryTier
    readonly detectedContainerLimitBytes: number | null
    readonly storeMemory: {
        readonly limits: Readonly<Required<WaStoreMemoryLimitSelection>>
        readonly cacheTtlMs: Readonly<Required<WaLowMemoryStoreCacheTtlMs>>
    }
    readonly cacheLayer: WaLowMemoryCacheLayerOptions
    readonly clientOptions: WaLowMemoryClientOptions
    readonly helpers: WaLowMemoryHelperPresets
    readonly watchdog: WaLowMemoryWatchdogDefaults
    readonly applyToClientOptions: (options: WaClientOptions) => WaClientOptions
}

export interface WaMemoryUsageSnapshot {
    readonly rss: number
    readonly heapTotal: number
    readonly heapUsed: number
    readonly external: number
    readonly arrayBuffers: number
}

export interface WaClearableMemoryCache {
    readonly clear: () => void | Promise<void>
}

export interface WaNamedMemoryCacheTarget {
    readonly name: string
    readonly clear: () => void | Promise<void>
}

export interface WaMemoryTrimmableStoreSession {
    readonly groupMetadata?: WaClearableMemoryCache
    readonly chatMetadata?: WaClearableMemoryCache
    readonly deviceList?: WaClearableMemoryCache
    readonly messageSecret?: WaClearableMemoryCache
    readonly retry?: WaClearableMemoryCache
}

export interface WaMemoryPressureEvent {
    readonly level: Exclude<WaMemoryPressureLevel, 'ok'>
    readonly rssBytes: number
    readonly maxRssBytes: number
    readonly ratio: number
    readonly snapshot: WaMemoryUsageSnapshot
    readonly timestampMs: number
}

export interface WaMemoryTrimFailure {
    readonly target: string
    readonly error: Error
}

export interface WaMemoryTrimReport {
    readonly reason: 'critical' | 'manual'
    readonly timestampMs: number
    readonly rssBeforeBytes: number
    readonly rssAfterBytes: number
    readonly freedBytes: number
    readonly clearedTargets: readonly string[]
    readonly failures: readonly WaMemoryTrimFailure[]
    readonly gcTriggered: boolean
}

export interface WaMemoryCheckResult {
    readonly level: WaMemoryPressureLevel
    readonly rssBytes: number
    readonly maxRssBytes: number
    readonly ratio: number
    readonly snapshot: WaMemoryUsageSnapshot
    readonly timestampMs: number
    readonly trimReport: WaMemoryTrimReport | null
}

export interface WaMemoryWatchdogStats {
    readonly running: boolean
    readonly maxRssBytes: number
    readonly warnBytes: number
    readonly criticalBytes: number
    readonly checksCount: number
    readonly warnCount: number
    readonly criticalCount: number
    readonly trimCount: number
    readonly lastLevel: WaMemoryPressureLevel | null
    readonly lastCheckAtMs: number | null
    readonly lastTrimAtMs: number | null
    readonly lastSnapshot: WaMemoryUsageSnapshot | null
}

export interface WaMemoryWatchdogOptions {
    readonly maxRssBytes?: number
    readonly maxRssMb?: number
    readonly warnRatio?: number
    readonly criticalRatio?: number
    readonly intervalMs?: number
    readonly cooldownMs?: number
    readonly storeSession?: WaMemoryTrimmableStoreSession
    readonly clearRetryCacheOnTrim?: boolean
    readonly caches?: readonly WaNamedMemoryCacheTarget[]
    readonly runGc?: boolean
    readonly autoStart?: boolean
    readonly onPressure?: (event: WaMemoryPressureEvent) => void | Promise<void>
    readonly onTrim?: (report: WaMemoryTrimReport) => void | Promise<void>
    readonly onError?: (error: Error, source: string) => void
    readonly logger?: Logger
    readonly readMemoryUsage?: () => WaMemoryUsageSnapshot
    readonly now?: () => number
    readonly gc?: () => void
    readonly readContainerLimitFile?: (filePath: string) => string
}

export interface WaMemoryWatchdog {
    readonly start: () => void
    readonly stop: () => void
    readonly isRunning: () => boolean
    readonly checkNow: () => Promise<WaMemoryCheckResult>
    readonly trimNow: (reason?: 'critical' | 'manual') => Promise<WaMemoryTrimReport>
    readonly getStats: () => WaMemoryWatchdogStats
}

interface TierSpec {
    readonly limits: Readonly<Required<WaStoreMemoryLimitSelection>>
    readonly cacheTtlMs: Readonly<Required<WaLowMemoryStoreCacheTtlMs>>
    readonly cacheLayer: WaLowMemoryCacheLayerOptions
    readonly writeBehind: Required<WaWriteBehindOptions>
    readonly helpers: WaLowMemoryHelperPresets
    readonly watchdog: WaLowMemoryWatchdogDefaults
}

const TIER_SPECS: Readonly<Record<WaLowMemoryTier, TierSpec>> = Object.freeze({
    ultra: {
        limits: Object.freeze({
            appStateSyncKeys: 64,
            appStateCollectionEntries: 512,
            signalPreKeys: 128,
            signalSessions: 512,
            signalRemoteIdentities: 512,
            senderKeys: 256,
            senderDistributions: 256,
            groupMetadataGroups: 64,
            chatMetadataChats: 128,
            deviceListUsers: 256,
            messages: 128,
            messageSecrets: 256,
            retryOutboundMessages: 64,
            retryInboundCounters: 128,
            threads: 128,
            contacts: 256,
            privacyTokens: 256
        }),
        cacheTtlMs: Object.freeze({
            retryMs: 30_000,
            groupMetadataMs: 2 * 60_000,
            chatMetadataMs: 5 * 60_000,
            deviceListMs: 2 * 60_000,
            messageSecretMs: 5 * 60_000
        }),
        cacheLayer: Object.freeze({
            limits: Object.freeze({
                session: 128,
                identity: 128,
                senderKey: 64,
                privacyToken: 64
            }),
            ttlMs: Object.freeze({
                sessionMs: 5 * 60_000,
                identityMs: 5 * 60_000,
                senderKeyMs: 5 * 60_000,
                privacyTokenMs: 5 * 60_000
            })
        }),
        writeBehind: Object.freeze({
            maxPendingKeys: 128,
            maxWriteConcurrency: 2,
            flushTimeoutMs: 5_000
        }),
        helpers: Object.freeze({
            lidPn: Object.freeze({ maxCacheEntries: 512 }),
            inboundGuard: Object.freeze({ maxDedupEntries: 256, maxCooldownEntries: 64 }),
            antiDelete: Object.freeze({ maxEntries: 100, ttlMs: 10 * 60_000 }),
            pollTracker: Object.freeze({ maxPolls: 32 }),
            sendQueue: Object.freeze({ maxQueueSize: 32, overflowPolicy: 'drop-oldest' as const })
        }),
        watchdog: Object.freeze({
            maxRssMb: 200,
            warnRatio: 0.72,
            criticalRatio: 0.84,
            intervalMs: 10_000,
            cooldownMs: 20_000
        })
    },
    low: {
        limits: Object.freeze({
            appStateSyncKeys: 128,
            appStateCollectionEntries: 1_500,
            signalPreKeys: 256,
            signalSessions: 1_500,
            signalRemoteIdentities: 1_500,
            senderKeys: 512,
            senderDistributions: 512,
            groupMetadataGroups: 150,
            chatMetadataChats: 300,
            deviceListUsers: 512,
            messages: 250,
            messageSecrets: 512,
            retryOutboundMessages: 128,
            retryInboundCounters: 256,
            threads: 256,
            contacts: 512,
            privacyTokens: 512
        }),
        cacheTtlMs: Object.freeze({
            retryMs: 45_000,
            groupMetadataMs: 3 * 60_000,
            chatMetadataMs: 10 * 60_000,
            deviceListMs: 3 * 60_000,
            messageSecretMs: 10 * 60_000
        }),
        cacheLayer: Object.freeze({
            limits: Object.freeze({
                session: 256,
                identity: 256,
                senderKey: 128,
                privacyToken: 128
            }),
            ttlMs: Object.freeze({
                sessionMs: 10 * 60_000,
                identityMs: 10 * 60_000,
                senderKeyMs: 10 * 60_000,
                privacyTokenMs: 10 * 60_000
            })
        }),
        writeBehind: Object.freeze({
            maxPendingKeys: 256,
            maxWriteConcurrency: 4,
            flushTimeoutMs: 5_000
        }),
        helpers: Object.freeze({
            lidPn: Object.freeze({ maxCacheEntries: 1_024 }),
            inboundGuard: Object.freeze({ maxDedupEntries: 512, maxCooldownEntries: 128 }),
            antiDelete: Object.freeze({ maxEntries: 200, ttlMs: 15 * 60_000 }),
            pollTracker: Object.freeze({ maxPolls: 64 }),
            sendQueue: Object.freeze({ maxQueueSize: 64, overflowPolicy: 'drop-oldest' as const })
        }),
        watchdog: Object.freeze({
            maxRssMb: 384,
            warnRatio: 0.75,
            criticalRatio: 0.85,
            intervalMs: 15_000,
            cooldownMs: 30_000
        })
    },
    balanced: {
        limits: Object.freeze({
            appStateSyncKeys: 256,
            appStateCollectionEntries: 4_000,
            signalPreKeys: 512,
            signalSessions: 4_000,
            signalRemoteIdentities: 4_000,
            senderKeys: 1_500,
            senderDistributions: 1_500,
            groupMetadataGroups: 400,
            chatMetadataChats: 1_000,
            deviceListUsers: 2_000,
            messages: 1_000,
            messageSecrets: 1_500,
            retryOutboundMessages: 256,
            retryInboundCounters: 512,
            threads: 1_000,
            contacts: 2_000,
            privacyTokens: 1_500
        }),
        cacheTtlMs: Object.freeze({
            retryMs: 60_000,
            groupMetadataMs: 5 * 60_000,
            chatMetadataMs: 15 * 60_000,
            deviceListMs: 5 * 60_000,
            messageSecretMs: 15 * 60_000
        }),
        cacheLayer: Object.freeze({
            limits: Object.freeze({
                session: 512,
                identity: 512,
                senderKey: 256,
                privacyToken: 256
            }),
            ttlMs: Object.freeze({
                sessionMs: 20 * 60_000,
                identityMs: 20 * 60_000,
                senderKeyMs: 20 * 60_000,
                privacyTokenMs: 20 * 60_000
            })
        }),
        writeBehind: Object.freeze({
            maxPendingKeys: 512,
            maxWriteConcurrency: 6,
            flushTimeoutMs: 10_000
        }),
        helpers: Object.freeze({
            lidPn: Object.freeze({ maxCacheEntries: 2_500 }),
            inboundGuard: Object.freeze({ maxDedupEntries: 1_024, maxCooldownEntries: 256 }),
            antiDelete: Object.freeze({ maxEntries: 350, ttlMs: 20 * 60_000 }),
            pollTracker: Object.freeze({ maxPolls: 128 }),
            sendQueue: Object.freeze({ maxQueueSize: 128, overflowPolicy: 'drop-oldest' as const })
        }),
        watchdog: Object.freeze({
            maxRssMb: 768,
            warnRatio: 0.78,
            criticalRatio: 0.88,
            intervalMs: 20_000,
            cooldownMs: 30_000
        })
    }
})

function defaultReadContainerLimitFile(filePath: string): string {
    return readFileSync(filePath, 'utf8')
}

function parseCgroupMemoryBytes(raw: string, hostTotalBytes: number): number | null {
    const trimmed = raw.trim()
    if (!trimmed || trimmed === 'max') {
        return null
    }
    if (!/^\d+$/.test(trimmed)) {
        return null
    }
    const parsed = Number(trimmed)
    // Cgroup v1 reports ~9e18 (LONG_MAX page-aligned) when no container memory cap is set.
    const maxSaneLimit =
        hostTotalBytes > 0
            ? Math.min(CGROUP_UNLIMITED_CEILING_BYTES, hostTotalBytes * 2)
            : CGROUP_UNLIMITED_CEILING_BYTES
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed >= maxSaneLimit) {
        return null
    }
    return parsed
}

export function detectContainerMemoryLimitBytes(
    readFileImpl: (filePath: string) => string = defaultReadContainerLimitFile,
    hostTotalBytes: number = totalmem()
): number | null {
    for (const candidatePath of [CGROUP_V2_MEMORY_MAX_PATH, CGROUP_V1_MEMORY_LIMIT_PATH]) {
        try {
            const raw = readFileImpl(candidatePath)
            const parsed = parseCgroupMemoryBytes(raw, hostTotalBytes)
            if (parsed !== null) {
                return parsed
            }
        } catch {
            continue
        }
    }
    return null
}

function assertPositiveNumber(value: number, name: string): number {
    if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`${name} must be a positive finite number`)
    }
    return value
}

function assertPositiveSafeInteger(value: number, name: string, min = 1): number {
    if (!Number.isSafeInteger(value) || value < min) {
        throw new Error(`${name} must be a safe integer >= ${min}`)
    }
    return value
}

function assertNonNegativeSafeInteger(value: number, name: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`${name} must be a non-negative safe integer`)
    }
    return value
}

function mergeDefinedFields<T extends object>(base: Readonly<T>, overrides?: Partial<T>): T {
    if (!overrides) {
        return { ...base }
    }
    const out = { ...base } as Record<string, unknown>
    for (const [key, value] of Object.entries(overrides)) {
        if (value !== undefined) {
            out[key] = value
        }
    }
    return out as T
}

export function createLowMemoryProfile(
    options: WaLowMemoryProfileOptions = {}
): WaLowMemoryProfile {
    const tier: WaLowMemoryTier = options.tier ?? 'low'
    const spec = TIER_SPECS[tier]
    if (!spec) {
        throw new Error(`unknown low-memory tier "${String(tier)}"`)
    }

    const detectedContainerLimitBytes = detectContainerMemoryLimitBytes(
        options.readContainerLimitFile
    )
    const limits = mergeDefinedFields<Required<WaStoreMemoryLimitSelection>>(
        spec.limits,
        options.storeMemoryLimits
    )
    const cacheTtlMs = mergeDefinedFields<Required<WaLowMemoryStoreCacheTtlMs>>(
        spec.cacheTtlMs,
        options.storeCacheTtlMs
    )

    for (const [key, value] of Object.entries(limits)) {
        assertPositiveSafeInteger(value, `storeMemoryLimits.${key}`)
    }
    for (const [key, value] of Object.entries(cacheTtlMs)) {
        assertPositiveSafeInteger(value, `storeCacheTtlMs.${key}`)
    }

    let resolvedMaxRssMb = spec.watchdog.maxRssMb
    if (options.maxRssMb !== undefined) {
        resolvedMaxRssMb = assertPositiveNumber(options.maxRssMb, 'maxRssMb')
    } else if (detectedContainerLimitBytes !== null) {
        const containerBudgetMb = Math.max(
            64,
            Math.floor((detectedContainerLimitBytes * CONTAINER_HEADROOM_FACTOR) / BYTES_PER_MIB)
        )
        resolvedMaxRssMb = Math.min(spec.watchdog.maxRssMb, containerBudgetMb)
    }

    const clientOptions: WaLowMemoryClientOptions = Object.freeze({
        history: Object.freeze({
            enabled: options.enableHistorySync ?? false,
            requireFullSync: false,
            groupBundles: false
        }),
        chatEvents: Object.freeze({
            emitSnapshotMutations: false
        }),
        markOnlineOnConnect: false,
        writeBehind: spec.writeBehind,
        linkPreview: Object.freeze({
            enabled: options.enableLinkPreview ?? false
        }),
        media: Object.freeze({
            generateThumbnail: false,
            generateProbe: false,
            generateWaveform: false,
            generateStickerThumbnail: false,
            normalizeVoiceNote: false
        }),
        addons: Object.freeze({
            autoDecrypt: options.enableAutoDecryptAddons ?? true,
            persistAllSecrets: false
        })
    })

    const watchdog: WaLowMemoryWatchdogDefaults = Object.freeze({
        ...spec.watchdog,
        maxRssMb: resolvedMaxRssMb
    })

    const applyToClientOptions = (overrides: WaClientOptions): WaClientOptions => ({
        ...clientOptions,
        ...overrides,
        history: {
            ...clientOptions.history,
            ...overrides.history
        },
        chatEvents: {
            ...clientOptions.chatEvents,
            ...overrides.chatEvents
        },
        writeBehind: {
            ...clientOptions.writeBehind,
            ...overrides.writeBehind
        },
        linkPreview: {
            ...clientOptions.linkPreview,
            ...overrides.linkPreview
        },
        media: {
            ...clientOptions.media,
            ...overrides.media
        },
        addons: {
            ...clientOptions.addons,
            ...overrides.addons
        }
    })

    return Object.freeze({
        tier,
        detectedContainerLimitBytes,
        storeMemory: Object.freeze({
            limits: Object.freeze(limits),
            cacheTtlMs: Object.freeze(cacheTtlMs)
        }),
        cacheLayer: spec.cacheLayer,
        clientOptions,
        helpers: spec.helpers,
        watchdog,
        applyToClientOptions
    })
}

function buildTrimTargets(
    storeSession: WaMemoryTrimmableStoreSession | undefined,
    clearRetryCacheOnTrim: boolean,
    customCaches: readonly WaNamedMemoryCacheTarget[] | undefined
): readonly WaNamedMemoryCacheTarget[] {
    const targets: WaNamedMemoryCacheTarget[] = []
    if (storeSession) {
        if (storeSession.groupMetadata) {
            const cache = storeSession.groupMetadata
            targets.push({ name: 'store.groupMetadata', clear: () => cache.clear() })
        }
        if (storeSession.chatMetadata) {
            const cache = storeSession.chatMetadata
            targets.push({ name: 'store.chatMetadata', clear: () => cache.clear() })
        }
        if (storeSession.deviceList) {
            const cache = storeSession.deviceList
            targets.push({ name: 'store.deviceList', clear: () => cache.clear() })
        }
        if (storeSession.messageSecret) {
            const cache = storeSession.messageSecret
            targets.push({ name: 'store.messageSecret', clear: () => cache.clear() })
        }
        // Keep retry payloads by default so active resend requests survive transient RSS spikes.
        if (clearRetryCacheOnTrim && storeSession.retry) {
            const cache = storeSession.retry
            targets.push({ name: 'store.retry', clear: () => cache.clear() })
        }
    }
    if (customCaches) {
        for (const entry of customCaches) {
            targets.push(entry)
        }
    }
    return targets
}

function resolveDefaultGc(): (() => void) | null {
    const candidate = (globalThis as { readonly gc?: unknown }).gc
    return typeof candidate === 'function' ? (candidate as () => void) : null
}

function resolveWatchdogMaxRssBytes(options: WaMemoryWatchdogOptions): number {
    if (options.maxRssBytes !== undefined && options.maxRssMb !== undefined) {
        throw new Error('specify either maxRssBytes or maxRssMb, not both')
    }
    if (options.maxRssBytes !== undefined) {
        return Math.floor(assertPositiveNumber(options.maxRssBytes, 'maxRssBytes'))
    }
    if (options.maxRssMb !== undefined) {
        return Math.floor(assertPositiveNumber(options.maxRssMb, 'maxRssMb') * BYTES_PER_MIB)
    }
    const detected = detectContainerMemoryLimitBytes(options.readContainerLimitFile)
    if (detected !== null) {
        return Math.max(64 * BYTES_PER_MIB, Math.floor(detected * CONTAINER_HEADROOM_FACTOR))
    }
    return DEFAULT_FALLBACK_MAX_RSS_MB * BYTES_PER_MIB
}

export function createMemoryWatchdog(options: WaMemoryWatchdogOptions = {}): WaMemoryWatchdog {
    const maxRssBytes = resolveWatchdogMaxRssBytes(options)
    const warnRatio = options.warnRatio ?? DEFAULT_WARN_RATIO
    const criticalRatio = options.criticalRatio ?? DEFAULT_CRITICAL_RATIO
    if (!Number.isFinite(warnRatio) || warnRatio <= 0 || warnRatio >= 1) {
        throw new Error('warnRatio must be between 0 and 1 (exclusive)')
    }
    if (!Number.isFinite(criticalRatio) || criticalRatio <= warnRatio || criticalRatio > 1) {
        throw new Error('criticalRatio must be > warnRatio and <= 1')
    }
    const intervalMs = assertPositiveSafeInteger(
        options.intervalMs ?? DEFAULT_INTERVAL_MS,
        'intervalMs',
        MIN_INTERVAL_MS
    )
    const cooldownMs = assertNonNegativeSafeInteger(
        options.cooldownMs ?? DEFAULT_COOLDOWN_MS,
        'cooldownMs'
    )

    const warnBytes = Math.floor(maxRssBytes * warnRatio)
    const criticalBytes = Math.floor(maxRssBytes * criticalRatio)
    const readMemoryUsage = options.readMemoryUsage ?? (() => process.memoryUsage())
    const now = options.now ?? (() => Date.now())
    const gcImpl = options.gc ?? resolveDefaultGc()
    const runGc = options.runGc === true
    const targets = buildTrimTargets(
        options.storeSession,
        options.clearRetryCacheOnTrim === true,
        options.caches
    )

    let timer: ReturnType<typeof setInterval> | null = null
    let inFlightCheck: Promise<WaMemoryCheckResult> | null = null
    let inFlightTrim: Promise<WaMemoryTrimReport> | null = null
    let checksCount = 0
    let warnCount = 0
    let criticalCount = 0
    let trimCount = 0
    let lastLevel: WaMemoryPressureLevel | null = null
    let lastCheckAtMs: number | null = null
    let lastTrimAtMs: number | null = null
    let lastSnapshot: WaMemoryUsageSnapshot | null = null

    const reportError = (error: unknown, source: string): void => {
        const normalized = toError(error)
        options.logger?.warn('memory watchdog error', {
            source,
            message: normalized.message
        })
        try {
            options.onError?.(normalized, source)
        } catch {
            // Swallow observer errors so watchdog ticks never become unhandled rejections.
        }
    }

    const trimNow = (reason: 'critical' | 'manual' = 'manual'): Promise<WaMemoryTrimReport> => {
        if (inFlightTrim) {
            return inFlightTrim
        }
        const run = (async (): Promise<WaMemoryTrimReport> => {
            const timestampMs = now()
            const before = readMemoryUsage()
            const clearedTargets: string[] = []
            const failures: WaMemoryTrimFailure[] = []

            for (const target of targets) {
                try {
                    await target.clear()
                    clearedTargets.push(target.name)
                } catch (error) {
                    const normalized = toError(error)
                    failures.push({ target: target.name, error: normalized })
                    reportError(normalized, `trim:${target.name}`)
                }
            }

            let gcTriggered = false
            if (runGc && gcImpl) {
                try {
                    gcImpl()
                    gcTriggered = true
                } catch (error) {
                    reportError(error, 'gc')
                }
            }

            const after = readMemoryUsage()
            const report: WaMemoryTrimReport = {
                reason,
                timestampMs,
                rssBeforeBytes: before.rss,
                rssAfterBytes: after.rss,
                freedBytes: Math.max(0, before.rss - after.rss),
                clearedTargets,
                failures,
                gcTriggered
            }
            trimCount += 1
            lastTrimAtMs = timestampMs
            lastSnapshot = after
            options.logger?.info('memory watchdog trimmed caches', {
                reason,
                clearedCount: clearedTargets.length,
                failureCount: failures.length,
                rssBeforeMb: Math.round(before.rss / BYTES_PER_MIB),
                rssAfterMb: Math.round(after.rss / BYTES_PER_MIB),
                gcTriggered
            })

            if (options.onTrim) {
                try {
                    await options.onTrim(report)
                } catch (error) {
                    reportError(error, 'onTrim')
                }
            }
            return report
        })().finally(() => {
            inFlightTrim = null
        })
        inFlightTrim = run
        return run
    }

    const checkNow = (): Promise<WaMemoryCheckResult> => {
        if (inFlightCheck) {
            return inFlightCheck
        }
        const run = (async (): Promise<WaMemoryCheckResult> => {
            const timestampMs = now()
            const snapshot = readMemoryUsage()
            const ratio = snapshot.rss / maxRssBytes
            const level: WaMemoryPressureLevel =
                snapshot.rss >= criticalBytes
                    ? 'critical'
                    : snapshot.rss >= warnBytes
                      ? 'warn'
                      : 'ok'

            checksCount += 1
            lastLevel = level
            lastCheckAtMs = timestampMs
            lastSnapshot = snapshot

            if (level === 'warn') {
                warnCount += 1
            } else if (level === 'critical') {
                criticalCount += 1
            }

            if (level !== 'ok' && options.onPressure) {
                const pressureEvent: WaMemoryPressureEvent = {
                    level,
                    rssBytes: snapshot.rss,
                    maxRssBytes,
                    ratio,
                    snapshot,
                    timestampMs
                }
                try {
                    await options.onPressure(pressureEvent)
                } catch (error) {
                    reportError(error, 'onPressure')
                }
            }

            let trimReport: WaMemoryTrimReport | null = null
            if (level === 'critical') {
                const cooldownElapsed =
                    lastTrimAtMs === null || timestampMs - lastTrimAtMs >= cooldownMs
                if (cooldownElapsed) {
                    trimReport = await trimNow('critical')
                }
            }

            return {
                level,
                rssBytes: snapshot.rss,
                maxRssBytes,
                ratio,
                snapshot,
                timestampMs,
                trimReport
            }
        })().finally(() => {
            inFlightCheck = null
        })
        inFlightCheck = run
        return run
    }

    const start = (): void => {
        if (timer !== null) {
            return
        }
        timer = setInterval(() => {
            void checkNow().catch((error) => {
                reportError(error, 'interval')
            })
        }, intervalMs)
        timer.unref?.()
    }

    const stop = (): void => {
        if (timer === null) {
            return
        }
        clearInterval(timer)
        timer = null
    }

    const getStats = (): WaMemoryWatchdogStats => ({
        running: timer !== null,
        maxRssBytes,
        warnBytes,
        criticalBytes,
        checksCount,
        warnCount,
        criticalCount,
        trimCount,
        lastLevel,
        lastCheckAtMs,
        lastTrimAtMs,
        lastSnapshot
    })

    if (options.autoStart === true) {
        start()
    }

    return {
        start,
        stop,
        isRunning: () => timer !== null,
        checkNow,
        trimNow,
        getStats
    }
}
