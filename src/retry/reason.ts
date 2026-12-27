import { RETRY_REASON, type WaRetryReasonCode, type WaRetryReasonName } from '@retry/constants'
import { toError } from '@util/primitives'

const RETRY_REASON_NAME_BY_CODE: ReadonlyMap<number, WaRetryReasonName> = new Map(
    (Object.entries(RETRY_REASON) as [WaRetryReasonName, WaRetryReasonCode][]).map(
        ([name, code]) => [code, name]
    )
)

const CORRUPTED_SESSION_REASONS = new Set<WaRetryReasonCode>([
    RETRY_REASON.SignalErrorNoSession,
    RETRY_REASON.SignalErrorInvalidKey,
    RETRY_REASON.SignalErrorInvalidKeyId,
    RETRY_REASON.SignalErrorInvalidMessage,
    RETRY_REASON.SignalErrorInvalidSignature,
    RETRY_REASON.SignalErrorBadMac,
    RETRY_REASON.SignalErrorInvalidSession,
    RETRY_REASON.SignalErrorInvalidMsgKey
])

const IMMEDIATE_SENDER_KEY_RESET_REASONS = new Set<WaRetryReasonCode>([
    RETRY_REASON.SignalErrorBadMac,
    RETRY_REASON.SignalErrorInvalidSignature,
    RETRY_REASON.SignalErrorInvalidKeyId
])

const RETRY_REASON_MATCHERS = [
    {
        matches: ['no session', 'session not found'],
        code: RETRY_REASON.SignalErrorNoSession
    },
    { matches: ['invalid key id'], code: RETRY_REASON.SignalErrorInvalidKeyId },
    { matches: ['invalid key'], code: RETRY_REASON.SignalErrorInvalidKey },
    {
        matches: [
            'invalid signal message',
            'invalid prekey signal message',
            'invalid sender key message'
        ],
        code: RETRY_REASON.SignalErrorInvalidMessage
    },
    { matches: ['invalid signature'], code: RETRY_REASON.SignalErrorInvalidSignature },
    {
        matches: ['too far in future', 'too many messages in future', 'future message'],
        code: RETRY_REASON.SignalErrorFutureMessage
    },
    { matches: ['invalid message mac', 'invalid mac'], code: RETRY_REASON.SignalErrorBadMac },
    { matches: ['invalid session'], code: RETRY_REASON.SignalErrorInvalidSession },
    { matches: ['invalid message key'], code: RETRY_REASON.SignalErrorInvalidMsgKey },
    {
        matches: [['broadcast', 'ephemeral']],
        code: RETRY_REASON.BadBroadcastEphemeralSetting
    },
    {
        matches: ['unknown companion', 'unknown device'],
        code: RETRY_REASON.UnknownCompanionNoPrekey
    },
    { matches: ['adv'], code: RETRY_REASON.AdvFailure },
    {
        matches: [['status', 'revoke', 'delay']],
        code: RETRY_REASON.StatusRevokeDelay
    }
] as const

/**
 * Maps a decryption/Signal error to the appropriate {@link WaRetryReasonCode}
 * so an outbound retry receipt carries the correct `error` attribute.
 * Returns `undefined` when no known reason matches.
 */
export function mapRetryReasonFromError(error: unknown): WaRetryReasonCode | undefined {
    const message = toError(error).message.toLowerCase()

    for (const matcher of RETRY_REASON_MATCHERS) {
        if (
            matcher.matches.some((candidate) =>
                Array.isArray(candidate)
                    ? candidate.every((part) => message.includes(part))
                    : message.includes(candidate as string)
            )
        ) {
            return matcher.code
        }
    }
    return undefined
}

/**
 * Resolves the canonical {@link WaRetryReasonName} for a retry reason code, or
 * `'unknown'` when the numeric code is unrecognized.
 */
export function getRetryReasonName(
    code: number | undefined
): WaRetryReasonName | 'unknown' | undefined {
    if (code === undefined) {
        return undefined
    }
    return RETRY_REASON_NAME_BY_CODE.get(code) ?? 'unknown'
}

/**
 * Returns `true` when the retry reason indicates a missing or corrupted Signal
 * session or sender-key state that can be repaired by resetting local state and
 * requesting a fresh key/distribution resend.
 */
export function isCorruptedSessionReason(code: WaRetryReasonCode | undefined): boolean {
    return code !== undefined && CORRUPTED_SESSION_REASONS.has(code)
}

/**
 * Returns `true` when an inbound group `skmsg` failure proves the locally
 * cached sender key is mismatched (MAC, signature, or key-id mismatch) and
 * should be dropped immediately before requesting a resend.
 */
export function isImmediateSenderKeyResetReason(code: WaRetryReasonCode | undefined): boolean {
    return code !== undefined && IMMEDIATE_SENDER_KEY_RESET_REASONS.has(code)
}
