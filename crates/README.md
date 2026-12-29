# crates/ — reusable Rust core

Legacy v1 Rust code stays in `contracts/world/` as one crate (`freeworld`)
to preserve its shipped WASM/contract identity. Do not split it until a
permitted Rust/WASM build and `fdev` contract-identity check can verify the
split (see `docs/architecture/monorepo.md`).

Implemented World Storage Protocol v1 crates:

- `world-types` — constants, bounds, domain-separated BLAKE3 hashing and `world_id`.
- `world-spatial` — floor division/modulo, chunk/region addressing and halo indices.
- `world-protocol` — canonical params/records/epoch, signatures, mergeable shards, summaries/deltas.
- `worldgen` — `fw-geography-1` deterministic terrain/climate/biome/hydrology/settlement/vegetation generator (native + WASM JSON ABI).

Planned later crates (create only when real code needs the boundary): `world-state`/`world-crdt`
extensions, `world-simulation`, `game-rules`, `world-identity`, `world-archive`, `world-wasm`.
