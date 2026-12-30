# packages/world-storage/

## Purpose

TypeScript client package for World Storage Protocol v1: canonical parity with Rust, procedural generator WASM adapter, in-memory chunk cache, Freenet node adapter, streamed chunk resolver and shard sync.

## Ownership

- `src/constants.ts`, `types.ts` — protocol constants and world/chunk types.
- `src/crypto.ts`, `codec.ts`, `protocol.ts` — WebCrypto Ed25519 helpers, binary writer/reader, params/records/epoch/summary codecs byte-aligned with Rust.
- `src/ids.ts` — domain-separated world ID, Freenet contract key helpers (`BLAKE3(codeHash || params)` hex + base58), `gameDomain`/`gameParams` (params kind 6) for the WSv1 game contract, the fixed shared default open world (`defaultWorld`/`resolveWorld`, same worldId/seed/owner for all travelers; `IDENTITY_WORLDS_ENABLED = false`; seed pinned so origin `(0,0)` is a grassy forest with trees, not ocean; epoch 2 = gameplay-v1 rules profile per ADR 0015, domain suffix `-e2`), `terraceWorld`/`terraceGameDomain` (`wst-` solo experimental profile per ADR 0016), and `deriveWorldForIdentity` per-identity private-world derivation (also epoch 2) kept disabled for a later publisher decision.
- `src/generator.ts` — `WorldGenerator` wrapper over `artifacts/wasm/worldgen.wasm` JSON ABI (`macro`/`height`/`region`/`chunk`/`spawn` plus typed `sites(world,x,z,r)` with integer world-coordinate and 0..1024 radius clamp validation and `wildlife(world,cx,cz)` with chunk-coordinate bounds validation); `WorldConfig.terrainProfile` forwards the optional `strata-terrace-1` profile to the feature-built generator. `src/generatorWorker.ts` is the worker entry used when the app injects a `worker` port.
- `src/types.ts` — additive `SiteDescriptor`/`ResourceSpawn` and `WildlifeDescriptor` interfaces mirroring the canonical worldgen JSON field names; `WorldConfig.terrainProfile` is optional (default `fw-geography-1`).
- `src/cache.ts` — bounded in-memory base cache (96 entries).
- `src/state.ts` — merge/rank, state lists, summaries/deltas, async record validation/verification, shard state snapshots and chunk terrain/entity version roots (`terrainStateRoot`, `entityStateRoot`, `terrainStateSnapshot`, `entityStateSnapshot`, `chunkTerrainRoot`, `chunkEntityRoot`).
- `src/cache.ts` — in-memory `WorldCache` for `base`, `snapshots`, `pending` (current page session only; no browser IndexedDB).
- `src/patches.ts` — `NodePatchReader` verified `PatchReader` over `WorldStorageNode`: 4 terrain pages × 4 layers (`read`/`readTerrain`), bounded entity pages (`readEntity`, max 64 slots/page, `maxEntityPages` 1..16 default 4), explicit `verified` vs `not-found` results, `PatchReadError` kinds (`not-found`/`offline`/`timeout`/`invalid`/`unavailable`), bounded retries/timeouts, validation before returning records.
- `src/streamer.ts` — `WorldStreamer`, base load/cache, optional injected `generate(world,cx,cz)` worker generator and `patches?: PatchReader`, pending edits, override/reset resolution, chunk-wide terrain merge across pages/layers (`mergeChunkTerrain`), entity record merge/resolution over generated base (`mergeChunkEntities`, `resolveEntities`: highest-ranked record per stable entity ID, `state=0` removals, `state=1` placed/override), additive `ResolvedChunk` fields `entityRecords`/`removedEntities`/`patchStatus`/`entityPatchStatus`. `subscribe(receive)` notifies resolved snapshots on edits/`markSynced`/patch refreshes; patch reads are atomic (no partial apply on any shard failure, pending edits preserved), status distinguishes `offline`/`error`/`generated`; cache evicts only pristine `generated` entries with no terrain or entity records.
- `src/reconcile.ts` — optional `openShardReconcile`: GET → subscribe (when transport supports it) → gap GET, notification-driven reconcile, polling fallback with exponential backoff, bounded `maxPolls`, generation-fenced callbacks, root dedup, stop/unsubscribe cleanup; absent (`not-found`) shards skip subscribe and polling (a shard created after load is seen on reload/revisit); no network writes.
- `src/sync.ts` — `syncTerrainShard`/`syncEntityShard`: verify local + remote records, merge max-rank, bounded PUT (absent) or UPDATE (differing records only); `normalizeWriters`; client never trusts remote bytes without validation.
- `src/writer.ts` — `WorldPatchWriter` bounded idempotent writer: groups verified local records per terrain/entity shard, enforces per-shard/max-shard caps and serialized same-shard writes, delegates to sync helpers.
- `src/editor.ts` — `createWorldEditController` / `canWrite`: writer-allowlisted signed terrain and entity edits through `WorldPatchWriter`, local streamer pending updates, bounded pending status and retry (`pendingStatus`, `editable`, `editEntity`, `retryPending`).
- `src/presence.ts` — `PresenceContractTransport`: bounded per-region presence contract transport (fixed `FWPR1` params, one contract per `(worldPrefix8, epoch, realm, rx, rz)`, <=64 authors, live-only subscribe baseline + bounded seen set, publish via PUT/UPDATE). `subscribe` does the baseline GET before `node.subscribe` so the node caches the contract/WASM first (subscribe rejects uncached contracts) and persisted samples are marked seen before any live notification.
- `src/browserRuntime.ts` — `openBrowserWorldStorage`: persistent `WorldStorageNode` (or injected node) + verified `NodePatchReader` + bounded `openShardReconcile` chunk watchers (shard opens and node GET/subscribe calls both gated by `maxInFlight` so chunk-watch bursts and poll fallbacks stay within node queue bounds; queued opens are skipped after stop and stale callbacks from stopped/closed watches are ignored) + `WorldPatchWriter`; status callbacks, bounded watched chunks and clean close. Required `owner` and normalized `writers` are encoded in shard params and exposed alongside `world` so the editor shares the reader/writer ACL.
- `src/node.ts` — `WorldStorageNode` binary Freenet GET/PUT/UPDATE adapter with request timeouts; optional `persistent: true` retains one websocket across requests with request queue bound (`maxInFlight`/`maxQueue`), reconnect/backoff, notification fan-out by contract key, clean `close()`. Remote Node operation errors (e.g. subscribe rejected for uncached WASM) reject only that operation, are ignored by the socket `onErr`/`onDisconnect` path, and do not drop the persistent socket. One-shot `subscribe` retains a dedicated socket; persistent `subscribe` shares the socket and unsubscribing only removes its listener (SDK has no unsubscribe request).

## Local Contracts

- No UI/DOM/Three.js imports; renderer data is plain typed arrays/objects. Do not import `apps/` or contract source.
- Every incoming shard record is validated (binding, writer allowlist, bounds, signature) before applying; absence (`not-found`) is not proof of empty and is distinct from `offline`/`timeout`/`invalid`/`unavailable`. A verified contract with empty state is verified empty.
- Revision order is `(revision u64, writer bytes, record-hash)`; never use wall clock for ordering. Entity patches resolve by stable entity ID and rank; they are verified records and never mint inventory/items or override authoritative game effects.
- Cache is local session memory only and not authoritative; pending records are stored separately from verified snapshots. Verified terrain lives in Freenet contracts; generated base chunks are regenerated deterministically. Eviction never drops an entry with records or non-generated status. Subscriber callbacks receive a freshly resolved snapshot (renderer-local, not proof of verification).
- `WorldStorageNode` one-shot subscription retains one websocket per handle and stop/unsubscribe disconnects it; persistent subscription shares one socket and removes listeners. Reconciliation never performs PUT/UPDATE. Persistent transport correlates replies via FreenetWsApi key matching (no wire request id).
- Bounded writer only sends verified local records that match the shard params; absent contract = PUT merged state, existing = UPDATE differing delta; identical re-write is a no-op. `WorldEditController` signs records only when the signer is in the fixed `writers` allowlist and surfaces `NOT_A_WRITER` otherwise; the runtime exposes editor commands/UI at a reachable target tile with retry/pending status. The default shared world's synthetic owner cannot sign records, so its editor is read-only; a configured real owner/writer allowlist (isolated-node E2E) can write, overwrite, remove and reload patches.
- TS source must be erasable TypeScript (no enums/parameter properties) so Node 24 strip-types tests can run.

## Work Guidance

- Keep binary encodings byte-identical to `crates/world-protocol`; update golden fixtures deliberately and bump protocol/fixtures if meaning changes.
- Use `WorldGenerator` WASM; never reimplement generation rules in TS. The generator worker receives only the pinned WASM and plain chunk coordinates and returns typed arrays; a missing/failed worker falls back to the synchronous `WorldGenerator` path.
- Client record edits are created/signed through `signTerrainRecord`/`signEntityRecord`; do not put private keys in contract state.

## Verification

- `node --test tests/world-storage/*.test.ts` — codec parity with Rust vectors, generator golden/halo/negative coords plus deterministic/bounded `sites`/`wildlife` ABI queries and input validation, renderer mesh, cache/override/reset, streamer subscription, shard sync, verified patch reader/entity resolution, snapshots/roots, reconciliation helpers, `migration-epoch.test.ts` (epoch-2 domain/key split, epoch-1 rejection, canonical inventory/bag replay), and `terrace-profile.test.ts` (solo `strata-terrace-1` generator/engine parity, water, actions, traversable steps).
- `./node_modules/.bin/tsc -p tsconfig.json` — zero errors in this package under workspace install.

## Child DOX Index

No child documents.
