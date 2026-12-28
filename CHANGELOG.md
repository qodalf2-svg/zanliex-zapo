# Changelog

## 1.0.1

- Shrink published npm package size from ~12 MB (1,195 files) to ~7.9 MB (~816 files) via `scripts/optimize-dist.mjs`:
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
- LID / PN resolver and group admin helpers (`resolveJid`, `isAdmin`, `isBotAdmin`, `getAdminStatus`).
- Automatic decrypt recovery with scope-aware reset and per-peer cooldown.
