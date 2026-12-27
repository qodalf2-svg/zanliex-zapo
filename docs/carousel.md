# Typed Carousel Builder (`client.message.sendCarousel`)

`client.message.sendCarousel(jid, input, options)` builds, validates, uploads header media for, and sends an interactive WhatsApp carousel message (`interactiveMessage.carouselMessage`).

## Signature

```ts
client.message.sendCarousel(
    to: string,
    input: WaSendCarouselInput,
    options?: WaSendCarouselOptions
): Promise<WaCarouselPublishResult>
```

- `options` extends `WaSendMessageOptions` flatly (no nested `options` wrapper), so `id`, `quote`, `mentions`, `forward`, `expirationSeconds`, `customNodes`, retry options, etc. work directly.
- Returns `WaCarouselPublishResult`, which extends `WaMessagePublishResult` with `cards: readonly WaCarouselCardButtonResult[]` (`cardIndex`, `buttonIds`, `quickReplyIds`) so callers can correlate incoming quick-reply button taps with auto-generated or explicit button IDs.

## Quick Example (`hscroll`)

```ts
import { readFile } from 'node:fs/promises'

const result = await client.message.sendCarousel('6281234567890@s.whatsapp.net', {
    body: 'Featured catalog',
    cardType: 'hscroll', // default
    cards: [
        {
            header: {
                type: 'image',
                media: await readFile('./item-1.jpg'),
                mimetype: 'image/jpeg',
                title: 'Starter Pack',
                subtitle: 'Most popular'
            },
            body: 'Includes 3 items.',
            footer: 'Tap a button below',
            buttons: [
                { type: 'quick-reply', text: 'Order now' },
                { type: 'url', text: 'View details', url: 'https://example.com/starter' }
            ]
        },
        {
            header: {
                type: 'video',
                media: './demo.mp4',
                mimetype: 'video/mp4',
                title: 'Quick Demo'
            },
            buttons: [
                { type: 'call', text: 'Call support', phoneNumber: '+6281234567890' },
                { type: 'copy', text: 'Copy promo', copyCode: 'ZANLIEX10' }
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
})

// Correlate generated quick-reply ID for card 0:
const orderButtonId = result.cards[0].quickReplyIds[0]
```

## Album Mode (`album`)

```ts
await client.message.sendCarousel(jid, {
    cardType: 'album',
    cards: [
        { header: { type: 'image', media: photo1Bytes, mimetype: 'image/jpeg' } },
        { header: { type: 'image', media: photo2Bytes, mimetype: 'image/jpeg' } }
    ]
})
```

In `'album'` mode (`CarouselCardType.ALBUM_IMAGE`), every card header must have `type: 'image'`. Passing `'video'` or `'gif'` throws before any upload begins.

## Header Media Sources

Each card header accepts the same `WaMediaInput` sources as typed media sends (`Uint8Array | ArrayBuffer | Readable | string` file path) and reuses the standard media upload and optional `WaMediaProcessor` pipeline:

- `type: 'image'` -> uploaded as `image` (`/mms/image`) into `header.imageMessage`.
- `type: 'video'` -> uploaded as `video` (`/mms/video`, with streaming sidecar) into `header.videoMessage`.
- `type: 'gif'` -> uploaded as `gif` (`/mms/gif`, with streaming sidecar) into `header.videoMessage` with `gifPlayback: true`.

Card header uploads run sequentially in card order. If any card upload fails, the entire send fails immediately before any stanza is published (no partial carousel is ever sent).

## Buttons

Each card accepts optional `buttons`:

| Type            | Fields                | Wire `name`   | Wire `buttonParamsJson`                     |
| --------------- | --------------------- | ------------- | ------------------------------------------- |
| `'quick-reply'` | `text`, `id?`         | `quick_reply` | `{ "display_text", "id" }`                  |
| `'url'`         | `text`, `url`         | `cta_url`     | `{ "display_text", "url", "merchant_url" }` |
| `'call'`        | `text`, `phoneNumber` | `cta_call`    | `{ "display_text", "phone_number" }`        |
| `'copy'`        | `text`, `copyCode`    | `cta_copy`    | `{ "display_text", "copy_code" }`           |

- When `buttons` is omitted or empty on a card, `nativeFlowMessage` is omitted from that card's proto.
- When a `quick-reply` button omits `id` (or passes an empty/whitespace `id`), the library generates a UUID and returns it in `result.cards[cardIndex].buttonIds` and `result.cards[cardIndex].quickReplyIds`.

## Stanza `<biz>` Node & `customNodes` Merging

`sendCarousel` always attaches the business interactive node (including when no card has buttons):

```xml
<biz>
  <interactive type="native_flow" v="1">
    <native_flow v="9" name="mixed" />
  </interactive>
</biz>
```

Caller `options.customNodes` are merged safely:

- Non-`<biz>` nodes are kept alongside the library's `<biz>` node.
- Caller `<biz>` nodes containing non-`<interactive>` children are folded into the same `<biz>` node while keeping the library's `<interactive>` child intact.
- An identical `<biz><interactive type="native_flow" v="1"><native_flow v="9" name="mixed"/></interactive></biz>` is deduplicated cleanly.
- A conflicting `<biz><interactive ...>` child (or non-node `<biz>` payload) throws before upload instead of silently overwriting the library node.

## Pre-Upload Validations

All of the following fail before any media upload starts:

- Newsletter recipients (`@newsletter`) are rejected.
- `cards` must contain at least one card.
- `cardType: 'album'` rejects non-image headers (`video`, `gif`).
- Every button `text` and `copy` button `copyCode` must be non-empty.
- Every `url` button must use a valid `http:` or `https:` URL.
- Every `call` button `phoneNumber` must be a valid dialable phone number (7-15 digits, optional leading `+` and standard separators).
- Card count, button count, and text length limits are intentionally **not** hardcoded until verified against live WhatsApp server limits.

## Live WhatsApp Verification Status (Important)

Unit and mock tests verify protobuf serialization, media upload ordering/atomicity, validation rules, and stanza `<biz>` node construction, **not** visual rendering or client acceptance on real WhatsApp phones.

The following behaviors remain **unverified until tested live on real WhatsApp devices**:

1. `native_flow` `mixed` `v="9"` stanza acceptance and rendering across Android, iOS, and WhatsApp Web.
2. `album` (`ALBUM_IMAGE`) carousel mode rendering compared to `hscroll` (`HSCROLL_CARDS`).
3. `video` and `gif` (`gifPlayback: true`) card headers rendering and playback inside carousel cards.
4. Incoming `quick-reply` response payload shape (e.g. `interactiveResponseMessage` / `nativeFlowResponseMessage`) when a real user taps a carousel quick-reply button.
