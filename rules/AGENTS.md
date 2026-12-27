# rules/

## Purpose

Single Rust rules engine shared by the browser WASM module, the Freenet contract, and native tests.

## Ownership

Owns deterministic game projection (`game.rs`), packet log and validation (`lib.rs`), terrain generation (`terrain.rs`), profile/domain validation (`profile.rs`), and the browser/contract ABIs (`browser.rs`, `contract.rs`).

## Local Contracts

- `Game::apply` and the `Action` enum in `game.rs` are the source of truth for gameplay; a rejected action must have no side effects.
- Projection must be deterministic: no device time, random values, network arrival order, or unsorted collections. Use `BTreeMap`/`BTreeSet` and integer coordinates.
- Signed history is append-only: keep rejected packets in the log with their reason; never upload a replacement bag of items.
- Change the resource generator only as a new game domain. For new resources, update generator, visual model, and UI labels together.
- `browser.rs` (no feature) is the wasm32 browser ABI with no imported JS or ambient entropy; `contract.rs` (`contract` feature) is the Freenet contract entrypoint and must keep the exported functions checked by `scripts/compile.sh`.

## Work Guidance

- Start changes at `Action` and `Game::apply`; add a test covering concurrent operations and one covering reordered duplicates.
- Keep packet payloads and messages within the documented limits (768 bytes, validated profiles, bounded text).
- Use justrust for Rust builds/tests on this machine; do not run local cargo builds.

## Verification

- `justrust test --features contract` — native Rust rule tests (`rules/tests.rs`).
- `bash scripts/compile.sh` — builds both WASM targets and regenerates `bin/key` (needs wasm32 target and `fdev`).
- `npm test` — Node-run browser WASM rule tests covering the engine.

## Child DOX Index

No child documents.
