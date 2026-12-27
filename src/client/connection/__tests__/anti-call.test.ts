import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import { attachAntiCall, buildCallRejectNode } from '@client/connection/anti-call'
import type { WaIncomingCallEvent } from '@client/types'
import type { BinaryNode } from '@transport/types'

function makeOffer(overrides: Partial<WaIncomingCallEvent> = {}): WaIncomingCallEvent {
    return {
        rawNode: { tag: 'call', attrs: {} },
        type: 'offer',
        callId: 'CALL1',
        callCreatorJid: '628123@s.whatsapp.net',
        callerPnJid: '628123@s.whatsapp.net',
        chatJid: '628123@s.whatsapp.net',
        isVideo: false,
        ...overrides
    }
}

class FakeCallClient extends EventEmitter {
    public readonly sentNodes: BinaryNode[] = []
    public readonly sentMessages: { to: string; content: string }[] = []
    public readonly blocked: string[] = []
    public readonly lowlevel = {
        sendNode: async (node: BinaryNode): Promise<void> => {
            this.sentNodes.push(node)
        }
    }
    public readonly message = {
        send: async (to: string, content: string): Promise<void> => {
            this.sentMessages.push({ to, content })
        }
    }
    public readonly privacy = {
        blockUser: async (jid: string): Promise<void> => {
            this.blocked.push(jid)
        }
    }
}

const tick = async (): Promise<void> => {
    await new Promise((resolve) => setImmediate(resolve))
}

test('buildCallRejectNode builds a call reject stanza', () => {
    const node = buildCallRejectNode(makeOffer())
    assert.deepEqual(node, {
        tag: 'call',
        attrs: { to: '628123@s.whatsapp.net' },
        content: [
            {
                tag: 'reject',
                attrs: { 'call-id': 'CALL1', 'call-creator': '628123@s.whatsapp.net' }
            }
        ]
    })
    assert.equal(buildCallRejectNode(makeOffer({ callId: undefined })), null)
})

test('attachAntiCall rejects offers once and ignores other call types', async () => {
    const client = new FakeCallClient()
    const controller = attachAntiCall(client)
    client.emit('call', makeOffer({ type: 'terminate' }))
    client.emit('call', makeOffer())
    client.emit('call', makeOffer())
    await tick()
    assert.equal(client.sentNodes.length, 1)
    assert.equal(controller.rejectedCount, 1)
    assert.equal(client.sentMessages.length, 0)
    assert.equal(client.blocked.length, 0)
    controller.detach()
    assert.equal(controller.isActive, false)
    client.emit('call', makeOffer({ callId: 'CALL2' }))
    await tick()
    assert.equal(client.sentNodes.length, 1)
})

test('attachAntiCall sends warning and blocks only when opted in', async () => {
    const client = new FakeCallClient()
    const rejected: string[] = []
    attachAntiCall(client, {
        warningMessage: 'Calls are not accepted.',
        block: true,
        onRejected: (info) => rejected.push(`${info.callerJid}:${info.warned}:${info.blocked}`)
    })
    client.emit('call', makeOffer())
    await tick()
    assert.deepEqual(client.sentMessages, [
        { to: '628123@s.whatsapp.net', content: 'Calls are not accepted.' }
    ])
    assert.deepEqual(client.blocked, ['628123@s.whatsapp.net'])
    assert.deepEqual(rejected, ['628123@s.whatsapp.net:true:true'])
})

test('attachAntiCall honours shouldReject', async () => {
    const client = new FakeCallClient()
    attachAntiCall(client, { shouldReject: () => false })
    client.emit('call', makeOffer())
    await tick()
    assert.equal(client.sentNodes.length, 0)
})
