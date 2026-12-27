import assert from 'node:assert/strict'
import test from 'node:test'

import type { WaAuthCredentials } from '@auth/types'
import type { WaGroupMetadata } from '@client/coordinators/WaGroupCoordinator'
import {
    areSameUserJids,
    createLidPnResolver,
    extractPhoneNumber,
    findGroupParticipant,
    getGroupAdmins,
    getGroupAdminStatus,
    isGroupAdmin,
    isGroupBotAdmin,
    isGroupSuperAdmin,
    normalizeUserJidInput,
    resolveLidPnFromGroupMetadata,
    resolveLidPnFromMessageKey
} from '@client/messaging/lid-pn'
import type { WaIncomingMessageEvent, WaIncomingMessageKey } from '@client/types'
import { WaContactMemoryStore } from '@store/memory/contact.store'
import { WaDeviceListMemoryStore } from '@store/memory/device-list.store'

function makeGroupMetadata(overrides: Partial<WaGroupMetadata> = {}): WaGroupMetadata {
    return {
        jid: '120363000000001@g.us',
        subject: 'Test Group',
        restrict: false,
        announce: false,
        isParentGroup: false,
        isClosedCommunity: false,
        defaultSubgroup: false,
        generalSubgroup: false,
        hiddenSubgroup: false,
        allowNonAdminSubGroupCreation: false,
        membershipApprovalEnabled: false,
        noFrequentlyForwarded: false,
        support: false,
        suspended: false,
        incognito: false,
        allowAdminReports: false,
        autoAddDisabled: false,
        groupHistory: false,
        capi: false,
        groupSafetyCheck: false,
        participantLabelEnabled: false,
        limitSharingEnabled: false,
        addressingMode: 'lid',
        participants: [
            {
                jid: '100000000000001@lid',
                phoneNumber: '6281111111111@s.whatsapp.net',
                type: 'superadmin',
                isAdmin: true,
                isSuperAdmin: true
            },
            {
                jid: '100000000000002@lid',
                phoneNumber: '6282222222222@s.whatsapp.net',
                type: 'admin',
                isAdmin: true,
                isSuperAdmin: false
            },
            {
                jid: '100000000000003@lid',
                phoneNumber: '6283333333333@s.whatsapp.net',
                type: 'regular',
                isAdmin: false,
                isSuperAdmin: false
            },
            {
                jid: '6284444444444@s.whatsapp.net',
                lid: '100000000000004@lid',
                type: 'admin',
                isAdmin: true,
                isSuperAdmin: false
            }
        ],
        ...overrides
    }
}

function makeMessageEvent(
    key: Partial<WaIncomingMessageKey>,
    rawAttrs: Record<string, string> = {}
): WaIncomingMessageEvent {
    return {
        key: {
            remoteJid: '120363000000001@g.us',
            id: 'MSG_1',
            fromMe: false,
            isGroup: true,
            isBroadcast: false,
            isNewsletter: false,
            senderDevice: 0,
            ...key
        },
        rawNode: {
            tag: 'message',
            attrs: rawAttrs
        }
    }
}

test('extractPhoneNumber returns digits only for PN and hosted PN JIDs', () => {
    assert.equal(extractPhoneNumber('6281234567890@s.whatsapp.net'), '6281234567890')
    assert.equal(extractPhoneNumber('6281234567890:12@s.whatsapp.net'), '6281234567890')
    assert.equal(extractPhoneNumber('6281234567890:99@hosted'), '6281234567890')
    assert.equal(extractPhoneNumber('100000000000001@lid'), null)
    assert.equal(extractPhoneNumber('100000000000001:99@hosted.lid'), null)
    assert.equal(extractPhoneNumber('120363000000001@g.us'), null)
    assert.equal(extractPhoneNumber('6281234567890'), null)
    assert.equal(extractPhoneNumber(''), null)
})

test('normalizeUserJidInput canonicalizes device, hosted, and raw phone inputs', () => {
    assert.equal(normalizeUserJidInput('6281234567890'), '6281234567890@s.whatsapp.net')
    assert.equal(normalizeUserJidInput('+62 812-3456-7890'), '6281234567890@s.whatsapp.net')
    assert.equal(
        normalizeUserJidInput('6281234567890:5@s.whatsapp.net'),
        '6281234567890@s.whatsapp.net'
    )
    assert.equal(normalizeUserJidInput('6281234567890:99@hosted'), '6281234567890@s.whatsapp.net')
    assert.equal(normalizeUserJidInput('100000000000001:3@lid'), '100000000000001@lid')
    assert.equal(normalizeUserJidInput('100000000000001:99@hosted.lid'), '100000000000001@lid')
    assert.equal(normalizeUserJidInput('120363000000001@g.us'), null)
    assert.equal(normalizeUserJidInput('status@broadcast'), null)
    assert.equal(normalizeUserJidInput('12345@newsletter'), null)
    assert.equal(normalizeUserJidInput('not-a-phone'), null)
    assert.equal(normalizeUserJidInput('   '), null)
})

test('areSameUserJids matches across device suffixes, phone strings, and known LID/PN pairs', () => {
    assert.equal(areSameUserJids('6281234567890:12@s.whatsapp.net', '+62 812-3456-7890'), true)
    assert.equal(areSameUserJids('100000000000001:99@hosted.lid', '100000000000001@lid'), true)
    assert.equal(areSameUserJids('100000000000001@lid', '6281111111111@s.whatsapp.net'), false)
    assert.equal(
        areSameUserJids('100000000000001@lid', '6281111111111', {
            lidJid: '100000000000001@lid',
            pnJid: '6281111111111@s.whatsapp.net',
            phoneNumber: '6281111111111'
        }),
        true
    )
})

test('resolveLidPnFromMessageKey handles group, 1:1 incoming, and 1:1 fromMe safely', () => {
    const groupEvent = makeMessageEvent({
        participant: '100000000000002:4@lid',
        participantAlt: '6282222222222@s.whatsapp.net'
    })
    const groupResolved = resolveLidPnFromMessageKey(groupEvent)
    assert.equal(groupResolved.lidJid, '100000000000002@lid')
    assert.equal(groupResolved.pnJid, '6282222222222@s.whatsapp.net')
    assert.equal(groupResolved.phoneNumber, '6282222222222')
    assert.equal(groupResolved.source, 'message_key')

    const dmIncoming = makeMessageEvent({
        isGroup: false,
        fromMe: false,
        remoteJid: '100000000000003@lid',
        remoteJidAlt: '6283333333333@s.whatsapp.net'
    })
    const dmResolved = resolveLidPnFromMessageKey(dmIncoming)
    assert.equal(dmResolved.lidJid, '100000000000003@lid')
    assert.equal(dmResolved.pnJid, '6283333333333@s.whatsapp.net')
    assert.equal(dmResolved.phoneNumber, '6283333333333')

    // 1:1 self-authored: remoteJid is the peer and must never be returned as self
    const dmSelf = makeMessageEvent({
        isGroup: false,
        fromMe: true,
        remoteJid: '6289999999999@s.whatsapp.net',
        remoteJidAlt: '999999999999999@lid'
    })
    const dmSelfWithoutCreds = resolveLidPnFromMessageKey(dmSelf)
    assert.equal(dmSelfWithoutCreds.lidJid, null)
    assert.equal(dmSelfWithoutCreds.pnJid, null)
    assert.equal(dmSelfWithoutCreds.source, 'none')

    const dmSelfWithCreds = resolveLidPnFromMessageKey(dmSelf, {
        meJid: '6281111111111:1@s.whatsapp.net',
        meLid: '100000000000001:1@lid'
    })
    assert.equal(dmSelfWithCreds.lidJid, '100000000000001@lid')
    assert.equal(dmSelfWithCreds.pnJid, '6281111111111@s.whatsapp.net')
    assert.equal(dmSelfWithCreds.source, 'self')
})

test('pure group participant and admin helpers work across LID and PN addressing', () => {
    const metadata = makeGroupMetadata()

    assert.equal(getGroupAdmins(metadata).length, 3)

    // Lookup LID-addressed participant by PN and raw phone number
    assert.equal(findGroupParticipant(metadata, '6282222222222')?.jid, '100000000000002@lid')
    assert.equal(isGroupAdmin(metadata, '6282222222222@s.whatsapp.net'), true)
    assert.equal(isGroupSuperAdmin(metadata, '6282222222222@s.whatsapp.net'), false)
    assert.equal(isGroupSuperAdmin(metadata, '6281111111111:7@s.whatsapp.net'), true)
    assert.equal(isGroupAdmin(metadata, '100000000000003@lid'), false)

    // Lookup PN-addressed participant by LID
    assert.equal(isGroupAdmin(metadata, '100000000000004@lid'), true)

    // Lookup by incoming message event
    const event = makeMessageEvent({ participant: '100000000000002:9@lid' })
    assert.equal(isGroupAdmin(metadata, event), true)

    // Bot admin check with meLid or meJid
    assert.equal(
        isGroupBotAdmin(metadata, {
            meJid: '6282222222222:15@s.whatsapp.net',
            meLid: '100000000000002:15@lid'
        }),
        true
    )
    assert.equal(
        isGroupBotAdmin(metadata, {
            meJid: '6283333333333@s.whatsapp.net',
            meLid: '100000000000003@lid'
        }),
        false
    )

    // Single-pass status
    const status = getGroupAdminStatus(
        metadata,
        { meJid: '6281111111111:2@s.whatsapp.net', meLid: '100000000000001:2@lid' },
        '6283333333333'
    )
    assert.equal(status.isAdmin, false)
    assert.equal(status.isSuperAdmin, false)
    assert.equal(status.isBotAdmin, true)
    assert.equal(status.isBotSuperAdmin, true)
    assert.equal(status.participant?.jid, '100000000000003@lid')
    assert.equal(status.botParticipant?.jid, '100000000000001@lid')
    assert.equal(status.admins.length, 3)

    // Group metadata LID <-> PN sync extraction
    const resolved = resolveLidPnFromGroupMetadata(metadata, '100000000000002@lid')
    assert.equal(resolved.pnJid, '6282222222222@s.whatsapp.net')
    assert.equal(resolved.phoneNumber, '6282222222222')
    assert.equal(resolved.source, 'group')
})

test('createLidPnResolver resolves across self, cache, contact store, device list, group, and usync', async () => {
    const contactStore = new WaContactMemoryStore()
    await contactStore.upsert({
        jid: '200000000000001@lid',
        phoneNumber: '6285111111111@s.whatsapp.net',
        lastUpdatedMs: Date.now()
    })

    const deviceListStore = new WaDeviceListMemoryStore()
    await deviceListStore.upsertUserDevicesBatch([
        {
            userJid: '6285222222222@s.whatsapp.net',
            altUserJid: '200000000000002@lid',
            deviceJids: ['6285222222222@s.whatsapp.net'],
            updatedAtMs: Date.now()
        }
    ])

    let usyncCalls = 0
    let groupQueryCalls = 0
    const persistedContacts: Array<{ readonly jid: string; readonly phoneNumber?: string }> = []

    const credentials = {
        meJid: '6281000000000:1@s.whatsapp.net',
        meLid: '100000000000000:1@lid'
    } as WaAuthCredentials

    const resolver = createLidPnResolver({
        contactStore,
        deviceListStore,
        getCurrentCredentials: () => credentials,
        resolveUserJidPair: async (userJid) => {
            usyncCalls += 1
            if (userJid === '6285444444444@s.whatsapp.net') {
                return {
                    lidJid: '200000000000004@lid',
                    pnJid: '6285444444444@s.whatsapp.net'
                }
            }
            return { lidJid: null, pnJid: userJid }
        },
        queryGroupMetadata: async () => {
            groupQueryCalls += 1
            return makeGroupMetadata()
        },
        persistContact: (record) => {
            persistedContacts.push(record)
        }
    })

    // 1. Self identity
    const selfResolved = await resolver.resolveJid('100000000000000:99@hosted.lid')
    assert.equal(selfResolved.pnJid, '6281000000000@s.whatsapp.net')
    assert.equal(selfResolved.phoneNumber, '6281000000000')
    assert.equal(selfResolved.source, 'self')

    // 2. Contact store (LID -> PN, then cached PN -> LID)
    const fromContact = await resolver.resolveJid('200000000000001@lid')
    assert.equal(fromContact.pnJid, '6285111111111@s.whatsapp.net')
    assert.equal(fromContact.source, 'contact')

    const fromCache = await resolver.resolveJid('6285111111111')
    assert.equal(fromCache.lidJid, '200000000000001@lid')
    assert.equal(fromCache.source, 'cache')

    // 3. Device-list store (LID -> PN)
    const fromDeviceList = await resolver.resolveJid('200000000000002@lid')
    assert.equal(fromDeviceList.pnJid, '6285222222222@s.whatsapp.net')
    assert.equal(fromDeviceList.source, 'device_list')

    // 4. Batch resolve with groupJid shares a single queryGroupMetadata call
    const batch = await resolver.resolveJids(
        ['100000000000001@lid', '100000000000002@lid', '100000000000003@lid'],
        { groupJid: '120363000000001@g.us' }
    )
    assert.equal(groupQueryCalls, 1)
    assert.deepEqual(
        batch.map((item) => item.phoneNumber),
        ['6281111111111', '6282222222222', '6283333333333']
    )

    // 5. Network usync fallback for PN -> LID, respects fetchFromServer: false
    const skippedUsync = await resolver.resolveJid('6285444444444', { fetchFromServer: false })
    assert.equal(skippedUsync.lidJid, null)
    assert.equal(usyncCalls, 0)

    const viaUsync = await resolver.resolveJid('6285444444444')
    assert.equal(viaUsync.lidJid, '200000000000004@lid')
    assert.equal(viaUsync.source, 'usync')
    assert.equal(usyncCalls, 1)

    // Reverse lookup now works from cache without hitting server
    assert.equal(await resolver.resolvePhoneNumber('200000000000004@lid'), '6285444444444')
    assert.equal(await resolver.resolvePn('200000000000004@lid'), '6285444444444@s.whatsapp.net')
    assert.equal(await resolver.resolveLid('6285444444444'), '200000000000004@lid')
    assert.ok(persistedContacts.some((entry) => entry.jid === '200000000000004@lid'))
})

test('createLidPnResolver evicts bounded cache symmetrically and clears cleanly', async () => {
    const resolver = createLidPnResolver({ maxCacheEntries: 2 })
    resolver.rememberPair('100000000000001@lid', '6281111111111@s.whatsapp.net')
    resolver.rememberPair('100000000000002@lid', '6282222222222@s.whatsapp.net')
    resolver.rememberPair('100000000000003@lid', '6283333333333@s.whatsapp.net')

    assert.equal(await resolver.resolvePn('100000000000001@lid'), null)
    assert.equal(await resolver.resolveLid('6281111111111'), null)
    assert.equal(await resolver.resolvePn('100000000000003@lid'), '6283333333333@s.whatsapp.net')

    resolver.clear()
    assert.equal(await resolver.resolvePn('100000000000003@lid'), null)
})

test('createLidPnResolver tracks cache provenance and distinguishes not_found vs server_error', async () => {
    const contactStore = new WaContactMemoryStore()
    await contactStore.upsert({
        jid: '300000000000001@lid',
        phoneNumber: '6286111111111@s.whatsapp.net',
        lastUpdatedMs: Date.now()
    })

    const resolver = createLidPnResolver({
        contactStore,
        resolveUserJidPair: async (userJid) => {
            if (userJid === '6286999999999@s.whatsapp.net') {
                throw new Error('usync 503 unavailable')
            }
            return { lidJid: null, pnJid: userJid }
        },
        queryGroupMetadata: async (groupJid) => {
            if (groupJid === '120363999999999@g.us') {
                throw new Error('iq timeout')
            }
            return makeGroupMetadata()
        }
    })

    const first = await resolver.resolveJid('300000000000001@lid')
    assert.equal(first.status, 'resolved')
    assert.equal(first.source, 'contact')

    const cached = await resolver.resolveJid('6286111111111')
    assert.equal(cached.status, 'resolved')
    assert.equal(cached.source, 'cache')
    assert.equal(cached.cachedFrom, 'contact')

    const unknown = await resolver.resolveJid('6286000000000')
    assert.equal(unknown.status, 'not_found')
    assert.equal(unknown.lidJid, null)
    assert.equal(unknown.error, undefined)

    const usyncErr = await resolver.resolveJid('6286999999999')
    assert.equal(usyncErr.status, 'server_error')
    assert.equal(usyncErr.lidJid, null)
    assert.match(usyncErr.error?.message ?? '', /usync 503 unavailable/)

    const groupErr = await resolver.resolveJid('399999999999999@lid', {
        groupJid: '120363999999999@g.us'
    })
    assert.equal(groupErr.status, 'server_error')
    assert.match(groupErr.error?.message ?? '', /iq timeout/)

    await assert.rejects(
        () => resolver.resolveJid('6286999999999', { throwOnServerError: true }),
        /usync 503 unavailable/
    )
})
