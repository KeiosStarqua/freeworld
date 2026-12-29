# contracts/identity-vault/

## Purpose

Standalone Rust/WASM Freenet contract holding one encrypted traveler identity blob per vault key. Parameters are `freeworld/vault/v1/<owner-hex-pk>` (the vault owner is derived from the 43-char vault token by `@freeworld/identity`); the browser seals/opens the identity and signs every state with that owner key.

## Ownership

- `src/lib.rs` — contract ABI (`validate_state`, `update_state`, `summarize_state`, `get_state_delta`) and state rules: JSON `{v:1, rev, box, sig}` bounded to 16 KB; Ed25519 signature over `freeworld/vault/v1\n<rev>\n<box>` by the params owner; monotonic `rev` (identical replay is a no-op, rollback/conflict rejected).
- `src/tests.rs` — native unit tests (valid/tamper/wrong owner, params/size/schema bounds, monotonic updates, summary/delta).
- `Cargo.toml` — crate `freeworld-identity-vault`, pinned `freenet-stdlib =0.12.4`; root workspace member.

## Local Contracts

- State is opaque encrypted bytes to the contract; the contract only verifies shape, size and owner signature. Changing this wasm changes the contract key/address: existing vaults built with older bytes become unreachable unless migrated. Treat the artifact as frozen after publication (`artifacts/wasm/identity-vault.wasm`).
- Never relax signature, revision monotonicity or bounds checks. Do not log or return key material.

## Work Guidance

- Run cargo only through pueue (`pueue add --group rust --print-task-id -- cargo test --offline -p freeworld-identity-vault`, then `pueue wait`/`pueue log`).
- Build `artifacts/wasm/identity-vault.wasm` with `bash scripts/build/compile-vault.sh` (via pueue); remove `target/` when done.

## Verification

- `cargo test --offline -p freeworld-identity-vault` (via pueue) — 4 pass.
- `bash scripts/freenet/test-vault-node.sh` — PUT/GET/UPDATE + rollback rejection on an isolated local Freenet 1.0.0 node.

## Child DOX Index

No child documents.
