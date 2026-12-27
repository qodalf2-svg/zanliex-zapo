import { isViewOnceMessage, unwrapMessage } from '@message/encode/content'
import {
    extractInteractiveResponse,
    type WaInteractiveResponse
} from '@message/kinds/interactive-response'
import type { WaMessageKey } from '@message/types'
import type { Proto } from '@proto'
import { longToNumber } from '@util/primitives'

export type WaSerializedMessageKind =
    | 'text'
    | 'image'
    | 'video'
    | 'audio'
    | 'ptv'
    | 'sticker'
    | 'document'
    | 'contact'
    | 'location'
    | 'live_location'
    | 'poll'
    | 'reaction'
    | 'interactive_response'
    | 'protocol'
    | 'unknown'

export type WaSerializedMediaKind = 'image' | 'video' | 'audio' | 'ptv' | 'sticker' | 'document'

export interface WaSerializedMediaInfo {
    readonly kind: WaSerializedMediaKind
    readonly mimetype?: string
    readonly caption?: string
    readonly fileName?: string
    readonly fileLength?: number
    readonly seconds?: number
    readonly ptt?: boolean
    readonly isAnimated?: boolean
    readonly isViewOnce: boolean
    readonly width?: number
    readonly height?: number
}

export interface WaSerializedQuotedMessage {
    readonly id: string
    readonly chatJid: string
    readonly senderJid?: string
    readonly kind: WaSerializedMessageKind
    readonly text: string
    readonly caption?: string
    readonly isViewOnce: boolean
    readonly media: WaSerializedMediaInfo | null
    readonly mentionedJids: readonly string[]
    readonly message: Proto.IMessage
    readonly key: WaMessageKey
}

export interface WaSerializeMessageOptions {
    readonly prefixes?: readonly string[]
    readonly caseSensitiveCommand?: boolean
}

export interface WaMessageKeyLike extends WaMessageKey {
    readonly isGroup: boolean
    readonly isBroadcast: boolean
    readonly isNewsletter: boolean
    readonly remoteJidAlt?: string
    readonly participantAlt?: string
}

export interface WaIncomingMessageLike {
    readonly key: WaMessageKeyLike
    readonly timestampSeconds?: number
    readonly expirationSeconds?: number
    readonly pushName?: string
    readonly message?: Proto.IMessage
}

export interface WaParsedMessage<TKey extends WaMessageKeyLike = WaMessageKeyLike> {
    readonly id: string
    readonly chatJid: string
    readonly senderJid: string
    readonly senderAltJid?: string
    readonly pushName?: string
    readonly fromMe: boolean
    readonly isGroup: boolean
    readonly isBroadcast: boolean
    readonly isNewsletter: boolean
    readonly timestampSeconds?: number
    readonly expirationSeconds?: number
    readonly kind: WaSerializedMessageKind
    readonly text: string
    readonly caption?: string
    readonly isViewOnce: boolean
    readonly isForwarded: boolean
    readonly forwardingScore: number
    readonly mentionedJids: readonly string[]
    readonly media: WaSerializedMediaInfo | null
    readonly interactiveResponse: WaInteractiveResponse | null
    readonly buttonId?: string
    readonly quoted: WaSerializedQuotedMessage | null
    readonly command?: string
    readonly prefix?: string
    readonly args: readonly string[]
    readonly argText: string
    readonly key: TKey
    readonly message?: Proto.IMessage
    readonly unwrappedMessage?: Proto.IMessage
}

interface ContextInfoCarrier {
    readonly contextInfo?: Proto.IContextInfo | null
}

const DEFAULT_PREFIXES: readonly string[] = ['.', '!', '/', '#']

function unwrapAllEnvelopes(message: Proto.IMessage): Proto.IMessage {
    let current = unwrapMessage(message)
    for (let depth = 0; depth < 8; depth += 1) {
        const next =
            current.viewOnceMessageV2Extension?.message ?? current.editedMessage?.message ?? null
        if (!next) {
            return current
        }
        current = unwrapMessage(next)
    }
    return current
}

function findContextInfo(inner: Proto.IMessage): Proto.IContextInfo | null {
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

function resolveMediaInfo(inner: Proto.IMessage, viewOnce: boolean): WaSerializedMediaInfo | null {
    if (inner.imageMessage) {
        const m = inner.imageMessage
        const fileLength = longToNumber(m.fileLength)
        return {
            kind: 'image',
            ...(m.mimetype ? { mimetype: m.mimetype } : {}),
            ...(m.caption ? { caption: m.caption } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof m.width === 'number' ? { width: m.width } : {}),
            ...(typeof m.height === 'number' ? { height: m.height } : {}),
            isViewOnce: viewOnce || m.viewOnce === true
        }
    }
    if (inner.videoMessage) {
        const m = inner.videoMessage
        const fileLength = longToNumber(m.fileLength)
        return {
            kind: 'video',
            ...(m.mimetype ? { mimetype: m.mimetype } : {}),
            ...(m.caption ? { caption: m.caption } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof m.seconds === 'number' ? { seconds: m.seconds } : {}),
            ...(typeof m.width === 'number' ? { width: m.width } : {}),
            ...(typeof m.height === 'number' ? { height: m.height } : {}),
            isViewOnce: viewOnce || m.viewOnce === true
        }
    }
    if (inner.ptvMessage) {
        const m = inner.ptvMessage
        const fileLength = longToNumber(m.fileLength)
        return {
            kind: 'ptv',
            ...(m.mimetype ? { mimetype: m.mimetype } : {}),
            ...(m.caption ? { caption: m.caption } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof m.seconds === 'number' ? { seconds: m.seconds } : {}),
            isViewOnce: viewOnce || m.viewOnce === true
        }
    }
    if (inner.audioMessage) {
        const m = inner.audioMessage
        const fileLength = longToNumber(m.fileLength)
        return {
            kind: 'audio',
            ...(m.mimetype ? { mimetype: m.mimetype } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof m.seconds === 'number' ? { seconds: m.seconds } : {}),
            ...(typeof m.ptt === 'boolean' ? { ptt: m.ptt } : {}),
            isViewOnce: viewOnce || m.viewOnce === true
        }
    }
    if (inner.stickerMessage) {
        const m = inner.stickerMessage
        const fileLength = longToNumber(m.fileLength)
        return {
            kind: 'sticker',
            ...(m.mimetype ? { mimetype: m.mimetype } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            ...(typeof m.isAnimated === 'boolean' ? { isAnimated: m.isAnimated } : {}),
            ...(typeof m.width === 'number' ? { width: m.width } : {}),
            ...(typeof m.height === 'number' ? { height: m.height } : {}),
            isViewOnce: false
        }
    }
    if (inner.documentMessage) {
        const m = inner.documentMessage
        const fileLength = longToNumber(m.fileLength)
        return {
            kind: 'document',
            ...(m.mimetype ? { mimetype: m.mimetype } : {}),
            ...(m.caption ? { caption: m.caption } : {}),
            ...(m.fileName ? { fileName: m.fileName } : {}),
            ...(fileLength > 0 ? { fileLength } : {}),
            isViewOnce: false
        }
    }
    return null
}

function resolveKind(
    inner: Proto.IMessage,
    media: WaSerializedMediaInfo | null,
    interactiveResponse: WaInteractiveResponse | null
): WaSerializedMessageKind {
    if (media) return media.kind
    if (interactiveResponse) return 'interactive_response'
    if (typeof inner.conversation === 'string' || inner.extendedTextMessage) return 'text'
    if (inner.contactMessage || inner.contactsArrayMessage) return 'contact'
    if (inner.liveLocationMessage) return 'live_location'
    if (inner.locationMessage) return 'location'
    if (
        inner.pollCreationMessage ||
        inner.pollCreationMessageV2 ||
        inner.pollCreationMessageV3 ||
        inner.pollCreationMessageV4
    ) {
        return 'poll'
    }
    if (inner.reactionMessage || inner.encReactionMessage) return 'reaction'
    if (inner.protocolMessage) return 'protocol'
    return 'unknown'
}

export function extractMessageText(message: Proto.IMessage | null | undefined): string {
    if (!message) {
        return ''
    }
    const inner = unwrapAllEnvelopes(message)
    if (typeof inner.conversation === 'string') return inner.conversation
    if (typeof inner.extendedTextMessage?.text === 'string') return inner.extendedTextMessage.text
    if (typeof inner.imageMessage?.caption === 'string') return inner.imageMessage.caption
    if (typeof inner.videoMessage?.caption === 'string') return inner.videoMessage.caption
    if (typeof inner.documentMessage?.caption === 'string') return inner.documentMessage.caption
    if (typeof inner.ptvMessage?.caption === 'string') return inner.ptvMessage.caption
    if (typeof inner.interactiveMessage?.body?.text === 'string') {
        return inner.interactiveMessage.body.text
    }
    if (typeof inner.buttonsMessage?.contentText === 'string') {
        return inner.buttonsMessage.contentText
    }
    if (typeof inner.listMessage?.description === 'string') {
        return inner.listMessage.description
    }
    const poll =
        inner.pollCreationMessage ??
        inner.pollCreationMessageV2 ??
        inner.pollCreationMessageV3 ??
        inner.pollCreationMessageV4?.message?.pollCreationMessage ??
        inner.pollCreationMessageV4?.message?.pollCreationMessageV2 ??
        inner.pollCreationMessageV4?.message?.pollCreationMessageV3
    if (typeof poll?.name === 'string') return poll.name
    const interactive = extractInteractiveResponse(inner)
    if (interactive) {
        return interactive.text ?? interactive.id
    }
    return ''
}

function parseCommand(
    text: string,
    options: WaSerializeMessageOptions
): {
    readonly prefix?: string
    readonly command?: string
    readonly args: readonly string[]
    readonly argText: string
} {
    const trimmed = text.trim()
    const prefixes = options.prefixes ?? DEFAULT_PREFIXES
    if (!trimmed || prefixes.length === 0) {
        return { args: [], argText: '' }
    }
    let matchedPrefix: string | undefined
    for (let i = 0; i < prefixes.length; i += 1) {
        const candidate = prefixes[i]
        if (candidate && trimmed.startsWith(candidate)) {
            if (!matchedPrefix || candidate.length > matchedPrefix.length) {
                matchedPrefix = candidate
            }
        }
    }
    if (!matchedPrefix) {
        return { args: [], argText: '' }
    }
    const afterPrefix = trimmed.slice(matchedPrefix.length).trim()
    if (!afterPrefix) {
        return { args: [], argText: '' }
    }
    const firstSpace = afterPrefix.search(/\s/)
    const rawCmd = firstSpace === -1 ? afterPrefix : afterPrefix.slice(0, firstSpace)
    const argText = firstSpace === -1 ? '' : afterPrefix.slice(firstSpace).trim()
    const command = options.caseSensitiveCommand ? rawCmd : rawCmd.toLowerCase()
    const args = argText ? argText.split(/\s+/) : []
    return { prefix: matchedPrefix, command, args, argText }
}

export function extractQuotedMessage(
    source: WaIncomingMessageLike | Proto.IMessage | null | undefined,
    fallbackChatJid = ''
): WaSerializedQuotedMessage | null {
    if (!source || typeof source !== 'object') {
        return null
    }
    const hasEventShape = 'key' in source && 'message' in source
    const root = hasEventShape ? source.message : (source as Proto.IMessage)
    if (!root) {
        return null
    }
    const chatFromSource = hasEventShape
        ? (source.key.remoteJid ?? fallbackChatJid)
        : fallbackChatJid

    const ctx = findContextInfo(unwrapAllEnvelopes(root))
    if (!ctx?.quotedMessage) {
        return null
    }
    const quotedRoot = ctx.quotedMessage
    const quotedInner = unwrapAllEnvelopes(quotedRoot)
    const quotedViewOnce = isViewOnceMessage(quotedRoot)
    const media = resolveMediaInfo(quotedInner, quotedViewOnce)
    const interactive = extractInteractiveResponse(quotedRoot)
    const kind = resolveKind(quotedInner, media, interactive)
    const text = extractMessageText(quotedRoot)
    const quotedCtx = findContextInfo(quotedInner)
    const mentionedJids = quotedCtx?.mentionedJid ? [...quotedCtx.mentionedJid] : []
    const id = ctx.stanzaId ?? ''
    const chatJid = ctx.remoteJid ?? chatFromSource
    const senderJid = ctx.participant ?? undefined
    const key: WaMessageKey = {
        remoteJid: chatJid,
        id,
        fromMe: false,
        ...(senderJid ? { participant: senderJid } : {})
    }

    return {
        id,
        chatJid,
        ...(senderJid ? { senderJid } : {}),
        kind,
        text,
        ...(media?.caption ? { caption: media.caption } : {}),
        isViewOnce: quotedViewOnce,
        media,
        mentionedJids,
        message: quotedRoot,
        key
    }
}

export function parseMessage<TKey extends WaMessageKeyLike>(
    event: WaIncomingMessageLike & { readonly key: TKey },
    options: WaSerializeMessageOptions = {}
): WaParsedMessage<TKey> {
    const key = event.key
    const chatJid = key.remoteJid
    const senderJid = key.participant ?? key.remoteJid
    const senderAltJid = key.isGroup ? key.participantAlt : key.remoteJidAlt
    const root = event.message
    const unwrapped = root ? unwrapAllEnvelopes(root) : undefined
    const viewOnce = root ? isViewOnceMessage(root) : false
    const media = unwrapped ? resolveMediaInfo(unwrapped, viewOnce) : null
    const interactiveResponse = root ? extractInteractiveResponse(root) : null
    const buttonId =
        interactiveResponse && interactiveResponse.id.length > 0
            ? interactiveResponse.id
            : undefined
    const kind = unwrapped ? resolveKind(unwrapped, media, interactiveResponse) : 'unknown'
    const text = extractMessageText(root)
    const ctx = unwrapped ? findContextInfo(unwrapped) : null
    const mentionedJids = ctx?.mentionedJid ? [...ctx.mentionedJid] : []
    const forwardingScore = typeof ctx?.forwardingScore === 'number' ? ctx.forwardingScore : 0
    const isForwarded = ctx?.isForwarded === true || forwardingScore > 0
    const quoted = extractQuotedMessage(event, chatJid)
    const parsedCmd = parseCommand(text, options)

    return {
        id: key.id,
        chatJid,
        senderJid,
        ...(senderAltJid ? { senderAltJid } : {}),
        ...(event.pushName ? { pushName: event.pushName } : {}),
        fromMe: key.fromMe,
        isGroup: key.isGroup,
        isBroadcast: key.isBroadcast,
        isNewsletter: key.isNewsletter,
        ...(event.timestampSeconds !== undefined
            ? { timestampSeconds: event.timestampSeconds }
            : {}),
        ...(event.expirationSeconds !== undefined
            ? { expirationSeconds: event.expirationSeconds }
            : {}),
        kind,
        text,
        ...(media?.caption ? { caption: media.caption } : {}),
        isViewOnce: viewOnce,
        isForwarded,
        forwardingScore,
        mentionedJids,
        media,
        interactiveResponse,
        ...(buttonId ? { buttonId } : {}),
        quoted,
        ...(parsedCmd.prefix ? { prefix: parsedCmd.prefix } : {}),
        ...(parsedCmd.command ? { command: parsedCmd.command } : {}),
        args: parsedCmd.args,
        argText: parsedCmd.argText,
        key,
        ...(root ? { message: root } : {}),
        ...(unwrapped ? { unwrappedMessage: unwrapped } : {})
    }
}
