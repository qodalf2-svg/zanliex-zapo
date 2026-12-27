# Zero `node_modules` Single-File Bundle & Hybrid Rust Core

`zanliex-zapo` has zero mandatory runtime dependencies. On Node.js `>= 22.13.0` (or Bun `>= 1.4.0`), you can deploy a full WhatsApp bot using a single bundled ESM file (`zapo.mjs`) with **no `node_modules` directory** and **no `npm install`** on the target server or panel.

## What Is Included in the Bundle

Running `npm run build:bundle` creates `dist/bundle/zapo.mjs`, containing:

- Complete `zanliex-zapo` library (`WaClient`, `ConsoleLogger`, `createStore`, `parseMessage`, `readViewOnce`, LID/PN resolver, group admin helpers, interactive/carousel/album/status builders, and protobuf definitions)
- `@zapo-js/store-sqlite` (`createSqliteStore`) backed by Node's built-in `node:sqlite` (zero `better-sqlite3` native binary needed)
- `BundledWebSocket` (pure-JS `ws` fallback for custom proxy agents or older runtimes)
- `getNativeCryptoBackendKind()` and `ZAPO_NATIVE_PATH` support so you can drop a single compiled Rust `zapo-native.node` binary beside `zapo.mjs` with zero `node_modules`

## Building the Bundle

```bash
# Output to dist/bundle/zapo.mjs
npm run build:bundle

# Build and copy straight into the starter template
npm run build:bundle -- --copy-starter

# Custom output path
node scripts/build-bundle.mjs --out /path/to/my-bot/lib/zapo.mjs
```

## Hybrid Rust Acceleration (Still 0 `node_modules`)

To move X25519 and XEdDSA crypto onto compiled Rust without installing `node_modules`:

```bash
cargo build --release --manifest-path packages/native/Cargo.toml
cp packages/native/target/release/libzapo_native.so /path/to/bot/lib/zapo-native.node
```

Set `ZAPO_NATIVE_PATH=./lib/zapo-native.node` (done automatically by `examples/zero-node-modules/index.mjs`).

## Low-RAM Panel Tuning (~50-60 MB RSS)

On unlimited-RAM containers (such as Pterodactyl panels with `memory = 0`), V8 defaults to a large heap. Start the bot with:

```bash
node --max-semi-space-size=1 --max-old-space-size=96 index.mjs
```

Combine with SQLite `pragmas: { cache_size: -2000, mmap_size: 0 }` and `history: { enabled: false }` when chat history archival is not needed.

See [`examples/zero-node-modules/`](../examples/zero-node-modules/) for the complete plugin-based starter template.
