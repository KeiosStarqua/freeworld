# tests/migrations/

## Purpose

P09 Node tests and JS mirror checks for FW-028..FW-031: legacy v1 migration, archive/restore corruption and recovery, Open acceleration checkpoints, and Stewarded certified bundles/covered replay.

## Ownership

- `migrations.test.mjs` — `node --test` suite covering snapshot format/bounds/forbidden fields, FW-028 migration diff/idempotence/refusal, FW-029 truncation/interrupted rename/recovery/rollback, FW-030 late branch/late parent/restore+suffix/economy agreement, FW-031 certification/covered replay/deletion guard, populated P10 encounter + P11 progression/season/project extension snapshot/migration re-run, and pinned-vector parity.
- `make-fixtures.mjs` — deterministic generator for `fixtures/p09-snapshot-vector.json`.
- `fixtures/p09-snapshot-vector.json` — pinned JS/Rust snapshot canonical/archive vector (synthetic data only).

## Local Contracts

- JS mirror is verification scaffolding; durable authority remains Rust (`contracts/legacy-world/src/v2/snapshot.rs` uncompiled/unrun here).
- Synthetic label-derived identities only; no network, publication, private keys or shipped artifact edits.
- Evidence is written under `verification/evidence/P09/` only when `P09_WRITE_EVIDENCE=1`.
- Keep the pinned vector byte-aligned with Rust snapshot tests; regenerate only with a reviewed snapshot revision.

## Work Guidance

- `node --test tests/migrations/migrations.test.mjs` is fast (<2 s); evidence generation uses `P09_WRITE_EVIDENCE=1`.
- Do not claim Rust native/WASM compile/tests in this environment; they remain BLOCKED until a permitted toolchain runs.

## Verification

- `node --test tests/migrations/migrations.test.mjs` — 7 tests expected pass (includes P10/P11 populated re-run writing `verification/evidence/P09/p10-p11-rerun.json`).
- `P09_WRITE_EVIDENCE=1 node --test tests/migrations/migrations.test.mjs` — writes evidence JSON.
- `node tests/migrations/make-fixtures.mjs` — reproduces pinned snapshot vector.

## Child DOX Index

No child documents.
