# contracts/world-storage/

## Purpose

Freenet contract ABIs for World Storage Protocol v1: WorldHead, WorldEpoch, ChunkTerrain, ChunkEntities, SaveManifest and Game (params kind 6, legacy-compatible signed packet log, domain `freeworld/v1/ws1-<16hex>-e<epoch>`). One reusable WASM per contract type, selected by Cargo feature (`contract-head`, `contract-epoch`, `contract-terrain`, `contract-entities`, `contract-manifest`, `contract-game`, plus `freenet-main-contract`).

## Ownership

- `src/lib.rs` — thin Freenet `ContractInterface` wrappers; all validation/merge/summary/delta logic lives in `crates/world-protocol`.
- Outputs: `artifacts/wasm/world-storage-{head,epoch,terrain,entities,manifest,game}.wasm` plus browser rules engine `artifacts/wasm/world-storage-engine.wasm` (from `crates/world-game`, `browser-abi` feature).

## Local Contracts

- Contract IDs are derived by Freenet from exact WASM bytes + encoded instance params (never an application hash). New params create a new instance; code changes create a new code hash.
- `validate_state` and `update_state` validate the same way for full and delta records: bounded decode, params/shard binding, writer allowlist, bounds, canonical bytes, Ed25519 signature, per-key max join.
- Game contract is open-write (`writer_allowed` always true); authority comes from each packet's Ed25519 author signature and the params-derived domain. Validate/update/summary/delta accept only kind-6 params and canonical projected state.
- Chunk contracts are created lazily only when modified. Missing contract is treated as absent base, never as verified empty replacement.
- No contract imports legacy-world or shares its key/genesis/artifacts.

## Work Guidance

- Edit protocol logic in `crates/world-protocol`; keep this crate ABI-only.
- Run cargo through pueue `rust` group. Never alter frozen v1/identity-vault/world-chat artifacts.

## Verification

- `bash scripts/build/compile-world-storage.sh` — builds all six contract WASM types plus `world-storage-engine.wasm` and verifies `validate_state`, `update_state`, `summarize_state`, `get_state_delta` and engine `reserve`/`run`/`size` exports.
- `cargo test --offline -p freeworld-world-game -p freeworld-world-protocol -p freeworld-world-types` — rules, encoding, game contract merge/summary/delta and rejection tests.

## Child DOX Index

No child documents.
