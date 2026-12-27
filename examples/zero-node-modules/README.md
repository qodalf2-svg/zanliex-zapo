# Zero `node_modules` Starter Bot (Hybrid JS + Optional Rust)

A minimal WhatsApp bot powered by a single bundled `lib/zapo.mjs` file — no `npm install`, no `node_modules` folder, ~50 MB RAM with low-memory V8 tuning, and optional Rust acceleration with automatic pure-JS fallback.

## Requirements

- **Node.js `>= 22.13.0`** (uses built-in `node:sqlite`, `WebSocket`, and `fetch`) or **Bun `>= 1.4.0`**
- **Optional Rust crypto binary:** glibc `>= 2.28` for `linux-x64-gnu` / `linux-arm64-gnu`, musl for `linux-x64-musl` / `linux-arm64-musl`, or Android Bionic for `android-arm64-bionic` (Termux). Automatically falls back to pure JS on any other OS, arch, or older glibc.

## Build the Single-File Bundle (Once)

From the repository root:

```bash
npm run build:bundle -- --copy-starter
```

Optional Rust crypto accelerator (`packages/native`, ~460 KB `.node` addon) — either download the matching release asset (`zapo-native-linux-x64-gnu.node`, `zapo-native-linux-arm64-gnu.node`, `zapo-native-linux-x64-musl.node`, `zapo-native-linux-arm64-musl.node`, or `zapo-native-android-arm64-bionic.node`) into `lib/`, or compile locally:

```bash
cargo build --release --manifest-path packages/native/Cargo.toml
cp packages/native/target/release/libzapo_native.so examples/zero-node-modules/lib/zapo-native.node
```

`index.mjs` detects the host target (`linux-<arch>-<gnu|musl>` or `android-<arch>-bionic`) automatically, loads `lib/zapo-native-<target>.node` (or `lib/zapo-native.node`) via `ZAPO_NATIVE_PATH`, and starts optional `lib/media-core-<target>` (or `lib/media-core`). If either binary is missing or incompatible with the host, the bot falls back cleanly to pure JS (`crypto: js`, `media-core: off`).

## Deploy Anywhere Without `node_modules`

Copy only `examples/zero-node-modules/` (`index.mjs`, `lib/`, and `plugins/`) to your panel or VPS, then run with low-RAM V8 flags:

```bash
# Low-RAM startup (~50-60 MB RSS)
node --max-semi-space-size=1 --max-old-space-size=96 index.mjs

# Pairing code login (optional custom 8-char PAIR_CODE)
PAIR_PHONE=6281234567890 PAIR_CODE=ZANXZAPO node --max-semi-space-size=1 --max-old-space-size=96 index.mjs
```

## Session storage

The starter calls `createSingleFileStore` with the built-in SQLite driver and stores the session and mailbox in `.auth/session.sqlite` beside `index.mjs`. Keep that directory private and on persistent storage. Reuse the same `SESSION_ID` (default `default`) across restarts. To skip message, thread and contact storage, set `mailbox: false` in `index.mjs`.

See the [single-file store guide](../../docs/zero-node-modules.md#keep-auth-and-sessions-in-one-file) for recovery and backup instructions.

## Hot-Reload Plugins

Any `.mjs` or `.js` file saved inside `plugins/` is automatically reloaded via `plugin-loader.mjs` without restarting the bot or dropping the WhatsApp connection. If a modified plugin fails to parse or throws on load, the previous healthy version stays active and the error is logged. Set `HOT_RELOAD=0` to disable file watching.

## Included Commands

- `!ping` — latency, Node version, detected target, RSS memory, and Rust backend status
- `!menu` — auto-generated list of plugins in `plugins/`
- `!whoami` — demonstrates built-in LID <-> PN resolution and group admin detection
- `!reload` — manually reloads all plugins in `plugins/` on demand
