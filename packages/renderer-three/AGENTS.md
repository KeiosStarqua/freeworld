# packages/renderer-three/src/render/

## Purpose

P12 rendering optimization and governance helpers: 16 x 16 static chunks, tile diff revisions, instance swap-delete indices, distance LOD, frame slicing/allocation budget, quality governor, resource disposal, frame stats and accessibility helpers.

## Ownership

- `chunks.js` — pure world/chunk math (`floor((tile + 72) / 16)`) and seam invalidation.
- `worldDiff.js` — changed tile IDs and stable revisions (no full world JSON stringify).
- `instanceIndex.js` — key/index lookup with swap-delete and moved-index update.
- `lod.js` — full/simplified/impostor tiers with 2-tile hysteresis.
- `scheduler.js` — generator time slicer (`maxSliceMs`) and per-frame allocation budget.
- `quality.js` — 120-frame quality governor, ordering and manual override.
- `resources.js` — owned GPU resource disposal tracker.
- `stats.js` — frame-time ring buffer and nearest-rank percentiles.
- `accessibility.js` — remappable keymap, reduced motion preference, 44 CSS px touch target helper.
- `chunkRenderer.js` — Three.js per shape/material/chunk instanced buffers reusing mesh capacity.

## Local Contracts

- Pure modules (`chunks`, `worldDiff`, `instanceIndex`, `lod`, `scheduler`, `quality`, `resources`, `stats`, `accessibility`) must not import Three.js or DOM globals so Node tests can import them.
- `ChunkRenderer` never disposes shared `geometries`/`materials` from `art.js`; only per-chunk InstancedMesh buffers.
- LOD/quality/foliage changes must never alter collision, resource availability, selections or gameplay state.
- No dynamic code evaluation or external assets; bundled by esbuild into the standalone/hosted CSP builds.

## Work Guidance

- Keep scene public API compatible (`createScene` return methods); additive methods (`stats`, `setQuality`, `getQuality`, `setKeymap`, `getKeymap`, `setReducedMotion`, `setSun`, `getSun`, `dispose`) are safe.
- Shared UI files (`apps/web/src/main.js`, `apps/web/index.html`, `apps/web/src/styles/world.css`) are P13-owned; put integration changes in `verification/reports/P12-ui.patch`/report, not here.
- Rebuild generated outputs only through the owning pipeline; do not hand-edit `artifacts/web/` or `artifacts/web/FreeWorld.html`.

## Verification

- `node --test tests/render/render.test.mjs` — pure module, ChunkRenderer reuse/disposal, art Batch compatibility tests.
- `node tests/render/benchmark.mjs --out verification/evidence/P12` — FW-037/038 Node harness (browser/GPU/physical-mobile metrics remain UNTESTED/BLOCKED without runners).

## Child DOX Index

No child documents.
