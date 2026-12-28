# tests/architecture/

## Purpose

Executable checks for monorepo dependency boundaries (ADR 0011): package dependency graph, no package→app/contract-source imports, renderer/freenet-client isolation, plain-data `content/`, independent contracts and generated-artifact separation; dependency-cruiser rules from `.dependency-cruiser.cjs` (game-runtime framework ban, protocol-types leaf, freenet-client/renderer isolation, no package→apps, no cycles, feature/shared layering; deep-import public-entry rules warn until cleanup).

## Ownership

- `boundaries.test.mjs` — legacy source-graph checks over `packages/` and `contracts/`.
- `depcruise.test.mjs` — runs dependency-cruiser over `packages` + `apps`, fails on error-severity violations and reports warn-severity ones.

## Verification

- `node --test tests/architecture/boundaries.test.mjs tests/architecture/depcruise.test.mjs` (also part of `npm run test:all`).
- `pnpm check:arch` — dependency-cruiser `err-long` report.

## Child DOX Index

No child documents.
