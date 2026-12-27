import assert from 'node:assert/strict'
import test from 'node:test'

import { extractButtonId, extractInteractiveResponse } from '@message/kinds/interactive-response'
import type { Proto } from '@proto'

test('extractInteractiveResponse parses nativeFlowResponseMessage through envelopes', () => {
    const wrapped: Proto.IMessage = {
        ephemeralMessage: {
            message: {
                viewOnceMessageV2: {
                    message: {
                        interactiveResponseMessage: {
                            body: { text: 'Selected Option A' },
                            nativeFlowResponseMessage: {
                                name: 'single_select',
                                paramsJson: JSON.stringify({ id: 'opt_a', extra: 42 })
                            }
                        }
                    }
                }
            }
        }
    }

    const parsed = extractInteractiveResponse({ message: wrapped })
    assert.deepEqual(parsed, {
        kind: 'native_flow',
        id: 'opt_a',
        text: 'Selected Option A',
        name: 'single_select',
        params: { id: 'opt_a', extra: 42 },
        paramsJson: '{"id":"opt_a","extra":42}'
    })
    assert.equal(extractButtonId({ message: wrapped }), 'opt_a')
})

test('extractInteractiveResponse parses buttons, template carousel, and list replies', () => {
    const buttonMsg: Proto.IMessage = {
        buttonsResponseMessage: {
            selectedButtonId: 'btn_ping',
            selectedDisplayText: 'Ping'
        }
    }
    assert.deepEqual(extractInteractiveResponse(buttonMsg), {
        kind: 'button',
        id: 'btn_ping',
        text: 'Ping'
    })
    assert.equal(extractButtonId(buttonMsg), 'btn_ping')

    const templateMsg: Proto.IMessage = {
        templateButtonReplyMessage: {
            selectedId: 'card_buy_2',
            selectedDisplayText: 'Buy Now',
            selectedIndex: 0,
            selectedCarouselCardIndex: 2
        }
    }
    assert.deepEqual(extractInteractiveResponse(templateMsg), {
        kind: 'template',
        id: 'card_buy_2',
        text: 'Buy Now',
        selectedIndex: 0,
        selectedCarouselCardIndex: 2
    })
    assert.equal(extractButtonId(templateMsg), 'card_buy_2')

    const listMsg: Proto.IMessage = {
        listResponseMessage: {
            title: 'Pro Plan',
            singleSelectReply: { selectedRowId: 'plan_pro' }
        }
    }
    assert.deepEqual(extractInteractiveResponse(listMsg), {
        kind: 'list',
        id: 'plan_pro',
        text: 'Pro Plan'
    })
    assert.equal(extractButtonId(listMsg), 'plan_pro')
})

test('extractInteractiveResponse returns null for plain text or malformed inputs', () => {
    assert.equal(extractInteractiveResponse(null), null)
    assert.equal(extractInteractiveResponse(undefined), null)
    assert.equal(extractInteractiveResponse({ conversation: 'hello' }), null)
    assert.equal(extractButtonId({ message: { conversation: 'hello' } }), undefined)

    const badJson: Proto.IMessage = {
        interactiveResponseMessage: {
            nativeFlowResponseMessage: {
                name: 'quick_reply',
                paramsJson: '{not-json'
            }
        }
    }
    assert.deepEqual(extractInteractiveResponse(badJson), {
        kind: 'native_flow',
        id: '',
        name: 'quick_reply',
        paramsJson: '{not-json'
    })
    assert.equal(extractButtonId(badJson), undefined)
})
