# contracts/identity-vault-delegate/

## Purpose

Freenet delegate (`freeworld-identity-vault-delegate`) that keeps the 43-char vault token in the node's persistent secret store, one slot per calling website contract (`MessageOrigin::WebApp`). This lets a bare website URL reopen the identity in the opaque sandboxed iframe where Web Storage is unavailable.

## Ownership

- `src/lib.rs` — `handle` (pure logic over a `Secrets` trait) and the `#[delegate]` entrypoint. Protocol: JSON UTF-8 <= 256 bytes; `{"op":"get"}` → `{"ok":true,"token":"…"|null}`, `{"op":"set","token":"<43 [A-Za-z0-9_-]>"}` → `{"ok":true}`, `{"op":"clear"}` → `{"ok":true}`; errors never include the token.
- `src/tests.rs` — in-memory unit tests (roundtrip, per-app slots, origin refusal, malformed input, corrupt value).
- `Cargo.toml` — crate `freeworld-identity-vault-delegate`, pinned `freenet-stdlib =0.12.4`; root workspace member.

## Local Contracts

- Secret key is `freeworld.vault.token.v1:` + calling website contract id bytes; reject non-WebApp origins and never log tokens.
- Changing any wasm byte changes the delegate key and loses tokens stored by the old delegate (users would need their vault URL fragment or recovery file). Treat `artifacts/wasm/identity-vault-delegate.wasm` as frozen.
- Registration fields use fixed 32-byte cipher and 24-byte nonce (node 1.0 requirement).

## Work Guidance

- Run cargo only through pueue (`cargo test --offline -p freeworld-identity-vault-delegate`, `cargo clippy ... -- -D warnings`); build with `bash scripts/build/compile-vault.sh` (via pueue).

## Verification

- `cargo test --offline -p freeworld-identity-vault-delegate` (via pueue) — 6 pass.
- Website E2E flow (shell hash + delegate recall on a bare URL) verified with headless Chromium on an isolated local node.

## Child DOX Index

No child documents.
