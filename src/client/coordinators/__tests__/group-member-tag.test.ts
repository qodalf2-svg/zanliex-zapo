import assert from 'node:assert/strict'
import test from 'node:test'

import { createGroupCoordinator } from '@client/coordinators/WaGroupCoordinator'
import { proto } from '@proto'

test('setOwnMemberTag sends normalized label with member_tag meta', async () => {
    const calls: unknown[] = []
    const group = createGroupCoordinator({
        queryWithContext: async () => {
            throw new Error('unexpected query')
        },
        sendMessage: async (to, content, options) => {
            calls.push({ to, content, options })
            return { id: 'msg-1' } as never
        }
    })

    const result = await group.setOwnMemberTag('120363000000000000@g.us', '  Mau   Stickman  ', {
        customNodes: [{ tag: 'meta', attrs: { custom: '1' } }]
    })

    assert.equal((result as { id: string }).id, 'msg-1')
    assert.equal(calls.length, 1)
    const call = calls[0] as {
        to: string
        content: {
            protocolMessage: {
                type: number
                memberLabel: { label: string; labelTimestamp: number }
            }
        }
        options: { customNodes: { tag: string; attrs: Record<string, string> }[] }
    }
    assert.equal(call.to, '120363000000000000@g.us')
    assert.equal(
        call.content.protocolMessage.type,
        proto.Message.ProtocolMessage.Type.GROUP_MEMBER_LABEL_CHANGE
    )
    assert.equal(call.content.protocolMessage.memberLabel.label, 'Mau Stickman')
    assert.ok(call.content.protocolMessage.memberLabel.labelTimestamp > 0)
    assert.deepEqual(call.options.customNodes, [
        {
            tag: 'meta',
            attrs: { custom: '1', tag_reason: 'user_update', appdata: 'member_tag' },
            content: undefined
        }
    ])
})

test('setOwnMemberTag rejects non-group jid and empty tag before sending', async () => {
    let sends = 0
    const group = createGroupCoordinator({
        queryWithContext: async () => {
            throw new Error('unexpected query')
        },
        sendMessage: async () => {
            sends += 1
            return { id: 'msg-1' } as never
        }
    })

    await assert.rejects(() => group.setOwnMemberTag('628123456789@s.whatsapp.net', 'Tag'))
    await assert.rejects(() => group.setOwnMemberTag('120363000000000000@g.us', '   '))
    assert.equal(sends, 0)
})
