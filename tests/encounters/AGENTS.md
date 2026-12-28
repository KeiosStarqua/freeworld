# tests/encounters/

## Purpose

P10 verification for cooperative encounters, NPCs, FW-032, FW-033, content validation, P06/P07/P08 integration and deterministic seeded playthroughs while Rust compilation is blocked.

## Ownership

- `encounter.test.mjs` — Node `node --test` suite (11 tests) exercising `packages/encounters/src/` with `tests/economy/economy.mjs`, `packages/motion/src/`, `packages/safety/src/` and synthetic identities; writes sanitized evidence under `verification/evidence/P10/` only when `P10_WRITE_EVIDENCE=1`.
- `golden-vectors.json` — pinned balance/ID golden vectors (`freeworld.encounters.golden.v1`) for fixed seed 7351, profile `b`×64, content version `encounters-2026-12-27.1`; regenerate with the test's canon when balance/content changes.

## Local Contracts

- JS mirror is verification scaffolding; durable authority remains Rust (`contracts/legacy-world/src/v2/encounter.rs`). Rust/WASM compile and tests must be reported BLOCKED until actually run.
- Synthetic identities/keys only; no network, publication, node data, artifact edits or dependency installs.
- Content stays bounded; any balance/content change updates `content/encounters/registry.json`, `golden-vectors.json` and the Rust constants together.

## Work Guidance

- Run `node --test tests/encounters/encounter.test.mjs` or via pueue when regenerating evidence:
  `pueue add --group default --working-directory "$PWD" -- env P10_WRITE_EVIDENCE=1 node --test tests/encounters/encounter.test.mjs`.
- Assert exact guard/strike formulas, duplicate winning-turn idempotency, single reward receipt, absent/rejoin/exit no-reward/no-loss traces.

## Verification

- `node --test tests/encounters/encounter.test.mjs` — expected 11 pass.
- Regressions: `node --test tests/v2/protocol.test.mjs`, `node --test tests/rules.test.mjs`, `node --test tests/fixtures/reed-landing.test.mjs`, `(cd fixtures/v1-baseline && sha256sum -c SHA256SUMS)`.

## Child DOX Index

No child documents.
