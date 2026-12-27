# Built-in View-Once Reader (`readViewOnce` / `forwardViewOnce`)

`zanliex-zapo` includes built-in helpers for unwrapping, downloading, and re-sending view-once media messages (`image`, `video`, `audio`/voice notes, and `ptv`), supporting `viewOnceMessage`, `viewOnceMessageV2`, `viewOnceMessageV2Extension`, nested `ephemeralMessage`/`deviceSentMessage` wrappers, and replied (`quotedMessage`) view-once messages.

## Inspecting View-Once Payloads

```ts
import { extractViewOnce } from 'zanliex-zapo'

client.on('message', (event) => {
    const rvo = extractViewOnce(event)
    if (!rvo) return

    console.log(rvo.kind, rvo.caption, rvo.isQuoted)
})
```

Pass `{ includeQuoted: false }` to inspect only direct view-once messages and ignore replies.

## Downloading Decrypted Bytes

```ts
client.on('message', async (event) => {
    const rvo = await client.message.readViewOnce(event)
    console.log(rvo.kind, rvo.mimetype, rvo.bytes.byteLength)
})
```

## Re-sending Without `viewOnce`

```ts
client.on('message', async (event) => {
    if (!extractViewOnce(event)) return
    await client.message.forwardViewOnce(event.key.remoteJid!, event, {
        caption: 'Opened view-once media'
    })
})
```
