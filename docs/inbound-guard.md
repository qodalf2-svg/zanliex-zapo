# Inbound message guard

Enable the guard once when creating a client. The example below ignores replayed messages for two minutes, allows one message per sender per second across chats, and spaces messages from any users in the same group by 250 ms.

```ts
import { createStore, WaClient } from 'zanliex-zapo'

const client = new WaClient({
    store: createStore(),
    sessionId: 'bot',
    inboundGuard: {
        dedupTtlMs: 120_000,
        userCooldownMs: 1_000,
        groupCooldownMs: 250
    }
})

client.on('message', async ({ key, message }) => {
    if (!key.fromMe && message?.conversation === '!ping') {
        await client.message.send(key.remoteJid, 'pong')
    }
})

await client.connect()
```

Omit `inboundGuard` or set it to `false` to preserve the original event stream. Set it to `true` for deduplication alone. The same exports work in the standalone `zapo.mjs` bundle.

## What reaches a listener

The client checks decrypted direct and group messages before dispatching the `message` event. Every listener on that event sees the filtered stream, including plugins. The guard leaves acknowledgments, persistence, decryption recovery, and separate events such as `message_protocol` alone. Self messages, broadcasts, newsletters, peer traffic, protocol messages, and events without a message or identifiable sender pass through without consuming slots.

- The dedup key combines the chat, sender and message ID. Device suffixes are ignored. When WhatsApp supplies both LID and phone-number JIDs, either address matches the same slot. Messages without IDs still go through cooldown checks.
- A replay never renews its deadline. A message rejected during cooldown still counts as seen, so a later replay cannot run it within the dedup window.
- Only allowed messages start cooldowns. A busy group does not consume a rejected sender's personal cooldown. A sender on cooldown does not delay other members.

## Limits and reconnects

- `dedupTtlMs` defaults to 120,000. Set it to 0 to disable deduplication.
- `userCooldownMs` and `groupCooldownMs` each default to 0 (off). Durations are nonnegative integer milliseconds measured at arrival.
- `maxDedupEntries` defaults to 2,048. `maxCooldownEntries` defaults to 512 for each enabled cooldown. Capacities must be positive integers. On small hosts, spread `profile.helpers.inboundGuard` from the [low-memory profile](low-memory-profile.md) into the guard options.
- Each enabled check uses a ring buffer and a lookup map. The guard keeps identifiers and deadlines only, with no per-message timers. At capacity the oldest slot is reused even if its deadline has yet to pass.
- Reconnect with the same client to retain the windows. Logout cleanup, a new client or a process restart resets them. Use persistent idempotency keys for operations that must survive a restart.
- `client.inboundGuard?.stats()` reports rejection counters and occupied slots. Expired slots stop matching immediately and remain allocated until reused. `client.inboundGuard?.clear()` drops the entries and resets the counters.

## Apply cooldowns only to commands

If other listeners need every message, omit the client option. Create one guard outside the handler and check only matching commands.

```ts
import { createInboundGuard } from 'zanliex-zapo'

const commands = createInboundGuard({ userCooldownMs: 1_000 })
client.on('message', async (event) => {
    if (event.key.fromMe || event.message?.conversation !== '!ping') return
    if (commands.check(event) !== 'allow') return
    await client.message.send(event.key.remoteJid, 'pong')
})
```

The synchronous check returns `allow`, `duplicate`, `user_cooldown`, or `group_cooldown`. Call it once per candidate message before starting asynchronous work.
