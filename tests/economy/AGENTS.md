# tests/economy/

## Purpose

P08 verification for conservation accounting, farming cycles, bounded recipes, inter-realm economy groups, atomic escrow trade, typed reward receipts, P06/P07 interaction, and FW-025..FW-027 while Rust compilation is blocked.

## Ownership

- `economy.mjs` — test-only JS mirror of `contracts/legacy-world/src/v2/economy.rs` aligned with `content/economy/trade.json` (ledger, groups, orders, plants, harvest receipts, conservation report, signed ticks/receipts, motion adapter).
- `economy.test.mjs` — Node `node --test` suite for FW-025/FW-026/FW-027 (10,000 seeded traces with shrinker), races, overflow/insufficient atomicity, active-bag tool bonus, recipe bounds, farm receipts/mill bonus, escrow terminal markers/expiry/hidden cancel, conservation drift detection, reward receipt APIs, and motion/governance integration.

## Local Contracts

- The JS mirror is verification scaffolding only; durable authority remains Rust (`contracts/legacy-world/src/v2/economy.rs`). Rust tests are embedded but uncompiled/unrun while local Rust builds are prohibited.
- Synthetic identities/keys only; no network, publication, node data, shipped WASM edits or dependency installs.
- Evidence writes are gated by `P08_WRITE_EVIDENCE=1` and go to `verification/evidence/P08/`.
- Keep JS and Rust semantics aligned; record any discrepancy as a blocking integration note.

## Work Guidance

- Run with `node --test tests/economy/economy.test.mjs`, or under pueue when generating the 10,000-trace evidence:
  `pueue add --group default --working-directory "$PWD" -- env P08_WRITE_EVIDENCE=1 node --test tests/economy/economy.test.mjs`.
- The 10,000-trace test records the seed list and any shrunk failing trace; a non-empty failure set must fail the test.

## Verification

- `node --test tests/economy/economy.test.mjs` — P08 JS suite.
- `P08_WRITE_EVIDENCE=1 node --test tests/economy/economy.test.mjs` — regenerates `verification/evidence/P08/` JSON/log artifacts.
- Existing regressions: `node --test tests/rules.test.mjs`, `node --test tests/v2/protocol.test.mjs`, `(cd fixtures/v1-baseline && sha256sum -c SHA256SUMS)`.

## Child DOX Index

No child documents.
