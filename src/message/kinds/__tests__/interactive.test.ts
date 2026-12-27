import assert from 'node:assert/strict'
import test from 'node:test'

import { proto } from '@proto'
import {
    buildInteractiveMessage,
    type WaInteractiveButtonInput,
    type WaSendInteractiveInput
} from 'zanliex-zapo/message'

test('buildInteractiveMessage encodes four Native Flow actions with their resolved ids', () => {
    const input: WaSendInteractiveInput = {
        header: { title: 'Help desk', subtitle: 'Open today' },
        body: 'Choose an action',
        footer: 'Ticket 42',
        buttons: [
            { type: 'quick-reply', text: 'Continue', id: 'next' },
            { type: 'url', text: 'Guide', url: ' https://example.com/guide ' },
            { type: 'copy', text: 'Copy', copyCode: 'A"42' },
            {
                type: 'single-select',
                text: 'Topics',
                sections: [
                    {
                        title: 'Orders',
                        highlightLabel: 'Popular',
                        rows: [
                            {
                                title: 'Track',
                                id: 'track',
                                header: 'Parcel',
                                description: 'Find it'
                            },
                            { title: 'Returns', id: ' ' }
                        ]
                    },
                    { rows: [{ title: 'Contact' }] }
                ]
            },
            { type: 'quick-reply', text: 'Cancel' }
        ]
    }
    const snapshot = structuredClone(input)
    const result = buildInteractiveMessage(input)
    assert.deepEqual(input, snapshot)
    const message = proto.Message.decode(proto.Message.encode(result.message).finish())
    const interactive = message.interactiveMessage
    assert.ok(interactive)
    assert.equal(interactive.header?.title, 'Help desk')
    assert.equal(interactive.header?.subtitle, 'Open today')
    assert.equal(interactive.header?.hasMediaAttachment, false)
    assert.equal(interactive.body?.text, input.body)
    assert.equal(interactive.footer?.text, input.footer)
    assert.equal(interactive.carouselMessage, null)
    const flow = interactive.nativeFlowMessage
    assert.equal(flow?.messageVersion, 1)
    const buttons = flow.buttons ?? []
    assert.deepEqual(
        buttons.map((button) => button.name),
        ['quick_reply', 'cta_url', 'cta_copy', 'single_select', 'quick_reply']
    )
    const [, cancel] = result.quickReplyIds
    const [, returns, contact] = result.singleSelectRowIds
    for (const id of [cancel, returns, contact]) assert.match(id, /^[\da-f-]{36}$/)
    assert.equal(new Set([cancel, returns, contact]).size, 3)
    assert.deepEqual(result.buttonIds, ['next', null, null, null, cancel])
    assert.deepEqual(result.quickReplyIds, ['next', cancel])
    assert.deepEqual(result.singleSelectRowIds, ['track', returns, contact])
    assert.deepEqual(
        buttons.map((button) => JSON.parse(button.buttonParamsJson!)),
        [
            { display_text: 'Continue', id: 'next' },
            {
                display_text: 'Guide',
                url: 'https://example.com/guide',
                merchant_url: 'https://example.com/guide'
            },
            { display_text: 'Copy', copy_code: 'A"42' },
            {
                title: 'Topics',
                sections: [
                    {
                        title: 'Orders',
                        highlight_label: 'Popular',
                        rows: [
                            {
                                title: 'Track',
                                id: 'track',
                                header: 'Parcel',
                                description: 'Find it'
                            },
                            { title: 'Returns', id: returns }
                        ]
                    },
                    { rows: [{ title: 'Contact', id: contact }] }
                ]
            },
            { display_text: 'Cancel', id: cancel }
        ]
    )
})

test('buildInteractiveMessage omits optional fields and rejects ambiguous reply ids', () => {
    const action = { type: 'quick-reply', text: 'Reply', id: 'same' } as const
    const result = buildInteractiveMessage({ body: 'Hello', buttons: [action] })
    assert.equal(result.message.interactiveMessage?.header, undefined)
    assert.equal(result.message.interactiveMessage?.footer, undefined)
    assert.deepEqual(result.singleSelectRowIds, [])
    assert.throws(
        () =>
            buildInteractiveMessage({
                body: 'Hello',
                buttons: [
                    action,
                    {
                        type: 'single-select',
                        text: 'Menu',
                        sections: [{ rows: [{ title: 'Reply', id: 'same' }] }]
                    }
                ]
            }),
        /ids must be unique/
    )
})

test('buildInteractiveMessage rejects invalid content with the failing field path', () => {
    const menu = { type: 'single-select', text: 'Menu' } as const
    const cases: readonly [WaInteractiveButtonInput, RegExp][] = [
        [{ type: 'quick-reply', text: ' ' }, /button\[0\] text/],
        [{ type: 'quick-reply', text: 'OK', id: 5 as never }, /id must be a string/],
        [{ type: 'url', text: 'Open', url: 'javascript:void(0)' }, /http or https/],
        [{ type: 'copy', text: 'Copy', copyCode: ' ' }, /copyCode/],
        [{ type: 'unknown' as never, text: 'Other' }, /unsupported type/],
        [{ ...menu, sections: [] }, /button\[0\] sections/],
        [{ ...menu, sections: [{ rows: [] }] }, /section\[0\] rows/],
        [{ ...menu, sections: [{ rows: [{ title: ' ' }] }] }, /row\[0\] title/],
        [{ ...menu, sections: [{ rows: [{ title: 'Order', id: 7 as never }] }] }, /row\[0\] id/],
        [
            { ...menu, sections: [{ rows: [{ title: 'Order', description: ' ' }] }] },
            /row\[0\] description/
        ]
    ]
    for (const [button, expected] of cases) {
        assert.throws(() => buildInteractiveMessage({ body: 'Hello', buttons: [button] }), expected)
    }
    const buttons = [{ type: 'quick-reply', text: 'OK' }] as const
    assert.throws(() => buildInteractiveMessage({ body: ' ', buttons }), /body/)
    assert.throws(() => buildInteractiveMessage({ body: 'Hello', buttons: [] }), /buttons/)
    assert.throws(
        () => buildInteractiveMessage({ body: 'Hello', buttons, header: { title: ' ' } }),
        /header title/
    )
    assert.throws(() => buildInteractiveMessage({ body: 'Hello', buttons, footer: ' ' }), /footer/)
})
