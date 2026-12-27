import assert from 'node:assert/strict'
import test from 'node:test'

import {
    attachAlbumAssociation,
    buildAlbumParentMessage,
    DEFAULT_ALBUM_ITEM_DELAY_MS,
    normalizeAlbumInput,
    type WaAlbumMediaItem
} from '@message/kinds/album'
import { proto } from '@proto'

const IMG_BYTES = new Uint8Array([1, 2, 3])
const VID_BYTES = new Uint8Array([4, 5, 6])

test('buildAlbumParentMessage counts images and videos accurately', () => {
    const items: readonly WaAlbumMediaItem[] = [
        { type: 'image', media: IMG_BYTES, mimetype: 'image/jpeg', caption: 'one' },
        { type: 'video', media: VID_BYTES, mimetype: 'video/mp4', caption: 'two' },
        { type: 'image', media: IMG_BYTES, mimetype: 'image/png' }
    ]

    const built = buildAlbumParentMessage(items)
    assert.equal(built.expectedImageCount, 2)
    assert.equal(built.expectedVideoCount, 1)
    assert.deepEqual(built.message, {
        albumMessage: {
            expectedImageCount: 2,
            expectedVideoCount: 1
        }
    })
})

test('normalizeAlbumInput rejects fewer than 2 items or unsupported item types', () => {
    assert.throws(() => normalizeAlbumInput([]), /at least 2/)
    assert.throws(
        () => normalizeAlbumInput([{ type: 'image', media: IMG_BYTES, mimetype: 'image/jpeg' }]),
        /at least 2/
    )
    assert.throws(
        () =>
            normalizeAlbumInput([
                { type: 'image', media: IMG_BYTES, mimetype: 'image/jpeg' },
                { type: 'audio', media: IMG_BYTES } as unknown as WaAlbumMediaItem
            ]),
        /must have type "image" or "video"/
    )
    assert.throws(
        () =>
            normalizeAlbumInput([
                { type: 'image', media: IMG_BYTES, mimetype: 'image/jpeg' },
                { type: 'video', media: '' as unknown as Uint8Array, mimetype: 'video/mp4' }
            ]),
        /media is required/
    )
    assert.throws(
        () =>
            normalizeAlbumInput([
                { type: 'image', media: IMG_BYTES, mimetype: 'image/jpeg' },
                { type: 'video', media: VID_BYTES }
            ]),
        /mimetype is required/
    )
    assert.doesNotThrow(() =>
        normalizeAlbumInput(
            [
                { type: 'image', media: IMG_BYTES },
                { type: 'video', media: VID_BYTES }
            ],
            undefined,
            { allowOmittedMimetype: true }
        )
    )
    assert.throws(
        () =>
            normalizeAlbumInput(
                [
                    { type: 'image', media: IMG_BYTES, mimetype: 'image/jpeg' },
                    { type: 'video', media: VID_BYTES, mimetype: 'video/mp4' }
                ],
                -1
            ),
        /non-negative/
    )
})

test('normalizeAlbumInput resolves default and overridden delayMs', () => {
    const pair: readonly WaAlbumMediaItem[] = [
        { type: 'image', media: IMG_BYTES, mimetype: 'image/jpeg' },
        { type: 'video', media: VID_BYTES, mimetype: 'video/mp4' }
    ]

    assert.equal(normalizeAlbumInput(pair).delayMs, DEFAULT_ALBUM_ITEM_DELAY_MS)
    assert.equal(normalizeAlbumInput({ items: pair, delayMs: 50 }).delayMs, 50)
    assert.equal(normalizeAlbumInput({ items: pair, delayMs: 50 }, 0).delayMs, 0)
})

test('attachAlbumAssociation sets MEDIA_ALBUM and preserves messageContextInfo', () => {
    const secret = new Uint8Array(32).fill(9)
    const item: WaAlbumMediaItem = {
        type: 'image',
        media: IMG_BYTES,
        mimetype: 'image/jpeg',
        caption: 'pic',
        messageContextInfo: { messageSecret: secret }
    }
    const parentKey = { remoteJid: '12345@lid', fromMe: true, id: 'ALBUM-1' }

    const child = attachAlbumAssociation(item, parentKey, 1)
    assert.equal(child.caption, 'pic')
    assert.deepEqual(child.messageContextInfo?.messageSecret, secret)
    assert.deepEqual(child.messageContextInfo?.messageAssociation, {
        associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM,
        parentMessageKey: parentKey,
        messageIndex: 1
    })
})
