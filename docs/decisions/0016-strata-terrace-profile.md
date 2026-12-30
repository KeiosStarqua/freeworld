# 0016 · Experimental `strata-terrace-1` canonical profile

Status: Accepted (experimental solo test world) · Date: 2026-12-31

## Context

ADR 0013 kept `strata-terrace-1` out of the game because quantizing walkable
height without shared canonical sampling would desynchronize movement, water,
actions and entity anchors. The Strata spec §3.3 requires a versioned canonical
profile with Rust/WASM parity and a separate test world before broader use.

## Decision

- Add a deterministic integer profile `strata-terrace-1` (`q8 = step 4 = 0.5
  tile`) implemented in shared Rust code (`crates/worldgen/src/terrace.rs`):
  dry terrain heights are floor-quantized around the sea-level anchor with a
  minimum dry step above sea level; submerged/river/lake cells keep their raw
  height and water level. The existing `fw-geography-1` profile is unchanged
  (feature/cfg gated).
- The canonical surface is the quantized heightfield itself: `sample_tile`,
  `sample_base_height`, chunks, entities, sites, wildlife, the browser rules
  engine (`tile`/`resources`/`sites`/`wildlife` ops, Gather/Build/Home/encounters)
  and renderer collision/movement all read the same terrace heights. Existing
  piecewise-linear triangles turn flat plateaus into sloped connectors; a 0.5-tile
  riser is traversable under the existing movement slope limit and taller quantized
  risers remain `HEIGHT_TOO_STEEP` cliffs. No fake visual-only terraces are shown.
- The experimental profile is isolated to a **solo test world in the same fixed
  seed/worldId as the default world**, using the separate domain prefix
  `freeworld/v1/wst-<16 hex>-e<epoch>` and dedicated WASM artifacts
  `artifacts/wasm/worldgen-terrace.wasm` and
  `artifacts/wasm/world-storage-engine-terrace.wasm`, built by
  `scripts/build/compile-terrace.sh` with `--cfg terrace_profile` (no Cargo
  feature or default artifact changes). The default `ws1-…` shared world, game
  contract, epoch, actions and durable state are untouched; no migration runs
  automatically. A deployed network contract/profile for terraces would need a
  separate protocol/epoch decision and explicit migration approval.
- Entry is explicit in Settings → Graphics → **Experimental terraced test world**
  (solo only; leaving returns to the default solo world). The world reports
  `terrainProfile: "strata-terrace-1"` in `worldInfo` and never joins shared
  presence/storage while active. Native and WASM tests assert dry quantization,
  water preservation, halo seams, engine/generator parity, Gather/Craft/Build/Home
  on terraced heights, traversable steps vs blocked cliffs, and that default
  `ws1` still returns legacy heights.
- Rollback is leaving the test world or switching back to the default solo
  world; no old state is mutated.

## Consequences

- Players can walk and build on true canonical geometric terraces in an isolated
  solo/test profile; the shared epoch-2 world and all existing worlds keep their
  exact `fw-geography-1` heights and contract artifacts.
- Gallery `previewTerraces` remains an isolated visual preview and is not the
  gameplay path; the solo test world is the canonical implementation.
