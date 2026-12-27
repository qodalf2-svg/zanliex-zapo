import assert from 'node:assert/strict'
import test from 'node:test'

import {
    extractMessageText,
    extractQuotedMessage,
    parseMessage,
    type WaIncomingMessageLike
} from '@message/kinds/serializer'

function makeEvent(
    message: WaIncomingMessageLike['message'],
    overrides: Partial<WaIncomingMessageLike['key']> = {}
): WaIncomingMessageLike {
    return {
        key: {
            remoteJid: '120363000000000@g.us',
            id: 'MSG-100',
            fromMe: false,
            participant: '265305196646410@lid',
            participantAlt: '6288980286430@s.whatsapp.net',
            isGroup: true,
            isBroadcast: false,
            isNewsletter: false,
            ...overrides
        },
        pushName: 'Akira',
        timestampSeconds: 1_700_000_000,
        message
    }
}

test('parseMessage extracts text, command, args, mentions, forwarding, and quoted media', () => {
    const event = makeEvent({
        extendedTextMessage: {
            text: '.Sticker   pack1   author1',
            contextInfo: {
                mentionedJid: ['6281111111111@s.whatsapp.net'],
                isForwarded: true,
                forwardingScore: 2,
                stanzaId: 'QUOTED-1',
                participant: '6282222222222@s.whatsapp.net',
                quotedMessage: {
                    viewOnceMessageV2: {
                        message: {
                            imageMessage: {
                                mimetype: 'image/jpeg',
                                caption: 'rahasia',
                                fileLength: 4096,
                                viewOnce: true
                            }
                        }
                    }
                }
            }
        }
    })

    const parsed = parseMessage(event)
    assert.equal(parsed.id, 'MSG-100')
    assert.equal(parsed.chatJid, '120363000000000@g.us')
    assert.equal(parsed.senderJid, '265305196646410@lid')
    assert.equal(parsed.senderAltJid, '6288980286430@s.whatsapp.net')
    assert.equal(parsed.pushName, 'Akira')
    assert.equal(parsed.isGroup, true)
    assert.equal(parsed.kind, 'text')
    assert.equal(parsed.prefix, '.')
    assert.equal(parsed.command, 'sticker')
    assert.deepEqual(parsed.args, ['pack1', 'author1'])
    assert.equal(parsed.argText, 'pack1   author1')
    assert.deepEqual(parsed.mentionedJids, ['6281111111111@s.whatsapp.net'])
    assert.equal(parsed.isForwarded, true)
    assert.equal(parsed.forwardingScore, 2)

    assert.ok(parsed.quoted)
    assert.equal(parsed.quoted.id, 'QUOTED-1')
    assert.equal(parsed.quoted.senderJid, '6282222222222@s.whatsapp.net')
    assert.equal(parsed.quoted.kind, 'image')
    assert.equal(parsed.quoted.caption, 'rahasia')
    assert.equal(parsed.quoted.isViewOnce, true)
    assert.equal(parsed.quoted.media?.fileLength, 4096)
})

test('parseMessage handles interactive response buttonId and custom prefixes', () => {
    const event = makeEvent(
        {
            interactiveResponseMessage: {
                body: { text: 'Pilih Menu' },
                nativeFlowResponseMessage: {
                    name: 'quick_reply',
                    paramsJson: JSON.stringify({ id: 'buy_item_1' })
                }
            }
        },
        { remoteJid: '6281234567890@s.whatsapp.net', participant: undefined, isGroup: false }
    )

    const parsed = parseMessage(event)
    assert.equal(parsed.kind, 'interactive_response')
    assert.equal(parsed.buttonId, 'buy_item_1')
    assert.equal(parsed.text, 'Pilih Menu')
    assert.equal(parsed.command, undefined)

    const customCmd = parseMessage(makeEvent({ conversation: '>>Ping now' }), {
        prefixes: ['>>'],
        caseSensitiveCommand: true
    })
    assert.equal(customCmd.prefix, '>>')
    assert.equal(customCmd.command, 'Ping')
    assert.deepEqual(customCmd.args, ['now'])
})

test('parseMessage unwraps ephemeral viewOnceMessageV2Extension voice notes', () => {
    const event = makeEvent({
        ephemeralMessage: {
            message: {
                viewOnceMessageV2Extension: {
                    message: {
                        audioMessage: {
                            mimetype: 'audio/ogg; codecs=opus',
                            ptt: true,
                            seconds: 14,
                            viewOnce: true
                        }
                    }
                }
            }
        }
    })

    const parsed = parseMessage(event)
    assert.equal(parsed.kind, 'audio')
    assert.equal(parsed.isViewOnce, true)
    assert.equal(parsed.media?.ptt, true)
    assert.equal(parsed.media?.seconds, 14)
})

test('extractMessageText and extractQuotedMessage handle null and plain inputs cleanly', () => {
    assert.equal(extractMessageText(null), '')
    assert.equal(extractMessageText({ imageMessage: { caption: 'foto' } }), 'foto')
    assert.equal(extractQuotedMessage(null), null)
    assert.equal(extractQuotedMessage({ conversation: 'no quote' }), null)
})
