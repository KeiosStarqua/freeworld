# packages/renderer-three/src/render/

## Purpose

P12 rendering optimization and governance helpers: 16 x 16 static chunks, tile diff revisions, instance swap-delete indices, distance LOD, frame slicing/allocation budget, quality governor, resource disposal, frame stats and accessibility helpers. Streamed World Storage v1 rendering also hosts the Strata presentation layer (terrain, procedural models, worker queue, crowd, lighting); see `docs/architecture/strata-art-engine.md`.

## Ownership

- `src/streamModels.ts` bakes procedural parts into vertex-colored models. Cache the nine generator templates across chunks. Realm buildings share geometry by kind and growth until buildings or designs change. Ground cover belongs to its chunk and ignores picking. Select instanced trees at the trunk. Wild tree templates 5/6 use `TREE_SCALE = 1.8` in Original; Strata `pooled` scales `pine`/`broadleaf` 1.8 to match the same forest-tree height.
- `src/streamRenderer.ts` — `createStreamRenderer`: infinite streamed chunk renderer for World Storage v1 (`streamWorld.ts` builders), radius 2 load / radius 3 keep, camera/pointer movement with motion-package swept collision (`../../motion/src/index.ts`), building/resource/unloaded-chunk blocking and bounded A* click-to-move (goal tile may be a resource; adjacent stop). `followRouteStep` clamps each step to the next tile-center waypoint so routes never cut blocked corners or stall on rounding; keep waypoint snapping exact when changing movement code. Map drawing and `WorldRenderer` API. `info()` exposes canonical `resourceAt(x,z)` from loaded canonical entities plus engine surface resources (`resources` op), additive `sites`/`wildlife` descriptor arrays, and the handle exposes `sitesNear(x,z,r)` / `wildlifeNear(x,z)` visual queries (engine `sites`/`wildlife` ops; no state writes). POI markers are scene-level and reconciled by stable site ID (bounded 24, radius 96, LRU query cache); per-chunk wildlife is bounded (max 8/chunk, 64 total) and decorative-only (cosmetic idle/wander freezes under reduced motion; blocked tiles hide it; encounter/loot authority stays in the rules engine). `createWorldRenderer` picks it when `options.stream` is provided; legacy fixed-grid `scene.ts` otherwise. Additive Strata features: `setStyle('original'|'strata')`, `setLighting`, optional `RenderStream.subscribe`, worker-backed `SurfaceQueue`, per-chunk entity reconciliation and real stats.
- `src/render/landmarks.ts` — pure (no Three/DOM) canonical landmark helpers: `LandmarkQueries` bounded engine-backed `sitesNear`/`wildlifeInChunk` LRU caches, `planSites`/`planWildlife`/`mergeWildlife` stable-ID dedupe + caps, `siteVisual`/`wildlifeVisual` template mappings, deterministic `wildlifePose`/`anchorYaw`.
- `src/streamLandmarks.ts` — Three.js landmark builders: `LandmarkModelStore` renderer-owned geometry/material cache (Strata uses pooled procedural site and wildlife models from `strataSiteModel`/`strataWildlife`; Original uses baked vertex-colored models), `buildSiteMarker`, `buildWildlifeGroup`, `animateWildlifeGroup`; per-chunk wildlife materials are disposed with the chunk, pooled/owned landmark assets with style switch/teardown.
- `src/terrain/` — Strata terrain sampling, mesh/water/cover buffers, shaders, `maskCover`; see `src/terrain/AGENTS.md`.
- `src/procedural/` — validated MIT shape catalog, cosmetic hash, baker, retained model pool; see `src/procedural/AGENTS.md`.
- `src/render/surfaceQueue.ts`, `meshWorker.ts` — one-job mesh worker with generation-token discard, nearest-first ordering, timeout fallback and per-frame upload budget; `FW_MESH_WORKER` is inlined at build.
- `src/render/strataEntities.ts` — per-chunk instanced entity buckets from canonical chunk entities plus the rules engine's surface resources (`resources` op: stone/crystal); reconcile only changed buckets, hide cleared/building slots, render crystal as crystal, and never add a legacy-grid overlay.
- `src/render/crowd.ts` — Strata traveler rig (`strataTraveller`) and `StrataCrowd`: spatial index, frustum cull, 16 near / medium / far tiers, bounded 8 labels, 16 shadows, 256 visible / 2048 tracked.
- `src/render/lighting.ts` — shared local sRGB Day/Dawn/Dusk/Night light presets.
- `src/nameTag.ts` — camera-facing canvas-text nameplate (`nameTag()`) and bounded `playerLabel(key, name)` shared by the world map and overhead labels. Both renderers add a nameplate above every visible traveler (self included) and dispose its texture with the actor.

- `chunks.ts` — pure world/chunk math (`floor((tile + 72) / 16)`) and seam invalidation.
- `worldDiff.ts` — changed tile IDs and stable revisions (no full world JSON stringify).
- `instanceIndex.ts` — key/index lookup with swap-delete and moved-index update.
- `lod.ts` — full/simplified/impostor tiers with 2-tile hysteresis.
- `scheduler.ts` — generator time slicer (`maxSliceMs`) and per-frame allocation budget.
- `quality.ts` — 120-frame quality governor, ordering and manual override.
- `resources.ts` — owned GPU resource disposal tracker.
- `stats.ts` — frame-time ring buffer and nearest-rank percentiles.
- `accessibility.ts` — remappable keymap, reduced motion preference, 44 CSS px touch target helper.
- `lifecycle.ts` — `ListenerRegistry` tracking DOM listeners so `dispose()` removes them once.
- `chunkRenderer.ts` — Three.js per shape/material/chunk instanced buffers reusing mesh capacity.
- `types.ts` — public renderer handle/options/events/quality/accessibility interfaces; `index.ts` exports the typed `createWorldRenderer` wrapper around `createScene`.

## Local Contracts

- Pure modules (`chunks`, `worldDiff`, `instanceIndex`, `lod`, `scheduler`, `quality`, `resources`, `stats`, `accessibility`) must not import Three.js or DOM globals so Node tests can import them.
- `src/render/*.ts` is strictly typed (zero tsc errors; erasable syntax, explicit class fields). Public shapes are exported interfaces (`QualityLevel`, `QualityChange`, `KeyBindings`, `FrameSummary`, `SliceTask`, `ChunkRendererOptions`, `ChunkRendererStats`, `BatchEntry`, ...). `ChunkBucket` casts art's `geometries`/`materials` tables to `Record<string, ...|undefined>` because unknown buckets throw at runtime.
- `ChunkRenderer` never disposes shared `geometries`/`materials` from `art.js`; only per-chunk InstancedMesh buffers.
- LOD/quality/foliage/style/lighting changes must never alter collision, resource availability, selections or gameplay state. Strata uses `surfaceAt` only for visual anchors; keep `sampleHeightAt` exports and canonical geometry unchanged. Original stays the default style.
- No dynamic code evaluation or external assets; bundled by esbuild into the standalone/hosted CSP builds.
- Site/wildlife rendering is presentational only: never hide/claim authoritative encounter, loot or HP state from local poses; cache sizes, radii, marker counts and per-chunk wildlife caps stay bounded; clear query caches/markers on realm change, style switch, chunk unload and dispose.

## Work Guidance

- Keep scene public API compatible (`createScene` return methods); additive methods (`stats`, `setQuality`, `getQuality`, `setKeymap`, `getKeymap`, `setReducedMotion`, `setSun`, `getSun`, `setStyle`, `setLighting`, `dispose`) are safe.
- `dispose()` is idempotent: stops RAF, removes every listener through `ListenerRegistry`, cancels scheduler work, disposes scene-owned GPU resources and calls `renderer.dispose()`; `createWorldRenderer` also removes the canvas it created.
- Shared UI files (`apps/web/src/main.ts`, `apps/web/index.html`, `apps/web/src/shared/styles/world.css`) are P13-owned; put integration changes in `verification/reports/P12-ui.patch`/report, not here.
- Rebuild generated outputs only through the owning pipeline; do not hand-edit `artifacts/web/` or `artifacts/web/FreeWorld.html`.

## Verification

- `node --test tests/render/*.test.ts` — pure module, ChunkRenderer reuse/disposal, art Batch compatibility, listener/dispose lifecycle, Strata terrain/art/crowd/stream tests and landmark site/wildlife query/mapping/cache/build tests (`landmarks.test.ts`).
- `pnpm art:validate`; `node scripts/art/browser.ts` (standalone Strata browser checks).
- `node tests/render/benchmark.ts --out verification/evidence/P12` — FW-037/038 Node harness (browser/GPU/physical-mobile metrics remain UNTESTED/BLOCKED without runners).

## Child DOX Index

- `src/terrain/AGENTS.md` — terrain sampling, surface buffers and masks.
- `src/procedural/AGENTS.md` — shape catalog, grammar validation and baking.
