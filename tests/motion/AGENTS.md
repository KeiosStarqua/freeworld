# tests/motion/

## Purpose

P06 movement, reach, collision and action-cost verification on the Node JS
mirror (`packages/motion/src/` + test-only `tests/v2/reference.mjs` game mirror) while
Rust native/WASM compilation is blocked.

## Ownership

- `motion.test.mjs` — `node --test` suite for FW-018..FW-021, RLE route cap 64/65, collision (OOB, diagonal corner, hill, water, bridge), octile A*, recall/home/portal/spawn-exit, Open/Stewarded AP budget, prediction 30/120 Hz endpoints and movement data-volume measurements. Writes sanitized evidence under `verification/evidence/P06/` only when `P06_WRITE_EVIDENCE=1`.

## Local Contracts

- The JS mirror is verification scaffolding and client prediction only; durable authority remains Rust (`contracts/legacy-world/src/v2/motion.rs`). Unrun Rust tests are reported BLOCKED, never PASS.
- Synthetic identities/keys only; no network, publication, node data, binary edits or dependency installs.
- Keep JS errors/constants/tie-breaks byte-aligned with `contracts/legacy-world/src/v2/motion.rs`; any change updates both together.

## Work Guidance

- Run with `node --test tests/motion/motion.test.mjs` or via pueue:
  `pueue add --group default --working-directory "$PWD" -- env P06_WRITE_EVIDENCE=1 node --test tests/motion/motion.test.mjs`.
- Assert exact 222/223 vector, deterministic tie breaks, and atomic no-effect on rejection.

## Verification

- `node --test tests/motion/motion.test.mjs` — expected pass 13 tests.
- `P06_WRITE_EVIDENCE=1 node --test tests/motion/motion.test.mjs` — regenerates `verification/evidence/P06/` JSON artifacts.
- Rust `contracts/legacy-world/src/v2/motion.rs` tests remain BLOCKED without a permitted build.

## Child DOX Index

No child documents.
