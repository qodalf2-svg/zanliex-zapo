import type { WaConnectionEvent } from '@client/types'
import { proto } from '@proto'
import { WA_DEFAULTS } from '@protocol/constants'
import { WA_DISCONNECT_REASONS } from '@protocol/stream'

export { proto }

export const S_WHATSAPP_NET = `@${WA_DEFAULTS.HOST_DOMAIN}`

export const DisconnectReason = Object.freeze({
    connectionClosed: 428,
    connectionLost: 408,
    connectionReplaced: 440,
    timedOut: 408,
    loggedOut: 401,
    badSession: 500,
    restartRequired: 515,
    multideviceMismatch: 411,
    forbidden: 403,
    unavailableService: 503
} as const)

export type DisconnectReasonCode = (typeof DisconnectReason)[keyof typeof DisconnectReason]

export const WAMessageStubType = proto.WebMessageInfo.StubType

export const WAMessageStatus = proto.WebMessageInfo.Status

export const Browsers = Object.freeze({
    ubuntu: (browser: string): readonly [string, string, string] => ['Ubuntu', browser, '22.04.4'],
    macOS: (browser: string): readonly [string, string, string] => ['Mac OS', browser, '14.4.1'],
    windows: (browser: string): readonly [string, string, string] => [
        'Windows',
        browser,
        '10.0.22631'
    ],
    zapo: (browser: string): readonly [string, string, string] => ['ZanliexZapo', browser, '1.2.1'],
    appropriate: (browser: string): readonly [string, string, string] => [
        process.platform === 'darwin'
            ? 'Mac OS'
            : process.platform === 'win32'
              ? 'Windows'
              : 'Ubuntu',
        browser,
        '1.0.0'
    ]
})

export function mapDisconnectStatusCode(
    event: Extract<WaConnectionEvent, { readonly status: 'close' }>
): number {
    if (event.isLogout) {
        return DisconnectReason.loggedOut
    }
    switch (event.reason) {
        case WA_DISCONNECT_REASONS.STREAM_ERROR_REPLACED:
            return DisconnectReason.connectionReplaced
        case WA_DISCONNECT_REASONS.STREAM_ERROR_FORCE_LOGIN:
            return DisconnectReason.restartRequired
        case WA_DISCONNECT_REASONS.STREAM_ERROR_DEVICE_REMOVED:
        case WA_DISCONNECT_REASONS.STREAM_ERROR_FORCE_LOGOUT:
        case WA_DISCONNECT_REASONS.FAILURE_NOT_AUTHORIZED:
        case WA_DISCONNECT_REASONS.PRIMARY_IDENTITY_KEY_CHANGE:
            return DisconnectReason.loggedOut
        case WA_DISCONNECT_REASONS.FAILURE_LOCKED:
        case WA_DISCONNECT_REASONS.FAILURE_BANNED:
            return DisconnectReason.forbidden
        case WA_DISCONNECT_REASONS.FAILURE_SERVICE_UNAVAILABLE:
            return DisconnectReason.unavailableService
        case WA_DISCONNECT_REASONS.CLIENT_DISCONNECTED:
        case WA_DISCONNECT_REASONS.COMMS_STOPPED:
            return DisconnectReason.connectionClosed
        default:
            return event.code ?? DisconnectReason.connectionLost
    }
}
