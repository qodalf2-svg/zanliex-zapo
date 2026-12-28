import assert from 'node:assert/strict'
import test from 'node:test'

import { buildViewOnceRepostContent, extractViewOnce } from '@message/kinds/view-once'
import type { Proto } from '@proto'

test('extractViewOnce unwraps v1, v2, v2Extension, ephemeral, and direct viewOnce media', () => {
    const v1: Proto.IMessage = {
        viewOnceMessage: {
            message: {
                imageMessage: {
                    url: 'https://mmg.whatsapp.net/img',
                    mimetype: 'image/jpeg',
                    caption: 'secret photo',
                    fileLength: 1024,
                    viewOnce: true
                }
            }
        }
    }
    const r1 = extractViewOnce(v1)
    assert.ok(r1)
    assert.equal(r1.kind, 'image')
    assert.equal(r1.caption, 'secret photo')
    assert.equal(r1.mimetype, 'image/jpeg')
    assert.equal(r1.fileLength, 1024)
    assert.equal(r1.isQuoted, false)
    assert.equal(r1.message.imageMessage?.viewOnce, false)
    assert.equal(v1.viewOnceMessage?.message?.imageMessage?.viewOnce, true)

    const v2Ephemeral: Proto.IMessage = {
        ephemeralMessage: {
            message: {
                viewOnceMessageV2: {
                    message: {
                        videoMessage: {
                            url: 'https://mmg.whatsapp.net/vid',
                            mimetype: 'video/mp4',
                            caption: 'clip',
                            seconds: 7
                        }
                    }
                }
            }
        }
    }
    const r2 = extractViewOnce({ message: v2Ephemeral })
    assert.ok(r2)
    assert.equal(r2.kind, 'video')
    assert.equal(r2.seconds, 7)
    assert.equal(r2.message.videoMessage?.viewOnce, false)

    const v2AudioExt: Proto.IMessage = {
        viewOnceMessageV2Extension: {
            message: {
                audioMessage: {
                    url: 'https://mmg.whatsapp.net/vn',
                    mimetype: 'audio/ogg; codecs=opus',
                    ptt: true,
                    seconds: 12,
                    viewOnce: true
                }
            }
        }
    }
    const r3 = extractViewOnce(v2AudioExt)
    assert.ok(r3)
    assert.equal(r3.kind, 'audio')
    assert.equal(r3.ptt, true)
    assert.equal(r3.seconds, 12)
    assert.equal(r3.message.audioMessage?.viewOnce, false)

    const directPtv: Proto.IMessage = {
        ptvMessage: {
            url: 'https://mmg.whatsapp.net/ptv',
            mimetype: 'video/mp4',
            seconds: 5,
            viewOnce: true
        }
    }
    const r4 = extractViewOnce(directPtv)
    assert.ok(r4)
    assert.equal(r4.kind, 'ptv')
    assert.equal(r4.message.ptvMessage?.viewOnce, false)
})

test('extractViewOnce extracts quoted view-once media and respects includeQuoted: false', () => {
    const replyEvent = {
        message: {
            extendedTextMessage: {
                text: '.rvo',
                contextInfo: {
                    stanzaId: 'QUOTED-VO-1',
                    participant: '6281234567890@s.whatsapp.net',
                    quotedMessage: {
                        viewOnceMessageV2: {
                            message: {
                                imageMessage: {
                                    url: 'https://mmg.whatsapp.net/quoted',
                                    mimetype: 'image/png',
                                    caption: 'quoted secret',
                                    viewOnce: true
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    const extracted = extractViewOnce(replyEvent)
    assert.ok(extracted)
    assert.equal(extracted.kind, 'image')
    assert.equal(extracted.caption, 'quoted secret')
    assert.equal(extracted.isQuoted, true)
    assert.equal(extracted.quotedStanzaId, 'QUOTED-VO-1')
    assert.equal(extracted.quotedParticipant, '6281234567890@s.whatsapp.net')
    assert.equal(extracted.message.imageMessage?.viewOnce, false)

    assert.equal(extractViewOnce(replyEvent, { includeQuoted: false }), null)
})

test('extractViewOnce returns null for non-view-once and empty messages', () => {
    assert.equal(extractViewOnce(null), null)
    assert.equal(extractViewOnce(undefined), null)
    assert.equal(extractViewOnce({ conversation: 'halo' }), null)
    assert.equal(
        extractViewOnce({ imageMessage: { mimetype: 'image/jpeg', viewOnce: false } }),
        null
    )
    assert.equal(extractViewOnce({ imageMessage: { mimetype: 'image/jpeg' } }), null)
})

test('buildViewOnceRepostContent builds non-view-once send content for each media kind', () => {
    const bytes = new Uint8Array([1, 2, 3])

    const img = buildViewOnceRepostContent(
        {
            kind: 'image',
            message: { imageMessage: { viewOnce: false } },
            caption: 'orig',
            mimetype: 'image/jpeg',
            isQuoted: false
        },
        bytes,
        'override'
    )
    assert.deepEqual(img, {
        type: 'image',
        media: bytes,
        mimetype: 'image/jpeg',
        caption: 'override'
    })

    const audio = buildViewOnceRepostContent(
        {
            kind: 'audio',
            message: { audioMessage: { viewOnce: false } },
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true,
            seconds: 9,
            isQuoted: true
        },
        bytes
    )
    assert.deepEqual(audio, {
        type: 'audio',
        media: bytes,
        mimetype: 'audio/ogg; codecs=opus',
        seconds: 9,
        ptt: true
    })

    const docExtracted = extractViewOnce({
        viewOnceMessageV2: {
            message: {
                documentMessage: {
                    directPath: '/v/doc',
                    mimetype: 'application/pdf',
                    fileName: 'secret.pdf',
                    caption: 'read once'
                }
            }
        }
    })
    assert.ok(docExtracted)
    assert.equal(docExtracted.kind, 'document')
    assert.equal(docExtracted.fileName, 'secret.pdf')
    assert.deepEqual(buildViewOnceRepostContent(docExtracted, bytes), {
        type: 'document',
        media: bytes,
        mimetype: 'application/pdf',
        fileName: 'secret.pdf',
        caption: 'read once'
    })

    const stickerExtracted = extractViewOnce({
        viewOnceMessageV2: {
            message: {
                stickerMessage: {
                    directPath: '/v/stk',
                    mimetype: 'image/webp',
                    isAnimated: true
                }
            }
        }
    })
    assert.ok(stickerExtracted)
    assert.equal(stickerExtracted.kind, 'sticker')
    assert.equal(stickerExtracted.isAnimated, true)
    assert.deepEqual(buildViewOnceRepostContent(stickerExtracted, bytes), {
        type: 'sticker',
        media: bytes,
        mimetype: 'image/webp',
        isAnimated: true
    })
})
