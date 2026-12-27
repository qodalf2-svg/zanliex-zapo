import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import type { WaGroupMetadata } from '@client/coordinators/WaGroupCoordinator'
import type { WaSerializedMessage } from '@client/coordinators/WaMessageCoordinator'
import {
    createCommandRouter,
    type WaCommandDeniedContext,
    type WaCommandRouterClientLike
} from '@client/messaging/command-router'
import type { WaGroupAdminStatus, WaResolvedLidPn } from '@client/messaging/lid-pn'
import type { WaIncomingMessageEvent } from '@client/types'
import type { WaClient } from '@client/WaClient'
import { parseMessage, type WaSerializeMessageOptions } from '@message/kinds/serializer'
import type { WaMessagePublishResult } from '@message/types'

function createPublishResult(id: string): WaMessagePublishResult {
    return {
        id,
        attempts: 1,
        ackNode: { tag: 'ack', attrs: { id } },
        ack: { refreshLid: false }
    }
}

function createFakeGroupMetadata(): WaGroupMetadata {
    return {
        jid: '120363000000000001@g.us',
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
        participants: []
    }
}

interface FakeClientOptions {
    readonly adminStatus?: Partial<WaGroupAdminStatus>
    readonly resolvedJid?: Partial<WaResolvedLidPn>
}

function createFakeClient(opts: FakeClientOptions = {}) {
    const emitter = new EventEmitter()
    const replies: unknown[] = []
    let adminStatusCalls = 0
    let resolveJidCalls = 0

    const client: WaCommandRouterClientLike = {
        on: (event, listener) => emitter.on(event, listener),
        off: (event, listener) => emitter.off(event, listener),
        message: {
            serialize: (
                event: WaIncomingMessageEvent,
                serializeOpts?: WaSerializeMessageOptions
            ): WaSerializedMessage => {
                const parsed = parseMessage(event, serializeOpts)
                return {
                    ...parsed,
                    event,
                    quoted: null,
                    waitForReply: async () => {
                        throw new Error('no messages queued')
                    },
                    reply: async (content) => {
                        replies.push(content)
                        return createPublishResult('reply-1')
                    },
                    send: async (content) => {
                        replies.push(content)
                        return createPublishResult('send-1')
                    },
                    react: async (emoji) => {
                        replies.push({ react: emoji })
                        return createPublishResult('react-1')
                    },
                    revoke: async () => createPublishResult('revoke-1'),
                    download: async () => {
                        throw new Error('not implemented in fake client')
                    },
                    downloadToFile: async () => undefined,
                    downloadBytes: async () => new Uint8Array()
                }
            }
        },
        group: {
            getAdminStatus: async () => {
                adminStatusCalls += 1
                return {
                    isAdmin: false,
                    isSuperAdmin: false,
                    isBotAdmin: false,
                    isBotSuperAdmin: false,
                    participant: null,
                    botParticipant: null,
                    admins: [],
                    metadata: createFakeGroupMetadata(),
                    ...opts.adminStatus
                }
            }
        },
        resolveJid: async () => {
            resolveJidCalls += 1
            return {
                input: '',
                lidJid: null,
                pnJid: null,
                phoneNumber: null,
                source: 'none',
                status: 'not_found',
                ...opts.resolvedJid
            }
        }
    }

    return {
        client,
        emitter,
        replies,
        getAdminStatusCalls: () => adminStatusCalls,
        getResolveJidCalls: () => resolveJidCalls
    }
}

function makeMessageEvent(
    text: string,
    overrides: Partial<{
        remoteJid: string
        participant: string
        participantAlt: string
        remoteJidAlt: string
        fromMe: boolean
        isGroup: boolean
        isBroadcast: boolean
        isNewsletter: boolean
    }> = {}
): WaIncomingMessageEvent {
    const isGroup = overrides.isGroup ?? false
    const remoteJid =
        overrides.remoteJid ??
        (isGroup ? '120363000000000001@g.us' : '6281234567890@s.whatsapp.net')
    return {
        key: {
            id: 'msg-1',
            remoteJid,
            fromMe: overrides.fromMe ?? false,
            isGroup,
            isBroadcast: overrides.isBroadcast ?? false,
            isNewsletter: overrides.isNewsletter ?? false,
            ...(overrides.participant ? { participant: overrides.participant } : {}),
            ...(overrides.participantAlt ? { participantAlt: overrides.participantAlt } : {}),
            ...(overrides.remoteJidAlt ? { remoteJidAlt: overrides.remoteJidAlt } : {})
        },
        message: { conversation: text }
    } as WaIncomingMessageEvent
}

test('dispatches commands, aliases, shorthand handlers, and ignores non-commands', async () => {
    const { client, replies } = createFakeClient()
    const router = createCommandRouter({ prefixes: ['.', '!'] })
        .command('ping', async ({ reply }) => {
            await reply('pong')
        })
        .command({
            name: 'echo',
            aliases: ['say', 'repeat'],
            run: async ({ argText, matchedName, reply }) => {
                await reply(`${matchedName}:${argText}`)
            }
        })

    assert.equal(router.list().length, 2)
    assert.equal(router.get('say')?.name, 'echo')

    const r1 = await router.handle(client, makeMessageEvent('.ping'))
    assert.deepEqual(r1, { status: 'handled', command: 'ping', matchedName: 'ping' })

    const r2 = await router.handle(client, makeMessageEvent('!SAY hello world'))
    assert.deepEqual(r2, { status: 'handled', command: 'echo', matchedName: 'say' })

    const r3 = await router.handle(client, makeMessageEvent('plain text'))
    assert.deepEqual(r3, { status: 'not_command' })

    const r4 = await router.handle(client, makeMessageEvent('.ping', { fromMe: true }))
    assert.deepEqual(r4, { status: 'ignored' })

    assert.deepEqual(replies, ['pong', 'say:hello world'])

    assert.equal(router.unregister('say'), true)
    assert.equal(router.get('echo'), undefined)
    assert.equal(router.get('repeat'), undefined)
})

test('enforces groupOnly, privateOnly, ownerOnly (LID-aware), adminOnly, and botAdminOnly guards', async () => {
    const denied: WaCommandDeniedContext[] = []
    const ran: string[] = []

    const router = createCommandRouter({
        owners: ['6285933887116'],
        onDenied: (ctx) => {
            denied.push(ctx)
        }
    }).register(
        {
            name: 'kick',
            groupOnly: true,
            adminOnly: true,
            botAdminOnly: true,
            run: ({ isAdmin, isBotAdmin }) => {
                ran.push(`kick:${isAdmin}:${isBotAdmin}`)
            }
        },
        {
            name: 'dm',
            privateOnly: true,
            run: () => {
                ran.push('dm')
            }
        },
        {
            name: 'eval',
            ownerOnly: true,
            run: ({ isOwner }) => {
                ran.push(`eval:${isOwner}`)
            }
        }
    )

    const nonGroup = createFakeClient()
    const g1 = await router.handle(nonGroup.client, makeMessageEvent('.kick'))
    assert.equal(g1.status, 'denied')
    if (g1.status === 'denied') assert.equal(g1.reason, 'group_only')
    assert.equal(nonGroup.getAdminStatusCalls(), 0)

    const notAdmin = createFakeClient({ adminStatus: { isAdmin: false, isBotAdmin: true } })
    const g2 = await router.handle(
        notAdmin.client,
        makeMessageEvent('.kick', { isGroup: true, participant: '6281111@s.whatsapp.net' })
    )
    assert.equal(g2.status, 'denied')
    if (g2.status === 'denied') assert.equal(g2.reason, 'admin_only')
    assert.equal(notAdmin.getAdminStatusCalls(), 1)

    const botNotAdmin = createFakeClient({ adminStatus: { isAdmin: true, isBotAdmin: false } })
    const g3 = await router.handle(
        botNotAdmin.client,
        makeMessageEvent('.kick', { isGroup: true, participant: '6281111@s.whatsapp.net' })
    )
    assert.equal(g3.status, 'denied')
    if (g3.status === 'denied') assert.equal(g3.reason, 'bot_admin_only')
    assert.equal(botNotAdmin.getAdminStatusCalls(), 1)

    const bothAdmin = createFakeClient({ adminStatus: { isAdmin: true, isBotAdmin: true } })
    const g4 = await router.handle(
        bothAdmin.client,
        makeMessageEvent('.kick', { isGroup: true, participant: '6281111@s.whatsapp.net' })
    )
    assert.equal(g4.status, 'handled')
    assert.equal(bothAdmin.getAdminStatusCalls(), 1)

    const inGroupDm = await router.handle(
        bothAdmin.client,
        makeMessageEvent('.dm', { isGroup: true, participant: '6281111@s.whatsapp.net' })
    )
    assert.equal(inGroupDm.status, 'denied')
    if (inGroupDm.status === 'denied') assert.equal(inGroupDm.reason, 'private_only')

    const lidOwnerClient = createFakeClient({
        resolvedJid: {
            pnJid: '6285933887116@s.whatsapp.net',
            phoneNumber: '6285933887116',
            status: 'resolved'
        }
    })
    const o1 = await router.handle(
        lidOwnerClient.client,
        makeMessageEvent('.eval', { isGroup: true, participant: '136511777427573@lid' })
    )
    assert.equal(o1.status, 'handled')
    assert.equal(lidOwnerClient.getResolveJidCalls(), 1)

    const nonOwner = await router.handle(
        nonGroup.client,
        makeMessageEvent('.eval', { remoteJid: '6289999999999@s.whatsapp.net' })
    )
    assert.equal(nonOwner.status, 'denied')
    if (nonOwner.status === 'denied') assert.equal(nonOwner.reason, 'owner_only')

    assert.deepEqual(ran, ['kick:true:true', 'eval:true'])
    assert.equal(denied.length, 5)
})

test('enforces per-user cooldowns with LID/PN normalization and owner bypass', async () => {
    let clock = 1_000
    const { client } = createFakeClient()
    const router = createCommandRouter({
        owners: ['6285933887116'],
        now: () => clock
    }).command({
        name: 'gacha',
        cooldownMs: 5_000,
        run: () => undefined
    })

    const first = await router.handle(
        client,
        makeMessageEvent('.gacha', {
            isGroup: true,
            participant: '10001@lid',
            participantAlt: '6281234567890@s.whatsapp.net'
        })
    )
    assert.equal(first.status, 'handled')

    clock += 1_500
    const second = await router.handle(
        client,
        makeMessageEvent('.gacha', {
            isGroup: true,
            participant: '6281234567890@s.whatsapp.net'
        })
    )
    assert.equal(second.status, 'denied')
    if (second.status === 'denied') {
        assert.equal(second.reason, 'cooldown')
        assert.equal(second.retryAfterMs, 3_500)
    }

    clock += 3_500
    const third = await router.handle(
        client,
        makeMessageEvent('.gacha', {
            isGroup: true,
            participant: '6281234567890@s.whatsapp.net'
        })
    )
    assert.equal(third.status, 'handled')

    const ownerRun1 = await router.handle(
        client,
        makeMessageEvent('.gacha', { remoteJid: '6285933887116@s.whatsapp.net' })
    )
    const ownerRun2 = await router.handle(
        client,
        makeMessageEvent('.gacha', { remoteJid: '6285933887116@s.whatsapp.net' })
    )
    assert.equal(ownerRun1.status, 'handled')
    assert.equal(ownerRun2.status, 'handled')
})

test('supports middleware, attach/detach lifecycle, onUnknownCommand, and onError', async () => {
    const trace: string[] = []
    const errors: unknown[] = []
    const unknowns: string[] = []
    const { client, emitter } = createFakeClient()

    const router = createCommandRouter({
        onUnknownCommand: ({ matchedName }) => {
            unknowns.push(matchedName)
        },
        onError: (err, { command }) => {
            errors.push(`${command}:${err instanceof Error ? err.message : String(err)}`)
        }
    })
        .use(async (ctx, next) => {
            trace.push(`before:${ctx.command}`)
            await next()
            trace.push(`after:${ctx.command}`)
        })
        .command('ok', () => {
            trace.push('run:ok')
        })
        .command('boom', () => {
            throw new Error('kaboom')
        })

    const detach = router.attach(client)
    emitter.emit('message', makeMessageEvent('.ok'))
    await new Promise((resolve) => setImmediate(resolve))
    emitter.emit('message', makeMessageEvent('.boom'))
    await new Promise((resolve) => setImmediate(resolve))
    emitter.emit('message', makeMessageEvent('.nope'))
    await new Promise((resolve) => setImmediate(resolve))

    detach()
    emitter.emit('message', makeMessageEvent('.ok'))
    await new Promise((resolve) => setImmediate(resolve))

    assert.deepEqual(trace, ['before:ok', 'run:ok', 'after:ok', 'before:boom'])
    assert.deepEqual(errors, ['boom:kaboom'])
    assert.deepEqual(unknowns, ['nope'])
})

test('supports chat and chat_user cooldown scopes, eviction, and WaClient compatibility', async () => {
    let clock = 5_000
    const { client } = createFakeClient()
    const router = createCommandRouter({
        now: () => clock,
        maxCooldownEntries: 2,
        ownerBypassesCooldown: false,
        owners: ['6285933887116']
    })
        .command({
            name: 'chatcd',
            cooldownMs: 4_000,
            cooldownScope: 'chat',
            run: () => undefined
        })
        .command({
            name: 'perchat',
            cooldownMs: 4_000,
            cooldownScope: 'chat_user',
            run: () => undefined
        })

    const c1 = await router.handle(
        client,
        makeMessageEvent('.chatcd', {
            isGroup: true,
            remoteJid: '120363000000000001@g.us',
            participant: '6281111@s.whatsapp.net'
        })
    )
    assert.equal(c1.status, 'handled')

    const c2 = await router.handle(
        client,
        makeMessageEvent('.chatcd', {
            isGroup: true,
            remoteJid: '120363000000000001@g.us',
            participant: '6282222@s.whatsapp.net'
        })
    )
    assert.equal(c2.status, 'denied')

    const u1 = await router.handle(
        client,
        makeMessageEvent('.perchat', {
            isGroup: true,
            remoteJid: '120363000000000001@g.us',
            participant: '6285933887116@s.whatsapp.net'
        })
    )
    const u2 = await router.handle(
        client,
        makeMessageEvent('.perchat', {
            isGroup: true,
            remoteJid: '120363000000000002@g.us',
            participant: '6285933887116@s.whatsapp.net'
        })
    )
    assert.equal(u1.status, 'handled')
    assert.equal(u2.status, 'handled')

    clock += 1_000
    const u3 = await router.handle(
        client,
        makeMessageEvent('.perchat', {
            isGroup: true,
            remoteJid: '120363000000000002@g.us',
            participant: '6285933887116@s.whatsapp.net'
        })
    )
    assert.equal(u3.status, 'denied')

    router.clearCooldowns()
    const u4 = await router.handle(
        client,
        makeMessageEvent('.perchat', {
            isGroup: true,
            remoteJid: '120363000000000002@g.us',
            participant: '6285933887116@s.whatsapp.net'
        })
    )
    assert.equal(u4.status, 'handled')

    const checkWaClientCompat = (waClient: WaClient): void => {
        const typedRouter = createCommandRouter<WaClient>()
        const detach = typedRouter.attach(waClient)
        detach()
    }
    assert.equal(typeof checkWaClientCompat, 'function')
})
