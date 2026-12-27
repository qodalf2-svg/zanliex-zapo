import assert from 'node:assert/strict'
import test from 'node:test'

import type { WaAuthCredentials } from '@auth/types'
import {
    createGroupCoordinator,
    type WaGroupMetadata
} from '@client/coordinators/WaGroupCoordinator'
import { createLidPnResolver } from '@client/messaging/lid-pn'
import type { WaIncomingMessageEvent } from '@client/types'
import { WaContactMemoryStore } from '@store/memory/contact.store'
import type { BinaryNode } from '@transport/types'

function createGroupMetadataResponse(participants: readonly BinaryNode[]): BinaryNode {
    return {
        tag: 'iq',
        attrs: { type: 'result', id: '1' },
        content: [
            {
                tag: 'group',
                attrs: {
                    id: '120363000000123@g.us',
                    subject: 'Admin Helper Group',
                    addressing_mode: 'lid'
                },
                content: [...participants]
            }
        ]
    }
}

test('group coordinator admin helpers resolve LID/PN participants and bot admin status', async () => {
    const contactStore = new WaContactMemoryStore()
    await contactStore.upsert({
        jid: '300000000000005@lid',
        phoneNumber: '6285555555555@s.whatsapp.net',
        lastUpdatedMs: Date.now()
    })

    const credentials = {
        meJid: '6289999999999:2@s.whatsapp.net',
        meLid: '300000000000009:2@lid'
    } as WaAuthCredentials

    let queryCount = 0
    const queryWithContext: Parameters<
        typeof createGroupCoordinator
    >[0]['queryWithContext'] = async () => {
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
                    jid: '300000000000005@lid',
                    type: 'admin'
                }
            },
            {
                tag: 'participant',
                attrs: {
                    jid: '300000000000009@lid',
                    type: 'admin'
                }
            },
            {
                tag: 'participant',
                attrs: {
                    jid: '300000000000002@lid',
                    phone_number: '6282222222222@s.whatsapp.net'
                }
            }
        ])
    }

    const lidPnResolver = createLidPnResolver({
        contactStore,
        getCurrentCredentials: () => credentials
    })

    const group = createGroupCoordinator({
        queryWithContext,
        getCurrentCredentials: () => credentials,
        lidPnResolver,
        onGroupMetadata: (metadata) => lidPnResolver.observeGroupMetadata(metadata)
    })

    // Single metadata fetch for getAdminStatus
    const event: WaIncomingMessageEvent = {
        key: {
            remoteJid: '120363000000123@g.us',
            id: 'MSG_ADMIN',
            fromMe: false,
            isGroup: true,
            isBroadcast: false,
            isNewsletter: false,
            senderDevice: 0,
            participant: '300000000000001@lid'
        },
        rawNode: { tag: 'message', attrs: {} }
    }

    const status = await group.getAdminStatus('120363000000123@g.us', event)
    assert.equal(queryCount, 1)
    assert.equal(status.isAdmin, true)
    assert.equal(status.isSuperAdmin, true)
    assert.equal(status.isBotAdmin, true)
    assert.equal(status.isBotSuperAdmin, false)
    assert.equal(status.admins.length, 3)

    // Observed participants from queryGroupMetadata are now immediately resolvable
    assert.equal(await lidPnResolver.resolvePhoneNumber('300000000000002@lid'), '6282222222222')

    // Passing pre-fetched WaGroupMetadata triggers zero additional network queries
    const cachedMeta: WaGroupMetadata = status.metadata
    assert.equal(await group.isAdmin(cachedMeta, '6285555555555'), true)
    assert.equal(await group.isSuperAdmin(cachedMeta, '6285555555555'), false)
    assert.equal(await group.isAdmin(cachedMeta, '6282222222222'), false)
    assert.equal(await group.isBotAdmin(cachedMeta), true)
    assert.equal((await group.getAdmins(cachedMeta)).length, 3)
    assert.equal(
        (await group.findParticipant(cachedMeta, '6285555555555@s.whatsapp.net'))?.jid,
        '300000000000005@lid'
    )
    assert.equal(queryCount, 1)
})

test('isBotAdmin resolves bot LID via lidPnResolver when credentials only have meJid', async () => {
    const credentials = {
        meJid: '6287777777777:1@s.whatsapp.net'
    } as WaAuthCredentials

    const lidPnResolver = createLidPnResolver({
        getCurrentCredentials: () => credentials,
        resolveUserJidPair: async () => ({
            lidJid: '300000000000077@lid',
            pnJid: '6287777777777@s.whatsapp.net'
        })
    })

    const group = createGroupCoordinator({
        queryWithContext: async () =>
            createGroupMetadataResponse([
                {
                    tag: 'participant',
                    attrs: {
                        jid: '300000000000077@lid',
                        type: 'admin'
                    }
                }
            ]),
        getCurrentCredentials: () => credentials,
        lidPnResolver
    })

    assert.equal(await group.isBotAdmin('120363000000123@g.us'), true)
})
