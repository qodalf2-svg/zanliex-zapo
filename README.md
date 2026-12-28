# zanliex-zapo

High-performance WhatsApp Web TypeScript library — custom fork of [`zapo-js`](https://github.com/vinikjkkj/zapo) maintained by **Zanliex**.

## Upstream Base

- **Upstream repository:** [`vinikjkkj/zapo`](https://github.com/vinikjkkj/zapo)
- **Base release:** `zapo-js@1.14.0` (`cdd1464f09f5ccd9944e501be2902a059efc8c76`)

## Install

```bash
npm install zanliex-zapo
```

Requires Node.js `>=20.9.0`. Zero mandatory runtime dependencies.

Built-in SQLite persistence (`createSingleFileStore` and `createSqliteStore`) is included directly in `zanliex-zapo`:

- **Node.js `>=22.13.0`** — uses the built-in `node:sqlite` driver with zero extra packages.
- **Bun `>=1.4.0`** — uses the built-in `bun:sqlite` driver with zero extra packages.
- **Node.js `20.9` – `22.12`** (or if you prefer the native C++ binding) — install `better-sqlite3` (`npm install better-sqlite3`) and use `createSqliteStore({ path })` or `createSingleFileStore({ path, driver: 'auto' })`.

Optional add-on packages from the upstream `@zapo-js/*` ecosystem:

```bash
# Optional - structured logging
npm install pino pino-pretty
```

> **Using upstream `@zapo-js/*` add-ons (Redis, Postgres, MySQL, Mongo, media-utils, native):**
> Upstream `@zapo-js/*` packages declare `zapo-js` as a peer dependency. To prevent npm from installing upstream `zapo-js@1.14.0` alongside `zanliex-zapo`, alias `zapo-js` to `zanliex-zapo` in your `package.json`:
>
> ```json
> {
>     "dependencies": {
>         "zanliex-zapo": "^1.1.0",
>         "zapo-js": "npm:zanliex-zapo@^1.1.0"
>     }
> }
> ```
>
> Then install with `--legacy-peer-deps` (upstream `@zapo-js/store-*` packages declare `zapo-js@^1.13.0` as a peer dependency, which `zanliex-zapo` satisfies API-wise because it is forked from `zapo-js@1.14.0`):
>
> ```bash
> npm install --legacy-peer-deps @zapo-js/store-redis ioredis
> ```
>
> (Swap in `@zapo-js/store-postgres pg`, `@zapo-js/store-mysql mysql2`, `@zapo-js/store-mongo mongodb`, `@zapo-js/media-utils sharp`, or `@zapo-js/native` as needed.) You do **not** need `@zapo-js/store-sqlite` — SQLite is built into `zanliex-zapo`.

## Quick Start

```ts
import { ConsoleLogger, createSingleFileStore, WaClient } from 'zanliex-zapo'

const store = createSingleFileStore('.auth/state.sqlite')
const client = new WaClient({ store, sessionId: 'default' }, new ConsoleLogger('info'))

client.on('auth_qr', ({ qr }) => {
    console.log('scan this:', qr)
})

client.on('auth_paired', ({ credentials }) => {
    console.log('paired as', credentials.meJid)
})

client.on('message', async (event) => {
    if (event.message?.conversation === 'ping') {
        await client.message.send(event.key.remoteJid, 'pong')
    }
})

await client.connect()
```

Need custom provider routing (for example archiving messages/threads/contacts or choosing the `auto` / `better-sqlite3` driver)? Use `createSqliteStore` directly from `zanliex-zapo`:

```ts
import { ConsoleLogger, createSqliteStore, createStore, WaClient } from 'zanliex-zapo'

const store = createStore({
    backends: {
        sqlite: createSqliteStore({ path: '.auth/state.sqlite' })
    },
    providers: {
        auth: 'sqlite',
        signal: 'sqlite',
        preKey: 'sqlite',
        session: 'sqlite',
        identity: 'sqlite',
        senderKey: 'sqlite',
        appState: 'sqlite',
        privacyToken: 'sqlite',
        messages: 'sqlite',
        threads: 'sqlite',
        contacts: 'sqlite'
    }
})

const client = new WaClient({ store, sessionId: 'default' }, new ConsoleLogger('info'))
await client.connect()
```

## Features

- **Baileys compatibility layer (`zanliex-zapo/baileys`)** — clean, modular, strictly typed Baileys-style facade (`makeWASocket`, `createBaileysSocket`, `useSqliteAuthState`, `DisconnectReason`, `downloadContentFromMessage`, `getContentType`, `normalizeMessageContent`, `jidNormalizedUser`, `relayMessage`, `groupMetadata`, `newsletter*`, and `ev.process`) powered by `WaClient` underneath — see [`docs/baileys-compat.md`](docs/baileys-compat.md).
- **Built-in SQLite store** — zero-dependency persistent auth, Signal, and optional mailbox storage via `createSingleFileStore`, `createSqliteStore`, and `zanliex-zapo/sqlite` (`node:sqlite`, `bun:sqlite`, or optional `better-sqlite3`).
- **Inbound message guard** — deduplicate replays across reconnects and set user and group cooldowns with bounded memory. See [Inbound message guard](docs/inbound-guard.md).
- **Status package builder** — group status, audience markers, and status mentions (`client.status.sendGroupStatus`, `client.status.send`).
- **Group member tag** — set your own member tag in groups (`client.group.setOwnMemberTag`).
- **Carousel builder** — typed carousel cards with media headers and action buttons (`client.message.sendCarousel`) — see [`docs/carousel.md`](docs/carousel.md).
- **Interactive / Native Flow messages** — quick replies, URL/copy buttons, and single-select menus (`client.message.sendInteractive`) — see [`docs/interactive.md`](docs/interactive.md).
- **Album, `MessageBuilder`, list & reply helpers** — `client.message.sendAlbum`, `sendList`, `sendBuilt`, `extractInteractiveResponse` — see [`docs/album-and-helpers.md`](docs/album-and-helpers.md).
- **View-once reader** — unwrap, decrypt, and re-send view-once media (`client.message.readViewOnce`, `forwardViewOnce`) — see [`docs/view-once.md`](docs/view-once.md).
- **Multi-step prompts** — use `m.waitForReply()` to collect answers from one sender in a chat with a timeout, quote check and filter. See [Wait for a reply](docs/wait-for-reply.md).
- **Message serializer** — normalize incoming events with command/args parsing, quoted context, and bound helpers (`parseMessage`, `client.message.serialize`) — see [`docs/message-serializer.md`](docs/message-serializer.md).
- **Mini command router + guards** — zero-dependency command routing with aliases, middleware, bounded cooldowns, and `groupOnly` / `privateOnly` / `ownerOnly` / `adminOnly` / `botAdminOnly` guards (`createCommandRouter`) — see [`docs/command-router.md`](docs/command-router.md).
- **Sticker EXIF builder** — zero-dependency WebP EXIF injection/reading (`addStickerExif`, `readStickerExif`, `stripStickerExif`, `client.message.sendSticker`) — see [`docs/sticker-exif.md`](docs/sticker-exif.md).
- **Chat theme & custom wallpaper** — apply bubble color schemes, solid/stock/animated wallpapers, or auto-uploaded custom images (`client.message.setChatTheme`, `clearChatTheme`, `extractChatThemeSetting`) — see [`docs/chat-theme.md`](docs/chat-theme.md).
- **Custom pairing code (8 chars)** — request branded 8-character link codes like `'ZANXZAPO'` via `client.requestPairingCode(phone, 'ZANXZAPO')`, with code formatter, prefix generator, and phone normalization — see [`docs/custom-pairing.md`](docs/custom-pairing.md).
- **LID / PN resolver & group admin helpers** — `client.resolveJid`, `resolvePn`, `resolveLid`, `client.group.isAdmin`, `isBotAdmin`, `getAdminStatus` — see [`docs/lid-pn-and-admin.md`](docs/lid-pn-and-admin.md).
- **Decrypt recovery** — `decrypt_failure`, `decrypt_recovered`, `decrypt_giveup`, scope-aware reset, and per-peer cooldown — see [`docs/decrypt-recovery.md`](docs/decrypt-recovery.md).
- **Low-memory profile & RSS watchdog** — container-aware RAM presets (`ultra`/`low`/`balanced`) and automatic cache trimming (`createLowMemoryProfile`, `createMemoryWatchdog`) — see [`docs/low-memory-profile.md`](docs/low-memory-profile.md).
- **Graceful shutdown & health snapshot** — `SIGTERM`/`SIGINT` teardown (`client.attachGracefulShutdown`, `attachGracefulShutdown`) and runtime diagnostics (`client.getHealth`, `getHealthSnapshot`) — see [`docs/lifecycle-and-health.md`](docs/lifecycle-and-health.md).
- **Zero `node_modules` single-file bundle** — run `npm run build:bundle` and import `createSingleFileStore` from `dist/bundle/zapo.mjs` to persist auth and sessions with built-in SQLite. See the [starter guide](docs/zero-node-modules.md#keep-auth-and-sessions-in-one-file).

## Development

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

## Maintainers & Credits

- **Maintainers:** [`qodalf2-svg`](https://github.com/qodalf2-svg), [`google-ai-studio-1`](https://github.com/google-ai-studio-1)
- **Upstream:** [`vinikjkkj/zapo`](https://github.com/vinikjkkj/zapo) (`zapo-js`) — core WhatsApp Web protocol, Signal, Noise, and store architecture.

## License

[MIT](LICENSE) © vinikjkkj & Zanliex

## Disclaimer

This project is an independent implementation for engineering and interoperability research. It is not affiliated with or endorsed by WhatsApp.
