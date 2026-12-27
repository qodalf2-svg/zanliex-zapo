# Mini Command Router + Guard (`createCommandRouter`)

`zanliex-zapo` includes a zero-dependency command router built on top of `client.message.serialize` and `client.group.getAdminStatus`, with built-in guards (`groupOnly`, `privateOnly`, `ownerOnly`, `adminOnly`, `botAdminOnly`), aliases, middleware, and bounded cooldowns.

## Quick Start

```ts
import { createCommandRouter, WaClient } from 'zanliex-zapo'

const client = new WaClient({ store, sessionId: 'default' })

const router = createCommandRouter({
    prefixes: ['.', '!', '/'],
    owners: ['6281234567890'],
    onDenied: async ({ reason, retryAfterMs, reply }) => {
        if (reason === 'cooldown') {
            await reply(`Wait ${Math.ceil((retryAfterMs ?? 0) / 1000)}s before using this again.`)
            return
        }
        await reply(`Blocked by guard: ${reason}`)
    }
})
    .command('ping', async ({ reply }) => {
        await reply('pong!')
    })
    .command({
        name: 'kick',
        aliases: ['remove'],
        groupOnly: true,
        adminOnly: true,
        botAdminOnly: true,
        cooldownMs: 3000,
        run: async ({ m, reply }) => {
            await reply(`Targets: ${m.mentionedJids.join(', ')}`)
        }
    })

const detach = router.attach(client)
await client.connect()
```

## Guards & Options

| Option / Guard          | Default             | Description                                                                  |
| :---------------------- | :------------------ | :--------------------------------------------------------------------------- |
| `aliases`               | `[]`                | Alternative command names resolved to the same handler                       |
| `groupOnly`             | `false`             | Restrict command to group chats (`reason: 'group_only'`)                     |
| `privateOnly`           | `false`             | Restrict command to 1:1 chats (`reason: 'private_only'`)                     |
| `ownerOnly`             | `false`             | Allow only `owners` (LID/PN-aware via `areSameUserJids` and `resolveJid`)    |
| `adminOnly`             | `false`             | Require sender to be group admin (uses single `client.group.getAdminStatus`) |
| `botAdminOnly`          | `false`             | Require bot to be group admin (shared with `adminOnly` metadata fetch)       |
| `cooldownMs`            | `defaultCooldownMs` | Per-command cooldown in milliseconds (`0` disables default cooldown)         |
| `cooldownScope`         | `'user'`            | `'user'`, `'chat'`, or `'chat_user'`                                         |
| `ownerBypassesCooldown` | `true`              | Skip cooldown enforcement for configured `owners`                            |
| `onDenied`              | `undefined`         | Callback invoked whenever any guard or cooldown rejects a command            |
| `onError`               | `undefined`         | Callback invoked when a command handler or middleware throws                 |
| `onUnknownCommand`      | `undefined`         | Callback invoked when a message has a valid prefix but no matching command   |

## Middleware & Inspection

```ts
router.use(async (ctx, next) => {
    console.log(`[cmd] ${ctx.command} from ${ctx.m.senderJid}`)
    await next()
})

const commands = router.list() // all unique registered commands (for .menu / .help)
```
