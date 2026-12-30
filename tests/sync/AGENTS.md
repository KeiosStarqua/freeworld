# tests/sync/

## Purpose

P04 Node verification for durable synchronization, outbox recovery, presence, map import and host-map file persistence using synthetic identities, mocks and fixtures only.

## Ownership

- `transport.test.ts` — startup GET/subscribe/GET, full-key preservation, buffered/dedup notifications, generation fencing.
- `storage.test.ts` — memory namespace naming, volatile denial, atomic commit/head CAS, writer coordination (including Web Locks denial fallback).
- `outbox.test.ts` — state machine, reducer status, unknown-send read/compare/retry, quarantine and rollback journal.
- `batch.test.ts` — byte/cost batching, jittered backoff bounds, in-flight cap 2, invalid-batch split, reconciler triggers/rate limit.
- `map.test.ts` — preview/validation/confirmation/atomic commit, host-map helpers, atomic file predecessor recovery, projection worker/fallback.
- `presence.test.ts` — separate context, `(seq,id)` ordering, 15s/1Hz stale sweep, GET-not-fresh, reconnect sequence, opt-out/disclosure, public-pilot policy, FW-013 2,000-event benchmark.
- `regional-presence.test.ts` — bounded regional presence transport, cadence, hysteresis and expiry (UI hint only).
- `regional-presence-store.test.ts` — real store/session WSv1 wiring: manager cadence/hysteresis/caps/dedup, two-session convergence and region-transition hiding, reconnect replay dedup, new-session sample replacement, opt-out and stale expiry.
- `v2-adapter.test.ts` — v2 summary/delta seam using P03 JS mirror as an explicitly named test mock; v1 adapter.
- `store.test.ts` — FW-011/FW-012/FW-014 store scenarios, identity switch, duplicate notifications, orphan+parent recovery, presence heartbeat (legacy v1 path).
- `mock-world.ts` — mock contract transport (no real node/network); storage tests use the per-session memory store.

## Local Contracts

- Synthetic label-derived identities only; never private/deployment keys, traveler files, node data or live traces.
- The P03 JS sync mirror and fake transport are test mocks; passing them is not a Rust/WASM, live Freenet node or browser Playwright pass.
- Evidence writes are gated by `P04_WRITE_EVIDENCE=1` and go under `verification/evidence/P04/`.

## Work Guidance

- Keep tests deterministic and short; close every store session/timer (`store.close()`) and never launch a headless browser here.
- Preserve v1 regression tests; do not weaken existing suites to make P04 pass.

## Verification

- `node --test --test-concurrency=1 tests/sync/*.test.ts` — 46 tests, expected all pass.
- `node --test tests/rules.test.ts`, `node --test tests/v2/protocol.test.ts`, `node --test tests/convergence/convergence.test.ts` — regression checks.

## Child DOX Index

No child documents.
