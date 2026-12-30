# Strata World presentation engine

Status: Accepted (ADR 0013) · Date: 2026-12-29

Strata is an original, deterministic, browser-local look for World Storage v1
chunks: sculpted contour-shaded terrain, clipped water, curated faceted models
from a bounded JSON shape grammar, regional lighting presets and a batched
traveler crowd. It is a presentation layer only. The frozen `fw-geography-1`
generator, canonical heights, signed actions, packet bytes, contract IDs and
Freenet storage are unchanged. **Logical geography is canonical; graphics are
derived.** Original remains the default renderer and the rollback path.

## Canonical / rendered boundary

- `sampleHeightAt` (`streamRenderer.ts`) is the existing exported game query:
  floor the tile and read its north-west vertex eighth. Preserve it as-is.
- `surfaceAt` (`terrain/sampling.ts`) interpolates the visible SW–NE diagonal
  triangles (the same diagonal used by both renderers). Use it only for visual
  anchors: entities, buildings, avatars, camera and raycast hit clearance.
- Terrain geometry keeps every stored eighth-unit vertex. Contour bands, lips,
  rock tones and grass are shader/vertex-color effects on that surface, not
  displaced vertices. The renderer never mutates canonical `StreamChunkData`.
- A true geometric terrace profile (`strata-terrace-1`) is available as an
  experimental **solo test world** (ADR 0016): `crates/worldgen/src/terrace.rs`
  quantizes dry canonical heights to 0.5-tile steps while preserving water, and
  dedicated feature-cfg WASM artifacts (`worldgen-terrace.wasm`,
  `world-storage-engine-terrace.wasm`) drive both generation and the rules engine
  under the separate `freeworld/v1/wst-…` domain. Settings → Graphics →
  Experimental terraced test world enters/leaves it; shared worlds and default
  artifacts are untouched. `previewTerraces` remains the isolated gallery preview.
- The rule grid (`world-storage-engine.wasm` `grid`) is a separate Gather
  source from generator scenery. Strata renders both: generator templates keep
  their stable IDs; gather resources become compact marked models so every
  legal `Gather` target is visible. A `cleared` tile or building slot removes
  its model (and masks grass cover) without touching canonical state.

## Module map

| Module | Role |
| --- | --- |
| `packages/renderer-three/src/terrain/sampling.ts` | Input validation, visible-surface sampling, halo seam copy (`withHalo`), isolated terrace preview. |
| `.../terrain/prepare.ts` + `biomes.json` | Pure typed buffers for land, clipped water and ground cover. No Three import; runs in the mesh worker or as fallback. |
| `.../terrain/index.ts` | Three adapters, contour/strata shaders, water tide, reversible ground-cover mask (`maskCover`). |
| `.../procedural/grammar.ts` | Catalog validation, FNV-1a cosmetic hash, bounded expansion to primitive transforms and sockets. |
| `.../procedural/bake.ts` | Indexed vertex-colored geometry with corrected mirror winding and socket matrices. |
| `.../procedural/catalog.json` | Authored MIT recipes: palette roles, modules and variants for allowed entity templates 1–15, gather kinds, all gameplay/content construction kinds, six design styles, six site templates and four wildlife kinds. |
| `.../procedural/index.ts` | Semantic adapters (`strataModel`, `strataResource`, `strataSiteModel`, `strataWildlife`, `strataBuilding`) and the retained geometry pool (`retainStrataModels`). |
| `.../render/surfaceQueue.ts` + `meshWorker.ts` | One-job mesh worker with generation tokens, nearest-first scheduling, 5 s timeout fallback to main thread and per-frame upload budget. |
| `.../render/strataEntities.ts` | Per-chunk instance buckets shared by baked geometry; diff-only reconciliation on edits. |
| `.../render/crowd.ts` | Original traveler rig, three detail tiers, spatial grid, bounded labels and crowd counters. |
| `.../render/lighting.ts` | Shared local sRGB lighting presets (Day/Dawn/Dusk/Night). |
| `.../streamRenderer.ts` | Facade: loads/generates chunks, style/lighting/detail switches, picking, map, stats, context loss, disposal. |
| `packages/world-storage/src/generatorWorker.ts` | Optional streaming worker over the pinned `worldgen.wasm` with a 15 s fallback and synchronous path. |
| `apps/web/src/app/worldWorker.ts` | Browser worker port; embeds the generator via the build-time `FW_GENERATOR_WORKER` constant. |
| `packages/game-runtime` | `setGraphics(style, quality, lighting)` command, `ChunkSource` subscription wiring, local `fw-style` preference; `useTerraceTestWorld`/`leaveTerraceTestWorld` run the solo `strata-terrace-1` profile with its dedicated WASM artifacts and `wst-` domain. |
| `apps/web/src/features/settings/ProfilePanel.tsx` | Graphics controls: Map style, Local lighting, Detail, terraced test-world entry/leave, status and reset. |
| `crates/worldgen/src/terrace.rs` + `scripts/build/compile-terrace.sh` | Feature-cfg `strata-terrace-1` dry-height quantization and dedicated `worldgen-terrace.wasm` / `world-storage-engine-terrace.wasm` build. |
| `scripts/art/{validate,preview,gallery,browser,network}.ts` | Catalog validation, local preview/gallery fixtures, standalone bundle checks, isolated 3-node client stress. |

`packages/*` never import `apps/`; terrain and grammar modules have no DOM or
Three dependency where they run in Node or the worker. Per ADR 0011 the
original spec's `content/art/strata-v1/` layout is adapted into the existing
`procedural/` package location instead of adding a package just to relocate
data.

## Terrain pipeline

1. `validateSurface` checks dimension limits, integer height range
   `[-2048, 8192]`, biome/material/water enums, unique bounded entity IDs and
   scales before any allocation.
2. Inputs are the resolved `StreamChunkData` (halo `(size+1)^2`, cells
   `size^2`). The existing chunk cache/streamer resolves base + sparse terrain
   overrides; `withHalo` copies E/S/SE neighbour boundary samples when a
   neighbouring chunk changes.
3. `prepareSurface(chunk, lod)` builds:
   - **Land**: canonical two-triangle cells. At LOD 1/2, exact planar blocks
     with uniform material/biome are collapsed (`step` 2/4); every outer edge
     and any non-planar/edit cell stays full resolution, so adjacent detail
     levels meet without T-junctions. Vertex roles select biome/material palette
     colors and shadow-face roles; a shader adds global strata bands, rock
     darkening on steep faces, lip highlights and negative-safe floor pattern.
   - **Water**: every wet cell clipped against terrain above canonical water
     level using submerged vertices; emits depth per vertex for shallow/deep
     color and shore foam. Dry sentinel `-2147483648` only. Cosmetic tide
     uniform only; reduced motion freezes it.
   - **Cover**: coordinate-hash placement within dry grass/soil/mud cells,
     avoiding settlement lots and water; max 600 clusters LOD0, 150 LOD1, none
     LOD2. Cover ignores raycasts. Clusters retain their index ranges so
     `maskCover` hides/shows grass and gather targets without rebuilding terrain.
4. Geometry is built chunk-local (global `x/z = chunk*size + local`), uses
   `Uint16` indices, per-vertex normals/colors and materials that the renderer
   owns. Worker returns transferable typed arrays; Three buffers are created on
   the main thread.

Detail selection: chunk Chebyshev distance 0 is LOD0; distance 1 is LOD0
except at the lowest quality tier (LOD1); distance 2 is LOD1, or LOD2 at
quality level 3+; distance > 2 is LOD2. Switching detail or style re-enqueues
chunks with a new generation token. There is no coarse-border crack because
LOD never merges a chunk border.

## Procedural asset engine

- **Hash**: `visualHash(fields)` is 32-bit FNV-1a over UTF-8 fields each
  prefixed by its 4-byte little-endian byte length, followed by the final
  avalanche (`>>16`, `0x7feb352d`, `>>15`, `0x846ca68b`, `>>16`, unsigned).
  Golden vectors are pinned in `tests/render/strata-art.test.ts`; the catalog
  digest is `7de73ba4` (wildlife and content-registry building recipes added to gameplay-v1). Never use it for signatures or entity IDs.
- **Grammar** (`freeworld/shape-grammar/1`): primitives (`box`, `slab`, `bevel`,
  `wedge`, `hex`, `taper`, `cone`, `rock`, `crystal`, `blade`), `group`,
  `module`, `choose`, `repeat`, `mirror`, `if`, `socket`, `empty`. Palette keys
  only; no code, URL, arbitrary strings or runtime loading.
- **Validation**: whole graph traversed before expansion, including unselected
  branches. Rejects unknown fields/ops, cycles, duplicate IDs, bad refs,
  weights/counts/scale/rotation out of bounds, missing palette keys, excessive
  source/module/variant/palette/expansion/triangle budgets. Per-root triangle
  limits 12000/4000/500 by LOD (common plants 300/250/100); source <=1 MiB,
  each module <=64 KiB, 16 palette roles, 8 variants per semantic ID, max
  depth 8, 256 expanded nodes, `repeat` 1–32, `choose` 1–16 choices.
- **Bake**: expands to indexed faces, corrects winding for mirrored parts,
  converts sRGB palette roles once, exposes named sockets, computes bounds.
  Planar bevels become boxes past LOD0.
- **Selection**: variant = `visualHash([..., stableId, semanticName, 'silhouette']) % options.length`;
  weighted choices hash style, root and node path. Same inputs give the same
  model across order, browser and reload.
- **Pooling**: `strataModel` for generator templates 1–15 (template 10 uses the
  crystal/ore silhouette, 11–15 the neutral marker; valid protocol IDs never
  fall back to Original geometry), `strataResource` for gather kinds 1–5,
  `strataSiteModel` for the six site templates and `strataWildlife` for rabbit,
  deer, boar and guardian are cached by root/LOD and retained by renderers via
  `retainStrataModels`; only the last renderer disposal releases them.
  Realm-specific buildings are built per kind/style/growth and disposed when
  their last reference is gone. Unknown semantic IDs fall back to a neutral
  box; unknown art style falls back to the first validated recipe. Coverage is
  checked against Rust template numbers, construction kinds and wildlife kinds
  by `scripts/art/validate.ts`.

## Renderer integration and lifecycle

- `createStreamRenderer` takes `RenderStream` with optional `subscribe`;
  `WorldStreamer.subscribe` notifies `pending`/`synced` snapshots, so terrain
  edits and remote records replace chunks when the verified update arrives.
  The streamer's base cache is bounded (96 entries) and evicts only pristine
  generated entries.
- `install(data)` validates the address and surface, updates the chunk and
  re-enqueues E/S/SE neighbours whose halo changed. Each job carries the
  current chunk data, LOD, style and an `apply` closure; replacing a job makes
  older results stale (`SurfaceQueue` discards them). A stale load or late
  worker response never overwrites a newer chunk/style.
- `SurfaceQueue` runs one mesh at a time in a worker (`FW_MESH_WORKER` bundled
  by Vite/esbuild); errors/timeouts fall back to the synchronous path. The
  per-frame upload slice is capped (~2 ms coarse, ~3 ms fine) and drains the
  queue nearest-first.
- Entity reconciliation builds per-geometry instance lists, compares a
  signature, and swaps only changed buckets. Player-built buildings are keyed
  by kind/growth/design style; a blocked tile hides its model and cover.
- Lighting presets change local fog, directional light, ambient fill, sky tint
  and sun offset only. `reducedMotion` freezes walk/idle offsets and water
  tide; it is a rendering preference only.
- Picking: land raycast, building group first, crowd instance mapping to a
  peer tile (`actorAt`) before terrain; cosmetic water/cover/nameplates are
  excluded. Terrain hit height uses the rule grid when available, fallback
  `sampleHeightAt`.
- Context loss sets `context.active`, pauses draw and increments counters;
  `webglcontextrestored` resizes, re-enqueues detail and resumes. `dispose()`
  unsubscribes, disposes queue/worker/crowd/shared models, listeners, scene
  resources and renderer exactly once.
- Stats in `stats()` report real values: frame percentiles, chunk/load
  counts, request/failed/dropped/stale load counters, worker jobs/failures,
  prepare/apply timing, visible/culled/near/medium/far/label/shadow crowd
  counts, renderer.info memory/calls/triangles, owned buffer bytes and context
  counters. No placeholder success flags.

## Crowd rendering

`StrataCrowd` ingests normalized `[id, x, z, yaw]` peers derived from the
existing signed presence view (max 2048 entries, non-finite/out-of-range
rejected per sample, 15 s expiry). It indexes peers in 32-tile cells, frustum
filters, and sorts by distance then stable ID; max 256 visible. Up to 16 near
actors within 12 tiles use articulated rigs with blended locomotion; other
actors within 32 tiles use the simplified medium batch (12 Hz stride), and the
rest a single silhouette billboard. Only near actors cast shadows (max 16),
and at most 8 non-overlapping nameplates are drawn. The local player uses the
full rig. All animation is cosmetic; peer positions still follow the existing
presence semantics. Unit test `tests/render/strata-crowd.test.ts` covers 100
actors; the gallery fixtures measure browser rendering.

## Performance and budgets (measured vs not measured)

- Gallery smoke run (software SwiftShader, 800×500, 1 DPR, no warmup protocol):
  25-chunk standalone session reported 25 chunks, 0 failed, 0 stale loads and
  ~442k triangles at 960×540 on the software renderer; plaza crowd fixtures
  drew 1–100 actors with 4–18 calls and 4.8k–43k triangles depending on count.
  See `verification/evidence/strata-v1/gallery.json`, `solo.json`, `touch.json`.
- Real GPU run (2026-12-31, Chromium 161, ANGLE Vulkan **NVIDIA GeForce GTX 1650**,
  800×500): one 30 s warmup + 120 s measurement repeat per actor count (1–100)
  held **p50 16.7 ms / p95 16.7–16.8 ms / p99 16.8 ms** at 7,201 frames/120 s
  (60 fps), 4–18 calls and 4.8k–43k triangles; full 3-repeat aggregate not run.
  See `verification/evidence/strata-v1/hardware/gallery.json`.
- Integrated-APU touch run (ANGLE GL **AMD Radeon Graphics iGPU**, desktop 960×540
  and touch 390×800): 25 chunks / 0 failures, desktop 25 worker jobs, touch forced
  main-thread fallback, 10 style/quality switches and WebGL loss/restore passed;
  see `hardware-mobile/solo.json` / `touch.json`.
- 15-minute soak on the AMD iGPU (periodic style/detail switch + walking):
  36 samples, 25→34 chunks, 0 errors, JS heap 72.5→71.0 MB (max 115.1 MB), last
  frame window p50 16.7 ms / p95 33.3 ms; see `hardware/soak.json`.
- Physical-phone testing and WAN/multi-host/100-browser qualification are still
  environment limits; see `verification/README.md` for the evidence matrix.
- Budgets implemented in code: chunk LOD/budgets in `prepare.ts`; worker queue
  one active job and per-frame upload budget; pooled static models; bounded
  streamer base cache (96); bounded peer views (2048 tracked / 256 visible /
  16 detailed / 8 labels / 16 shadows); transferable worker buffers.

## Compatibility and security

- Original renderer path is untouched and remains the default: `setStyle`
  does not change gameplay, selected tile, movement speed or canonical state.
  Switching styles preserves chunks and avoids network requests (verified by
  `scripts/art/browser.ts` and `tests/e2e/baseline.spec.ts`).
- `strata-terrace-1` has an experimental solo test-world profile (ADR 0016) with
  Rust/WASM parity and movement/water tests; the gallery `previewTerraces` stays
  a visual-only preview. No shared world contract, network profile, migration or
  live reinterpretation exists; default artifacts are unchanged.
- No external assets, remote fonts, network calls, arbitrary shaders or
  `eval` are added. Catalog JSON and worker source are bundled by the existing
  deterministic Vite/esbuild pipeline; workers are inlined as strings and
  revoked URLs. Single-file and split artifacts build deterministically.
- Measured on 2026-12-31 with real GPU Chromium runs (ANGLE Vulkan NVIDIA
  GeForce GTX 1650 and ANGLE GL AMD Radeon iGPU), a 15-minute browser soak,
  hardware standalone checks and isolated local-node two-browser E2E; see
  `verification/README.md` and `verification/evidence/strata-v1/hardware/`.
  Hardware results qualify this machine only; physical-phone GPU, WAN
  multi-host and 100-independent-browser evidence remain environment limits.
- Known gaps: human visual sign-off before making Strata the default;
  network terrace contract/migration (the solo `strata-terrace-1` test world is
  ADR 0016; shared worlds stay on `fw-geography-1`); optional future rendering
  improvements stay out of scope.

## Verification entry points

```bash
pnpm art:validate
node --test tests/render/*.test.ts tests/world-storage/*.test.ts
pnpm art:preview                 # local gallery (http://127.0.0.1:4177)
pnpm art:fixtures                # regenerate verification/evidence/strata-v1
pnpm art:browser                 # standalone bundle checks + browser evidence
pnpm test:e2e                    # 13 baseline specs incl. graphics settings and terrace test world
bash scripts/lab/netns.sh node scripts/art/network.ts
bash scripts/lab/netns.sh node scripts/art/network.ts --clients
```
