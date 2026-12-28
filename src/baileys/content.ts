import { resolveBaileysMediaInput } from '@baileys/message'
import type {
    AnyMessageContent,
    BaileysButtonInput,
    BaileysInteractiveButtonInput,
    BaileysListSection,
    MiscMessageGenerationOptions,
    WAMessage,
    WAMessageKey
} from '@baileys/types'
import type { WaSendMessageOptions } from '@client/types'
import type { WaQuoteRef, WaSendContextInfo } from '@message/context-info'
import type { WaSendAlbumInput } from '@message/kinds/album'
import type { WaSendCarouselInput } from '@message/kinds/carousel'
import type { WaInteractiveButtonInput, WaSendInteractiveInput } from '@message/kinds/interactive'
import type { WaSendListInput } from '@message/kinds/message-builder'
import type { WaMessageKey, WaSendMessageContent } from '@message/types'
import { isNewsletterJid, normalizeRecipientJid } from '@protocol/jid'

export type TranslatedSendAction =
    | {
          readonly kind: 'message'
          readonly content: WaSendMessageContent
          readonly options: WaSendMessageOptions
      }
    | {
          readonly kind: 'interactive'
          readonly input: WaSendInteractiveInput
          readonly options: WaSendMessageOptions
      }
    | {
          readonly kind: 'list'
          readonly input: WaSendListInput
          readonly options: WaSendMessageOptions
      }
    | {
          readonly kind: 'album'
          readonly input: WaSendAlbumInput
          readonly options: WaSendMessageOptions
      }
    | {
          readonly kind: 'carousel'
          readonly input: WaSendCarouselInput
          readonly options: WaSendMessageOptions
      }
    | {
          readonly kind: 'newsletter'
          readonly content: WaSendMessageContent
          readonly stanzaId?: string
          readonly contextInfo?: WaSendContextInfo
      }

function toWaMessageKey(key: WAMessageKey, fallbackJid: string): WaMessageKey {
    const id = key.id ?? ''
    if (!id) {
        throw new Error('message key is missing id')
    }
    return {
        remoteJid: key.remoteJid ?? fallbackJid,
        id,
        fromMe: Boolean(key.fromMe),
        ...(key.participant ? { participant: key.participant } : {})
    }
}

function toQuoteRef(quoted: WAMessage | undefined): WaQuoteRef | undefined {
    if (!quoted?.key?.id) return undefined
    return {
        id: quoted.key.id,
        ...(quoted.key.participant ? { participant: quoted.key.participant } : {}),
        ...(quoted.key.remoteJid ? { remoteJid: quoted.key.remoteJid } : {}),
        ...(quoted.message ? { message: quoted.message } : {})
    }
}

function buildContextInfo(content: AnyMessageContent): WaSendContextInfo | undefined {
    const hasMentions = Array.isArray(content.mentions) && content.mentions.length > 0
    if (!content.contextInfo && !hasMentions) return undefined
    return {
        ...(hasMentions ? { mentionedJids: content.mentions } : {}),
        ...(content.contextInfo ? { raw: content.contextInfo } : {})
    }
}

function buildBaseSendOptions(
    content: AnyMessageContent,
    options: MiscMessageGenerationOptions | undefined
): WaSendMessageOptions {
    const quote = toQuoteRef(options?.quoted)
    const contextInfo = buildContextInfo(content)
    return {
        ...(options?.messageId ? { id: options.messageId } : {}),
        ...(quote ? { quote } : {}),
        ...(contextInfo ? { contextInfo } : {}),
        ...(content.mentions && content.mentions.length > 0 ? { mentions: content.mentions } : {}),
        ...(options?.ephemeralExpiration !== undefined
            ? { expirationSeconds: options.ephemeralExpiration }
            : {}),
        ...(options?.additionalNodes && options.additionalNodes.length > 0
            ? { customNodes: options.additionalNodes }
            : {}),
        ...(content.viewOnce ? { viewOnce: true } : {}),
        ...(content.edit?.id
            ? {
                  editKey: {
                      id: content.edit.id,
                      ...(content.edit.participant ? { participant: content.edit.participant } : {})
                  }
              }
            : {})
    }
}

function mapButtonsToInteractive(
    buttons: readonly BaileysButtonInput[]
): readonly WaInteractiveButtonInput[] {
    return buttons.map((button, index) => {
        const text =
            button.buttonText?.displayText ??
            button.displayText ??
            button.text ??
            `Button ${index + 1}`
        const id = button.buttonId ?? button.id ?? `btn_${index + 1}`
        return { type: 'quick-reply', text, id }
    })
}

function mapInteractiveButtons(
    buttons: readonly BaileysInteractiveButtonInput[]
): readonly WaInteractiveButtonInput[] {
    return buttons.map((button, index) => {
        if (button.type === 'url' && button.url) {
            return { type: 'url', text: button.text ?? 'Open', url: button.url }
        }
        if (button.type === 'copy' && button.copyCode) {
            return { type: 'copy', text: button.text ?? 'Copy', copyCode: button.copyCode }
        }
        if (button.type === 'quick-reply') {
            return {
                type: 'quick-reply',
                text: button.text ?? `Button ${index + 1}`,
                id: button.id ?? `btn_${index + 1}`
            }
        }
        if (button.buttonParamsJson) {
            try {
                const parsed = JSON.parse(button.buttonParamsJson) as Record<string, unknown>
                if (button.name === 'cta_url' && typeof parsed.url === 'string') {
                    return {
                        type: 'url',
                        text:
                            typeof parsed.display_text === 'string' ? parsed.display_text : 'Open',
                        url: parsed.url
                    }
                }
                if (button.name === 'cta_copy' && typeof parsed.copy_code === 'string') {
                    return {
                        type: 'copy',
                        text:
                            typeof parsed.display_text === 'string' ? parsed.display_text : 'Copy',
                        copyCode: parsed.copy_code
                    }
                }
                if (typeof parsed.display_text === 'string') {
                    return {
                        type: 'quick-reply',
                        text: parsed.display_text,
                        id: typeof parsed.id === 'string' ? parsed.id : `btn_${index + 1}`
                    }
                }
            } catch {
                // Fall back to a plain quick-reply button if JSON is malformed.
            }
        }
        return {
            type: 'quick-reply',
            text: button.text ?? button.name ?? `Button ${index + 1}`,
            id: button.id ?? `btn_${index + 1}`
        }
    })
}

function mapListSections(sections: readonly BaileysListSection[]): WaSendListInput['sections'] {
    return sections.map((section) => ({
        ...(section.title ? { title: section.title } : {}),
        rows: section.rows.map((row, idx) => ({
            id: row.rowId ?? row.id ?? `row_${idx + 1}`,
            title: row.title,
            ...(row.description ? { description: row.description } : {})
        }))
    }))
}

function toThumbnailBytes(thumbnail: Uint8Array | string | undefined): Uint8Array | undefined {
    if (!thumbnail) return undefined
    if (thumbnail instanceof Uint8Array) return thumbnail
    return Buffer.from(thumbnail, 'base64')
}

export async function translateAnyMessageContent(
    jid: string,
    content: AnyMessageContent,
    options?: MiscMessageGenerationOptions
): Promise<TranslatedSendAction> {
    const targetJid = normalizeRecipientJid(jid)
    const sendOptions = buildBaseSendOptions(content, options)
    const isNewsletter = isNewsletterJid(targetJid)

    const wrap = (translated: WaSendMessageContent): TranslatedSendAction => {
        if (isNewsletter) {
            return {
                kind: 'newsletter',
                content: translated,
                stanzaId: options?.messageId,
                contextInfo: sendOptions.contextInfo
            }
        }
        return { kind: 'message', content: translated, options: sendOptions }
    }

    if (content.raw !== undefined) {
        return wrap(content.raw)
    }

    if (content.album !== undefined) {
        return { kind: 'album', input: content.album, options: sendOptions }
    }

    if (content.carousel !== undefined) {
        return { kind: 'carousel', input: content.carousel, options: sendOptions }
    }

    if (content.interactive !== undefined) {
        return { kind: 'interactive', input: content.interactive, options: sendOptions }
    }

    if (content.list !== undefined) {
        return { kind: 'list', input: content.list, options: sendOptions }
    }

    if (content.sections && content.sections.length > 0) {
        return {
            kind: 'list',
            input: {
                ...(content.title ? { title: content.title } : {}),
                body: content.text ?? content.caption ?? 'Select an option',
                buttonText: content.buttonText ?? 'Options',
                ...(content.footer ? { footer: content.footer } : {}),
                sections: mapListSections(content.sections)
            },
            options: sendOptions
        }
    }

    if (content.interactiveButtons && content.interactiveButtons.length > 0) {
        return {
            kind: 'interactive',
            input: {
                ...(content.title
                    ? { header: { title: content.title, subtitle: content.subtitle } }
                    : {}),
                body: content.text ?? content.caption ?? ' ',
                ...(content.footer ? { footer: content.footer } : {}),
                buttons: mapInteractiveButtons(content.interactiveButtons)
            },
            options: sendOptions
        }
    }

    if (content.buttons && content.buttons.length > 0) {
        return {
            kind: 'interactive',
            input: {
                ...(content.title
                    ? { header: { title: content.title, subtitle: content.subtitle } }
                    : {}),
                body: content.text ?? content.caption ?? ' ',
                ...(content.footer ? { footer: content.footer } : {}),
                buttons: mapButtonsToInteractive(content.buttons)
            },
            options: sendOptions
        }
    }

    if (content.react !== undefined) {
        return wrap({
            type: 'reaction',
            emoji: content.react.text,
            target: toWaMessageKey(content.react.key, targetJid)
        })
    }

    if (content.delete !== undefined) {
        return wrap({
            type: 'revoke',
            target: toWaMessageKey(content.delete, targetJid)
        })
    }

    if (content.pin !== undefined) {
        return wrap({
            type: content.type === 2 ? 'unpin' : 'pin',
            target: toWaMessageKey(content.pin, targetJid),
            ...(content.time !== undefined ? { durationSecs: content.time } : {})
        })
    }

    if (content.keep !== undefined) {
        return wrap({
            type: content.type === 2 ? 'unkeep' : 'keep',
            target: toWaMessageKey(content.keep, targetJid)
        })
    }

    if (content.poll !== undefined) {
        return wrap({
            type: 'poll',
            name: content.poll.name,
            options: content.poll.values,
            ...(content.poll.selectableCount !== undefined
                ? { selectableCount: content.poll.selectableCount }
                : {})
        })
    }

    if (content.forward !== undefined) {
        if (!content.forward.message) {
            throw new Error('forward requires a WAMessage with a message payload')
        }
        return {
            kind: 'message',
            content: content.forward.message,
            options: { ...sendOptions, forward: true }
        }
    }

    if (content.location !== undefined) {
        return wrap({
            locationMessage: {
                degreesLatitude: content.location.degreesLatitude,
                degreesLongitude: content.location.degreesLongitude,
                ...(content.location.name ? { name: content.location.name } : {}),
                ...(content.location.address ? { address: content.location.address } : {})
            }
        })
    }

    if (content.contacts !== undefined) {
        const list = content.contacts.contacts
        if (list.length === 1) {
            return wrap({
                contactMessage: {
                    displayName: list[0].displayName ?? content.contacts.displayName ?? 'Contact',
                    vcard: list[0].vcard
                }
            })
        }
        return wrap({
            contactsArrayMessage: {
                displayName: content.contacts.displayName ?? `${list.length} contacts`,
                contacts: list.map((item) => ({
                    displayName: item.displayName ?? 'Contact',
                    vcard: item.vcard
                }))
            }
        })
    }

    if (content.image !== undefined) {
        const media = await resolveBaileysMediaInput(content.image)
        const jpegThumbnail = toThumbnailBytes(content.jpegThumbnail)
        return wrap({
            type: 'image',
            media,
            mimetype: content.mimetype ?? 'image/jpeg',
            ...(content.caption !== undefined ? { caption: content.caption } : {}),
            ...(jpegThumbnail ? { jpegThumbnail } : {})
        })
    }

    if (content.video !== undefined) {
        const media = await resolveBaileysMediaInput(content.video)
        const jpegThumbnail = toThumbnailBytes(content.jpegThumbnail)
        return wrap({
            type: content.ptv ? 'ptv' : 'video',
            media,
            mimetype: content.mimetype ?? 'video/mp4',
            ...(content.caption !== undefined ? { caption: content.caption } : {}),
            ...(content.gifPlayback ? { gifPlayback: true } : {}),
            ...(content.seconds !== undefined ? { seconds: content.seconds } : {}),
            ...(jpegThumbnail ? { jpegThumbnail } : {})
        })
    }

    if (content.audio !== undefined) {
        const media = await resolveBaileysMediaInput(content.audio)
        return wrap({
            type: 'audio',
            media,
            mimetype: content.mimetype ?? (content.ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg'),
            ...(content.ptt !== undefined ? { ptt: content.ptt } : {}),
            ...(content.seconds !== undefined ? { seconds: content.seconds } : {}),
            ...(content.waveform ? { waveform: content.waveform } : {})
        })
    }

    if (content.document !== undefined) {
        const media = await resolveBaileysMediaInput(content.document)
        const jpegThumbnail = toThumbnailBytes(content.jpegThumbnail)
        return wrap({
            type: 'document',
            media,
            mimetype: content.mimetype ?? 'application/octet-stream',
            ...(content.fileName ? { fileName: content.fileName } : {}),
            ...(content.caption !== undefined ? { caption: content.caption } : {}),
            ...(jpegThumbnail ? { jpegThumbnail } : {})
        })
    }

    if (content.sticker !== undefined) {
        const media = await resolveBaileysMediaInput(content.sticker)
        const hasExif =
            content.exif !== undefined ||
            content.packName !== undefined ||
            content.author !== undefined
        return wrap({
            type: 'sticker',
            media,
            mimetype: content.mimetype ?? 'image/webp',
            ...(content.isAnimated !== undefined ? { isAnimated: content.isAnimated } : {}),
            ...(hasExif
                ? {
                      exif: {
                          ...content.exif,
                          ...(content.packName ? { packName: content.packName } : {}),
                          ...(content.author ? { author: content.author } : {})
                      }
                  }
                : {})
        })
    }

    if (content.text !== undefined) {
        return wrap({
            type: 'text',
            text: content.text,
            ...(content.linkPreview !== undefined ? { linkPreview: content.linkPreview } : {})
        })
    }

    throw new Error('unsupported Baileys message content payload')
}
