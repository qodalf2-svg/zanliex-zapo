import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { WaMessageCoordinator } from '@client/coordinators/WaMessageCoordinator'
import type { WaMessageDispatchCoordinator } from '@client/coordinators/WaMessageDispatchCoordinator'
import type { WaIncomingMessageEvent, WaSendMessageOptions } from '@client/types'
import { createNoopLogger } from '@infra/log/types'
import type { WaMediaTransferClient } from '@media/transfer/WaMediaTransferClient'
import type { WaMessagePublishResult, WaSendMessageContent } from '@message/types'

interface RecordedSend {
    readonly to: string
    readonly content: WaSendMessageContent
    readonly options: WaSendMessageOptions
}

function createSerializerCoordinatorHarness(downloadPayload: Uint8Array): {
    readonly coordinator: WaMessageCoordinator
    readonly sends: RecordedSend[]
    readonly downloadedPaths: string[]
} {
    const sends: RecordedSend[] = []
    const downloadedPaths: string[] = []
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
                id: `SER-${seq}`,
                attempts: 1,
                ackNode: { tag: 'ack', attrs: { id: `SER-${seq}` } },
                ack: { refreshLid: false }
            }
        }
    } as unknown as WaMessageDispatchCoordinator

    const mediaTransfer = {
        downloadAndDecryptStream: async (input: {
            readonly directPath?: string
            readonly mediaUrl?: string
        }): Promise<{ readonly plaintext: Readable }> => {
            downloadedPaths.push(input.directPath ?? input.mediaUrl ?? '')
            return { plaintext: Readable.from([downloadPayload]) }
        }
    } as unknown as WaMediaTransferClient

    const coordinator = new WaMessageCoordinator({
        messageDispatch,
        mediaTransfer,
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

    return { coordinator, sends, downloadedPaths }
}

test('serialize binds reply, send, react, revoke, and media download helpers', async (t) => {
    const payload = new Uint8Array([9, 8, 7, 6])
    const { coordinator, sends, downloadedPaths } = createSerializerCoordinatorHarness(payload)

    const event: WaIncomingMessageEvent = {
        rawNode: { tag: 'message', attrs: { id: 'IN-1', from: '120363000000000@g.us' } },
        key: {
            remoteJid: '120363000000000@g.us',
            id: 'IN-1',
            fromMe: false,
            participant: '6281234567890@s.whatsapp.net',
            isGroup: true,
            isBroadcast: false,
            isNewsletter: false,
            senderDevice: 0
        },
        pushName: 'Boss',
        message: {
            extendedTextMessage: {
                text: '.dl test',
                contextInfo: {
                    stanzaId: 'Q-99',
                    participant: '6289999999999@s.whatsapp.net',
                    quotedMessage: {
                        imageMessage: {
                            directPath: '/v/t62.7118-24/quoted-img',
                            mediaKey: new Uint8Array(32).fill(3),
                            mimetype: 'image/jpeg',
                            caption: 'quoted pic'
                        }
                    }
                }
            }
        }
    }

    const m = coordinator.serialize(event)
    assert.equal(m.command, 'dl')
    assert.deepEqual(m.args, ['test'])
    assert.ok(m.quoted)

    await m.reply('siap!')
    await m.send('tanpa quote')
    await m.react('⚡')
    await m.revoke()
    const bytes = await m.quoted.downloadBytes()

    assert.equal(sends.length, 4)
    assert.equal(sends[0].to, '120363000000000@g.us')
    assert.equal(sends[0].content, 'siap!')
    assert.equal(sends[0].options.quote, event)
    assert.equal(sends[1].content, 'tanpa quote')
    assert.equal(sends[1].options.quote, undefined)
    assert.deepEqual(sends[2].content, { type: 'reaction', emoji: '⚡', target: event })
    assert.deepEqual(sends[3].content, { type: 'revoke', target: event })
    assert.deepEqual(bytes, payload)
    assert.deepEqual(downloadedPaths, ['/v/t62.7118-24/quoted-img'])

    const dir = await mkdtemp(join(tmpdir(), 'zapo-bound-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const file = join(dir, 'image')
    await m.quoted.downloadToFile(file, { maxBytes: payload.length })
    assert.deepEqual(new Uint8Array(await readFile(file)), payload)
    const direct = coordinator.serialize({
        ...event,
        message: { imageMessage: { directPath: '/photo', mediaKey: new Uint8Array(32) } }
    })
    await assert.rejects(direct.downloadToFile(file, { maxBytes: 1 }), /maxBytes/)
    assert.deepEqual(downloadedPaths.slice(1), ['/v/t62.7118-24/quoted-img', '/photo'])
})
