# packages/world-client/

## Purpose

Browser durable world client: saved world state (`store.js`), sync/outbox/storage/presence/map-import adapters and the v2 browser sync seam. Transport/packet/batch primitives live in `packages/freenet-client/`; durable authority remains Rust.

## Ownership

- `src/store.js` — `session` app state, `freeworld-v2-*` saves, outbox/sync integration, staged traveler restore, explicit-confirmation map import, legacy v1 read-only opt-in, replay against the shared rules engine.
- `src/sync/` — P04 storage/outbox/coordination/presence/map-import/v2-adapter/projection/verify helpers + `atomic-file.js`/`map-file.js` for Node host-map tooling.
- Transport (`DurableTransportClient`), packet, and batch primitives are owned by `packages/freenet-client/` and re-exported through `src/sync/index.js` for compatibility.

## Local Contracts

- Shared rules remain Rust-owned; JS mirrors are verification scaffolding only. Storage namespace stays `freeworld-v2-*`; legacy v1 reads require explicit opt-in.
- Verify untrusted incoming packets before mutating durable/local state; rejected/unauthenticated packets never enter saves or outbox.
- Node-only helpers (`atomic-file.js`) must never be imported by browser bundles.
- Evidence writes are gated (`P04_WRITE_EVIDENCE=1`) and go under `verification/evidence/P04/`.

## Work Guidance

- Keep JS mirrors byte-aligned with `contracts/legacy-world/src/v2/*.rs` and fixtures; do not weaken tests or hand-edit generated evidence.
- Rust presence rules live in `contracts/legacy-world/src/presence.rs`; do not claim Rust compile/native/WASM checks here.

## Verification

- `node --test tests/sync/*.test.mjs tests/chat/store.test.mjs tests/regression/*.test.mjs` (included in `npm run test:all`).
- `node --check packages/world-client/src/*.js packages/world-client/src/sync/*.js` and `npm run build`.
- `P04_WRITE_EVIDENCE=1 node --test tests/sync/*.test.mjs` regenerates sanitized `verification/evidence/P04/` artifacts.

## Child DOX Index

No child documents.
