import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { WaMessageCoordinator } from '@client/coordinators/WaMessageCoordinator'
import type { WaMessageDispatchCoordinator } from '@client/coordinators/WaMessageDispatchCoordinator'
import { buildMediaMessageContent, type WaMediaMessageOptions } from '@client/messaging/messages'
import type { WaSendMessageOptions } from '@client/types'
import { createNoopLogger } from '@infra/log/types'
import { WaMediaCrypto } from '@media/crypto/WaMediaCrypto'
import { readStickerExif } from '@media/sticker/exif'
import type { WaMediaTransferClient } from '@media/transfer/WaMediaTransferClient'
import type { WaMessagePublishResult, WaSendMessageContent } from '@message/types'
import { concatBytes, readAllBytes, TEXT_ENCODER } from '@util/bytes'
import { createServerClock } from '@util/clock'

function uint32LE(value: number): Uint8Array {
    return new Uint8Array([
        value & 0xff,
        (value >>> 8) & 0xff,
        (value >>> 16) & 0xff,
        (value >>> 24) & 0xff
    ])
}

function makeSimpleVp8Webp(width = 512, height = 512): Uint8Array {
    const vp8 = new Uint8Array(14)
    vp8[0] = 0x10
    vp8[3] = 0x9d
    vp8[4] = 0x01
    vp8[5] = 0x2a
    vp8[6] = width & 0xff
    vp8[7] = (width >>> 8) & 0x3f
    vp8[8] = height & 0xff
    vp8[9] = (height >>> 8) & 0x3f

    const chunk = concatBytes([TEXT_ENCODER.encode('VP8 '), uint32LE(vp8.byteLength), vp8])
    const body = concatBytes([TEXT_ENCODER.encode('WEBP'), chunk])
    return concatBytes([TEXT_ENCODER.encode('RIFF'), uint32LE(body.byteLength), body])
}

test('WaMessageCoordinator.sendSticker forwards EXIF shorthands, proto flags, and send options', async () => {
    const sends: {
        readonly to: string
        readonly content: WaSendMessageContent
        readonly options: WaSendMessageOptions
    }[] = []

    const messageDispatch = {
        sendMessage: async (
            to: string,
            content: WaSendMessageContent,
            options: WaSendMessageOptions = {}
        ): Promise<WaMessagePublishResult> => {
            sends.push({ to, content, options })
            return {
                id: 'STK-1',
                attempts: 1,
                ackNode: { tag: 'ack', attrs: { id: 'STK-1' } },
                ack: { refreshLid: false }
            }
        }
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

    const webp = makeSimpleVp8Webp()
    await coordinator.sendSticker('628123456789@s.whatsapp.net', webp, {
        packName: 'Zanliex',
        author: 'Akira',
        emojis: ['✨'],
        isAnimated: true,
        isAiSticker: true,
        ephemeralExpiration: 86_400
    })

    assert.equal(sends.length, 1)
    assert.equal(sends[0].to, '628123456789@s.whatsapp.net')
    assert.deepEqual(sends[0].options, { ephemeralExpiration: 86_400 })
    assert.deepEqual(sends[0].content, {
        type: 'sticker',
        media: webp,
        exif: {
            packName: 'Zanliex',
            author: 'Akira',
            emojis: ['✨'],
            isAiSticker: true
        },
        isAnimated: true,
        isAiSticker: true
    })

    await coordinator.sendSticker('628123456789@s.whatsapp.net', webp)
    assert.deepEqual(sends[1].content, {
        type: 'sticker',
        media: webp
    })
})

test('buildMediaMessageContent injects EXIF before upload for Uint8Array, Readable, and file path without leaking exif onto proto', async () => {
    const uploadedCiphertexts: Uint8Array[] = []
    const mediaTransfer = {
        uploadStream: async (input: { readonly body: Readable | Uint8Array }) => {
            const encrypted =
                input.body instanceof Uint8Array ? input.body : await readAllBytes(input.body)
            uploadedCiphertexts.push(encrypted)
            return {
                status: 200,
                body: TEXT_ENCODER.encode(
                    JSON.stringify({
                        url: 'https://mmg.whatsapp.net/o1/v/stk',
                        direct_path: '/o1/v/stk',
                        size: encrypted.byteLength
                    })
                )
            }
        },
        readResponseBytes: async (response: { readonly body: Uint8Array }) => response.body
    } as unknown as WaMediaTransferClient

    const options: WaMediaMessageOptions = {
        logger: createNoopLogger(),
        mediaTransfer,
        queryWithContext: async () => ({ tag: 'iq', attrs: { type: 'result' } }),
        getMediaConnCache: () => ({
            auth: 'token',
            ttlSeconds: 3600,
            expiresAtMs: Date.now() + 3_600_000,
            hosts: [{ hostname: 'mmg.whatsapp.net', type: 'primary' }]
        }),
        setMediaConnCache: () => undefined,
        serverClock: createServerClock(() => 0)
    }

    async function decryptUploaded(
        built: Awaited<ReturnType<typeof buildMediaMessageContent>>,
        index: number
    ): Promise<Uint8Array> {
        const sticker = built.message.stickerMessage
        assert.ok(sticker?.mediaKey)
        const decrypted = await WaMediaCrypto.decryptBytes(
            'sticker',
            sticker.mediaKey,
            uploadedCiphertexts[index],
            sticker.fileSha256 ?? undefined,
            sticker.fileEncSha256 ?? undefined
        )
        return decrypted.plaintext
    }

    const rawWebp = makeSimpleVp8Webp()
    const builtBytes = await buildMediaMessageContent(options, {
        type: 'sticker',
        media: rawWebp,
        exif: { packId: 'p1', packName: 'Pack Bytes', author: 'Akira', emojis: ['🔥'] }
    })

    assert.ok(builtBytes.message.stickerMessage)
    assert.equal('exif' in builtBytes.message.stickerMessage, false)
    const decryptedBytes = await decryptUploaded(builtBytes, 0)
    assert.equal(readStickerExif(decryptedBytes)?.packName, 'Pack Bytes')
    assert.equal(readStickerExif(decryptedBytes)?.author, 'Akira')
    assert.deepEqual(readStickerExif(decryptedBytes)?.emojis, ['🔥'])

    const builtStream = await buildMediaMessageContent(options, {
        type: 'sticker',
        media: Readable.from([rawWebp]),
        exif: { packName: 'Pack Stream', author: 'Bot' }
    })
    assert.ok(builtStream.message.stickerMessage)
    const decryptedStream = await decryptUploaded(builtStream, 1)
    assert.equal(readStickerExif(decryptedStream)?.packName, 'Pack Stream')

    const dir = await mkdtemp(join(tmpdir(), 'zapo-stk-exif-'))
    try {
        const filePath = join(dir, 'sample.webp')
        await writeFile(filePath, rawWebp)
        const builtFile = await buildMediaMessageContent(options, {
            type: 'sticker',
            media: filePath,
            exif: { packName: 'Pack File', author: 'Zanliex' }
        })
        const decryptedFile = await decryptUploaded(builtFile, 2)
        assert.equal(readStickerExif(decryptedFile)?.packName, 'Pack File')
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
})
