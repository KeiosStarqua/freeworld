# evidence/P06/

## Purpose

Sanitized P06 evidence for movement, reach, collision, action cost and matching JS mirror checks (FW-018..FW-021).

## Ownership

- `fw-018.json`, `fw-019.json`, `fw-020.json`, `fw-021.json` — acceptance fixture summaries from `tests/motion/motion.test.mjs` with `P06_WRITE_EVIDENCE=1`.
- `collision-vectors.json`, `route-vectors.json`, `prediction-hz.json`, `data-volume.json` — collision/cost, route cap/encoding, 30/120 Hz prediction and movement packet size measurements.
- `node-motion-tests.txt`, `environment.txt`, `commands.txt`, `rust-blocked.txt` — raw Node test output and environment/scope records.

## Local Contracts

- Append-only for this task; never store private keys, real identities, node data or real traces.
- Rust native tests are BLOCKED without a permitted build; JS mirror PASS is not a Rust/WASM pass.

## Work Guidance

- Regenerate via `P06_WRITE_EVIDENCE=1 node --test tests/motion/motion.test.mjs` (or pueue with direct `env` args).

## Verification

- Evidence matches the 13-test Node run recorded in `node-motion-tests.txt`.

## Child DOX Index

No child documents.
