import {
    buildNativeFlowAction,
    optionalText,
    requireText,
    validatePhoneNumber,
    WA_NATIVE_FLOW_MESSAGE_VERSION,
    type WaInteractiveCopyButton,
    type WaInteractiveQuickReplyButton,
    type WaInteractiveUrlButton
} from '@message/kinds/native-flow'
import type { WaMediaInput, WaMessagePublishResult, WaUserMediaFields } from '@message/types'
import { proto, type Proto } from '@proto'
import { buildButtonAddonNode, mergeNativeFlowCustomNodes } from '@transport/node/builders/message'
import type { BinaryNode } from '@transport/types'

export const WA_CAROUSEL_MESSAGE_VERSION = 1

export type WaCarouselCardType = 'hscroll' | 'album'

interface WaCarouselHeaderMediaBase {
    readonly media: WaMediaInput
    /**
     * Mime type of the media. Optional when a {@link WaMediaProcessor} with
     * `detectMimetype` is configured; required otherwise.
     */
    readonly mimetype?: string
    readonly fileLength?: number
    readonly title?: string
    readonly subtitle?: string
}

export interface WaCarouselImageHeader
    extends
        WaCarouselHeaderMediaBase,
        WaUserMediaFields<Omit<Proto.Message.IImageMessage, 'viewOnce'>> {
    readonly type: 'image'
}

export interface WaCarouselVideoHeader
    extends
        WaCarouselHeaderMediaBase,
        WaUserMediaFields<Omit<Proto.Message.IVideoMessage, 'gifPlayback' | 'viewOnce'>> {
    readonly type: 'video'
}

export interface WaCarouselGifHeader
    extends
        WaCarouselHeaderMediaBase,
        WaUserMediaFields<Omit<Proto.Message.IVideoMessage, 'gifPlayback' | 'viewOnce'>> {
    readonly type: 'gif'
}

export type WaCarouselCardHeader =
    | WaCarouselImageHeader
    | WaCarouselVideoHeader
    | WaCarouselGifHeader

export type WaCarouselQuickReplyButton = WaInteractiveQuickReplyButton
export type WaCarouselUrlButton = WaInteractiveUrlButton
export type WaCarouselCopyButton = WaInteractiveCopyButton

export interface WaCarouselCallButton {
    readonly type: 'call'
    readonly text: string
    readonly phoneNumber: string
}

export type WaCarouselButtonInput =
    | WaCarouselQuickReplyButton
    | WaCarouselUrlButton
    | WaCarouselCallButton
    | WaCarouselCopyButton

export interface WaCarouselCardInput {
    readonly header: WaCarouselCardHeader
    readonly body?: string
    readonly footer?: string
    readonly buttons?: readonly WaCarouselButtonInput[]
}

export interface WaSendCarouselInput {
    readonly body?: string
    /** Defaults to `'hscroll'` (`HSCROLL_CARDS`). `'album'` (`ALBUM_IMAGE`) accepts image cards only. */
    readonly cardType?: WaCarouselCardType
    readonly cards: readonly WaCarouselCardInput[]
}

export interface WaCarouselCardButtonResult {
    readonly cardIndex: number
    /**
     * Button id aligned by index with `card.buttons`. Quick-reply buttons carry
     * their resolved id (caller-provided or library-generated); non-quick-reply
     * buttons (`url`, `call`, `copy`) are `null`.
     */
    readonly buttonIds: readonly (string | null)[]
    /** Quick-reply button ids for this card in button order. */
    readonly quickReplyIds: readonly string[]
}

export interface WaCarouselPublishResult extends WaMessagePublishResult {
    /** Per-card resolved button ids for correlating incoming quick-reply taps. */
    readonly cards: readonly WaCarouselCardButtonResult[]
}

export interface WaPreparedCarouselCard {
    readonly header: WaCarouselCardHeader
    readonly body?: string
    readonly footer?: string
    readonly protoButtons: readonly Proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[]
}

export interface WaPreparedCarousel {
    readonly body?: string
    readonly cardType: WaCarouselCardType
    readonly cards: readonly WaPreparedCarouselCard[]
    readonly cardButtons: readonly WaCarouselCardButtonResult[]
}

export type WaUploadedCarouselHeader =
    | { readonly type: 'image'; readonly imageMessage: Proto.Message.IImageMessage }
    | { readonly type: 'video' | 'gif'; readonly videoMessage: Proto.Message.IVideoMessage }

export interface WaPrepareCarouselOptions {
    readonly allowOmittedMimetype?: boolean
    readonly generateQuickReplyId?: () => string
}

/** Builds the `<biz><interactive type="native_flow" v="1"><native_flow v="9" name="mixed"/></interactive></biz>` stanza addon. */
export function buildCarouselBizNode(): BinaryNode {
    return buildButtonAddonNode('interactive')
}

/**
 * Merges caller-supplied `customNodes` with the library's carousel `<biz>`
 * node without letting caller nodes drop or silently overwrite `<interactive
 * type="native_flow" v="1"><native_flow v="9" name="mixed"/></interactive>`.
 *
 * Non-`biz` nodes are preserved alongside the library `<biz>` node. Caller
 * `<biz>` nodes with non-interactive children are folded into the same `<biz>`
 * container; a conflicting `<interactive>` child (or non-node `<biz>` payload)
 * throws before upload.
 */
export function mergeCarouselCustomNodes(
    callerNodes?: readonly BinaryNode[]
): readonly BinaryNode[] {
    return mergeNativeFlowCustomNodes('carousel', callerNodes)
}

/**
 * Validates the entire carousel input before any media upload starts and
 * pre-serializes buttons (including generating missing quick-reply ids).
 */
export function prepareCarouselInput(
    input: WaSendCarouselInput,
    options: WaPrepareCarouselOptions = {}
): WaPreparedCarousel {
    const cardType = input.cardType ?? 'hscroll'
    if (cardType !== 'hscroll' && cardType !== 'album') {
        throw new Error(`unsupported carousel cardType: ${String(cardType)}`)
    }
    if (!Array.isArray(input.cards) || input.cards.length === 0) {
        throw new Error('carousel requires at least one card')
    }

    const body = optionalText(input.body, 'carousel body')
    const allowOmittedMimetype = options.allowOmittedMimetype === true
    const preparedCards = new Array<WaPreparedCarouselCard>(input.cards.length)
    const cardButtons = new Array<WaCarouselCardButtonResult>(input.cards.length)
    const seenQuickReplyIds = new Set<string>()

    for (let cardIndex = 0; cardIndex < input.cards.length; cardIndex += 1) {
        const card = input.cards[cardIndex]
        const header = card?.header
        if (
            !header ||
            (header.type !== 'image' && header.type !== 'video' && header.type !== 'gif')
        ) {
            throw new Error(
                `carousel card[${cardIndex}] has unsupported header media type: ${String(header?.type)}`
            )
        }
        if (cardType === 'album' && header.type !== 'image') {
            throw new Error(
                `carousel album mode only supports image cards (card[${cardIndex}] is ${header.type})`
            )
        }
        if (
            header.media === undefined ||
            header.media === null ||
            (typeof header.media === 'string' && header.media.trim().length === 0)
        ) {
            throw new Error(`carousel card[${cardIndex}] header media is required`)
        }
        if (!header.mimetype && !allowOmittedMimetype) {
            throw new Error(
                `mimetype is required for carousel card[${cardIndex}] ${header.type} header (or configure a WaMediaProcessor with detectMimetype)`
            )
        }
        optionalText(header.title, `carousel card[${cardIndex}] header title`)
        optionalText(header.subtitle, `carousel card[${cardIndex}] header subtitle`)
        const cardBody = optionalText(card.body, `carousel card[${cardIndex}] body`)
        const cardFooter = optionalText(card.footer, `carousel card[${cardIndex}] footer`)

        const rawButtons = card.buttons ?? []
        const protoButtons: Proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[] =
            []
        const buttonIds: (string | null)[] = []
        const quickReplyIds: string[] = []

        for (let buttonIndex = 0; buttonIndex < rawButtons.length; buttonIndex += 1) {
            const button = rawButtons[buttonIndex]
            const path = `carousel card[${cardIndex}] button[${buttonIndex}]`
            if (button?.type === 'call') {
                const text = requireText(button.text, `${path} text`)
                const phoneNumber = validatePhoneNumber(button.phoneNumber, path)
                buttonIds.push(null)
                protoButtons.push({
                    name: 'cta_call',
                    buttonParamsJson: JSON.stringify({
                        display_text: text,
                        phone_number: phoneNumber
                    })
                })
                continue
            }
            const { protoButton, id } = buildNativeFlowAction(
                button,
                path,
                options.generateQuickReplyId
            )
            protoButtons.push(protoButton)
            buttonIds.push(id)
            if (id !== null) {
                if (seenQuickReplyIds.has(id)) {
                    throw new Error(`carousel quick-reply button ids must be unique: ${id}`)
                }
                seenQuickReplyIds.add(id)
                quickReplyIds.push(id)
            }
        }

        preparedCards[cardIndex] = {
            header,
            body: cardBody,
            footer: cardFooter,
            protoButtons
        }
        cardButtons[cardIndex] = {
            cardIndex,
            buttonIds,
            quickReplyIds
        }
    }

    return {
        body,
        cardType,
        cards: preparedCards,
        cardButtons
    }
}

/** Assembles the `interactiveMessage.carouselMessage` protobuf after all card headers have uploaded. */
export function buildCarouselMessageProto(
    prepared: WaPreparedCarousel,
    uploadedHeaders: readonly WaUploadedCarouselHeader[]
): Proto.IMessage {
    if (uploadedHeaders.length !== prepared.cards.length) {
        throw new Error(
            `carousel uploaded header count (${uploadedHeaders.length}) does not match card count (${prepared.cards.length})`
        )
    }

    const cards = new Array<Proto.Message.IInteractiveMessage>(prepared.cards.length)
    for (let i = 0; i < prepared.cards.length; i += 1) {
        const card = prepared.cards[i]
        const uploaded = uploadedHeaders[i]
        const header: Proto.Message.InteractiveMessage.IHeader = {
            hasMediaAttachment: true,
            ...(card.header.title !== undefined ? { title: card.header.title } : {}),
            ...(card.header.subtitle !== undefined ? { subtitle: card.header.subtitle } : {}),
            ...(uploaded.type === 'image'
                ? { imageMessage: uploaded.imageMessage }
                : { videoMessage: uploaded.videoMessage })
        }

        cards[i] = {
            header,
            ...(card.body !== undefined ? { body: { text: card.body } } : {}),
            ...(card.footer !== undefined ? { footer: { text: card.footer } } : {}),
            ...(card.protoButtons.length > 0
                ? {
                      nativeFlowMessage: {
                          messageVersion: WA_NATIVE_FLOW_MESSAGE_VERSION,
                          buttons: [...card.protoButtons]
                      }
                  }
                : {})
        }
    }

    const carouselCardType =
        prepared.cardType === 'album'
            ? proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType.ALBUM_IMAGE
            : proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType.HSCROLL_CARDS

    return {
        interactiveMessage: {
            ...(prepared.body !== undefined ? { body: { text: prepared.body } } : {}),
            carouselMessage: {
                cards,
                messageVersion: WA_CAROUSEL_MESSAGE_VERSION,
                carouselCardType
            }
        }
    }
}
