# tests/render/

## Purpose

P12 Node-only tests and harnesses for chunk invalidation, world diff revisions, LOD/quality/scheduler helpers, resource disposal and renderer statistics. No browser automation is required.

## Ownership

- `render.test.mjs` — `node:test` coverage for `packages/renderer-three/src/render/**`, art `Batch` compatibility and scene source guardrails.
- `lifecycle.test.mjs` — `ListenerRegistry` removal/idempotency, renderer `dispose()` guardrails and `createWorldRenderer` export/host validation.
- `baseline-profile.mjs` — reproducible pre-change source/fixture renderer profile (`verification/evidence/P12/baseline-profile.json`).
- `benchmark.ts` — FW-037 presence/edit invalidation counters, FW-038 20-realm resource-lifecycle simulation, FW-039 UNTESTED record.
- `strata-terrain.test.ts`, `strata-art.test.ts`, `strata-crowd.test.ts`, `strata-stream.test.ts` — Strata terrain/sampling, grammar/catalog, crowd tiers and worker/streaming/canonical invariance suites.
- `landmarks.test.ts` — canonical site/wildlife template mappings, engine/worldgen query parity, bounded LRU query caches, stable-ID dedupe across adjacent chunks, cosmetic pose bounds/reduced-motion freeze, both-style site marker models, pooled Strata wildlife models (rabbit/deer/boar/guardian) and wildlife group build/animation/disposal.

## Local Contracts

- Never fabricate browser/WebGL/GPU frame metrics; label Node render-prep timings separately and keep hardware metrics `null`/`UNTESTED`/`BLOCKED`.
- Do not launch headless browsers from these tests; browser profiling stays with the existing Playwright harness when available.
- Fixtures are deterministic synthetic data; no live network, real identities or user saves.

## Work Guidance

- Run pure tests directly; run benchmark via `pueue` and write outputs under `verification/evidence/P12/`.
- Keep assertions on production pure modules so regressions in invalidation/diff/disposal fail tests.

## Verification

- `node --test tests/render/*.test.ts`
- `node tests/render/baseline-profile.ts --out verification/evidence/P12`
- `node tests/render/benchmark.ts --out verification/evidence/P12` (via pueue)

## Child DOX Index

No child documents.
