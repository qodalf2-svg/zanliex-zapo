# Multi-step prompts with `waitForReply`

A serialized message can wait for the next reply from its sender in the same chat. Each answer is another `WaSerializedMessage`, so it has `text`, `buttonId`, `media`, `reply()`, and its own `waitForReply()`.

## Two questions in one command

This example accepts a name and a city. In a group the sender must quote the matching question. In a direct chat they can just type the answer.

```ts
import { WaWaitForReplyError, type WaSerializedMessage } from 'zanliex-zapo'

async function ask(m: WaSerializedMessage, question: string) {
    const prompt = await m.reply(question)
    return m.waitForReply({
        quotedMessageId: m.isGroup ? prompt.id : undefined,
        timeoutMs: 30_000,
        filter: (answer) => answer.kind === 'text' && answer.text.trim().length > 0
    })
}

client.on('message', async (event) => {
    const m = client.message.serialize(event)
    if (m.fromMe || m.isBroadcast || m.isNewsletter || event.offline || m.command !== 'form') return

    try {
        const name = await ask(m, 'What name should I use?')
        const city = await ask(name, 'Which city?')
        await city.reply(`Thanks, ${name.text.trim()} from ${city.text.trim()}!`)
    } catch (error) {
        if (error instanceof WaWaitForReplyError) {
            if (error.code === 'REPLY_TIMEOUT') await m.reply('Time is up. Send !form to restart.')
            return
        }
        console.error(error)
    }
})
```

## Inside a command

[Command router](command-router.md) handlers can use the same helper directly. The reply parser inherits the router's prefixes, so this filter leaves other commands out of the answer.

```ts
router.command('color', async ({ reply, waitForReply }) => {
    await reply('What is your favorite color?')
    const color = await waitForReply({ filter: (m) => m.kind === 'text' && !m.command })
    await color.reply(`You picked ${color.text}.`)
})
```

## Start a wait

- `m.waitForReply(options)` inherits the sender, chat and parser settings from `client.message.serialize(event, settings)`. The pure `parseMessage` function has no connection to a client.
- `client.waitForReply(event, options)` accepts an incoming event or a serialized message. Pass `serializeOptions` to choose parser settings.
- `client.waitForReply('123@s.whatsapp.net', options)` waits for a direct message. For a group, supply the participant explicitly with `client.waitForReply('456@g.us', { senderJid: '123@s.whatsapp.net' })`.
- `client.message.waitForReply` and `client.waitForReply` share the same waits.

Registration is synchronous. Only messages delivered after registration can match. To listen while sending a prompt, start the wait first and abort it if sending fails. A strict quote check needs the ID returned by the send.

## Matching and cleanup

Waits see the same `message` events as other listeners after the [inbound guard](inbound-guard.md). Other handlers still receive each event. Self messages, offline catch-up, peer traffic, broadcasts, newsletters, protocol messages and unknown content are ignored. A message used as a target cannot satisfy its own wait. Device suffixes are ignored and either LID or phone-number JID can match when the message key supplies both.

Use `quotedMessageId` to require a particular prompt's stanza ID. A `filter` returning false skips that answer without restarting the deadline. Filters can be async. The first answer to pass wins, even if an earlier check is still running. A thrown error or rejected filter promise rejects the active wait. Use `signal` from an `AbortController` to cancel a chat flow.

`timeoutMs` defaults to 60,000 and accepts integer milliseconds from 1 through 2,147,483,647. A wait ends on its first match, timeout, cancellation, or connection close. Pending waits are local to a single client and do not survive reconnects or restarts.

Catch `WaWaitForReplyError` and check its `code` to handle each outcome.

- `REPLY_PENDING` means this sender already has a wait in the chat. The earlier wait stays active.
- `REPLY_TIMEOUT` means the deadline expired.
- `REPLY_ABORTED` means the signal was aborted.
- `REPLY_DISCONNECTED` means the client disconnected or cleared its session.

A malformed target or empty quote ID rejects with `TypeError`. An invalid timeout rejects with `RangeError`.
