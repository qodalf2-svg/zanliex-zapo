import type { WA_MESSAGE_TYPES } from '@protocol/message'
import type { WaRetryReasonCode, WaRetryReasonName } from '@retry/constants'
import type { BinaryNode } from '@transport/types'

export type WaRetryReceiptType =
    | typeof WA_MESSAGE_TYPES.RECEIPT_TYPE_RETRY
    | typeof WA_MESSAGE_TYPES.RECEIPT_TYPE_ENC_REKEY_RETRY
export type WaRetryOutboundMode = 'plaintext' | 'encrypted' | 'opaque_node'
export type WaRetryOutboundState = 'pending' | 'delivered' | 'read' | 'played' | 'ineligible'

export interface WaRetryKey {
    readonly id: number
    readonly publicKey: Uint8Array
    readonly signature?: Uint8Array
}

export interface WaRetryKeyBundle {
    readonly identity: Uint8Array
    readonly deviceIdentity?: Uint8Array
    readonly key?: WaRetryKey
    readonly skey: WaRetryKey
    /** Post-quantum pre-key: the requester's last-resort Kyber key. */
    readonly kyberKey?: Required<WaRetryKey>
}

export interface WaParsedRetryRequest {
    readonly type: WaRetryReceiptType
    readonly stanzaId: string
    readonly from: string
    readonly participant?: string
    readonly recipient?: string
    readonly offline: boolean
    readonly isLid: boolean
    readonly originalMsgId: string
    readonly retryCount: number
    readonly retryReason?: number
    readonly t?: string
    readonly regId: number
    readonly keyBundle?: WaRetryKeyBundle
}

export interface WaRetryDecryptFailureContext {
    readonly messageNode: BinaryNode
    readonly stanzaId: string
    readonly from: string
    readonly participant?: string
    readonly recipient?: string
    readonly t?: string
    readonly encType?: string
}

export interface WaRetryDecryptSuccessContext {
    readonly stanzaId: string
    readonly from: string
    readonly participant?: string
    readonly encType?: string
}

export type WaDecryptRecoveryScope = 'direct' | 'group' | 'broadcast' | 'status'

export type WaDecryptRecoveryAction =
    | 'retry_receipt'
    | 'retry_receipt_with_keys'
    | 'session_reset_and_retry'
    | 'sender_key_reset_and_retry'
    | 'placeholder_resend'
    | 'cooldown_suppressed'
    | 'queue_saturated'
    | 'give_up'

export type WaDecryptRecoveryGiveUpCause =
    | 'max_retries'
    | 'queue_saturated'
    | 'missing_registration'

export type WaDecryptRecoveryVia = 'retry_resend' | 'placeholder_resend'

export interface WaDecryptRecoveryOptions {
    /**
     * Per-peer cooldown duration (ms) activated once decrypt failures from the
     * same peer exceed `peerBurstThreshold` inside `peerBurstWindowMs`. Set to
     * `0` to disable per-peer cooldown suppression. Defaults to `15_000`.
     */
    readonly peerCooldownMs?: number
    /**
     * Number of decrypt failures from the same peer within `peerBurstWindowMs`
     * allowed before cooldown suppression activates. Defaults to `5`.
     */
    readonly peerBurstThreshold?: number
    /**
     * Sliding window (ms) used to count per-peer decrypt failure bursts.
     * Defaults to `10_000`.
     */
    readonly peerBurstWindowMs?: number
    /**
     * Automatically reset corrupted local Signal sessions for 1:1 chats
     * (including known PN/LID alias scopes) on keyed retries, or drop stale
     * local sender keys for group `skmsg` failures without touching 1:1
     * sessions. Defaults to `true`.
     */
    readonly autoResetCorruptedState?: boolean
}

export interface WaDecryptFailureEvent {
    readonly stanzaId: string
    readonly chatJid: string
    readonly senderJid: string
    readonly scope: WaDecryptRecoveryScope
    readonly encType?: string
    readonly retryCount: number
    readonly reasonCode?: WaRetryReasonCode
    readonly reasonName?: WaRetryReasonName | 'unknown'
    readonly errorMessage: string
    readonly action: WaDecryptRecoveryAction
    readonly offline: boolean
    readonly sessionReset: boolean
    readonly cooldownRemainingMs?: number
}

export interface WaDecryptRecoveredEvent {
    readonly stanzaId: string
    readonly chatJid: string
    readonly senderJid: string
    readonly scope: WaDecryptRecoveryScope
    readonly via: WaDecryptRecoveryVia
    readonly attempts: number
    readonly elapsedMs: number
    readonly lastReasonCode?: WaRetryReasonCode
    readonly lastReasonName?: WaRetryReasonName | 'unknown'
}

export interface WaDecryptGiveUpEvent {
    readonly stanzaId: string
    readonly chatJid: string
    readonly senderJid: string
    readonly scope: WaDecryptRecoveryScope
    readonly encType?: string
    readonly retryCount: number
    readonly reasonCode?: WaRetryReasonCode
    readonly reasonName?: WaRetryReasonName | 'unknown'
    readonly errorMessage: string
    readonly cause: WaDecryptRecoveryGiveUpCause
    readonly offline: boolean
}

export interface WaRetryPlaintextReplayPayload {
    readonly mode: 'plaintext'
    readonly to: string
    readonly type: string
    readonly plaintext: Uint8Array
    // status@broadcast routing metadata to echo on retry; preserves the
    // original audience (contacts / allowlist / denylist / close_friends).
    readonly statusSetting?: string
    /** The original send carried `sender_intent="hosted"`: a resend repeats the mark. */
    readonly senderIntentHosted?: boolean
}

export interface WaRetryEncryptedReplayPayload {
    readonly mode: 'encrypted'
    readonly to: string
    readonly type: string
    readonly encType: 'msg' | 'pkmsg' | 'skmsg'
    readonly ciphertext: Uint8Array
    readonly participant?: string
}

export interface WaRetryOpaqueNodeReplayPayload {
    readonly mode: 'opaque_node'
    readonly node: Uint8Array
}

export type WaRetryReplayPayload =
    | WaRetryPlaintextReplayPayload
    | WaRetryEncryptedReplayPayload
    | WaRetryOpaqueNodeReplayPayload

export type WaRetryStoredReplayPayload = Uint8Array | WaRetryReplayPayload

export interface WaRetryOutboundMessageRecord {
    readonly messageId: string
    readonly toJid: string
    readonly eligibleRequesterDeviceJids?: readonly string[]
    readonly deliveredRequesterDeviceJids?: readonly string[]
    readonly replayMode: WaRetryOutboundMode
    readonly replayPayload: WaRetryStoredReplayPayload
    readonly state: WaRetryOutboundState
    readonly updatedAtMs: number
    readonly expiresAtMs: number
}
