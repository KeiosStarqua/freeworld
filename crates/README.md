# crates/ — reusable Rust core (planned boundaries)

Existing Rust code lives in `contracts/legacy-world/` as one crate (`freeworld`)
because the browser WASM and Freenet contract share the same v1 projection and
its preserved WASM bytes are the live contract identity. Do not split it until
a permitted Rust/WASM build and `fdev` contract-identity check can verify the
split (see `docs/architecture/monorepo.md`).

Planned crate boundaries for future world-generation/storage work:

- `world-types` — shared value types and canonical encodings.
- `world-protocol` — versioned schemas, codec and validation.
- `worldgen` — deterministic procedural terrain/climate/biome/hydrology/settlement generation.
- `world-spatial` — coordinates, regions, chunks, bounds.
- `world-state` / `world-crdt` — persistent state, merges and summaries.
- `world-simulation`, `game-rules`, `world-identity`, `world-archive`, `world-wasm`.

Create a crate only when real code needs that boundary; no empty crates.
