# apps/web/src/shared/

## Purpose

Leaf layer for code and assets with no dependency on app layers above it.

## Ownership

- `styles/tailwind.css` — Tailwind 4 entry: design tokens, game-shell custom variants (`coarse`, `compact`, `narrow`, `tiny`, `short`), `@layer base` (globals/typography/form defaults) and `@layer components` (`fw-screen`, `fw-title`, `fw-link`, `fw-glass`, `fw-panel` + shared row/button/badge/bar components). Imports `./world.css`.
- `styles/world.css` — legacy compatibility hooks only (`sr-only`, `#utilities button` 44px target, reduced-motion baseline, `420px`/`490px` surface-test hooks). New styling goes in `tailwind.css` or Tailwind utilities in components.

## Local Contracts

- Never import from `../entities`, `../features`, `../widgets`, `../screens`, `../routes` or `../app`.
- Keep `world.css` importable by `tailwind.css`; `tests/ui/ui-surface.test.ts` reads `apps/web/src/shared/styles/world.css` and expects its accessibility/surface hooks (`prefers-reduced-motion`, `max-width: 420px`, `max-height: 490px`, `min-height: 44px`, `#utilities button`, `.sr-only`). Do not move component styling back into `world.css`.

## Verification

- `pnpm check:arch` — `shared-leaf-layer` reports no error-severity violations.
- `npx tsc -p tsconfig.json` — 0 errors.

## Child DOX Index

No child documents.
