import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { WaClient } from '@client/WaClient'
import type { Proto } from '@proto'
import { WA_DISCONNECT_REASONS } from '@protocol/stream'
import makeWASocket, {
    areJidsSameUser,
    Browsers,
    createSocket,
    DisconnectReason,
    extractMessageContent,
    generateMessageID,
    generateMessageIDV2,
    generateWAMessageFromContent,
    getAllBinaryNodeChildren,
    getBinaryNodeChild,
    getBinaryNodeChildBuffer,
    getBinaryNodeChildren,
    getBinaryNodeChildString,
    getBinaryNodeChildUInt,
    getContentType,
    isJidBroadcast,
    isJidGroup,
    isJidMetaAi,
    isJidNewsletter,
    isJidStatusBroadcast,
    isJidUser,
    isLidUser,
    jidDecode,
    jidEncode,
    jidNormalizedUser,
    makeInMemoryStore,
    mapDisconnectStatusCode,
    normalizeMessageContent,
    prepareWAMessageMedia,
    S_WHATSAPP_NET,
    translateAnyMessageContent,
    useSqliteAuthState
} from '@socket'
import type { BinaryNode } from '@transport/types'

interface MockCall {
    readonly method: string
    readonly args: readonly unknown[]
}

function createMockClient() {
    const emitter = new EventEmitter()
    const calls: MockCall[] = []
    let connected = false

    const record =
        (method: string, result: unknown = undefined) =>
        (...args: unknown[]) => {
            calls.push({ method, args })
            return Promise.resolve(result)
        }

    const mock = Object.assign(emitter, {
        getState: () => ({ connected, registered: true, hasQr: false, hasPairingCode: false }),
        getCredentials: () => ({
            meJid: '6281234567890:1@s.whatsapp.net',
            meLid: '12345@lid',
            meDisplayName: 'Zanliex'
        }),
        connect: () => {
            connected = true
            calls.push({ method: 'connect', args: [] })
            return Promise.resolve()
        },
        disconnect: () => {
            connected = false
            calls.push({ method: 'disconnect', args: [] })
            return Promise.resolve()
        },
        logout: record('logout'),
        requestPairingCode: record('requestPairingCode', 'ZANXZAPO'),
        sendHidetag: record('sendHidetag', { id: 'HIDETAG_1' }),
        message: {
            send: record('message.send', { id: 'MSG_1' }),
            sendInteractive: record('message.sendInteractive', { id: 'INT_1' }),
            sendList: record('message.sendList', { id: 'LIST_1' }),
            sendAlbum: record('message.sendAlbum', { parent: { id: 'ALB_1' }, items: [] }),
            sendCarousel: record('message.sendCarousel', { id: 'CAR_1' }),
            sendReceipt: record('message.sendReceipt'),
            upload: record('message.upload', {
                url: 'https://mmg.whatsapp.net/file',
                directPath: '/v/t62/file',
                mediaKeyTimestamp: 1700000000
            })
        },
        status: {
            send: record('status.send', { id: 'STAT_1' })
        },
        presence: {
            send: record('presence.send'),
            sendChatstate: record('presence.sendChatstate'),
            subscribe: record('presence.subscribe')
        },
        group: {
            queryGroupMetadata: record('group.queryGroupMetadata', {
                jid: '1203630001@g.us',
                subject: 'Dev Team',
                owner: '628111@s.whatsapp.net',
                desc: 'Test desc',
                restrict: true,
                announce: false,
                ephemeral: 86400,
                isParentGroup: false,
                defaultSubgroup: false,
                participants: [
                    {
                        jid: '628111@s.whatsapp.net',
                        type: 'superadmin',
                        isAdmin: true,
                        isSuperAdmin: true
                    },
                    {
                        jid: '628222@s.whatsapp.net',
                        type: 'admin',
                        isAdmin: true,
                        isSuperAdmin: false
                    },
                    {
                        jid: '628333@s.whatsapp.net',
                        type: 'member',
                        isAdmin: false,
                        isSuperAdmin: false
                    }
                ]
            }),
            queryAllGroups: record('group.queryAllGroups', [
                {
                    jid: '1203630001@g.us',
                    subject: 'Dev Team',
                    restrict: false,
                    announce: false,
                    isParentGroup: false,
                    defaultSubgroup: false,
                    participants: []
                }
            ]),
            addParticipants: record('group.addParticipants', [
                { jid: '628444@s.whatsapp.net', status: 'ok', code: 200 }
            ]),
            removeParticipants: record('group.removeParticipants', [
                { jid: '628444@s.whatsapp.net', status: 'ok', code: 200 }
            ]),
            promoteParticipants: record('group.promoteParticipants', [
                { jid: '628444@s.whatsapp.net', status: 'ok', code: 200 }
            ]),
            demoteParticipants: record('group.demoteParticipants', [
                { jid: '628444@s.whatsapp.net', status: 'ok', code: 200 }
            ]),
            setSubject: record('group.setSubject'),
            setDescription: record('group.setDescription'),
            setSetting: record('group.setSetting'),
            createGroup: record('group.createGroup', {
                jid: '1203630002@g.us',
                subject: 'New GC',
                restrict: false,
                announce: false,
                isParentGroup: false,
                defaultSubgroup: false,
                participants: []
            }),
            leaveGroup: record('group.leaveGroup'),
            queryInviteCode: record('group.queryInviteCode', 'INVITE123'),
            revokeInvite: record('group.revokeInvite', {
                code: 'NEWCODE456',
                affectedParticipants: []
            }),
            joinGroupViaLink: record('group.joinGroupViaLink', {
                status: 'joined',
                groupJid: '1203630009@g.us'
            }),
            queryGroupInviteInfo: record('group.queryGroupInviteInfo', { subject: 'Preview' }),
            setEphemeralDuration: record('group.setEphemeralDuration')
        },
        profile: {
            getProfilePicture: record('profile.getProfilePicture', {
                url: 'https://pps.whatsapp.net/pic.jpg'
            }),
            setProfilePicture: record('profile.setProfilePicture', 'pic_1'),
            deleteProfilePicture: record('profile.deleteProfilePicture'),
            getStatus: record('profile.getStatus', { status: 'Coding' }),
            setStatus: record('profile.setStatus'),
            setPushName: record('profile.setPushName'),
            getProfiles: record('profile.getProfiles', [{ jid: '628111@s.whatsapp.net' }])
        },
        privacy: {
            blockUser: record('privacy.blockUser'),
            unblockUser: record('privacy.unblockUser'),
            getBlocklist: record('privacy.getBlocklist', { jids: ['628999@s.whatsapp.net'] })
        },
        newsletter: {
            send: record('newsletter.send', { id: 'NL_1' }),
            fetch: record('newsletter.fetch', {
                jid: '120363111@newsletter',
                state: 'active',
                subscribersCount: 42
            }),
            fetchByInvite: record('newsletter.fetchByInvite', {
                jid: '120363111@newsletter',
                state: 'active'
            }),
            follow: record('newsletter.follow'),
            unfollow: record('newsletter.unfollow'),
            mute: record('newsletter.mute'),
            react: record('newsletter.react', { stanzaId: 'R_1' }),
            create: record('newsletter.create', {
                jid: '120363222@newsletter',
                state: 'active',
                name: 'Updates'
            }),
            fetchAdminInfo: record('newsletter.fetchAdminInfo', {
                adminCount: 2,
                adminProfile: null
            })
        },
        lowlevel: {
            query: record('lowlevel.query', { tag: 'iq', attrs: { type: 'result' } }),
            sendNode: record('lowlevel.sendNode')
        }
    })

    return {
        client: mock as unknown as WaClient,
        emitter,
        calls,
        setConnected(value: boolean) {
            connected = value
        }
    }
}

test('JID and binary node helpers normalize, decode, encode, and traverse nodes', () => {
    assert.equal(S_WHATSAPP_NET, '@s.whatsapp.net')
    assert.deepEqual(jidDecode('6281234567890:12@s.whatsapp.net'), {
        user: '6281234567890',
        server: 's.whatsapp.net',
        device: 12
    })
    assert.equal(jidEncode('628123', 's.whatsapp.net', 4), '628123:4@s.whatsapp.net')
    assert.equal(jidNormalizedUser('628123:4@s.whatsapp.net'), '628123@s.whatsapp.net')
    assert.equal(jidNormalizedUser('628123@c.us'), '628123@s.whatsapp.net')
    assert.equal(areJidsSameUser('628123:1@s.whatsapp.net', '628123@s.whatsapp.net'), true)
    assert.equal(areJidsSameUser('628123@s.whatsapp.net', '628999@s.whatsapp.net'), false)

    assert.equal(isJidGroup('1203630001@g.us'), true)
    assert.equal(isJidUser('628123@s.whatsapp.net'), true)
    assert.equal(isLidUser('12345@lid'), true)
    assert.equal(isJidBroadcast('12345@broadcast'), true)
    assert.equal(isJidStatusBroadcast('status@broadcast'), true)
    assert.equal(isJidNewsletter('1203630001@newsletter'), true)
    assert.equal(isJidMetaAi('13135550002@bot'), true)

    const node: BinaryNode = {
        tag: 'iq',
        attrs: { type: 'result' },
        content: [
            { tag: 'item', attrs: { id: '1' }, content: 'hello' },
            { tag: 'item', attrs: { id: '2' }, content: new Uint8Array([0x01, 0x02]) }
        ]
    }
    assert.equal(getBinaryNodeChild(node, 'item')?.attrs.id, '1')
    assert.equal(getBinaryNodeChildren(node, 'item').length, 2)
    assert.equal(getAllBinaryNodeChildren(node).length, 2)
    assert.equal(getBinaryNodeChildString(node, 'item'), 'hello')
    assert.deepEqual(
        getBinaryNodeChildBuffer(
            {
                tag: 'root',
                attrs: {},
                content: [{ tag: 'num', attrs: {}, content: new Uint8Array([0x00, 0x2a]) }]
            },
            'num'
        ),
        Buffer.from([0x00, 0x2a])
    )
    assert.equal(
        getBinaryNodeChildUInt(
            {
                tag: 'root',
                attrs: {},
                content: [{ tag: 'num', attrs: {}, content: new Uint8Array([0x00, 0x2a]) }]
            },
            'num',
            2
        ),
        42
    )
})

test('message helpers unwrap nested containers and build WAMessage objects', async () => {
    const nested: Proto.IMessage = {
        ephemeralMessage: {
            message: {
                viewOnceMessageV2: {
                    message: {
                        imageMessage: { caption: 'secret' }
                    }
                }
            }
        }
    }
    const unwrapped = normalizeMessageContent(nested)
    assert.equal(getContentType(unwrapped), 'imageMessage')
    assert.equal(extractMessageContent(nested)?.imageMessage?.caption, 'secret')

    assert.match(generateMessageID(), /^3EB0[0-9A-F]{18}$/)
    assert.match(generateMessageIDV2('628123@s.whatsapp.net'), /^3EB06281[0-9A-F]{16}$/)

    const built = generateWAMessageFromContent(
        '628123@s.whatsapp.net',
        { conversation: 'hello' },
        { messageId: 'CUSTOM_ID' }
    )
    assert.equal(built.key.id, 'CUSTOM_ID')
    assert.equal(built.key.remoteJid, '628123@s.whatsapp.net')
    assert.equal(built.message?.conversation, 'hello')

    const uploadedMedia = await prepareWAMessageMedia(
        { image: Buffer.from([1, 2, 3]), caption: 'pic' },
        {
            upload: async () => ({
                mediaUrl: 'https://cdn.example/img',
                directPath: '/img',
                ts: 123
            })
        }
    )
    assert.equal(uploadedMedia.imageMessage?.url, 'https://cdn.example/img')
    assert.equal(uploadedMedia.imageMessage?.caption, 'pic')
})

test('translateAnyMessageContent covers standard, media, interactive, and newsletter payloads', async () => {
    const textAction = await translateAnyMessageContent(
        '628123@s.whatsapp.net',
        { text: 'hi @628111', mentions: ['628111@s.whatsapp.net'] },
        {
            quoted: {
                key: { remoteJid: '628123@s.whatsapp.net', id: 'Q1', fromMe: false },
                message: { conversation: 'prev' }
            },
            ephemeralExpiration: 86400
        }
    )
    assert.equal(textAction.kind, 'message')
    assert.deepEqual(textAction.content, { type: 'text', text: 'hi @628111' })
    assert.equal(
        textAction.options.quote && 'id' in textAction.options.quote
            ? textAction.options.quote.id
            : null,
        'Q1'
    )
    assert.equal(textAction.options.expirationSeconds, 86400)

    const reactAction = await translateAnyMessageContent('628123@s.whatsapp.net', {
        react: { text: '👍', key: { id: 'M1', fromMe: false } }
    })
    assert.equal(reactAction.kind, 'message')
    assert.deepEqual(reactAction.content, {
        type: 'reaction',
        emoji: '👍',
        target: { remoteJid: '628123@s.whatsapp.net', id: 'M1', fromMe: false }
    })

    const btnAction = await translateAnyMessageContent('628123@s.whatsapp.net', {
        text: 'Pick one',
        footer: 'Zanliex',
        buttons: [{ buttonId: 'b1', buttonText: { displayText: 'Yes' } }]
    })
    assert.equal(btnAction.kind, 'interactive')
    assert.equal(btnAction.input.buttons.length, 1)

    const listAction = await translateAnyMessageContent('628123@s.whatsapp.net', {
        text: 'Menu',
        buttonText: 'Open',
        sections: [{ title: 'Main', rows: [{ title: 'Ping', rowId: '.ping' }] }]
    })
    assert.equal(listAction.kind, 'list')
    assert.equal(listAction.input.sections[0].rows[0].id, '.ping')

    const imgAction = await translateAnyMessageContent('628123@s.whatsapp.net', {
        image: Buffer.from([0xff, 0xd8]),
        caption: 'photo',
        viewOnce: true
    })
    assert.equal(imgAction.kind, 'message')
    assert.equal(imgAction.options.viewOnce, true)
    assert.equal(
        typeof imgAction.content === 'object' && 'type' in imgAction.content
            ? imgAction.content.type
            : null,
        'image'
    )

    const nlAction = await translateAnyMessageContent('120363111@newsletter', {
        text: 'Channel post'
    })
    assert.equal(nlAction.kind, 'newsletter')
    assert.deepEqual(nlAction.content, { type: 'text', text: 'Channel post' })
})

test('createSocket bridges events and delegates socket methods cleanly', async () => {
    const { client, emitter, calls, setConnected } = createMockClient()
    const sock = createSocket(client)

    assert.equal(sock.user?.id, '6281234567890:1@s.whatsapp.net')
    assert.equal(sock.ws.readyState, 3)

    await sock.connect()
    assert.equal(sock.ws.readyState, 1)

    const seenEvents: string[] = []
    const stopProcess = sock.ev.process((events) => {
        for (const key of Object.keys(events)) {
            seenEvents.push(key)
        }
    })

    emitter.emit('auth_qr', { qr: 'QR_DATA', ttlMs: 30000 })
    emitter.emit('connection', {
        status: 'open',
        reason: 'connected',
        code: null,
        isLogout: false,
        isNewLogin: false
    })
    emitter.emit('message', {
        rawNode: { tag: 'message', attrs: {} },
        key: {
            remoteJid: '628111@s.whatsapp.net',
            id: 'IN_1',
            fromMe: false,
            isGroup: false,
            isBroadcast: false,
            isNewsletter: false,
            senderDevice: 0
        },
        pushName: 'Boss',
        timestampSeconds: 1700000001,
        message: { conversation: 'halo' }
    })
    emitter.emit('group', {
        rawNode: { tag: 'notification', attrs: {} },
        rawActionNode: { tag: 'add', attrs: {} },
        groupJid: '1203630001@g.us',
        action: 'add',
        participants: [{ jid: '628555@s.whatsapp.net' }]
    })
    emitter.emit('chatstate', {
        rawNode: { tag: 'chatstate', attrs: {} },
        chatJid: '628111@s.whatsapp.net',
        state: 'composing',
        media: 'audio'
    })

    assert.deepEqual(seenEvents, [
        'connection.update',
        'connection.update',
        'messages.upsert',
        'group-participants.update',
        'presence.update'
    ])

    const sent = await sock.sendMessage('628111@s.whatsapp.net', { text: 'pong' })
    assert.equal(sent.key.id, 'MSG_1')

    const relayed = await sock.relayMessage('628111@s.whatsapp.net', { conversation: 'raw' })
    assert.equal(relayed, 'MSG_1')

    const meta = await sock.groupMetadata('1203630001@g.us')
    assert.equal(meta.id, '1203630001@g.us')
    assert.equal(meta.participants[0].admin, 'superadmin')
    assert.equal(meta.participants[1].admin, 'admin')
    assert.equal(meta.participants[2].admin, null)

    await sock.groupSettingUpdate('1203630001@g.us', 'announcement')
    await sock.groupSettingUpdate('1203630001@g.us', 'locked')
    await sock.sendPresenceUpdate('recording', '628111@s.whatsapp.net')
    await sock.readMessages([{ remoteJid: '628111@s.whatsapp.net', id: 'IN_1', fromMe: false }])
    assert.equal(
        await sock.profilePictureUrl('628111@s.whatsapp.net'),
        'https://pps.whatsapp.net/pic.jpg'
    )
    assert.equal((await sock.newsletterSubscribers('120363111@newsletter')).subscribers, 42)
    assert.equal(await sock.newsletterAdminCount('120363111@newsletter'), 2)
    assert.equal(await sock.requestPairingCode('628111', 'ZANXZAPO'), 'ZANXZAPO')

    const settingCalls = calls.filter((c) => c.method === 'group.setSetting')
    assert.deepEqual(settingCalls[0].args, ['1203630001@g.us', 'announcement', true])
    assert.deepEqual(settingCalls[1].args, ['1203630001@g.us', 'restrict', true])

    setConnected(false)
    assert.equal(sock.ws.readyState, 3)

    stopProcess()
    sock.dispose()
})

test('disconnect reason mapping, Browsers, useSqliteAuthState, and makeInMemoryStore work cleanly', async () => {
    assert.equal(
        mapDisconnectStatusCode({
            status: 'close',
            reason: WA_DISCONNECT_REASONS.STREAM_ERROR_FORCE_LOGIN,
            code: 515,
            isLogout: false,
            isNewLogin: false
        }),
        DisconnectReason.restartRequired
    )
    assert.equal(
        mapDisconnectStatusCode({
            status: 'close',
            reason: WA_DISCONNECT_REASONS.FAILURE_NOT_AUTHORIZED,
            code: 401,
            isLogout: true,
            isNewLogin: false
        }),
        DisconnectReason.loggedOut
    )
    assert.equal(Browsers.ubuntu('Chrome')[0], 'Ubuntu')
    assert.equal(typeof makeWASocket, 'function')

    const tempDir = mkdtempSync(join(tmpdir(), 'zapo-socket-test-'))
    try {
        const dbPath = join(tempDir, 'auth.sqlite')
        const { state, saveCreds, close } = useSqliteAuthState(dbPath, 'test-session')
        await saveCreds()
        const sock = makeWASocket({ auth: state, autoConnect: false })
        const store = makeInMemoryStore({ maxMessagesPerChat: 2 })
        const unbind = store.bind(sock.ev)

        sock.ev.emit('messages.upsert', {
            type: 'notify',
            messages: [
                { key: { remoteJid: '1@s.whatsapp.net', id: 'A' }, pushName: 'Alice' },
                { key: { remoteJid: '1@s.whatsapp.net', id: 'B' } },
                { key: { remoteJid: '1@s.whatsapp.net', id: 'C' } }
            ]
        })

        assert.equal(await store.loadMessage('1@s.whatsapp.net', 'A'), undefined)
        assert.equal((await store.loadMessage('1@s.whatsapp.net', 'B'))?.key.id, 'B')
        assert.equal((await store.loadMessage('1@s.whatsapp.net', 'C'))?.key.id, 'C')
        assert.equal(store.contacts['1@s.whatsapp.net']?.notify, 'Alice')
        assert.equal(typeof sock.downloadMediaMessage, 'function')
        assert.equal(typeof sock.downloadContentFromMessage, 'function')
        assert.equal(typeof sock.readViewOnce, 'function')
        assert.equal(typeof sock.updateMediaMessage, 'function')

        unbind()
        sock.dispose()
        await close()
    } finally {
        rmSync(tempDir, { recursive: true, force: true })
    }
})
