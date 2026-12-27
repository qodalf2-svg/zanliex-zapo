import assert from 'node:assert/strict'
import test from 'node:test'

import { createInboundGuard } from '@client/messaging/inbound-guard'
import type { WaIncomingMessageEvent, WaIncomingMessageKey } from '@client/types'
import { WaClient } from '@client/WaClient'
import { createNoopLogger } from '@infra/log/types'
import { buildRecoveredIncomingEvent } from '@message/primitives/incoming'
import { proto } from '@proto'
import { createStore } from '@store/createStore'

const alice = '101@s.whatsapp.net'
const lid = '201@lid'
const bob = '102@s.whatsapp.net'
const chat = '301@g.us'

function incoming(
    id: string,
    overrides: Partial<WaIncomingMessageKey> = {}
): WaIncomingMessageEvent {
    return {
        key: {
            remoteJid: alice,
            id,
            fromMe: false,
            isGroup: false,
            isBroadcast: false,
            isNewsletter: false,
            senderDevice: 0,
            ...overrides
        },
        rawNode: { tag: 'message', attrs: {} },
        message: { conversation: '!ping' }
    }
}

function group(id: string, participant = alice, remoteJid = chat): WaIncomingMessageEvent {
    return incoming(id, { isGroup: true, remoteJid, participant })
}

test('dedup separates authors and chats, expires exactly on the boundary and ignores replays', () => {
    let time = 0
    const guard = createInboundGuard({ now: () => time, dedupTtlMs: 100 })
    assert.equal(guard.check(incoming('a')), 'allow')
    assert.equal(guard.check(incoming('a', { remoteJid: bob })), 'allow')
    assert.equal(guard.check(group('a')), 'allow')
    assert.equal(guard.check(group('a', bob)), 'allow')
    assert.equal(guard.check(group('a', alice, '302@g.us')), 'allow')
    time = 99
    assert.equal(guard.check({ ...incoming('a'), offline: true }), 'duplicate')
    assert.equal(guard.check(group('a')), 'duplicate')
    time = 100
    assert.equal(guard.check(incoming('a')), 'allow')
    assert.equal(guard.stats().duplicates, 2)
})

test('a recovered message matches either known sender address and ignores device suffixes', () => {
    const guard = createInboundGuard({ userCooldownMs: 1_000, now: () => 0 })
    assert.equal(guard.check(incoming('a', { remoteJidAlt: lid })), 'allow')
    const recovered = buildRecoveredIncomingEvent({
        key: { remoteJid: '201:3@lid', id: 'a' },
        message: { conversation: '!ping' }
    })
    assert.equal(guard.check(recovered), 'duplicate')
    assert.equal(guard.check(group('b', lid)), 'user_cooldown')
    guard.clear()
    const key = { ...group('a', lid).key, participantAlt: alice }
    assert.equal(guard.check(incoming('a', key)), 'allow')
    assert.equal(guard.check(group('a', '101:5@s.whatsapp.net')), 'duplicate')
    assert.equal(guard.stats().dedupEntries, 1)
})

test('rejected messages neither extend nor consume cooldowns, and their replays stay blocked', () => {
    let time = 0
    const guard = createInboundGuard({
        now: () => time,
        userCooldownMs: 100,
        groupCooldownMs: 200
    })
    assert.equal(guard.check(group('a')), 'allow')
    time = 50
    assert.equal(guard.check(group('b', alice, '302@g.us')), 'user_cooldown')
    assert.equal(guard.check(group('c', bob)), 'group_cooldown')
    assert.equal(guard.check(group('d', bob, '302@g.us')), 'allow')
    time = 100
    assert.equal(guard.check(incoming('e')), 'allow')
    time = 200
    assert.equal(guard.check(group('c', bob)), 'duplicate')
    assert.equal(guard.check(group('f')), 'allow')
    assert.deepEqual(guard.stats(), {
        duplicates: 1,
        userLimited: 1,
        groupLimited: 1,
        dedupEntries: 6,
        userEntries: 4,
        groupEntries: 3
    })
})

test('each cooldown can operate alone and missing IDs never share a dedup slot', () => {
    const guard = createInboundGuard({ dedupTtlMs: 0, groupCooldownMs: 500, now: () => 10 })
    assert.equal(guard.check(incoming('a')), 'allow')
    assert.equal(guard.check(incoming('a')), 'allow')
    assert.equal(guard.check(group('a')), 'allow')
    assert.equal(guard.check(group('a', bob)), 'group_cooldown')
    assert.equal(guard.stats().dedupEntries, 0)
    assert.equal(guard.stats().userEntries, 0)
    const dedup = createInboundGuard()
    assert.equal(dedup.check(incoming('')), 'allow')
    assert.equal(dedup.check(incoming('')), 'allow')
    assert.equal(dedup.stats().dedupEntries, 0)
})

test('ring wrap evicts oldest aliases without erasing a newer slot for an expired key', () => {
    let time = 0
    const guard = createInboundGuard({ now: () => time, maxDedupEntries: 2, dedupTtlMs: 10 })
    const first = incoming('a', { remoteJidAlt: lid })
    assert.equal(guard.check(first), 'allow')
    time = 10
    assert.equal(guard.check(first), 'allow')
    assert.equal(guard.check(incoming('b')), 'allow')
    assert.equal(guard.check(incoming('a', { remoteJid: lid })), 'duplicate')
    assert.equal(guard.check(incoming('c')), 'allow')
    assert.equal(guard.check(incoming('a', { remoteJid: lid })), 'allow')
    assert.equal(guard.stats().dedupEntries, 2)
})

test('high cardinality traffic stays bounded and clear releases all slots and counters', () => {
    const guard = createInboundGuard({
        now: () => 0,
        maxDedupEntries: 7,
        maxCooldownEntries: 3,
        userCooldownMs: 500,
        groupCooldownMs: 500
    })
    for (let i = 0; i < 10_000; i++) {
        assert.equal(guard.check(group(String(i), `${i}@lid`, `${i}@g.us`)), 'allow')
    }
    assert.equal(guard.check(group('9999', '9999@lid', '9999@g.us')), 'duplicate')
    assert.equal(guard.check(group('0', '0@lid', '0@g.us')), 'allow')
    assert.equal(guard.stats().dedupEntries, 7)
    assert.equal(guard.stats().userEntries, 3)
    assert.equal(guard.stats().groupEntries, 3)
    guard.clear()
    assert.deepEqual(guard.stats(), createInboundGuard().stats())
})

test('non-chat events do not poison dedup or consume cooldowns', () => {
    const guard = createInboundGuard({ userCooldownMs: 5_000 })
    const event = incoming('a')
    for (const input of [
        incoming('a', { fromMe: true }),
        incoming('a', { isBroadcast: true }),
        incoming('a', { isNewsletter: true }),
        incoming('a', { remoteJid: '' }),
        incoming('a', { isGroup: true, remoteJid: chat }),
        { ...event, rawNode: { tag: 'message', attrs: { category: 'peer' } } },
        { ...event, message: undefined },
        { ...event, message: { protocolMessage: {} } }
    ]) {
        assert.equal(guard.check(input), 'allow')
    }
    assert.equal(guard.stats().dedupEntries, 0)
    assert.equal(guard.check(event), 'allow')
})

test('invalid TTLs, cooldowns and ring capacities fail at construction', () => {
    assert.throws(() => createInboundGuard({ dedupTtlMs: -1 }), /dedupTtlMs/)
    assert.throws(() => createInboundGuard({ userCooldownMs: NaN }), /userCooldownMs/)
    assert.throws(() => createInboundGuard({ groupCooldownMs: Infinity }), /groupCooldownMs/)
    assert.throws(() => createInboundGuard({ maxDedupEntries: 0 }), /maxDedupEntries/)
    assert.throws(() => createInboundGuard({ maxCooldownEntries: 1.5 }), /maxCooldownEntries/)
})

interface ClientInternals {
    handleIncomingMessageEvent(event: WaIncomingMessageEvent): Promise<void>
    clearStoredState(): Promise<void>
    deps: { connectionManager: { connect(): Promise<void> } }
}

test('WaClient leaves message delivery unchanged unless explicitly enabled', async (t) => {
    const store = createStore()
    t.after(() => store.destroy())
    const client = new WaClient({ store, sessionId: 'default' }, createNoopLogger())
    const runtime = client as unknown as ClientInternals
    const ids: string[] = []
    client.on('message', (event) => ids.push(event.key.id))
    await runtime.handleIncomingMessageEvent(incoming('a'))
    await runtime.handleIncomingMessageEvent(incoming('a'))
    await client.disconnect()
    assert.deepEqual(ids, ['a', 'a'])
    assert.equal(client.inboundGuard, undefined)
})

test('WaClient filters before listeners, keeps persistence and protocol events, survives reconnect and resets on logout', async (t) => {
    const store = createStore({
        backends: {},
        providers: {
            auth: 'memory',
            signal: 'memory',
            preKey: 'memory',
            session: 'memory',
            identity: 'memory',
            senderKey: 'memory',
            appState: 'memory',
            messages: 'memory',
            threads: 'none',
            contacts: 'none',
            privacyToken: 'memory'
        }
    })
    t.after(() => store.destroy())
    const client = new WaClient(
        { store, sessionId: 'bot', inboundGuard: { userCooldownMs: 100, now: () => 0 } },
        createNoopLogger()
    )
    const runtime = client as unknown as ClientInternals
    t.mock.method(runtime.deps.connectionManager, 'connect', async () => {})
    const ids: string[] = []
    const protocols: string[] = []
    client.on('message', (event) => ids.push(event.key.id))
    client.on('message_protocol', (event) => protocols.push(event.key.id))
    await Promise.all([
        runtime.handleIncomingMessageEvent(incoming('a')),
        runtime.handleIncomingMessageEvent(incoming('a'))
    ])
    await runtime.handleIncomingMessageEvent(incoming('b'))
    await runtime.handleIncomingMessageEvent({
        ...incoming('p'),
        message: { protocolMessage: { type: proto.Message.ProtocolMessage.Type.REVOKE } }
    })
    await client.disconnect()
    assert.ok(await store.session('bot').messages.getById('b'))
    await client.connect()
    await runtime.handleIncomingMessageEvent({ ...incoming('a'), offline: true })
    assert.deepEqual(ids, ['a', 'p'])
    assert.deepEqual(protocols, ['p'])
    assert.equal(client.inboundGuard?.stats().duplicates, 2)
    assert.equal(client.inboundGuard?.stats().userLimited, 1)
    await runtime.clearStoredState()
    assert.deepEqual(client.inboundGuard?.stats(), createInboundGuard().stats())
    await client.disconnect()
})
