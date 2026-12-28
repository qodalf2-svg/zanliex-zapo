<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./.github/assets/banner-light.svg" />
    <img alt="zanliex-zapo" src="./.github/assets/banner-dark.svg" width="100%" />
  </picture>

<br /><br />

  <a href="https://www.npmjs.com/package/zanliex-zapo">
    <img src="https://img.shields.io/npm/v/zanliex-zapo?style=flat-square&logo=npm&logoColor=white&color=22c55e&labelColor=161b22" alt="npm version" />
  </a>
  <a href="https://github.com/qodalf2-svg/zanliex-zapo/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/qodalf2-svg/zanliex-zapo/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI&labelColor=161b22" alt="CI" />
  </a>
  <a href="https://nodejs.org">
    <img src="https://img.shields.io/badge/Node.js-%3E%3D20.9.0-339933?style=flat-square&logo=nodedotjs&logoColor=white&labelColor=161b22" alt="Node.js >= 20.9.0" />
  </a>
  <img src="https://img.shields.io/badge/Runtime_Deps-0-38bdf8?style=flat-square&labelColor=161b22" alt="Zero runtime dependencies" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-a855f7?style=flat-square&labelColor=161b22" alt="MIT License" />
  </a>
  <a href="https://whatsapp.com/channel/0029Vb9noMi1dAwBYFjvAx26">
    <img src="https://img.shields.io/badge/WhatsApp_Channel-zanliex_fomo_dev_dev_an-25D366?style=flat-square&logo=whatsapp&logoColor=white&labelColor=161b22" alt="WhatsApp Channel" />
  </a>

  <p>
    <strong>High-performance WhatsApp Web TypeScript library</strong> — custom fork of
    <a href="https://github.com/vinikjkkj/zapo"><code>zapo-js</code></a> maintained by
    <strong>Zanliex</strong>.
  </p>

  <p>
    <a href="#installation">Install</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#features">Features</a> ·
    <a href="#package-exports">Exports</a> ·
    <a href="docs/README.md">Docs</a> ·
    <a href="#community--contact">Community &amp; Contact</a>
  </p>
</div>

---

## Highlights

- **Zero mandatory runtime dependencies** — clean, lightweight footprint under 8 MB on npm with optional single-file bundle (`dist/bundle/zapo.mjs`) for zero-`node_modules` deployments.
- **Built-in SQLite persistence** — single-file auth, Signal, and optional mailbox storage out of the box via `node:sqlite`, `bun:sqlite`, or optional `better-sqlite3`.
- **Two clean APIs, one fast engine** — use the strictly typed **Modular Socket API** (`zanliex-zapo/socket`) for familiar event-driven bots, or the native **`WaClient`** coordinator API directly.
- **Production-ready bot toolkit** — interactive/native-flow builders, carousels, albums, view-once helpers, sticker EXIF, LID/PN resolver, anti-call, inbound guard, decrypt recovery, and low-memory watchdogs.

---

## Installation

```bash
npm install zanliex-zapo
```

Requires **Node.js `>=20.9.0`** (or **Bun `>=1.4.0`**).

### Built-in SQLite Drivers

| Runtime                      | Built-in Driver  | Extra Install Needed         |
| :--------------------------- | :--------------- | :--------------------------- |
| **Node.js `>=22.13.0`**      | `node:sqlite`    | None                         |
| **Bun `>=1.4.0`**            | `bun:sqlite`     | None                         |
| **Node.js `20.9` – `22.12`** | `better-sqlite3` | `npm install better-sqlite3` |

### Optional Packages

```bash
# Structured logging
npm install pino pino-pretty
```

<details>
<summary><strong>Using upstream <code>@zapo-js/*</code> add-ons (Redis, Postgres, MySQL, Mongo, media-utils, native)</strong></summary>

Upstream `@zapo-js/*` packages declare `zapo-js` as a peer dependency. Alias `zapo-js` to `zanliex-zapo` in your `package.json` so npm does not install upstream `zapo-js` alongside `zanliex-zapo`:

```json
{
    "dependencies": {
        "zanliex-zapo": "^1.2.1",
        "zapo-js": "npm:zanliex-zapo@^1.2.1"
    }
}
```

Then install with `--legacy-peer-deps`:

```bash
npm install --legacy-peer-deps @zapo-js/store-redis ioredis
```

Swap in `@zapo-js/store-postgres pg`, `@zapo-js/store-mysql mysql2`, `@zapo-js/store-mongo mongodb`, `@zapo-js/media-utils sharp`, or `@zapo-js/native` as needed. You do **not** need `@zapo-js/store-sqlite` — SQLite is built into `zanliex-zapo`.

</details>

---

## Quick Start

### Option 1 — Modular Socket API (`zanliex-zapo/socket`)

Recommended for fast bot development with familiar `makeWASocket` ergonomics and direct access to `sock.client` underneath. See [`docs/socket-api.md`](docs/socket-api.md).

```ts
import makeWASocket, { DisconnectReason, useSqliteAuthState } from 'zanliex-zapo/socket'

const { state, saveCreds } = useSqliteAuthState('.auth/session.sqlite')
const sock = makeWASocket({ auth: state })

sock.ev.on('creds.update', saveCreds)

sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) console.log('Scan QR:', qr)
    if (connection === 'open') console.log('Connected as', sock.user?.id)
    if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode
        console.log('Disconnected:', code, code !== DisconnectReason.loggedOut)
    }
})

sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const msg of messages) {
        const text = msg.message?.conversation
        if (text === 'ping' && msg.key.remoteJid) {
            await sock.sendMessage(msg.key.remoteJid, { text: 'pong' }, { quoted: msg })
        }
    }
})
```

### Option 2 — Native `WaClient` API (`zanliex-zapo`)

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

<details>
<summary><strong>Custom SQLite provider routing (archiving messages, threads &amp; contacts)</strong></summary>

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

</details>

---

## Features

### Core & Connection

| Feature                        | Highlights                                                                                                         | Guide                                                    |
| :----------------------------- | :----------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------- |
| **Modular Socket API**         | `makeWASocket`, `createSocket`, `useSqliteAuthState`, `ev.process`, `relayMessage`, `groupMetadata`, `newsletter*` | [`docs/socket-api.md`](docs/socket-api.md)               |
| **Built-in SQLite Store**      | Zero-dep `createSingleFileStore`, `createSqliteStore`, and `zanliex-zapo/sqlite`                                   | [`#installation`](#installation)                         |
| **Custom Pairing Code**        | Branded 8-character link codes (`client.requestPairingCode(phone, 'ZANXZAPO')`)                                    | [`docs/custom-pairing.md`](docs/custom-pairing.md)       |
| **Zero `node_modules` Bundle** | Single-file `dist/bundle/zapo.mjs` + optional Rust core with automatic JS fallback                                 | [`docs/zero-node-modules.md`](docs/zero-node-modules.md) |

### Messaging & Rich Media

| Feature                       | Highlights                                                                                  | Guide                                                    |
| :---------------------------- | :------------------------------------------------------------------------------------------ | :------------------------------------------------------- |
| **Interactive / Native Flow** | Quick replies, URL/copy buttons, and single-select menus (`client.message.sendInteractive`) | [`docs/interactive.md`](docs/interactive.md)             |
| **Typed Carousel Builder**    | Multi-card media carousels with action buttons (`client.message.sendCarousel`)              | [`docs/carousel.md`](docs/carousel.md)                   |
| **Album & `MessageBuilder`**  | `sendAlbum`, `sendList`, `sendBuilt`, and `extractInteractiveResponse`                      | [`docs/album-and-helpers.md`](docs/album-and-helpers.md) |
| **View-Once Reader**          | Unwrap, decrypt, and forward view-once media (`readViewOnce`, `forwardViewOnce`)            | [`docs/view-once.md`](docs/view-once.md)                 |
| **Sticker EXIF Builder**      | Zero-dep WebP EXIF inject/read/strip (`addStickerExif`, `client.message.sendSticker`)       | [`docs/sticker-exif.md`](docs/sticker-exif.md)           |
| **Chat Theme & Wallpaper**    | Bubble schemes, solid/stock/animated or uploaded custom wallpapers (`setChatTheme`)         | [`docs/chat-theme.md`](docs/chat-theme.md)               |
| **Status & Group Member Tag** | Group status, status mentions (`client.status.sendGroupStatus`), and `setOwnMemberTag`      | [`src/client/`](src/client)                              |

### Bot Ergonomics

| Feature                      | Highlights                                                                                 | Guide                                                      |
| :--------------------------- | :----------------------------------------------------------------------------------------- | :--------------------------------------------------------- |
| **Message Serializer**       | Flat typed events with command/args, quoted context, and bound helpers (`parseMessage`)    | [`docs/message-serializer.md`](docs/message-serializer.md) |
| **Command Router + Guards**  | Aliases, middleware, bounded cooldowns, and `groupOnly` / `ownerOnly` / `adminOnly` guards | [`docs/command-router.md`](docs/command-router.md)         |
| **Multi-Step Prompts**       | Sender-scoped `m.waitForReply()` with timeout, quote check, and custom filters             | [`docs/wait-for-reply.md`](docs/wait-for-reply.md)         |
| **LID / PN & Admin Helpers** | Bidirectional `resolveJid` / `resolvePn` / `resolveLid` and `isAdmin` / `isBotAdmin`       | [`docs/lid-pn-and-admin.md`](docs/lid-pn-and-admin.md)     |

### Reliability & Operations

| Feature                   | Highlights                                                                                    | Guide                                                          |
| :------------------------ | :-------------------------------------------------------------------------------------------- | :------------------------------------------------------------- |
| **Inbound Message Guard** | Replay deduplication across reconnects plus bounded user and group cooldowns                  | [`docs/inbound-guard.md`](docs/inbound-guard.md)               |
| **Anti-Call Rejecter**    | Automatically reject incoming voice/video calls with optional auto-reply (`attachAntiCall`)   | [`docs/anti-call.md`](docs/anti-call.md)                       |
| **Decrypt Recovery**      | Structured `decrypt_failure` / `decrypt_recovered` / `decrypt_giveup` events & peer cooldowns | [`docs/decrypt-recovery.md`](docs/decrypt-recovery.md)         |
| **Low-Memory & Watchdog** | Container-aware RAM presets (`ultra` / `low` / `balanced`) and automatic cache trimming       | [`docs/low-memory-profile.md`](docs/low-memory-profile.md)     |
| **Lifecycle & Health**    | `SIGTERM`/`SIGINT` graceful teardown and runtime diagnostics (`getHealthSnapshot`)            | [`docs/lifecycle-and-health.md`](docs/lifecycle-and-health.md) |

---

## Package Exports

| Subpath                                                                                           | Contents                                                                                                    |
| :------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------- |
| `zanliex-zapo`                                                                                    | Full core API (`WaClient`, stores, message helpers, serializer, router, guards)                             |
| `zanliex-zapo/socket`                                                                             | Modular high-level socket facade (`makeWASocket`, `createSocket`, `useSqliteAuthState`, `DisconnectReason`) |
| `zanliex-zapo/sqlite`                                                                             | Built-in SQLite store driver and adapters                                                                   |
| `zanliex-zapo/client`                                                                             | `WaClient` and client coordinators                                                                          |
| `zanliex-zapo/message`                                                                            | Message builders, interactive/carousel/album/sticker helpers                                                |
| `zanliex-zapo/store`                                                                              | Store contracts, memory store, and store composition                                                        |
| `zanliex-zapo/auth`                                                                               | Pairing code and auth credential utilities                                                                  |
| `zanliex-zapo/media`                                                                              | Streaming media upload, download, and crypto helpers                                                        |
| `zanliex-zapo/proto`                                                                              | Compiled WhatsApp protobuf definitions                                                                      |
| `zanliex-zapo/crypto` · `/signal` · `/protocol` · `/transport` · `/appstate` · `/retry` · `/util` | Low-level protocol and cryptographic primitives                                                             |

Browse all guides in the **[Documentation Hub (`docs/README.md`)](docs/README.md)** or check the **[Zero `node_modules` Starter Bot](examples/zero-node-modules/README.md)**.

---

## Development

```bash
npm run format:check   # Verify Prettier formatting
npm run lint           # Run ESLint across workspace
npm run typecheck      # Strict TypeScript type-checking
npm test               # Run unit test suite
npm run build          # Build CJS, ESM wrappers, and declarations
npm run build:bundle   # Build single-file dist/bundle/zapo.mjs
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for commit conventions and pull request guidelines.

---

## Community & Contact

Join our official WhatsApp channel for release updates, bot tips, standalone scrapers, and dev experiments:

<p>
  <a href="https://whatsapp.com/channel/0029Vb9noMi1dAwBYFjvAx26">
    <img src="https://img.shields.io/badge/Saluran_WhatsApp-zanliex_fomo_dev_dev_an-25D366?style=flat-square&logo=whatsapp&logoColor=white&labelColor=161b22" alt="zanliex fomo dev dev an" />
  </a>
  <a href="https://wa.me/6285933887116">
    <img src="https://img.shields.io/badge/WhatsApp-+62_859--3388--7116-161b22?style=flat-square&logo=whatsapp&logoColor=25D366" alt="WhatsApp Contact" />
  </a>
  <a href="https://qodrialfauja.my.id">
    <img src="https://img.shields.io/badge/Website-qodrialfauja.my.id-161b22?style=flat-square&logo=googlechrome&logoColor=38bdf8" alt="Website" />
  </a>
  <a href="https://zanxcode.web.id">
    <img src="https://img.shields.io/badge/ZanxCode-zanxcode.web.id-161b22?style=flat-square&logo=cloudflarepages&logoColor=f38020" alt="ZanxCode" />
  </a>
  <a href="https://instagram.com/drzanfaja">
    <img src="https://img.shields.io/badge/Instagram-@drzanfaja-161b22?style=flat-square&logo=instagram&logoColor=e4405f" alt="Instagram" />
  </a>
  <a href="mailto:qodalf@gmail.com">
    <img src="https://img.shields.io/badge/Email-qodalf@gmail.com-161b22?style=flat-square&logo=gmail&logoColor=ea4335" alt="Email" />
  </a>
</p>

| Channel / Contact          | Link                                                                             |
| :------------------------- | :------------------------------------------------------------------------------- |
| **WhatsApp Channel**       | [zanliex fomo dev dev an](https://whatsapp.com/channel/0029Vb9noMi1dAwBYFjvAx26) |
| **WhatsApp (Owner)**       | [`+62 859-3388-7116`](https://wa.me/6285933887116)                               |
| **Email**                  | [`qodalf@gmail.com`](mailto:qodalf@gmail.com)                                    |
| **Personal Website**       | [`qodrialfauja.my.id`](https://qodrialfauja.my.id)                               |
| **ZanxCode Modules & API** | [`zanxcode.web.id`](https://zanxcode.web.id)                                     |
| **Instagram**              | [`@drzanfaja`](https://instagram.com/drzanfaja)                                  |
| **GitHub**                 | [`@qodalf2-svg`](https://github.com/qodalf2-svg)                                 |

---

## Upstream & Credits

- **Maintainers:** [`qodalf2-svg`](https://github.com/qodalf2-svg) (Fauzan / Zanliex), [`google-ai-studio-1`](https://github.com/google-ai-studio-1)
- **Upstream Base:** [`vinikjkkj/zapo`](https://github.com/vinikjkkj/zapo) (`zapo-js@1.14.0`, commit `cdd1464f09f5ccd9944e501be2902a059efc8c76`) — core WhatsApp Web protocol, Signal, Noise, and store architecture.

## License

[MIT](LICENSE) © vinikjkkj &amp; Zanliex

## Disclaimer

This project is an independent implementation for engineering and interoperability research. It is not affiliated with or endorsed by WhatsApp.
