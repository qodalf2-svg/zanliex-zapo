# zanliex-zapo

High-performance WhatsApp Web TypeScript library — custom fork of [`zapo-js`](https://github.com/vinikjkkj/zapo) maintained by **Zanliex**.

## Upstream Base

- **Upstream repository:** `vinikjkkj/zapo`
- **Base release:** `zapo-js@1.14.0`
- **Base commit SHA:** `cdd1464f09f5ccd9944e501be2902a059efc8c76`

We keep the git history intact from upstream so security and WhatsApp Web protocol updates can be merged or cherry-picked cleanly.

## Install

```bash
npm install zanliex-zapo
```

Requires Node.js `>=20.9.0`. Zero mandatory runtime dependencies.

Optional add-on packages from the `@zapo-js/*` ecosystem (store backends, media processor, native crypto accelerator):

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

## Group Member Tag

Set your own member tag in a group with `client.group.setOwnMemberTag`. The tag is trimmed and internal whitespace is collapsed; an empty tag throws.

```ts
await client.group.setOwnMemberTag(groupJid, 'Mau Stickman')
```

## Fork Roadmap

1. **Status package builder** — first feature milestone.
2. **Group member tag builder** — second feature milestone.
3. **Decrypt recovery improvements** — deferred to a later phase after core features stabilize.
4. **AI Rich (`airich`)** — intentionally excluded unless explicitly decided later.

## Development Workflow

- All feature work enters `main` via feature branches and Pull Requests (no direct pushes to `main`).
- Agree on public API contracts (method names, options, return types) before implementing builders.
- Run checks before opening a PR:

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

## Credits & Maintainers

- **Zanliex maintainers:** [`qodalf2-svg`](https://github.com/qodalf2-svg), [`google-ai-studio-1`](https://github.com/google-ai-studio-1)
- **Upstream library:** [`vinikjkkj/zapo`](https://github.com/vinikjkkj/zapo) (`zapo-js`) — core protocol, Signal, Noise, and store architecture.

## License

[MIT](LICENSE) © vinikjkkj & Zanliex

## Disclaimer

This project is an independent implementation for engineering and interoperability research. It is not affiliated with or endorsed by WhatsApp.
