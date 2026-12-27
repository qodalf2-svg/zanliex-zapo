# Built-in Message Serializer (`parseMessage` / `client.message.serialize`)

`zanliex-zapo` includes a zero-dependency typed message serializer that normalizes `WaIncomingMessageEvent` into a flat, bot-ready object with parsed text, commands, arguments, mentions, media metadata, interactive button IDs, quoted messages, and bound action helpers.

## Pure Parsing (`parseMessage`)

```ts
import { parseMessage } from 'zanliex-zapo'

client.on('message', (event) => {
    const m = parseMessage(event, { prefixes: ['.', '!', '/'] })
    console.log(m.senderJid, m.command, m.args, m.buttonId, m.quoted?.text)
})
```

## Bound Serializer (`client.message.serialize`)

```ts
import { randomUUID } from 'node:crypto'

client.on('message', async (event) => {
    const m = client.message.serialize(event)

    if (m.command === 'ping') {
        await m.react('⚡')
        await m.reply('pong!')
        return
    }

    if (m.command === 'save' && m.quoted?.media) {
        try {
            await m.quoted.downloadToFile(`./${randomUUID()}.bin`, { maxBytes: 10 * 1024 * 1024 })
        } catch {
            await m.reply('Could not save the attachment. The size limit is 10 MiB.')
            return
        }
        await m.reply('Saved the attachment.')
    }
})
```

## Saving media with a size limit

`m.downloadToFile(path, options)` saves the current message's media. Use
`m.quoted.downloadToFile(path, options)` for the message it replies to. Choose
a path in an existing directory and use a unique name for each download you want to keep.

Without the serializer, call `client.message.downloadToFile(event, path, options)`.
For a saved message you can also use the standalone helper.

```ts
import { downloadMediaMessageToFile } from 'zanliex-zapo'

await downloadMediaMessageToFile(message, './document.pdf', {
    maxBytes: 10 * 1024 * 1024,
    signal: AbortSignal.timeout(60_000)
})
```

The optional `maxBytes` limit counts decrypted bytes. A declared `fileLength` over
the limit stops the request before it reaches the CDN. The stream also checks the
actual byte count when the length is missing or inaccurate. The same limit applies
to `download` and `downloadBytes` when supplied.

File downloads stream into a private temporary directory alongside the destination.
After the stream and its integrity checks finish, the completed file replaces the
destination. A failed or cancelled download removes the temporary data and leaves
an existing destination intact.
