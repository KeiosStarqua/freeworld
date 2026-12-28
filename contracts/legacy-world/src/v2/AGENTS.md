# contracts/legacy-world/src/v2/

## Purpose

Versioned FreeWorld v2 protocol: canonical signed body codec, profile/domain
derivation, NFC normalization, slow normative reference reducer, incremental
replay/sync, and proposed gameplay extension modules.

## Ownership

- `codec.rs` — v2 envelope/body codec, canonical JSON, action schemas, Ed25519 verification, `encode_intent`, `decode_verified`.
- `profile.rs` — profile descriptor validation, genesis/profile ID and signing-context domain derivation.
- `reference.rs` — protocol DAG, author chains, outcomes, atomic plans/commits and game/protocol roots.
- `cache.rs` — prefix checkpoints, prefix digest/checksum validation and exact-bytes signature cache (public protocol data only; no secrets).
- `index.rs` — `ReplayIndex`: dependency indexes, author/tile indexes, incremental suffix replay, cache hit/invalidation counters and stable-ID changes.
- `sync.rs` — 64-bucket / tiny-fingerprint summaries (<=3072 bytes), fixed binary delta/contract-state framing, merge/update helpers and stateless contract representation seam.
- `motion.rs` — P06 deterministic movement/reach/collision/action-cost rules (wired, uncompiled).
- `governance.rs` — P07 identity/membership/permissions/moderation records (wired, uncompiled).
- `economy.rs` — P08 ledger/escrow/farming/trade/reward rules plus P11 additive `refund_community` (wired, uncompiled).
- `encounter.rs` — P10 deterministic cooperative encounters/NPCs/rewards (wired, uncompiled).
- `progression.rs` — P11 XP/quests/seasons/community projects (wired, uncompiled).
- `snapshot.rs` — P09 SnapshotV2/archive/migration/Stewarded bundle rules with P10/P11 extension validators (wired, uncompiled).
- `convergence_tests.rs` — P03 Rust tests for FW-008..FW-010, cache fallback, framing vectors and 1,000 fault schedules (uncompiled/unrun).
- `nfc.rs`, `nfc_data.rs` — bounded Unicode 16.0.0 NFC normalization and generated tables (do not hand-edit tables).
- `tests.rs` — Rust native tests pinned to `tests/fixtures/v2/` (unrun here).

## Local Contracts

- `protocols/world/v2/specification.md` and fixture version 1 are the interface freeze; changes to action meaning, wire shape or roots require a new protocol/fixture version and namespace/profile ID. P06/P08/P10/P11 extensions are proposed and not in fixture version 1.
- Rust alone owns durable effects. Replay reuses the v1 `Game::apply` on a cloned game; rejected actions mutate nothing. Presence is never admitted to v2 state or roots.
- `contracts/legacy-world/src/v2` never reinterprets v1 packets; v1 domain/parser/order/game rules remain intact. Only `pub mod v2` in `contracts/legacy-world/src/lib.rs` and `Clone` derives in `contracts/legacy-world/src/game.rs` were added for P02 atomic cloning.
- No new dependencies (no `unicode-normalization`); update NFC data only with a reviewed Unicode table regeneration.
- P03 checkpoints are acceleration hints only: require matching profile/domain/reducer version/exact prefix digest, count cache hits/invalidations, fall back to verified replay when stale/corrupt, and never prune the open log or retain signing secrets.
- Summaries partition durable IDs into 64 disjoint buckets by the first six digest bits; tiny states may use a sorted 16-byte fingerprint list when smaller. Equal roots emit zero delta bytes; empty/unknown summaries request full catch-up; pending/rejected/tombstone packets stay durable. Merge/update laws are identity, commutative, associative and idempotent.
- Keep `tests/convergence/sync.mjs` and `tests/fixtures/v2/p03-sync-vectors.json` byte-aligned with `sync.rs`/`cache.rs` digest and framing rules; the contract seam is stateless (`contract_*` functions in `sync.rs`) and `contracts/legacy-world/src/contract.rs` v1 remains untouched.
- P16 wired all extension modules into `mod.rs` and re-exported their public items; `CancelResult` is re-exported from `economy` only (`progression::CancelResult` stays qualified). Modules are **uncompiled/unrun**; `artifacts/wasm/*.wasm` remain v1 baseline.

## Work Guidance

- Keep JS mirror (`tests/v2/*.mjs`) byte-for-byte aligned with Rust when schemas or root canonicalization change, and regenerate fixtures with `node tests/v2/make-fixtures.mjs`.
- Bounds before expensive work: 2,048-byte signed body, 4,096-byte envelope, exact field/arity checks, canonical re-encoding equality, signature verification.
- Never report Rust/WASM tests as passed without a real build/test run.

## Verification

- `justrust test` — Rust native tests (`contracts/legacy-world/src/v2/tests.rs`, `convergence_tests.rs`, embedded module tests), when available; `npm run compile` rebuilds WASM/contract targets. **BLOCKED** in this environment.
- `node --test tests/v2/protocol.test.mjs` — JS signing bridge + test-only reference mirror (FW-004..FW-007, permutations, 1,000 seeded traces).
- `node --test tests/convergence/convergence.test.mjs` — P03 JS mirror tests (FW-008..FW-010, 1,000 fault schedules, framing vectors).
- `node --test tests/fixtures/reed-landing.test.mjs` and `node --test tests/rules.test.mjs` — unchanged v1 replay regression checks.

## Child DOX Index

No child documents.
