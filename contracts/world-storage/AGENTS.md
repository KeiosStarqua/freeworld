# contracts/world-storage/

## Purpose

Freenet contract ABIs for World Storage Protocol v1: WorldHead, WorldEpoch, ChunkTerrain, ChunkEntities and SaveManifest. One reusable WASM per contract type, selected by Cargo feature (`contract-head`, `contract-epoch`, `contract-terrain`, `contract-entities`, `contract-manifest`, plus `freenet-main-contract`).

## Ownership

- `src/lib.rs` — thin Freenet `ContractInterface` wrappers; all validation/merge/summary/delta logic lives in `crates/world-protocol`.
- Outputs: `artifacts/wasm/world-storage-{head,epoch,terrain,entities,manifest}.wasm`.

## Local Contracts

- Contract IDs are derived by Freenet from exact WASM bytes + encoded instance params (never an application hash). New params create a new instance; code changes create a new code hash.
- `validate_state` and `update_state` validate the same way for full and delta records: bounded decode, params/shard binding, writer allowlist, bounds, canonical bytes, Ed25519 signature, per-key max join.
- Chunk contracts are created lazily only when modified. Missing contract is treated as absent base, never as verified empty replacement.
- No contract imports legacy-world or shares its key/genesis/artifacts.

## Work Guidance

- Edit protocol logic in `crates/world-protocol`; keep this crate ABI-only.
- Run cargo through pueue `rust` group. Never alter frozen v1/identity-vault/world-chat artifacts.

## Verification

- `bash scripts/build/compile-world-storage.sh` — builds all five WASM types and verifies `validate_state`, `update_state`, `summarize_state`, `get_state_delta` exports.
- `cargo test --offline -p freeworld-world-protocol` — encoding, merge algebra, summary/delta and rejection tests.

## Child DOX Index

No child documents.
