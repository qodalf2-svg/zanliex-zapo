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

Optional add-on packages from the `@zapo-js/*` ecosystem:

```bash
# Persistent store - choose one
npm install @zapo-js/store-sqlite better-sqlite3
# or @zapo-js/store-redis ioredis
# or @zapo-js/store-postgres pg
# or @zapo-js/store-mysql mysql2
# or @zapo-js/store-mongo mongodb

# Optional - thumbnails, waveforms, voice-note normalization
npm install @zapo-js/media-utils sharp

# Optional - Rust crypto accelerator (WASM / NAPI)
npm install @zapo-js/native

# Optional - structured logging
npm install pino pino-pretty
```

## Quick Start

```ts
import { ConsoleLogger, createStore, WaClient } from 'zanliex-zapo'
import { createSqliteStore } from '@zapo-js/store-sqlite'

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

## Features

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
