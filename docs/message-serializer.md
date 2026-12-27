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
client.on('message', async (event) => {
    const m = client.message.serialize(event)

    if (m.command === 'ping') {
        await m.react('⚡')
        await m.reply('pong!')
        return
    }

    if (m.command === 'save' && m.quoted?.media) {
        const bytes = await m.quoted.downloadBytes()
        await m.reply({
            type: 'image',
            media: bytes,
            mimetype: m.quoted.media.mimetype
        })
    }
})
```
