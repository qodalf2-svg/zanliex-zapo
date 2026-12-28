# Contributing to `zanliex-zapo`

Thanks for helping improve `zanliex-zapo`!

## Prerequisites

- **Node.js `>=20.9.0`** (Node.js `>=22.13.0` recommended for built-in `node:sqlite`)
- **npm `10+`**

## Local Setup

```bash
git clone https://github.com/qodalf2-svg/zanliex-zapo.git
cd zanliex-zapo
npm ci
```

## Verification Before Opening a PR

All pull requests must pass the CI quality gates:

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

To auto-format files with Prettier:

```bash
npm run format
```

## Pull Request & Commit Conventions

PR titles are validated automatically against [Conventional Commits](https://www.conventionalcommits.org/):

- Format: `type(scope): concise description` (or `type!: description` for breaking changes)
- Allowed types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`, `build`, `ci`, `style`, `deps`, `revert`

## Code Guidelines

- Keep `zanliex-zapo` free of mandatory runtime dependencies.
- Maintain strict TypeScript types across public entrypoints and subpaths.
- Add or update unit tests under `src/**/__tests__/**/*.test.ts` for behavioral changes.
- Update relevant guides in `docs/` when adding or changing public APIs.

## Questions & Community

- **WhatsApp Channel:** [zanliex fomo dev dev an](https://whatsapp.com/channel/0029Vb9noMi1dAwBYFjvAx26)
- **Contact:** [WhatsApp (`+62 859-3388-7116`)](https://wa.me/6285933887116) · [`qodalf@gmail.com`](mailto:qodalf@gmail.com)
