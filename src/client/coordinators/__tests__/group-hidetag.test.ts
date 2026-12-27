import assert from 'node:assert/strict'
import test from 'node:test'

import type { WaAuthCredentials } from '@auth/types'
import {
    collectGroupMentionJids,
    createGroupCoordinator,
    type WaGroupMetadata
} from '@client/coordinators/WaGroupCoordinator'
import type { WaSendMessageOptions } from '@client/types'
import type { WaMessagePublishResult, WaSendMessageContent } from '@message/types'
import type { BinaryNode } from '@transport/types'

function createGroupMetadataResponse(participants: readonly BinaryNode[]): BinaryNode {
    return {
        tag: 'iq',
        attrs: { type: 'result', id: '1' },
        content: [
            {
                tag: 'group',
                attrs: {
                    id: '120363000000999@g.us',
                    subject: 'Hidetag Test Group',
                    addressing_mode: 'lid'
                },
                content: [...participants]
            }
        ]
    }
}

const SAMPLE_METADATA = {
    jid: '120363000000999@g.us',
    subject: 'Hidetag Test Group',
    participants: [
        {
            jid: '300000000000001@lid',
            type: 'superadmin',
            isAdmin: true,
            isSuperAdmin: true,
            phoneNumber: '6281111111111@s.whatsapp.net'
        },
        {
            jid: '300000000000002@lid',
            type: 'admin',
            isAdmin: true,
            isSuperAdmin: false,
            phoneNumber: '6282222222222@s.whatsapp.net'
        },
        {
            jid: '300000000000003@lid',
            type: 'regular',
            isAdmin: false,
            isSuperAdmin: false,
            phoneNumber: '6283333333333@s.whatsapp.net'
        }
    ]
} as unknown as WaGroupMetadata

test('collectGroupMentionJids handles adminsOnly, exclude, excludeSelf, preferPn, dedup', () => {
    assert.deepEqual(collectGroupMentionJids(SAMPLE_METADATA), [
        '300000000000001@lid',
        '300000000000002@lid',
        '300000000000003@lid'
    ])

    assert.deepEqual(collectGroupMentionJids(SAMPLE_METADATA, { adminsOnly: true }), [
        '300000000000001@lid',
        '300000000000002@lid'
    ])

    assert.deepEqual(
        collectGroupMentionJids(SAMPLE_METADATA, {
            exclude: ['6282222222222'],
            excludeSelf: true,
            selfIdentity: { meLid: '300000000000001:4@lid' },
            preferPn: true,
            extraMentions: ['6283333333333@s.whatsapp.net', '6284444444444@s.whatsapp.net']
        }),
        ['6283333333333@s.whatsapp.net', '6284444444444@s.whatsapp.net']
    )
})

test('group.sendHidetag sends text/media hidetags and reuses cached metadata', async () => {
    const sent: {
        readonly to: string
        readonly content: WaSendMessageContent
        readonly options: WaSendMessageOptions
    }[] = []
    let queryCount = 0

    const credentials = {
        meJid: '6281111111111:1@s.whatsapp.net',
        meLid: '300000000000001:1@lid'
    } as WaAuthCredentials

    const group = createGroupCoordinator({
        queryWithContext: async () => {
            queryCount += 1
            return createGroupMetadataResponse([
                {
                    tag: 'participant',
                    attrs: {
                        jid: '300000000000001@lid',
                        phone_number: '6281111111111@s.whatsapp.net',
                        type: 'superadmin'
                    }
                },
                {
                    tag: 'participant',
                    attrs: {
                        jid: '300000000000002@lid',
                        phone_number: '6282222222222@s.whatsapp.net',
                        type: 'admin'
                    }
                },
                {
                    tag: 'participant',
                    attrs: {
                        jid: '300000000000003@lid',
                        phone_number: '6283333333333@s.whatsapp.net'
                    }
                }
            ])
        },
        getCurrentCredentials: () => credentials,
        sendMessage: async (
            to: string,
            content: WaSendMessageContent,
            sendOptions: WaSendMessageOptions = {}
        ): Promise<WaMessagePublishResult> => {
            sent.push({ to, content, options: sendOptions })
            return {
                id: `HT_${sent.length}`,
                attempts: 1,
                ackNode: { tag: 'ack', attrs: { id: `HT_${sent.length}` } },
                ack: { refreshLid: false }
            }
        }
    })

    await group.sendHidetag('120363000000999@g.us', 'Pengumuman rapat!')
    assert.equal(queryCount, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, '120363000000999@g.us')
    assert.deepEqual(sent[0].content, { type: 'text', text: 'Pengumuman rapat!' })
    assert.deepEqual(sent[0].options.mentions, [
        '300000000000001@lid',
        '300000000000002@lid',
        '300000000000003@lid'
    ])

    // Passing cached WaGroupMetadata triggers zero additional network queries
    await group.sendHidetag(
        SAMPLE_METADATA,
        { type: 'image', media: new Uint8Array([1, 2, 3]), caption: 'Foto rapat' },
        { adminsOnly: true, excludeSelf: true, expirationSeconds: 86_400 }
    )
    assert.equal(queryCount, 1)
    assert.equal(sent.length, 2)
    const mediaContent = sent[1].content
    assert.equal(
        typeof mediaContent === 'object' && 'type' in mediaContent ? mediaContent.type : null,
        'image'
    )
    assert.deepEqual(sent[1].options.mentions, ['300000000000002@lid'])
    assert.equal(sent[1].options.expirationSeconds, 86_400)

    await assert.rejects(
        () => group.sendHidetag('6281111111111@s.whatsapp.net', 'not a group'),
        /sendHidetag requires a group jid/
    )
})
