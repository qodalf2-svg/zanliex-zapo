import { randomBytes } from 'node:crypto'
import type { Readable } from 'node:stream'

import { downloadMediaMessage as zapoDownloadMediaMessage } from '@client/media'
import type { WaDownloadMediaOptions } from '@client/types'
import { WaMediaTransferClient } from '@media/transfer/WaMediaTransferClient'
import type { MediaCryptoType } from '@media/types'
import { proto, type Proto } from '@proto'
import type {
    DownloadableMessage,
    WaMediaUploadFunction,
    WAMessage,
    WaSocketMediaInput,
    WaSocketMediaType
} from '@socket/types'
import { readAllBytes } from '@util/bytes'
import { longToNumber } from '@util/primitives'

const IGNORED_CONTENT_KEYS = new Set([
    'senderKeyDistributionMessage',
    'messageContextInfo',
    'deviceSentMessage'
])

export function getContentType(
    content: Proto.IMessage | null | undefined
): keyof Proto.IMessage | undefined {
    if (!content) return undefined
    const keys = Object.keys(content) as (keyof Proto.IMessage)[]
    for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i]
        if (
            (key === 'conversation' ||
                key.endsWith('Message') ||
                key.endsWith('V2') ||
                key.endsWith('V3')) &&
            !IGNORED_CONTENT_KEYS.has(key) &&
            content[key] !== undefined &&
            content[key] !== null
        ) {
            return key
        }
    }
    return undefined
}

export function normalizeMessageContent(
    content: Proto.IMessage | null | undefined
): Proto.IMessage | undefined {
    if (!content) return undefined
    let current: Proto.IMessage | null | undefined = content
    for (let i = 0; i < 6 && current; i += 1) {
        const inner: Proto.IMessage | null | undefined =
            current.ephemeralMessage?.message ??
            current.viewOnceMessage?.message ??
            current.viewOnceMessageV2?.message ??
            current.viewOnceMessageV2Extension?.message ??
            current.documentWithCaptionMessage?.message ??
            current.editedMessage?.message?.protocolMessage?.editedMessage ??
            current.deviceSentMessage?.message
        if (!inner) break
        current = inner
    }
    return current ?? undefined
}

export function extractMessageContent(
    content: Proto.IMessage | null | undefined
): Proto.IMessage | undefined {
    const normalized = normalizeMessageContent(content)
    if (!normalized) return undefined
    if (normalized.templateMessage) {
        return (
            normalized.templateMessage.hydratedFourRowTemplate ??
            normalized.templateMessage.hydratedTemplate ??
            normalized.templateMessage.fourRowTemplate ??
            normalized
        )
    }
    return normalized
}

export function generateMessageID(): string {
    return `3EB0${randomBytes(9).toString('hex').toUpperCase()}`
}

export function generateMessageIDV2(userId?: string): string {
    const suffix = userId ? userId.slice(0, 4).replace(/[^a-zA-Z0-9]/g, '') : ''
    return `3EB0${suffix.toUpperCase()}${randomBytes(8).toString('hex').toUpperCase()}`
}

function mapMediaCryptoType(type: WaSocketMediaType): MediaCryptoType {
    switch (type) {
        case 'image':
        case 'thumbnail-link':
        case 'product-catalog-image':
            return 'image'
        case 'video':
        case 'gif':
            return 'video'
        case 'ptv':
            return 'ptv'
        case 'audio':
            return 'audio'
        case 'sticker':
            return 'sticker'
        case 'document':
        default:
            return 'document'
    }
}

export async function downloadContentFromMessage(
    media: DownloadableMessage,
    type: WaSocketMediaType,
    options: WaDownloadMediaOptions & { readonly transfer?: WaMediaTransferClient } = {}
): Promise<Readable> {
    if (!media || (!media.directPath && !media.url)) {
        throw new Error('media message is missing directPath and url')
    }
    const transfer = options.transfer ?? new WaMediaTransferClient()
    if (media.mediaKey && media.mediaKey.byteLength > 0) {
        const { plaintext } = await transfer.downloadAndDecryptStream({
            directPath: media.directPath ?? undefined,
            url: media.directPath ? undefined : (media.url ?? undefined),
            mediaType: mapMediaCryptoType(type),
            mediaKey: media.mediaKey,
            fileSha256: media.fileSha256 ?? undefined,
            fileEncSha256: media.fileEncSha256 ?? undefined,
            timeoutMs: options.timeoutMs,
            signal: options.signal,
            maxBytes: options.maxBytes
        })
        return plaintext
    }
    const response = await transfer.downloadStream({
        directPath: media.directPath ?? undefined,
        url: media.directPath ? undefined : (media.url ?? undefined),
        timeoutMs: options.timeoutMs,
        signal: options.signal,
        maxBytes: options.maxBytes
    })
    if (!response.ok || !response.body) {
        response.body?.destroy()
        throw new Error(`media download failed with status ${response.status}`)
    }
    return response.body
}

export async function downloadMediaMessage(
    message: WAMessage | Proto.IMessage,
    type: 'buffer',
    options?: WaDownloadMediaOptions & { readonly transfer?: WaMediaTransferClient }
): Promise<Buffer>
export async function downloadMediaMessage(
    message: WAMessage | Proto.IMessage,
    type: 'stream',
    options?: WaDownloadMediaOptions & { readonly transfer?: WaMediaTransferClient }
): Promise<Readable>
export async function downloadMediaMessage(
    message: WAMessage | Proto.IMessage,
    type: 'buffer' | 'stream' = 'buffer',
    options: WaDownloadMediaOptions & { readonly transfer?: WaMediaTransferClient } = {}
): Promise<Buffer | Readable> {
    const rawMessage: Proto.IMessage | null | undefined =
        'key' in message ? message.message : message
    const normalized = normalizeMessageContent(rawMessage)
    if (!normalized) {
        throw new Error('message has no downloadable media')
    }
    const stream = await zapoDownloadMediaMessage(normalized, options)
    if (type === 'stream') {
        return stream
    }
    const bytes = await readAllBytes(stream, { maxBytes: options.maxBytes })
    return Buffer.from(bytes)
}

export function generateWAMessageFromContent(
    jid: string,
    message: Proto.IMessage,
    options: {
        readonly userJid?: string
        readonly messageId?: string
        readonly timestamp?: Date
        readonly quoted?: WAMessage
    } = {}
): WAMessage {
    const timestamp = options.timestamp ?? new Date()
    const messageTimestamp = Math.floor(timestamp.getTime() / 1000)
    const id = options.messageId ?? generateMessageIDV2(options.userJid)
    const encoded = proto.Message.decode(proto.Message.encode(message).finish())
    return {
        key: {
            remoteJid: jid,
            fromMe: true,
            id
        },
        message: encoded,
        messageTimestamp,
        status: proto.WebMessageInfo.Status.PENDING
    }
}

export async function resolveSocketMediaInput(
    input: WaSocketMediaInput
): Promise<Uint8Array | Readable | string> {
    if (input instanceof Uint8Array) {
        return input
    }
    if (input instanceof ArrayBuffer) {
        return new Uint8Array(input)
    }
    if (typeof input === 'string') {
        if (/^https?:\/\//i.test(input)) {
            const response = await fetch(input)
            if (!response.ok) {
                throw new Error(`failed to fetch media url (${response.status}): ${input}`)
            }
            return new Uint8Array(await response.arrayBuffer())
        }
        return input
    }
    if (typeof input === 'object' && input !== null) {
        if ('url' in input && input.url !== undefined) {
            const urlStr = input.url instanceof URL ? input.url.toString() : input.url
            if (/^https?:\/\//i.test(urlStr)) {
                const response = await fetch(urlStr)
                if (!response.ok) {
                    throw new Error(`failed to fetch media url (${response.status}): ${urlStr}`)
                }
                return new Uint8Array(await response.arrayBuffer())
            }
            return urlStr
        }
        if ('stream' in input && input.stream !== undefined) {
            return input.stream
        }
    }
    return input as Readable
}

export async function prepareWAMessageMedia(
    message: {
        readonly image?: WaSocketMediaInput
        readonly video?: WaSocketMediaInput
        readonly audio?: WaSocketMediaInput
        readonly document?: WaSocketMediaInput
        readonly sticker?: WaSocketMediaInput
        readonly mimetype?: string
        readonly fileName?: string
        readonly caption?: string
        readonly ptt?: boolean
        readonly gifPlayback?: boolean
        readonly seconds?: number
    },
    options: {
        readonly upload: WaMediaUploadFunction
        readonly mediaTypeOverride?: WaSocketMediaType
    }
): Promise<Proto.IMessage> {
    const entries: readonly (readonly [
        'image' | 'video' | 'audio' | 'document' | 'sticker',
        string
    ])[] = [
        ['image', 'image/jpeg'],
        ['video', 'video/mp4'],
        ['audio', 'audio/mpeg'],
        ['document', 'application/octet-stream'],
        ['sticker', 'image/webp']
    ]

    for (const [kind, defaultMime] of entries) {
        const media = message[kind]
        if (media === undefined) continue
        const resolved = await resolveSocketMediaInput(media)
        const mimetype = message.mimetype ?? defaultMime
        const uploaded = await options.upload(resolved, {
            mediaType: options.mediaTypeOverride ?? kind,
            mimetype
        })
        const common = {
            url: uploaded.mediaUrl,
            directPath: uploaded.directPath,
            mimetype,
            mediaKeyTimestamp: uploaded.ts ?? Math.floor(Date.now() / 1000)
        }
        if (kind === 'image') {
            return { imageMessage: { ...common, caption: message.caption } }
        }
        if (kind === 'video') {
            return {
                videoMessage: {
                    ...common,
                    caption: message.caption,
                    gifPlayback: message.gifPlayback,
                    seconds: message.seconds
                }
            }
        }
        if (kind === 'audio') {
            return {
                audioMessage: {
                    ...common,
                    ptt: message.ptt,
                    seconds: message.seconds
                }
            }
        }
        if (kind === 'sticker') {
            return { stickerMessage: common }
        }
        return {
            documentMessage: {
                ...common,
                fileName: message.fileName,
                caption: message.caption
            }
        }
    }

    throw new Error('prepareWAMessageMedia requires image, video, audio, document, or sticker')
}

export function extractTimestampSeconds(
    ts: number | { toNumber(): number } | null | undefined
): number {
    return longToNumber(ts)
}

export const BufferJSON = {
    replacer: (_k: string, value: unknown): unknown => {
        if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
            return { type: 'Buffer', data: Buffer.from(value).toString('base64') }
        }
        if (
            typeof value === 'object' &&
            value !== null &&
            (value as { type?: unknown }).type === 'Buffer'
        ) {
            const rawData = (value as { data?: unknown }).data
            if (typeof rawData === 'string') {
                return { type: 'Buffer', data: rawData }
            }
            if (Array.isArray(rawData)) {
                return { type: 'Buffer', data: Buffer.from(rawData).toString('base64') }
            }
        }
        return value
    },
    reviver: (_k: string, value: unknown): unknown => {
        if (typeof value === 'object' && value !== null) {
            const rec = value as {
                buffer?: unknown
                type?: unknown
                data?: unknown
                value?: unknown
            }
            if (rec.buffer === true || rec.type === 'Buffer') {
                const val = rec.data ?? rec.value
                if (typeof val === 'string') return Buffer.from(val, 'base64')
                if (Array.isArray(val)) return Buffer.from(val)
            }
        }
        return value
    }
}
