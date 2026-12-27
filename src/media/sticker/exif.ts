import { randomBytes } from 'node:crypto'

import { concatBytes, TEXT_DECODER, TEXT_ENCODER, toBytesView } from '@util/bytes'

const RIFF_HEADER_SIZE = 12
const CHUNK_HEADER_SIZE = 8
const VP8X_PAYLOAD_SIZE = 10
const VP8X_FLAG_ALPHA = 0x10
const VP8X_FLAG_EXIF = 0x08

const WA_EXIF_TAG = 0x5741
const WA_EXIF_HEADER_SIZE = 22
// Little-endian TIFF header with 1 IFD0 entry for WhatsApp's 0x5741 tag pointing to offset 22.
const WA_EXIF_HEADER_PREFIX = new Uint8Array([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00
])

const FOURCC_RIFF = 0x46464952
const FOURCC_WEBP = 0x50424557
const FOURCC_VP8 = 0x20385056
const FOURCC_VP8L = 0x4c385056
const FOURCC_VP8X = 0x58385056
const FOURCC_EXIF = 0x46495845
const FOURCC_XMP = 0x20504d58

export interface WaStickerExifMetadata {
    readonly packId?: string
    readonly packName?: string
    readonly author?: string
    readonly publisher?: string
    readonly emojis?: readonly string[]
    readonly androidAppStoreLink?: string
    readonly iosAppStoreLink?: string
    readonly isAvatarSticker?: boolean
    readonly isAiSticker?: boolean
    readonly extra?: Readonly<Record<string, unknown>>
}

export interface WaParsedStickerExif {
    readonly packId?: string
    readonly packName?: string
    readonly author?: string
    readonly publisher?: string
    readonly emojis: readonly string[]
    readonly androidAppStoreLink?: string
    readonly iosAppStoreLink?: string
    readonly isAvatarSticker?: boolean
    readonly isAiSticker?: boolean
    readonly raw: Readonly<Record<string, unknown>>
}

interface WebpChunk {
    readonly id: number
    readonly payload: Uint8Array
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
    return bytes[offset] | (bytes[offset + 1] << 8)
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
    return (bytes[offset] << 8) | bytes[offset + 1]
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

function readUint32BE(bytes: Uint8Array, offset: number): number {
    return (
        ((bytes[offset] << 24) |
            (bytes[offset + 1] << 16) |
            (bytes[offset + 2] << 8) |
            bytes[offset + 3]) >>>
        0
    )
}

function writeUint32LE(bytes: Uint8Array, offset: number, value: number): void {
    bytes[offset] = value & 0xff
    bytes[offset + 1] = (value >>> 8) & 0xff
    bytes[offset + 2] = (value >>> 16) & 0xff
    bytes[offset + 3] = (value >>> 24) & 0xff
}

function writeUint24LE(bytes: Uint8Array, offset: number, value: number): void {
    bytes[offset] = value & 0xff
    bytes[offset + 1] = (value >>> 8) & 0xff
    bytes[offset + 2] = (value >>> 16) & 0xff
}

function parseWebpChunks(input: Uint8Array): readonly WebpChunk[] {
    if (input.byteLength < RIFF_HEADER_SIZE + CHUNK_HEADER_SIZE) {
        throw new Error('invalid WebP buffer: too short')
    }
    if (readUint32LE(input, 0) !== FOURCC_RIFF || readUint32LE(input, 8) !== FOURCC_WEBP) {
        throw new Error('invalid WebP buffer: missing RIFF/WEBP header')
    }
    const declaredEnd = Math.min(input.byteLength, 8 + readUint32LE(input, 4))
    const chunks: WebpChunk[] = []
    let offset = RIFF_HEADER_SIZE

    while (offset + CHUNK_HEADER_SIZE <= declaredEnd) {
        const id = readUint32LE(input, offset)
        const size = readUint32LE(input, offset + 4)
        const dataStart = offset + CHUNK_HEADER_SIZE
        const dataEnd = dataStart + size
        if (dataEnd > input.byteLength) {
            throw new Error('invalid WebP buffer: chunk extends past end of buffer')
        }
        chunks.push({
            id,
            payload: input.subarray(dataStart, dataEnd)
        })
        offset = dataEnd + (size & 1)
    }

    if (chunks.length === 0) {
        throw new Error('invalid WebP buffer: no chunks found')
    }
    return chunks
}

function parseVp8Dimensions(payload: Uint8Array): {
    readonly width: number
    readonly height: number
} {
    if (payload.byteLength < 10) {
        throw new Error('invalid VP8 chunk: bitstream too short')
    }
    if ((payload[0] & 0x01) !== 0) {
        throw new Error('invalid VP8 chunk: expected keyframe')
    }
    if (payload[3] !== 0x9d || payload[4] !== 0x01 || payload[5] !== 0x2a) {
        throw new Error('invalid VP8 chunk: missing keyframe start code')
    }
    const width = readUint16LE(payload, 6) & 0x3fff
    const height = readUint16LE(payload, 8) & 0x3fff
    if (width === 0 || height === 0) {
        throw new Error('invalid VP8 chunk: zero dimensions')
    }
    return { width, height }
}

function parseVp8lHeader(payload: Uint8Array): {
    readonly width: number
    readonly height: number
    readonly hasAlpha: boolean
} {
    if (payload.byteLength < 5 || payload[0] !== 0x2f) {
        throw new Error('invalid VP8L chunk: missing lossless signature')
    }
    const bits = readUint32LE(payload, 1)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >>> 14) & 0x3fff) + 1
    const hasAlpha = ((bits >>> 28) & 1) === 1
    return { width, height, hasAlpha }
}

function buildVp8xPayload(flags: number, width: number, height: number): Uint8Array {
    const out = new Uint8Array(VP8X_PAYLOAD_SIZE)
    out[0] = flags & 0xff
    writeUint24LE(out, 4, width - 1)
    writeUint24LE(out, 7, height - 1)
    return out
}

function encodeWebpChunks(chunks: readonly WebpChunk[]): Uint8Array {
    let bodySize = 4
    for (let i = 0; i < chunks.length; i += 1) {
        const payloadLen = chunks[i].payload.byteLength
        bodySize += CHUNK_HEADER_SIZE + payloadLen + (payloadLen & 1)
    }

    const out = new Uint8Array(8 + bodySize)
    writeUint32LE(out, 0, FOURCC_RIFF)
    writeUint32LE(out, 4, bodySize)
    writeUint32LE(out, 8, FOURCC_WEBP)

    let offset = RIFF_HEADER_SIZE
    for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i]
        const payloadLen = chunk.payload.byteLength
        writeUint32LE(out, offset, chunk.id)
        writeUint32LE(out, offset + 4, payloadLen)
        out.set(chunk.payload, offset + CHUNK_HEADER_SIZE)
        offset += CHUNK_HEADER_SIZE + payloadLen + (payloadLen & 1)
    }

    return out
}

function defaultPackId(): string {
    return `com.zanliex.zapo.${randomBytes(8).toString('hex')}`
}

export function buildStickerExif(metadata: WaStickerExifMetadata = {}): Uint8Array {
    const publisher = metadata.author ?? metadata.publisher ?? ''
    const payload: Record<string, unknown> = {
        ...(metadata.extra ?? {}),
        'sticker-pack-id': metadata.packId ?? defaultPackId(),
        'sticker-pack-name': metadata.packName ?? '',
        'sticker-pack-publisher': publisher
    }
    if (metadata.emojis !== undefined) {
        payload.emojis = [...metadata.emojis]
    }
    if (metadata.androidAppStoreLink !== undefined) {
        payload['android-app-store-link'] = metadata.androidAppStoreLink
    }
    if (metadata.iosAppStoreLink !== undefined) {
        payload['ios-app-store-link'] = metadata.iosAppStoreLink
    }
    if (metadata.isAvatarSticker !== undefined) {
        payload['is-avatar-sticker'] = metadata.isAvatarSticker ? 1 : 0
    }
    if (metadata.isAiSticker !== undefined) {
        payload['is-ai-sticker'] = metadata.isAiSticker ? 1 : 0
    }

    const jsonBytes = TEXT_ENCODER.encode(JSON.stringify(payload))
    const header = new Uint8Array(WA_EXIF_HEADER_SIZE)
    header.set(WA_EXIF_HEADER_PREFIX, 0)
    writeUint32LE(header, 14, jsonBytes.byteLength)
    writeUint32LE(header, 18, WA_EXIF_HEADER_SIZE)
    return concatBytes([header, jsonBytes])
}

export function addStickerExif(
    webp: Uint8Array | ArrayBuffer,
    metadata: WaStickerExifMetadata = {}
): Uint8Array {
    const input = toBytesView(webp)
    const chunks = parseWebpChunks(input)
    const exifChunk: WebpChunk = {
        id: FOURCC_EXIF,
        payload: buildStickerExif(metadata)
    }

    const first = chunks[0]
    const outputChunks: WebpChunk[] = []

    if (first.id === FOURCC_VP8X) {
        if (first.payload.byteLength < VP8X_PAYLOAD_SIZE) {
            throw new Error('invalid VP8X chunk: payload shorter than 10 bytes')
        }
        const vp8xPayload = first.payload.slice()
        vp8xPayload[0] |= VP8X_FLAG_EXIF
        outputChunks.push({ id: FOURCC_VP8X, payload: vp8xPayload })

        let insertedExif = false
        for (let i = 1; i < chunks.length; i += 1) {
            const chunk = chunks[i]
            if (chunk.id === FOURCC_EXIF) {
                continue
            }
            if (!insertedExif && chunk.id === FOURCC_XMP) {
                outputChunks.push(exifChunk)
                insertedExif = true
            }
            outputChunks.push(chunk)
        }
        if (!insertedExif) {
            outputChunks.push(exifChunk)
        }
        return encodeWebpChunks(outputChunks)
    }

    if (first.id === FOURCC_VP8) {
        const { width, height } = parseVp8Dimensions(first.payload)
        outputChunks.push({
            id: FOURCC_VP8X,
            payload: buildVp8xPayload(VP8X_FLAG_EXIF, width, height)
        })
    } else if (first.id === FOURCC_VP8L) {
        const { width, height, hasAlpha } = parseVp8lHeader(first.payload)
        const flags = VP8X_FLAG_EXIF | (hasAlpha ? VP8X_FLAG_ALPHA : 0)
        outputChunks.push({
            id: FOURCC_VP8X,
            payload: buildVp8xPayload(flags, width, height)
        })
    } else {
        throw new Error('unsupported WebP chunk layout: expected VP8, VP8L, or VP8X')
    }

    for (let i = 0; i < chunks.length; i += 1) {
        if (chunks[i].id !== FOURCC_EXIF) {
            outputChunks.push(chunks[i])
        }
    }
    outputChunks.push(exifChunk)
    return encodeWebpChunks(outputChunks)
}

export function stripStickerExif(webp: Uint8Array | ArrayBuffer): Uint8Array {
    const input = toBytesView(webp)
    const chunks = parseWebpChunks(input)
    const outputChunks: WebpChunk[] = []

    for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i]
        if (chunk.id === FOURCC_EXIF) {
            continue
        }
        if (i === 0 && chunk.id === FOURCC_VP8X) {
            if (chunk.payload.byteLength < VP8X_PAYLOAD_SIZE) {
                throw new Error('invalid VP8X chunk: payload shorter than 10 bytes')
            }
            const vp8xPayload = chunk.payload.slice()
            vp8xPayload[0] &= ~VP8X_FLAG_EXIF
            outputChunks.push({ id: FOURCC_VP8X, payload: vp8xPayload })
            continue
        }
        outputChunks.push(chunk)
    }

    return encodeWebpChunks(outputChunks)
}

function extractWhatsAppExifJsonBytes(exifPayload: Uint8Array): Uint8Array | null {
    if (exifPayload.byteLength < 10) {
        return null
    }
    const isLittleEndian = exifPayload[0] === 0x49 && exifPayload[1] === 0x49
    const isBigEndian = exifPayload[0] === 0x4d && exifPayload[1] === 0x4d
    if (!isLittleEndian && !isBigEndian) {
        return null
    }
    const read16 = isLittleEndian ? readUint16LE : readUint16BE
    const read32 = isLittleEndian ? readUint32LE : readUint32BE
    if (read16(exifPayload, 2) !== 42) {
        return null
    }
    const ifdOffset = read32(exifPayload, 4)
    if (ifdOffset + 2 > exifPayload.byteLength) {
        return null
    }
    const entryCount = read16(exifPayload, ifdOffset)
    let cursor = ifdOffset + 2

    for (let i = 0; i < entryCount; i += 1) {
        if (cursor + 12 > exifPayload.byteLength) {
            return null
        }
        const tag = read16(exifPayload, cursor)
        const count = read32(exifPayload, cursor + 4)
        const valueOffset = read32(exifPayload, cursor + 8)
        if (tag === WA_EXIF_TAG) {
            if (valueOffset + count > exifPayload.byteLength) {
                return null
            }
            return exifPayload.subarray(valueOffset, valueOffset + count)
        }
        cursor += 12
    }
    return null
}

function toOptionalString(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined
}

function toOptionalFlag(value: unknown): boolean | undefined {
    if (typeof value === 'boolean') return value
    if (typeof value === 'number') return value !== 0
    return undefined
}

export function readStickerExif(webp: Uint8Array | ArrayBuffer): WaParsedStickerExif | null {
    const input = toBytesView(webp)
    const chunks = parseWebpChunks(input)
    let exifPayload: Uint8Array | undefined
    for (let i = 0; i < chunks.length; i += 1) {
        if (chunks[i].id === FOURCC_EXIF) {
            exifPayload = chunks[i].payload
            break
        }
    }
    if (!exifPayload) {
        return null
    }

    const jsonBytes = extractWhatsAppExifJsonBytes(exifPayload)
    if (!jsonBytes) {
        return null
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(TEXT_DECODER.decode(jsonBytes))
    } catch {
        return null
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null
    }

    const raw = parsed as Record<string, unknown>
    const publisher = toOptionalString(raw['sticker-pack-publisher'])
    const emojis = Array.isArray(raw.emojis)
        ? raw.emojis.filter((item): item is string => typeof item === 'string')
        : []

    return {
        packId: toOptionalString(raw['sticker-pack-id']),
        packName: toOptionalString(raw['sticker-pack-name']),
        author: publisher,
        publisher,
        emojis,
        androidAppStoreLink: toOptionalString(raw['android-app-store-link']),
        iosAppStoreLink: toOptionalString(raw['ios-app-store-link']),
        isAvatarSticker: toOptionalFlag(raw['is-avatar-sticker']),
        isAiSticker: toOptionalFlag(raw['is-ai-sticker']),
        raw
    }
}
