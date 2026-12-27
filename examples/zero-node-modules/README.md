# Zero `node_modules` Starter Bot (Hybrid JS + Optional Rust)

A minimal WhatsApp bot powered by a single bundled `lib/zapo.mjs` file — no `npm install`, no `node_modules` folder, ~50 MB RAM with low-memory V8 tuning, and optional Rust acceleration.

## Requirements

- **Node.js `>= 22.13.0`** (uses built-in `node:sqlite`, `WebSocket`, and `fetch`) or **Bun `>= 1.4.0`**

## Build the Single-File Bundle (Once)

From the repository root:

```bash
npm run build:bundle -- --copy-starter
```

Optional Rust crypto accelerator (`packages/native`, ~460 KB `.node` addon):

```bash
cargo build --release --manifest-path packages/native/Cargo.toml
cp packages/native/target/release/libzapo_native.so examples/zero-node-modules/lib/zapo-native.node
```

`index.mjs` automatically detects `lib/zapo-native.node` (via `ZAPO_NATIVE_PATH`) for Rust-accelerated X25519/XEdDSA and optional `lib/media-core` for Rust media fetching/thumbnails.

## Deploy Anywhere Without `node_modules`

Copy only `examples/zero-node-modules/` (`index.mjs`, `lib/`, and `plugins/`) to your panel or VPS, then run with low-RAM V8 flags:

```bash
# Low-RAM startup (~50-60 MB RSS)
node --max-semi-space-size=1 --max-old-space-size=96 index.mjs

# Pairing code login (optional custom 8-char PAIR_CODE)
PAIR_PHONE=6281234567890 PAIR_CODE=ZANXZAPO node --max-semi-space-size=1 --max-old-space-size=96 index.mjs
```

## Included Commands

- `!ping` — latency, Node version, RSS memory, and Rust backend status
- `!menu` — auto-generated list of plugins in `plugins/`
- `!whoami` — demonstrates built-in LID <-> PN resolution and group admin detection
