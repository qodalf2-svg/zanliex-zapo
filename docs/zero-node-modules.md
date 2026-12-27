# Zero `node_modules` Single-File Bundle

`zanliex-zapo` has zero mandatory runtime dependencies. On Node.js `>= 22.13.0` (or Bun `>= 1.4.0`), you can deploy a full WhatsApp bot using a single bundled ESM file (`zapo.mjs`) with **no `node_modules` directory** and **no `npm install`** on the target server or panel.

## What Is Included in the Bundle

Running `npm run build:bundle` creates `dist/bundle/zapo.mjs`, containing:

- Complete `zanliex-zapo` library (`WaClient`, `ConsoleLogger`, `createStore`, `parseMessage`, `readViewOnce`, LID/PN resolver, group admin helpers, interactive/carousel/album/status builders, and protobuf definitions)
- `@zapo-js/store-sqlite` (`createSqliteStore`) backed by Node's built-in `node:sqlite` (zero `better-sqlite3` native binary needed)
- `BundledWebSocket` (pure-JS `ws` fallback for custom proxy agents or older runtimes)

## Building the Bundle

```bash
# Output to dist/bundle/zapo.mjs
npm run build:bundle

# Build and copy straight into the starter template
npm run build:bundle -- --copy-starter

# Custom output path
node scripts/build-bundle.mjs --out /path/to/my-bot/lib/zapo.mjs
```

## Minimal Usage (0 `node_modules`)

```js
import { ConsoleLogger, createSqliteStore, createStore, WaClient } from './lib/zapo.mjs'

const sqlite = createSqliteStore({ path: '.auth/session.sqlite', driver: 'auto' })
const store = createStore({
    backends: { sqlite },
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
client.on('message', async (event) => {
    const m = client.message.serialize(event)
    if (m.command === 'ping') await m.reply('pong')
})

await client.connect()
```

See [`examples/zero-node-modules/`](../examples/zero-node-modules/) for a complete plugin-based starter template.

## Limitations

- Native C++ addons (`sharp`, `canvas`, `better-sqlite3`, `playwright`) cannot be bundled into a single pure-JS file. Use system `ffmpeg` via `child_process`, built-in `node:sqlite`, and built-in `fetch` to stay completely `node_modules`-free.
