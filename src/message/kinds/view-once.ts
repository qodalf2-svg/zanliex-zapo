import { isViewOnceMessage, unwrapMessage } from '@message/encode/content'
import type { WaSendMediaMessage } from '@message/types'
import type { Proto } from '@proto'
import { longToNumber } from '@util/primitives'

export type WaViewOnceMediaKind = 'image' | 'video' | 'audio' | 'ptv' | 'document' | 'sticker'

export type WaViewOnceSource =
    | Proto.IMessage
    | { readonly message?: Proto.IMessage | null }
    | null
    | undefined

export interface WaExtractViewOnceOptions {
    readonly includeQuoted?: boolean
}

export interface WaViewOncePayload {
    readonly kind: WaViewOnceMediaKind
    readonly message: Proto.IMessage
    readonly caption?: string
    readonly mimetype?: string
    readonly fileName?: string
    readonly fileLength?: number
    readonly seconds?: number
    readonly ptt?: boolean
    readonly gifPlayback?: boolean
    readonly isAnimated?: boolean
    readonly isLottie?: boolean
    readonly isQuoted: boolean
    readonly quotedStanzaId?: string
    readonly quotedParticipant?: string
}

export interface WaReadViewOnceResult extends WaViewOncePayload {
    readonly bytes: Uint8Array
}

interface ContextInfoCarrier {
    readonly contextInfo?: Proto.IContextInfo | null
}

function unwrapSourceMessage(source: WaViewOnceSource): Proto.IMessage | null {
    if (!source || typeof source !== 'object') {
        return null
    }
    const root: Proto.IMessage | null | undefined =
        'message' in source ? source.message : (source as Proto.IMessage)
    return root ?? null
}

function findContextInfo(message: Proto.IMessage): Proto.IContextInfo | null {
    const inner = unwrapMessage(message)
    for (const key of Object.keys(inner)) {
        const value = (inner as Record<string, unknown>)[key]
        if (
            value &&
            typeof value === 'object' &&
            !Array.isArray(value) &&
            !(value instanceof Uint8Array)
        ) {
            const ctx = (value as ContextInfoCarrier).contextInfo
            if (ctx) {
                return ctx
            }
        }
    }
    return null
}

function extractMediaFromViewOnce(
    root: Proto.IMessage,
    meta: {
        readonly isQuoted: boolean
        readonly quotedStanzaId?: string
        readonly quotedParticipant?: string
    }
): WaViewOncePayload | null {
    if (!isViewOnceMessage(root)) {
        return null
    }
    const inner = unwrapMessage(root)
    const quotedMeta = {
        isQuoted: meta.isQuoted,
        ...(meta.quotedStanzaId ? { quotedStanzaId: meta.quotedStanzaId } : {}),
        ...(meta.quotedParticipant ? { quotedParticipant: meta.quotedParticipant } : {})
    }

    if (inner.imageMessage) {
        const media = inner.imageMessage
        const fileLength = longToNumber(media.fileLength)
        return {
            kind: 'image',
            message: { imageMessage: { ...media, viewOnce: false } },
            ...(media.caption ? { caption: media.caption } : {}),
            ...(media.mimetype ? { mimetype: media.mimetype } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...quotedMeta
        }
    }

    if (inner.videoMessage) {
        const media = inner.videoMessage
        const fileLength = longToNumber(media.fileLength)
        return {
            kind: 'video',
            message: { videoMessage: { ...media, viewOnce: false } },
            ...(media.caption ? { caption: media.caption } : {}),
            ...(media.mimetype ? { mimetype: media.mimetype } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof media.seconds === 'number' ? { seconds: media.seconds } : {}),
            ...(typeof media.gifPlayback === 'boolean' ? { gifPlayback: media.gifPlayback } : {}),
            ...quotedMeta
        }
    }

    if (inner.ptvMessage) {
        const media = inner.ptvMessage
        const fileLength = longToNumber(media.fileLength)
        return {
            kind: 'ptv',
            message: { ptvMessage: { ...media, viewOnce: false } },
            ...(media.caption ? { caption: media.caption } : {}),
            ...(media.mimetype ? { mimetype: media.mimetype } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof media.seconds === 'number' ? { seconds: media.seconds } : {}),
            ...quotedMeta
        }
    }

    if (inner.audioMessage) {
        const media = inner.audioMessage
        const fileLength = longToNumber(media.fileLength)
        return {
            kind: 'audio',
            message: { audioMessage: { ...media, viewOnce: false } },
            ...(media.mimetype ? { mimetype: media.mimetype } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof media.seconds === 'number' ? { seconds: media.seconds } : {}),
            ...(typeof media.ptt === 'boolean' ? { ptt: media.ptt } : {}),
            ...quotedMeta
        }
    }

    if (inner.documentMessage) {
        const media = inner.documentMessage
        const fileLength = longToNumber(media.fileLength)
        const fileName = media.fileName ?? media.title ?? undefined
        return {
            kind: 'document',
            message: { documentMessage: { ...media } },
            ...(media.caption ? { caption: media.caption } : {}),
            ...(media.mimetype ? { mimetype: media.mimetype } : {}),
            ...(fileName ? { fileName } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...quotedMeta
        }
    }

    if (inner.stickerMessage) {
        const media = inner.stickerMessage
        const fileLength = longToNumber(media.fileLength)
        return {
            kind: 'sticker',
            message: { stickerMessage: { ...media } },
            ...(media.mimetype ? { mimetype: media.mimetype } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof media.isAnimated === 'boolean' ? { isAnimated: media.isAnimated } : {}),
            ...(typeof media.isLottie === 'boolean' ? { isLottie: media.isLottie } : {}),
            ...quotedMeta
        }
    }

    return null
}

export function extractViewOnce(
    source: WaViewOnceSource,
    options: WaExtractViewOnceOptions = {}
): WaViewOncePayload | null {
    const root = unwrapSourceMessage(source)
    if (!root) {
        return null
    }

    const direct = extractMediaFromViewOnce(root, { isQuoted: false })
    if (direct) {
        return direct
    }

    if (options.includeQuoted === false) {
        return null
    }

    const ctx = findContextInfo(root)
    if (!ctx?.quotedMessage) {
        return null
    }

    return extractMediaFromViewOnce(ctx.quotedMessage, {
        isQuoted: true,
        quotedStanzaId: ctx.stanzaId ?? undefined,
        quotedParticipant: ctx.participant ?? undefined
    })
}

export function buildViewOnceRepostContent(
    payload: WaViewOncePayload,
    bytes: Uint8Array,
    captionOverride?: string
): WaSendMediaMessage {
    const caption = captionOverride !== undefined ? captionOverride : payload.caption
    if (payload.kind === 'image') {
        return {
            type: 'image',
            media: bytes,
            ...(payload.mimetype ? { mimetype: payload.mimetype } : {}),
            ...(caption ? { caption } : {})
        }
    }
    if (payload.kind === 'video') {
        return {
            type: 'video',
            media: bytes,
            ...(payload.mimetype ? { mimetype: payload.mimetype } : {}),
            ...(caption ? { caption } : {}),
            ...(payload.seconds !== undefined ? { seconds: payload.seconds } : {})
        }
    }
    if (payload.kind === 'ptv') {
        return {
            type: 'ptv',
            media: bytes,
            ...(payload.mimetype ? { mimetype: payload.mimetype } : {}),
            ...(payload.seconds !== undefined ? { seconds: payload.seconds } : {})
        }
    }
    if (payload.kind === 'document') {
        return {
            type: 'document',
            media: bytes,
            ...(payload.mimetype ? { mimetype: payload.mimetype } : {}),
            ...(payload.fileName ? { fileName: payload.fileName } : {}),
            ...(caption ? { caption } : {})
        }
    }
    if (payload.kind === 'sticker') {
        return {
            type: 'sticker',
            media: bytes,
            ...(payload.mimetype ? { mimetype: payload.mimetype } : {}),
            ...(payload.isAnimated !== undefined ? { isAnimated: payload.isAnimated } : {})
        }
    }
    return {
        type: 'audio',
        media: bytes,
        ...(payload.mimetype ? { mimetype: payload.mimetype } : {}),
        ...(payload.seconds !== undefined ? { seconds: payload.seconds } : {}),
        ...(payload.ptt !== undefined ? { ptt: payload.ptt } : {})
    }
}
