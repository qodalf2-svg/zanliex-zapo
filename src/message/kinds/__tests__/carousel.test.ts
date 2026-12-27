import assert from 'node:assert/strict'
import test from 'node:test'

import {
    buildCarouselBizNode,
    buildCarouselMessageProto,
    mergeCarouselCustomNodes,
    prepareCarouselInput,
    WA_CAROUSEL_MESSAGE_VERSION,
    type WaCarouselCardInput,
    type WaSendCarouselInput,
    type WaUploadedCarouselHeader
} from '@message/kinds/carousel'
import { proto } from '@proto'
import type { BinaryNode } from '@transport/types'

function imageCard(overrides: Partial<WaCarouselCardInput> = {}): WaCarouselCardInput {
    return {
        header: {
            type: 'image',
            media: new Uint8Array([1, 2, 3]),
            mimetype: 'image/jpeg'
        },
        ...overrides
    }
}

test('prepareCarouselInput and buildCarouselMessageProto produce hscroll default and album_image protos', () => {
    const hscrollPrepared = prepareCarouselInput({
        body: 'Top picks',
        cards: [
            imageCard({
                header: {
                    type: 'image',
                    media: new Uint8Array([1]),
                    mimetype: 'image/jpeg',
                    title: 'Card Title',
                    subtitle: 'Card Subtitle'
                },
                body: 'Card body',
                footer: 'Card footer'
            })
        ]
    })
    assert.equal(hscrollPrepared.cardType, 'hscroll')

    const uploadedImage: WaUploadedCarouselHeader = {
        type: 'image',
        imageMessage: {
            url: 'https://cdn.example/img',
            directPath: '/v/img',
            mimetype: 'image/jpeg'
        }
    }
    const hscrollProto = buildCarouselMessageProto(hscrollPrepared, [uploadedImage])
    const encoded = proto.Message.encode(hscrollProto).finish()
    const decoded = proto.Message.decode(encoded)

    assert.equal(decoded.interactiveMessage?.body?.text, 'Top picks')
    const carousel = decoded.interactiveMessage?.carouselMessage
    assert.ok(carousel)
    assert.equal(carousel.messageVersion, WA_CAROUSEL_MESSAGE_VERSION)
    assert.equal(
        carousel.carouselCardType,
        proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType.HSCROLL_CARDS
    )
    const decodedCards = carousel.cards ?? []
    assert.equal(decodedCards.length, 1)
    assert.equal(decodedCards[0].header?.hasMediaAttachment, true)
    assert.equal(decodedCards[0].header?.title, 'Card Title')
    assert.equal(decodedCards[0].header?.subtitle, 'Card Subtitle')
    assert.equal(decodedCards[0].header?.imageMessage?.url, 'https://cdn.example/img')
    assert.equal(decodedCards[0].body?.text, 'Card body')
    assert.equal(decodedCards[0].footer?.text, 'Card footer')
    assert.equal(decodedCards[0].nativeFlowMessage, null)

    const albumPrepared = prepareCarouselInput({
        cardType: 'album',
        cards: [imageCard()]
    })
    const albumProto = buildCarouselMessageProto(albumPrepared, [uploadedImage])
    const albumDecoded = proto.Message.decode(proto.Message.encode(albumProto).finish())
    assert.equal(albumDecoded.interactiveMessage?.body, null)
    assert.equal(
        albumDecoded.interactiveMessage?.carouselMessage?.carouselCardType,
        proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType.ALBUM_IMAGE
    )
    assert.equal(albumDecoded.interactiveMessage?.carouselMessage?.messageVersion, 1)
})

test('prepareCarouselInput serializes all four button types and generates missing quick-reply ids', () => {
    let seq = 0
    const prepared = prepareCarouselInput(
        {
            cards: [
                imageCard({
                    buttons: [
                        { type: 'quick-reply', text: 'Auto ID' },
                        { type: 'quick-reply', text: 'Blank ID', id: '   ' },
                        { type: 'quick-reply', text: 'Explicit ID', id: 'qr-custom-1' },
                        { type: 'url', text: 'Visit', url: 'https://example.com/path?x=1' },
                        { type: 'call', text: 'Call Us', phoneNumber: '+62 812-3456-7890' },
                        { type: 'copy', text: 'Copy Code', copyCode: 'PROMO2026' }
                    ]
                })
            ]
        },
        {
            generateQuickReplyId: () => `gen-${++seq}`
        }
    )

    assert.deepEqual(prepared.cardButtons, [
        {
            cardIndex: 0,
            buttonIds: ['gen-1', 'gen-2', 'qr-custom-1', null, null, null],
            quickReplyIds: ['gen-1', 'gen-2', 'qr-custom-1']
        }
    ])

    const msg = buildCarouselMessageProto(prepared, [
        { type: 'image', imageMessage: { url: 'https://cdn/1', directPath: '/v/1' } }
    ])
    const flow = msg.interactiveMessage?.carouselMessage?.cards?.[0]?.nativeFlowMessage
    assert.ok(flow)
    assert.equal(flow.messageVersion, 1)
    const buttons = flow.buttons ?? []
    assert.equal(buttons.length, 6)

    assert.equal(buttons[0].name, 'quick_reply')
    assert.deepEqual(JSON.parse(buttons[0].buttonParamsJson ?? ''), {
        display_text: 'Auto ID',
        id: 'gen-1'
    })
    assert.equal(buttons[1].name, 'quick_reply')
    assert.deepEqual(JSON.parse(buttons[1].buttonParamsJson ?? ''), {
        display_text: 'Blank ID',
        id: 'gen-2'
    })
    assert.equal(buttons[2].name, 'quick_reply')
    assert.deepEqual(JSON.parse(buttons[2].buttonParamsJson ?? ''), {
        display_text: 'Explicit ID',
        id: 'qr-custom-1'
    })
    assert.equal(buttons[3].name, 'cta_url')
    assert.deepEqual(JSON.parse(buttons[3].buttonParamsJson ?? ''), {
        display_text: 'Visit',
        url: 'https://example.com/path?x=1',
        merchant_url: 'https://example.com/path?x=1'
    })
    assert.equal(buttons[4].name, 'cta_call')
    assert.deepEqual(JSON.parse(buttons[4].buttonParamsJson ?? ''), {
        display_text: 'Call Us',
        phone_number: '+62 812-3456-7890'
    })
    assert.equal(buttons[5].name, 'cta_copy')
    assert.deepEqual(JSON.parse(buttons[5].buttonParamsJson ?? ''), {
        display_text: 'Copy Code',
        copy_code: 'PROMO2026'
    })
})

test('prepareCarouselInput omits nativeFlowMessage when buttons are absent or empty', () => {
    const prepared = prepareCarouselInput({
        cards: [imageCard(), imageCard({ buttons: [] })]
    })
    const uploaded: WaUploadedCarouselHeader[] = [
        { type: 'image', imageMessage: { url: 'https://cdn/1' } },
        { type: 'image', imageMessage: { url: 'https://cdn/2' } }
    ]
    const msg = buildCarouselMessageProto(prepared, uploaded)
    const cards = msg.interactiveMessage?.carouselMessage?.cards ?? []
    assert.equal(cards[0].nativeFlowMessage, undefined)
    assert.equal(cards[1].nativeFlowMessage, undefined)
    assert.deepEqual(prepared.cardButtons, [
        { cardIndex: 0, buttonIds: [], quickReplyIds: [] },
        { cardIndex: 1, buttonIds: [], quickReplyIds: [] }
    ])
})

test('prepareCarouselInput does not enforce unverified caps on card count, button count, or text length', () => {
    const longText = 'x'.repeat(2_000)
    const manyCards = Array.from({ length: 15 }, (_, idx) =>
        imageCard({
            header: {
                type: 'image',
                media: new Uint8Array([idx]),
                mimetype: 'image/jpeg',
                title: longText,
                subtitle: longText
            },
            body: longText,
            footer: longText,
            buttons: Array.from({ length: 10 }, (__, btnIdx) => ({
                type: 'quick-reply' as const,
                text: `${longText}-${btnIdx}`
            }))
        })
    )

    const prepared = prepareCarouselInput({ body: longText, cards: manyCards })
    assert.equal(prepared.cards.length, 15)
    assert.equal(prepared.cardButtons[0].quickReplyIds.length, 10)
})

test('prepareCarouselInput rejects empty cards, album non-image, bad urls, bad phones, empty text and copyCode', () => {
    assert.throws(() => prepareCarouselInput({ cards: [] }), /at least one card/)
    assert.throws(
        () => prepareCarouselInput({ cardType: 'bogus' as never, cards: [imageCard()] }),
        /unsupported carousel cardType/
    )
    assert.throws(
        () =>
            prepareCarouselInput({
                cardType: 'album',
                cards: [
                    {
                        header: {
                            type: 'video',
                            media: new Uint8Array([1]),
                            mimetype: 'video/mp4'
                        }
                    }
                ]
            }),
        /album mode only supports image cards/
    )
    assert.throws(
        () =>
            prepareCarouselInput({
                cardType: 'album',
                cards: [
                    {
                        header: {
                            type: 'gif',
                            media: new Uint8Array([1]),
                            mimetype: 'video/mp4'
                        }
                    }
                ]
            }),
        /album mode only supports image cards/
    )

    const badInputs: readonly [WaSendCarouselInput, RegExp][] = [
        [
            { cards: [imageCard({ buttons: [{ type: 'quick-reply', text: '   ' }] })] },
            /text must be non-empty/
        ],
        [
            {
                cards: [
                    imageCard({
                        buttons: [{ type: 'copy', text: 'Copy', copyCode: '   ' }]
                    })
                ]
            },
            /copyCode must be non-empty/
        ],
        [
            {
                cards: [
                    imageCard({
                        buttons: [{ type: 'url', text: 'Open', url: 'javascript:alert(1)' }]
                    })
                ]
            },
            /http or https/
        ],
        [
            {
                cards: [
                    imageCard({
                        buttons: [{ type: 'url', text: 'Open', url: 'ftp://example.com' }]
                    })
                ]
            },
            /http or https/
        ],
        [
            {
                cards: [
                    imageCard({
                        buttons: [{ type: 'url', text: 'Open', url: 'example.com' }]
                    })
                ]
            },
            /not a valid URL/
        ],
        [
            {
                cards: [
                    imageCard({
                        buttons: [{ type: 'call', text: 'Call', phoneNumber: 'not-a-phone' }]
                    })
                ]
            },
            /phoneNumber is invalid/
        ],
        [
            {
                cards: [
                    imageCard({
                        buttons: [{ type: 'call', text: 'Call', phoneNumber: '12345' }]
                    })
                ]
            },
            /between 7 and 15 digits/
        ],
        [
            {
                cards: [
                    imageCard({
                        buttons: [{ type: 'call', text: 'Call', phoneNumber: '+1234567890123456' }]
                    })
                ]
            },
            /between 7 and 15 digits/
        ],
        [
            {
                cards: [
                    imageCard({
                        buttons: [{ type: 'call', text: 'Call', phoneNumber: '+62 (812 3456789' }]
                    })
                ]
            },
            /phoneNumber is invalid/
        ],
        [
            {
                body: '   ',
                cards: [imageCard()]
            },
            /carousel body must be non-empty/
        ],
        [
            {
                cards: [
                    imageCard({ buttons: [{ type: 'quick-reply', text: 'One', id: 'dup-1' }] }),
                    imageCard({ buttons: [{ type: 'quick-reply', text: 'Two', id: 'dup-1' }] })
                ]
            },
            /must be unique/
        ]
    ]

    for (const [input, pattern] of badInputs) {
        assert.throws(() => prepareCarouselInput(input), pattern)
    }
})

test('mergeCarouselCustomNodes preserves caller nodes and protects library biz native_flow node', () => {
    const defaultNodes = mergeCarouselCustomNodes()
    assert.deepEqual(defaultNodes, [buildCarouselBizNode()])

    const callerMeta: BinaryNode = { tag: 'meta', attrs: { tag: 'x' } }
    const callerInput = [callerMeta]
    const withMeta = mergeCarouselCustomNodes(callerInput)
    assert.equal(withMeta.length, 2)
    assert.deepEqual(withMeta[0], buildCarouselBizNode())
    assert.deepEqual(withMeta[1], callerMeta)
    assert.deepEqual(callerInput, [callerMeta])

    const callerExtraBiz: BinaryNode = {
        tag: 'biz',
        attrs: { extra: '1' },
        content: [{ tag: 'custom', attrs: { ok: 'true' } }]
    }
    const mergedBiz = mergeCarouselCustomNodes([callerExtraBiz, callerMeta])
    assert.equal(mergedBiz.length, 2)
    assert.equal(mergedBiz[0].tag, 'biz')
    assert.deepEqual(mergedBiz[0].attrs, { extra: '1' })
    const bizChildren = mergedBiz[0].content as readonly BinaryNode[]
    assert.equal(bizChildren.length, 2)
    assert.deepEqual(bizChildren[0], (buildCarouselBizNode().content as readonly BinaryNode[])[0])
    assert.deepEqual(bizChildren[1], { tag: 'custom', attrs: { ok: 'true' } })
    assert.deepEqual(mergedBiz[1], callerMeta)

    const duplicateSameBiz = mergeCarouselCustomNodes([buildCarouselBizNode()])
    assert.deepEqual(duplicateSameBiz, [buildCarouselBizNode()])

    assert.throws(
        () =>
            mergeCarouselCustomNodes([
                {
                    tag: 'biz',
                    attrs: {},
                    content: [
                        {
                            tag: 'interactive',
                            attrs: { type: 'native_flow', v: '1' },
                            content: [{ tag: 'native_flow', attrs: { v: '2', name: 'other' } }]
                        }
                    ]
                }
            ]),
        /cannot override carousel biz interactive native_flow node/
    )

    assert.throws(
        () =>
            mergeCarouselCustomNodes([
                {
                    tag: 'biz',
                    attrs: {},
                    content: new Uint8Array([1, 2])
                }
            ]),
        /cannot override carousel native_flow biz node/
    )
})
