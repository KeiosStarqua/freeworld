# World Storage Protocol v1 — implementation architecture

Status: wired into the browser UI as the default world path. The game runtime
uses one fixed shared default World Storage v1 world for every traveler
(fixed `worldId`/seed/owner via `resolveWorld`/`defaultWorld`, an Open trust
profile with an open signed game log in the `world-storage-game` contract;
identity only signs actions), and renders streamed 32×32 chunks through
`packages/renderer-three/src/streamRenderer.ts`. Multi-world/universe play is
preserved through in-world worlds/realms and portals. Per-identity private-world
derivation (`deriveWorldForIdentity`) is kept behind `IDENTITY_WORLDS_ENABLED = false`
for a later publisher decision.
The legacy v1 atlas is kept only as an explicit fallback button in the start
chooser/worlds panel and is labeled unmaintained. Shared mode publishes the
game contract lazily; when the build carries terrain/entities contract WASM
(`FW_WS1_TERRAIN_WASM`/`FW_WS1_ENTITIES_WASM`) it also opens a persistent
bounded node transport, verified `NodePatchReader` and shard reconcile watchers,
falling back to locally generated chunks with a notice/status when the node is
unavailable. Local isolated 3-node convergence/restart is covered by
`scripts/art/network.ts`; WAN/multi-host shared-world runs remain pending.

Specification: `protocols/world-storage/v1/specification.md` (geometry/storage
rules) and `protocols/world-storage/v1/binary-codec.md` (canonical bytes).
Decision: `docs/decisions/0012-world-storage-v1.md`.

## Layers

```
crates/world-types ─┐
crates/world-spatial┼─ crates/worldgen ── artifacts/wasm/worldgen.wasm
                    │                 └─ artifacts/wasm/world-storage-engine.wasm (crates/world-game browser ABI)
crates/world-game  ─┤
crates/world-protocol ── contracts/world-storage (6 feature-gated WASMs incl. world-storage-game)
                    │
                    └─ packages/world-storage (TS client, codec, cache, sync, game params/domain)
                         └─ packages/renderer-three/src/streamWorld.ts + streamRenderer.ts
                              └─ terrain/, procedural/, render/ (Original + Strata views)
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
- `crates/world-game`: ported legacy game rules (`Game`/`Action`/`Packet`/`Log`
  structures) owned by WSv1, with a browser JSON ABI compiled to
  `artifacts/wasm/world-storage-engine.wasm` and used by `world-storage-game`.
- `contracts/world-storage`: one crate, six feature-selected Freenet ABIs:
  `world-storage-{head,epoch,terrain,entities,manifest,game}.wasm`. The game
  contract uses params kind 6 (`world_id`, `epoch`, `owner`), domain
  `freeworld/v1/ws1-<world-prefix>-e<epoch>`, and the legacy wire-compatible
  signed packet log. All logic is shared; ABI is a thin `ContractInterface`.
- `packages/world-storage`: TypeScript client. Mirrors codecs byte-for-byte; wraps the
  generator WASM (with optional `generatorWorker.ts` chunk worker and sync fallback);
  bounded in-memory cache (`base` 96 entries, `snapshots`, `pending`); `WorldStreamer`
  resolves base + overrides + reset markers and notifies `subscribe()` listeners on
  edits/`markSynced`/patch refreshes; `syncTerrainShard`/`syncEntityShard` perform
  GET → verify local/remote → merge by max rank → PUT (absent) or UPDATE
  (differing records only) with bounded record caps; `WorldPatchWriter` groups
  verified local records per shard with bounded concurrency/serialization and
  idempotent re-writes; `WorldStorageNode` is the binary Freenet websocket
  GET/PUT/UPDATE adapter (optional persistent socket with bounded in-flight queue,
  reconnect/backoff, notification fan-out and clean close); `openBrowserWorldStorage` /
  `browserRuntime.ts` compose persistent node + `NodePatchReader` + bounded
  `openShardReconcile` chunk watchers + writer; `patches.ts`/`reconcile.ts` provide
  verified shard reads and GET→subscribe→gap-GET/polling reconciliation.
- `packages/renderer-three/src/streamWorld.ts`: pure builders for the Original 33×33
  terrain mesh with vertex colors and instanced entity groups (deduped by stable ID);
  no networking or persistent state. Strata path lives in `terrain/`, `procedural/`
  and `render/` (see `docs/architecture/strata-art-engine.md`); `streamRenderer.ts`
  exposes additive `setStyle`, `setLighting`, `subscribe` and detail controls.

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

1. `WorldStreamer.loadChunk` checks the session-memory base cache, otherwise generates from
   `worldgen.wasm` (or the injected worker generator) and caches only pristine base
   chunks, evicting generated entries when the 96-entry cache is full.
2. In shared browser mode with terrain/entities WASM ports, the runtime creates a
   persistent `WorldStorageNode` + `openBrowserWorldStorage` and injects its verified
   `NodePatchReader` into `WorldStreamer`. The reader fetches 4 pages × 4 layers plus
   bounded entity pages for the chunk, verifies binding/writer/signature and validates
   every record before applying; records are merged per key/rank and overrides are
   resolved (`resolveOverrides`). Node failures surface status/notice and keep the
   locally generated base playable.
3. Loaded chunks start bounded `openShardReconcile` watchers (GET→subscribe→gap-GET,
   polling fallback, max watched chunks cap); absent (`not-found`) shards neither subscribe
   nor poll. When every writer in the allowlist is the fixed shared world's synthetic owner
   (no signing key exists, so valid shard records can never exist) chunk watchers are skipped
   so the browser does not flood the node with pointless GETs or trip the degraded notice.
   Verified shard callbacks feed `streamer.applyRemoteRecords`/`applyRemoteEntityRecords`,
   which notify renderer subscribers; notifications from the persistent socket fan out by
   contract key.
4. A local edit is signed (`signTerrainRecord`/`signEntityRecord`), applied
   optimistically and stored in the separate `pending` store; status is `pending`.
5. `WorldEditController` signs bounded terrain/entity records for a signer in the
   fixed `writers` allowlist (`canWrite`), derives deterministic revisions from
   streamer + verified remote shards under a per-chunk lock, applies them
   optimistically to `WorldStreamer`, and writes via `WorldPatchWriter`;
   `syncTerrainShard`/`syncEntityShard` validate local/remote records, merge by max
   rank (never blind overwrite), PUT absent contracts or UPDATE differing records,
   and only then clear pending; failures keep pending retryable. Runtime commands
   `editWorldTerrain`/`editWorldEntity`/`retryWorldEdits` + the Worlds panel expose
   this for authorized writers at the reachable selected tile; unauthorized
   travelers see read-only status. The default shared world's synthetic owner cannot
   sign records, so public writes stay disabled by the protocol's fixed-allowlist
   policy; a real owner/writer identity (isolated-node E2E) can create, overwrite,
   remove and reload verified patches.
6. Missing contracts never mean verified empty; the base terrain renders with a sync
   status. Public writes remain NOT ready for MVP; default policy is fixed allowlist.
7. Shared WSv1 presence uses real per-region contracts (`contracts/presence`,
   `artifacts/wasm/world-presence.wasm`): one bounded contract per world prefix,
   epoch, realm and region with ≤64 latest signed `Here` samples per author; the
   client subscribes to maintained regions, suppresses persisted baselines, delivers
   unseen packets, and expires UI samples locally. Without the presence WASM it falls
   back to filtered signed `Here` packets on the shared game log. Legacy non-ws1
   presence is unchanged.

## Commands

```bash
bash scripts/build/compile-worldgen.sh       # artifacts/wasm/worldgen.wasm
bash scripts/build/compile-world-storage.sh  # 5 contract WASMs + export checks
node scripts/build/world-storage-fixtures.ts # regenerate WASM generator golden
cargo run --offline -q -p freeworld-world-protocol --example vectors > tests/fixtures/world-storage/v1/codec-vectors.json
cargo test --offline -p freeworld-worldgen -p freeworld-world-protocol
node --test tests/world-storage/*.test.ts
node --test tests/render/*.test.ts            # Original + Strata terrain/models/crowd/stream
```

## Validation boundaries

- Archive/export `.freeworld` package is separate P09 tooling; isolated 3-node
  game-log convergence/restart and 100-client load pass
  (`scripts/art/network.ts`, `verification/evidence/gameplay-v1/load-clients.json`);
  studied WAN/multi-host runs remain out of scope.
- Verified terrain/entity reads, UI/signed edit/apply through `WorldEditController`
  + `WorldPatchWriter`, and live isolated-node read/write/overwrite/removal/reload
  pass (`scripts/freenet/test-world-storage-node.sh`, unit contract-WASM host
  tests). Per-region presence contracts pass isolated-node and two-browser E2E
  (`scripts/freenet/test-presence-node.sh`, `scripts/freenet/test-gameplay-browser.sh`).
  Public open-world terrain writes remain disabled by fixed-allowlist policy;
  configured writer identities are required.
- WSv1 gameplay rules query canonical `fw-geography-1` terrain (`tile`/`resources`
  engine ops, `entity_at` + deterministic surface stone/crystal layer) and use
  canonical bounds instead of ±72 (ADR 0014); epoch 2 is the gameplay-v1 profile
  (ADR 0015), old epoch-1 state remains read-only.
- Persistent node transport opens one websocket with bounded in-flight/queue,
  reconnect/backoff and clean close; FreenetWsApi correlates replies by contract key
  (no wire request id), and it has no unsubscribe request so persistent mode closes a
  subscription by removing its listener while one-shot mode closes the socket.
- Measured capacity/admission envelope: 2/8/16/32/64/100 WS clients converge with
  0 errors on 3 isolated nodes (100-client update p95 ~955 ms); WAN/100-browser real
  network remains unmeasured.
