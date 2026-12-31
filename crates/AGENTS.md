# crates/

## Purpose

Reusable Rust core for World Storage Protocol v1, compiled both native and WASM.

## Ownership

- `world-types/` — protocol constants, bounded coordinates, domain-separated BLAKE3 hashing and `world_id`.
- `world-spatial/` — floor division for negative coordinates, chunk/region addressing and halo indices.
- `world-protocol/` — canonical params/records/epoch encoding, Ed25519 signing/verification, mergeable shard states, summaries and deltas, WSv1 game contract state (`game.rs`, params kind 6, domain `freeworld/v1/ws1-<16hex>-e<epoch>`), and the advisory `checkpoint.rs` bounded archive/segment/replay-plan/storage-budget/opt-in finality foundation (existing wire records unchanged).
- `world-game/` — WSv1 game rules (`game.rs`, `canonical.rs`, `profile.rs`, `browser.rs`) plus the preserved legacy finite tile generator (`terrain.rs`) and deterministic domain modules: `inventory.rs`, `survival.rs`, `progression.rs`, `encounter.rs`, `village.rs` — all wired into `Game` actions and the signed game log. Additive action/projection JSON, limits and ABI ops are documented in `docs/architecture/gameplay-wire.md`; legacy `bag` stays synced from canonical `inventory`. Derived `ws1-<hex>-e<epoch>` domains use the canonical default world seed/bounds via `worldgen` (`tile`/`resources`/`sites`/`wildlife` ABI ops, `entities::entity_at`, deterministic surface stone/crystal resources, canonical site/wildlife descriptors); legacy domains keep ±72 rules and reject encounters. Signed packet `Packet`/`Log`/`View` projection and state helpers remain wire-compatible (`[]` initial, JSON `{events,seal}`). `browser-abi` builds `artifacts/wasm/world-storage-engine.wasm`; `book` returns craft/build plus authoritative starter `quests` and `skills` (`maxLevel`, cumulative `xpThresholds`, skill `ids`, `milestones`). The rules profile is epoch 3 (`canonical::DEFAULT_EPOCH = 3`, ADR 0017) after adding `Action::Respawn`, campfire/workbench build costs, and quest progress events (`offer`/`buy`/`travel`/`repair:tool`); `game.rs` rule changes alter the game contract key (ADR 0014/0015/0017).
- `worldgen/` — `fw-geography-1` deterministic generator: macro climate/elevation, region hydrology with shared border portals, biomes/materials, settlements and vegetation; native + WASM JSON ABI (`reserve`/`run`/`size`, plus bounded `sites`/`wildlife` ops). `entities::entity_at` matches chunk vegetation, and the separate surface resource layer (`surface_entity_at`/`surface_resources_in_chunk`, templates 8 stone and 10 crystal) feeds gameplay without changing frozen chunk goldens. Region/settlement/wildlife lookups use bounded per-thread memoization.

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

- `cargo test --offline -p freeworld-worldgen -p freeworld-world-protocol -p freeworld-world-game` (golden test compares native output against WASM fixture; world-protocol includes checkpoint tests, world-game includes domain/encounter/survival_progression/village/gameplay_integration tests). Run cargo through pueue rust group with the rustup toolchain path (`/home/keios/.cargo/bin`).
- `node scripts/build/world-storage-fixtures.ts` regenerates `tests/fixtures/world-storage/v1/worldgen-golden.json` from WASM; Rust golden test then proves native/WASM parity.
- `cargo run --offline -q -p freeworld-world-protocol --example vectors` regenerates `tests/fixtures/world-storage/v1/codec-vectors.json`.

## Child DOX Index

No child documents.
