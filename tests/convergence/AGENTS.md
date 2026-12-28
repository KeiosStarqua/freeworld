# tests/convergence/

## Purpose

P03 convergence verification for incremental replay, cached prefixes, summaries,
deltas and merge laws (FW-008..FW-010) on the test-only JS mirror when Rust
native/WASM compilation is blocked.

## Ownership

- `index.mjs` — JS mirror of `contracts/legacy-world/src/v2/{index,cache}.rs`: `ReplayIndex`, checkpoint cache, signature cache, dependency indexes and counters.
- `sync.mjs` — JS mirror of `contracts/legacy-world/src/v2/sync.rs`: snapshot summary/delta framing, durable root, merge/update helpers and stateless contract seam.
- `convergence.test.mjs` — `node --test` suite; writes sanitized evidence under `verification/evidence/P03/` only when `P03_WRITE_EVIDENCE=1`.
- `make-sync-vectors.mjs` — deterministic regenerator for `tests/fixtures/v2/p03-sync-vectors.json`.

## Local Contracts

- The JS mirror is verification scaffolding, never production authority; durable effects and roots remain Rust-owned. Keep framing byte-identical with `contracts/legacy-world/src/v2/sync.rs` and update `p03-sync-vectors.json` if constants change.
- Summaries/deltas are transport aids, not validity proofs; every packet is authenticated before replay admission. Stats/caches contain only public protocol data, never signing secrets.
- Synthetic label-derived identities only; no network, publication, local node, binary edits or dependency installs.
- Do not treat an unrun Rust/WASM build as PASS; evidence records JS-mirror verification separately.

## Work Guidance

- Run via pueue when long; use `env P03_WRITE_EVIDENCE=1 node --test tests/convergence/convergence.test.mjs` (pueue strips shell quotes, so pass env/args directly rather than `bash -c`).
- Compare every incremental/prefix/restore result to `referenceReplay`/`stateRoots` from `tests/v2/`.
- Keep equal-state delta at zero bytes and every merge law tested; never add blind prefix pruning.

## Verification

- `node --test tests/convergence/convergence.test.mjs` — 10 tests including FW-008..FW-010, 1,000 fixed fault schedules and fixture framing vectors.
- `P03_WRITE_EVIDENCE=1 node --test tests/convergence/convergence.test.mjs` — regenerates `verification/evidence/P03/` summaries/NDJSON.
- `node tests/convergence/make-sync-vectors.mjs` — regenerates the pinned framing fixture.

## Child DOX Index

No child documents.
