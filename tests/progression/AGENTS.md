# tests/progression/

## Purpose

P11 verification for progression XP/levels, quest DAG, community projects, seasons, reward receipt routing and FW-034..FW-036 while Rust compilation is blocked.

## Ownership

- `progression.mjs` — test-only JS mirror of `contracts/legacy-world/src/v2/progression.rs` aligned with `content/seasons/registry.json` and the P08 economy mirror ledger; includes content validation, XP/unlock rules, quest progress, project contribution/refund, seasons/rewards, snapshot hooks and balance simulation.
- `progression.test.mjs` — Node `node --test` suite (13 tests) for content validation/CLI/cycle rejection/migration, FW-034 level boundaries, caps/anti-double-claim, balance simulation, FW-035 exact contributions and cancellation, typed P08 reward receipts, seasons/rollover/Stewarded epochs, FW-036 builder/co-op/peaceful traces and P09 snapshot fields. Writes sanitized evidence under `verification/evidence/P11/` only when `P11_WRITE_EVIDENCE=1`.
- `validate.mjs` — content validation CLI (`node tests/progression/validate.mjs [registry.json]`), exits non-zero on invalid content or failed balance simulation.

## Local Contracts

- JS mirror is verification scaffolding; durable authority remains Rust (`contracts/legacy-world/src/v2/progression.rs`). Rust/WASM compile and tests must be reported BLOCKED until actually run.
- All asset rewards and project debits/refunds route through the P08 ledger (typed source receipt / project account); never mint client balances.
- Synthetic identities and keys only; no network, publication, node data, shipped artifacts or dependency installs.
- Content graph changes must keep Kahn cycle rejection, reachability and satisfiable P08 costs; do not weaken assertions.

## Work Guidance

- Run `node --test tests/progression/progression.test.mjs` or via pueue for evidence regeneration:
  `pueue add --group default --working-directory "$PWD" -- env P11_WRITE_EVIDENCE=1 node --test tests/progression/progression.test.mjs`
- Validate content directly with `node tests/progression/validate.mjs`.

## Verification

- `node --test tests/progression/progression.test.mjs` — expected 13 pass.
- `node tests/progression/validate.mjs content/seasons/registry.json` — expected exit 0 and `balanceAllPathsMeetThresholds: true`.
- Regressions: `node --test tests/encounters/encounter.test.mjs`, `node --test tests/economy/economy.test.mjs`, `node --test tests/v2/protocol.test.mjs`, `node --test tests/rules.test.mjs`, `node --test tests/fixtures/reed-landing.test.mjs`, `(cd fixtures/v1-baseline && sha256sum -c SHA256SUMS)`.

## Child DOX Index

No child documents.
