import { EventEmitter } from 'node:events'

import type { WaAuthCredentials } from '@auth/types'
import { mapDisconnectStatusCode } from '@baileys/constants'
import type {
    BaileysEventEmitter,
    BaileysEventKey,
    BaileysGroupMetadata,
    BaileysSocketUser,
    CallUpdateEvent,
    MessageReceiptUpdateEvent,
    ParticipantAction,
    WAMessage,
    WAPresence
} from '@baileys/types'
import type {
    WaConnectionEvent,
    WaGroupEvent,
    WaIncomingCallEvent,
    WaIncomingChatstateEvent,
    WaIncomingMessageEvent,
    WaIncomingPresenceEvent,
    WaIncomingReceiptEvent
} from '@client/types'
import type { WaClient } from '@client/WaClient'
import { proto } from '@proto'

const ALL_EVENTS: readonly BaileysEventKey[] = [
    'connection.update',
    'creds.update',
    'messages.upsert',
    'messages.update',
    'message-receipt.update',
    'group-participants.update',
    'groups.update',
    'presence.update',
    'call'
]

export function createBaileysEventEmitter(): BaileysEventEmitter {
    const emitter = new EventEmitter()
    emitter.setMaxListeners(0)

    return {
        on(event, listener) {
            emitter.on(event, listener)
        },
        off(event, listener) {
            emitter.off(event, listener)
        },
        once(event, listener) {
            emitter.once(event, listener)
        },
        emit(event, arg) {
            return emitter.emit(event, arg)
        },
        removeAllListeners(event) {
            emitter.removeAllListeners(event)
        },
        process(handler) {
            const bound: Array<readonly [BaileysEventKey, (arg: unknown) => void]> = []
            for (let i = 0; i < ALL_EVENTS.length; i += 1) {
                const key = ALL_EVENTS[i]
                const listener = (arg: unknown): void => {
                    void handler({ [key]: arg })
                }
                bound.push([key, listener])
                emitter.on(key, listener)
            }
            return () => {
                for (let i = 0; i < bound.length; i += 1) {
                    emitter.off(bound[i][0], bound[i][1])
                }
            }
        }
    }
}

export function incomingEventToWAMessage(event: WaIncomingMessageEvent): WAMessage {
    return {
        key: {
            remoteJid: event.key.remoteJid,
            fromMe: event.key.fromMe,
            id: event.key.id,
            ...(event.key.participant ? { participant: event.key.participant } : {}),
            ...(event.key.remoteJidAlt ? { remoteJidAlt: event.key.remoteJidAlt } : {}),
            ...(event.key.participantAlt ? { participantAlt: event.key.participantAlt } : {})
        },
        message: event.message ?? null,
        messageTimestamp: event.timestampSeconds ?? Math.floor(Date.now() / 1000),
        pushName: event.pushName ?? undefined,
        broadcast: event.key.isBroadcast
    }
}

function mapGroupAction(action: string): ParticipantAction | null {
    if (action === 'add' || action === 'remove' || action === 'promote' || action === 'demote') {
        return action
    }
    return null
}

function mapReceiptStatus(status: WaIncomingReceiptEvent['status']): number {
    switch (status) {
        case 'read':
            return proto.WebMessageInfo.Status.READ
        case 'played':
            return proto.WebMessageInfo.Status.PLAYED
        case 'delivered':
            return proto.WebMessageInfo.Status.DELIVERY_ACK
        default:
            return proto.WebMessageInfo.Status.SERVER_ACK
    }
}

export function bindBaileysEvents(
    client: WaClient,
    ev: BaileysEventEmitter,
    onCredentials: (credentials: WaAuthCredentials) => void
): () => void {
    const onQr = (event: { readonly qr: string }): void => {
        ev.emit('connection.update', { qr: event.qr })
    }

    const onConnection = (event: WaConnectionEvent): void => {
        if (event.status === 'open') {
            ev.emit('connection.update', {
                connection: 'open',
                isNewLogin: event.isNewLogin,
                receivedPendingNotifications: true
            })
            return
        }
        const statusCode = mapDisconnectStatusCode(event)
        const error = Object.assign(new Error(`connection closed: ${event.reason}`), {
            output: { statusCode }
        })
        ev.emit('connection.update', {
            connection: 'close',
            lastDisconnect: { error, date: new Date() }
        })
    }

    const onPaired = (event: { readonly credentials: WaAuthCredentials }): void => {
        onCredentials(event.credentials)
        ev.emit('creds.update', event.credentials)
    }

    const onMessage = (event: WaIncomingMessageEvent): void => {
        ev.emit('messages.upsert', {
            messages: [incomingEventToWAMessage(event)],
            type: event.offline ? 'append' : 'notify'
        })
    }

    const onReceipt = (event: WaIncomingReceiptEvent): void => {
        const remoteJid = event.chatJid ?? ''
        const status = mapReceiptStatus(event.status)
        const nowSec = Math.floor(Date.now() / 1000)
        const receiptUpdates: MessageReceiptUpdateEvent[] = []
        const msgUpdates = event.messageIds.map((id) => {
            receiptUpdates.push({
                key: {
                    remoteJid,
                    id,
                    fromMe: true,
                    ...(event.participantJid ? { participant: event.participantJid } : {})
                },
                receipt: {
                    userJid: event.participantJid ?? remoteJid,
                    ...(event.status === 'delivered' ? { receiptTimestamp: nowSec } : {}),
                    ...(event.status === 'read' ? { readTimestamp: nowSec } : {}),
                    ...(event.status === 'played' ? { playedTimestamp: nowSec } : {})
                }
            })
            return {
                key: {
                    remoteJid,
                    id,
                    fromMe: true,
                    ...(event.participantJid ? { participant: event.participantJid } : {})
                },
                update: { status }
            }
        })
        if (receiptUpdates.length > 0) {
            ev.emit('message-receipt.update', receiptUpdates)
            ev.emit('messages.update', msgUpdates)
        }
    }

    const onGroup = (event: WaGroupEvent): void => {
        const id = event.groupJid ?? event.chatJid
        if (!id) return
        const participantAction = mapGroupAction(event.action)
        if (participantAction && event.participants && event.participants.length > 0) {
            const participants = event.participants
                .map((p) => p.jid)
                .filter((jid): jid is string => typeof jid === 'string' && jid.length > 0)
            if (participants.length > 0) {
                ev.emit('group-participants.update', {
                    id,
                    ...(event.authorJid ? { author: event.authorJid } : {}),
                    participants,
                    action: participantAction
                })
            }
            return
        }
        const update: Partial<BaileysGroupMetadata> = { id }
        if (event.subject !== undefined) update.subject = event.subject
        if (event.description !== undefined) update.desc = event.description
        if (event.descriptionId !== undefined) update.descId = event.descriptionId
        if (event.action === 'announce') update.announce = event.enabled ?? true
        if (event.action === 'restrict') update.restrict = event.enabled ?? true
        if (event.expirationSeconds !== undefined)
            update.ephemeralDuration = event.expirationSeconds
        ev.emit('groups.update', [update])
    }

    const onPresence = (event: WaIncomingPresenceEvent): void => {
        const id = event.chatJid
        if (!id) return
        const lastKnownPresence: WAPresence =
            event.type === 'available' ? 'available' : 'unavailable'
        const lastSeen = typeof event.lastSeen === 'number' ? event.lastSeen : undefined
        ev.emit('presence.update', {
            id,
            presences: {
                [id]: {
                    lastKnownPresence,
                    ...(lastSeen !== undefined ? { lastSeen } : {})
                }
            }
        })
    }

    const onChatstate = (event: WaIncomingChatstateEvent): void => {
        const id = event.chatJid
        if (!id) return
        const participant = event.participantJid ?? id
        const lastKnownPresence: WAPresence =
            event.state === 'composing'
                ? event.media === 'audio'
                    ? 'recording'
                    : 'composing'
                : 'paused'
        ev.emit('presence.update', {
            id,
            presences: {
                [participant]: { lastKnownPresence }
            }
        })
    }

    const onCall = (event: WaIncomingCallEvent): void => {
        const from = event.callerPnJid ?? event.callCreatorJid ?? event.chatJid ?? ''
        const callEvent: CallUpdateEvent = {
            chatId: event.groupJid ?? from,
            from,
            id: event.callId ?? event.stanzaId ?? '',
            date: new Date(),
            offline: Boolean(event.offline),
            status: event.type,
            isVideo: event.isVideo,
            isGroup: Boolean(event.groupJid),
            ...(event.groupJid ? { groupJid: event.groupJid } : {})
        }
        ev.emit('call', [callEvent])
    }

    client.on('auth_qr', onQr)
    client.on('connection', onConnection)
    client.on('auth_paired', onPaired)
    client.on('message', onMessage)
    client.on('receipt', onReceipt)
    client.on('group', onGroup)
    client.on('presence', onPresence)
    client.on('chatstate', onChatstate)
    client.on('call', onCall)

    return () => {
        client.off('auth_qr', onQr)
        client.off('connection', onConnection)
        client.off('auth_paired', onPaired)
        client.off('message', onMessage)
        client.off('receipt', onReceipt)
        client.off('group', onGroup)
        client.off('presence', onPresence)
        client.off('chatstate', onChatstate)
        client.off('call', onCall)
    }
}

export function credentialsToSocketUser(
    credentials: WaAuthCredentials | null | undefined
): BaileysSocketUser | undefined {
    if (!credentials?.meJid) return undefined
    return {
        id: credentials.meJid,
        ...(credentials.meDisplayName ? { name: credentials.meDisplayName } : {}),
        ...(credentials.meLid ? { lid: credentials.meLid } : {})
    }
}
