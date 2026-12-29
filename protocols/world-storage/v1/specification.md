# FreeWorld — World Storage & Procedural Generation Protocol v1
**Status:** Implemented MVP core and wired into the web UI as the default world path (`docs/architecture/world-storage.md`); the legacy v1 atlas remains an unmaintained fallback. Live multi-node Freenet evidence is still pending. Game action log structures are ported into the WSv1 `game` contract (params kind 6, domain `freeworld/v1/ws1-<world-prefix>-e<epoch>`).
**Goal:** Player-created, persistent, continuously explorable 3D worlds on Freenet with no central game server required for basic terrain reconstruction and editing.

## 1. Scope and existing baseline
The supplied FreeWorld engineering transcript describes Rust/WASM terrain generation in `contracts/world/src/terrain.rs`, a 145×145 island grid, a seed-backed realm, `packages/renderer-three/src/scene.js` and Three.js rendering, and 16×16 rendering chunks. Existing contract WASM is the frozen v1 baseline; proposed v2 Rust was not compiled in the reported release candidate. Preserve that baseline and do not reuse its contract identity. This proposal is a new independently versioned world protocol, not evidence of existing implementation.
Retain original FreeWorld art/gameplay. Use standard procedural terrain concepts (coordinate hashing, fractal noise, tiled hydrology, structure placement); do not reproduce Minecraft's proprietary world generator, world seeds/maps, content or assets.
MVP is a heightfield with 3D objects and persistent terrain editing, not arbitrary underground tunnels. Volumetric voxel sections are an optional later extension.

## 2. Core architecture
- **Procedural base:** immutable world description + versioned deterministic generator. Render on demand; never upload generated meshes by default.
- **Region atlas:** generated macro geography and optional cached immutable tile data. Supports rivers, biomes, settlements and exploration map.
- **Persistent patches:** bounded independently writable contracts keyed by world epoch and chunk coordinates. Store overrides, deletion markers and authored objects, not render meshes.
- **Asset blobs:** optional immutable content-addressed blocks for custom content, referenced by asset descriptors. Existing procedural models need only template IDs and transforms.
- **Local cache:** IndexedDB stores verified base tiles and contract snapshots, plus separately marked pending updates. Storage is not globally authoritative.
- **Availability:** independent Freenet peers plus user-operated archival nodes and export/import; neither a key nor a successful PUT alone proves durable storage.
- **Live presence:** separate transient session/presence layer; do not write player positions at frame rate into terrain state.

## 3. Spatial addressing
Initial choices (tune by measurement, freeze per world): 1 tile = 1 world unit; 32×32 terrain storage cells per chunk; 32×32 chunks per region (1024×1024 tiles). Keep 16×16 rendering chunks if useful.
Signed coordinates restricted initially to -1,048,576..1,048,575 tiles per horizontal axis; world manifests may narrow that bound. Use floor division for negatives: chunk = floorDiv(tile,32), local = floorMod(tile,32). x=-1 => chunk=-1, local=31. Region coordinates use floorDiv(chunk,32).
A cell belongs to exactly one chunk; shared edge vertices have canonical ownership based on global vertex coordinates. Render 33×33 samples per 32×32 chunk with one-sample neighbor halo. Mesh normals use a halo too. Surface height is signed int32 in units of 1/8 tile; bound to configured min/max. Positions are quantized integer units. Rendering converts to float only after authoritative generation and validation.
Choose finite world bounds for MVP while allowing lazy exploration; no allocation of all possible chunks. Coordinate overflow checks are mandatory.

## 4. Generator interfaces and algorithms
Use one Rust crate compiled both for browser and native/contract validation (where required). Pin source/build identity, algorithm ID, immutable generator parameters, asset/template catalog hash and integer rounding rules. Provide golden vectors across native, WASM and release platforms. No host clock/RNG, floating point-dependent branching, platform hash seeds, or unordered iteration in authoritative generation.
Interfaces:
- sample_macro(world, global_x, global_z) -> climate, elevation, continentalness
- generate_region(world, rx, rz) -> RegionPlan
- generate_base_chunk(world, cx, cz, region_context) -> BaseChunk
- sample_base_height(world, x, z) -> i32
- spawn_candidates(world, cx, cz) -> sorted entities
Hash streams separately by purpose (height, climate, trees, structures) using fixed domain separators and coordinate hashing (BLAKE3 or another pinned deterministic algorithm). Seed 128-bit bytes; random seed generated once by creator, not by the simulation.
Pipeline:
1. Continentalness and elevation: multiscale integer gradient/value noise, fixed-point fBm; blend broad landforms with ridged noise for mountains.
2. Climate: temperature and moisture from low-frequency noise plus altitude; lookup biome table with explicit tie-breaks (plains, forest, mountain, wetland, desert, coastal, snow).
3. Hydrology: region-level coarse grids with deterministic watershed and downhill flow accumulation. First define shared border river portals by hashing canonical unordered edge IDs; both adjacent tiles consume same portal endpoints/heights. Compute interior routes to outlets and assign width/depth by accumulated flow, enforcing no uphill segments in the chosen coarse drainage graph. Where no route exists use lakes or a deterministic fallback; test continuity, do not promise global physically accurate hydrology. Define all boundary rules and maximum search budget. Use original geography, not fixed island geometry.
4. Carve terrain using river corridors; compute water surfaces, slope and material.
5. Settlements: candidate anchors from a coarse global grid with coordinate hashes. Filter by dry land, nearby water, slope and biome; choose by deterministic priority in a fixed neighbor halo. Generate templates, building lots and paths to bounded neighboring anchors. Structure owner is its anchor chunk or region; neighboring chunks reconstruct intersecting geometry using its stable ID and bounds, never duplicate it.
6. Vegetation/resources: coordinate hash independent of generation order, constrained by biome/slope/settlements. Each base entity has stable ID derived from world epoch, generator ID, template type and global anchor.
7. Output typed arrays (height, biome, material, water), structure descriptors and stable spawn IDs. Use local rendering mesh and object instancing/LOD, not contract state.
Base tile reproducibility is mandatory. An optional immutable BaseTileBlob cache may store canonical encoded output with digest; clients must verify against a trusted manifest commitment or recompute deterministic output. Never treat a third-party generated tile as authoritative solely because its blob hash matches.

## 5. Identity and Freenet contracts
Use the pinned Freenet SDK's official contract key derivation for exact WASM bytes + encoded parameters; do not substitute an application hash as a Freenet key. Define canonical, fixed-width binary encoding with version and domain tags (or deterministic CBOR with frozen exact conventions, explicit bounds, byte-string keys and no duplicate keys). World ID is application-level BLAKE3(domain || creator public key || world nonce). Epoch config is immutable and content-hashed. Parameters contain or commit to the necessary immutable validation config; if referenced data is required, use supported related-contract validation or supply independently verifiable signed proofs, never assume arbitrary network calls from contract WASM. Freeze a code hash table in epoch config; avoid circular self-references.
All signatures use Ed25519 over canonical bytes with protocol domain, world ID, epoch, scope and operation payload. Signatures must bind the target shard (coordinate, kind, page or exact key).

| Contract | Parameters | State | Writer/merge |
|---|---|---|---|
| WorldHead | world_id, owner_pk, protocol | signed epoch pointer + metadata | owner signed maximum (revision, digest) |
| WorldEpoch | world_id, epoch, config digest/owner | immutable signed config | exact verified content only |
| RegionAtlas / BaseTileBlob (optional) | world_id, epoch, region/chunk, digest | canonical generated/cache bytes | immutable exact digest; validate provenance as above |
| RegionPresenceIndex (optional) | world_id, epoch, rx,rz, index page, catalog signer | bounded signed fixed-coordinate availability hints | deterministic per-slot signed max; not authority, not proof of availability |
| ChunkTerrain | world_id, epoch, cx,cz, terrain page, immutable ACL/config | fixed-key sparse height/material/water overrides | scoped writer signatures, per-key max register |
| ChunkEntities | world_id, epoch, cx,cz, entity page, immutable ACL/config | bounded entity slots and generated-object override slots | scoped writer signatures, per-slot max register |
| PlotDirectory (optional) | world_id, epoch, owner_pk, region page | fixed slot signed grants | owner signed per-slot registers; for discoverability only, not dynamic authority |
| SaveManifest | world_id, author_pk, slot | signed snapshot index root + content hashes | author signed max revision |
| AssetBlob | content digest, codec/version | bounded immutable bytes | exact digest verification |

MVP: WorldHead, WorldEpoch, ChunkTerrain, ChunkEntities, SaveManifest; create chunk contracts lazily only when modified. A single reusable WASM per contract type can serve many instances with different params. Region and blob contracts are optional; no central mutable list of every chunk. A client computes deterministic exact chunk keys using manifest-pinned hashes/params. If using owner-granted variable permissions, derive keys from signed fixed grant data fetched from a well-known directory; distinguish that from public unauthenticated discoverability. For MVP choose immutable owner/allowlist per chunk from epoch policy, no directory required.
Never interpret unknown/missing contracts as verified empty; render generated base with a visible sync status, do not publish a replacement snapshot merely due to a failed GET.

### 5.1 WorldEpoch conceptual data
```json
{
  "protocol": "freeworld/world-storage/1",
  "worldId": "<32-byte world ID>",
  "epoch": 1,
  "ownerPublicKey": "<32-byte Ed25519 public key>",
  "seed": "<16-byte seed>",
  "generator": {"id":"fw-geography-1","artifactHash":"<digest>","configHash":"<digest>"},
  "bounds": {"minX":-1048576,"maxX":1048575,"minZ":-1048576,"maxZ":1048575},
  "chunkSize":32,"regionSizeChunks":32,"heightUnitDenominator":8,
  "seaLevel":0,"minHeight":-2048,"maxHeight":8192,
  "catalogHash":"<digest>",
  "contractCodeHashes":{"terrain":"<digest>","entities":"<digest>"},
  "policy":{"mode":"fixed-allowlist","writers":["<public key>"]},
  "previousEpoch":null
}
```
JSON is explanatory; choose canonical binary encoding for actual network. Config may be packed into params where small; verify a config commitment where not. A stable WorldHead resolves epoch/version; old world keys remain accessible while hosted.

### 5.2 Chunk registers and entities
State is a finite map keyed by cell/slot; each value includes a signed operation, not unverified aggregated state. Example:
```json
{
  "kind":"terrain-edit",
  "worldId":"<id>","epoch":1,"chunk":[-1,0],"page":0,
  "key":{"layer":"height","cell":255},
  "value":{"mode":"override","heightEighth":24},
  "revision":17,"writer":"<pubkey>","signature":"<sig>"
}
```
Other terrain values: material ID, water override, reset-to-base marker. Store absolute values, not increments, so replay does not double-apply. A reset marker wins like any update, and must not be discarded within an epoch. Initial base is bottom/absent.
Entity record: fixed slot, stable ID, template ID or verified asset descriptor hash, position/rotation/scale quantized, state (placed/removed), revision, writer, signature. Generated vegetation has separate fixed generated-object slots or a bounded deterministic population mapping; tree removal references the exact stable base ID. Authored object slot allocation must be bounded and deterministic; use fixed per-writer ranges to avoid accidental collisions; ownership transfer not in MVP. Multi-chunk structures are anchored once, with spatial references/hints elsewhere. No atomic multi-contract edits: present partial visibility, retry, use idempotent sub-operations. No cross-shard item duplication or strict inventory guarantees; do not implement currency/unique ownership using this terrain CRDT.

## 6. Merge and synchronization
For each key define total order (revision u64, writer public key bytes, BLAKE3(canonical signed payload)). After independently validating records, join is per-key maximum; absence is bottom. Revision increments from highest observed permitted key revision, not wall time. Concurrent edits choose a deterministic winner and may surface conflict to users. Prefer immutable per-slot owner or trusted collaborators to avoid malicious high revision lockout. Different keys merge independently. Fixed keyspace means no eviction by arrival order; no dropping resets/tombstones until coordinated migration to a new epoch.
- validate_state: bounded decode, schema, world/epoch/chunk binding, canonical bytes, signed record validation, authorization, cell bounds, palette, limits; reject malformed state.
- update_state: validate exactly the same way for full and delta records; merge with join; duplicate/reordered delivery must converge; never trust client-only checks.
- summarize_state: canonical state root plus sorted page or cell-slot digest summary. For small shard fixed slots, compact bitmap and per-slot hashes; benchmark Merkle page summaries for larger maps.
- get_state_delta: emit only local non-matching slot records (remote may have newer value, receiver merges max). Empty/minimal delta if roots equal. Bound decoding and delta size. Summaries are hints, not authority.
- Signature checks must not depend on current peer state, clock, update order or external mutable authorization. Use epoch migration for changes in ACL or schema.
- Fuzz merge algebra: commutative, associative, idempotent; canonical roots identical after arbitrary permutation and duplication, across native and WASM.
Freenet requires these merge properties; sequential "expected revision equals current" validation is not a substitute for a convergent merge.

## 7. Security, admission and bounds
Default private/fixed allowlist world; public read is not private data. Open public writes are NOT ready in MVP. Use world owner grant or fixed per-chunk/per-slot writers, grant scope committed in params/epoch. Reject unknown templates, oversize fields, out-of-range coords, invalid signatures and unauthorized keys; mandatory bounded binary decode before allocation, no decompression bombs. Avoid mutable revocation in independent shards: move to new epoch, migrate snapshot under explicit owner policy. Old offline peers/keys may still access old data.
Initial engineering budgets (not documented Freenet limits): <=64 KiB encoded mutable shard target, hard cap <=256 KiB provisionally subject to pinned node/WASM validation and benchmarks. <=16 KiB update, <=64 records per update with split if needed; 4 terrain pages of 256 cells, separate layer pages as necessary; entity page max 64 slots, max signed record size determined by schema. Compute worst-case encoded state by layer, pages, record sizes and signatures; choose page width so even all legal slots fit cap. Accept no subset based on arrival order. Per-client request pacing and peers' operational safeguards supplement, not replace, validation. Owner-managed publishing budget; measure contract count and churn. Before increasing access, implement policy for abuse, storage capacity, and review.
Secrets stay in browser keystore/Delegate as supported or encrypted export, never in public contracts. For private worlds seed, geography and player data visible to public readers unless separately encrypted; confidentiality with public validation requires separate design.

## 8. Client streaming/write path
1. GET WorldHead; verify owner signature and pinned epoch config; refuse unsupported generator version.
2. Select spawn or restored player location; prioritize near chunks and calculate region context; generate base in Web Worker/WASM.
3. Derive patch keys; GET and subscribe to active chunks using supported pinned SDK. Limit concurrency and use distance priority, backoff, cancellation, cache; unsubscribe outside hysteresis radius where supported.
4. Verify returned state, apply deltas to base, construct terrain mesh and instanced vegetation/entities, update collision/minimap, rebuild only dirty chunks and halo consumers.
5. On edit verify local policy, create signed record, store as pending in IndexedDB; optimistic preview marked as not synced. Initialize missing shard only with validated initial state when justified (handle concurrent create as merge, never overwrite), submit via PUT/UPDATE SDK; retry idempotently.
6. On echoed state and later cross-peer observation record distinct statuses: local/pending, node-accepted, peer-observed, archived. No global consensus/finality assumption.
7. Radius 2 chunks starts with 25 terrain chunks; use metadata/known-modified hints, don't blindly subscribe all possible pages. Lower-end devices use adaptive radius, LOD, and memory/network budgets. Prefetch direction.
8. Offline: base terrain can generate; display cached verified edits as potentially stale; reconcile after reconnect. Missing edit state is not proof of an untouched world.

## 9. Availability, backup and migration
Freenet addressing and local sync do not guarantee cold data retention. Keep world config, exact generator artifact/source and template catalog backups. Maintain checkpoint manifest with sorted modified shard keys, state hashes and optional immutable snapshot blobs; page/Merkle index for large sets. User-operated archive peers retain/serve validated states, subject to actual node capabilities; test rather than assume pinning support. Independent archive copies, e.g. creator + two friends; monitor fetch success; repair missing data from verified byte-for-byte snapshots and merge with newer state, never overwrite. "3 copies" is an operator target, not a Freenet guarantee.
Offer portable export (.freeworld archive) containing config, code/version references, all known modified shard snapshots, signature metadata, asset digests and blobs; import verifies then restores. Completeness is only relative to known/indexed shards and checkpoint; no global snapshot across asynchronous contracts. For coherent export use explicit quiescence or document per-shard versions/cuts. Archive may contain public irreversible data; no deletion guarantees.
Generator version change changes base and potentially stable IDs. Keep existing worlds on their exact generator version by default. A new epoch has signed migration mapping with old key list, source snapshot roots, resulting key list; migrate terrain coordinates and base IDs explicitly; ambiguous removals get reviewed. Preserve old worlds read-only in new clients when possible; do not silently migrate or overwrite v1. Switching WorldHead is owner-signed but not atomic with data copying; stage and verify chunks before advancing pointer. Rollback keeps previous epoch and pending exports; new writes on each branch require explicit reconciliation.

## 10. Data sizing
32×32 cells = 1024. 33×33 height samples x 2 bytes (if range/codec fits) = 2,178 bytes; biome x1 = 1,024 bytes; material x1 = 1,024 bytes; water x2 = 2,048 bytes: ~6.1 KiB base arrays excluding entities/metadata/compression. Using i32 heights adds 2,178 bytes. Normally never transmit these base arrays.
1 signed edit might be ~100–180 bytes depending on encoding; 50 edits at ~128 bytes = 6.25 KiB current records; 10,000 similarly modified chunks at 50 records = ~61 MiB raw edit values before keys, indexes, replication and protocol overhead. Worst-case fully edited shard may be much larger; measure and page. Empty worlds remain small on network regardless of explored terrain. Local disk/cache and CPU still scale with active radius and explored cached chunks.

## 11. Implementation order and acceptance
A. Freeze protocol and code/version identities; inspect actual installed Freenet SDK and node limits. Existing v1 fixture unchanged. 
B. New generator crate + golden fixtures at negative coords, borders, all biomes, generated settlement overlap; randomized generation order; equal native/WASM digests. Replace global grid in browser with per-chunk stream; demonstrate movement across >20 old-map widths, no visible seams, bounded memory.
C. Implement real Rust contract WASM types (not JS-only mirrors), test invalid signatures, wrong scope, full-state/delta parity, resource bounds, merge properties, bidirectional delta sync, no-op summary.
D. Integrate IndexedDB + actual local Freenet node, two independently configured clients editing same and different slots; disconnect/reconnect, restart both nodes, verify world edits and generated geography restored, conflicting edits converge. Test concurrent initial PUT and absence vs timeout. Use real SDK and WASM.
E. Archive/export/import, restart and cold restore using independent archive nodes. Test a node losing all local data. Recovery is successful only for documented checkpoint scope.
F. Ongoing performance/admission: record p50/p95 GET/UPDATE times, memory, generated chunks/sec, frame time, delta sizes, bytes/player/min, storage/contract counts; measure 1/8/16/32 actors. Test independent hosts as separately authorized; keep public write disabled until capacity and security review are complete.
G. Explicit owner-approved migration pilot from fixed v1 world: read old signed realm state/seed, preserve legacy generator for old geography and transfer edited coordinates, verify exact state. No broad release before real compiled contract/browser and recovery evidence.
Deliver: Rust source, WASM artifacts and code hashes, JS streaming integration, schemas, canonical fixtures, merge/negative tests, local multi-node logs, migration/backups runbook, measured capacity report. Do not mark unrun tests as passing.

## References
- Freenet contract interface: https://freenet.org/build/manual/contract-interface/
- Freenet contract state synchronization: https://freenet.org/build/manual/components/contracts/
- Freenet Rust merge obligations: https://docs.rs/freenet-stdlib/latest/freenet_stdlib/prelude/trait.ContractInterface.html
- Freenet TypeScript SDK: https://freenet.org/build/manual/typescript-sdk/
- Freenet core contract architecture: https://github.com/freenet/freenet-core/blob/main/docs/architecture/contracts/README.md
