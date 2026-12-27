import assert from 'node:assert/strict'
import test from 'node:test'

import { type BinaryNode, findNodeChild, getNodeChildrenByTag } from 'zapo-js/transport'

import { FakeWaServer } from '../api/FakeWaServer'
import { type ParsedPairingQr, parsePairingQrString } from '../protocol/auth/pair-device'

import { createZapoClient } from './helpers/zapo-client'

function checkNativeFlow(stanza: BinaryNode): BinaryNode {
    assert.equal(stanza.attrs.type, 'text')
    const biz = getNodeChildrenByTag(stanza, 'biz')
    assert.equal(biz.length, 1)
    const interactive = getNodeChildrenByTag(biz[0], 'interactive')
    assert.equal(interactive.length, 1)
    assert.equal(interactive[0].attrs.type, 'native_flow')
    const flow = findNodeChild(interactive[0], 'native_flow')
    assert.equal(flow?.attrs.name, 'mixed')
    assert.equal(flow?.attrs.v, '9')
    return biz[0]
}

test('sendInteractive delivers actions and select rows to a paired peer and a group', async () => {
    const server = await FakeWaServer.start()
    const { client } = createZapoClient(server, { sessionId: 'interactive' })
    const material = new Promise<ParsedPairingQr>((resolve) => {
        client.once('auth_qr', ({ qr }) => resolve(parsePairingQrString(qr)))
    })
    const peerJid = '5511777777777@s.whatsapp.net'
    const groupJid = '120363000000000001@g.us'
    try {
        await client.connect()
        const pipeline = await server.waitForAuthenticatedPipeline()
        const nextPipeline = server.waitForNextAuthenticatedPipeline()
        await server.runPairing(
            pipeline,
            { deviceJid: '5511999999999:1@s.whatsapp.net' },
            () => material
        )
        const paired = await nextPipeline
        const peer = await server.createFakePeer({ jid: peerJid }, paired)
        server.createFakeGroup({ groupJid, subject: 'Support', participants: [peer] })
        await server.triggerPreKeyUpload(paired)

        const prompt = { body: 'Confirm', buttons: [{ type: 'quick-reply', text: 'OK' }] } as const
        await assert.rejects(
            client.message.sendInteractive('120363000000000001@newsletter', prompt),
            /newsletter/
        )
        await assert.rejects(
            client.message.sendInteractive(peerJid, prompt, {
                customNodes: [
                    {
                        tag: 'biz',
                        attrs: {},
                        content: [{ tag: 'interactive', attrs: { type: 'other' } }]
                    }
                ]
            }),
            /cannot override/
        )
        assert.equal(
            server.capturedStanzaSnapshot().some((node) => node.tag === 'message'),
            false
        )

        const [direct, sent] = await Promise.all([
            peer.expectMessage({ timeoutMs: 8_000 }),
            client.message.sendInteractive(
                '5511777777777',
                {
                    body: 'Need help?',
                    buttons: [
                        { type: 'quick-reply', text: 'Yes' },
                        { type: 'url', text: 'Guide', url: 'https://example.com' },
                        { type: 'copy', text: 'Copy number', copyCode: 'T-42' }
                    ]
                },
                { id: 'INTERACTIVE-1', expirationSeconds: 60 }
            )
        ])
        const directBiz = checkNativeFlow(direct.stanza)
        assert.equal(sent.id, 'INTERACTIVE-1')
        assert.equal(direct.stanza.attrs.id, sent.id)
        assert.equal(direct.message.interactiveMessage?.contextInfo?.expiration, 60)
        const buttons = direct.message.interactiveMessage?.nativeFlowMessage?.buttons
        assert.ok(buttons)
        assert.deepEqual(
            buttons.map((button) => button.name),
            ['quick_reply', 'cta_url', 'cta_copy']
        )
        assert.equal(JSON.parse(buttons[0].buttonParamsJson!).id, sent.quickReplyIds[0])

        const [group, menu] = await Promise.all([
            peer.expectGroupMessage(groupJid, {
                timeoutMs: 8_000,
                senderJid: '5511999999999@s.whatsapp.net'
            }),
            client.message.sendInteractive(
                groupJid,
                {
                    body: 'Choose a topic',
                    buttons: [
                        {
                            type: 'single-select',
                            text: 'Topics',
                            sections: [
                                {
                                    rows: [
                                        { title: 'Shipping' },
                                        { title: 'Returns', id: 'returns' }
                                    ]
                                }
                            ]
                        }
                    ]
                },
                {
                    mentions: [peerJid],
                    customNodes: [
                        directBiz,
                        {
                            tag: 'biz',
                            attrs: { source: 'test' },
                            content: [{ tag: 'extra', attrs: {} }]
                        },
                        { tag: 'meta', attrs: { custom_tag: 'keep' } }
                    ]
                }
            )
        ])
        const biz = checkNativeFlow(group.stanza)
        assert.equal(biz.attrs.source, 'test')
        assert.ok(findNodeChild(biz, 'extra'))
        assert.equal(findNodeChild(group.stanza, 'meta')?.attrs.custom_tag, 'keep')
        assert.deepEqual(group.message.interactiveMessage?.contextInfo?.mentionedJid, [peerJid])
        const select = group.message.interactiveMessage?.nativeFlowMessage?.buttons?.[0]
        assert.equal(select?.name, 'single_select')
        const rows = JSON.parse(select.buttonParamsJson!).sections[0].rows
        assert.deepEqual(menu.singleSelectRowIds, [rows[0].id, 'returns'])
    } finally {
        await client.disconnect()
        await server.stop()
    }
})
