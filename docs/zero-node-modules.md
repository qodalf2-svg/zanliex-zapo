# Zero `node_modules` Single-File Bundle & Hybrid Rust Core

`zanliex-zapo` has zero mandatory runtime dependencies. On Node.js `>= 22.13.0` (or Bun `>= 1.4.0`), you can deploy a full WhatsApp bot using a single bundled ESM file (`zapo.mjs`) with **no `node_modules` directory** and **no `npm install`** on the target server or panel.

## What Is Included in the Bundle

Running `npm run build:bundle` creates `dist/bundle/zapo.mjs`, containing:

- Complete `zanliex-zapo` library (`WaClient`, `ConsoleLogger`, `createStore`, `parseMessage`, `readViewOnce`, LID/PN resolver, group admin helpers, interactive/carousel/album/status builders, and protobuf definitions)
- `createSingleFileStore` for a ready-to-use store and `createSqliteStore` for custom provider setups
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

## Keep auth and sessions in one file

```js
import { createSingleFileStore, WaClient } from './zapo.mjs'

const store = createSingleFileStore()
const client = new WaClient({ store, sessionId: 'default' })
await client.connect()
```

The helper creates `.auth/session.sqlite` under the working directory. It selects the built-in `node:sqlite` on Node.js 22.13+ and `bun:sqlite` on Bun. It stores credentials, Signal keys and sessions, sender keys, app state and privacy tokens. Caches stay in memory. Reuse the same file and `sessionId` after a restart. Different session IDs have separate records.

Pass a path directly with `createSingleFileStore('/data/bot.sqlite')`. Use `createSingleFileStore({ path: '/data/bot.sqlite', mailbox: true })` to include messages, threads and contacts. The starter keeps its existing path and enables this option. The helper uses the same schema as `createSqliteStore`. Stop any earlier process before switching.

SQLite uses `synchronous=FULL` and a temporary rollback journal during writes. After an abrupt stop, leave any `-journal` file in place so SQLite can recover on the next open. Only committed writes survive. Keep the database private and on persistent storage. For a clean shutdown, await `client.disconnect()` and then `store.destroy()` before copying the file.

## Hybrid Rust Acceleration (Still 0 `node_modules`)

Compiled Rust N-API binaries are architecture- and libc-specific. Each tagged GitHub Release publishes the universal bundle alongside labeled native binaries and `SHA256SUMS.txt`:

- `zapo.mjs` — universal pure-JS ESM bundle (runs on any OS, CPU architecture, and libc)
- `zapo-native-linux-x64-gnu.node` — Linux x86_64 glibc (**minimum glibc `2.28`**: Debian 10+, Ubuntu 20.04+, RHEL/Rocky/Alma 8+, standard Pterodactyl Debian/Ubuntu panels; host Node 22 crypto smoke-tested in release CI)
- `zapo-native-linux-arm64-gnu.node` — Linux ARM64 glibc (**minimum glibc `2.28`**: ARM64 VPS, Oracle Cloud Ampere, 64-bit Raspberry Pi OS; QEMU `linux/arm64` Debian Node 22 crypto smoke-tested in release CI)
- `zapo-native-linux-x64-musl.node` — Linux x86_64 musl (Alpine Linux and musl-based containers; `node:22-alpine` crypto smoke-tested in release CI)
- `zapo-native-linux-arm64-musl.node` — Linux ARM64 musl (ARM64 Alpine Linux and musl containers; QEMU `linux/arm64` `node:22-alpine` crypto smoke-tested in release CI)
- `zapo-native-android-arm64-bionic.node` — Android ARM64 Bionic / Termux (cross-compiled with Android NDK + verified AArch64 Bionic ELF & `napi_register_module_v1` export in release CI; falls back cleanly to pure JS if Termux's Node ABI differs)

Check your host architecture and libc before selecting a binary:

```bash
node -e "const r = process.report.getReport().header; const libc = process.platform === 'android' ? 'bionic' : (r.glibcVersionRuntime ? 'gnu glibc ' + r.glibcVersionRuntime : 'musl'); console.log(process.platform, process.arch, libc)"
```

Place the matching file inside `lib/` (for example `lib/zapo-native-linux-x64-gnu.node`, `lib/zapo-native-android-arm64-bionic.node`, or `lib/zapo-native.node`). The starter `examples/zero-node-modules/index.mjs` detects `linux-<arch>-<gnu|musl>` and `android-<arch>-bionic` automatically and wires `ZAPO_NATIVE_PATH`.

To compile from source on your own host instead:

```bash
# Linux (glibc or musl)
cargo build --release --manifest-path packages/native/Cargo.toml
cp packages/native/target/release/libzapo_native.so /path/to/bot/lib/zapo-native.node

# Termux (Android ARM64 Bionic)
pkg install rust clang lld
ANDROID_NDK_LATEST_HOME=$PREFIX cargo build --release --manifest-path packages/native/Cargo.toml --target aarch64-linux-android
cp packages/native/target/aarch64-linux-android/release/libzapo_native.so /path/to/bot/lib/zapo-native-android-arm64-bionic.node
```

## Automatic JavaScript Fallback (Tested in CI)

Native Rust binaries are strictly optional accelerators, never hard dependencies:

- If no `.node` binary is present, `zanliex-zapo` silently runs on the built-in pure-JS and `node:crypto` implementation (`crypto: js`).
- If a binary does not match the host CPU architecture, libc (`gnu` vs `musl` vs Android `bionic`), or requires a newer glibc than installed (`< 2.28`), `zanliex-zapo` emits a `ZAPO_NATIVE_LOAD_FAILED` process warning and transparently falls back to pure JavaScript without crashing.
- Set `ZAPO_NATIVE_BACKEND=js` to force the pure-JS crypto path at any time.
- If an optional `lib/media-core-<target>` (or `lib/media-core`) binary is missing or incompatible with the host, the starter bot safely skips it (`media-core: off`) and continues running normally.
- CI (`test-bundle-fallback`) and release CI (`verify-js-fallback`) verify `zapo.mjs` on targets without any native binary (`node:22-alpine` on `amd64` and `arm64`, zero `node_modules`) in both silent-absence mode and incompatible-`ZAPO_NATIVE_PATH` warning mode.

## Low-RAM Panel Tuning (~50-60 MB RSS)

On unlimited-RAM containers (such as Pterodactyl panels with `memory = 0`), V8 defaults to a large heap. Start the bot with:

```bash
node --max-semi-space-size=1 --max-old-space-size=96 index.mjs
```

`createSingleFileStore()` already sets `cache_size: -2000` and `mmap_size: 0`. Set `history: { enabled: false }` on the client when you do not need history sync.

See [`examples/zero-node-modules/`](../examples/zero-node-modules/) for the complete plugin-based starter template.
