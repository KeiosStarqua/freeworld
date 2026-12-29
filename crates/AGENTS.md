# crates/

## Purpose

Reusable Rust core for World Storage Protocol v1, compiled both native and WASM.

## Ownership

- `world-types/` — protocol constants, bounded coordinates, domain-separated BLAKE3 hashing and `world_id`.
- `world-spatial/` — floor division for negative coordinates, chunk/region addressing and halo indices.
- `world-protocol/` — canonical params/records/epoch encoding, Ed25519 signing/verification, mergeable shard states, summaries and deltas.
- `worldgen/` — `fw-geography-1` deterministic generator: macro climate/elevation, region hydrology with shared border portals, biomes/materials, settlements and vegetation; native + WASM JSON ABI (`reserve`/`run`/`size`).

## Local Contracts

- No host clock, RNG, floating-point branching, platform hash seeds or unordered iteration in authoritative generation or canonical encodings.
- Seed is 128-bit bytes; hash streams are purpose-separated (`height/*`, `climate/*`, `vegetation/*`, `settlement/*`, `river-portal`).
- 32×32 cells per chunk, 33×33 height samples with halo, 32×32 chunks per region; negative tiles use floor division.
- Wire/encoding changes require a protocol revision and new fixtures; never rewrite `tests/fixtures/world-storage/v1/` silently.
- `worldgen` must not depend on Freenet, Three.js, browser or UI.

## Work Guidance

- Add tests for determinism, negative coordinates, halo seam equality, merge commutativity/idempotence, malformed/oversize rejection.
- Run cargo through pueue `rust` group. Artifacts go to `artifacts/wasm/` via `scripts/build/compile-worldgen.sh` / `compile-world-storage.sh`.

## Verification

- `cargo test --offline -p freeworld-worldgen -p freeworld-world-protocol` (golden test compares native output against WASM fixture).
- `node scripts/build/world-storage-fixtures.ts` regenerates `tests/fixtures/world-storage/v1/worldgen-golden.json` from WASM; Rust golden test then proves native/WASM parity.
- `cargo run --offline -q -p freeworld-world-protocol --example vectors` regenerates `tests/fixtures/world-storage/v1/codec-vectors.json`.

## Child DOX Index

No child documents.
