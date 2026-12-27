import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import {
    createAntiDeleteCache,
    extractRevokedMessageKey,
    type WaProtocolMessageEventLike
} from '@message/kinds/anti-delete'
import type { WaIncomingMessageLike } from '@message/kinds/serializer'
import { proto } from '@proto'

function makeIncomingMessage(
    id: string,
    text: string,
    overrides: Partial<WaIncomingMessageLike> & {
        readonly chatJid?: string
        readonly senderJid?: string
        readonly fromMe?: boolean
        readonly isGroup?: boolean
    } = {}
): WaIncomingMessageLike {
    const chatJid = overrides.chatJid ?? '120363000000123@g.us'
    const isGroup = overrides.isGroup ?? chatJid.endsWith('@g.us')
    return {
        key: overrides.key ?? {
            remoteJid: chatJid,
            id,
            fromMe: overrides.fromMe ?? false,
            participant: isGroup ? (overrides.senderJid ?? '628111@s.whatsapp.net') : undefined,
            isGroup,
            isBroadcast: false,
            isNewsletter: false
        },
        pushName: overrides.pushName ?? 'Budi',
        timestampSeconds: overrides.timestampSeconds ?? 1_700_000_000,
        message: overrides.message ?? { conversation: text }
    }
}

function makeRevokeEvent(
    targetId: string,
    options: {
        readonly chatJid?: string
        readonly targetChatJid?: string
        readonly deletedByJid?: string
        readonly fromMe?: boolean
        readonly isGroup?: boolean
    } = {}
): WaProtocolMessageEventLike {
    const chatJid = options.chatJid ?? '120363000000123@g.us'
    const isGroup = options.isGroup ?? chatJid.endsWith('@g.us')
    const protocolMessage = {
        type: proto.Message.ProtocolMessage.Type.REVOKE,
        key: {
            remoteJid: options.targetChatJid ?? chatJid,
            id: targetId,
            fromMe: false,
            participant: isGroup ? (options.deletedByJid ?? '628111@s.whatsapp.net') : undefined
        }
    }
    return {
        key: {
            remoteJid: chatJid,
            id: `REV_${targetId}`,
            fromMe: options.fromMe ?? false,
            participant: isGroup ? (options.deletedByJid ?? '628111@s.whatsapp.net') : undefined,
            isGroup,
            isBroadcast: false,
            isNewsletter: false
        },
        timestampSeconds: 1_700_000_050,
        message: { protocolMessage },
        protocolMessage
    }
}

test('createAntiDeleteCache remembers messages, matches revokes, and enforces bounds/TTL', () => {
    let clockMs = 1_000_000
    const cache = createAntiDeleteCache({
        maxEntries: 2,
        ttlMs: 10_000,
        now: () => clockMs
    })

    // fromMe skipped by default
    assert.equal(cache.remember(makeIncomingMessage('M_SELF', 'own', { fromMe: true })), null)

    const m1 = cache.remember(makeIncomingMessage('M1', 'pesan rahasia'))
    assert.ok(m1)
    assert.equal(m1.parsed.text, 'pesan rahasia')

    const m2 = cache.remember(makeIncomingMessage('M2', 'pesan kedua'))
    assert.ok(m2)
    assert.equal(cache.size, 2)

    // Cross-chat/LID-PN fallback lookup by message ID when target remoteJid differs
    const deleted = cache.consumeRevoke(
        makeRevokeEvent('M1', {
            chatJid: '120363000000123@g.us',
            targetChatJid: '300000000000123@lid'
        })
    )
    assert.ok(deleted)
    assert.equal(deleted.targetMessageId, 'M1')
    assert.equal(deleted.original?.parsed.text, 'pesan rahasia')
    assert.equal(cache.size, 1)

    // TTL expiration
    clockMs += 20_000
    assert.equal(cache.get('120363000000123@g.us', 'M2'), null)
    assert.equal(cache.size, 0)

    // LRU maxEntries eviction
    cache.remember(makeIncomingMessage('A', 'one'))
    cache.remember(makeIncomingMessage('B', 'two'))
    cache.remember(makeIncomingMessage('C', 'three'))
    assert.equal(cache.size, 2)
    assert.equal(cache.get('120363000000123@g.us', 'A'), null)
    assert.ok(cache.get('120363000000123@g.us', 'B'))
    assert.ok(cache.get('120363000000123@g.us', 'C'))
})

test('extractRevokedMessageKey ignores non-revoke protocol messages', () => {
    const nonRevoke: WaProtocolMessageEventLike = {
        ...makeRevokeEvent('X1'),
        protocolMessage: {
            type: proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING
        }
    }
    assert.equal(extractRevokedMessageKey(nonRevoke), null)
})

test('anti-delete cache attach hooks client events and detaches cleanly', () => {
    const emitter = new EventEmitter()
    const cache = createAntiDeleteCache()
    const detected: string[] = []

    const detach = cache.attach(emitter, (ev) => {
        detected.push(`${ev.targetMessageId}:${ev.original?.parsed.text ?? 'missing'}`)
    })

    emitter.emit('message', makeIncomingMessage('DEL1', 'jangan dihapus'))
    emitter.emit('message_protocol', makeRevokeEvent('DEL1'))
    assert.deepEqual(detected, ['DEL1:jangan dihapus'])

    detach()
    emitter.emit('message', makeIncomingMessage('DEL2', 'setelah detach'))
    emitter.emit('message_protocol', makeRevokeEvent('DEL2'))
    assert.deepEqual(detected, ['DEL1:jangan dihapus'])
})
