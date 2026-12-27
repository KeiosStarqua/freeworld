# evidence/P10/

## Purpose

Sanitized raw verification evidence for P10 NPCs and cooperative encounters (FW-032, FW-033, golden vectors, content validation, NPC/P06/P07 hooks, party/steward/peaceful invariants, regressions and environment).

## Ownership

- `node-encounters-tests.txt` — Node test log (`P10_WRITE_EVIDENCE=1 node --test tests/encounters/encounter.test.mjs`).
- `fw-032.json`, `fw-033.json` — acceptance traces for both Open and Stewarded profiles.
- `formulas.json`, `content-validation.json`, `npc-affordances.json`, `boss-peaceful.json`, `determinism.json`, `party-travel.json`, `stewarded-deadline.json`, `client-quest.json`, `seeded-playthroughs.json` — generated deterministic summaries.
- Regression logs (`v1-fixture-check.txt`, `regression-tests.txt`, `protocol-v2-unchanged.txt`, `local-gate.txt`), `environment.txt`, `commands.txt`, `rust-blocked.txt` — recorded commands/exit codes/environment.

## Local Contracts

- Evidence is append-only and sanitized: synthetic identities only, no private keys, node data, real traces or secrets.
- Rust compile/native tests are BLOCKED in this environment and recorded as such; JS mirror evidence is not a Rust/WASM pass.

## Work Guidance

- Regenerate JSON evidence with `P10_WRITE_EVIDENCE=1 node --test tests/encounters/encounter.test.mjs`; do not hand-edit raw logs.

## Verification

- `bash tools/local-gate.sh` and the commands recorded in `evidence/P10/commands.txt`.

## Child DOX Index

No child documents.
