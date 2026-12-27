import type { WaAbPropName } from '@abprops-spec'
import type { WaAuthCredentials } from '@auth/types'
import type { WaIncomingMessageEvent, WaUnavailableMessageKind } from '@client/types'
import { toRawPubKey } from '@crypto/core/keys'
import type { Logger } from '@infra/log/types'
import { BoundedTaskQueue, BoundedTaskQueueFullError } from '@infra/perf/BoundedTaskQueue'
import type { IcdcMeta } from '@message/crypto/icdc'
import {
    buildRecoveredIncomingEvent,
    isStatusAck,
    resolveUnavailableMessageKind
} from '@message/primitives/incoming'
import type { PeerDataOperationRequester } from '@message/primitives/peer-data-operation'
import type { WaMessageClient } from '@message/WaMessageClient'
import { proto } from '@proto'
import { WA_MESSAGE_TAGS, WA_MESSAGE_TYPES, WA_NACK_REASONS } from '@protocol/constants'
import {
    isBotJid,
    isBroadcastJid,
    isGroupJid,
    isGroupOrBroadcastJid,
    isHostedDeviceJid,
    isOwnAccountJid,
    isStatusBroadcastJid,
    normalizeDeviceJid,
    parseJidFull,
    parseSignalAddressFromJid,
    toSignalSessionAddress,
    toUserJid
} from '@protocol/jid'
import {
    DEFAULT_DECRYPT_PEER_BURST_THRESHOLD,
    DEFAULT_DECRYPT_PEER_BURST_WINDOW_MS,
    DEFAULT_DECRYPT_PEER_COOLDOWN_MS,
    MAX_RETRY_ATTEMPTS,
    RETRY_KEYS_MIN_COUNT,
    RETRY_OUTBOUND_TTL_MS,
    type WaRetryReasonCode
} from '@retry/constants'
import { parseRetryReceiptRequest, pickRetryStateMax } from '@retry/parse'
import {
    getRetryReasonName,
    isCorruptedSessionReason,
    isImmediateSenderKeyResetReason,
    mapRetryReasonFromError
} from '@retry/reason'
import { WaRetryReplayService } from '@retry/replay'
import type {
    WaDecryptFailureEvent,
    WaDecryptGiveUpEvent,
    WaDecryptRecoveredEvent,
    WaDecryptRecoveryAction,
    WaDecryptRecoveryGiveUpCause,
    WaDecryptRecoveryOptions,
    WaDecryptRecoveryScope,
    WaDecryptRecoveryVia,
    WaParsedRetryRequest,
    WaRetryDecryptFailureContext,
    WaRetryDecryptSuccessContext,
    WaRetryKeyBundle,
    WaRetryOutboundMessageRecord,
    WaRetryOutboundState
} from '@retry/types'
import type { SignalDeviceSyncApi } from '@signal/api/SignalDeviceSyncApi'
import { generatePreKeyPair } from '@signal/registration/keygen'
import {
    deleteSessionScopes,
    SIGNAL_PQ_DISABLED,
    type SignalPqPolicy,
    toPqSessionAddress
} from '@signal/session/pq-scope'
import type { SignalSessionResolver } from '@signal/session/resolver'
import type { SignalProtocol } from '@signal/session/SignalProtocol'
import type { KyberPreKeyRecord } from '@signal/types'
import { hasPqPreKeyStore, type WaPreKeyStore } from '@store/contracts/pre-key.store'
import type { WaRetryStore } from '@store/contracts/retry.store'
import type { WaSenderKeyStore } from '@store/contracts/sender-key.store'
import type { WaSessionStore } from '@store/contracts/session.store'
import type { WaSignalStore } from '@store/contracts/signal.store'
import { buildAckNode } from '@transport/node/builders/global'
import { buildRetryReceiptNode } from '@transport/node/builders/retry'
import type { BinaryNode } from '@transport/types'
import { uint8Equal } from '@util/bytes'
import { tryAsNumber } from '@util/coercion'
import { setBoundedMapEntry } from '@util/collections'
import { toError } from '@util/primitives'

interface WaRetryCoordinatorOptions {
    readonly logger: Logger
    readonly retryStore: WaRetryStore
    readonly signalStore: WaSignalStore
    readonly preKeyStore: WaPreKeyStore
    readonly sessionStore: WaSessionStore
    readonly senderKeyStore: WaSenderKeyStore
    readonly signalProtocol: SignalProtocol
    readonly sessionResolver: SignalSessionResolver
    readonly signalDeviceSync: SignalDeviceSyncApi
    readonly messageClient: WaMessageClient
    readonly sendNode: (node: BinaryNode) => Promise<void>
    readonly getCurrentCredentials: () => WaAuthCredentials | null
    /** Refresh device-list ICDC for the given user jid; passed through to retry replay. */
    readonly resolveUserIcdc?: (userJid: string) => Promise<IcdcMeta | null>
    readonly peerDataOperation?: PeerDataOperationRequester
    readonly emitIncomingMessage?: (event: WaIncomingMessageEvent) => void
    /**
     * Placeholder resend asks the primary phone (a peer) for the plaintext. A
     * mobile primary is itself the phone and has no peer to ask, so when this
     * resolves true the coordinator skips the resend and falls back to plain
     * retry receipts. Resolved per failure (post-connect, after credentials
     * load) so a registered mobile session reconnecting without an explicit
     * `mobileTransport` option still takes the fallback path.
     */
    readonly isMobilePrimary?: () => boolean
    /** `true` when this session is a mobile primary whose account is flagged hosted. */
    readonly isHostedPrimary?: () => boolean
    /**
     * Resolves the trusted-contact (privacy) token node for a recipient user
     * jid: retry resends must carry the same `<tctoken>` the original send did,
     * or privacy-gated recipients nack them with error 463.
     */
    readonly resolvePrivacyTokenNode?: (recipientJid: string) => Promise<BinaryNode | null>
    /**
     * Server-synced AB props. Only `placeholder_message_resend_maximum_days_limit`
     * is read; falls back to the spec default when unwired.
     */
    readonly getAbPropNumber?: (name: WaAbPropName) => number
    /** Post-quantum gates; omitted means classic Signal only. */
    readonly pqPolicy?: SignalPqPolicy
    /** Inbound decrypt-recovery tuning (per-peer cooldown and corrupted-state auto-reset). */
    readonly decryptRecovery?: WaDecryptRecoveryOptions
    /**
     * Resolves an alternate PN/LID user JID for a peer so 1:1 corrupted-session
     * recovery can clean up stale alias session scopes alongside the primary one.
     */
    readonly resolvePeerAlternateUserJid?: (userJid: string) => Promise<string | null>
    readonly emitDecryptFailure?: (event: WaDecryptFailureEvent) => void
    readonly emitDecryptRecovered?: (event: WaDecryptRecoveredEvent) => void
    readonly emitDecryptGiveUp?: (event: WaDecryptGiveUpEvent) => void
    readonly now?: () => number
}

type RetryAuthorization =
    | { readonly authorized: true }
    | { readonly authorized: false; readonly reason: string }

interface RetryDecryptFailurePreparation {
    readonly registrationId: number
    readonly retryCount: number
    readonly retryKeys?: WaRetryKeyBundle
    readonly retryReason: WaRetryReasonCode | undefined
    readonly timestamp: string
    readonly delegatedToPlaceholderResend: boolean
    readonly action: WaDecryptRecoveryAction
    readonly sessionReset: boolean
}

interface ResolvedDecryptRecoveryConfig {
    readonly peerCooldownMs: number
    readonly peerBurstThreshold: number
    readonly peerBurstWindowMs: number
    readonly autoResetCorruptedState: boolean
}

interface PeerDecryptFailureWindow {
    windowStartMs: number
    count: number
    cooldownUntilMs: number
    expiresAtMs: number
}

interface PendingDecryptFailureRecord {
    readonly stanzaId: string
    readonly chatJid: string
    readonly senderJid: string
    readonly scope: WaDecryptRecoveryScope
    readonly firstFailedAtMs: number
    attempts: number
    lastReasonCode?: WaRetryReasonCode
    expiresAtMs: number
}

interface RetryResendPreparation {
    readonly requesterJid: string
    readonly requesterAddress: ReturnType<typeof parseSignalAddressFromJid>
    readonly requesterNormalizedDeviceJid: string
    readonly outbound: WaRetryOutboundMessageRecord
}

const RETRY_CLEANUP_INTERVAL_MS = 30_000
const RETRY_SESSION_BASE_KEY_CACHE_MAX_ENTRIES = 8_192
const PEER_FAILURE_WINDOW_MAX_ENTRIES = 8_192
const PENDING_DECRYPT_FAILURE_MAX_ENTRIES = 4_096
const PENDING_DECRYPT_FAILURE_MIN_TTL_MS = 5 * 60 * 1000

// Decrypt-failure handling runs off the inbound pipeline (keys-section builds
// serialize on the prekey lock and hit the store); excess under flood is dropped.
const DECRYPT_FAILURE_QUEUE_MAX_SIZE = 1_024
const DECRYPT_FAILURE_QUEUE_MAX_CONCURRENCY = 8

const PLACEHOLDER_RESEND_RETRY_THRESHOLD = 4
const PLACEHOLDER_RESEND_BATCH_SIZE = 32
const PLACEHOLDER_RESEND_DEBOUNCE_MS = 200
const PLACEHOLDER_RESEND_FALLBACK_MAX_AGE_DAYS = 14
const PLACEHOLDER_RESEND_IN_FLIGHT_MAX = 256
const PLACEHOLDER_RESEND_TIMEOUT_MS = 120_000
const DAY_SECONDS = 24 * 60 * 60
const PLACEHOLDER_RESEND_SKIP_SUBTYPE_BY_KIND: Readonly<
    Record<Exclude<WaUnavailableMessageKind, 'other'>, string>
> = {
    bot: 'bot_unavailable_fanout',
    hosted: 'hosted_unavailable_fanout',
    view_once: 'view_once_unavailable_fanout',
    sender_drop: 'acp_unavailable_fanout'
}
const PLACEHOLDER_RESEND_SKIP_SUBTYPES = new Set<string>(
    Object.values(PLACEHOLDER_RESEND_SKIP_SUBTYPE_BY_KIND)
)

interface PlaceholderResendQueueItem {
    readonly remoteJid: string
    readonly id: string
    readonly fromMe: boolean
    readonly participant?: string
}

interface RetrySessionBaseKeySnapshot {
    readonly baseKey: Uint8Array
    readonly expiresAtMs: number
}

function classifyDecryptScope(from: string): WaDecryptRecoveryScope {
    if (isStatusBroadcastJid(from)) {
        return 'status'
    }
    if (isGroupJid(from)) {
        return 'group'
    }
    if (isBroadcastJid(from)) {
        return 'broadcast'
    }
    return 'direct'
}

function normalizePeerKey(jid: string): string {
    try {
        return normalizeDeviceJid(jid)
    } catch {
        return jid
    }
}

function resolveDecryptRecoveryConfig(
    options: WaDecryptRecoveryOptions | undefined
): ResolvedDecryptRecoveryConfig {
    const peerCooldownMs =
        options?.peerCooldownMs !== undefined &&
        Number.isFinite(options.peerCooldownMs) &&
        options.peerCooldownMs >= 0
            ? Math.trunc(options.peerCooldownMs)
            : DEFAULT_DECRYPT_PEER_COOLDOWN_MS
    const peerBurstThreshold =
        options?.peerBurstThreshold !== undefined &&
        Number.isFinite(options.peerBurstThreshold) &&
        options.peerBurstThreshold >= 1
            ? Math.trunc(options.peerBurstThreshold)
            : DEFAULT_DECRYPT_PEER_BURST_THRESHOLD
    const peerBurstWindowMs =
        options?.peerBurstWindowMs !== undefined &&
        Number.isFinite(options.peerBurstWindowMs) &&
        options.peerBurstWindowMs >= 1
            ? Math.trunc(options.peerBurstWindowMs)
            : DEFAULT_DECRYPT_PEER_BURST_WINDOW_MS
    return {
        peerCooldownMs,
        peerBurstThreshold,
        peerBurstWindowMs,
        autoResetCorruptedState: options?.autoResetCorruptedState !== false
    }
}

function getRemoteRetryReasonLogFields(reason: number | undefined): {
    readonly hasRemoteRetryReason: boolean
    readonly remoteRetryReason: number | null
    readonly remoteRetryReasonName: string
} {
    return {
        hasRemoteRetryReason: reason !== undefined,
        remoteRetryReason: reason ?? null,
        remoteRetryReasonName: getRetryReasonName(reason) ?? 'missing_in_retry_receipt'
    }
}

/**
 * Returns the placeholder subtype the primary never resends (bot fanout, hosted
 * account, consumed view-once, restricted chat), or `null` when the message is
 * recoverable.
 */
function resolvePlaceholderResendSkipSubtype(node: BinaryNode): string | null {
    const subtype = node.attrs.subtype
    if (typeof subtype === 'string' && PLACEHOLDER_RESEND_SKIP_SUBTYPES.has(subtype)) {
        return subtype
    }
    const kind = resolveUnavailableMessageKind(node)
    return kind === null || kind === 'other' ? null : PLACEHOLDER_RESEND_SKIP_SUBTYPE_BY_KIND[kind]
}

export class WaRetryCoordinator {
    private readonly deps: WaRetryCoordinatorOptions
    private readonly pqPolicy: SignalPqPolicy
    private readonly recoveryConfig: ResolvedDecryptRecoveryConfig
    private readonly now: () => number
    private readonly retryTtlMs: number
    private readonly pendingDecryptTtlMs: number
    private readonly retryReplayService: WaRetryReplayService
    private readonly retryProcessingByMessageId: Map<string, Promise<void>>
    private readonly retrySessionBaseKeys: Map<string, RetrySessionBaseKeySnapshot>
    private readonly peerFailureWindows: Map<string, PeerDecryptFailureWindow>
    private readonly pendingDecryptFailures: Map<string, PendingDecryptFailureRecord>
    private nextRetryCleanupAtMs = 0
    private readonly placeholderInFlight: Set<string> = new Set()
    private placeholderQueue: PlaceholderResendQueueItem[] = []
    private placeholderTimer: ReturnType<typeof setTimeout> | null = null
    private readonly decryptFailureQueue: BoundedTaskQueue

    public constructor(options: WaRetryCoordinatorOptions) {
        this.deps = options
        this.pqPolicy = options.pqPolicy ?? SIGNAL_PQ_DISABLED
        this.recoveryConfig = resolveDecryptRecoveryConfig(options.decryptRecovery)
        this.now = options.now ?? (() => Date.now())
        this.retryTtlMs = options.retryStore.getTtlMs?.() ?? RETRY_OUTBOUND_TTL_MS
        this.pendingDecryptTtlMs = Math.max(this.retryTtlMs, PENDING_DECRYPT_FAILURE_MIN_TTL_MS)
        this.retryReplayService = new WaRetryReplayService({
            logger: options.logger,
            messageClient: options.messageClient,
            signalProtocol: options.signalProtocol,
            sessionResolver: options.sessionResolver,
            getCurrentCredentials: options.getCurrentCredentials,
            isMobilePrimary: options.isMobilePrimary,
            isHostedPrimary: options.isHostedPrimary,
            resolveUserIcdc: options.resolveUserIcdc,
            resolvePrivacyTokenNode: options.resolvePrivacyTokenNode,
            sessionStore: options.sessionStore,
            pqPolicy: this.pqPolicy
        })
        this.retryProcessingByMessageId = new Map()
        this.retrySessionBaseKeys = new Map()
        this.peerFailureWindows = new Map()
        this.pendingDecryptFailures = new Map()
        this.decryptFailureQueue = new BoundedTaskQueue(
            DECRYPT_FAILURE_QUEUE_MAX_SIZE,
            DECRYPT_FAILURE_QUEUE_MAX_CONCURRENCY
        )
    }

    public onDecryptFailure(
        context: WaRetryDecryptFailureContext,
        error: unknown
    ): Promise<boolean> {
        // Deferred to the bounded queue: building the receipt inline would stall
        // the inbound node pipeline.
        void this.decryptFailureQueue
            .enqueue(() => this.handleDecryptFailure(context, error))
            .catch((queueError) => {
                if (queueError instanceof BoundedTaskQueueFullError) {
                    this.deps.logger.warn('decrypt-failure retry dropped: queue saturated', {
                        id: context.stanzaId,
                        from: context.from,
                        participant: context.participant
                    })
                    const reasonCode = mapRetryReasonFromError(error)
                    const errorMessage = toError(error).message
                    this.emitDecryptFailureEvent(context, {
                        retryCount: 0,
                        reasonCode,
                        errorMessage,
                        action: 'queue_saturated',
                        sessionReset: false
                    })
                    this.emitDecryptGiveUpEvent(context, {
                        retryCount: 0,
                        reasonCode,
                        errorMessage,
                        cause: 'queue_saturated'
                    })
                    return
                }
                this.deps.logger.warn('failed to schedule decrypt-failure retry', {
                    id: context.stanzaId,
                    from: context.from,
                    participant: context.participant,
                    message: toError(queueError).message
                })
            })
        return Promise.resolve(true)
    }

    /**
     * Records a successful inbound message decrypt so any prior failure for
     * the same stanza emits `decrypt_recovered` and clears active peer
     * cooldown suppression.
     */
    public onDecryptSuccess(context: WaRetryDecryptSuccessContext): void {
        const senderJid = context.participant ?? context.from
        const peerKey = normalizePeerKey(senderJid)
        if (this.peerFailureWindows.has(peerKey)) {
            this.peerFailureWindows.delete(peerKey)
        }
        this.completePendingDecryptRecovery(context.stanzaId, 'retry_resend')
    }

    private async handleDecryptFailure(
        context: WaRetryDecryptFailureContext,
        error: unknown
    ): Promise<void> {
        const nowMs = this.now()
        const reasonCode = mapRetryReasonFromError(error)
        const errorMessage = toError(error).message
        const senderJid = context.participant ?? context.from
        const peerKey = normalizePeerKey(senderJid)

        try {
            const cooldownRemainingMs = this.checkAndUpdatePeerCooldown(peerKey, nowMs)
            if (cooldownRemainingMs !== null) {
                this.deps.logger.debug('decrypt-failure retry suppressed by peer cooldown', {
                    id: context.stanzaId,
                    from: context.from,
                    participant: context.participant,
                    reasonCode,
                    cooldownRemainingMs
                })
                this.emitDecryptFailureEvent(context, {
                    retryCount: 0,
                    reasonCode,
                    errorMessage,
                    action: 'cooldown_suppressed',
                    sessionReset: false,
                    cooldownRemainingMs
                })
                await this.sendDecryptFailureAck(context)
                return
            }

            this.recordPendingDecryptFailure(context, reasonCode, nowMs)

            const prepared = await this.prepareDecryptFailureRetry(
                context,
                reasonCode,
                errorMessage,
                nowMs
            )
            if (prepared) {
                if (!prepared.delegatedToPlaceholderResend) {
                    await this.sendDecryptFailureRetryReceipt(context, prepared)
                }
                this.emitDecryptFailureEvent(context, {
                    retryCount: prepared.retryCount,
                    reasonCode: prepared.retryReason,
                    errorMessage,
                    action: prepared.action,
                    sessionReset: prepared.sessionReset
                })
            }
            // Ack the failed stanza even on the give-up path: the retry receipt
            // asks for a resend but does not consume the message, so without the
            // ack it is redelivered on every offline resume.
            await this.sendDecryptFailureAck(context)
        } catch (sendError) {
            this.deps.logger.warn('failed to send retry receipt for decrypt failure', {
                id: context.stanzaId,
                from: context.from,
                participant: context.participant,
                message: toError(sendError).message
            })
        }
    }

    public async handleIncomingRetryReceipt(receiptNode: BinaryNode): Promise<void> {
        if (!this.isRetryReceiptNode(receiptNode)) {
            return
        }

        let shouldAck = false
        try {
            await this.maybeCleanupRetryStore(Date.now())
            const expectedToJids: string[] = []
            const credentials = this.deps.getCurrentCredentials()
            const meJid = credentials?.meJid?.trim()
            const meLid = credentials?.meLid?.trim()
            if (meJid) {
                expectedToJids.push(meJid)
            }
            if (meLid) {
                expectedToJids.push(meLid)
            }
            const request = parseRetryReceiptRequest(
                receiptNode,
                expectedToJids.length > 0 ? { expectedToJids } : undefined
            )
            if (!request) {
                return
            }
            shouldAck = true
            await this.handleParsedRetryRequest(receiptNode, request)
        } catch (error) {
            this.deps.logger.warn('failed handling incoming retry request', {
                id: receiptNode.attrs.id,
                from: receiptNode.attrs.from,
                participant: receiptNode.attrs.participant,
                message: toError(error).message
            })
        } finally {
            if (shouldAck) {
                await this.sendRetryAckSafe(receiptNode)
            }
        }
    }

    private isRetryReceiptNode(node: BinaryNode): boolean {
        return (
            node.tag === WA_MESSAGE_TAGS.RECEIPT &&
            (node.attrs.type === WA_MESSAGE_TYPES.RECEIPT_TYPE_RETRY ||
                node.attrs.type === WA_MESSAGE_TYPES.RECEIPT_TYPE_ENC_REKEY_RETRY)
        )
    }

    private async prepareDecryptFailureRetry(
        context: WaRetryDecryptFailureContext,
        retryReason: WaRetryReasonCode | undefined,
        errorMessage: string,
        nowMs: number
    ): Promise<RetryDecryptFailurePreparation | null> {
        const registrationInfo = await this.deps.signalStore.getRegistrationInfo()
        if (!registrationInfo) {
            this.deps.logger.warn('retry receipt skipped: missing local registration info', {
                id: context.stanzaId,
                from: context.from
            })
            this.emitDecryptFailureEvent(context, {
                retryCount: 0,
                reasonCode: retryReason,
                errorMessage,
                action: 'give_up',
                sessionReset: false
            })
            this.emitDecryptGiveUpEvent(context, {
                retryCount: 0,
                reasonCode: retryReason,
                errorMessage,
                cause: 'missing_registration'
            })
            return null
        }

        const requester = context.participant ?? context.from
        const expiresAtMs = nowMs + this.retryTtlMs
        const retryCount = await this.deps.retryStore.incrementInboundCounter(
            context.stanzaId,
            requester,
            nowMs,
            expiresAtMs
        )
        if (retryCount > MAX_RETRY_ATTEMPTS) {
            // Give up past the ceiling: each attempt rebuilds an expensive keys
            // section, so an uncapped retry on redelivered backlog hammers the store.
            this.deps.logger.debug('retry receipt skipped: inbound retry limit exceeded', {
                id: context.stanzaId,
                from: context.from,
                participant: context.participant,
                retryCount
            })
            this.emitDecryptFailureEvent(context, {
                retryCount,
                reasonCode: retryReason,
                errorMessage,
                action: 'give_up',
                sessionReset: false
            })
            this.emitDecryptGiveUpEvent(context, {
                retryCount,
                reasonCode: retryReason,
                errorMessage,
                cause: 'max_retries'
            })
            return null
        }
        const delegatedToPlaceholderResend =
            retryCount >= PLACEHOLDER_RESEND_RETRY_THRESHOLD &&
            this.enqueuePlaceholderResend(context)
        if (delegatedToPlaceholderResend) {
            return {
                registrationId: registrationInfo.registrationId,
                retryCount,
                retryReason,
                timestamp: context.t ?? String(Math.trunc(nowMs / 1000)),
                delegatedToPlaceholderResend: true,
                action: 'placeholder_resend',
                sessionReset: false
            }
        }
        const resetKind = await this.recoverCorruptedDecryptState(context, retryReason, retryCount)
        const senderDeviceJid = context.participant ?? context.from
        const forceKeysForHosted = senderDeviceJid ? isHostedDeviceJid(senderDeviceJid) : false
        const includeKeys =
            resetKind === 'session' || forceKeysForHosted || retryCount >= RETRY_KEYS_MIN_COUNT
        const retryKeys = includeKeys
            ? ((await this.buildRetryKeysSection(registrationInfo.identityKeyPair.pubKey, {
                  stanzaId: context.stanzaId,
                  from: context.from
              })) ?? undefined)
            : undefined
        const action: WaDecryptRecoveryAction =
            resetKind === 'sender_key'
                ? 'sender_key_reset_and_retry'
                : resetKind === 'session'
                  ? 'session_reset_and_retry'
                  : retryKeys !== undefined
                    ? 'retry_receipt_with_keys'
                    : 'retry_receipt'
        return {
            registrationId: registrationInfo.registrationId,
            retryCount,
            retryKeys,
            retryReason,
            timestamp: context.t ?? String(Math.trunc(nowMs / 1000)),
            delegatedToPlaceholderResend: false,
            action,
            sessionReset: resetKind !== 'none'
        }
    }

    private async recoverCorruptedDecryptState(
        context: WaRetryDecryptFailureContext,
        retryReason: WaRetryReasonCode | undefined,
        retryCount: number
    ): Promise<'none' | 'session' | 'sender_key'> {
        if (
            !this.recoveryConfig.autoResetCorruptedState ||
            !isCorruptedSessionReason(retryReason)
        ) {
            return 'none'
        }

        const isGroupChat = isGroupOrBroadcastJid(context.from)
        const isSenderKeyEnc = context.encType === 'skmsg'

        if (isGroupChat && isSenderKeyEnc) {
            if (
                !context.participant ||
                typeof this.deps.senderKeyStore?.deleteDeviceSenderKey !== 'function'
            ) {
                return 'none'
            }
            const shouldResetSenderKey =
                isImmediateSenderKeyResetReason(retryReason) || retryCount >= RETRY_KEYS_MIN_COUNT
            if (!shouldResetSenderKey) {
                return 'none'
            }
            try {
                const senderAddress = parseSignalAddressFromJid(context.participant)
                await this.deps.senderKeyStore.deleteDeviceSenderKey(senderAddress, context.from)
                this.deps.logger.debug('reset corrupted local sender key for group decrypt retry', {
                    id: context.stanzaId,
                    groupJid: context.from,
                    participant: context.participant,
                    retryCount,
                    reasonCode: retryReason
                })
                return 'sender_key'
            } catch (error) {
                this.deps.logger.warn('failed to reset local sender key on decrypt failure', {
                    id: context.stanzaId,
                    groupJid: context.from,
                    participant: context.participant,
                    message: toError(error).message
                })
                return 'none'
            }
        }

        if (retryCount < RETRY_KEYS_MIN_COUNT) {
            return 'none'
        }
        if (typeof this.deps.sessionStore?.deleteSession !== 'function') {
            return 'none'
        }
        const senderJid = context.participant ?? context.from
        try {
            const credentials = this.deps.getCurrentCredentials()
            const sessionAddress = toSignalSessionAddress(
                senderJid,
                credentials?.meJid,
                credentials?.meLid
            )
            await deleteSessionScopes(this.deps.sessionStore, sessionAddress)

            const altUserJid = await this.resolveAlternateSenderUserJid(context, senderJid)
            if (altUserJid) {
                const altParsed = parseSignalAddressFromJid(altUserJid)
                const altAddress = {
                    user: altParsed.user,
                    server: altParsed.server,
                    device: sessionAddress.device
                }
                if (
                    altAddress.user !== sessionAddress.user ||
                    altAddress.server !== sessionAddress.server
                ) {
                    await deleteSessionScopes(this.deps.sessionStore, altAddress)
                }
            }

            this.deps.logger.debug('reset corrupted local signal session for decrypt retry', {
                id: context.stanzaId,
                from: context.from,
                sender: senderJid,
                hasAlternateAlias: altUserJid !== null,
                retryCount,
                reasonCode: retryReason
            })
            return 'session'
        } catch (error) {
            this.deps.logger.warn('failed to reset local signal session on decrypt failure', {
                id: context.stanzaId,
                from: context.from,
                sender: senderJid,
                message: toError(error).message
            })
            return 'none'
        }
    }

    private async resolveAlternateSenderUserJid(
        context: WaRetryDecryptFailureContext,
        senderJid: string
    ): Promise<string | null> {
        const attrs = context.messageNode.attrs
        const rawAlt = context.participant
            ? (attrs.participant_lid ?? attrs.participant_pn)
            : (attrs.sender_lid ?? attrs.sender_pn)
        const senderUserJid = toUserJid(senderJid)
        if (rawAlt) {
            const normalizedAlt = toUserJid(rawAlt)
            if (normalizedAlt !== senderUserJid) {
                return normalizedAlt
            }
        }
        if (!this.deps.resolvePeerAlternateUserJid) {
            return null
        }
        try {
            const resolved = await this.deps.resolvePeerAlternateUserJid(senderUserJid)
            if (!resolved) {
                return null
            }
            const normalizedResolved = toUserJid(resolved)
            return normalizedResolved !== senderUserJid ? normalizedResolved : null
        } catch (error) {
            this.deps.logger.debug('failed to resolve alternate peer jid during decrypt recovery', {
                id: context.stanzaId,
                sender: senderJid,
                message: toError(error).message
            })
            return null
        }
    }

    private checkAndUpdatePeerCooldown(peerKey: string, nowMs: number): number | null {
        const { peerCooldownMs, peerBurstThreshold, peerBurstWindowMs } = this.recoveryConfig
        if (peerCooldownMs <= 0) {
            return null
        }
        const existing = this.peerFailureWindows.get(peerKey)
        if (existing && nowMs < existing.cooldownUntilMs) {
            return existing.cooldownUntilMs - nowMs
        }
        const expiresAtMs = nowMs + Math.max(peerBurstWindowMs, peerCooldownMs)
        if (
            !existing ||
            existing.cooldownUntilMs > 0 ||
            nowMs - existing.windowStartMs > peerBurstWindowMs
        ) {
            setBoundedMapEntry(
                this.peerFailureWindows,
                peerKey,
                {
                    windowStartMs: nowMs,
                    count: 1,
                    cooldownUntilMs: 0,
                    expiresAtMs
                },
                PEER_FAILURE_WINDOW_MAX_ENTRIES
            )
            return null
        }
        existing.count += 1
        existing.expiresAtMs = expiresAtMs
        if (existing.count > peerBurstThreshold) {
            existing.cooldownUntilMs = nowMs + peerCooldownMs
            existing.expiresAtMs = existing.cooldownUntilMs
            return peerCooldownMs
        }
        return null
    }

    private recordPendingDecryptFailure(
        context: WaRetryDecryptFailureContext,
        reasonCode: WaRetryReasonCode | undefined,
        nowMs: number
    ): void {
        if (!context.stanzaId) {
            return
        }
        const expiresAtMs = nowMs + this.pendingDecryptTtlMs
        const existing = this.pendingDecryptFailures.get(context.stanzaId)
        if (existing) {
            existing.attempts += 1
            existing.lastReasonCode = reasonCode ?? existing.lastReasonCode
            existing.expiresAtMs = expiresAtMs
            return
        }
        setBoundedMapEntry(
            this.pendingDecryptFailures,
            context.stanzaId,
            {
                stanzaId: context.stanzaId,
                chatJid: context.from,
                senderJid: context.participant ?? context.from,
                scope: classifyDecryptScope(context.from),
                firstFailedAtMs: nowMs,
                attempts: 1,
                lastReasonCode: reasonCode,
                expiresAtMs
            },
            PENDING_DECRYPT_FAILURE_MAX_ENTRIES
        )
    }

    private completePendingDecryptRecovery(stanzaId: string, via: WaDecryptRecoveryVia): void {
        if (!stanzaId) {
            return
        }
        const pending = this.pendingDecryptFailures.get(stanzaId)
        if (!pending) {
            return
        }
        this.pendingDecryptFailures.delete(stanzaId)
        const nowMs = this.now()
        if (pending.expiresAtMs <= nowMs) {
            return
        }
        const event: WaDecryptRecoveredEvent = {
            stanzaId: pending.stanzaId,
            chatJid: pending.chatJid,
            senderJid: pending.senderJid,
            scope: pending.scope,
            via,
            attempts: pending.attempts,
            elapsedMs: Math.max(0, nowMs - pending.firstFailedAtMs),
            ...(pending.lastReasonCode !== undefined
                ? {
                      lastReasonCode: pending.lastReasonCode,
                      lastReasonName: getRetryReasonName(pending.lastReasonCode)
                  }
                : {})
        }
        this.emitDecryptRecoveredSafe(event)
    }

    private emitDecryptFailureEvent(
        context: WaRetryDecryptFailureContext,
        details: {
            readonly retryCount: number
            readonly reasonCode: WaRetryReasonCode | undefined
            readonly errorMessage: string
            readonly action: WaDecryptRecoveryAction
            readonly sessionReset: boolean
            readonly cooldownRemainingMs?: number
        }
    ): void {
        if (!this.deps.emitDecryptFailure) {
            return
        }
        const event: WaDecryptFailureEvent = {
            stanzaId: context.stanzaId,
            chatJid: context.from,
            senderJid: context.participant ?? context.from,
            scope: classifyDecryptScope(context.from),
            ...(context.encType !== undefined ? { encType: context.encType } : {}),
            retryCount: details.retryCount,
            ...(details.reasonCode !== undefined
                ? {
                      reasonCode: details.reasonCode,
                      reasonName: getRetryReasonName(details.reasonCode)
                  }
                : {}),
            errorMessage: details.errorMessage,
            action: details.action,
            offline: context.messageNode.attrs.offline !== undefined,
            sessionReset: details.sessionReset,
            ...(details.cooldownRemainingMs !== undefined
                ? { cooldownRemainingMs: details.cooldownRemainingMs }
                : {})
        }
        try {
            this.deps.emitDecryptFailure(event)
        } catch (error) {
            this.deps.logger.warn('decrypt_failure event listener threw', {
                id: context.stanzaId,
                message: toError(error).message
            })
        }
    }

    private emitDecryptGiveUpEvent(
        context: WaRetryDecryptFailureContext,
        details: {
            readonly retryCount: number
            readonly reasonCode: WaRetryReasonCode | undefined
            readonly errorMessage: string
            readonly cause: WaDecryptRecoveryGiveUpCause
        }
    ): void {
        if (!this.deps.emitDecryptGiveUp) {
            return
        }
        const event: WaDecryptGiveUpEvent = {
            stanzaId: context.stanzaId,
            chatJid: context.from,
            senderJid: context.participant ?? context.from,
            scope: classifyDecryptScope(context.from),
            ...(context.encType !== undefined ? { encType: context.encType } : {}),
            retryCount: details.retryCount,
            ...(details.reasonCode !== undefined
                ? {
                      reasonCode: details.reasonCode,
                      reasonName: getRetryReasonName(details.reasonCode)
                  }
                : {}),
            errorMessage: details.errorMessage,
            cause: details.cause,
            offline: context.messageNode.attrs.offline !== undefined
        }
        try {
            this.deps.emitDecryptGiveUp(event)
        } catch (error) {
            this.deps.logger.warn('decrypt_giveup event listener threw', {
                id: context.stanzaId,
                message: toError(error).message
            })
        }
    }

    private emitDecryptRecoveredSafe(event: WaDecryptRecoveredEvent): void {
        if (!this.deps.emitDecryptRecovered) {
            return
        }
        try {
            this.deps.emitDecryptRecovered(event)
        } catch (error) {
            this.deps.logger.warn('decrypt_recovered event listener threw', {
                id: event.stanzaId,
                message: toError(error).message
            })
        }
    }

    private async sendDecryptFailureRetryReceipt(
        context: WaRetryDecryptFailureContext,
        prepared: RetryDecryptFailurePreparation
    ): Promise<void> {
        const { recipient } = context
        const retryReceiptNode = buildRetryReceiptNode({
            stanzaId: context.stanzaId,
            to: context.from,
            participant: context.participant,
            recipient,
            originalMsgId: context.stanzaId,
            retryCount: prepared.retryCount,
            t: prepared.timestamp,
            registrationId: prepared.registrationId,
            error: prepared.retryReason,
            categoryPeer: context.messageNode.attrs.category === 'peer',
            keys: prepared.retryKeys
        })
        await this.deps.sendNode(retryReceiptNode)
        this.deps.logger.trace('sent retry receipt for decrypt failure', {
            id: context.stanzaId,
            to: context.from,
            participant: context.participant,
            recipient,
            retryCount: prepared.retryCount,
            reason: prepared.retryReason,
            withKeys: prepared.retryKeys !== undefined
        })
    }

    private async sendDecryptFailureAck(context: WaRetryDecryptFailureContext): Promise<void> {
        if (!context.stanzaId || !context.from) {
            return
        }
        try {
            const node = context.messageNode
            await this.deps.sendNode(
                isStatusAck(node)
                    ? buildAckNode({
                          kind: 'custom',
                          ackClass: WA_MESSAGE_TYPES.ACK_CLASS_STATUS,
                          id: context.stanzaId,
                          to: context.from,
                          type: node.attrs.type,
                          participant: context.participant,
                          error: WA_NACK_REASONS.UNHANDLED_ERROR
                      })
                    : buildAckNode({
                          kind: 'message',
                          node,
                          id: context.stanzaId,
                          to: context.from,
                          participant: context.participant,
                          from: this.deps.getCurrentCredentials()?.meJid ?? undefined,
                          error: WA_NACK_REASONS.UNHANDLED_ERROR
                      })
            )
            this.deps.logger.trace('acked undecryptable stanza', {
                id: context.stanzaId,
                from: context.from,
                participant: context.participant
            })
        } catch (error) {
            this.deps.logger.warn('failed to ack undecryptable stanza', {
                id: context.stanzaId,
                from: context.from,
                participant: context.participant,
                message: toError(error).message
            })
        }
    }

    private async handleParsedRetryRequest(
        receiptNode: BinaryNode,
        request: WaParsedRetryRequest
    ): Promise<void> {
        if (request.type === WA_MESSAGE_TYPES.RECEIPT_TYPE_ENC_REKEY_RETRY) {
            this.deps.logger.debug('received enc_rekey_retry request (voip path deferred)', {
                id: request.stanzaId,
                originalMsgId: request.originalMsgId,
                from: request.from,
                participant: request.participant,
                remoteRetryCount: request.retryCount,
                ...getRemoteRetryReasonLogFields(request.retryReason)
            })
            return
        }

        await this.runRetryTaskSerialized(request.originalMsgId, async () => {
            await this.processRetryRequest(request)
        })
    }

    private async processRetryRequest(request: WaParsedRetryRequest): Promise<void> {
        const prepared = await this.prepareRetryResend(request)
        if (!prepared) {
            return
        }
        const requestLogger = this.deps.logger.child({
            id: request.stanzaId,
            originalMsgId: request.originalMsgId,
            requester: prepared.requesterJid
        })
        const resendResult = await this.retryReplayService.resendOutboundMessage(
            prepared.outbound,
            prepared.requesterJid,
            request.retryCount
        )
        if (resendResult === 'ineligible') {
            requestLogger.debug('retry request marked ineligible for resend', {
                mode: prepared.outbound.replayMode
            })
            return
        }

        requestLogger.debug('retry request processed and resent', {
            mode: prepared.outbound.replayMode,
            remoteRetryCount: request.retryCount,
            ...getRemoteRetryReasonLogFields(request.retryReason)
        })
    }

    private async prepareRetryResend(
        request: WaParsedRetryRequest
    ): Promise<RetryResendPreparation | null> {
        const requestLogger = this.deps.logger.child({
            id: request.stanzaId,
            originalMsgId: request.originalMsgId
        })
        const requesterJid = request.participant ?? request.from ?? null
        if (!requesterJid) {
            requestLogger.warn('retry request ignored: missing requester jid')
            return null
        }
        const requesterLogger = requestLogger.child({ requester: requesterJid })
        let requesterAddress: ReturnType<typeof parseSignalAddressFromJid>
        let requesterNormalizedDeviceJid: string
        try {
            const requesterParsed = parseJidFull(requesterJid)
            requesterAddress = requesterParsed.address
            requesterNormalizedDeviceJid = requesterParsed.normalizedJid
        } catch (error) {
            requesterLogger.debug('retry request rejected: invalid requester jid', {
                message: toError(error).message
            })
            return null
        }

        if (request.retryCount >= MAX_RETRY_ATTEMPTS) {
            requesterLogger.debug('retry request rejected: retry count exceeded', {
                remoteRetryCount: request.retryCount,
                ...getRemoteRetryReasonLogFields(request.retryReason)
            })
            return null
        }

        const outbound = await this.deps.retryStore.getOutboundMessage(request.originalMsgId)
        if (!outbound) {
            requesterLogger.debug('retry request ignored: outbound message not found')
            return null
        }

        const sessionReady = await this.updateLocalSessionFromRetryRequest(
            request,
            requesterJid,
            requesterNormalizedDeviceJid
        )
        if (!sessionReady) {
            requesterLogger.debug('retry request rejected: missing compatible session', {
                remoteRetryCount: request.retryCount,
                ...getRemoteRetryReasonLogFields(request.retryReason)
            })
            return null
        }

        const authorization = await this.authorizeRetryRequest(
            request,
            outbound,
            requesterJid,
            requesterAddress,
            requesterNormalizedDeviceJid
        )
        if (!authorization.authorized) {
            requesterLogger.debug('retry request rejected', {
                reason: authorization.reason,
                remoteRetryCount: request.retryCount,
                ...getRemoteRetryReasonLogFields(request.retryReason)
            })
            return null
        }

        return {
            requesterJid,
            requesterAddress,
            requesterNormalizedDeviceJid,
            outbound
        }
    }

    public async trackOutboundReceipt(receiptNode: BinaryNode): Promise<void> {
        if (receiptNode.tag !== WA_MESSAGE_TAGS.RECEIPT) {
            return
        }
        const messageId = receiptNode.attrs.id
        if (!messageId) {
            return
        }
        const receiptType = receiptNode.attrs.type
        if (
            receiptType === WA_MESSAGE_TYPES.RECEIPT_TYPE_RETRY ||
            receiptType === WA_MESSAGE_TYPES.RECEIPT_TYPE_ENC_REKEY_RETRY
        ) {
            return
        }
        const nextState = this.mapOutboundStateFromReceiptType(receiptType)
        if (!nextState) {
            return
        }

        await this.runRetryTaskSerialized(messageId, async () => {
            const current = await this.deps.retryStore.getOutboundMessage(messageId)
            if (!current) {
                return
            }
            const nowMs = Date.now()
            const expiresAtMs = nowMs + this.retryTtlMs
            const merged = pickRetryStateMax(current.state, nextState)
            if (merged !== current.state) {
                await this.deps.retryStore.updateOutboundMessageState(
                    messageId,
                    merged,
                    nowMs,
                    expiresAtMs
                )
            }
            const requesterJid = receiptNode.attrs.participant ?? receiptNode.attrs.from
            if (!requesterJid) {
                return
            }
            try {
                await this.deps.retryStore.markOutboundRequesterDelivered(
                    messageId,
                    normalizeDeviceJid(requesterJid),
                    nowMs,
                    expiresAtMs
                )
            } catch (error) {
                this.deps.logger.warn('failed to update outbound requester delivery state', {
                    id: messageId,
                    requester: requesterJid,
                    message: toError(error).message
                })
            }
        })
    }

    private async runRetryTaskSerialized(
        messageId: string,
        task: () => Promise<void>
    ): Promise<void> {
        const previous = this.retryProcessingByMessageId.get(messageId) ?? Promise.resolve()
        const current = previous.then(task)
        const tracker = current.then(
            () => undefined,
            () => undefined
        )
        this.retryProcessingByMessageId.set(messageId, tracker)

        try {
            await current
        } finally {
            const latest = this.retryProcessingByMessageId.get(messageId)
            if (latest === tracker) {
                this.retryProcessingByMessageId.delete(messageId)
            }
        }
    }

    private async buildRetryKeysSection(
        identity: Uint8Array,
        logContext: { readonly stanzaId?: string; readonly from?: string }
    ): Promise<WaRetryKeyBundle | null> {
        const [signedPreKey, preKey, kyberKey] = await Promise.all([
            this.deps.signalStore.getSignedPreKey(),
            this.deps.preKeyStore.getOrGenSinglePreKey(generatePreKeyPair),
            this.resolveRetryKyberKey(logContext.from)
        ])
        if (!signedPreKey) {
            this.deps.logger.warn('retry keys section skipped: signed prekey unavailable', {
                id: logContext.stanzaId,
                from: logContext.from
            })
            return null
        }
        await this.deps.preKeyStore.markKeyAsUploaded(preKey.keyId)
        const signedIdentity = this.deps.getCurrentCredentials()?.signedIdentity
        return {
            identity: toRawPubKey(identity),
            key: {
                id: preKey.keyId,
                publicKey: toRawPubKey(preKey.keyPair.pubKey)
            },
            skey: {
                id: signedPreKey.keyId,
                publicKey: toRawPubKey(signedPreKey.keyPair.pubKey),
                signature: signedPreKey.signature
            },
            ...(kyberKey
                ? {
                      kyberKey: {
                          id: kyberKey.keyId,
                          publicKey: kyberKey.keyPair.pubKey,
                          signature: kyberKey.signature
                      }
                  }
                : {}),
            deviceIdentity: signedIdentity
                ? proto.ADVSignedDeviceIdentity.encode(signedIdentity).finish()
                : undefined
        }
    }

    /**
     * The last-resort Kyber key a 1:1 retry receipt offers, once the PQ upload
     * completed. Receipts to our own account never carry one.
     */
    private async resolveRetryKyberKey(
        chatJid: string | undefined
    ): Promise<KyberPreKeyRecord | null> {
        const preKeyStore = this.deps.preKeyStore
        const credentials = this.deps.getCurrentCredentials()
        if (
            !this.pqPolicy.isOneToOneEnabled() ||
            !chatJid ||
            isGroupOrBroadcastJid(chatJid) ||
            isBotJid(chatJid) ||
            isOwnAccountJid(chatJid, credentials?.meJid, credentials?.meLid) ||
            !hasPqPreKeyStore(preKeyStore) ||
            !(await preKeyStore.getPqMigrated())
        ) {
            return null
        }
        return preKeyStore.getLatestKyberLastResortKey()
    }

    private async updateLocalSessionFromRetryRequest(
        request: WaParsedRetryRequest,
        requesterJid: string,
        requesterNormalizedDeviceJid: string
    ): Promise<boolean> {
        const credentials = this.deps.getCurrentCredentials()
        const sessionAddress = toSignalSessionAddress(
            requesterJid,
            credentials?.meJid,
            credentials?.meLid
        )
        const requestLogger = this.deps.logger.child({
            id: request.stanzaId,
            originalMsgId: request.originalMsgId,
            requester: requesterJid
        })
        const [, currentSession] = await Promise.all([
            this.markRetryRequesterSenderKeyAsStale(request, requesterJid, sessionAddress),
            this.deps.sessionStore.getSession(sessionAddress)
        ])
        const regIdMismatch =
            !!currentSession && request.regId > 0 && currentSession.remote.regId !== request.regId
        if (regIdMismatch && !request.keyBundle) {
            await deleteSessionScopes(this.deps.sessionStore, sessionAddress)
        }
        if (request.keyBundle) {
            if (!request.keyBundle.key || !request.keyBundle.skey.signature) {
                return false
            }
            if (request.offline) {
                if (!currentSession) {
                    requestLogger.debug(
                        'retry request rejected: offline retry missing existing session',
                        {
                            remoteRetryCount: request.retryCount,
                            ...getRemoteRetryReasonLogFields(request.retryReason)
                        }
                    )
                    await deleteSessionScopes(this.deps.sessionStore, sessionAddress)
                    return false
                }
                if (regIdMismatch) {
                    requestLogger.debug(
                        'retry request rejected: offline retry registration id mismatch',
                        {
                            remoteRetryCount: request.retryCount,
                            ...getRemoteRetryReasonLogFields(request.retryReason)
                        }
                    )
                    await deleteSessionScopes(this.deps.sessionStore, sessionAddress)
                    return false
                }
            } else if (regIdMismatch) {
                await deleteSessionScopes(this.deps.sessionStore, sessionAddress)
            }
            await this.deps.signalProtocol.establishOutgoingSession(
                sessionAddress,
                {
                    regId: request.regId,
                    identity: request.keyBundle.identity,
                    signedKey: {
                        id: request.keyBundle.skey.id,
                        publicKey: request.keyBundle.skey.publicKey,
                        signature: request.keyBundle.skey.signature
                    },
                    oneTimeKey: {
                        id: request.keyBundle.key.id,
                        publicKey: request.keyBundle.key.publicKey
                    }
                },
                { reuseExisting: true }
            )
            await this.refreshPqSessionFromRetryBundle(request, sessionAddress, requestLogger)
            return this.applySessionBaseKeyPolicy(
                request,
                requesterJid,
                sessionAddress,
                requesterNormalizedDeviceJid
            )
        }

        const sessionStillExists = currentSession !== null && !regIdMismatch
        if (sessionStillExists) {
            return this.applySessionBaseKeyPolicy(
                request,
                requesterJid,
                sessionAddress,
                requesterNormalizedDeviceJid
            )
        }

        if (!(await this.establishRequesterSession(requesterNormalizedDeviceJid, sessionAddress))) {
            return false
        }
        return this.applySessionBaseKeyPolicy(
            request,
            requesterJid,
            sessionAddress,
            requesterNormalizedDeviceJid
        )
    }

    /**
     * A 1:1 retry bundle from another account resets the post-quantum session:
     * the old one is dropped and, when the bundle offers a Kyber key, a fresh one
     * is built. Failures keep the classic session that was just rebuilt.
     */
    private async refreshPqSessionFromRetryBundle(
        request: WaParsedRetryRequest,
        sessionAddress: ReturnType<typeof parseSignalAddressFromJid>,
        requestLogger: Logger
    ): Promise<void> {
        const bundle = request.keyBundle
        const credentials = this.deps.getCurrentCredentials()
        const pqAddress =
            bundle &&
            this.pqPolicy.isOneToOneEnabled() &&
            !isGroupOrBroadcastJid(request.from) &&
            !isOwnAccountJid(
                `${sessionAddress.user}@${sessionAddress.server}`,
                credentials?.meJid,
                credentials?.meLid
            )
                ? toPqSessionAddress(sessionAddress)
                : null
        if (!bundle || !pqAddress) {
            return
        }
        try {
            await this.deps.sessionStore.deleteSession(pqAddress)
            if (!bundle.kyberKey || !bundle.key) {
                return
            }
            await this.deps.signalProtocol.establishOutgoingSession(pqAddress, {
                regId: request.regId,
                identity: bundle.identity,
                signedKey: {
                    id: bundle.skey.id,
                    publicKey: bundle.skey.publicKey,
                    signature: bundle.skey.signature!
                },
                oneTimeKey: { id: bundle.key.id, publicKey: bundle.key.publicKey },
                kyberKey: bundle.kyberKey
            })
        } catch (error) {
            requestLogger.warn('retry request pq session rebuild failed', {
                message: toError(error).message
            })
        }
    }

    private async applySessionBaseKeyPolicy(
        request: WaParsedRetryRequest,
        requesterJid: string,
        sessionAddress: ReturnType<typeof parseSignalAddressFromJid>,
        requesterNormalizedDeviceJid: string
    ): Promise<boolean> {
        if (request.retryCount < 2) {
            return true
        }
        const currentSession = await this.deps.sessionStore.getSession(sessionAddress)
        const sessionBaseKey = currentSession?.aliceBaseKey ?? null
        if (!sessionBaseKey) {
            return true
        }
        const expiresAtMs = Date.now() + this.retryTtlMs
        if (request.retryCount === 2) {
            this.setRetrySessionBaseKey(
                request.originalMsgId,
                requesterNormalizedDeviceJid,
                sessionBaseKey,
                expiresAtMs
            )
            return true
        }

        const saved = this.getRetrySessionBaseKey(
            request.originalMsgId,
            requesterNormalizedDeviceJid
        )
        if (!saved || !uint8Equal(saved.baseKey, sessionBaseKey)) {
            return true
        }

        await deleteSessionScopes(this.deps.sessionStore, sessionAddress)
        this.deps.logger.debug('retry request forcing session refresh due to repeated base key', {
            id: request.stanzaId,
            originalMsgId: request.originalMsgId,
            requester: requesterJid,
            remoteRetryCount: request.retryCount,
            ...getRemoteRetryReasonLogFields(request.retryReason)
        })
        return this.establishRequesterSession(requesterNormalizedDeviceJid, sessionAddress)
    }

    private async markRetryRequesterSenderKeyAsStale(
        request: WaParsedRetryRequest,
        requesterJid: string,
        sessionAddress: ReturnType<typeof parseSignalAddressFromJid>
    ): Promise<void> {
        if (!isGroupOrBroadcastJid(request.from)) {
            return
        }
        try {
            const deleted = await this.deps.senderKeyStore.markForgetSenderKey(request.from, [
                sessionAddress
            ])
            this.deps.logger.debug('marked sender key as stale for group retry requester', {
                groupJid: request.from,
                requester: requesterJid,
                deleted
            })
        } catch (error) {
            this.deps.logger.warn('failed to mark sender key as stale for group retry requester', {
                groupJid: request.from,
                requester: requesterJid,
                message: toError(error).message
            })
        }
    }

    /**
     * Builds a session for a requester that has none, from a freshly fetched key bundle. A
     * `key_fetch` does not work here: it leaves out a device whose registration id is current.
     */
    private async establishRequesterSession(
        requesterNormalizedDeviceJid: string,
        sessionAddress: ReturnType<typeof parseSignalAddressFromJid>
    ): Promise<boolean> {
        try {
            await this.deps.sessionResolver.ensureSession(
                sessionAddress,
                requesterNormalizedDeviceJid
            )
            return true
        } catch (error) {
            this.deps.logger.debug('failed to build a session for retry requester', {
                requester: requesterNormalizedDeviceJid,
                message: toError(error).message
            })
            return false
        }
    }

    private async authorizeRetryRequest(
        request: WaParsedRetryRequest,
        outbound: WaRetryOutboundMessageRecord,
        requesterJid: string,
        requesterAddress: ReturnType<typeof parseSignalAddressFromJid>,
        requesterNormalizedDeviceJid: string
    ): Promise<RetryAuthorization> {
        if (outbound.state === 'ineligible') {
            return { authorized: false, reason: `state_${outbound.state}` }
        }
        let requesterStatus: {
            readonly eligible: boolean
            readonly delivered: boolean
        } | null = null
        try {
            requesterStatus = await this.deps.retryStore.getOutboundRequesterStatus(
                outbound.messageId,
                toUserJid(requesterNormalizedDeviceJid)
            )
        } catch (error) {
            this.deps.logger.warn('failed to resolve outbound requester status from retry store', {
                id: request.stanzaId,
                originalMsgId: request.originalMsgId,
                requester: requesterJid,
                message: toError(error).message
            })
        }
        if (requesterStatus) {
            if (!requesterStatus.eligible) {
                return { authorized: false, reason: 'requester_device_not_eligible' }
            }
            if (requesterStatus.delivered) {
                return { authorized: false, reason: 'requester_already_delivered' }
            }
        }
        const isGroupOutbound = isGroupOrBroadcastJid(outbound.toJid)
        if (!isGroupOutbound && (outbound.state === 'read' || outbound.state === 'played')) {
            return { authorized: false, reason: `state_${outbound.state}` }
        }
        if (!requesterStatus) {
            const requesterAuthorized = await this.isRequesterAuthorizedDevice(
                requesterJid,
                requesterAddress,
                requesterNormalizedDeviceJid
            )
            if (!requesterAuthorized) {
                return { authorized: false, reason: 'requester_device_not_authorized' }
            }
        }
        return { authorized: true }
    }

    private async isRequesterAuthorizedDevice(
        requesterJid: string,
        requesterAddress: ReturnType<typeof parseSignalAddressFromJid>,
        requesterNormalizedDeviceJid: string
    ): Promise<boolean> {
        try {
            const requesterUser = `${requesterAddress.user}@${requesterAddress.server}`
            if (requesterNormalizedDeviceJid === normalizeDeviceJid(requesterUser)) {
                return true
            }
            const synced = await this.deps.signalDeviceSync.syncDeviceList([requesterUser])
            const target = synced.find((entry) => entry.jid === requesterUser)
            if (!target) {
                return false
            }
            for (let index = 0; index < target.deviceJids.length; index += 1) {
                if (normalizeDeviceJid(target.deviceJids[index]) === requesterNormalizedDeviceJid) {
                    return true
                }
            }
            return false
        } catch (error) {
            this.deps.logger.warn(
                'retry authorization failed while syncing requester device list',
                {
                    requester: requesterJid,
                    message: toError(error).message
                }
            )
            return false
        }
    }

    private mapOutboundStateFromReceiptType(type: string | undefined): WaRetryOutboundState | null {
        if (type === WA_MESSAGE_TYPES.RECEIPT_TYPE_READ) {
            return 'read'
        }
        if (type === WA_MESSAGE_TYPES.RECEIPT_TYPE_PLAYED) {
            return 'played'
        }
        if (
            type === undefined ||
            type === '' ||
            type === WA_MESSAGE_TYPES.RECEIPT_TYPE_DELIVERY ||
            type === WA_MESSAGE_TYPES.RECEIPT_TYPE_SENDER ||
            type === WA_MESSAGE_TYPES.RECEIPT_TYPE_INACTIVE ||
            type === WA_MESSAGE_TYPES.RECEIPT_TYPE_PEER
        ) {
            return 'delivered'
        }
        return null
    }

    private async sendRetryAckSafe(receiptNode: BinaryNode): Promise<void> {
        if (!receiptNode.attrs.id || !receiptNode.attrs.from) {
            this.deps.logger.warn('retry ack skipped: missing receipt id/from', {
                hasId: receiptNode.attrs.id !== undefined,
                hasFrom: receiptNode.attrs.from !== undefined,
                participant: receiptNode.attrs.participant,
                type: receiptNode.attrs.type
            })
            return
        }
        try {
            await this.deps.sendNode(
                buildAckNode({
                    kind: 'receipt',
                    node: receiptNode,
                    retryType: true
                })
            )
        } catch (error) {
            this.deps.logger.warn('failed to send retry ack', {
                id: receiptNode.attrs.id,
                from: receiptNode.attrs.from,
                participant: receiptNode.attrs.participant,
                message: toError(error).message
            })
        }
    }

    private async maybeCleanupRetryStore(nowMs: number): Promise<void> {
        if (nowMs < this.nextRetryCleanupAtMs) {
            return
        }
        this.nextRetryCleanupAtMs = nowMs + RETRY_CLEANUP_INTERVAL_MS
        this.cleanupRetrySessionBaseKeys(nowMs)
        this.cleanupDecryptRecoveryState(nowMs)
        try {
            await this.deps.retryStore.cleanupExpired(nowMs)
        } catch (error) {
            this.deps.logger.warn('retry store cleanup failed', {
                message: toError(error).message
            })
        }
    }

    private cleanupDecryptRecoveryState(nowMs: number): void {
        for (const [key, entry] of this.peerFailureWindows) {
            if (entry.expiresAtMs > nowMs) {
                continue
            }
            this.peerFailureWindows.delete(key)
        }
        for (const [key, entry] of this.pendingDecryptFailures) {
            if (entry.expiresAtMs > nowMs) {
                continue
            }
            this.pendingDecryptFailures.delete(key)
        }
    }

    private retrySessionBaseKeyMapKey(
        originalMsgId: string,
        requesterNormalizedDeviceJid: string
    ): string {
        return `${originalMsgId}|${requesterNormalizedDeviceJid}`
    }

    private setRetrySessionBaseKey(
        originalMsgId: string,
        requesterNormalizedDeviceJid: string,
        baseKey: Uint8Array,
        expiresAtMs: number
    ): void {
        const key = this.retrySessionBaseKeyMapKey(originalMsgId, requesterNormalizedDeviceJid)
        setBoundedMapEntry(
            this.retrySessionBaseKeys,
            key,
            {
                baseKey: Uint8Array.from(baseKey),
                expiresAtMs
            },
            RETRY_SESSION_BASE_KEY_CACHE_MAX_ENTRIES
        )
    }

    private getRetrySessionBaseKey(
        originalMsgId: string,
        requesterNormalizedDeviceJid: string
    ): RetrySessionBaseKeySnapshot | null {
        const key = this.retrySessionBaseKeyMapKey(originalMsgId, requesterNormalizedDeviceJid)
        const entry = this.retrySessionBaseKeys.get(key)
        if (!entry) {
            return null
        }
        if (entry.expiresAtMs <= Date.now()) {
            this.retrySessionBaseKeys.delete(key)
            return null
        }
        return entry
    }

    private cleanupRetrySessionBaseKeys(nowMs: number): void {
        for (const [key, entry] of this.retrySessionBaseKeys) {
            if (entry.expiresAtMs > nowMs) {
                continue
            }
            this.retrySessionBaseKeys.delete(key)
        }
    }

    private isSenderFromOwnAccount(context: WaRetryDecryptFailureContext): boolean {
        const senderUser = parseSignalAddressFromJid(context.participant ?? context.from).user
        const credentials = this.deps.getCurrentCredentials()
        const meLid = credentials?.meLid
        if (meLid && parseSignalAddressFromJid(meLid).user === senderUser) return true
        const meJid = credentials?.meJid
        return !!meJid && parseSignalAddressFromJid(meJid).user === senderUser
    }

    /**
     * Queues a `PLACEHOLDER_MESSAGE_RESEND` peer request for a message the server
     * delivered as `<unavailable/>` (no `<enc>` to decrypt, so no retry receipt).
     * Returns `false` when the placeholder is unrecoverable, too old, or this
     * session is the primary. The payload surfaces later as a `message` event.
     */
    public onUnavailableMessage(context: WaRetryDecryptFailureContext): boolean {
        return this.enqueuePlaceholderResend(context)
    }

    private getPlaceholderResendMaxAgeSeconds(): number {
        const days = tryAsNumber(
            this.deps.getAbPropNumber?.('placeholder_message_resend_maximum_days_limit')
        )
        return (
            (days !== null && days > 0 ? days : PLACEHOLDER_RESEND_FALLBACK_MAX_AGE_DAYS) *
            DAY_SECONDS
        )
    }

    /**
     * Builds the message key the primary indexes the message under: the chat is
     * the `from`, or the `recipient` for a self-sent 1:1, always without the
     * `:device` segment. The participant rides along only for an incoming
     * group/broadcast message. Asking with the raw device-addressed `from`
     * matches nothing and the resend comes back empty.
     */
    private buildPlaceholderResendKey(
        context: WaRetryDecryptFailureContext
    ): PlaceholderResendQueueItem {
        const fromMe = this.isSenderFromOwnAccount(context)
        const isGroupOrBroadcast = isGroupOrBroadcastJid(context.from)
        const chatJid =
            fromMe && !isGroupOrBroadcast
                ? (context.messageNode.attrs.recipient ?? context.from)
                : context.from
        return {
            remoteJid: toUserJid(chatJid),
            id: context.stanzaId,
            fromMe,
            ...(!fromMe && isGroupOrBroadcast && context.participant
                ? { participant: toUserJid(context.participant) }
                : {})
        }
    }

    private enqueuePlaceholderResend(context: WaRetryDecryptFailureContext): boolean {
        if (!this.deps.peerDataOperation || !this.deps.emitIncomingMessage) {
            return false
        }
        if (this.deps.isMobilePrimary?.()) {
            return false
        }
        const skipSubtype = resolvePlaceholderResendSkipSubtype(context.messageNode)
        if (skipSubtype !== null) {
            this.deps.logger.trace('placeholder resend skipped: unrecoverable placeholder', {
                id: context.stanzaId,
                subtype: skipSubtype
            })
            return false
        }
        const timestampSeconds = context.t ? Number(context.t) : Date.now() / 1000
        if (Number.isFinite(timestampSeconds)) {
            const ageSeconds = Date.now() / 1000 - timestampSeconds
            if (ageSeconds > this.getPlaceholderResendMaxAgeSeconds()) {
                return false
            }
        }
        if (this.placeholderInFlight.has(context.stanzaId)) {
            return true
        }
        if (this.placeholderInFlight.size >= PLACEHOLDER_RESEND_IN_FLIGHT_MAX) {
            this.deps.logger.warn('placeholder resend: in-flight set saturated, dropping enqueue', {
                id: context.stanzaId,
                maxInFlight: PLACEHOLDER_RESEND_IN_FLIGHT_MAX
            })
            return false
        }
        this.placeholderInFlight.add(context.stanzaId)
        this.placeholderQueue.push(this.buildPlaceholderResendKey(context))
        if (this.placeholderTimer === null) {
            this.placeholderTimer = setTimeout(() => {
                this.placeholderTimer = null
                void this.flushPlaceholderBatch()
            }, PLACEHOLDER_RESEND_DEBOUNCE_MS)
        }
        return true
    }

    private async flushPlaceholderBatch(): Promise<void> {
        const peerDataOperation = this.deps.peerDataOperation
        const emitIncomingMessage = this.deps.emitIncomingMessage
        if (!peerDataOperation || !emitIncomingMessage) {
            this.placeholderQueue = []
            this.placeholderInFlight.clear()
            return
        }
        while (this.placeholderQueue.length > 0) {
            const batch = this.placeholderQueue.splice(0, PLACEHOLDER_RESEND_BATCH_SIZE)
            try {
                const results = await peerDataOperation.request(
                    proto.Message.PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
                    {
                        placeholderMessageResendRequest: batch.map((item) => ({
                            messageKey: {
                                remoteJid: item.remoteJid,
                                id: item.id,
                                fromMe: item.fromMe,
                                participant: item.participant
                            }
                        }))
                    },
                    { timeoutMs: PLACEHOLDER_RESEND_TIMEOUT_MS }
                )
                const meJid = this.deps.getCurrentCredentials()?.meJid
                for (const result of results) {
                    const bytes = result.placeholderMessageResendResponse?.webMessageInfoBytes
                    if (!bytes) {
                        continue
                    }
                    try {
                        const recovered = proto.WebMessageInfo.decode(bytes)
                        const recoveredId = recovered.key?.id
                        if (recoveredId) {
                            this.completePendingDecryptRecovery(recoveredId, 'placeholder_resend')
                        }
                        emitIncomingMessage(buildRecoveredIncomingEvent(recovered, meJid))
                    } catch (error) {
                        this.deps.logger.warn(
                            'placeholder resend: failed to decode WebMessageInfo',
                            {
                                message: toError(error).message
                            }
                        )
                    }
                }
            } catch (error) {
                this.deps.logger.warn('placeholder resend: request failed', {
                    batchSize: batch.length,
                    message: toError(error).message
                })
            } finally {
                for (const item of batch) {
                    this.placeholderInFlight.delete(item.id)
                }
            }
        }
    }
}
