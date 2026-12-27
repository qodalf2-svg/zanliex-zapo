import type { WaMessagePublishResult, WaSendMediaMessage } from '@message/types'
import { proto, type Proto } from '@proto'

export const DEFAULT_ALBUM_ITEM_DELAY_MS = 300

export type WaAlbumMediaItem = Extract<
    WaSendMediaMessage,
    { readonly type: 'image' } | { readonly type: 'video' }
>

export type WaSendAlbumInput =
    | readonly WaAlbumMediaItem[]
    | {
          readonly items: readonly WaAlbumMediaItem[]
          readonly delayMs?: number
      }

export interface WaAlbumParentBuildResult {
    readonly message: Proto.IMessage
    readonly expectedImageCount: number
    readonly expectedVideoCount: number
}

export interface WaAlbumPublishResult {
    readonly parent: WaMessagePublishResult
    readonly items: readonly WaMessagePublishResult[]
    readonly expectedImageCount: number
    readonly expectedVideoCount: number
}

export interface WaNormalizedAlbumInput {
    readonly items: readonly WaAlbumMediaItem[]
    readonly delayMs: number
}

export interface WaNormalizeAlbumOptions {
    readonly allowOmittedMimetype?: boolean
}

function isAlbumItemArray(input: WaSendAlbumInput): input is readonly WaAlbumMediaItem[] {
    return Array.isArray(input)
}

export function normalizeAlbumInput(
    input: WaSendAlbumInput,
    overrideDelayMs?: number,
    options?: WaNormalizeAlbumOptions
): WaNormalizedAlbumInput {
    const isArrayInput = isAlbumItemArray(input)
    const rawItems = isArrayInput ? input : input?.items
    if (!Array.isArray(rawItems) || rawItems.length < 2) {
        throw new Error('album requires at least 2 image or video items')
    }

    const allowOmittedMimetype = options?.allowOmittedMimetype === true
    for (let index = 0; index < rawItems.length; index += 1) {
        const item = rawItems[index]
        if (!item || (item.type !== 'image' && item.type !== 'video')) {
            throw new Error(`album item[${index}] must have type "image" or "video"`)
        }
        if (
            item.media === undefined ||
            item.media === null ||
            (typeof item.media === 'string' && item.media.trim().length === 0)
        ) {
            throw new Error(`album item[${index}] media is required`)
        }
        if ((!item.mimetype || !item.mimetype.trim()) && !allowOmittedMimetype) {
            throw new Error(
                `mimetype is required for album item[${index}] ${item.type} (or configure a WaMediaProcessor with detectMimetype)`
            )
        }
    }

    const rawDelay =
        overrideDelayMs !== undefined
            ? overrideDelayMs
            : isArrayInput
              ? DEFAULT_ALBUM_ITEM_DELAY_MS
              : (input.delayMs ?? DEFAULT_ALBUM_ITEM_DELAY_MS)

    if (!Number.isFinite(rawDelay) || rawDelay < 0) {
        throw new Error('album delayMs must be a non-negative finite number')
    }

    return {
        items: rawItems,
        delayMs: rawDelay
    }
}

export function buildAlbumParentMessage(
    items: readonly WaAlbumMediaItem[]
): WaAlbumParentBuildResult {
    if (!Array.isArray(items) || items.length < 2) {
        throw new Error('album requires at least 2 image or video items')
    }

    let expectedImageCount = 0
    let expectedVideoCount = 0
    for (let index = 0; index < items.length; index += 1) {
        const item = items[index]
        if (item.type === 'image') {
            expectedImageCount += 1
        } else if (item.type === 'video') {
            expectedVideoCount += 1
        } else {
            throw new Error(`album item[${index}] must have type "image" or "video"`)
        }
    }

    return {
        message: {
            albumMessage: {
                expectedImageCount,
                expectedVideoCount
            }
        },
        expectedImageCount,
        expectedVideoCount
    }
}

export function attachAlbumAssociation(
    item: WaAlbumMediaItem,
    parentMessageKey: Proto.IMessageKey,
    messageIndex: number
): WaAlbumMediaItem {
    return {
        ...item,
        messageContextInfo: {
            ...item.messageContextInfo,
            messageAssociation: {
                associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM,
                parentMessageKey,
                messageIndex
            }
        }
    }
}
