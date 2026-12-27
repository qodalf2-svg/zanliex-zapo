# Interactive messages

Use `client.message.sendInteractive(to, input, options?)` to send a Native Flow message to an individual or group. The method accepts the same recipient formats and send options as `client.message.send`. It rejects newsletter recipients.

## Quick replies and actions

```ts
import type { WaSendInteractiveInput } from 'zanliex-zapo'

const ticket: WaSendInteractiveInput = {
    header: { title: 'Help desk', subtitle: 'Ticket 42' },
    body: 'Did this answer your question?',
    footer: 'You can reopen the ticket later.',
    buttons: [
        { type: 'quick-reply', text: 'Yes', id: 'resolved' },
        { type: 'quick-reply', text: 'I need more help' },
        { type: 'url', text: 'Read the guide', url: 'https://example.com/help' },
        { type: 'copy', text: 'Copy ticket number', copyCode: 'T-42' }
    ]
}

const sent = await client.message.sendInteractive(jid, ticket, { quote: incoming })
const followUpId = sent.quickReplyIds[1]
```

The body and at least one button are required. The text header, its subtitle and the footer are optional. A header needs a title. URL buttons accept HTTP and HTTPS. Copy buttons preserve the supplied code, including spaces. Text fields must contain a non-whitespace character when supplied.

## Single-select menu

```ts
const menu = await client.message.sendInteractive(jid, {
    body: 'Which topic do you need help with?',
    buttons: [
        {
            type: 'single-select',
            text: 'Choose a topic',
            sections: [
                {
                    title: 'Orders',
                    highlightLabel: 'Popular',
                    rows: [
                        { title: 'Track a parcel', description: 'Check delivery', id: 'track' },
                        { title: 'Return an item', id: 'return' }
                    ]
                },
                { rows: [{ header: 'Other', title: 'Talk to support' }] }
            ]
        }
    ]
})

const contactId = menu.singleSelectRowIds[2]
```

A menu needs at least one section. Each section needs at least one row with a title. The library maps the button's `text` to the menu title and `highlightLabel` to `highlight_label`.

## Matching replies

`WaInteractivePublishResult` includes the usual stanza ID and acknowledgement fields plus three lists.

- `buttonIds` aligns with the input buttons. Only quick replies have IDs here. Other entries are `null`.
- `quickReplyIds` contains the quick replies in button order.
- `singleSelectRowIds` contains row IDs in button, section and row order.

Quick replies and rows receive UUIDs when their IDs are missing or blank. Use explicit IDs for stable routing across sends. All reply and row IDs in one message must be unique.

## Build without sending

```ts
import { buildInteractiveMessage } from 'zanliex-zapo/message'

const built = buildInteractiveMessage(ticket)
await client.message.send(jid, built.message)
```

The builder is also exported from `zanliex-zapo`. It returns the protobuf message and the same three ID lists. Send the built message directly to preserve generated IDs. Calling the builder again generates fresh IDs.

The dispatcher adds the Native Flow business node. It merges compatible `customNodes` into one `biz` node and rejects conflicting interactive children. No manual stanza or JSON construction is needed.

The local test server verifies message contents, reply IDs and stanza metadata in direct and group chats. Rendering and tap responses on WhatsApp devices still need live verification.
