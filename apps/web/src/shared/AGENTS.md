# apps/web/src/shared/

## Purpose

Leaf layer for code and assets with no dependency on app layers above it.

## Ownership

- `styles/tailwind.css` — Tailwind 4 entry and design tokens; imports `./world.css`.
- `styles/world.css` — shared legacy class/ID styles kept for visual parity and keyboard/ARIA hooks.

## Local Contracts

- Never import from `../entities`, `../features`, `../widgets`, `../screens`, `../routes` or `../app`.
- Keep `world.css` importable by `tailwind.css`; tests read `apps/web/src/shared/styles/world.css`.

## Verification

- `pnpm check:arch` — `shared-leaf-layer` reports no error-severity violations.
- `npx tsc -p tsconfig.json` — 0 errors.

## Child DOX Index

No child documents.
