# tests/world-storage/

## Purpose

Node tests for World Storage Protocol v1: Rust/TS codec parity, generator WASM/native golden parity, renderer chunk builders, cache/streamer and shard sync.

## Ownership

- `codec.test.ts` — params/records/epoch/state/summary/delta parity against `tests/fixtures/world-storage/v1/codec-vectors.json`, WebCrypto signature verification.
- `game.test.ts` — game params/domain derivation, `defaultWorld` fixed seed/ownership and shared identity resolution.
- `generator.test.ts` — WASM golden vectors, halo seam equality, negative/far coordinates.
- `renderer.test.ts` — terrain mesh, shared template geometry, ID deduplication and ground cover offsets on dry and flooded chunks.
- `streamer.test.ts` — in-memory cache, overrides/reset, PUT/UPDATE sync and tampered remote rejection.

## Local Contracts

- Fixtures under `tests/fixtures/world-storage/v1/` are generated from WASM/Rust; never hand-edit to hide drift.
- No network/live node in these unit tests.

## Verification

- `node --test tests/world-storage/*.test.ts`

## Child DOX Index

No child documents.
