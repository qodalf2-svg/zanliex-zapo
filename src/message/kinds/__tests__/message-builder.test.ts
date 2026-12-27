import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveButtonAddonKind } from '@message/encode/content'
import { buildListMessage, MessageBuilder } from '@message/kinds/message-builder'
import { proto } from '@proto'

test('MessageBuilder builds full nativeFlow interactive proto with clean biz detection', () => {
    const built = new MessageBuilder()
        .title('Zanliex Store')
        .subtitle('Promo')
        .body('Pilih menu di bawah')
        .footer('zanliex-zapo')
        .quickReply('menu_1', 'Order')
        .url('Website', 'https://zanxcode.web.id')
        .call('Support', '+6281234567890')
        .copy('Salin Promo', 'ZANX50')
        .singleSelect('Kategori', [
            {
                title: 'Utama',
                highlightLabel: 'Hot',
                rows: [{ id: 'cat_1', title: 'VPS', description: 'Cepat' }]
            }
        ])
        .sendLocation('Kirim Lokasi')
        .limitedTimeOffer({
            text: 'Flash Sale',
            url: 'https://zanxcode.web.id/promo',
            copyCode: 'FLASH50',
            expirationTimeMs: 1_800_000_000_000
        })
        .build()

    assert.equal(resolveButtonAddonKind(built), 'interactive')
    const interactive = built.interactiveMessage!
    assert.equal(interactive.header?.title, 'Zanliex Store')
    assert.equal(interactive.header?.subtitle, 'Promo')
    assert.equal(interactive.body?.text, 'Pilih menu di bawah')
    assert.equal(interactive.footer?.text, 'zanliex-zapo')

    const buttons = interactive.nativeFlowMessage?.buttons ?? []
    assert.equal(buttons.length, 6)
    assert.deepEqual(
        buttons.map((b) => b.name),
        ['quick_reply', 'cta_url', 'cta_call', 'cta_copy', 'single_select', 'send_location']
    )
    assert.deepEqual(JSON.parse(buttons[2].buttonParamsJson!), {
        display_text: 'Support',
        phone_number: '+6281234567890'
    })
    assert.deepEqual(JSON.parse(buttons[3].buttonParamsJson!), {
        display_text: 'Salin Promo',
        copy_code: 'ZANX50'
    })
    assert.deepEqual(JSON.parse(interactive.nativeFlowMessage!.messageParamsJson!), {
        limited_time_offer: {
            text: 'Flash Sale',
            url: 'https://zanxcode.web.id/promo',
            copy_code: 'FLASH50',
            expiration_time: 1_800_000_000_000
        }
    })

    const encoded = proto.Message.encode(built).finish()
    const decoded = proto.Message.decode(encoded)
    assert.equal(decoded.interactiveMessage?.nativeFlowMessage?.buttons?.length, 6)
})

test('MessageBuilder validates required body, buttons, URLs, phones, duplicate ids, and merges messageParams', () => {
    assert.throws(() => new MessageBuilder().quickReply('a', 'A').build(), /requires body/)
    assert.throws(() => new MessageBuilder().body('hi').build(), /at least one button/)
    assert.throws(() => new MessageBuilder().url('Bad', 'javascript:alert(1)'), /http or https/)
    assert.throws(() => new MessageBuilder().call('Bad', 'abc'), /phoneNumber is invalid/)
    assert.throws(
        () => new MessageBuilder().limitedTimeOffer({ text: 'Sale', expirationTimeMs: -10 }),
        /positive finite number/
    )
    assert.throws(
        () =>
            new MessageBuilder()
                .body('hi')
                .quickReply('dup', 'One')
                .singleSelect('Menu', [{ rows: [{ id: 'dup', title: 'Two' }] }])
                .build(),
        /must be unique/
    )

    const merged = new MessageBuilder()
        .body('Promo')
        .quickReply('go', 'Go')
        .messageParams({ custom_flag: true })
        .limitedTimeOffer({ text: 'Flash' })
        .build()
    assert.deepEqual(JSON.parse(merged.interactiveMessage!.nativeFlowMessage!.messageParamsJson!), {
        custom_flag: true,
        limited_time_offer: { text: 'Flash' }
    })
})

test('buildListMessage builds valid SINGLE_SELECT listMessage with list biz detection', () => {
    const msg = buildListMessage({
        title: 'Menu',
        body: 'Pilih item',
        buttonText: 'Buka List',
        footer: 'Footer',
        sections: [
            {
                title: 'Section 1',
                rows: [
                    { id: 'r1', title: 'Row 1', description: 'Desc 1' },
                    { id: 'r2', title: 'Row 2' }
                ]
            }
        ]
    })

    assert.equal(resolveButtonAddonKind(msg), 'list')
    assert.equal(msg.listMessage?.listType, proto.Message.ListMessage.ListType.SINGLE_SELECT)
    assert.equal(msg.listMessage?.buttonText, 'Buka List')
    assert.equal(msg.listMessage?.sections?.[0]?.rows?.[0]?.rowId, 'r1')

    assert.throws(
        () => buildListMessage({ body: 'hi', buttonText: 'Open', sections: [] }),
        /non-empty array/
    )
})
