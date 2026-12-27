# Zero `node_modules` Single-File Bundle & Hybrid Rust Core

`zanliex-zapo` has zero mandatory runtime dependencies. On Node.js `>= 22.13.0` (or Bun `>= 1.4.0`), you can deploy a full WhatsApp bot using a single bundled ESM file (`zapo.mjs`) with **no `node_modules` directory** and **no `npm install`** on the target server or panel.

## What Is Included in the Bundle

Running `npm run build:bundle` creates `dist/bundle/zapo.mjs`, containing:

- Complete `zanliex-zapo` library (`WaClient`, `ConsoleLogger`, `createStore`, `parseMessage`, `readViewOnce`, LID/PN resolver, group admin helpers, interactive/carousel/album/status builders, and protobuf definitions)
- `@zapo-js/store-sqlite` (`createSqliteStore`) backed by Node's built-in `node:sqlite` (zero `better-sqlite3` native binary needed)
- `BundledWebSocket` (pure-JS `ws` fallback for custom proxy agents or older runtimes)
- `getNativeCryptoBackendKind()` and `ZAPO_NATIVE_PATH` support so you can drop a single compiled Rust `.node` binary beside `zapo.mjs` with zero `node_modules`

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

Compiled Rust N-API binaries are architecture- and libc-specific. Each tagged GitHub Release publishes the universal bundle alongside labeled Linux binaries and `SHA256SUMS.txt`:

- `zapo.mjs` — universal pure-JS ESM bundle (runs on any OS, CPU architecture, and libc)
- `zapo-native-linux-x64-gnu.node` — Linux x86_64 glibc (**minimum glibc `2.28`**: Debian 10+, Ubuntu 20.04+, RHEL/Rocky/Alma 8+, standard Pterodactyl Debian/Ubuntu panels)
- `zapo-native-linux-arm64-gnu.node` — Linux ARM64 glibc (**minimum glibc `2.28`**: ARM64 VPS, Oracle Cloud Ampere, 64-bit Raspberry Pi OS)
- `zapo-native-linux-x64-musl.node` — Linux x86_64 musl (Alpine Linux and musl-based containers)

Check your host architecture and libc before selecting a binary:

```bash
node -e "const r = process.report.getReport().header; console.log(process.platform, process.arch, r.glibcVersionRuntime ? 'gnu glibc ' + r.glibcVersionRuntime : 'musl')"
```

Place the matching file inside `lib/` (for example `lib/zapo-native-linux-x64-gnu.node` or `lib/zapo-native.node`). The starter `examples/zero-node-modules/index.mjs` detects `linux-<arch>-<gnu|musl>` automatically and wires `ZAPO_NATIVE_PATH`.

To compile from source on your own host instead:

```bash
cargo build --release --manifest-path packages/native/Cargo.toml
cp packages/native/target/release/libzapo_native.so /path/to/bot/lib/zapo-native.node
```

## Automatic JavaScript Fallback

Native Rust binaries are strictly optional accelerators, never hard dependencies:

- If no `.node` binary is present, `zanliex-zapo` silently runs on the built-in pure-JS and `node:crypto` implementation (`crypto: js`).
- If a binary does not match the host CPU architecture, libc (`gnu` vs `musl`), or requires a newer glibc than installed (`< 2.28`), `zanliex-zapo` emits a `ZAPO_NATIVE_LOAD_FAILED` process warning and transparently falls back to pure JavaScript without crashing.
- Set `ZAPO_NATIVE_BACKEND=js` to force the pure-JS crypto path at any time.
- If an optional `lib/media-core-<target>` (or `lib/media-core`) binary is missing or incompatible with the host, the starter bot safely skips it (`media-core: off`) and continues running normally.

## Low-RAM Panel Tuning (~50-60 MB RSS)

On unlimited-RAM containers (such as Pterodactyl panels with `memory = 0`), V8 defaults to a large heap. Start the bot with:

```bash
node --max-semi-space-size=1 --max-old-space-size=96 index.mjs
```

Combine with SQLite `pragmas: { cache_size: -2000, mmap_size: 0 }` and `history: { enabled: false }` when chat history archival is not needed.

See [`examples/zero-node-modules/`](../examples/zero-node-modules/) for the complete plugin-based starter template.
