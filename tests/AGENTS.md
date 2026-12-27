# tests/

## Purpose

Automated checks for the game rules, node integration, and browser client.

## Ownership

- `rules.test.mjs` — Node tests (`node --test`) for browser WASM rules: gathering, construction, farming, claims, barter races, escrow, travel, item creation, forgery, orphan recovery, presence, traveler files, atlas config.
- `node.mjs` — live local Freenet node integration script driven by `scripts/test-node.sh`.
- `browser.py` — headless browser check script.

## Local Contracts

- Tests exercise the shipped rules engine deterministically; do not weaken or delete tests to make a change pass.
- Node tests use `bin/engine.wasm`; rebuild via `npm run compile` after changing `rules/`.
- Integration tests rely on `FW_NODE_DIR`/`FW_PORT` and exported map state written by `scripts/test-node.sh`.

## Work Guidance

- Add a rule test for every new action or game-rule edge case, including concurrent and reordered/duplicate operations.
- Run browser checks through the project's existing scripts; terminate any headless browser you start.

## Verification

- `npm test` — rule tests.
- `npm run test:node` — local node integration suite.

## Child DOX Index

No child documents.
