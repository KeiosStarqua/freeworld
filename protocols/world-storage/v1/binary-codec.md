# World Storage v1 — canonical binary codec (implementation freeze 1)

Status: implementable freeze for `freeworld/world-storage/1` as implemented by
`crates/world-protocol` and `packages/world-storage`. All integers are big-endian.
The JSON in `specification.md` is explanatory only; this file defines bytes.

## Conventions

- Fixed arrays: `Hash32` = 32 bytes, `PubKey` = 32 bytes, `Seed` = 16 bytes,
  `Id16` = 16 bytes, `Sig` = 64 bytes.
- `u8/u16/u32/i32/u64` are unsigned/signed big-endian integers.
- Encoders reject trailing bytes; decoders enforce exact length and bounds before allocation.
- Signing prefix: `"freeworld/world-storage/1/sign\0"`.
  Signature = Ed25519 over `SIGN_PREFIX || payload || author/public-key bytes`
  as ordered by the record layout below.
- Record header: `version u8 = 1`, `type u8` (`1 terrain, 2 entity, 3 head, 4 epoch, 5 manifest`).
- Writer allowlist params must be strictly ascending unique keys (1..=16).

## Params

Prefix `FWWS1` (5 bytes) + `kind u8` then:

| Kind | Payload |
|---|---|
| 1 Head | worldId32, owner32 |
| 2 Epoch | worldId32, epoch u32, owner32, configDigest32 |
| 3 Terrain | worldId32, epoch u32, cx i32, cz i32, page u16 (0..3), layer u8 (0..3), owner32, count u8, writers[count]32 |
| 4 Entities | worldId32, epoch u32, cx i32, cz i32, page u16, owner32, count u8, writers[count]32 |
| 5 Manifest | worldId32, author32, slot u16 |
| 6 Game | worldId32, epoch u32, owner32 (open-write; packet domain `freeworld/v1/ws1-<worldId first 8 bytes hex>-e<epoch>`) |

**Game** contract state is the legacy wire-compatible signed packet log: initial state
`[]`; stored/projected state is JSON `{"events":[{"m","s"}...],"seal":...}` with
`s = Ed25519(msg)` and `seal = sha256(projection)[..16]` hex. `validate_state` requires
the exact canonical projection; `update_state` merges State/Delta/StateAndDelta JSON
packet arrays after verifying kind-6 params, derived domain, envelope bounds and each
signature; summaries/deltas use the first 16 bytes of `sha256(json(packet))` per packet.

## Records

**Terrain** — payload 95 bytes: `ver1,type1,worldId32,epoch u32,cx i32,cz i32,
page u16,layer u8,cell u16,value i32,revision u64,writer32`; then `sig64` (159 bytes).
Layers: 0 height (`value` in global min/max height), 1 material (`0..6`), 2 water
(`NO_WATER = -2147483648` or height range), 3 reset (`value = 0`). `cell < 256`.

**Entity** — payload 157 bytes: `ver1,type1,worldId32,epoch u32,cx i32,cz i32,
page u16,slot u16,template u16,id16,x i32,y i32,z i32,rot u16,scale u16,state u8,
assetHash32,revision u64,writer32`; then `sig64` (221 bytes). `slot < 64`,
`template 1..=15`, `state 0|1`, `scale 1..=8192` (1024 = 1.0), coordinates in
1/8-tile units, `rot` maps `0..65535` to a full turn.

**Head** — payload 110 bytes: `ver1,type1,worldId32,revision u64,epoch u32,
configHash32,owner32`; then `sig64` (174 bytes). Single max register.

**Epoch** — state = config payload + `sig64`. Config payload:
`ver1,type1,worldId32,epoch u32,owner32,seed16,genLen u8,generatorId bytes,
artifactHash32,bounds{minX,maxX,minZ,maxZ i32},chunkSize u16,regionSizeChunks u16,
heightDenom u16,seaLevel i32,minHeight i32,maxHeight i32,catalogHash32,
terrainCodeHash32,entitiesCodeHash32,policyMode u8 (must be 1),writers count u8,
writers32...,previousEpoch flag u8 (+ epoch u32 if 1)`. Config digest is
`BLAKE3(payload)`. Freeze 1 requires chunkSize=32, regionSizeChunks=32,
heightDenom=8. Immutable: update only accepts identical state.

**Manifest** — payload: `ver1,type1,worldId32,slot u16,revision u64,root32,
count u16,hashes[count]32 (strictly ascending),author32`; then `sig64`.
`count <= 64`. Single max register.

## Shared state encoding

`magic5` + `count u16` + `count` concatenated fixed-size records.
Terrain magic `FWTS1` (max 256 records, sorted strictly by cell; max 64 per update);
Entity magic `FWES1` (max 64 records, sorted strictly by slot; max 64 per update).
Empty state may be zero bytes (bottom) and canonicalizes to `magic + 0`. Summary roots
hash the canonical encoded state. A delta uses the same list encoding with a subset
of records (order preserved canonically); an empty delta is `magic + 0`.

## Merge order

For each key (terrain cell within shard params, entity slot, or single register),
join is the maximum of `(revision u64, writer/author 32 bytes, BLAKE3(full canonical
record bytes including signature))`; absence is bottom. Records are validated
independently before comparison; the join is commutative, associative and idempotent.
A reset layer record competes by the same rank per cell and suppresses lower-ranked
height/material/water records for that cell on client resolution.

## Summary and delta

Summary magic `FWSU1` + `root32` + `count u16` + sorted `(key u16, recordHash32)*`.
`root = BLAKE3(canonical state bytes)`, `recordHash = BLAKE3(full record bytes)`.
Single registers use key 0 and empty entry list when bottom. `get_state_delta`
returns an empty delta when root matches; otherwise local records whose key/hash
differs from the summary (receiver merges max). Summaries are hints only.

## Generator ABI (`worldgen.wasm`)

Raw exports `reserve(n)`, `run(ptr, n)`, `size()` over JSON requests:
`{"op":"chunk"|"height"|"macro"|"region"|"spawn"|"worldId"|"generatorId", ...}`.
Chunk response arrays: `heights[33*33]`, `biomes[32*32]`, `materials[32*32]`,
`water[32*32]` with `NO_WATER`, `entities[]` sorted by 32-hex stable id.
