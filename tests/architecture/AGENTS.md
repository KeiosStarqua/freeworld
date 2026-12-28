# tests/architecture/

## Purpose

Executable checks for monorepo dependency boundaries (ADR 0011): package dependency graph, no package→app/contract-source imports, renderer/freenet-client isolation, plain-data `content/`, independent contracts and generated-artifact separation.

## Verification

- `node --test tests/architecture/boundaries.test.mjs` (also part of `npm run test:all`).

## Child DOX Index

No child documents.
