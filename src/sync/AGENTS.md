# src/sync/

## Purpose

P04 browser synchronization, durable outbox/recovery, presence channel and map-import helpers. Browser adapters in `src/network.js` and `src/store.js` consume these modules; durable authority remains Rust.

## Ownership

- `packet.js` — envelope validation, authenticated packet IDs (v1 32-hex prefix, v2 64-hex), presence context helper.
- `verify.js` — browser-safe v1/v2 envelope domain/bounds/canonical/Ed25519 verification before ingest or persistence.
- `transport.js` — generation-fenced `DurableTransportClient` (optional `idOf` override lets `src/chat/world.js` reuse it for chat packets; GET -> subscribe -> gap GET startup, notification buffering/dedup by full envelope identity, timeout/stale fencing).
- `storage.js` — v2 IndexedDB namespace (`freeworld-v2-*`) with identity meta, atomic `commitIntent` CAS plus volatile descriptor; existing v1 saves are read-only and opened only for explicit opt-in import.
- `coordination.js` — single-writer coordinator (Web Lock + IDB CAS; fail closed without safe coordination).
- `outbox.js` — Draft -> SavedLocal -> Sent -> TransportAck -> ObservedInState state machine, reducer status, unknown-send read-and-compare, quarantine and rollback journal.
- `batch.js` — byte/cost batching, 0.5–30s jittered backoff, in-flight cap 2, invalid-batch split, reconciliation rate-limit/measurement.
- `presence.js` — separate-context presence samples, canonical max `(seq,id)`, 15s/1Hz stale sweep, opt-out/disclosure, public-pilot policy gate and local-only fallback transport.
- `map-import.js`, `map-file.js` — map preview/validation/confirmation/atomic commit and host-map domain/presence helpers.
- `v2-adapter.js` — v1 old-save adapter and v2 sync format-1 seam over injected P03 sync ops (Rust contract seam; JS mirror used only as test mock).
- `projection.js` — verified-change projection bridge (worker when CSP permits, tested main-thread fallback).
- `atomic-file.js` — Node-only temp+fsync+atomic-rename helper with one predecessor (imported by `scripts/host-map.mjs`; not part of the browser bundle).

## Local Contracts

- Never treat local optimistic state as observed inclusion; outbox deletion requires authoritative inclusion or a terminal input-error quarantine.
- Persist signed bytes, ID, author head and outbox entry in one IndexedDB transaction before durable local success; never use `view.tip`/history length as a persistence predicate.
- Verify envelope domain/bounds/canonicality/signature (and engine acceptance for durable v1 actions) before adding to local state or durable storage; tolerate invalid stored rows on reload and never let an invalid twin shadow a valid packet.
- v2 saves use a new namespace; v1 saves, v1 packets and presence fixtures are never modified or reinterpreted. Legacy v1 reads require explicit opt-in and the session never creates or writes the v1 database. Presence never enters durable state, roots or economic logic.
- Presence has no authoritative clock: age from local receipt, GET snapshots are never fresh, and public pilots stay disabled without an actor capacity policy.
- v2 sync operations are injected from the P03 contract/WASM seam; do not duplicate P03 framing here. The JS mirror under `tests/convergence/` is test-only.

## Work Guidance

- The browser is plain ES modules bundled by esbuild; do not import Node-only modules (`atomic-file.js`) from browser code.
- Keep the legacy `connect()` facade compatible with `tests/node.mjs` and `scripts/host-map.mjs`.
- Rust presence rules live in `rules/presence.rs` and need coordinator wiring (`pub mod presence;` in `rules/lib.rs`); do not claim Rust compile/native/WASM checks in this environment.

## Verification

- `P04_WRITE_EVIDENCE=1 node --test tests/sync/*.test.mjs` — 31 pass covering FW-011..FW-014 Node/mock scenarios, transport fencing, storage CAS, outbox, batching and adapters.
- `node --check src/sync/*.js` and the dry esbuild bundle of `src/main.js` must succeed.
- Browser Playwright session, live Freenet node and Rust compilation are UNTESTED/BLOCKED in P04's environment.

## Child DOX Index

No child documents.
