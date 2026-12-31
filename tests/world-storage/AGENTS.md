# tests/world-storage/

## Purpose

Node tests for World Storage Protocol v1: Rust/TS codec parity, generator WASM/native golden parity, renderer chunk builders, cache/streamer and shard sync.

## Ownership

- `codec.test.ts` — params/records/epoch/state/summary/delta parity against `tests/fixtures/world-storage/v1/codec-vectors.json`, WebCrypto signature verification.
- `game.test.ts` — game params/domain derivation, `defaultWorld` fixed seed/ownership (epoch 3 per ADR 0017) and shared identity resolution.
- `migration-epoch.test.ts` — epoch-3 default domain/key split, epoch-1/epoch-2 packet and state rejection by the epoch-3 engine and real game contract, and canonical inventory/bag replay sync.
- `generator.test.ts` — WASM golden vectors, halo seam equality, negative/far coordinates, deterministic/bounded canonical `sites`/`wildlife` ABI queries (radius clamp, coordinate/chunk bounds validation, frozen chunk goldens unchanged).
- `terrace-profile.test.ts` — experimental `strata-terrace-1` dry-height quantization, water preservation, halo seams, generator/engine tile/site/wildlife parity, Gather/Craft/Build/Home actions, 0.5-tile traversable steps vs blocked cliffs, and default `ws1` heights/domain (`-e3`, ADR 0017) unchanged.
- `renderer.test.ts` — terrain mesh, shared template geometry, ID deduplication and ground cover offsets on dry and flooded chunks.
- `stream-renderer.test.ts` — chunk math/height sampling and click-to-move waypoint regression (`followRouteStep` reaches goals around blocked corner tiles without cutting or stalling).
- `streamer.test.ts` — in-memory cache, overrides/reset, PUT/UPDATE sync and tampered remote rejection.
- `patch-sync.test.ts` — `NodePatchReader` terrain/entity verification, explicit not-found vs offline/timeout/invalid errors, bounded retries and page fan-out, streamer atomic patch apply/pending preservation/deterministic entity resolution, shard snapshot/version roots, and `openShardReconcile` subscribe→gap GET/dedup/generation fencing/polling backoff/absent-shard no-subscribe/no-poll with a fake transport.
- `canonical-rules.test.ts` — WSv1 engine `tile`/`resources` parity with canonical `worldgen`, canonical gather/craft/build beyond the legacy ±72 map, contested gather convergence, and preserved legacy finite-map behavior.
- `node-transport.test.ts` — persistent `WorldStorageNode` one-socket concurrent reply correlation, bounded in-flight/queue, timeout/drop/reconnect backoff, disconnect recovery, subscription listener fan-out, remote operation errors keeping the persistent socket, and clean close, plus persistent `NodePatchReader` tampered-shard rejection.
- `browser-runtime.test.ts` — bounded `WorldPatchWriter` terrain/entity contract round-trip through the real terrain/entities WASM `validate_state`/`update_state` exports (in-memory emulated contract ABI), caps/idempotence/tamper rejection, `openBrowserWorldStorage` GET→subscribe→gap-GET→notification verified updates, absent shards skipping subscribe, bounded watched chunks, queue-gated shard opening/node operations under a limited fake node and close.
- `runtime-persistence.test.ts` — shared headless runtime loads verified shards via an injected node transport, exposes `getWs1PatchStatus`/`onPatchStatus`, falls back to local generation with notice/status when the node is unavailable, skips shard probes for the synthetic-owner-only default shared world, and honors an injected `PatchReader`.

## Local Contracts

- Fixtures under `tests/fixtures/world-storage/v1/` are generated from WASM/Rust; never hand-edit to hide drift.
- No network/live node in these unit tests; patch/reconcile tests drive fake node transports and deterministic synthetic identities only.

## Verification

- `node --test tests/world-storage/*.test.ts`

## Child DOX Index

No child documents.
