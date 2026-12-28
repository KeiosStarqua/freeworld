# contracts/legacy-world/

## Purpose

Single Rust rules engine shared by the browser WASM module, the Freenet contract, and native tests.

## Ownership

Owns deterministic game projection (`game.rs`), packet log and validation (`lib.rs`), terrain generation (`terrain.rs`), profile/domain validation (`profile.rs`), separate presence channel rules (`presence.rs`), and the browser/contract ABIs (`browser.rs`, `contract.rs`). `v2/` owns the versioned protocol codec, profile derivation, reference reducer, incremental replay/cache, summary/delta sync, motion, governance, economy, encounters, progression and snapshot/archive modules.

## Local Contracts

- `Game::apply` and the `Action` enum in `game.rs` are the source of truth for gameplay; a rejected action must have no side effects.
- Projection must be deterministic: no device time, random values, network arrival order, or unsorted collections. Use `BTreeMap`/`BTreeSet` and integer coordinates.
- Signed history is append-only: keep rejected packets in the log with their reason; never upload a replacement bag of items.
- Change the resource generator only as a new game domain. For new resources, update generator, visual model, and UI labels together.
- `browser.rs` (no feature) is the wasm32 browser ABI with no imported JS or ambient entropy; `contract.rs` (`contract` feature) is the Freenet contract entrypoint and must keep the exported functions checked by `scripts/build/compile.sh`.
- v1 packets/domain/order/saves remain untouched; v2 lives only under `contracts/legacy-world/src/v2/` with its interface frozen in `protocols/world/v2/specification.md` and `tests/fixtures/v2/` fixture version 1. `contracts/legacy-world/src/game.rs` only added `Clone` derives for v2 atomic plans. P03 reference.rs only widened `to_v1_action`/`map_rule_error`/`outcome_json` to `pub(crate)`; `contracts/legacy-world/src/contract.rs` v1 is unchanged.
- P16 wired `pub mod presence;` in `lib.rs` and all v2 modules (`economy`, `encounter`, `governance`, `motion`, `progression`, `snapshot`) into `v2/mod.rs`; **all custom v2/presence Rust remains uncompiled/unrun** in this environment. Shipped `artifacts/wasm/*.wasm` are the preserved v1 baseline; do not claim a v2 compile/test pass without a real permitted build.

## Work Guidance

- Start changes at `Action` and `Game::apply`; add a test covering concurrent operations and one covering reordered duplicates.
- Keep packet payloads and messages within the documented limits (v1 768 bytes; v2 signed body 2,048 bytes, route cap 64). v1 behavior changes are forbidden; v2 contract changes require a new namespace/profile ID and protocol fixture version.
- Proposed P06/P08/P10/P11 action extensions are not in frozen fixture version 1; require a reviewed protocol revision before wire use.
- Use justrust for Rust builds/tests on this machine when available; do not run local cargo builds.

## Verification

- `justrust test --features contract` — native Rust rule tests (`contracts/legacy-world/src/tests.rs`, `contracts/legacy-world/src/v2/tests.rs`, `contracts/legacy-world/src/v2/convergence_tests.rs` and embedded module tests when tooling is available); **BLOCKED** here.
- `bash scripts/build/compile.sh` — builds both WASM targets and regenerates `artifacts/keys/key` (needs wasm32 target and `fdev`); **BLOCKED** here.
- `npm test` — Node-run v1 browser WASM rule tests.
- `node --test tests/v2/protocol.test.mjs` — P02 JS signing bridge + reference mirror fixtures.
- `node --test tests/convergence/convergence.test.mjs` — P03 JS mirror incremental/sync convergence tests.
- `node scripts/release/manifest.mjs --check` — confirms manifest v1 artifact digests/exports/atlas identity.

## Child DOX Index

- `v2/AGENTS.md` — v2 protocol codec/profile/reference/replay/sync and gameplay extension modules (motion, governance, economy, encounters, progression, snapshot).
