import assert from 'node:assert/strict'
import test from 'node:test'

import { parseWebpAnimation } from '@client/media'
import {
    addStickerExif,
    buildStickerExif,
    readStickerExif,
    stripStickerExif
} from '@media/sticker/exif'
import { concatBytes, TEXT_ENCODER } from '@util/bytes'

function fourcc(tag: string): Uint8Array {
    return TEXT_ENCODER.encode(tag)
}

function uint32LE(value: number): Uint8Array {
    const out = new Uint8Array(4)
    out[0] = value & 0xff
    out[1] = (value >>> 8) & 0xff
    out[2] = (value >>> 16) & 0xff
    out[3] = (value >>> 24) & 0xff
    return out
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
    return (
        (bytes[offset] |
            (bytes[offset + 1] << 8) |
            (bytes[offset + 2] << 16) |
            (bytes[offset + 3] << 24)) >>>
        0
    )
}

function makeChunk(tag: string, payload: Uint8Array): Uint8Array {
    const pad = payload.byteLength & 1 ? new Uint8Array([0]) : new Uint8Array(0)
    return concatBytes([fourcc(tag), uint32LE(payload.byteLength), payload, pad])
}

function makeWebp(chunks: readonly Uint8Array[]): Uint8Array {
    const body = concatBytes([fourcc('WEBP'), ...chunks])
    return concatBytes([fourcc('RIFF'), uint32LE(body.byteLength), body])
}

function makeVp8Payload(width: number, height: number, extraBytes = 4): Uint8Array {
    const out = new Uint8Array(10 + extraBytes)
    out[0] = 0x10
    out[3] = 0x9d
    out[4] = 0x01
    out[5] = 0x2a
    out[6] = width & 0xff
    out[7] = (width >>> 8) & 0x3f
    out[8] = height & 0xff
    out[9] = (height >>> 8) & 0x3f
    return out
}

function makeVp8lPayload(width: number, height: number, hasAlpha: boolean): Uint8Array {
    const bits =
        (((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14) | (hasAlpha ? 1 << 28 : 0)) >>> 0
    const out = new Uint8Array(9)
    out[0] = 0x2f
    out[1] = bits & 0xff
    out[2] = (bits >>> 8) & 0xff
    out[3] = (bits >>> 16) & 0xff
    out[4] = (bits >>> 24) & 0xff
    return out
}

function makeVp8xPayload(flags: number, width: number, height: number): Uint8Array {
    const out = new Uint8Array(10)
    out[0] = flags
    const w = width - 1
    const h = height - 1
    out[4] = w & 0xff
    out[5] = (w >>> 8) & 0xff
    out[6] = (w >>> 16) & 0xff
    out[7] = h & 0xff
    out[8] = (h >>> 8) & 0xff
    out[9] = (h >>> 16) & 0xff
    return out
}

function listChunkTags(webp: Uint8Array): string[] {
    const tags: string[] = []
    const end = 8 + readUint32LE(webp, 4)
    let offset = 12
    while (offset + 8 <= end) {
        const tag = String.fromCharCode(
            webp[offset],
            webp[offset + 1],
            webp[offset + 2],
            webp[offset + 3]
        )
        const size = readUint32LE(webp, offset + 4)
        tags.push(tag)
        offset += 8 + size + (size & 1)
    }
    return tags
}

test('buildStickerExif writes valid WhatsApp TIFF header and UTF-8 JSON length for emojis', () => {
    const exif = buildStickerExif({
        packId: 'zanliex.pack.1',
        packName: 'Zanliex Pack ✨',
        author: 'Akira',
        emojis: ['🔥', '💕'],
        androidAppStoreLink: 'https://play.google.com/store/apps/details?id=com.zanliex',
        iosAppStoreLink: 'https://apps.apple.com/app/id123456',
        isAiSticker: true
    })

    assert.equal(exif[0], 0x49)
    assert.equal(exif[1], 0x49)
    assert.equal(exif[2], 0x2a)
    assert.equal(exif[10], 0x41)
    assert.equal(exif[11], 0x57)

    const jsonLength = readUint32LE(exif, 14)
    const offset = readUint32LE(exif, 18)
    assert.equal(offset, 22)
    assert.equal(exif.byteLength, 22 + jsonLength)

    const parsed = JSON.parse(new TextDecoder().decode(exif.subarray(22))) as Record<
        string,
        unknown
    >
    assert.equal(parsed['sticker-pack-id'], 'zanliex.pack.1')
    assert.equal(parsed['sticker-pack-name'], 'Zanliex Pack ✨')
    assert.equal(parsed['sticker-pack-publisher'], 'Akira')
    assert.deepEqual(parsed.emojis, ['🔥', '💕'])
    assert.equal(parsed['is-ai-sticker'], 1)
})

test('addStickerExif upgrades simple VP8 WebP to VP8X with exact dimensions and round-trips', () => {
    const simpleVp8 = makeWebp([makeChunk('VP8 ', makeVp8Payload(512, 512, 3))])
    const snapshot = simpleVp8.slice()

    const result = addStickerExif(simpleVp8, {
        packId: 'pack-vp8',
        packName: 'Lossy Pack',
        author: 'Zanliex',
        emojis: ['😎']
    })

    assert.deepEqual(simpleVp8, snapshot)
    assert.equal(readUint32LE(result, 4), result.byteLength - 8)
    assert.deepEqual(listChunkTags(result), ['VP8X', 'VP8 ', 'EXIF'])

    assert.equal(result[20], 0x08)
    const canvasWidth = (result[24] | (result[25] << 8) | (result[26] << 16)) + 1
    const canvasHeight = (result[27] | (result[28] << 8) | (result[29] << 16)) + 1
    assert.equal(canvasWidth, 512)
    assert.equal(canvasHeight, 512)

    const parsed = readStickerExif(result)
    assert.ok(parsed)
    assert.equal(parsed.packId, 'pack-vp8')
    assert.equal(parsed.packName, 'Lossy Pack')
    assert.equal(parsed.author, 'Zanliex')
    assert.equal(parsed.publisher, 'Zanliex')
    assert.deepEqual(parsed.emojis, ['😎'])
})

test('addStickerExif upgrades VP8L WebP to VP8X and preserves lossless alpha flag', () => {
    const alphaVp8l = makeWebp([makeChunk('VP8L', makeVp8lPayload(320, 240, true))])
    const opaqueVp8l = makeWebp([makeChunk('VP8L', makeVp8lPayload(320, 240, false))])

    const withAlpha = addStickerExif(alphaVp8l, { packName: 'Alpha', publisher: 'Bot' })
    const withoutAlpha = addStickerExif(opaqueVp8l, { packName: 'Opaque', publisher: 'Bot' })

    assert.equal(withAlpha[20], 0x18)
    assert.equal(withoutAlpha[20], 0x08)
    assert.equal((withAlpha[24] | (withAlpha[25] << 8) | (withAlpha[26] << 16)) + 1, 320)
    assert.equal((withAlpha[27] | (withAlpha[28] << 8) | (withAlpha[29] << 16)) + 1, 240)
    assert.equal(readStickerExif(withAlpha)?.packName, 'Alpha')
    assert.equal(readStickerExif(withoutAlpha)?.publisher, 'Bot')
})

test('addStickerExif replaces existing EXIF, places it before XMP, and preserves animated firstFrameLength', () => {
    const oldExif = buildStickerExif({ packName: 'Old Pack', author: 'Old Author' })
    const animatedWebp = makeWebp([
        makeChunk('VP8X', makeVp8xPayload(0x02 | 0x04 | 0x08, 512, 512)),
        makeChunk('ANIM', new Uint8Array([0, 0, 0, 0, 0, 0])),
        makeChunk('ANMF', new Uint8Array(24).fill(1)),
        makeChunk('ANMF', new Uint8Array(20).fill(2)),
        makeChunk('EXIF', oldExif),
        makeChunk('XMP ', TEXT_ENCODER.encode('<xmp/>'))
    ])

    const beforeAnim = parseWebpAnimation(animatedWebp)
    assert.ok(beforeAnim)

    const updated = addStickerExif(animatedWebp, {
        packName: 'New Animated Pack',
        author: 'Zanliex',
        emojis: ['🚀']
    })

    assert.deepEqual(listChunkTags(updated), ['VP8X', 'ANIM', 'ANMF', 'ANMF', 'EXIF', 'XMP '])
    assert.equal(updated[20], 0x02 | 0x04 | 0x08)
    assert.deepEqual(parseWebpAnimation(updated), beforeAnim)

    const parsed = readStickerExif(updated)
    assert.equal(parsed?.packName, 'New Animated Pack')
    assert.equal(parsed?.author, 'Zanliex')
    assert.deepEqual(parsed?.emojis, ['🚀'])
})

test('addStickerExif pads odd-length EXIF chunks to 2-byte RIFF boundaries', () => {
    const vp8 = makeWebp([makeChunk('VP8 ', makeVp8Payload(128, 128))])
    const oddPack = addStickerExif(vp8, { packId: 'a', packName: 'x', author: 'y' })
    const evenPack = addStickerExif(vp8, { packId: 'ab', packName: 'x', author: 'y' })

    assert.equal(oddPack.byteLength % 2, 0)
    assert.equal(evenPack.byteLength % 2, 0)
    assert.equal(readUint32LE(oddPack, 4), oddPack.byteLength - 8)
    assert.equal(readUint32LE(evenPack, 4), evenPack.byteLength - 8)
    assert.equal(readStickerExif(oddPack)?.packId, 'a')
    assert.equal(readStickerExif(evenPack)?.packId, 'ab')
})

test('stripStickerExif removes EXIF chunk and clears VP8X EXIF flag', () => {
    const vp8 = makeWebp([makeChunk('VP8 ', makeVp8Payload(256, 256))])
    const tagged = addStickerExif(vp8, { packName: 'Temp', author: 'Bot' })
    assert.ok(readStickerExif(tagged))

    const stripped = stripStickerExif(tagged)
    assert.deepEqual(listChunkTags(stripped), ['VP8X', 'VP8 '])
    assert.equal(stripped[20] & 0x08, 0)
    assert.equal(readStickerExif(stripped), null)
})

test('readStickerExif returns null when EXIF is absent or non-WhatsApp and throws on invalid WebP', () => {
    const plain = makeWebp([makeChunk('VP8 ', makeVp8Payload(64, 64))])
    assert.equal(readStickerExif(plain), null)

    const nonWaExif = makeWebp([
        makeChunk('VP8X', makeVp8xPayload(0x08, 64, 64)),
        makeChunk('VP8 ', makeVp8Payload(64, 64)),
        makeChunk('EXIF', TEXT_ENCODER.encode('not-a-tiff'))
    ])
    assert.equal(readStickerExif(nonWaExif), null)

    assert.throws(() => addStickerExif(new Uint8Array([1, 2, 3]), {}), /invalid WebP/)
    assert.throws(
        () => readStickerExif(TEXT_ENCODER.encode('NOT_A_WEBP_HEADER_FILE')),
        /RIFF\/WEBP/
    )
})
