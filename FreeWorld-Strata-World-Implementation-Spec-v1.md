# FreeWorld — Strata World & Procedural Art Engine

**Implementation specification v1.0 / 2026-12-29**  
**Target:** `KeiosStarqua/freeworld`, branch `main`, user-reported baseline `e3e5cd7`  
**Status:** Proposed engineering specification and coding-agent work order; not an implementation or a claim of tested capability.  
**Language:** English for direct use by autonomous coding agents.

## 0. Executive decision

Build an original, deterministic, browser-native visual identity for FreeWorld: **Strata World**. Terrain looks like sculpted topographic layers, with continuous terraces, exposed geological faces, designed ramps, rounded/beveled modular architecture, geometric foliage, crystalline resources, restrained material palettes, soft lighting and stylized water. Use a finite procedural shape vocabulary and authored grammars to generate coherent assets indefinitely. Do not copy Minecraft assets, character silhouettes, texture patterns, UI, terrain generator, proprietary code, maps, or branding. Use original design and standard geometry/mathematical methods.

The project already has a procedural heightfield/Three.js renderer and an independently versioned shared-world protocol. Do not turn it into a new game or replace Rust/WASM, Freenet, the existing signed world state, or the browser application. Evolve the presentation layer first. **Logical geography is canonical; graphics are derived.** A render mesh, decor seed, LOD, sprite, palette, shader, or generated model must never determine which action is valid on the network.

The desired product is one shared persistent world for at least 100 concurrent travelers (including a 100-player crowd in the same area), not 100 independent identity worlds. Partition world data spatially, let nodes retain and synchronize it according to existing protocol, and independently reconstruct visual chunks in each browser. Rendering 100 avatars locally and establishing real 100-client Freenet availability/convergence are different acceptance gates; neither may substitute for the other.

### 0.1 Normative language and scope

MUST = required acceptance; SHOULD = recommended unless measured evidence justifies a documented exception; MAY = optional. Proposed numerical values are initial defaults/budgets, not measured facts or Freenet limits. A coding agent MUST first reconcile this document with the exact checkout, repository AGENTS.md, protocol specifications and release gates. Where an existing authoritative interface already does the job, integrate rather than duplicate. Record discrepancies and decisions in `docs/decisions/` before changing behavior.

**Required delivery:** original Strata rendering mode; deterministic procedural art catalog and grammar compiler; terrain, cliffs, ramps, water, plants, vegetation, resources, village and player-built structures, travelers and common game visual feedback; chunk lifecycle and LOD; live multiplayer rendering and bounded presence; integration with existing storage, terrain/entity updates and legacy fallback; tooling, tests, evidence, build artifacts and release runbook.

**Not silently in scope:** replacing movement physics, world geography, core survival gameplay, contract ACL, player inventory, cryptography, identity, economic rules, modifying a live Freenet world, or introducing new storage providers. True volumetric excavation/caves and custom user-uploaded geometry are explicitly optional versioned extensions (§15). Do not fake these with visual holes that falsely imply playable space.

## 1. Baseline inspection and repository contract

### 1.1 Known baseline from review

Public `main` was inspected at `packages/renderer-three/src/streamWorld.ts`, `streamModels.ts`, and `streamRenderer.ts`; the exact user-reported commit was not independently checked out. The public README describes World Storage v1 as the default: a common 128-bit-seed world, 32 × 32 cells per chunk, 33 × 33 height samples/halo, Rust `fw-geography-1`, local Three.js geometry, and signed shared game state. Verify current branch and status before relying on any file names, fields or claims. The README mixes historical release-candidate notes with newer status; it is not proof of live deployment or testing.

| Existing seam | Observed behavior / required integration |
|---|---|
| `crates/worldgen/` | Deterministic geography, hydrology, biomes, vegetation and settlements; preserve generator ID/bytes unless separately versioned. |
| `crates/world-types`, `crates/world-spatial`, `crates/world-protocol` | Canonical coordinates, records, codecs and validation. Reuse definitions. |
| `contracts/world-storage/`, `packages/world-storage/` | Existing epoch/chunk resolution, cache, sparse overrides, Freenet synchronization; no new mesh-storage contract. |
| `packages/renderer-three/src/streamWorld.ts` | `StreamChunkData`, `buildStreamTerrainMesh`, `buildStreamEntities`, `buildStreamedChunkGroup`; current 33 × 33 vertex indexed terrain with two triangles per cell, vertex colors, flat shading, ground-cover mesh, instancing. |
| `.../streamModels.ts` | `streamModel(template)` caches baked `BufferGeometry`; `buildingModel` builds player structures via existing art functions. Coherent original grammar can replace visual builders while preserving semantic template IDs and footprints. |
| `.../streamRenderer.ts` | `refreshChunks`, `dropChunk`, `floorAt` / `sampleHeightAt`, `rebuildBuildings`, `displayPeers`, minimap, sky/sea shaders, quality governor, controls, raycast, disposal. Integrate or refactor here; preserve public runtime API. |
| `.../art.ts`, `.../scene.ts` | Existing primitive/batch helpers, avatar/legacy renderer. Keep legacy rollback path; migrate reusable pieces. |
| `apps/web/` | Browser composition, UI, world selection, actions, menus. Add graphics mode/settings and sync status through existing architecture. |
| `scripts/`, `tests/`, `verification/`, `artifacts/` | Existing compile/test/release pipeline, fixtures and evidence. Never overwrite frozen legacy fixtures. |

Observed source fields: `StreamEntity { id, template, x, y, z, rot, scale }` (positions in 1/8 tile, rotation in 1/65536 turn, scale 1024 = 1). `StreamChunkData { cx, cz, size, halo, heights, biomes, materials, water, entities }`. Height values are divided by 8; current no-water sentinel is `-2147483648`. Validate those definitions against actual authoritative code. Existing peer renderer interpolates remote x/z, samples ground y, creates a traveler group per visible-realm peer and expires stale entries. Existing stats and counters include estimates/placeholders; new evidence MUST use measured values, not hardcoded successful counters.

### 1.2 Required kickoff checklist (P00)

1. Read root and relevant nested `AGENTS.md`; run `git status --short`, `git rev-parse HEAD`, `git log -1`, `git remote -v`. Verify whether `e3e5cd7` is present and ancestral; report actual hash. Do not reset, stash, or overwrite another running job or dirty changes.
2. Inventory generator IDs, WASM artifacts, canonical height sampler, world-storage states, game rules, renderer exports, build targets, dependency constraints and supported browsers. Read `protocols/world-storage/v1/`, `docs/architecture/world-storage.md` and current release runbooks if present. Locate all tests and distinguish compiled Rust/WASM from JS mirrors.
3. Run documented non-destructive baseline tests/typecheck/release verification or record specific blocker. Save results, timings, screenshot suite and real renderer stats. Capture exact fixed seed/coordinates/camera for baseline comparison.
4. Verify which gameplay actions exist (movement, harvest, farm, building, portals, water/land rules, multiplayer). Preserve behavior. Do not add unsupported action semantics via UI alone.
5. Confirm current publishing job is not running before any write/deploy. Implement on a dedicated branch/worktree if repo policy permits. No publish, push, production update, or signing-key changes without authorization; build/test locally first.

### 1.3 Suggested module layout (adapt to actual repo)

```text
packages/renderer-three/src/
  terrain/                  # pure terrain algorithms + three adapters
    sampling.ts             # shared surface contract and canonical sampler adapter
    strata-profile.ts       # RenderStyle + bounded height/contour parameters
    strata-mesher.ts         # indexed contiguous terrace/contour surface
    cliff-mesher.ts          # exposed faces, strata bands and bevels
    water-mesher.ts          # water surfaces and shore masks
    seam.ts                 # world-coordinate edge keys, halo/LOD stitching
    mesh-data.ts             # validated typed arrays, no DOM or persistence
    terrain-lod.ts
  procedural/
    schema.ts               # validated grammar/catalog types (or protocol-types if shared)
    rng.ts                  # deterministic cosmetic substreams
    primitives.ts
    grammar.ts              # bounded expansion, no arbitrary code
    mesh-baker.ts
    asset-cache.ts
    variants.ts
    animation.ts
  styles/strata-v1/
    colors.ts               # generated types from catalog where possible
    material-library.ts
    terrain-style.ts
    vegetation.ts
    structures.ts
    travelers.ts
  render/
    chunk-manager.ts
    mesh-worker.ts
    water.ts
    lighting.ts
    crowd.ts
    visibility.ts
    metrics.ts
  streamWorld.ts            # compatibility adapter
  streamModels.ts           # compatibility adapter
  streamRenderer.ts         # integration/public facade
content/art/strata-v1/
  manifest.json
  palettes.json
  primitives.json
  biomes.json
  grammars/{trees,plants,resources,structures,travelers,props}/
  visual-fixtures.json
scripts/art/
  validate-catalog.*
  bake-preview.*
  render-fixtures.*
tests/art/                      # pure algorithm + fixtures
verification/evidence/strata-v1/ # reproducible results, not invented pass flags
```

Use existing pnpm workspace and dependency-cruiser rules. Pure data/compiler modules MUST not import `apps/web`, browser network, or Three.js scene classes; Three adapter may import pure modules. World storage/contract code MUST NOT import renderer code. Do not add packages simply to rename modules. JSON is the proposed canonical authoring format to avoid a second parser/dependency; YAML MAY be a validated offline authoring front end if already available, but runtime consumes compiled/bounded data only.

## 2. Art direction and design system

### 2.1 Design pillars

- **Readable silhouette:** large coherent layers, uncluttered geometry, recognizable objects at ordinary orbit-camera range; do not assemble heaps of unrelated random primitives. Every model has intentional silhouette, base, body, crown/roof, accent, negative space.
- **Strata geography:** broad flat meadow steps, distinct exposed rock faces, sloping connectors at navigable grades, distinct shoreline. Use a few purposeful contour levels rather than noisy staircases on every cell. Keep natural-scale hills and terrain generated by the existing geographic engine.
- **Modular craftsmanship:** beveled blocks, slabs, wedges, hexagonal prisms, tapered columns, faceted crystals. Square game grid remains canonical; hexagonal *decorative forms* do not change tile topology.
- **Color discipline:** each biome has primary, secondary and accent roles; muted terrain, recognizable foliage, warm architecture and limited saturated resources. Avoid unbounded random HSV values, per-vertex rainbow noise and harsh neon.
- **Material legibility:** stratified stone bands, timber grain suggested by long tonal streaks, clay roofs, water highlights and grass shapes derived in world or object space without imported images. Use consistent geometric bevel width and silhouette proportions.
- **Physical coherence:** root objects on the actual surface, respect footprints and paths, orient roofs/walls meaningfully, avoid floating objects, vegetation through buildings, Z fighting, stretched world textures and flickering seams.
- Original style independent of Minecraft: distinct terrain profile, color semantics, character proportions, resource silhouettes and interface; no unlicensed asset downloads or style-replication requirement.

### 2.2 Palette seed values (sRGB hex, editable in art catalog)

| Biome | Ground | Shadow face | Accent | Foliage / local detail |
|---|---|---|---|---|
| Meadow | #91AA68 | #657D54 | #E2C77A | #527E4F |
| Temperate forest | #668A61 | #425F55 | #D6A75E | #2F6559 |
| Highland | #A6A39A | #6B7279 | #D9C6A8 | #5D836A |
| Coast | #DEC49A | #B59A77 | #76B7B4 | #73905F |
| Desert | #D5AC74 | #A67359 | #E6D19C | #59866E |
| Snow | #E4EBE6 | #9CAEB9 | #D6BA91 | #668B85 |
| Wetland | #799A75 | #496C62 | #D3B272 | #527C6D |

Shared materials: stone #8F9694, dark stone #57636A, wood #9A6C49, wood shadow #674E3B, roof terracotta #B76C54, plaster #E5D7BB, water deep #287987, shallow #68B6AE, foam #DDEFE1, gem jade #55C0AD, gem amber #E9AD50. These are initial visual targets, not protected/reference asset colors. Convert authored sRGB correctly to Three.js working color space; avoid applying sRGB conversion twice. Catalog explicitly distinguishes base, shadow, highlight, emissive roles. Biome IDs map via actual generator registry, never enum assumptions.

### 2.3 Primitive standards

All assets use 1 tile = 1 logical unit; local origin on bottom center or named anchor; right-handed Three scene with Y up; forward convention from existing avatar. Shared unit primitive meshes: box; slab; wedge (ramp and roof orientations); hex prism; beveled box; tapered cylinder/prism; faceted rock; crystal (prism + tapered point); leaf blade/card; arch/opening assembled from bounded parts. No zero-area triangles or random emitted winding. Use 1–2 bevel segments at LOD0, none at far LOD. Bevel size clamped to <= 20% smallest dimension; default 0.03–0.08 tile for structures, proportional for small props. Bake shared vertices/index where material/normal permits; use explicit hard normals on faceted surfaces and smooth only intentional curved elements.

Visual working scale (subject to existing footprints): traveler 1.5–1.8 tiles visual height, broadleaf tree 2–4.5, pine 3–5, cottage 2.5–4.5 height, boulder 0.35–1.2, tufts 0.1–0.3. These are art defaults, not changes to logical collision size. Measure against actual game camera. Do not oversize canopies so interaction targets become ambiguous.

### 2.4 Art deliverables and gallery

Author at least one curated asset for each existing semantic template; provide three intentional silhouettes for primary trees, rocks and cottages where gameplay permits. Use controlled palette variation, not arbitrary topology variation per entity. Create reference screenshots generated by the actual engine: meadow, river crossing, cliff, beach, forest, snowy ridge, desert, settlement, dense town, traveler group, dawn/day/dusk, near/far LOD and low/high quality. Each fixture contains seed, world/realm coordinate, camera yaw/pitch/distance, lighting, style ID, catalog digest, expected semantic objects, viewport and browser metadata. Keep screenshots original and asset provenance/license manifest clear. Include a simple developer gallery route or dev-mode panel with terrain/asset presets, no network writes. A visual review is mandatory: the acceptance gate requires coherent compositions, not merely successful unit tests.

## 3. Canonical world vs rendered world

### 3.1 Freeze logical semantics

The canonical storage coordinate remains `tile (x,z)`, chunk `(floorDiv(x,32), floorDiv(z,32))`, local coordinate `floorMod(x,32)` and signed height in eighth-tile units if confirmed by checkout. All network actions use existing canonical addresses/IDs/authorizations. Base heights and materials are generated by pinned Rust/WASM; sparse authoritative mutations are resolved through existing storage under the pinned epoch. A participant's identity does not change the default world seed. Existing generated entities preserve stable IDs and template IDs even if appearance changes. No grammar random choices feed back into gameplay.

Specify two concepts:

- `H(x,z)` = existing gameplay surface sampler (actual interpolation and rounding found in source; NOT replaced by a newly invented function). Used by movement, canonical validation, entity placement and action targets as appropriate. Preserve its semantics.
- `S(x,z)` = visual surface. For v1 release default `S=H` on all gameplay-accessible positions (within 1/64 tile numerical tolerance). Cosmetic cliffs, strata bands, color quantization, bounded bevels and contour ridges can appear on top/side only without creating fake barriers, phantom steps, misleading coverage, changed raycast hits or floating feet. Actual geometric terracing that changes the walkable Y surface is a separate geometry-profile opt-in with a versioned shared sampler (§3.3). Do not render a discontinuous staircase and keep invisible old collision.

**Why the distinction:** current terrain is an interpolated heightfield; chunk cells are not independently occupied 3D blocks. Quantizing every visual height to a terrace without updating all samplers causes feet to sink, buildings to float, clicks to target the wrong tile, misplaced water, and client disagreement. Do not substitute pure voxel semantics for the heightfield.

### 3.2 Default safe visual mode: Strata Surface

Keep the canonical triangle surface intact. Subdivide triangles at global contour heights, use a palette/stripe shader or triangle material indices for stratigraphic bands, locally identify slopes/steep faces, use hard normals on steep geological geometry and curated material transitions. Geometry must remain on the canonical piecewise-linear surface; subdividing a plane cannot change it. Give terrace edges a coherent hard color transition, exposed geological band on slopes, and optional thin cosmetic ribbons on non-pickable surfaces within depth/offset budget. Strongly prefer broad contour bands and slope-aware stylized lighting rather than adding visually walkable fake platforms. Retain current grid and underlying gameplay terrain. Default is safe to enable on an existing world without migration after proving compatibility.

A terrace-like silhouette depends on geography: if underlying hills are very smooth, visual mode alone will not produce actual stepped landforms. Do not claim otherwise. Include the actual terrace geometry prototype below and explicitly distinguish it in UI/README.

### 3.3 True geometric terraces: versioned mode, separate release gate

Provide `strata-terrace-1` in a new test world only until a canonical surface profile is versioned and agreed by all clients. The exact integer algorithm, height sampler, ramps, collision behavior, water integration and version commitments MUST be frozen in protocol if this changes state interpretation or gameplay. Reuse a shared Rust implementation with native/WASM parity or an existing authoritative terrain transform. Save this as an ADR after inspecting protocol. Do not mutate old epoch configuration or reinterpret stored edits.

Proposed algorithm for grid vertex height `h8` (signed int32, 1/8 tile):

```text
step8 = 4 or 8 (initial test presets = 0.5 or 1 tile)
terraceRank(h8) = floorDiv(h8, step8)
quantizedHeight8 = terraceRank(h8) * step8
```

Floor (not truncate toward zero) for negatives. Never quantize below actual water level without considering hydrology. Use bounded integer transform and retain original per-cell material/water overrides; hydrology compatibility must be tested. Candidate ramp rule: classify neighboring heights into low/high rank; if difference <= configured one step, use existing triangles to interpolate canonical vertex heights along designated shared edges; for larger changes use an explicit traversability rule and exposed cliff. The simplest correct MVP is quantized vertices with continuous piecewise-linear triangles and flat plateaus; steep triangles are sloped connectors, not vertical walls. For actual vertical cliffs, introduce an explicit cell/platform/ramp topology and collision-aware canonical mesher; this is an incompatible gameplay profile and cannot ship merely as a graphics setting. Non-walkable cliffs must be rejected/handled by existing authoritative movement policy or a versioned update to that policy. Ensure pathfinding and all actor placement use the same surface. Player-made terrain overrides have precedence exactly as specified by the new profile; document quantization policy for edited heights and whether players see snapping. Do not silently snap a legacy state.

Suggested contract compatibility decision tree: if transform is cosmetic only, style ID lives in client config; if it changes gameplay height, collision, entity anchor, traversability or canonical state, define a new supported world/epoch profile and migration. Pin generator/config/profile hash through existing mechanism; do not add a second incompatible protocol casually. Until implemented and independently verified, label true terraces experimental in solo/new test-world context, keep existing world on Strata Surface.

### 3.4 Render data interface (illustrative TS; reuse current concrete types)

```ts
interface RenderChunkKey {
  readonly worldId: string;
  readonly epoch: number;
  readonly realmId: string;
  readonly cx: number;
  readonly cz: number;
}
interface ResolvedSurfaceChunk {
  key: RenderChunkKey;
  size: 32;                 // read protocol constant; do not hardcode elsewhere
  heightUnitDenominator: 8;
  heights: Int32Array;      // (size+1)^2; actual format confirmed in adapter
  materials: Uint8Array;    // size^2
  biomes: Uint8Array;       // size^2
  water: Int32Array;        // size^2; NO_WATER or height8
  entities: readonly StreamEntity[];
  revision: string;        // actual verified state root or local content/revision token
  availability: 'generated-unconfirmed' | 'verified' | 'stale' | 'pending';
}
interface BuildToken {
  readonly worldSession: number;
  readonly key: RenderChunkKey;
  readonly revision: string;
  readonly styleId: string;
  readonly catalogDigest: string;
  readonly qualityTier: number;
  readonly neighborSignature: string;
  readonly generation: number;
}
interface MeshBuffer {
  positions: Float32Array; normals: Float32Array;
  indices: Uint16Array | Uint32Array;
  colors?: Float32Array; materialGroups?: readonly MaterialGroup[];
  bounds: { min: readonly [number,number,number]; max: readonly [number,number,number] };
}
```

Validate array sizes, coordinate bounds, finite conversion, valid indices/material IDs, entity budget and unique IDs before building. Use checked arithmetic. Core logic consumes integer/fixed-point authoritative inputs; client-only mesh geometry can use floats. Do not treat `revision` or any renderer-local content hash as proof of Freenet state validity. Do not require wire schema changes to add `revision` to an adapter; derive local tokens from verified state/versions available to the resolver.

## 4. Terrain mesh pipeline

### 4.1 Meshing algorithm

1. Resolve canonical chunk + required halo samples and edit state. For each cell create two triangles using the existing diagonal, vertex order and authoritative sampler. Global vertex position is `(cx*size+lx, h8/8, cz*size+lz)`; store chunk-local positions for precision. Example current mesh = 1089 vertices and 2048 triangles before subdivision; validate actual baseline.
2. Compute slope from canonical gradients or triangle normals. Use signed integers for contour decisions where feasible; geometry clipping in double precision JS numbers or fixed-point rational interpolation, normalized deterministic axis rounding. Do not derive authoritative heights from GPU shaders.
3. Split canonical triangles at contour elevations (e.g., 0.5–1 tile bands), optionally only steep/visible bands. Use triangle clipping against `y >= lower` and `y <= upper`; interpolate intersections by `t=(planeY-y0)/(y1-y0)`; handle coplanar triangles and denominator zero; use consistent half-open ownership for bands, canonical shared-edge intersection keys to avoid cracks; triangulate resulting convex polygons fan order, skip degenerate faces. Cap maximum bands per triangle (initial 8, fallback to same canonical triangle plus shader stripes for steep spans). Never duplicate coplanar triangles.
4. Assign material/color from canonical material and biome registry. Ground uses primary role + deterministic broad coherent noise. Slope faces use deeper geological band from signed global height and palette; transitions at material boundaries are intentional; no bleeding chunk-edge colors. Normal/shader slope drives exposed rock appearance, not arbitrary cube scatter. Optional anisotropic stone strata pattern in world coordinates uses low-cost math and avoids repeated texture assets.
5. Preserve correct winding, bounds, normals and receiving shadows. Terrain picking geometry remains canonical. Build pure typed buffers in worker, then convert to `THREE.BufferGeometry` on main thread. Merge groups/material buckets to reduce draw calls; one or few opaque terrain passes per chunk.
6. For true terrace profile only, build canonical plateau triangles, ramp triangles and exposed faces from the same logical topology. Cliff face spans height difference between adjacent cells; higher owner emits exposed face once with outward normal; lower/higher water cases tested. Clip ramp/face transitions; no overlapping triangles. External cliff walls shall be pickable only through consistent logical top/side targeting rules. For safe surface mode, do *not* invent a full vertical face where canonical surface remains traversable.
7. Generate water and ground cover in separate bounded passes, NEVER let cosmetic geometry intercept terrain picking. Validate actor/bldg root positions against `H` and safe visual surface.

Use actual existing `sampleHeightAt` as canonical or a verified shared adapter. If current interpolator uses a different diagonal than renderer, treat discrepancy as a baseline defect, add a regression test and fix through existing rules review; don't silently select one for gameplay.

### 4.2 Edge continuity and halo

Chunk interior owns exactly cells `[0,size) × [0,size)`. Shared boundary vertices are sampled from same canonical global coordinate and resolved edits. Keep halo distinct from interior: `(size+1)^2` corner grid is sufficient for geometry; extra neighbor gradient samples are needed for some normals/decoration. Consult existing decoder's `halo` meaning rather than assuming dimensions. Define lexicographically stable world edge key `(minEndpoint, maxEndpoint, profileId, bandIndex)` for clipping intersections. Adjacent equal-resolution chunks must output matching boundary positions (tolerance 1e-5 tile), and equivalent edge color/material semantics where they are intended to join. Define sample ownership from protocol, including edits exactly on corners and negative coordinates. When a boundary vertex changes, dirty its owner and all consumer neighbors. A normal-only halo update changes mesh revision without changing authoritative state.

If neighbor patch is unknown, show deterministic generated/stale visual preview with sync status; do not claim confirmed empty. Do not block all movement solely on missing cosmetic neighbors if existing game permits it. For an authoritative edit requiring current verified state, obey existing policy. Replace preview when verified delta arrives, only rebuild changed chunks. Temporary edge skirts MAY hide LOD cracks, not mask incorrect height/collision; no skirts through water or visible from top at normal camera. Remove skirt when matching mesh arrives.

### 4.3 LOD strategy

Keep LOD0 canonical full resolution for all nearby interactable cells. Initial radius in Chebyshev chunk distance: LOD0 <= 1, LOD1 distance 2–3, LOD2 distance 4–5, unloaded > 5, subject to quality governor and actual stream bounds. LOD1 sample step 2, LOD2 step 4; sparse terrain edit seams use max-error-aware simplification or preserve boundary/activity cells; no canonical state loss. Ensure all coarse boundaries match finer edge vertices by stitching triangles or marking shared edge as full-resolution with interior transition ring. A simple correct starting implementation may keep terrain full-resolution and first LOD vegetation/details; do not claim terrain LOD implemented until stitched and tested. Distances use hysteresis (e.g., enter near at 1, exit at 2) and minimum residence to avoid thrashing. LOD never changes entity selection or camera/actor elevation. Far chunks may be visual only, no gameplay interaction until verified/near enough.

### 4.4 Water, river, shore

Use existing per-cell canonical water levels and sentinel. Distinguish sea, rivers, lakes and dry ground without conflating material ID `0` with all water types unless protocol specifies that. Build water surfaces only where water exists and intersects terrain; horizontal water at canonical level for each cell, consistent with shared neighboring levels; stepped rivers may require a visual connecting fall only if canonical hydrology supports it. Clip water polygons against terrain intersections or use a depth-aware mask; prevent water through hills/building geometry. Existing global sea plane may remain as far-ocean fallback, but avoid coplanar overlap with local water meshes. Sea/water material uses coherent world-space waves, small normal-like sparkle, shallow/deep color based on available depth, shore foam mask with bounded generation. No gameplay water surface displacement from shaders. Low tier disables expensive transparency/reflection, uses opaque color with cheap highlight; prefer no screen-space ray tracing or reflection render targets by default. Test river across chunk seam, shore edit, lake above sea, dry sentinel, water at negative elevation, overlapping sea and land.

### 4.5 Vegetation, rocks and ground cover

Coordinate-based cosmetic placement stable across load order, device and LOD. Use independent hash streams for location, orientation, variant and color. Respect canonical dry/wet/biome material, slope, harvestable entities, existing paths and structures. Only non-interactive decor may use additional cosmetic seeds; do not create harvestable objects outside authoritative entities. For each eligible cell choose at most configured candidate slots (`0..3` initial), jitter within cell, compute `H`, avoid anchor overlap using precomputed occupancy for chunk+halo. Plant blades and flowers can be a packed non-raycast mesh or shared instances. Under grass, ground-cover triangles do not affect movement. If a canonical tree is removed, its model and collision/selection affordance disappear even after a chunk reload. If current game tracks removal in a separate cleared set, adapter MUST combine it with resolved entities; test harvesting/restoration, including another player's clear. Cosmetic rock clusters cannot look like harvestable ore; distinguish with color/size.

Render density limits: initial <= 600 grass/flower clusters per LOD0 chunk, <= 150 LOD1, none or near-zero LOD2; cap triangle budget, shed only decor deterministically. Target representative terrain complexity <= 8k triangles per LOD0 chunk before entities; fall back to canonical mesh + shader bands if expensive. Budgets subject to profile measurements.

## 5. Procedural Asset Engine / Shape Grammar

### 5.1 Deterministic cosmetic randomness

A stable appearance must be a pure function of `styleId`, `catalogDigest`, semantic template ID, stable entity ID and explicit cosmetic seed/variant. Never use `Math.random()`, date, frame index, generation order, fetch timing or a platform-varying hash for asset selection. Use an existing pinned hash if available; otherwise a pure specified 32-bit unsigned hash (non-cryptographic, cosmetic only), e.g., FNV-1a over length-prefixed UTF-8 fields, followed by a defined avalanche/mix. Pin byte encoding, field order, zero handling, unsigned overflow (`Math.imul`, `>>>0`) and golden vectors. Do not use that hash for signatures or authoritative entity IDs. Existing cryptographic hashes and canonical keys remain unchanged.

```ts
// Pseudocode, exact implementation and test vectors required.
seed = visualHash(['freeworld/art/1',styleId,catalogDigest,entityId,templateId]);
variant = sampleIndex(seed,'silhouette',variantCount);
rot = sampleQuantized(seed,'decorYaw',rotationChoices);
tint = sampleIndex(seed,'paletteAccent',paletteChoices);
```

Sampling by named purpose/grammar node path means adding a leaf detail does not shift all random selections. Increment catalog version/digest when intentional appearance changes. Use nonnegative modulo, sorted keys and stable explicit node IDs. Quantize generated parameters before geometry build for repeatability; floating-point geometry only needs visual/numeric tolerance, not byte-identical cross-GPU hashes. Grammar expansion canonical semantic output should be deterministic across browser/Node. Use tagged domain fields and structural length prefix rather than ambiguous string concatenation.

### 5.2 Grammar schema

The compiler reads trusted bundled declarative JSON, validated at build time and runtime boundary. No JS eval, scripts, external URLs, external texture/model dependencies, arbitrary shaders, recursion without bounds, user code, dynamic imports, or network calls in grammar. Treat user-authored design fields from network as untrusted; map allowlisted fields to existing approved grammar knobs, never accept raw scene graph data from world contracts. Unknown template -> safe original neutral placeholder with explicit status (not misleading interactive asset); unknown style version -> supported fallback without state changes. Require catalog provenance and MIT-compatible licensing for authored code; record any asset license separately.

```json
{
  "schema": "freeworld/shape-grammar/1",
  "id": "cottage.ridge",
  "category": "structure",
  "semanticTemplates": ["<existing cottage template mapping>"],
  "anchor": "ground-center",
  "footprint": {"width": 3, "depth": 3},
  "params": {
    "width": {"type":"int", "default":3, "min":2, "max":4},
    "depth": {"type":"int", "default":3, "min":2, "max":4},
    "roofTone": {"type":"enum", "values":["roof.terracotta","roof.slate"], "default":"roof.terracotta"}
  },
  "nodes": [
    {"id":"base", "op":"primitive", "shape":"beveled-box", "material":"stone.base",
      "translate":[0,0.18,0], "scale":[3,0.36,3]},
    {"id":"shell", "op":"module", "ref":"cottage.wall-shell", "args":{"width":{"param":"width"},"depth":{"param":"depth"}}},
    {"id":"roof", "op":"module", "ref":"cottage.gable-roof", "args":{"tone":{"param":"roofTone"}}},
    {"id":"chimney", "op":"choose", "choices":[{"weight":3,"ref":"empty"},{"weight":1,"ref":"cottage.chimney"}]}
  ],
  "lod": {"0":"cottage.ridge", "1":"cottage.ridge.simple", "2":"cottage.ridge.silhouette"},
  "bounds": {"maxParts":128, "maxTriangles":12000}
}
```

The symbolic template string is illustrative: compile against actual IDs, never publish placeholders. Footprint and allowed width/depth must be resolved from existing game constraints; art variations may not enlarge logical occupied area or change gameplay state. If a logical `design` version allows size changes, use its validated dimensions; otherwise scale cosmetic geometry inside the canonical footprint. Do not change accepted building size or resource collision due to an art choice.

Supported operations (finite and type checked):

| Operation | Meaning |
|---|---|
| `primitive` | Shape, material role, local transform, optional bevel from allowlist. |
| `group` | Child nodes under a composed transform. |
| `module` | Named reusable bounded sub-grammar, with typed parameters. |
| `choose` | Stable weighted integer selection from allowlisted branches. |
| `repeat` | Fixed bounded count, grid/linear/radial distribution and optional stable named variations. |
| `mirror` | Reflect parts on approved axis and correct triangle winding/normals. |
| `if` | Branch on validated enum/bool/int comparison only; no expression eval. |
| `socket` | Named attachment anchor (door/roof/hand/weapon/shadow/root), not geometry. |
| `empty` | No-op branch. |

Numeric parameters: finite ints or quantized permitted scalars; enum and bool; no arbitrary strings for material names or code. Transform convention: local scale, then rotation (fixed Euler order or normalized quaternion), then translation, parent matrix composed on left. Scale >0 except explicit mirror operation, angle units defined (integer turn or radians for internal build), exclude invalid dimensions. Compiler rejects cycles, missing references, ambiguous node IDs, negative weights, overflows, invalid material, unbounded `repeat`, excessive expansion, and unknown fields in schema where required. Use topological validation, expanded part/triangle cap before allocating. All branches validated before execution; report path/node ID on error.

Initial limits per grammar: source <= 64 KiB, depth <= 8, expanded nodes <= 256, repeat count <= 32, weighted options <= 16, variants <= 8 per semantic class, texture/material roles <= 16, geometry triangles <= 12k per LOD0 static model and lower tiers <= 4k/500; set lower limits for plants and common trees. Catalog total compressed/uncompressed budgets measured and documented (initial uncompressed <= 1 MiB definitions excluding already existing runtime). Cap total generated work per chunk separately. If valid existing authored designs exceed proposed defaults, use safe existing visual fallback rather than deleting them or breaking game state.

### 5.3 Compiler and caching pipeline

```text
catalog JSON -> schema validation -> reference/cycle graph -> compiled templates
  -> bind validated semantic attributes -> named deterministic choices
  -> expanded primitive transforms + sockets + material roles
  -> pack/bake typed geometry by normal/material policy -> LOD variants
  -> immutable shared geometry cache -> GPU instancing / avatar rigs
```

Compile/bake static geometry once per `(styleId,catalogDigest,semanticTemplateId,variantId,lod,geometryRelevantParamsDigest)`. Avoid per-entity unique meshes for insignificant tints or yaw; store transform, palette tint, animation phase and stable ID as per-instance data. Shared geometry/material ownership via resource registry/ref counts, not unconditional `geometry.dispose()` on each chunk removal. Current template-level `models` cache and renderer disposal are integration risks: explicitly register geometries as pooled or owned, use `acquire/release`, dispose when no references and evicted; contextual building geometries can be separately pooled by full visual key (including custom design hash, growth/size). Existing cache key by only kind/growth may not distinguish distinct designs; verify and fix if needed. Never reuse incorrect geometry because entity IDs share template type. Dispose instance GPU buffers on chunk drop, not globally pooled geometry. Bound cache by byte estimate/LRU and no live-resource eviction. Shader/material cache has bounded variants; no new material object per instance. With worker-generated typed arrays, transfer ownership once and never transfer an array still owned by simulation. Keep immutable canonical input arrays or make explicitly bounded copy.

### 5.4 Asset recipes / required visual catalog

| Semantic group | Grammar composition | Variation and LOD |
|---|---|---|
| Pine | tapered hex trunk, layered asymmetrical faceted crown, lower branch silhouette | three silhouettes; distant one/two crown volumes |
| Broadleaf | trunk taper, 2–4 branching sockets, coherent clustered faceted crowns | crown shape & two accent choices, no rock-pile look |
| Shrub/grass/flower | low mound, leaf cards/blades, sparse blossoms | low poly cap, decor-only |
| Cactus | tapered ribs and two bounded arms, leaf/flower accent | dry biome only; simplified stem far away |
| Stone/ore | broad beveled irregular faceted rock; inset original accent crystals for ore | distinguish harvestable ore from decorative pebbles |
| Hall/hut/cottage | foundation, structural posts, wall shell/openings, ridge or wedge roof, aligned doors and trim | family grammar, bounded footprint, silhouette LOD |
| Mill | tower/body, roof, centered wheel/blade socket, optional visual rotation | same canonical interaction target; disable animation on reduced motion |
| Well | polygon stone ring, clear center water, posts and roof | one shared pivot and pick target |
| Farm/grove | ordered row grammar, growth stages from canonical state | stage changes rebuild only relevant instance bucket |
| Portal | distinct original arch/column composition, restrained emissive symbol | visual phase cosmetic; destination behavior unchanged |
| Fences/roads/bridges | modular ends/corners/straight, canonical path/footprint | never introduce actual crossing without game rule |
| Props/items | simple original geometric combinations mapped to existing item IDs | avoid misleading new inventory items |
| Traveler | stylized proportional head/torso, segmented limbs, original hats/capes and gear sockets | palette variants; LOD & rig in §8 |

Every existing semantic ID must map to an approved asset or explicit documented fallback. Audit templates in Rust and client registries, not only the currently observed `1..9` switch. Avoid relying on arbitrary number `5`/`6` for tint logic. Build assets around bottom-center anchor and define interaction anchor on trunk/ground tile; raycast instance ID resolves stable entity ID and canonical tile, not nearest arbitrary vertex. Generated entity roof/canopy spilling into neighboring chunk rendered once via anchor ownership; spatial index can include neighboring bounds for culling/picking without duplicate entity. At chunk boundary, load one-chunk ownership halo or existing resolver equivalent as needed; ensure far ownership doesn't evict visible overhang abruptly.

### 5.5 Tooling and author workflow

Add `pnpm art:validate`, `pnpm art:preview` and `pnpm art:fixtures` or equivalent project naming after inspection. Validator emits missing semantic IDs, duplicate nodes, cycles, budget violations, unsafe inputs, missing palette roles, invalid bounds, per-LOD triangle and byte reports. Gallery allows camera orbit, biome lighting, style variants, seed, LOD, collision/anchor debug and original/strata comparisons. Export glTF only as optional offline developer inspection: generated geometry is NOT committed to world contract and should use repo artifact policy. Make fixture screenshot from live preview route in Playwright. No new external hosted asset server, paid API or AI model in runtime. Add short guide demonstrating adding a new tree/cottage recipe and deterministic variation.

## 6. Chunk streaming, updates and resource ownership

### 6.1 State machine and scheduling

Use current `refreshChunks` integration or a dedicated manager with equivalent public behavior. Distinguish logical resolution and visual build. Each `(world,epoch,realm,cx,cz)` has local state:

```text
absent -> requested -> base-ready/provisional -> patch-resolved
       -> queued-mesh -> building -> ready
ready -> dirty -> queued-mesh (retain old mesh until atomic replacement)
any -> evicting -> absent
request/build -> failed -> bounded retry (or explicit degrade)
```

Availability (network verified/stale/pending/unknown) is orthogonal to mesh readiness. A chunk can be visually ready and unconfirmed. Use world-session token increment on realm/world/epoch switch; request/build token includes chunk revision, neighbor signature, style/LOD and generation. Job result accepted only if still wanted and token matches latest. Drop stale buffers and do not let a late promise recreate a removed chunk. Abort fetch when SDK supports; otherwise discard completion. Prioritize near, visible, predicted direction, pending interaction, then farther. Bound queue length and concurrency: initial 2–4 network resolves and 1–2 mesh workers depending on device; use backoff with jitter for transport (jitter not simulated world state). Expire failure records or LRU; no global ever-growing map. Support signed updates arriving during meshing and concurrent same-chunk edits; coalesce dirty events per animation frame or 50ms window, never lose latest revision.

Default active radii: minimally 3×3 (9) near chunks, target 5×5 (25) under normal quality, expand far visual area only if measured budget permits; keep radius +1 hysteresis. Existing stream radius constants take precedence until tested. Do not download/subscribe every chunk ever explored. Base geography reconstructs locally. Existing storage resolver determines which network keys are needed. Reuse subscriptions and unsubscribe outside interest window if supported; don't infer absence from timeout. Decouple CPU mesh budget from network resolution; limit buffer-upload/build application to ~3ms/frame desktop and ~2ms/frame constrained device, amortize upload across frames; if a single upload exceeds target, split work by bounded buffer groups and record evidence. Worker payload transferable typed buffers; avoid DOM/Three classes across worker messages. Worker fallback uses small budgeted main-thread jobs if browser packaging cannot run workers (single-file build compatibility must be verified).

### 6.2 Revisions, cache and invalidation

Dirty ranges: height/material/water change -> terrain and relevant neighbors, water, ground cover, root placements and minimap; entity upsert/delete -> corresponding instance bucket only (no whole world rebuild); building design/growth -> correct full geometry key and target chunk; presence -> avatars only; style change -> new visual cache/mesh tokens, preserve canonical scene; time of day -> uniforms only. Do not stringify entire realm state every frame or rebuild all buildings for one update. Where existing global realm data is available, use deterministic diff from last state, chunk occupancy mapping, ID-level comparison; measure memory/cost. Store raw canonical revisions only in existing resolver/cache. Renderer cache is disposable and non-authoritative; no IndexedDB addition unless separately wanted. Public README reviewed says current browser does not use IndexedDB, so do NOT resurrect the earlier conceptual storage spec's IndexedDB proposal as a requirement. Use in-memory LRU consistent with current workflow. Existing encrypted traveler export/identity vault unchanged. Only persist small graphics preferences through existing preference mechanism if allowed, never world authority in local storage.

### 6.3 Resource lifetime and context recovery

Track geometry/material/texture refs and estimated memory, instance count, worker slots and event listeners. Chunk drop removes group, releases owned buffers, decrements pooled refs, clears pick/spatial index and pending maps. Realm switch clears all per-realm jobs and visibility state; style switch keeps logical chunks but rebuilds visuals without reloading network unnecessarily. App dispose stops animation loop, removes listeners, disconnects workers, releases all renderer resources. Handle WebGL context loss via existing hooks: suspend rendering, keep bounded canonical data, restore GPU resources on context restoration or show recoverable message. No hard crash or stale scene references. Use actual `renderer.info` and custom resource counters; note GPU memory is estimated not exact. Stress test repeated border crossing and ten style/world switches; no monotonic leaked resource counts after warmup.

## 7. Visual pipeline and quality governor

Keep Three.js and current renderer if supported. No migration to a new engine/WebGPU required; optional later backend behind same interface. Use standard mesh lighting, a single sun/directional light plus hemisphere ambient, accurate color management and tone mapping appropriate to selected palette. Use near actor-following shadow bounds with texel stabilization, capped shadow map and quality tier; avoid one shadow-casting light per player/torch. Water/sky uniforms update per frame; static material configuration shared. Optional fog at distance blends world into sky, not abrupt chunk boundaries; sea fallback and landscape silhouettes remain readable. Add dawn/day/dusk/night palettes as cosmetic local or existing authoritative world time if available; do not invent synchronized gameplay time. Weather cosmetics optional and reduced-motion friendly. Outline/ambient occlusion only if benchmark allows; prefer baked vertex AO approximation for contact grounding, no mandatory full-screen expensive passes. Add instanced simple ground blob shadows for distant actors if useful; no fake shadow for unloaded cliff. User can disable water motion, foliage sway, camera shake, flashy portal effects. Respect current reduced-motion accessibility settings; animations never alter signed positions or movement.

| Quality tier | Starting targets (adapt to governor) |
|---|---|
| Low | DPR cap ~0.75–1, 30 FPS target, 9–25 chunks, sparse grass, no dynamic water reflections, 512–1024 shadow map or blob only, far avatars impostor/capsule. |
| Medium | DPR <=1.5, 45–60 FPS target, 25 chunks plus bounded far visual LOD, 1024 shadow map, cheap water/foliage. |
| High | DPR <=2 and pixel cap, 60 FPS target on reference desktop, optional 2048 shadow map, curated near details, full near avatars. |

Tie governor to rolling real frame times, queue backlog and memory optionally, not just pointer type. Use cooldown/hysteresis (e.g., >2s above target drops a tier; >8s comfortably below target raises one; no more than one change per interval). Current quality governor may already define thresholds; integrate and test. System tier changes never affect simulation, network authentication, asset IDs or action semantics. Avoid surprise setting changes if user selects manual tier. Reporting must include actual geometries/materials/draw calls/triangles from renderer, visible/culled peers, worker jobs, memory estimate, current tier, frame ms percentile, stale chunk status, cache hits, network request counts; no placeholder counters presented as actual.

### 7.1 Picking, selection and gameplay UI

Pick canonical terrain using current camera/raycast logic or CPU heightfield intersection using authoritative surface. Maintain layers: terrain/selectable entities, avatars if supported, decoration excluded, overlays excluded. Stable mapping of `instanceId` to entity ID and anchor; when bucket rebuilt atomically replace mapping with mesh. When canopy overlaps tile, use trunk/anchor logic consistent with existing UI. Minimap samples canonical grid/material/water; style colors may change but never coordinates. Preserve WASD, click/tap, touch stick, orbit/zoom, portals, home/fast travel, crafting, farming, build placement, harvesting, trade and route behavior. Add style selector (Original / Strata), quality selector, debug view (dev-only), reset visual settings, and useful network/preview status without intrusive UI. True terrace profile only selectable for compatible test world, not hidden gameplay migration. Maintain keyboard/touch accessibility. Show outstanding sync/stale data status using existing UI pattern; don't use fake loaded indicator.

## 8. Shared world and 100-player crowd

### 8.1 Requirements and architecture

Existing `world-storage-game`/realm state and transient visitors/presence remain the source of truth according to actual protocol. All clients share the same default world identity, generator, realm and geography. A user's identity signs actions, not world seed. Preserve portal realms, private-world feature gate, player names/pseudonyms, encrypted identity vault and save/restore. No central gameplay server is introduced. Do not implement a parallel unauthorized transport. Use existing presence transport semantics; review if a separate compliant presence shard already exists. World data partitioning is by canonical chunk/region/contract, not per player's ownership of their rendered world. Freenet distributes/replicates according to actual node behavior; joining 100 players does not automatically ensure 100 unique reliable shards or durable copies. Never spread by attempting peer targeting unsupported by SDK.

For 100 actors, separate three streams:

1. Immutable seed/config and deterministic base geography: local generation, exact pinned artifacts.
2. Durable state: signed contract actions, terrain/entity edits, game/ownership/inventory according to existing rules. Use existing write path, merge semantics, verification and recovery. No writing player position at frame rate to terrain state.
3. Live presence: bounded transient positions/orientation and optional approved animation hint. Use existing signing/rate/expiry mechanism. Do not make cosmetic avatar animation mandatory network data. If current presence is embedded in an unbounded persistent game log, document and benchmark actual cost; propose versioned separated/bounded presence only with protocol migration and approval. Cosmetic renderer cannot solve storage saturation.

### 8.2 Presence and interest management

Read current wire fields and signed validation. Do not invent protocol fields without versioning. For local render, normalize into:

```ts
interface RemoteActorView {
  id: string; realmId: string;
  x: number; z: number; yaw: number;
  arrivalMonoMs: number; // local arrival for expiry; not network authority
  revision: string | number; // existing validated ordering semantics
  displayName?: string;
  cosmeticKey?: string; // derive from existing avatar/style, no new PII
}
```

Keep bounded latest samples (e.g., 2–4) per peer, monotonic arrival time for interpolation; discard stale/out-of-order based on existing verified protocol revision, not arbitrary remote clock. If no reliable order exists, use actual verified snapshot and documented arrival policy. Interpolation buffer target 100–250ms initially, tuned against real delivery latency; extrapolate only bounded time (<=250ms) and distance based on observed movement, freeze on missing data. Snap on realm change or large legitimate teleport (e.g., >4 tiles) using existing portal/teleport semantics; don't interpolate through continents. Actor Y from canonical sampler at interpolated X/Z, with approved jump/lift semantics if already present; render-only motion may not become authoritative. Use TTL from protocol/current renderer (observed 15s local last-seen, reverify). Reject nonfinite/unbounded positions and unauthorized realm state before render. Show local avatar immediately and remote peer state only as available; a missing peer is not proof of disconnection or data loss.

Create a spatial index by chunk/cell or radius for visible peers on snapshot change, so each frame iterates relevant actors rather than all world members. For 100 visible in one plaza, cap full-detail avatars (starting 16–24) and retain representation of remaining actors, not hide everyone silently. Near actors within ~12 tiles use full animation; medium up to ~32 tiles use simplified animated or instanced body/limbs; far up to visual range use billboard/silhouette. Distance and camera frustum culling, with stable LOD hysteresis and deterministic tie-break by distance then stable ID; local player always full. Selection can promote targeted actor and demote farthest; nameplates for nearby/target only, cap count & overlap, minimap may show all currently known realm peers under existing privacy rules. Avoid per-frame DOM nodes for 100 names; pool nameplates or canvas overlay, sanitize text. Keep all 100 actors reachable/selectable when relevant, even if low LOD. Presence interest filtering at client saves GPU/CPU only; network subscription/filter support must be verified separately (do not claim reduced network bandwidth from render culling alone).

### 8.3 Traveler animation and instancing

Use original stylized traveler shape grammar, sockets for feet/head/hands, consistent proportions/collider. Implement lightweight articulated parts: torso/head, 2 upper/lower legs and arms (or simpler groups), hand/gear anchors; preserve current `traveller().userData.walk` contract or adapter. Shared static body geometries/materials. Generate near rigs without negative scale winding errors; animation phase derived from local movement magnitude/time and is cosmetic. Pool rig instances on LOD changes. Medium tier uses shared instanced body/accessory meshes with per-instance transforms or limited animation at 10–15Hz; far tier single silhouette/billboard generated locally, oriented to camera, stable palette. Avoid uploading every object's vertices each frame. Use `InstancedMesh` or appropriate batched renderer with per-instance color and transform updates only when needed. Limit shadows to closest actors (e.g., 8–16) and use blob shadows on distant avatars; keep near nameplates/travelers readable. Reduced motion turns off swaying/idle bouncing; essential locomotion still conveyed. Ensure body scale and world selection radius stay independent of cosmetic variant.

### 8.4 Networking capacity / presence budgets

First measure actual wire bytes and update cadence. Proposed client target 2–5 presence updates/sec while moving, less at idle, if supported by protocol and acceptable responsiveness; do not modify wire or frequency without confirming existing rate limits and expiry. Example only: 100 clients × 4 updates/s × 100 bytes per encoded presence = 40 kB/s aggregate ingress before signature/framing/replication; if broadcast individually to 99 peers, naive delivery ~3.96 MB/s total payload, ~39.6 kB/s received per client. Actual Freenet behavior may differ radically due to batching, state deltas, replication and routing. Measure instead of assuming. Do not send full actor snapshot/fanout if incremental existing mechanism supports it; respect existing contract bounds and no false promise of hard real-time server-equivalent experience. Document data availability, partition tolerance and intended concurrency limits, plus graceful degraded visuals when updates lag.

## 9. Freenet integration, durability and migration

### 9.1 No mesh state on network

Required persistent data remains existing world head/epoch, immutable generator config, resolved terrain patches, entity descriptors, signed game actions/state, manifest/snapshots and availability mechanisms per actual World Storage protocol. The prior `FreeWorld-World-Storage-Protocol-v1.md` is a design proposal, not authoritative current implementation: inspect current protocol/code for exact fields and limits. Do not add mesh vertex/indices, per-frame avatar transforms, GPU state, screenshots, or random generated texture bytes to world contracts. Art catalog/style packaged with normal website/client release; pinned digest in release manifest and optionally world descriptor only if a compatible immutable metadata field exists. Standard asset recipes are trusted bundled code/data. If user design records already synchronize, map them to validated semantic parameters; retain exact signed payload and canonical IDs. New cosmetic preference is local and cannot affect arbitration.

Integration invariant: given same world/epoch, canonical generator, canonical signed records and coordinate, two independent peers produce identical authoritative state even when selecting different style/quality/settings. Rendering changes cannot alter Freenet contract address derived from WASM + params, nor change state root. Compare known fixture canonical output before and after. If a new semantic rule requires contract changes, create independent version and migration plan; keep old contract and state intact. The review observed default shared world on public README and historical release notes; verify live deployment only with authorized node test.

### 9.2 Resolve, reconcile and invalidate

Subscribe through existing Freenet adapter (actual pinned interface, no made-up calls). On verified state update:

```text
verified signed snapshot/delta -> existing reducer/merge -> canonical revision
-> derive dirty cell/entity IDs and neighboring halo dependencies
-> schedule visual replacement using revision/session token -> atomically swap
```

Before verification, local preview may be shown explicitly pending/stale; no authoritative changes just because a mesh was generated. Preserve pending signed action queue/outbox and recovery semantics if existing; if no durable queue, document actual limitation rather than creating an unapproved IndexedDB state store. Retry idempotently using existing signed IDs. Reconnect reconciles with actual merge result, visually removes rejected/reverted entities, restores accepted changes after reload. Timeout/unknown shard is not authenticated empty; never publish replacement state or erase edits due to missing GET. Preserve current authorization/limits and rate controls; no broad public-write policy change in renderer rollout.

### 9.3 Archiving and availability

Renderer is disposable; it must not be a durability mechanism. Use existing world backup/host-map/manifest tooling if present. Operator targets (not network guarantees): independently retain signed checkpoint and exact generator/client releases; at least two independent controlled replicas plus export backup for pilot, verify cold fetch from another node, record checkpoint scope and state roots. Read existing runbook before exercising restore. No promise Freenet guarantees arbitrary chunk retention; use supported node storage/subscription facilities, periodic health checks and bounded repair from verified snapshots where authorized. No periodic GET claim as durable pin. Document how to recover modified world state if a device loses cache, and how to distinguish pending/accepted/peer-observed/archived. Geometry never required for restore.

### 9.4 Release compatibility matrix

| Scenario | Expected behavior |
|---|---|
| Existing v1 world + old client | Existing behavior, no incompatible write or art dependency. |
| Existing world + new client Original | Same canonical data/actions; baseline style retained. |
| Existing world + new client Strata Surface | Same geography/action rules, new local appearance, same world identifiers. |
| Same realm players on mixed styles | See same semantic entities/positions/edits, variants/LOD may look different. |
| Unknown art catalog on imported design | Use validated fallback; show unsupported style; preserve data. |
| New true-terrace world | Only clients supporting its versioned canonical profile; old client must refuse unsupported writes according to protocol. |
| Legacy fixed atlas | Existing legacy path remains reachable and unmodified unless explicitly approved. |

For Strata Surface perform a browser-only release if source/build system allows; check contract artifact hashes unchanged. If current release process compiles all Rust, compare semantics and exact pinned artifacts; don't publish a needless changed WASM/key. For true terrace changes stage new manifest/profile, define generated/edited height transform, water/settlement anchors, removal ID mapping, collision/paths, dry run sample terrain, test every edited shard in scope and obtain owner approval before switching pointers. Do not migrate live world automatically or convert all human-authored data without review. Rollback is select Original or previous signed client bundle for visual-only release, no world data reversal. New epoch rollback requires documented signal and branch-write reconciliation; never discard divergent records.

## 10. Security, robustness and portability

- No arbitrary executable network-provided grammar/shader, remote model fetching, DOM HTML injection, dynamic code evaluation, or third-party trackers. Authored data validated with exact bounded schemas; reject unknown field/type where appropriate. Use existing crypto; no visual hash as security primitive. Keep player names escaped, no secrets/passports in screenshots/logs, no network signing keys in repo.
- Validate decoded data before allocation/iteration: expected array sizes, dimensions, coordinate bounds, heights, finite scales, valid enum IDs; bounded entity counts and per-chunk budgets. Use safe placeholders on unknown cosmetics instead of corrupt geometry or crash. Do not silently drop authoritative data because renderer budget is full; degrade representation and warn if unsupported. Handle logarithm/division by zero, negative coordinates, huge height spans, missing neighbors, malformed IDs and duplicate entities. Test decompression limits if relevant to actual existing protocol.
- Build offline as existing release supports. Remain compatible with actual browser/WebGL2/WASM/WebCrypto requirements. Feature detect workers, reduced motion and WebGL context; use deterministic degraded visual fallback rather than blocking game if optional art feature unsupported. Ensure single-file artifacts include catalog/worker assets correctly; do not load from external CDN. Preserve current iframe/local Freenet website constraints, no new camera/mic/storage permissions.
- No changes to ACL/permissions, player signatures, anti-cheat economic rules, node settings or production publishing without explicit scope. Anti-abuse: malformed presence or design should not cause unbounded allocations, user session freeze or expensive per-frame validation loops; network validation remains authoritative; rate-limit renderer ingestion by safe coalescing of latest signed state rather than dropping arbitrary game history.

## 11. Testing and acceptance criteria

Every test has a named fixture, exact input, command, expected condition, actual result and evidence location. Use repository's existing runner (Node test, Rust, Playwright, just/pnpm as applicable) and add consistent test entry points. Set unsupported tests BLOCKED/NOT RUN, never PASS based on mere source existence. Maintain separate suites for pure rendering correctness, canonical compatibility, visual review, performance, real Freenet node/network and operational recovery. All acceptance IDs below are mandatory for default Strata Surface unless explicitly labeled experimental or external environment gate. Record any waived criterion with owner approval and consequence.

### 11.1 Unit/property/golden fixtures

| ID | Test | Acceptance condition |
|---|---|---|
| GEO-01 | Coordinate floor division and modulo | x/z `-65,-33,-32,-1,0,31,32,63,64` map to correct owned cells; no duplicate boundary ownership. |
| GEO-02 | Base world generator parity | Existing canonical native/WASM golden vectors unchanged for original world, or versioned/new fixture only for opt-in new profile. |
| GEO-03 | Surface sampler | Sample 10k deterministic positions (vertices, diagonals, random points, negative coords) compare mesh height and actual canonical sampler within 1/64 tile; exact vertex eighth values retained. |
| GEO-04 | Adjacent edges | Build adjacent chunks in both orders, all directions, negative coords and edit seam; compare boundary vertices/interpolated edges <=1e-5 tile; no duplicate coplanar faces/visible gaps. |
| GEO-05 | Contour clipping | For coplanar triangles, negative heights, spans at exact band threshold, flat/high slope; no NaN/Inf, zero-area indices, flipped normals, overlap or excessive output; area coverage same canonical surface within documented epsilon. |
| GEO-06 | LOD stitch | Every 0↔1↔2 adjacency, corner and edited edge; no uncovered T-junctions/gaps at ordinary/test camera; same near interaction target. |
| GEO-07 | Water | Sea/river/lake/dry sentinel, negative elevations, shore edits, seam continuity; water matches canonical levels and dry surfaces remain dry. |
| GEO-08 | Anchor | Ground samples for plants/trees/buildings/avatars on slopes, raycast resolves intended logical entity, no sinking/floating beyond tolerance; decorative meshes excluded. |
| GEO-09 | True terrace (experimental) | Native/WASM profile parity, signed config, ramp/cliff traversal, path and water parity, no old-world reinterpretation. Do not mark safe mode as true terrace success. |
| ART-01 | Primitive topology | All primitive shapes valid winding, bounds, finite normals/indices, bevel cap, mirrored faces corrected. |
| ART-02 | Grammar deterministic expansion | Same catalog/entity/style/LOD/params yields identical normalized expansion across order/process/browser; stable golden hash for normalized integer/enum descriptors. |
| ART-03 | Grammar malicious input | Cycles, huge repeats/weights, invalid shapes/materials, fields, transforms, deep refs, malicious strings rejected before large allocation. |
| ART-04 | Template coverage | All generator/game semantic templates map to approved grammar or explicitly documented fallback; no disappearance of valid object across art mode. |
| ART-05 | Variant constraints | At least 3 curated variants for common eligible tree/rock/house; bounds/footprint/anchor same semantics; deterministic tint. |
| ART-06 | LOD and resource pooling | Chunks with same visual keys share geometries; release one does not invalidate another; design differences generate correct keys; eviction releases only unused resources. |
| STR-01 | Out-of-order async | World/epoch/style changes during network/worker job, latest dirty revision wins, stale result discarded. |
| STR-02 | Partial/failed sync | Timeout not confirmed empty; provisional base visibly indicated; late valid patch replaces exactly once. |
| STR-03 | Dirty granularity | One removal/update rebuilds only relevant bucket/chunk/halo; presence never rebuilds terrain. |
| STR-04 | Lifecycle | Ten world/style switches, repeated border crossing, context loss/recovery, disposal; no leaked job/listener/resource growth after warmup. |
| ACT-01 | Avatar normalization | Reject nonfinite coords, wrong realm, oversized view entries; expiry and revision ordering according to existing semantics. |
| ACT-02 | Crowd render | 100 valid synthetic remote/local actors in plaza, correct unique IDs, LOD/shadow budgets, no disappearing active nearby peers, nameplate cap, interpolation stable. |
| COMP-01 | Canonical action invariance | Replay same legal actions under Original, Strata and all quality tiers; exact canonical roots/entity IDs/accepted outcomes unchanged. |
| COMP-02 | Legacy | Frozen legacy fixture/bundle path remains functional under existing policy; no unrelated regression. |
| COMP-03 | Single-file and hosted build | Actual supported offline artifact and Freenet-served app both load catalog/workers or tested fallback, no external runtime assets. |

Golden mesh tests compare actual geometry coverage/boundary numeric tolerance, not cross-GPU screenshot bytes. Use deterministic screenshot fixtures for qualitative visual review and a documented tolerant pixel diff in same pinned browser/environment; do not accept obviously broken geometry merely because screenshot change was intentional.

### 11.2 Browser integration matrix

Use at minimum desktop Chromium and mobile-sized touch test on Chromium. Test actual additional supported browsers when available; do not claim Safari/Firefox support based solely on Chromium. Run real WebGL rendering (software GPU test allowed for correctness but not performance claims). Test:

1. Boot original and new style offline/solo and on actual local node website, no console exceptions, no third-party asset requests.
2. Walk/run/jump across 10+ chunk borders and negative coordinates; camera orbit/zoom, touch interaction and selection. World and minimap agree. Try steep hill/water and exact boundary.
3. Harvest a tree/resource, build and remove permitted object, craft/plant/water/harvest where current gameplay supports; compare canonical before/after with baseline. Switch style during actions; preserve selection/state; portal to another realm and back; no prior realm meshes.
4. Receive other player's removal/build update; render change without refresh and after reload; stale/pending state visible as appropriate. Unknown art template safely represented, no state loss.
5. Change quality/manual tier, reduced motion, window resize, style repeatedly. GPU/resource assertions. Verify screenshots at small and large viewport with no UI obstruction of important controls.
6. Force WebGL context loss if supported, restore; disconnect/reconnect network while moving; modify same/different cells when permitted, resolve according to existing protocol; no stuck login or identity side effects.
7. Verify intended art experience: coherent grammar/palette, clean and readable silhouettes, original style distinct from existing game references, no floating asset, no obvious visual seams, cliffs/rivers believable, no clutter or gameplay misleading facets. Document before/after image pairs at exact same camera and semantic state, and at least two independent seed landscapes. Request human review before enabling default.

### 11.3 Performance test protocol and targets (initial engineering budgets)

Record exact commit, browser version, OS, GPU/CPU/RAM, hardware acceleration status, viewport and DPR, style/catalog hash, world seed/coords, chunk radius, actor count, network mode and test duration. Warm up 30s, run 120s per scenario at least 3 repeats, report each run and aggregate p50/p95/p99. Split warm/cold generation. Use real frame timestamps, renderer stats, actual worker queue/mesh job timings and memory estimates. Avoid manually throttled devtools for headline metrics; if simulated lower CPU/mobile, label clearly. For network capacity use real node logs/timestamps. Hardware-dependent targets below are gates for declared reference device and may be adjusted with measured owner-approved rationale, never advertised as proven before runs.

| KPI | Initial goal / measurement |
|---|---|
| Desktop frame time | p95 <= 22.2ms (45 FPS-equivalent frame budget), aim p50 <=16.7ms, 25 active chunks and 100 crowd represented at configured tier. |
| Lower-power device | p95 <=33.3ms at low tier in representative 25–100 actor stress, target 30 FPS; specify exact device and scene. |
| Chunk mesh latency | Worker CPU p95 <= 40ms typical LOD0, main-thread install <=3ms p95; separate generation/resolve/geometry/install latency. |
| Draw calls | Target <=250 calls for 25 chunks + crowd at medium; count actual `renderer.info.render.calls`, including shadows if reported by instrumentation; aim lower through batching. |
| Geometry complexity | Medium scene target <=500k visible triangles incl. avatars, terrain, props (document shadow-pass count separately); degrade decor first. |
| Resource/memory | Initial renderer-owned geometry/texture estimates <=128 MiB medium, <=64 MiB low; JS heap and GPU estimates report separately, cap chunks/assets. No unbounded growth on 15min loop. |
| Crowd | 100 unique active actors represented in same area, no large allocation each frame; nearby >=16 detailed when budget allows, far simplified; p95 CPU frame time measured. |
| Streaming | No job queue growth over sustained 3–5 tiles/sec movement; near mesh arrives promptly once canonical data available; report cold p50/p95/request backlog and stale previews. |
| Network | Actual bytes/player/min, write/update p50/p95, peer-observed latency, retry/drop/expiry, contract state/key count. Set real limits after measuring pinned node and behavior. No claim 100 peers based only on render. |

Measure scenarios: empty original/strata; single forest; steep terrain/shore; dense village; 1/8/16/32/64/100 actors together; actors spread across regions; traveling while chunk edits and presence arriving; offline/slow link/reconnect; 15-minute memory soak; low/medium/high settings. Simulated actor fixture uses deterministic scripted paths in browser without network and is a rendering-only benchmark. Do not mix benchmark counters with production presence or publish synthetic actions to real world.

### 11.4 Real Freenet multiplayer gate

Use a dedicated isolated test world/realm and disposable keys. Read exact current `scripts/freenet` tooling and pinned node/SDK docs before execution; ensure all test nodes isolated from existing production, explicit ports/data dirs and no public publication. Test across genuinely independent local node instances and, when authorized, separate hosts/network-mode peers. One node + two browser tabs demonstrates shared UI only, not independent network replication. Progress in stages 2, 8, 16, 32, 64, 100 independent client identities (document actual node count/topology). A headless client may simulate actual protocol traffic if it uses real pinned SDK/signatures/contracts and same rules; separate browser rendering capacity test remains required. Respect operational resource and rate limits; no load testing public network without approval. For every stage:

- All authorized clients resolve same default world/epoch/realm and base-chunk digest across coordinates; different styles render same canonical entity IDs; no accidental per-user worlds.
- Concurrent permitted same/different shard edits, entity clear/place, conflict convergence and exact canonical state digest as defined by current protocol; if no terrain editing action implemented, do not fake it; exercise current supported actions and label terrain editing gate BLOCKED until real path implemented.
- Presence reaches same realm clients subject to documented actual network latency; measure co-located crowd and spread-out travelers, lost/out-of-order updates, idle TTL, realm transitions. Measure how many distinct remote actors visible/known, latency percentiles, discrepancies, retry counts, node CPU/RAM/network bytes.
- Disconnect subset, restart node/client, rejoin and reconcile. Ensure no stale mesh reintroduces removed entity. Test archive checkpoint cold fetch and documented backup/restore scope in isolated environment.
- Saturation measurement: signing/verification, contract state size, node routing/cache limits, browser CPU. Stop safely if node becomes unstable, retain evidence; do not raise production quotas or disable safeguards to force green result.

Suggested network gate goal for pilot: after no further edits and reconnection, all participating reachable test clients converge on expected canonical root within agreed observation window (initial 60s local lab; document actual WAN window), no accepted record lost within scope; measured presence loss/latency and rate under agreed game threshold; correct distinctions of accepted/peer-observed. This is not consensus/finality. If topology or node availability prevents 100 clients, mark 100-network gate BLOCKED, give exact achieved stage and failure mode, keep public rollout blocked if 100 is a product requirement.

## 12. Implementation milestones and work packages

Implement incrementally, preserving functioning mode at each merge. Use small commits with tests, avoid concurrently changing core protocol and art without reason. Check branch status before modifying existing files. Dependencies below are logical, not instruction to spawn multiple agents.

| Package | Work items / deliverables | Exit gate |
|---|---|---|
| P00 Baseline | §1 inspection, repo map, actual hashes, baseline screenshots/perf, ADRs for style vs geometry profile and resource ownership | Existing tests evidence; no hidden migration |
| P01 Art foundation | style catalog, palette, primitive API, validated deterministic hash/parameters, gallery, pure tests | ART-01/02 + catalog coverage scaffolding |
| P02 Terrain | canonical adapter, safe Strata Surface clipping/shader, slopes, edges, anchor, dirty revisions, debug surface test | GEO-01..05/08 + COMP-01 baseline |
| P03 Water/land detail | water mesh, shore, vegetation decor, biome roles, fixed fixture landscapes, no duplicate water | GEO-07 + visual review |
| P04 Grammar engine | compiler, JSON data, module/repeat/choice/mirror, validation and budgets, material/geometry cache | ART-02/03/06, schema docs and CLI |
| P05 Asset catalog | all semantic templates, three curated common variants, villages, player-built designs, resources, farms/portals/props; old art adapter | ART-04/05, gameplay interaction regressions |
| P06 Streaming + LOD | worker jobs, chunk lifecycle, seam stitching, per-entity dirty rebuild, bounded caches, real metrics, context recovery | GEO-06, STR-01..04, COMP-03 |
| P07 Crowd | presence adapter, original travelers/LOD/animation, spatial culling, nameplate/pick mapping, 100 synthetic crowd | ACT-01/02 + performance evidence |
| P08 App integration | graphics settings, fallback, reduced motion, original world/legacy compatibility, portal/selection/minimap, no extra permissions | COMP-01/02/03, browser matrix |
| P09 Network & recovery | real Freenet tests with independent nodes, signed state reconciliation, staged 100, archive/cold fetch, measurement | network gate results (blocked if environment absent) |
| P10 Release | actual build/typecheck/tests/verify release, screenshots & capacity report, operator rollback, artifacts/hashes | gate report with GO/NO-GO decision; explicit publish authorization |
| P11 True terraces (separate opt-in) | new canonical profile ADR, Rust/WASM parity, ramp/cliff movement and water, new test world, migration plan or reject | GEO-09; no live migration by default |

P11 may be prototyped in local test world earlier to validate aesthetics, but cannot replace P02 compatibility mode or bypass profile gate. Full requested artistic scope includes actual terrace prototype; default product decision requires human review of safe mode vs new canonical-profile rollout. If actual existing canonical geography already provides terraces or versioned profile support, reuse it and simplify P11 with proof.

### 12.1 Definition of done per package

- Source code organized and documented per repo conventions; no disabled lint/types to hide defects.
- Relevant tests actually run and logs stored with command, environment, commit hash and results; golden values updated only with explained legitimate behavior changes.
- Accurate UI behavior, no regressions in existing allowed game actions, no dead code paths advertised as implemented. Pure visual differences do not alter canonical state.
- Resource bounds and failure fallback tested, malformed input safe; test compatibility with old style.
- Patches small enough to review; release artifacts generated via actual existing toolchain and manifest, not hand-edited binary or fabricated output.

## 13. Build, verification, release and rollback

### 13.1 Commands (verify actual repository before running)

Public README describes Node 24/pnpm workspace, Turborepo, Rust/WASM, `just`, and commands below. Use pinned versions/packageManager and repo scripts, no install from unrecognized sources. Existing CI, locks and AGENTS.md govern. Examples (run only those actually defined):

```sh
git status --short
git rev-parse HEAD
pnpm install --frozen-lockfile
pnpm run art:validate        # new script, or equivalent
pnpm run art:fixtures        # new script, or equivalent
pnpm test
pnpm run typecheck           # resolve actual script name
pnpm run test:world-storage
pnpm build                  # or existing full compile if WASM change required
# Rust only if needed / repository gate requires:
# cargo test --locked ...   # select actual features/workspace packages
# pnpm compile              # existing scripts compile appropriate WASM & web assets
bash scripts/release/verify-release.sh
```

Maintain `pnpm-lock.yaml` unless intentional dependency change; avoid unnecessary Three.js/version upgrade. Unit tests and real browser fixtures under repo-standard invocation. Use pinned WASM binaries if visual-only change and verify hashes; actual contract-changing release must rebuild, test native/WASM parity, recompute official Freenet keys and update appropriate manifests. A test script stub that always returns success is prohibited. Do not bypass `verify-release` or current release gates (historical NO-GO flags may be real). Record exact commands actually run, failures and skipped steps.

### 13.2 Release report template

```markdown
# Strata v1 release candidate
Commit: <actual>
Baseline: <actual>
World protocol / generator / profile: <actual IDs and hashes>
Catalog hash: <actual>
Contract artifacts unchanged? <verified before/after>
Browser artifacts: <paths and sha256>
Tests: PASS / FAIL / BLOCKED / NOT RUN by acceptance ID
Visual review: <fixture paths, reviewer, known issues>
Performance: <device, 1/8/16/32/64/100 results>
Actual Freenet topology: <nodes, clients, realm, permissions>
Highest passed network concurrency: <number or none>
Restore/checkpoint: <scope and results>
Known limitations: <list>
Decision: GO for <specific scope> / NO-GO for <scope>
Rollback: <exact previously verified client release and recovery steps>
```

### 13.3 Publish safety

User's stated baseline was committed and pushed to GitHub and Tangled, with Freenet deploy deliberately skipped due to another job. This spec does not authorize push or deploy. After implementation, verify no conflicting work, generate artifacts/manifest and obtain explicit approval for target environment/node and scope. Do not run `scripts/freenet/publish.sh --network` or equivalent network publication as part of unattended tests. Local isolated node tests may be performed when permitted. Stage original/strata toggle; confirm original mode can recover. If approved for visual-only release, publish new website/client via existing authorized workflow, preserve existing world identifier and contract state. Confirm from fresh independent client the same world/epoch loads and new style works; rollback prior signed website/client release or switch style without changing world state. If contract identity changes inadvertently, stop and investigate before publishing. Keep previous artifacts and exact keys, not secrets in source.

## 14. Deliverables and documentation

- Implementation source and tests across existing renderer packages, app integration, grammar catalog, docs; optional experimental new profile separated and versioned.
- `docs/architecture/strata-art-engine.md`: module boundaries, data flow, canonical/presentation separation, grammar and mesh algorithms, performance/caching and compatibility.
- `docs/art/authoring.md`: creating original assets, palette role semantics, grammar schema/op examples, gallery, bounds, adding template and variant, visual review process.
- `docs/runbooks/strata-release.md`: build, verification, local test node, 100-client capacity plan, publication approval and rollback.
- `verification/evidence/strata-v1/`: machine-readable test/benchmark results, actual command logs, representative visual fixtures, report with known limitations and actual environment, provenance/license manifest. Follow repo policy on generated images/screenshots and large artifacts; do not add hundreds of MB to Git.
- Existing web artifacts and release manifest updated by actual build, no hand-edited embedded bundle; preserve frozen rollback fixture and source/WASM identity on cosmetic path.
- User-facing short Vietnamese notes on selecting style, choosing render quality, shared world behavior, local generation and real limitations. Keep necessary UI labels only; do not add marketing clutter.

## 15. Optional future extensions (separate decisions, not blockers for safe renderer)

### 15.1 True volumetric voxel editing, tunnels, caves

Current `32×32 + heights` is 2.5D heightfield plus 3D objects, not volumetric. Arbitrary underground holes, multi-level occupied volumes or block construction at any Y need a versioned storage and collision design. No silent reinterpretation of existing height/material overrides. If user approves a full voxel extension, propose sparse sections `32×32×32` or `16×16×16` addressed by `(cx,cy,cz)` and bounded page contracts, base density generated deterministically from same seed/profile, sparse signed per-voxel absolute overrides/tombstones, canonical key/merge semantics and page capacity calculation against pinned node. Store terrain/material IDs and sparse edits, not vertex buffers; use exposed-face greedy meshing for cubic sections or an independently designed surface extraction algorithm (dual contouring/marching tetrahedra) for smoother surface, with deterministic edge ownership, neighbor LOD stitching, volumetric raycast and collision parity native/WASM. Separate vertical bounds, physics, water, cave lighting/navigation and save migration. A 32³ section contains 32768 cells; even 1 byte/material = 32 KiB base before signatures and metadata; never assume one fully edited section fits a Freenet contract. Size pages by worst-case encoded signed record, actual limits and validation performance. No cross-shard atomic multiblock transaction assumption. New worlds/profile pilot only until signed migration approved. This is a feasibility outline, not ready-to-code wire spec.

### 15.2 User-authored procedural assets

Initial user design support is existing validated bounded semantic parameters. Future portable grammar packs: content-addressed immutable blob(s), signed manifest/license/provenance, bounded schema & sandboxed declarative compiler, no executable code, no arbitrary external asset URLs, explicit compatibility/style versions. Verify digest and authority separately; malicious valid digest doesn't make content safe. Apply strict expansion/size limits before caching/rendering. Preserve base fallback if missing; no user asset upload/fetch protocol required in v1. Real distribution/availability needs dedicated spec and node evidence.

### 15.3 Further renderer evolution

Optional WebGPU backend, procedural weather, vegetation wind, richer day/night, far-world impostor tiles, occlusion culling, clipmaps and GPU-driven instancing after profiling. All remain original, client-derived and compatible with same canonical world. Adopt only if evidence shows benefit, no mandatory new backend or paid service.

## 16. Coding-agent implementation prompt / handoff

Copy this section plus the full specification into your coding agent. It is intentionally actionable and does not authorize external publication.

> You are the senior Rust/WASM, TypeScript/Three.js and Freenet engineer implementing FreeWorld Strata World v1. Read this entire specification, root/nested AGENTS.md, and the actual repository protocol/source. The reported baseline is e3e5cd7 but verify the checkout and current branch; never reset or overwrite another agent's work. Your goal is to deliver a coherent original procedural art engine with terrain, water, vegetation, buildings, resources, travelers, LOD, chunk integration and multiplayer crowd rendering, not a superficial reskin or a Minecraft clone.
>
> First perform P00 and write a short baseline/decision record. Preserve World Storage v1's shared world, Rust/WASM canonical geography, signed IDs, state and Freenet storage. Do not add local database authority, central server, runtime AI model or mesh storage to Freenet. Keep Original renderer as fallback. Use Strata Surface to improve existing world's presentation without changing canonical interpolation, physics, actions or keys; actual geometric terraces that alter gameplay require a versioned profile, experimental test world, native/WASM parity and migration approval as described in P11.
>
> Implement P01–P10 in order, using existing APIs and repo conventions. Build a bounded JSON shape grammar compiler with deterministic named cosmetic seed streams, curated original primitives/palette/catalog, visual gallery, worker/mesh lifecycle, seam-correct terrain, water, every current template and player-built asset, and a real 100-actor visual benchmark. Reuse actual generator and existing protocol, not invented SDK methods. Verify all game interactions and negative coordinates, edge seams, updates arriving out of order, style switches and cleanup. Add actual tests and collect screenshots/evidence. Use real independent Freenet test nodes for network lifecycle, concurrency and recovery when environment/permission allows; clearly label blocked not-run gates. A synthetic crowd does not prove 100 network users.
>
> Do not claim completion based on source stubs, fabricated screenshots, tests that are not executed, sample simulations substituted for real network evidence or a modified release gate. Use measured metrics and exact actual commands. If baseline differs, document and adapt, do not overwrite a working feature. Report risks, decisions and limitations. Stop any live publish/push/migration or load test on public network until the user gives explicit approval and conflicting jobs are clear. Finish with exact commit(s), files changed, tests, 100-player evidence or blocker, visual fixtures, build artifacts/hashes, release decision, remaining risks and rollback instructions.

### Final agent completion checklist

- [ ] Exact baseline inspected; AGENTS and release rules honored; original/legacy modes preserved.
- [ ] Canonical world roots/actions unchanged for cosmetic style; no storage of mesh in Freenet.
- [ ] Strata Surface terrain, cliff/band style, seams, water and grounded entities work across chunks.
- [ ] Actual terrace experimental profile either implemented/versioned and tested in separate world or explicitly reported incomplete (not falsely enabled in old world).
- [ ] Shape grammar validates and deterministically generates all existing semantic asset types; gallery + original art review.
- [ ] Worker jobs/cache/resource disposal, LOD and picking verified; real renderer counters.
- [ ] 100-actor visual test and measured frame/resource budgets; no misleading network capacity claim.
- [ ] Independent-node Freenet convergence/recovery and staged load results, actual achieved scale recorded; GO/NO-GO scope clear.
- [ ] Existing app interactions, browser builds, reduced motion and fallback tested.
- [ ] Test/typecheck/build/verify-release results and artifact hashes recorded; no unsafe publication.
- [ ] Release notes, owner-authorized deployment/rollback instructions and limitations documented.

## 17. References and source limitations

- User-supplied repo links: https://github.com/KeiosStarqua/freeworld and https://tangled.sh/taquangkhoi.tngl.sh/freeworld
- Reviewed source on public `main`: https://github.com/KeiosStarqua/freeworld/blob/main/packages/renderer-three/src/streamWorld.ts ; https://github.com/KeiosStarqua/freeworld/blob/main/packages/renderer-three/src/streamModels.ts ; https://github.com/KeiosStarqua/freeworld/blob/main/packages/renderer-three/src/streamRenderer.ts
- Prior user project design: `FreeWorld-World-Storage-Protocol-v1.md` (proposed protocol in Library; current repo protocol and compiled code supersede it where different, especially local cache behavior and deployed state).
- Copyright context: https://www.copyright.gov/register/tx-games.html ; https://www.minecraft.net/en-us/usage-guidelines . General idea/method vs expression distinction, not patent clearance; create original art and code.

This specification contains design decisions and proposed targets that the user has not explicitly fixed (style/palette, grammar limits, quality tiers, radii, benchmark budgets, new-terrain profile strategy). Verify and tune them through fixtures and measured data. No latest commit checkout, build, node deployment, performance benchmark or 100-player test was performed while writing this document. The document is an implementation work order, not a completed source patch.
