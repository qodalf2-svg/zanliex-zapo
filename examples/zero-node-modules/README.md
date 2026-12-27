# Zero `node_modules` Starter Bot

A minimal WhatsApp bot powered by a single bundled `lib/zapo.mjs` file — no `npm install`, no `node_modules` folder.

## Requirements

- **Node.js `>= 22.13.0`** (uses built-in `node:sqlite`, `WebSocket`, and `fetch`) or **Bun `>= 1.4.0`**

## Build the Single-File Bundle (Once)

From the repository root:

```bash
npm run build:bundle -- --copy-starter
```

This outputs `dist/bundle/zapo.mjs` and copies it to `examples/zero-node-modules/lib/zapo.mjs`.

## Deploy Anywhere Without `node_modules`

Copy only `examples/zero-node-modules/` (containing `index.mjs`, `lib/zapo.mjs`, and `plugins/`) to your panel or VPS, then run:

```bash
# QR login
node index.mjs

# Pairing code login (optional custom 8-char PAIR_CODE)
PAIR_PHONE=6281234567890 node index.mjs
PAIR_PHONE=6281234567890 PAIR_CODE=ZANXZAPO node index.mjs
```

## Included Commands

- `!ping` — latency, Node version, and RSS memory
- `!menu` — auto-generated list of plugins in `plugins/`
- `!whoami` — demonstrates built-in LID <-> PN resolution and group admin detection
