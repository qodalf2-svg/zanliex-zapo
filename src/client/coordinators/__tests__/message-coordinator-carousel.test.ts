import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { WaMessageCoordinator } from '@client/coordinators/WaMessageCoordinator'
import { WaMessageDispatchCoordinator } from '@client/coordinators/WaMessageDispatchCoordinator'
import { createGroupMetadataCache } from '@client/messaging/group-metadata'
import {
    buildMediaMessageContent,
    type WaBuildMessageContext,
    type WaMediaMessageOptions
} from '@client/messaging/messages'
import type { WaSendMessageOptions } from '@client/types'
import { createNoopLogger } from '@infra/log/types'
import { WaMediaCrypto } from '@media/crypto/WaMediaCrypto'
import { unpadPkcs7 } from '@message/encode/padding'
import type { WaMessagePublishResult, WaSendMessageContent } from '@message/types'
import { proto, type Proto } from '@proto'
import { WaChatMetadataMemoryStore } from '@store/memory/chat-metadata.store'
import { WaGroupMetadataMemoryStore } from '@store/memory/group-metadata.store'
import type { BinaryNode } from '@transport/types'
import { readAllBytes, TEXT_ENCODER } from '@util/bytes'
import { createServerClock } from '@util/clock'

interface RecordedUpload {
    readonly index: number
    readonly url: string
    readonly contentType?: string
    readonly body: Uint8Array
}

interface RecordedSend {
    readonly to: string
    readonly content: WaSendMessageContent
    readonly options: WaSendMessageOptions
}

function createFakeUploadHarness(
    options: {
        readonly failOnCall?: number
        readonly onUploadStart?: (callIndex: number, url: string) => Promise<void> | void
    } = {}
): {
    readonly mediaUploadOptions: WaMediaMessageOptions
    readonly uploads: RecordedUpload[]
} {
    const uploads: RecordedUpload[] = []
    let callCount = 0

    const mediaTransfer = {
        uploadStream: async (req: {
            readonly url: string
            readonly body: Uint8Array | Readable
            readonly contentType?: string
        }) => {
            const index = callCount
            callCount += 1
            await options.onUploadStart?.(index, req.url)
            const body = req.body instanceof Uint8Array ? req.body : await readAllBytes(req.body)
            uploads.push({
                index,
                url: req.url,
                contentType: req.contentType,
                body
            })
            if (options.failOnCall === index) {
                return { url: req.url, status: 500, ok: false, headers: {}, body: null }
            }
            return { url: req.url, status: 200, ok: true, headers: {}, body: null }
        },
        readResponseBytes: async (res: { readonly url: string }) => {
            const idx = uploads.length
            return TEXT_ENCODER.encode(
                JSON.stringify({
                    url: `https://cdn.example/card-${idx}`,
                    direct_path: `/v/card-${idx}`,
                    metadata_url: res.url.includes('/mms/video/')
                        ? `https://cdn.example/meta-${idx}`
                        : undefined
                })
            )
        }
    }

    const mediaUploadOptions = {
        logger: createNoopLogger(),
        mediaTransfer,
        getMediaConnCache: () => ({
            auth: 'AUTH-CAROUSEL',
            expiresAtMs: Date.now() + 3_600_000,
            hosts: [{ hostname: 'mmg.whatsapp.net', isFallback: false }]
        }),
        setMediaConnCache: () => undefined,
        queryWithContext: async () => {
            throw new Error('media_conn should not be queried when cache is fresh')
        },
        serverClock: createServerClock(() => 0)
    } as unknown as WaMediaMessageOptions

    return { mediaUploadOptions, uploads }
}

function createCarouselCoordinator(
    mediaUploadOptions: WaMediaMessageOptions,
    sent: RecordedSend[]
): WaMessageCoordinator {
    return new WaMessageCoordinator({
        messageDispatch: {
            sendMessage: async (
                to: string,
                content: WaSendMessageContent,
                options: WaSendMessageOptions = {}
            ): Promise<WaMessagePublishResult> => {
                sent.push({ to, content, options })
                return {
                    id: options.id ?? 'CAROUSEL-MSG-1',
                    attempts: 1,
                    ackNode: { tag: 'ack', attrs: { id: options.id ?? 'CAROUSEL-MSG-1' } },
                    ack: { refreshLid: false }
                }
            }
        } as never,
        mediaTransfer: {} as never,
        mediaRetry: {} as never,
        mediaUploadOptions,
        logger: createNoopLogger(),
        messageStore: {} as never,
        messageSecretStore: {} as never,
        trustedContactToken: {} as never,
        emitAddon: () => undefined,
        mexSocket: { query: async () => ({ tag: 'iq', attrs: { type: 'result' } }) },
        peerDataOperation: {} as never,
        isGroupHistorySendEnabled: () => true,
        getAbPropNumber: () => 100,
        getOwnJids: () => []
    })
}

const TARGET_JID = '5511999999999@s.whatsapp.net'

test('sendCarousel uploads image, video, and gif headers in card order and builds full hscroll proto', async () => {
    const orderEvents: string[] = []
    const { mediaUploadOptions, uploads } = createFakeUploadHarness({
        onUploadStart: async (callIndex, url) => {
            orderEvents.push(`start:${callIndex}:${new URL(url).pathname.split('/')[2]}`)
            if (callIndex === 0) {
                await new Promise((resolve) => setTimeout(resolve, 15))
            }
            orderEvents.push(`end:${callIndex}`)
        }
    })
    const sent: RecordedSend[] = []
    const coordinator = createCarouselCoordinator(mediaUploadOptions, sent)

    const imgBytes = TEXT_ENCODER.encode('image-bytes-card-0')
    const videoBuf = TEXT_ENCODER.encode('video-bytes-card-1').buffer.slice(0)
    const gifStream = Readable.from([TEXT_ENCODER.encode('gif-bytes-card-2')])

    const result = await coordinator.sendCarousel(
        TARGET_JID,
        {
            body: 'Main carousel body',
            cards: [
                {
                    header: {
                        type: 'image',
                        media: imgBytes,
                        mimetype: 'image/jpeg',
                        title: 'Card 0 Title',
                        subtitle: 'Card 0 Subtitle',
                        width: 640,
                        height: 480
                    },
                    body: 'Card 0 Body',
                    footer: 'Card 0 Footer',
                    buttons: [
                        { type: 'quick-reply', text: 'Buy Now' },
                        { type: 'url', text: 'Open Link', url: 'https://example.com/item' }
                    ]
                },
                {
                    header: {
                        type: 'video',
                        media: videoBuf,
                        mimetype: 'video/mp4',
                        title: 'Card 1 Video',
                        seconds: 12
                    },
                    body: 'Card 1 Body',
                    buttons: [
                        { type: 'call', text: 'Support', phoneNumber: '+6281234567890' },
                        { type: 'copy', text: 'Voucher', copyCode: 'SAVE50' }
                    ]
                },
                {
                    header: {
                        type: 'gif',
                        media: gifStream,
                        mimetype: 'video/mp4',
                        subtitle: 'Looping preview'
                    }
                }
            ]
        },
        { id: 'FIXED-ID-1' }
    )

    assert.deepEqual(orderEvents, [
        'start:0:image',
        'end:0',
        'start:1:video',
        'end:1',
        'start:2:gif',
        'end:2'
    ])
    assert.equal(uploads.length, 3)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, TARGET_JID)
    assert.equal(result.id, 'FIXED-ID-1')
    assert.equal(result.attempts, 1)

    const protoMsg = sent[0].content as Proto.IMessage
    const interactive = protoMsg.interactiveMessage
    assert.ok(interactive)
    assert.equal(interactive.body?.text, 'Main carousel body')
    assert.equal(interactive.carouselMessage?.messageVersion, 1)
    assert.equal(
        interactive.carouselMessage?.carouselCardType,
        proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType.HSCROLL_CARDS
    )

    const cards = interactive.carouselMessage?.cards ?? []
    assert.equal(cards.length, 3)

    assert.equal(cards[0].header?.hasMediaAttachment, true)
    assert.equal(cards[0].header?.title, 'Card 0 Title')
    assert.equal(cards[0].header?.subtitle, 'Card 0 Subtitle')
    assert.equal(cards[0].header?.imageMessage?.url, 'https://cdn.example/card-1')
    assert.equal(cards[0].header?.imageMessage?.width, 640)
    assert.equal(
        'title' in (cards[0].header?.imageMessage ?? {}),
        false,
        'header title must not leak onto imageMessage'
    )
    assert.equal(cards[0].body?.text, 'Card 0 Body')
    assert.equal(cards[0].footer?.text, 'Card 0 Footer')
    assert.equal(cards[0].nativeFlowMessage?.messageVersion, 1)

    const card0Image = cards[0].header?.imageMessage
    assert.ok(
        card0Image?.mediaKey && card0Image.fileSha256 && card0Image.fileEncSha256,
        'card 0 image media metadata is present'
    )
    const decryptedImg = await WaMediaCrypto.decryptBytes(
        'image',
        card0Image.mediaKey,
        uploads[0].body,
        card0Image.fileSha256,
        card0Image.fileEncSha256
    )
    assert.deepEqual(decryptedImg.plaintext, imgBytes)

    assert.equal(cards[1].header?.hasMediaAttachment, true)
    assert.equal(cards[1].header?.title, 'Card 1 Video')
    assert.equal(cards[1].header?.videoMessage?.url, 'https://cdn.example/card-2')
    assert.equal(cards[1].header?.videoMessage?.gifPlayback, undefined)
    assert.equal(cards[1].header?.videoMessage?.seconds, 12)
    assert.ok(
        cards[1].header?.videoMessage?.streamingSidecar &&
            cards[1].header.videoMessage.streamingSidecar.byteLength > 0
    )

    assert.equal(cards[2].header?.hasMediaAttachment, true)
    assert.equal(cards[2].header?.subtitle, 'Looping preview')
    assert.equal(cards[2].header?.videoMessage?.url, 'https://cdn.example/card-3')
    assert.equal(cards[2].header?.videoMessage?.gifPlayback, true)
    assert.equal(cards[2].nativeFlowMessage, undefined)

    const card2Video = cards[2].header?.videoMessage
    assert.ok(
        card2Video?.mediaKey && card2Video.fileSha256 && card2Video.fileEncSha256,
        'card 2 gif media metadata is present'
    )
    const decryptedGif = await WaMediaCrypto.decryptBytes(
        'gif',
        card2Video.mediaKey,
        uploads[2].body,
        card2Video.fileSha256,
        card2Video.fileEncSha256
    )
    assert.deepEqual(decryptedGif.plaintext, TEXT_ENCODER.encode('gif-bytes-card-2'))

    assert.equal(result.cards.length, 3)
    const generatedQrId = result.cards[0].quickReplyIds[0]
    assert.ok(typeof generatedQrId === 'string' && generatedQrId.length > 0)
    assert.deepEqual(result.cards[0], {
        cardIndex: 0,
        buttonIds: [generatedQrId, null],
        quickReplyIds: [generatedQrId]
    })
    const card0Btn0Json = cards[0].nativeFlowMessage?.buttons?.[0]?.buttonParamsJson
    assert.ok(card0Btn0Json)
    assert.deepEqual(JSON.parse(card0Btn0Json), {
        display_text: 'Buy Now',
        id: generatedQrId
    })
    assert.deepEqual(result.cards[1], {
        cardIndex: 1,
        buttonIds: [null, null],
        quickReplyIds: []
    })
    assert.deepEqual(result.cards[2], {
        cardIndex: 2,
        buttonIds: [],
        quickReplyIds: []
    })

    const biz = sent[0].options.customNodes?.find((n) => n.tag === 'biz')
    assert.deepEqual(biz, {
        tag: 'biz',
        attrs: {},
        content: [
            {
                tag: 'interactive',
                attrs: { type: 'native_flow', v: '1' },
                content: [
                    {
                        tag: 'native_flow',
                        attrs: { v: '9', name: 'mixed' },
                        content: undefined
                    }
                ]
            }
        ]
    })
})

test('sendCarousel supports file path media sources and album_image mode without buttons', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'zapo-carousel-'))
    const filePath = join(tempDir, 'card.jpg')
    const fileBytes = TEXT_ENCODER.encode('jpeg-file-content')
    await writeFile(filePath, fileBytes)

    try {
        const { mediaUploadOptions, uploads } = createFakeUploadHarness()
        const sent: RecordedSend[] = []
        const coordinator = createCarouselCoordinator(mediaUploadOptions, sent)

        const result = await coordinator.sendCarousel(TARGET_JID, {
            cardType: 'album',
            cards: [
                {
                    header: {
                        type: 'image',
                        media: filePath,
                        mimetype: 'image/jpeg'
                    }
                }
            ]
        })

        assert.equal(uploads.length, 1)
        assert.equal(sent.length, 1)
        const protoMsg = sent[0].content as Proto.IMessage
        assert.equal(
            protoMsg.interactiveMessage?.carouselMessage?.carouselCardType,
            proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType.ALBUM_IMAGE
        )
        assert.equal(
            protoMsg.interactiveMessage?.carouselMessage?.cards?.[0]?.nativeFlowMessage,
            undefined
        )
        assert.equal(sent[0].options.customNodes?.length, 1)
        assert.equal(sent[0].options.customNodes?.[0].tag, 'biz')
        assert.deepEqual(result.cards, [{ cardIndex: 0, buttonIds: [], quickReplyIds: [] }])
    } finally {
        await rm(tempDir, { recursive: true, force: true })
    }
})

test('sendCarousel aborts on card upload failure without uploading remaining cards or publishing a stanza', async () => {
    const { mediaUploadOptions, uploads } = createFakeUploadHarness({ failOnCall: 1 })
    const sent: RecordedSend[] = []
    const coordinator = createCarouselCoordinator(mediaUploadOptions, sent)

    await assert.rejects(
        () =>
            coordinator.sendCarousel(TARGET_JID, {
                cards: [
                    {
                        header: {
                            type: 'image',
                            media: TEXT_ENCODER.encode('card-0'),
                            mimetype: 'image/jpeg'
                        }
                    },
                    {
                        header: {
                            type: 'image',
                            media: TEXT_ENCODER.encode('card-1'),
                            mimetype: 'image/jpeg'
                        }
                    },
                    {
                        header: {
                            type: 'image',
                            media: TEXT_ENCODER.encode('card-2'),
                            mimetype: 'image/jpeg'
                        }
                    }
                ]
            }),
        /status 500/
    )

    assert.equal(uploads.length, 2)
    assert.equal(sent.length, 0)
})

test('sendCarousel rejects newsletter targets, bad urls, and conflicting biz customNodes before any upload', async () => {
    const { mediaUploadOptions, uploads } = createFakeUploadHarness()
    const sent: RecordedSend[] = []
    const coordinator = createCarouselCoordinator(mediaUploadOptions, sent)
    const validCard = {
        header: {
            type: 'image' as const,
            media: TEXT_ENCODER.encode('img'),
            mimetype: 'image/jpeg'
        }
    }

    await assert.rejects(
        () => coordinator.sendCarousel('120363000000000000@newsletter', { cards: [validCard] }),
        /newsletter/
    )

    await assert.rejects(
        () =>
            coordinator.sendCarousel(TARGET_JID, {
                cards: [
                    {
                        ...validCard,
                        buttons: [{ type: 'url', text: 'Bad', url: 'javascript:alert(1)' }]
                    }
                ]
            }),
        /http or https/
    )

    await assert.rejects(
        () =>
            coordinator.sendCarousel(
                TARGET_JID,
                { cards: [validCard] },
                {
                    customNodes: [
                        {
                            tag: 'biz',
                            attrs: {},
                            content: [
                                {
                                    tag: 'interactive',
                                    attrs: { type: 'native_flow', v: '1' },
                                    content: [
                                        {
                                            tag: 'native_flow',
                                            attrs: { v: '2', name: 'tampered' }
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            ),
        /cannot override carousel biz interactive native_flow node/
    )

    assert.equal(uploads.length, 0)
    assert.equal(sent.length, 0)
})

test('sendCarousel merges caller customNodes and publishes a single biz native_flow v9 node through WaMessageDispatchCoordinator', async () => {
    const { mediaUploadOptions } = createFakeUploadHarness()
    let publishedNode: BinaryNode | undefined
    let sentPlaintext: Uint8Array | undefined

    const groupMetadataCache = createGroupMetadataCache({
        groupMetadataStore: new WaGroupMetadataMemoryStore(),
        queryGroupMetadata: async () => ({ participants: [] }),
        logger: createNoopLogger()
    })
    const dispatch = new WaMessageDispatchCoordinator({
        logger: createNoopLogger(),
        serverClock: createServerClock(() => 0),
        getCurrentCredentials: () =>
            ({
                meJid: '5511000000000@s.whatsapp.net',
                meLid: '100000000000001@lid'
            }) as never,
        signalStore: { getRegistrationInfo: async () => null } as never,
        groupMetadataCache,
        chatMetadataStore: new WaChatMetadataMemoryStore(60_000),
        messageSecretStore: { set: async () => undefined } as never,
        fanoutResolver: { resolveGroupParticipantDeviceJids: async () => [] } as never,
        retryTracker: {
            track: async (_meta: unknown, publish: () => Promise<WaMessagePublishResult>) =>
                publish()
        } as never,
        messageClient: {
            publishNode: async (node: BinaryNode): Promise<WaMessagePublishResult> => {
                publishedNode = node
                return {
                    id: node.attrs.id ?? 'STZ-1',
                    attempts: 1,
                    ackNode: { tag: 'ack', attrs: { id: node.attrs.id ?? 'STZ-1' } },
                    ack: { refreshLid: false }
                }
            }
        } as never,
        senderKeyManager: {
            prepareGroupEncryption: async (_groupJid: string, _sender: unknown, pt: Uint8Array) => {
                sentPlaintext = pt
                return {
                    distributionMessage: {},
                    ciphertext: { ciphertext: new Uint8Array([9, 9]) },
                    keyId: 1
                }
            }
        } as never,
        signalProtocol: {} as never,
        buildMessageContent: (content: WaSendMessageContent, ctx?: WaBuildMessageContext) =>
            buildMediaMessageContent(mediaUploadOptions, content, ctx),
        resolvePrivacyTokenNode: async () => null,
        onDirectMessageSent: () => undefined
    } as never)

    const coordinator = new WaMessageCoordinator({
        messageDispatch: dispatch,
        mediaTransfer: {} as never,
        mediaRetry: {} as never,
        mediaUploadOptions,
        logger: createNoopLogger(),
        messageStore: {} as never,
        messageSecretStore: {} as never,
        trustedContactToken: {} as never,
        emitAddon: () => undefined,
        mexSocket: { query: async () => ({ tag: 'iq', attrs: { type: 'result' } }) },
        peerDataOperation: {} as never,
        isGroupHistorySendEnabled: () => true,
        getAbPropNumber: () => 100,
        getOwnJids: () => []
    })

    const callerNode: BinaryNode = { tag: 'meta', attrs: { custom_tag: 'keep-me' } }
    const result = await coordinator.sendCarousel(
        '120363000000000001@g.us',
        {
            body: 'Group Carousel',
            cards: [
                {
                    header: {
                        type: 'image',
                        media: TEXT_ENCODER.encode('group-card'),
                        mimetype: 'image/jpeg',
                        title: 'Slide 1'
                    },
                    buttons: [{ type: 'quick-reply', text: 'Vote', id: 'vote-slide-1' }]
                }
            ]
        },
        {
            id: 'CAROUSEL-STZ-1',
            customNodes: [callerNode]
        }
    )

    assert.equal(result.id, 'CAROUSEL-STZ-1')
    assert.deepEqual(result.cards, [
        { cardIndex: 0, buttonIds: ['vote-slide-1'], quickReplyIds: ['vote-slide-1'] }
    ])

    assert.ok(publishedNode)
    assert.equal(publishedNode.attrs.type, 'text')
    const children = publishedNode.content as readonly BinaryNode[]
    const bizNodes = children.filter((child) => child.tag === 'biz')
    assert.equal(bizNodes.length, 1, 'stanza must contain exactly one <biz> node')
    assert.deepEqual(bizNodes[0], {
        tag: 'biz',
        attrs: {},
        content: [
            {
                tag: 'interactive',
                attrs: { type: 'native_flow', v: '1' },
                content: [
                    {
                        tag: 'native_flow',
                        attrs: { v: '9', name: 'mixed' },
                        content: undefined
                    }
                ]
            }
        ]
    })
    assert.ok(
        children.some((child) => child.tag === 'meta' && child.attrs.custom_tag === 'keep-me'),
        'caller customNodes must be preserved on the published stanza'
    )

    assert.ok(sentPlaintext)
    const decoded = proto.Message.decode(unpadPkcs7(sentPlaintext))
    assert.equal(decoded.interactiveMessage?.body?.text, 'Group Carousel')
    const decodedCards = decoded.interactiveMessage?.carouselMessage?.cards ?? []
    assert.equal(decodedCards.length, 1)
    assert.equal(decodedCards[0].header?.title, 'Slide 1')
})
