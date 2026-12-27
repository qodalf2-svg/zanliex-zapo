import type { WaIncomingCallEvent } from '@client/types'
import { WA_CALL_PAYLOAD_TAGS } from '@protocol/call'
import { WA_NODE_TAGS } from '@protocol/nodes'
import type { BinaryNode } from '@transport/types'

export interface WaAntiCallClientLike {
    readonly on: (event: 'call', listener: (ev: WaIncomingCallEvent) => void) => unknown
    readonly off: (event: 'call', listener: (ev: WaIncomingCallEvent) => void) => unknown
    readonly lowlevel: {
        readonly sendNode: (node: BinaryNode) => Promise<void>
    }
    readonly message?: {
        readonly send: (to: string, content: string) => Promise<unknown>
    }
    readonly privacy?: {
        readonly blockUser: (jid: string) => Promise<void>
    }
}

export interface WaAntiCallRejectedEvent {
    readonly callEvent: WaIncomingCallEvent
    readonly callerJid: string
    readonly warned: boolean
    readonly blocked: boolean
}

export interface WaAntiCallOptions {
    readonly warningMessage?: string
    readonly block?: boolean
    readonly shouldReject?: (event: WaIncomingCallEvent) => boolean
    readonly onRejected?: (info: WaAntiCallRejectedEvent) => void
    readonly onError?: (error: unknown, event: WaIncomingCallEvent) => void
}

export interface WaAntiCallController {
    readonly detach: () => void
    readonly isActive: boolean
    readonly rejectedCount: number
}

export function buildCallRejectNode(event: WaIncomingCallEvent): BinaryNode | null {
    const callId = event.callId
    const callCreatorJid = event.callCreatorJid
    const callerJid = event.callerPnJid ?? event.chatJid ?? callCreatorJid
    if (!callId || !callCreatorJid || !callerJid) {
        return null
    }
    return {
        tag: WA_NODE_TAGS.CALL,
        attrs: { to: callerJid },
        content: [
            {
                tag: WA_CALL_PAYLOAD_TAGS.REJECT,
                attrs: { 'call-id': callId, 'call-creator': callCreatorJid }
            }
        ]
    }
}

export function attachAntiCall(
    client: WaAntiCallClientLike,
    options: WaAntiCallOptions = {}
): WaAntiCallController {
    let active = true
    let rejectedCount = 0
    const seenCallIds = new Set<string>()

    const listener = (event: WaIncomingCallEvent): void => {
        if (!active || event.type !== WA_CALL_PAYLOAD_TAGS.OFFER) {
            return
        }
        if (options.shouldReject && !options.shouldReject(event)) {
            return
        }
        const node = buildCallRejectNode(event)
        if (!node) {
            return
        }
        const callId = event.callId as string
        if (seenCallIds.has(callId)) {
            return
        }
        seenCallIds.add(callId)
        const callerJid = node.attrs.to
        void (async () => {
            let warned = false
            let blocked = false
            try {
                await client.lowlevel.sendNode(node)
                rejectedCount += 1
                if (options.warningMessage && client.message) {
                    await client.message.send(callerJid, options.warningMessage)
                    warned = true
                }
                if (options.block && client.privacy) {
                    await client.privacy.blockUser(callerJid)
                    blocked = true
                }
                options.onRejected?.({ callEvent: event, callerJid, warned, blocked })
            } catch (error) {
                options.onError?.(error, event)
            }
        })()
    }

    client.on('call', listener)
    return {
        detach: () => {
            if (!active) {
                return
            }
            active = false
            client.off('call', listener)
        },
        get isActive() {
            return active
        },
        get rejectedCount() {
            return rejectedCount
        }
    }
}
