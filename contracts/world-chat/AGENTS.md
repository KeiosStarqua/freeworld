# contracts/world-chat/

## Purpose

Standalone Rust/WASM Freenet contract for the World chat channel: a public room whose state is a bounded ring of the latest signed chat messages. It is separate from the game contract (`contracts/legacy-world/src/`, `artifacts/keys/key`, `artifacts/genesis/genesis.json`) and chat never becomes game state.

## Ownership

- `src/room.rs` — all room rules, pure (no Freenet types): packet shape/bounds/canonical form/Ed25519 check, `(seq, author)` ordering, merge (union, one message per `(author, seq)`, newest 200), delta admission (5-minute future clamp, 5 per 10 s per author, max 8 packets), summary/delta.
- `src/lib.rs` — Freenet ABI only (`validate_state`, `update_state`, `summarize_state`, `get_state_delta`); parameters are the signing context `freeworld/chat/<room>`.
- `src/tests.rs` — native unit tests.
- `Cargo.toml`, `Cargo.lock` — own crate and workspace (`[workspace]`), pinned `freenet-stdlib =0.12.4`; own `target/` (git-ignored).

## Local Contracts

- The signed body, limits and canonical form must match `packages/chat-client/src/message.js` exactly; the browser verifies the same bytes. Changing any rule, limit or the context changes `artifacts/wasm/worldchat.wasm` and the instance id: publish it as a new room (new context/params), never as an edit of a live one.
- Merge must stay commutative, idempotent and associative (pure union + top-N); admission rules apply to deltas only, never to peer state merges, so peers converge.
- Never import or modify the game contract, its key or genesis. No clock reads, randomness or non-determinism in the contract.
- Do not add dependencies beyond those already pinned.

## Work Guidance

- Run cargo only through pueue (`pueue add --group rust --print-task-id -- cargo test --offline -p freeworld-worldchat`, then `pueue wait`/`pueue log`); build artifacts with `bash scripts/build/compile-chat.sh`. Remove `contracts/world-chat/target/` when done.

## Verification

- `cargo test --offline -p freeworld-worldchat` (via pueue) — 11 pass.
- `bash scripts/build/compile-chat.sh` then `fdev verify-merge --wasm artifacts/wasm/worldchat.wasm --params artifacts/genesis/worldchat.params --state artifacts/genesis/worldchat.genesis.json --state <a> --state <b> ...`.
- `bash scripts/freenet/test-chat-node.sh` — live local node integration.

## Child DOX Index

No child documents.
