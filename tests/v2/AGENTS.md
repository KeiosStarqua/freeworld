# tests/v2/

## Purpose

P02 v2 protocol verification: golden-vector checks, JS Ed25519 signing bridge
tests, acceptance fixtures for FW-004..FW-007 and the test-only JS reference
mirror used while Rust native/WASM compilation is blocked.

## Ownership

- `codec.mjs` — test mirror of `contracts/legacy-world/src/v2/codec.rs` and `contracts/legacy-world/src/v2/profile.rs`; canonical JSON/NFC/profile derivation, strict decode, WebCrypto Ed25519 sign/verify.
- `reference.mjs` — test-only JS mirror of `contracts/legacy-world/src/v2/reference.rs` and the v1 game projection used to run permutations/random traces on Node.
- `protocol.test.mjs` — `node --test` suite; writes sanitized evidence under `verification/evidence/P02/` only when `P02_WRITE_EVIDENCE=1`.
- `make-fixtures.mjs` — deterministic regenerator for `tests/fixtures/v2/{profile,golden-intents}.json`.

## Local Contracts

- The JS mirror is verification scaffolding, never production authority; durable effects remain Rust-owned. Any schema/root change must update Rust and JS together and bump the fixture version in `protocols/world/v2/specification.md`.
- Synthetic label-derived test identities only (`tests/fixtures/identity.mjs`); never store private keys, live secrets, node data or real traces.
- No network, publication, local node or binary artifact edits; tests use Node built-ins and pre-existing packages only.

## Work Guidance

- Keep arrival-order comparisons exact: roots, outcomes, effects and order must match under all tested permutations.
- Evidence files are sanitized summaries/NDJSON; raw timings include environment note.

## Verification

- `P02_WRITE_EVIDENCE=1 node --test tests/v2/protocol.test.mjs` — 9 tests, expected pass 9.
- `node tests/v2/make-fixtures.mjs` — reproduces the pinned 21 vectors and normalization vector.

## Child DOX Index

No child documents.
