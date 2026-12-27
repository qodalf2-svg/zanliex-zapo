import assert from 'node:assert/strict'
import test from 'node:test'

import type {
    WaAppStateMutationCoordinator,
    WaSetStatusPrivacyInput
} from '@client/coordinators/WaAppStateMutationCoordinator'
import { createStatusCoordinator } from '@client/coordinators/WaStatusCoordinator'
import type { WaMessagePublishResult } from '@message/types'
import { proto, type Proto } from '@proto'

interface FakeAppStateMutations {
    readonly setStatusPrivacyCalls: WaSetStatusPrivacyInput[]
    readonly setUserStatusMuteCalls: { jid: string; muted: boolean }[]
}

function createFakeAppStateMutations(): WaAppStateMutationCoordinator & FakeAppStateMutations {
    const setStatusPrivacyCalls: WaSetStatusPrivacyInput[] = []
    const setUserStatusMuteCalls: { jid: string; muted: boolean }[] = []
    const fake = {
        setStatusPrivacyCalls,
        setUserStatusMuteCalls,
        setStatusPrivacy: async (input: WaSetStatusPrivacyInput) => {
            setStatusPrivacyCalls.push(input)
        },
        setUserStatusMute: async (jid: string, muted: boolean) => {
            setUserStatusMuteCalls.push({ jid, muted })
        }
    }
    return fake as unknown as WaAppStateMutationCoordinator & FakeAppStateMutations
}

function fakePublishResult(id: string): WaMessagePublishResult {
    return {
        id,
        ack: { error: undefined, code: 200, phash: undefined, addressingMode: undefined }
    } as unknown as WaMessagePublishResult
}

test('status coordinator setPrivacy delegates to app state mutations', async () => {
    const appStateMutations = createFakeAppStateMutations()
    const coordinator = createStatusCoordinator({
        appStateMutations,
        buildMessageContent: async () => ({ message: {} }),
        publishStatusMessage: async () => fakePublishResult('unused')
    })

    await coordinator.setPrivacy({ mode: 'CONTACTS' })
    assert.deepEqual(appStateMutations.setStatusPrivacyCalls, [{ mode: 'CONTACTS' }])
})

test('status coordinator setUserMuted delegates to app state mutations', async () => {
    const appStateMutations = createFakeAppStateMutations()
    const coordinator = createStatusCoordinator({
        appStateMutations,
        buildMessageContent: async () => ({ message: {} }),
        publishStatusMessage: async () => fakePublishResult('unused')
    })

    await coordinator.setUserMuted('5511000000000@s.whatsapp.net', true)
    assert.deepEqual(appStateMutations.setUserStatusMuteCalls, [
        { jid: '5511000000000@s.whatsapp.net', muted: true }
    ])
})

test('status coordinator send converts conversation to extendedTextMessage', async () => {
    const publishes: Array<{
        message: Proto.IMessage
        recipients: readonly string[]
        statusSetting?: string
    }> = []
    const coordinator = createStatusCoordinator({
        appStateMutations: createFakeAppStateMutations(),
        buildMessageContent: async (content) => {
            assert.equal(content, 'hi status')
            return { message: { conversation: 'hi status' } }
        },
        publishStatusMessage: async (input) => {
            publishes.push({
                message: input.message,
                recipients: input.recipients,
                statusSetting: input.statusSetting
            })
            return fakePublishResult('status-1')
        }
    })

    const result = await coordinator.send({
        content: 'hi status',
        recipients: ['5511000000000@lid'],
        statusSetting: 'denylist'
    })
    assert.equal(result.id, 'status-1')
    assert.equal(publishes.length, 1)
    assert.equal(publishes[0].statusSetting, 'denylist')
    assert.deepEqual(publishes[0].recipients, ['5511000000000@lid'])
    assert.equal(publishes[0].message.extendedTextMessage?.text, 'hi status')
    assert.equal(publishes[0].message.conversation, null)
})

test('status coordinator send passes a pre-built proto unchanged', async () => {
    let captured: Proto.IMessage | undefined
    const coordinator = createStatusCoordinator({
        appStateMutations: createFakeAppStateMutations(),
        buildMessageContent: async (content) => ({ message: content as Proto.IMessage }),
        publishStatusMessage: async (input) => {
            captured = input.message
            return fakePublishResult('status-2')
        }
    })

    const proto1: Proto.IMessage = {
        extendedTextMessage: { text: 'already wrapped' }
    }
    await coordinator.send({ content: proto1, recipients: ['5511000000000@lid'] })
    assert.equal(captured?.extendedTextMessage?.text, 'already wrapped')
})

test('status coordinator revokeStatus emits a REVOKE protocolMessage for status@broadcast', async () => {
    let captured: Proto.IMessage | undefined
    const coordinator = createStatusCoordinator({
        appStateMutations: createFakeAppStateMutations(),
        buildMessageContent: async () => ({ message: {} }),
        publishStatusMessage: async (input) => {
            captured = input.message
            return fakePublishResult('revoke-1')
        }
    })

    await coordinator.revokeStatus({
        messageId: 'MSG_ID',
        recipients: ['5511000000000@lid']
    })
    assert.ok(captured?.protocolMessage)
    assert.equal(captured.protocolMessage?.type, proto.Message.ProtocolMessage.Type.REVOKE)
    assert.equal(captured.protocolMessage?.key?.id, 'MSG_ID')
    assert.equal(captured.protocolMessage?.key?.fromMe, true)
    assert.equal(captured.protocolMessage?.key?.remoteJid, 'status@broadcast')
})

test('status coordinator sendGroupStatus wraps content with audience and mention markers', async () => {
    const sends: Array<{ to: string; content: unknown; options?: unknown }> = []
    const coordinator = createStatusCoordinator({
        appStateMutations: createFakeAppStateMutations(),
        buildMessageContent: async () => ({ message: {} }),
        publishStatusMessage: async () => fakePublishResult('unused'),
        sendMessage: async (to, content, options) => {
            sends.push({ to, content, options })
            return fakePublishResult(sends.length === 1 ? 'group-status-1' : 'mention-1')
        }
    })

    const result = await coordinator.sendGroupStatus(
        '120363000000000000@g.us',
        { type: 'text', text: 'hello group', backgroundArgb: 0xff128c7e },
        {
            audience: { type: 'custom-list', name: 'Family', emoji: '🏠' },
            mentionedUsers: ['5511000000000@s.whatsapp.net', '5511000000000@s.whatsapp.net'],
            customNodes: [{ tag: 'meta', attrs: { caller: 'kept' } }]
        }
    )

    assert.equal(result.id, 'group-status-1')
    assert.equal(result.mentionFailures, undefined)
    assert.equal(sends.length, 2)
    const first = sends[0] as {
        to: string
        content: Proto.IMessage
        options: {
            customNodes: Array<{
                tag: string
                attrs: Record<string, string>
                content?: Array<{
                    tag: string
                    content?: Array<{ tag: string; attrs: Record<string, string> }>
                }>
            }>
        }
    }
    assert.equal(first.to, '120363000000000000@g.us')
    const inner = first.content.groupStatusMessageV2?.message
    assert.equal(inner?.extendedTextMessage?.text, 'hello group')
    assert.equal(inner?.extendedTextMessage?.contextInfo?.isGroupStatus, true)
    assert.equal(
        inner?.extendedTextMessage?.contextInfo?.statusAudienceMetadata?.listName,
        'Family'
    )
    assert.equal(first.options.customNodes.length, 1)
    assert.equal(first.options.customNodes[0].tag, 'meta')
    assert.deepEqual(first.options.customNodes[0].attrs, {
        caller: 'kept',
        is_group_status: 'true'
    })
    assert.deepEqual(first.options.customNodes[0].content, [
        {
            tag: 'mentioned_users',
            attrs: {},
            content: [{ tag: 'to', attrs: { jid: '5511000000000@s.whatsapp.net' } }]
        }
    ])
    const mention = sends[1] as { to: string; content: Proto.IMessage }
    assert.equal(mention.to, '5511000000000@s.whatsapp.net')
    assert.equal(
        mention.content.statusMentionMessage?.message?.protocolMessage?.key?.id,
        'group-status-1'
    )
    assert.equal(
        mention.content.statusMentionMessage?.message?.protocolMessage?.key?.remoteJid,
        '120363000000000000@g.us'
    )
})

test('status coordinator send reports mention failures without failing the status', async () => {
    const coordinator = createStatusCoordinator({
        appStateMutations: createFakeAppStateMutations(),
        buildMessageContent: async () => ({ message: { conversation: 'hi' } }),
        publishStatusMessage: async (input) => {
            assert.equal(
                input.message.extendedTextMessage?.contextInfo?.statusAudienceMetadata
                    ?.audienceType,
                proto.ContextInfo.StatusAudienceMetadata.AudienceType.CLOSE_FRIENDS
            )
            assert.equal(input.options?.customNodes?.[0]?.tag, 'meta')
            return fakePublishResult('status-mention-1')
        },
        sendMessage: async () => {
            throw new Error('mention nack')
        }
    })

    const result = await coordinator.send({
        content: 'hi',
        recipients: ['5511000000000@lid'],
        audience: { type: 'close-friends' },
        mentionedUsers: ['120363000000000000@g.us']
    })
    assert.equal(result.id, 'status-mention-1')
    assert.deepEqual(result.mentionFailures, [
        { jid: '120363000000000000@g.us', error: 'mention nack' }
    ])
})

test('status coordinator validates audience and mentioned users before publishing', async () => {
    let published = false
    const coordinator = createStatusCoordinator({
        appStateMutations: createFakeAppStateMutations(),
        buildMessageContent: async () => ({ message: {} }),
        publishStatusMessage: async () => {
            published = true
            return fakePublishResult('unused')
        },
        sendMessage: async () => fakePublishResult('unused')
    })

    await assert.rejects(
        coordinator.send({
            content: 'hi',
            recipients: ['5511000000000@lid'],
            audience: { type: 'custom-list', name: ' ', emoji: '🏠' }
        }),
        /requires a name and an emoji/
    )
    await assert.rejects(
        coordinator.sendGroupStatus('5511000000000@s.whatsapp.net', { type: 'text', text: 'hi' }),
        /requires a group jid/
    )
    await assert.rejects(
        coordinator.sendGroupStatus('120363000000000000@g.us', { type: 'text', text: '   ' }),
        /non-empty text/
    )
    await assert.rejects(
        coordinator.send({
            content: 'hi',
            recipients: ['5511000000000@lid'],
            mentionedUsers: ['status@broadcast']
        }),
        /requires user or group jids/
    )
    assert.equal(published, false)
})
