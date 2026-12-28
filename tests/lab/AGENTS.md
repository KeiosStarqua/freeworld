# tests/lab/

## Purpose

P14 model tests and private multi-node lab checks for replication, partition
races, restarts and capacity harnesses. The real-node lab lives in
`scripts/lab/`; this directory holds deterministic, offline model tests.

## Ownership

- `model.test.mjs` — deterministic seeded network model: shuffled, duplicated,
  delayed and lost sync batches for Open and Stewarded profiles, plus the
  partition race model (one settlement, deterministic roots, pending/rejected
  durability).

## Local Contracts

- Model tests use P02/P03 JS mirrors and synthetic identities only; they are
  verification scaffolding, not Rust/WASM authority or live-peer evidence.
- No sockets, nodes, public network, publication or browser are started here.
- Deterministic seeds make every shuffle/delay/loss schedule reproducible.

## Work Guidance

- Keep assertions on merge laws, durable roots, canonical order, outcomes,
  rejected/pending retention and the FW-043 race invariants.
- Write sanitized evidence under `verification/evidence/P14/` only with
  `P14_WRITE_EVIDENCE=1`.

## Verification

- `node --test tests/lab/model.test.mjs`
- `P14_WRITE_EVIDENCE=1 node --test tests/lab/model.test.mjs`

## Child DOX Index

No child documents.
