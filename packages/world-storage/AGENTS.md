# packages/world-storage/

## Purpose

TypeScript client package for World Storage Protocol v1: canonical parity with Rust, procedural generator WASM adapter, in-memory chunk cache, Freenet node adapter, streamed chunk resolver and shard sync.

## Ownership

- `src/constants.ts`, `types.ts` — protocol constants and world/chunk types.
- `src/crypto.ts`, `codec.ts`, `protocol.ts` — WebCrypto Ed25519 helpers, binary writer/reader, params/records/epoch/summary codecs byte-aligned with Rust.
- `src/ids.ts` — domain-separated world ID, Freenet contract key helpers (`BLAKE3(codeHash || params)` hex + base58), `gameDomain`/`gameParams` (params kind 6) for the WSv1 game contract, the fixed shared default open world (`defaultWorld`/`resolveWorld`, same worldId/seed/owner for all travelers; `IDENTITY_WORLDS_ENABLED = false`; seed pinned so origin `(0,0)` is a grassy forest with trees, not ocean), and `deriveWorldForIdentity` per-identity private-world derivation kept disabled for a later publisher decision.
- `src/generator.ts` — `WorldGenerator` wrapper over `artifacts/wasm/worldgen.wasm` JSON ABI. `src/generatorWorker.ts` is the worker entry used when the app injects a `worker` port.
- `src/cache.ts` — bounded in-memory base cache (96 entries).
- `src/state.ts` — merge/rank, state lists, summaries/deltas, async record validation/verification, shard state snapshots and chunk terrain/entity version roots (`terrainStateRoot`, `entityStateRoot`, `terrainStateSnapshot`, `entityStateSnapshot`, `chunkTerrainRoot`, `chunkEntityRoot`).
- `src/cache.ts` — in-memory `WorldCache` for `base`, `snapshots`, `pending` (current page session only; no browser IndexedDB).
- `src/patches.ts` — `NodePatchReader` verified `PatchReader` over `WorldStorageNode`: 4 terrain pages × 4 layers (`read`/`readTerrain`), bounded entity pages (`readEntity`, max 64 slots/page, `maxEntityPages` 1..16 default 4), explicit `verified` vs `not-found` results, `PatchReadError` kinds (`not-found`/`offline`/`timeout`/`invalid`/`unavailable`), bounded retries/timeouts, validation before returning records.
- `src/streamer.ts` — `WorldStreamer`, base load/cache, optional injected `generate(world,cx,cz)` worker generator and `patches?: PatchReader`, pending edits, override/reset resolution, chunk-wide terrain merge across pages/layers (`mergeChunkTerrain`), entity record merge/resolution over generated base (`mergeChunkEntities`, `resolveEntities`: highest-ranked record per stable entity ID, `state=0` removals, `state=1` placed/override), additive `ResolvedChunk` fields `entityRecords`/`removedEntities`/`patchStatus`/`entityPatchStatus`. `subscribe(receive)` notifies resolved snapshots on edits/`markSynced`/patch refreshes; patch reads are atomic (no partial apply on any shard failure, pending edits preserved), status distinguishes `offline`/`error`/`generated`; cache evicts only pristine `generated` entries with no terrain or entity records.
- `src/reconcile.ts` — optional `openShardReconcile`: GET → subscribe (when transport supports it) → gap GET, notification-driven reconcile, polling fallback with exponential backoff, bounded `maxPolls`, generation-fenced callbacks, root dedup, stop/unsubscribe cleanup; no network writes.
- `src/sync.ts` — `syncTerrainShard`: GET/verify/merge/PUT-or-UPDATE; client never trusts remote bytes without validation.
- `src/node.ts` — `WorldStorageNode` binary Freenet GET/PUT/UPDATE adapter plus optional `subscribe(wasm,params,onNotify)` kept-open notification socket (closing returned handle disconnects the socket; SDK has no unsubscribe request) and request timeouts.

## Local Contracts

- No UI/DOM/Three.js imports; renderer data is plain typed arrays/objects. Do not import `apps/` or contract source.
- Every incoming shard record is validated (binding, writer allowlist, bounds, signature) before applying; absence (`not-found`) is not proof of empty and is distinct from `offline`/`timeout`/`invalid`/`unavailable`. A verified contract with empty state is verified empty.
- Revision order is `(revision u64, writer bytes, record-hash)`; never use wall clock for ordering. Entity patches resolve by stable entity ID and rank; they are verified records and never mint inventory/items or override authoritative game effects.
- Cache is local session memory only and not authoritative; pending records are stored separately from verified snapshots. Verified terrain lives in Freenet contracts; generated base chunks are regenerated deterministically. Eviction never drops an entry with records or non-generated status. Subscriber callbacks receive a freshly resolved snapshot (renderer-local, not proof of verification).
- `WorldStorageNode` subscription retains one websocket per handle; stop/unsubscribe must disconnect it (no SDK unsubscribe). Reconciliation never performs PUT/UPDATE.
- TS source must be erasable TypeScript (no enums/parameter properties) so Node 24 strip-types tests can run.

## Work Guidance

- Keep binary encodings byte-identical to `crates/world-protocol`; update golden fixtures deliberately and bump protocol/fixtures if meaning changes.
- Use `WorldGenerator` WASM; never reimplement generation rules in TS. The generator worker receives only the pinned WASM and plain chunk coordinates and returns typed arrays; a missing/failed worker falls back to the synchronous `WorldGenerator` path.
- Client record edits are created/signed through `signTerrainRecord`/`signEntityRecord`; do not put private keys in contract state.

## Verification

- `node --test tests/world-storage/*.test.ts` — codec parity with Rust vectors, generator golden/halo/negative coords, renderer mesh, cache/override/reset, streamer subscription, shard sync, verified patch reader/entity resolution, snapshots/roots, reconciliation helpers.
- `./node_modules/.bin/tsc -p tsconfig.json` — zero errors in this package under workspace install.

## Child DOX Index

No child documents.
