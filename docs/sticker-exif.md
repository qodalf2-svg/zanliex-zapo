# Sticker EXIF Builder

Zero-dependency, pure `Uint8Array` WhatsApp sticker EXIF builder, injector, reader, and stripper for WebP stickers (static lossy `VP8`, static lossless `VP8L`, and extended/animated `VP8X`).

## Quick Usage — `client.message.sendSticker`

```ts
import { readFile } from 'node:fs/promises'

const webp = await readFile('./sticker.webp')

await client.message.sendSticker(chatJid, webp, {
    packName: 'Zanliex Pack',
    author: 'Akira',
    emojis: ['✨'],
    quote: event
})
```

You can also pass a file path, `ArrayBuffer`, or `Readable` stream, or use `client.message.send` directly with `exif`:

```ts
await client.message.send(chatJid, {
    type: 'sticker',
    media: './sticker.webp',
    exif: {
        packId: 'com.zanliex.pack1',
        packName: 'Zanliex Pack',
        author: 'Akira',
        emojis: ['🔥']
    }
})
```

## Standalone Buffer Helpers

```ts
import { addStickerExif, buildStickerExif, readStickerExif, stripStickerExif } from 'zanliex-zapo'

const tagged = addStickerExif(rawWebpBytes, {
    packName: 'My Pack',
    author: 'Zanliex',
    emojis: ['😎']
})

const meta = readStickerExif(tagged)
// { packId, packName: 'My Pack', author: 'Zanliex', publisher: 'Zanliex', emojis: ['😎'], raw }

const clean = stripStickerExif(tagged)
const rawExifChunk = buildStickerExif({ packName: 'My Pack', author: 'Zanliex' })
```

## Format Support

- **Simple lossy (`VP8 `)** and **simple lossless (`VP8L`)** WebP inputs are automatically upgraded to extended `VP8X` with accurate canvas dimensions and preserved alpha flags.
- **Extended (`VP8X`)** and **animated (`ANIM`/`ANMF`)** WebP inputs keep all animation chunks and `firstFrameLength` offsets intact, replacing any existing `EXIF` chunk cleanly.
