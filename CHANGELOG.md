# Changelog

## 1.1.0

- Bundle SQLite persistence directly inside `zanliex-zapo` (`createSingleFileStore`, `createSqliteStore`, `openSqliteConnection`, and the `zanliex-zapo/sqlite` subpath) with zero mandatory runtime dependencies (`node:sqlite` on Node.js 22.13+, `bun:sqlite` on Bun, or optional `better-sqlite3` on Node.js 20.9–22.12).
- Update README Quick Start to use built-in `createSingleFileStore` / `createSqliteStore` from `zanliex-zapo` instead of `@zapo-js/store-sqlite`, eliminating the duplicate upstream `zapo-js` peer dependency install, and document the `npm:zanliex-zapo` alias for other upstream `@zapo-js/*` add-ons.
- Fold the 3 remaining `1.0.0` changesets (`anti-call`, `media-download-file`, `wait-for-reply`) into the `1.0.0` changelog section and remove the stale `.changeset/*.md` files.

## 1.0.1

- Shrink published npm package size from ~12 MB (1,195 files) to ~7.56 MB (896 files) via `scripts/optimize-dist.mjs`:
    - Minify emitted CJS modules and vendored spec runtime files with `esbuild`.
    - Replace duplicate ESM file tree with thin named-export ESM wrappers over CJS (eliminates dual-package hazard).
    - Compact generated `.d.ts` declarations while keeping public JSDoc intact.

## 1.0.0

Initial clean release of `zanliex-zapo` based on `zapo-js@1.14.0`:

- Typed status package builder (group status, audience markers, mentions).
- Group member tag builder (`client.group.setOwnMemberTag`).
- Typed carousel builder (`client.message.sendCarousel`).
- Typed Native Flow / interactive message builder (`client.message.sendInteractive`).
- Album sender, fluent `MessageBuilder`, list helper, and interactive response parser.
- Built-in view-once reader (`readViewOnce` / `forwardViewOnce`).
- Built-in message serializer (`parseMessage` / `client.message.serialize`).
- Mini command router with aliases, middleware, bounded cooldowns, and role/chat guards (`createCommandRouter`).
- Custom 8-character pairing code helpers (`client.requestPairingCode(phone, 'ZANXZAPO')`).
- Sticker EXIF builder (`addStickerExif`, `readStickerExif`, `stripStickerExif`, `client.message.sendSticker`).
- Chat theme & custom wallpaper helpers (`client.message.setChatTheme`, `clearChatTheme`).
- Anti-call rejecter (`attachAntiCall`, `buildCallRejectNode`) with optional warning message and opt-in caller blocking.
- Verified atomic media file downloads (`downloadMediaMessageToFile` and bound `downloadToFile` helpers with `maxBytes` enforcement).
- Multi-step sender-scoped reply prompts (`waitForReply` on client, message coordinator, and serialized messages).
- Inbound message guard, anti-delete cache, anti-ban send queue, smart auto-reconnect, low-memory profile, RSS watchdog, graceful shutdown, and health snapshot.
- LID / PN resolver and group admin helpers (`resolveJid`, `isAdmin`, `isBotAdmin`, `getAdminStatus`).
- Automatic decrypt recovery with scope-aware reset and per-peer cooldown.
- Zero `node_modules` single-file bundle (`dist/bundle/zapo.mjs`) with optional Rust N-API crypto binaries.
