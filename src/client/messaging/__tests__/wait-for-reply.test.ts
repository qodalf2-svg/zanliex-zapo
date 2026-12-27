import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test, { type TestContext } from 'node:test'

import { createCommandRouter } from '@client/messaging/command-router'
import { WaWaitForReplyError } from '@client/messaging/wait-for-reply'
import type { WaIncomingMessageEvent, WaIncomingMessageKey } from '@client/types'
import { WaClient } from '@client/WaClient'
import { createNoopLogger } from '@infra/log/types'
import { createStore } from '@store/createStore'

const alice = '101@s.whatsapp.net'
const bob = '102@s.whatsapp.net'
const lid = '201@lid'
const group = '301@g.us'

function incoming(id: string, key: Partial<WaIncomingMessageKey> = {}): WaIncomingMessageEvent {
    return {
        key: {
            id,
            remoteJid: alice,
            senderDevice: 0,
            fromMe: false,
            isGroup: false,
            isNewsletter: false,
            isBroadcast: false,
            ...key
        },
        rawNode: { tag: 'message', attrs: {} },
        message: { conversation: id }
    }
}

function setup(t: TestContext) {
    const store = createStore()
    const client = new WaClient({ store, sessionId: 'bot', inboundGuard: true }, createNoopLogger())
    t.after(async () => {
        await client.disconnect()
        await store.destroy()
    })
    return client
}

test('a serialized reply can start the next step and keeps the command parser settings', async (t) => {
    const client = setup(t)
    const seen: string[] = []
    client.on('message', ({ key }) => seen.push(key.id))
    const start = client.message.serialize(incoming('start', { remoteJidAlt: lid }), {
        prefixes: ['~']
    })
    const first = start.waitForReply({ filter: (m) => m.text.startsWith('~') })
    client.emit('message', incoming('skip'))
    client.emit('message', incoming('~wrong', { remoteJid: bob }))
    client.emit('message', incoming('~first', { remoteJid: '201:4@lid' }))
    const answer = await first
    assert.equal(answer.command, 'first')
    assert.equal(typeof answer.reply, 'function')
    const second = answer.waitForReply()
    client.emit('message', answer.event)
    client.emit('message', incoming('~second', { remoteJidAlt: lid }))
    assert.equal((await second).command, 'second')
    assert.deepEqual(seen, ['skip', '~wrong', '~first', '~first', '~second'])
    assert.equal(client.listenerCount('message'), 1)
})

test('group waits isolate chats and authors and can require a quoted prompt ID', async (t) => {
    const client = setup(t)
    const key = { remoteJid: group, isGroup: true, participant: alice, participantAlt: lid }
    const one = client.waitForReply(incoming('start', key), { quotedMessageId: 'prompt' })
    const two = client.message.waitForReply(group, { senderJid: bob })
    const direct = client.waitForReply(alice)
    assert.equal(client.listenerCount('message'), 1)
    client.emit('message', incoming('elsewhere', { ...key, remoteJid: '302@g.us' }))
    client.emit('message', incoming('unquoted', key))
    client.emit(
        'message',
        incoming('other', { ...key, participant: bob, participantAlt: undefined })
    )
    client.emit('message', incoming('private'))
    for (const stanzaId of ['wrong', 'prompt']) {
        client.emit('message', {
            ...incoming(stanzaId, { remoteJid: group, isGroup: true, participant: lid }),
            message: { extendedTextMessage: { text: 'yes', contextInfo: { stanzaId } } }
        })
    }
    assert.deepEqual(
        (await Promise.all([one, two, direct])).map((m) => m.id),
        ['prompt', 'other', 'private']
    )
    assert.equal(client.listenerCount('message'), 0)
})

test('ignores self, catch-up, peer, broadcast, newsletter and non-content events', async (t) => {
    const client = setup(t)
    const wait = client.waitForReply(alice)
    const event = incoming('ignore')
    for (const ignored of [
        incoming('me', { fromMe: true }),
        incoming('status', { isBroadcast: true }),
        incoming('channel', { isNewsletter: true }),
        { ...event, offline: true },
        { ...event, rawNode: { tag: 'message', attrs: { category: 'peer' } } },
        { ...event, message: undefined },
        { ...event, message: {} },
        { ...event, message: { protocolMessage: {} } }
    ]) {
        client.emit('message', ignored)
    }
    client.emit('message', incoming('ok'))
    assert.equal((await wait).text, 'ok')
})

test('overlapping aliases cannot replace an existing wait or share an answer', async (t) => {
    const client = setup(t)
    const first = client.waitForReply(incoming('start', { remoteJidAlt: lid }))
    await assert.rejects(client.waitForReply(lid), { code: 'REPLY_PENDING' })
    client.emit('message', incoming('first'))
    assert.equal((await first).id, 'first')
    const next = client.waitForReply(lid)
    client.emit('message', incoming('next', { remoteJidAlt: lid }))
    assert.equal((await next).id, 'next')
})

test('timeout and abort remove all subscriptions and permit retry', async (t) => {
    const client = setup(t)
    const controller = new AbortController()
    const { signal } = controller
    await assert.rejects(client.waitForReply(alice, { signal, timeoutMs: 5 }), (error) => {
        assert.ok(error instanceof WaWaitForReplyError)
        assert.equal(error.code, 'REPLY_TIMEOUT')
        return true
    })
    assert.equal(getEventListeners(signal, 'abort').length, 0)
    const wait = client.waitForReply(alice, { signal })
    controller.abort()
    await assert.rejects(wait, { code: 'REPLY_ABORTED' })
    await assert.rejects(client.waitForReply(alice, { signal }), { code: 'REPLY_ABORTED' })
    assert.equal(getEventListeners(signal, 'abort').length, 0)
    assert.equal(client.listenerCount('message'), 0)
})

test('a filter error rejects only that wait and a close cancels all remaining waits', async (t) => {
    const client = setup(t)
    const failed = client.waitForReply(alice, {
        filter() {
            throw new Error('invalid input')
        }
    })
    const other = client.waitForReply(bob)
    client.emit('message', incoming('first'))
    await assert.rejects(failed, /invalid input/)
    const retry = client.waitForReply(alice)
    const closed = Promise.all(
        [retry, other].map((wait) => assert.rejects(wait, { code: 'REPLY_DISCONNECTED' }))
    )
    client.emit('connection', {
        status: 'close',
        reason: 'client_disconnected',
        code: null,
        isLogout: false,
        isNewLogin: false
    })
    await closed
    assert.equal(client.listenerCount('message'), 0)
})

test('an async filter that finishes after an abort cannot remove the next wait', async (t) => {
    const client = setup(t)
    const controller = new AbortController()
    const first = client.waitForReply(alice, {
        signal: controller.signal,
        filter: () => Promise.resolve(true)
    })
    client.emit('message', incoming('old'))
    controller.abort()
    const next = client.waitForReply(alice, { filter: async (m) => m.text === 'yes' })
    await assert.rejects(first, { code: 'REPLY_ABORTED' })
    assert.equal(client.listenerCount('message'), 1)
    client.emit('message', incoming('no'))
    client.emit('message', incoming('yes'))
    assert.equal((await next).text, 'yes')
    assert.equal(client.listenerCount('message'), 0)
})

test('invalid targets, quote IDs and timeouts do not register listeners', async (t) => {
    const client = setup(t)
    await assert.rejects(client.waitForReply(group), /senderJid/)
    await assert.rejects(client.waitForReply('status@broadcast'), TypeError)
    await assert.rejects(client.waitForReply(incoming('mine', { fromMe: true })), TypeError)
    await assert.rejects(client.waitForReply(alice, { quotedMessageId: ' ' }), TypeError)
    for (const timeoutMs of [0, -1, 0.5, NaN, Infinity, 2 ** 31]) {
        await assert.rejects(client.waitForReply(alice, { timeoutMs }), RangeError)
    }
    assert.equal(client.listenerCount('message'), 0)
})

test('the inbound guard runs before waitForReply, including when started in a message handler', async (t) => {
    const client = setup(t)
    const runtime = client as unknown as {
        handleIncomingMessageEvent(event: WaIncomingMessageEvent): Promise<void>
    }
    await runtime.handleIncomingMessageEvent(incoming('old'))
    const pending = client.waitForReply(bob)
    let reply: ReturnType<typeof client.waitForReply> | undefined
    client.once('message', () => {
        reply = client.waitForReply(alice)
    })
    await runtime.handleIncomingMessageEvent(incoming('start'))
    await runtime.handleIncomingMessageEvent(incoming('old'))
    await runtime.handleIncomingMessageEvent(incoming('fresh'))
    assert.equal((await reply)?.id, 'fresh')
    const cancelled = assert.rejects(pending, { code: 'REPLY_DISCONNECTED' })
    await client.disconnect()
    await cancelled
    assert.equal(client.listenerCount('message'), 0)
})

test('a command handler can await replies with the router prefix settings', async (t) => {
    const client = setup(t)
    const answers: string[] = []
    const router = createCommandRouter({ prefixes: ['~'] }).command(
        'form',
        async ({ waitForReply }) => {
            const answer = await waitForReply({ filter: (m) => !m.command })
            answers.push(answer.text)
        }
    )
    const handled = router.handle(client, incoming('~form'))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(client.listenerCount('message'), 1)
    client.emit('message', incoming('~about'))
    client.emit('message', incoming('Alice'))
    assert.equal((await handled).status, 'handled')
    assert.deepEqual(answers, ['Alice'])
})
