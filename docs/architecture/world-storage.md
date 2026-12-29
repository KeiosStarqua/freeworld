# World Storage Protocol v1 — implementation architecture

Status: MVP core implemented and unit-tested (2026-12-29); legacy v1 world and
existing app flows remain unchanged and playable. Not yet wired into the web
router/start flow and not yet exercised on a live multi-node Freenet run.

Specification: `protocols/world-storage/v1/specification.md` (geometry/storage
rules) and `protocols/world-storage/v1/binary-codec.md` (canonical bytes).
Decision: `docs/decisions/0012-world-storage-v1.md`.

## Layers

```
crates/world-types ─┐
crates/world-spatial┼─ crates/worldgen ── artifacts/wasm/worldgen.wasm
                    │
crates/world-protocol ── contracts/world-storage (5 feature-gated WASMs)
                    │
                    └─ packages/world-storage (TS client, codec, cache, sync)
                         └─ packages/renderer-three/src/streamWorld.ts (mesh builders)
```

- `crates/world-types`: constants, bounds, `BLAKE3` domain-separated hashing, `world_id`.
- `crates/world-spatial`: floor division/modulo for negative coordinates, chunk/region
  conversion, halo index helpers.
- `crates/worldgen`: integer-only `fw-geography-1` generator. Purpose-separated hash
  streams; macro continentalness/elevation/ridges; climate temperature/moisture;
  biome/material table; 32×32 coarse region watershed with shared border river portals
  (hash of canonical edge coordinate), deterministic downhill accumulation, lakes where
  no downhill route exists; river/lake corridor carving in each chunk; settlements on
  coarse anchors validated by dry land, slope, biome and water proximity, chosen by
  deterministic rank in a 3×3 halo; vegetation/resources by coordinate hash with stable
  IDs; spawn candidates sorted by stable ID.
- `crates/world-protocol`: params, records, epoch config, writers ACL, Ed25519
  verification, per-key max merge, summary/delta, validation/rejection rules.
- `contracts/world-storage`: one crate, five feature-selected Freenet ABIs:
  `world-storage-{head,epoch,terrain,entities,manifest}.wasm`. All logic is shared;
  ABI is a thin `ContractInterface`.
- `packages/world-storage`: TypeScript client. Mirrors codecs byte-for-byte; wraps the
  generator WASM; IndexedDB cache (`base`/`snapshots`/`pending`); `WorldStreamer`
  resolves base + overrides + reset markers; `syncTerrainShard` performs
  GET → verify → merge → PUT (absent) or UPDATE (differing records only);
  `WorldStorageNode` is the binary Freenet websocket GET/PUT/UPDATE adapter.
- `packages/renderer-three/src/streamWorld.ts`: pure builders for a 33×33 terrain mesh
  with vertex colors and instanced entity groups (deduped by stable ID); no networking
  or persistent state.

## Spatial and shard layout

- 1 tile = 1 world unit; chunk = 32×32 cells; region = 32×32 chunks = 1024×1024 tiles.
- Coordinates: signed tiles in `-1048576..1048575`; negative chunk = `floorDiv(tile,32)`;
  cell inside chunk = `floorMod(tile,32)`.
- Heights are signed int32 in 1/8 tile units; sea level 0; chunk stores 33×33 vertex
  samples (one-sample halo) and 32×32 cell arrays (`biomes`, `materials`, `water`).
- Terrain pages: 4 pages of 256 cells, row-major over the 32×32 chunk (`cellIndex =
  page*256 + cell`, `lx = cellIndex % 32`, `lz = floor(cellIndex / 32)`); layers are
  separate contracts/params (`0 height, 1 material, 2 water, 3 reset`).
- Entity pages: max 64 fixed slots; generated vegetation uses stable IDs derived from
  world ID, epoch, template and global tile; authored entities use fixed per-writer
  deterministic slot assignment (slot allocation API is next phase).

## Write path and status

1. `WorldStreamer.loadChunk` checks IndexedDB base cache, otherwise generates from
   `worldgen.wasm` and caches it.
2. Optional `PatchReader` fetches 4 pages × 4 layers for the chunk; records are merged
   per key and overrides are resolved (`resolveOverrides`).
3. A local edit is signed (`signTerrainRecord`), applied optimistically and stored in
   the separate `pending` store; status is `pending`.
4. `syncTerrainShard` validates/verifies every remote record, merges local pending by
   max rank, PUTs the merged state for a missing contract or UPDATEs only differing
   records; only then are local pending entries deleted.
5. Missing contracts never mean verified empty; the base terrain renders with a sync
   status. Public writes remain NOT ready for MVP; default policy is fixed allowlist.

## Commands

```bash
bash scripts/build/compile-worldgen.sh       # artifacts/wasm/worldgen.wasm
bash scripts/build/compile-world-storage.sh  # 5 contract WASMs + export checks
node scripts/build/world-storage-fixtures.ts # regenerate WASM generator golden
cargo run --offline -q -p freeworld-world-protocol --example vectors > tests/fixtures/world-storage/v1/codec-vectors.json
cargo test --offline -p freeworld-worldgen -p freeworld-world-protocol
node --test tests/world-storage/*.test.ts
```

## Not yet done

- Web app route/start integration for creating/opening World Storage worlds and streaming
  chunks into `renderer-three` (the renderer builders exist; legacy game is default).
- Live local-node two-client PUT/UPDATE/subscribe/restart verification, archive/export
  `.freeworld` package, epoch migration pilot, entity write/slot allocation UI.
- Subscription/notification relay in `WorldStorageNode` (currently GET/PUT/UPDATE per
  operation; polling/reconcile is caller-driven).
- Measured capacity/admission envelope; public write remains disabled.
