# tests/perf/

## Purpose

P01 timing, stream/presence and proposed-budget harnesses for the browser WASM rules engine.

## Ownership

- `instrumented-engine.mjs` — same JSON ABI as `packages/wasm-bindings/src/core.js` with stage timings and WASM memory pages.
- `stream.mjs` — stream-only Here/presence harness at 1, 8 and 32 actors; NDJSON records and summary.
- `budgets.json` — proposed reference budgets for P00 approval (not an approved release gate).

## Local Contracts

- No live node, socket, publication or browser compositor is started; memory numbers are this Node process only and exclude compositor/WebGL/GPU and Freenet node.
- Stage fields that cannot be split through the JS ABI stay `null`; do not invent measurements.
- p95 is nearest-rank on sorted samples (`ceil(p*n)-1`, zero based); p99 is omitted when n<100.
- Heavy runs go through pueue; use `verification/evidence/P01/` for recorded outputs and keep raw traces sanitized.

## Work Guidance

- Proposed budget targets are never silently loosened; record measured values and scope in `verification/evidence/P01/analysis.md` and `summary.json`.
- Stream reconnect is a local engine replay simulation, not a live socket reconnect.

## Verification

- `node tests/perf/stream.mjs --out verification/evidence/P01/stream.ndjson --summary verification/evidence/P01/stream-summary.json`
- `node scripts/bench/p01.mjs --out verification/evidence/P01` (via pueue for full runs)

## Child DOX Index

No child documents.
