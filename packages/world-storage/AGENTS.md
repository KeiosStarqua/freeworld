# packages/world-storage/

## Purpose

TypeScript client package for World Storage Protocol v1: canonical parity with Rust, procedural generator WASM adapter, in-memory chunk cache, Freenet node adapter, streamed chunk resolver and shard sync.

## Ownership

- `src/constants.ts`, `types.ts` — protocol constants and world/chunk types.
- `src/crypto.ts`, `codec.ts`, `protocol.ts` — WebCrypto Ed25519 helpers, binary writer/reader, params/records/epoch/summary codecs byte-aligned with Rust.
- `src/ids.ts` — domain-separated world ID, Freenet contract key helpers (`BLAKE3(codeHash || params)` hex + base58), `gameDomain`/`gameParams` (params kind 6) for the WSv1 game contract, the fixed shared default open world (`defaultWorld`/`resolveWorld`, same worldId/seed/owner for all travelers; `IDENTITY_WORLDS_ENABLED = false`; seed pinned so origin `(0,0)` is a grassy forest with trees, not ocean), and `deriveWorldForIdentity` per-identity private-world derivation kept disabled for a later publisher decision.
- `src/generator.ts` — `WorldGenerator` wrapper over `artifacts/wasm/worldgen.wasm` JSON ABI. `src/generatorWorker.ts` is the worker entry used when the app injects a `worker` port.
- `src/cache.ts` — bounded in-memory base cache (96 entries).
- `src/state.ts` — merge/rank, state lists, summaries/deltas and async record validation/verification.
- `src/cache.ts` — in-memory `WorldCache` for `base`, `snapshots`, `pending` (current page session only; no browser IndexedDB).
- `src/streamer.ts` — `WorldStreamer`, base load/cache, optional injected `generate(world,cx,cz)` worker generator, pending edits, override/reset resolution. `subscribe(receive)` notifies resolved snapshots on edits/`markSynced`; the cache evicts only pristine `generated` entries with no records.
- `src/sync.ts` — `syncTerrainShard`: GET/verify/merge/PUT-or-UPDATE; client never trusts remote bytes without validation.
- `src/node.ts` — `WorldStorageNode` binary Freenet GET/PUT/UPDATE adapter.

## Local Contracts

- No UI/DOM/Three.js imports; renderer data is plain typed arrays/objects. Do not import `apps/` or contract source.
- Every incoming shard record is validated (binding, writer allowlist, bounds, signature) before applying; absence is not proof of empty.
- Revision order is `(revision u64, writer bytes, record-hash)`; never use wall clock for ordering.
- Cache is local session memory only and not authoritative; pending records are stored separately from verified snapshots. Verified terrain lives in Freenet contracts; generated base chunks are regenerated deterministically. Eviction never drops an entry with records or non-generated status. Subscriber callbacks receive a freshly resolved snapshot (renderer-local, not proof of verification).
- TS source must be erasable TypeScript (no enums/parameter properties) so Node 24 strip-types tests can run.

## Work Guidance

- Keep binary encodings byte-identical to `crates/world-protocol`; update golden fixtures deliberately and bump protocol/fixtures if meaning changes.
- Use `WorldGenerator` WASM; never reimplement generation rules in TS. The generator worker receives only the pinned WASM and plain chunk coordinates and returns typed arrays; a missing/failed worker falls back to the synchronous `WorldGenerator` path.
- Client record edits are created/signed through `signTerrainRecord`/`signEntityRecord`; do not put private keys in contract state.

## Verification

- `node --test tests/world-storage/*.test.ts` — codec parity with Rust vectors, generator golden/halo/negative coords, renderer mesh, cache/override/reset, streamer subscription, shard sync.
- `./node_modules/.bin/tsc -p tsconfig.json` — zero errors in this package under workspace install.

## Child DOX Index

No child documents.
