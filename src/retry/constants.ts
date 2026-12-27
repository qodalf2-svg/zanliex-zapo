export const MAX_RETRY_ATTEMPTS = 5
export const RETRY_KEYS_MIN_COUNT = 2
export const RETRY_OUTBOUND_TTL_MS = 60 * 1000
export const RETRY_RECEIPT_VERSION = '1'
export const DEFAULT_DECRYPT_PEER_COOLDOWN_MS = 15_000
export const DEFAULT_DECRYPT_PEER_BURST_THRESHOLD = 5
export const DEFAULT_DECRYPT_PEER_BURST_WINDOW_MS = 10_000

export const RETRY_REASON = Object.freeze({
    UnknownError: 0,
    SignalErrorNoSession: 1,
    SignalErrorInvalidKey: 2,
    SignalErrorInvalidKeyId: 3,
    SignalErrorInvalidMessage: 4,
    SignalErrorInvalidSignature: 5,
    SignalErrorFutureMessage: 6,
    SignalErrorBadMac: 7,
    SignalErrorInvalidSession: 8,
    SignalErrorInvalidMsgKey: 9,
    BadBroadcastEphemeralSetting: 10,
    UnknownCompanionNoPrekey: 11,
    AdvFailure: 12,
    StatusRevokeDelay: 13
} as const)

export type WaRetryReasonName = keyof typeof RETRY_REASON
export type WaRetryReasonCode = (typeof RETRY_REASON)[WaRetryReasonName]
