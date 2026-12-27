import assert from 'node:assert/strict'
import test from 'node:test'

import { WaMessageCoordinator } from '@client/coordinators/WaMessageCoordinator'
import type { WaMessageDispatchCoordinator } from '@client/coordinators/WaMessageDispatchCoordinator'
import type { WaSendMessageOptions } from '@client/types'
import { createNoopLogger } from '@infra/log/types'
import { MessageBuilder } from '@message/kinds/message-builder'
import type { WaMessagePublishResult, WaSendMessageContent } from '@message/types'
import { proto } from '@proto'

interface RecordedSend {
    readonly to: string
    readonly content: WaSendMessageContent
    readonly options: WaSendMessageOptions
}

function createAlbumCoordinatorHarness(resolvedLid?: string): {
    readonly coordinator: WaMessageCoordinator
    readonly sends: RecordedSend[]
} {
    const sends: RecordedSend[] = []
    let seq = 0

    const messageDispatch = {
        sendMessage: async (
            to: string,
            content: WaSendMessageContent,
            options: WaSendMessageOptions = {}
        ): Promise<WaMessagePublishResult> => {
            seq += 1
            sends.push({ to, content, options })
            return {
                id: `MSG-${seq}`,
                attempts: 1,
                ackNode: { tag: 'ack', attrs: { id: `MSG-${seq}` } },
                ack: { refreshLid: false }
            }
        },
        resolveAssociationChatJid: async (to: string): Promise<string> => resolvedLid ?? to
    } as unknown as WaMessageDispatchCoordinator

    const coordinator = new WaMessageCoordinator({
        messageDispatch,
        mediaTransfer: {} as never,
        mediaRetry: {} as never,
        mediaUploadOptions: {} as never,
        logger: createNoopLogger(),
        messageStore: {} as never,
        messageSecretStore: {} as never,
        trustedContactToken: {} as never,
        emitAddon: () => undefined,
        mexSocket: {} as never,
        peerDataOperation: {} as never,
        isGroupHistorySendEnabled: () => false,
        getAbPropNumber: () => 100,
        getOwnJids: () => []
    })

    return { coordinator, sends }
}

test('sendAlbum publishes parent albumMessage and associated children with LID', async () => {
    const { coordinator, sends } = createAlbumCoordinatorHarness('999888777@lid')
    const img = new Uint8Array([1, 2, 3])
    const vid = new Uint8Array([4, 5, 6])

    const res = await coordinator.sendAlbum(
        '6281234567890@s.whatsapp.net',
        [
            { type: 'image', media: img, mimetype: 'image/jpeg', caption: 'first' },
            { type: 'video', media: vid, mimetype: 'video/mp4', caption: 'second' }
        ],
        { delayMs: 0 }
    )

    assert.equal(res.parent.id, 'MSG-1')
    assert.equal(res.items.length, 2)
    assert.equal(res.expectedImageCount, 1)
    assert.equal(res.expectedVideoCount, 1)
    assert.equal(sends.length, 3)

    assert.deepEqual(sends[0].content, {
        albumMessage: {
            expectedImageCount: 1,
            expectedVideoCount: 1
        }
    })

    const child0 = sends[1].content as {
        readonly messageContextInfo?: { readonly messageAssociation?: unknown }
    }
    const child1 = sends[2].content as {
        readonly messageContextInfo?: { readonly messageAssociation?: unknown }
    }
    assert.deepEqual(child0.messageContextInfo?.messageAssociation, {
        associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM,
        parentMessageKey: { remoteJid: '999888777@lid', fromMe: true, id: 'MSG-1' },
        messageIndex: 0
    })
    assert.deepEqual(child1.messageContextInfo?.messageAssociation, {
        associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM,
        parentMessageKey: { remoteJid: '999888777@lid', fromMe: true, id: 'MSG-1' },
        messageIndex: 1
    })
})

test('sendAlbum rejects newsletter JIDs before publishing anything', async () => {
    const { coordinator, sends } = createAlbumCoordinatorHarness()

    await assert.rejects(
        () =>
            coordinator.sendAlbum('120363000000000@newsletter', [
                { type: 'image', media: new Uint8Array([1]), mimetype: 'image/jpeg' },
                { type: 'image', media: new Uint8Array([2]), mimetype: 'image/jpeg' }
            ]),
        /newsletter/
    )
    assert.equal(sends.length, 0)
})

test('sendList and sendBuilt dispatch valid protos through messageDispatch', async () => {
    const { coordinator, sends } = createAlbumCoordinatorHarness()

    await coordinator.sendList('6281234567890@s.whatsapp.net', {
        body: 'Pilih',
        buttonText: 'Menu',
        sections: [{ rows: [{ id: 'a', title: 'Alpha' }] }]
    })
    await coordinator.sendBuilt(
        '6281234567890@s.whatsapp.net',
        new MessageBuilder().body('Halo').quickReply('ok', 'OK')
    )

    assert.equal(sends.length, 2)
    assert.ok('listMessage' in (sends[0].content as Record<string, unknown>))
    assert.ok('interactiveMessage' in (sends[1].content as Record<string, unknown>))
})

test('sendAlbum validates item mimetype before publishing parent and sendList/sendBuilt reject newsletters', async () => {
    const { coordinator, sends } = createAlbumCoordinatorHarness()

    await assert.rejects(
        () =>
            coordinator.sendAlbum('6281234567890@s.whatsapp.net', [
                { type: 'image', media: new Uint8Array([1]), mimetype: 'image/jpeg' },
                { type: 'video', media: new Uint8Array([2]) }
            ]),
        /mimetype is required/
    )
    await assert.rejects(
        () =>
            coordinator.sendList('120363000000000@newsletter', {
                body: 'Pilih',
                buttonText: 'Menu',
                sections: [{ rows: [{ id: 'a', title: 'Alpha' }] }]
            }),
        /newsletter/
    )
    await assert.rejects(
        () =>
            coordinator.sendBuilt(
                '120363000000000@newsletter',
                new MessageBuilder().body('Halo').quickReply('ok', 'OK')
            ),
        /newsletter/
    )
    assert.equal(sends.length, 0)
})
