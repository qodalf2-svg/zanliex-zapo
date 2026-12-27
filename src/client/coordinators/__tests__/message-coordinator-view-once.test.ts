import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'

import { WaMessageCoordinator } from '@client/coordinators/WaMessageCoordinator'
import type { WaMessageDispatchCoordinator } from '@client/coordinators/WaMessageDispatchCoordinator'
import type { WaSendMessageOptions } from '@client/types'
import { createNoopLogger } from '@infra/log/types'
import type { WaMediaTransferClient } from '@media/transfer/WaMediaTransferClient'
import type { WaMessagePublishResult, WaSendMessageContent } from '@message/types'
import type { Proto } from '@proto'

interface RecordedSend {
    readonly to: string
    readonly content: WaSendMessageContent
    readonly options: WaSendMessageOptions
}

function createViewOnceCoordinatorHarness(downloadBytesPayload: Uint8Array): {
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
                id: `RVO-${seq}`,
                attempts: 1,
                ackNode: { tag: 'ack', attrs: { id: `RVO-${seq}` } },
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
            return { plaintext: Readable.from([downloadBytesPayload]) }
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

test('readViewOnce unwraps quoted viewOnceMessageV2Extension audio and downloads decrypted bytes', async () => {
    const expected = new Uint8Array([10, 20, 30, 40])
    const { coordinator, downloadedPaths } = createViewOnceCoordinatorHarness(expected)

    const quotedVoAudio: Proto.IMessage = {
        extendedTextMessage: {
            text: '.rvo',
            contextInfo: {
                stanzaId: 'VO-VN-1',
                participant: '6281111111111@s.whatsapp.net',
                quotedMessage: {
                    viewOnceMessageV2Extension: {
                        message: {
                            audioMessage: {
                                directPath: '/v/t62.7117-24/vn-secret',
                                mediaKey: new Uint8Array(32).fill(7),
                                mimetype: 'audio/ogg; codecs=opus',
                                ptt: true,
                                seconds: 6,
                                viewOnce: true
                            }
                        }
                    }
                }
            }
        }
    }

    const result = await coordinator.readViewOnce(quotedVoAudio)
    assert.equal(result.kind, 'audio')
    assert.equal(result.isQuoted, true)
    assert.equal(result.quotedStanzaId, 'VO-VN-1')
    assert.equal(result.ptt, true)
    assert.deepEqual(result.bytes, expected)
    assert.deepEqual(downloadedPaths, ['/v/t62.7117-24/vn-secret'])
})

test('readViewOnce throws for non-view-once messages', async () => {
    const { coordinator } = createViewOnceCoordinatorHarness(new Uint8Array([1]))

    await assert.rejects(
        () => coordinator.readViewOnce({ conversation: 'not view once' }),
        /view-once/
    )
})

test('forwardViewOnce downloads view-once image and resends without viewOnce flag', async () => {
    const expected = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    const { coordinator, sends } = createViewOnceCoordinatorHarness(expected)

    const voImage: Proto.IMessage = {
        viewOnceMessageV2: {
            message: {
                imageMessage: {
                    directPath: '/v/t62.7118-24/photo-secret',
                    mediaKey: new Uint8Array(32).fill(9),
                    mimetype: 'image/jpeg',
                    caption: 'rahasia',
                    viewOnce: true
                }
            }
        }
    }

    const pub = await coordinator.forwardViewOnce('6281234567890@s.whatsapp.net', voImage, {
        caption: 'rvo terbuka'
    })

    assert.equal(pub.id, 'RVO-1')
    assert.equal(sends.length, 1)
    assert.equal(sends[0].to, '6281234567890@s.whatsapp.net')
    assert.deepEqual(sends[0].content, {
        type: 'image',
        media: expected,
        mimetype: 'image/jpeg',
        caption: 'rvo terbuka'
    })
    assert.equal(sends[0].options.viewOnce, undefined)
})
