# Documentation

Complete guide index for **`zanliex-zapo`**.

## Core & Deployment

- [Modular Socket API (`zanliex-zapo/socket`)](socket-api.md) — `makeWASocket`, `createSocket`, `useSqliteAuthState`, `ev.process`, groups, and newsletters.
- [Custom Pairing Code (8 Characters)](custom-pairing.md) — request branded 8-character WhatsApp pairing codes and normalize phone numbers.
- [Zero `node_modules` Single-File Bundle](zero-node-modules.md) — deploy a complete bot from `dist/bundle/zapo.mjs` with built-in SQLite and optional Rust acceleration.
- [Starter Bot Example](../examples/zero-node-modules/README.md) — runnable zero-`node_modules` starter with hot-reloadable plugins.

## Messaging & Media

- [Interactive / Native Flow Messages](interactive.md) — quick replies, URL buttons, copy buttons, and single-select lists.
- [Typed Carousel Builder](carousel.md) — multi-card media carousels with per-card action buttons.
- [Album, Fluent `MessageBuilder` & Helpers](album-and-helpers.md) — albums, list messages, fluent builder chains, and interactive response parsing.
- [View-Once Reader](view-once.md) — unwrap, download, and forward view-once image, video, audio, and PTV messages.
- [Sticker EXIF Builder](sticker-exif.md) — zero-dependency WebP EXIF pack metadata injection, reading, and stripping.
- [Chat Theme & Custom Wallpaper](chat-theme.md) — bubble themes, solid/stock/animated wallpapers, and uploaded custom wallpapers.

## Bot Architecture

- [Message Serializer](message-serializer.md) — normalize incoming events into flat bot-ready objects with quoted context and bound helpers.
- [Mini Command Router + Guards](command-router.md) — command registration, aliases, middleware, cooldowns, and role/scope guards.
- [Multi-Step Prompts (`waitForReply`)](wait-for-reply.md) — sender-scoped reply collection with timeouts, filters, and quote matching.
- [LID <-> PN Resolver & Group Admin Helpers](lid-pn-and-admin.md) — bidirectional `@lid` / `@s.whatsapp.net` resolution and LID-aware admin checks.

## Reliability & Operations

- [Inbound Message Guard](inbound-guard.md) — replay deduplication across reconnects with bounded user and group cooldowns.
- [Anti-Call (`attachAntiCall`)](anti-call.md) — automatically reject incoming voice/video calls with optional notifications.
- [Decrypt Recovery & Telemetry](decrypt-recovery.md) — structured Signal/SenderKey recovery events, scope-aware resets, and retry storm protection.
- [Low-Memory Profile & Watchdog](low-memory-profile.md) — container-aware RAM presets and automatic cache trimming.
- [Graceful Shutdown & Health Snapshot](lifecycle-and-health.md) — clean `SIGTERM`/`SIGINT` teardown and runtime health diagnostics.

---

Need help or want release updates? Join **[zanliex fomo dev dev an](https://whatsapp.com/channel/0029Vb9noMi1dAwBYFjvAx26)** or contact **[Fauzan](https://wa.me/6285933887116)**.
