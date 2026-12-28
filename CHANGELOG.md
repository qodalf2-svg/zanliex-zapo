# Changelog

## 1.2.2

- Add native `companionProfile` (`'web' | 'android' | 'smb_android'`) support across `WaClient`, `WaAuthClient`, `WaClientPayload`, and `makeWASocket` so WhatsApp Messenger (`android`) and WhatsApp Business (`smb_android`) linked sessions receive view-once media payloads natively without patching `node_modules`.
- Extend `extractViewOnce` and `buildViewOnceRepostContent` to support `document` and `sticker` view-once media alongside `image`, `video`, `audio`, and `ptv`.
- Expose `sock.readViewOnce`, `sock.downloadMediaMessage`, `sock.downloadContentFromMessage`, `sock.updateMediaMessage`, `BufferJSON`, and `extractViewOnce` directly on `zanliex-zapo/socket`.

## 1.2.1

- Rename the high-level modular socket facade subpath to `zanliex-zapo/socket` (`src/socket/`) with pure `zanliex-zapo` naming (`createSocket`, `fetchLatestWaVersion`, `Browsers.zapo`, `WaSocket*` types, and `docs/socket-api.md`).

## 1.2.0

- Add a clean, modular, strictly typed high-level socket facade powered by `WaClient` and built-in SQLite underneath:
    - Socket facade: `makeWASocket`, `createSocket`, `sock.ev` (`on`/`off`/`once`/`process`), `sock.user`, `sock.ws.readyState`, `sock.client`, `sendMessage`, `relayMessage`, `readMessages`, `sendReceipt`, `sendPresenceUpdate`, `presenceSubscribe`, `groupMetadata`, `groupFetchAllParticipating`, `groupParticipantsUpdate`, `groupSettingUpdate`, `groupCreate`/`Leave`/`Invite*`, `profilePictureUrl`, `updateProfile*`, `onWhatsApp`, `updateBlockStatus`, `fetchBlocklist`, `newsletter*`, `requestPairingCode`, and `waUploadToServer`.
    - Utilities: `useSqliteAuthState` / `useSingleFileAuthState`, `fetchLatestWaVersion`, `makeInMemoryStore`, `makeCacheableSignalKeyStore`, `DisconnectReason`, `Browsers`, `proto`, `S_WHATSAPP_NET`, JID & binary-node helpers, `getContentType`, `normalizeMessageContent`, `extractMessageContent`, `downloadContentFromMessage`, `downloadMediaMessage`, `generateWAMessageFromContent`, and `prepareWAMessageMedia`.
- Update `scripts/optimize-dist.mjs` thin ESM wrapper generator to preserve explicit `default` exports (`import makeWASocket from 'zanliex-zapo/socket'`) and export the socket facade helpers from the single-file bundle (`dist/bundle/zapo.mjs`).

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
