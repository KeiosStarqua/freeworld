# 0014 · Canonical WSv1 gameplay terrain and resource layer

Status: Accepted · Date: 2026-12-30

## Context

World Storage v1 rendered `fw-geography-1` chunks while `crates/world-game` still
evaluated Gather/Build/Home against the ported legacy 145×145 grid (`R = 72`,
32-bit seed, legacy tile hash). Players could walk far beyond ±72 and select
entities the rules did not know; the stream renderer compensated with a legacy
resource overlay. Starter progression also needs stone and crystal near spawn,
which the frozen scenic vegetation generator does not place in forest biomes.

## Decision

- Legacy domains (`freeworld/v1/...` non-`ws1-`) keep the finite legacy rules and
  artifacts unchanged. WSv1 domains (`freeworld/v1/ws1-<hex>-e<epoch>`) switch to
  `crates/world-game/src/canonical.rs`, backed by the fixed shared default world
  (seed `d56b7daf01ec5e1b588878362a2cc47c`, full world id derived from the pinned
  default owner/nonce, epoch 1) and canonical world bounds `±1048576`.
- `crates/worldgen` gains `entities::entity_at` (same rule as chunk generation,
  settlement-cached) and `terrain::sample_tile` based queries; `fw-geography-1`
  chunk output and `tests/fixtures/world-storage/v1/` stay unchanged.
- A separate deterministic gameplay surface-resource layer
  (`surface_entity_at` / `surface_resources_in_chunk`, templates 8 stone and 10
  crystal) places sparse boulders and rare crystals on dry unoccupied canonical
  land. It is not part of the frozen `chunk` goldens; the game contract and
  browser engine derive the same tiles from the same seed. Crystal is therefore
  an actual canonical resource, not a re-skinned scenic rock.
- WSv1 actions validate bounds, water, height, settlement structure, resource
  presence and clear state through the canonical query. Engine ABI adds
  `tile` and `resources`. Renderer entity reconciliation uses canonical chunk
  entities plus the engine's surface resources, removing the legacy grid overlay
  in both Original and Strata styles. Presence bounds in WSv1 expand to the
  canonical world range.
- Changing WSv1 rule code changes the game contract code hash and therefore its
  Freenet contract key. Existing state under the old key is not silently
  migrated; the old contract and legacy atlas remain reachable read-only. A
  future epoch/profile migration must import validated state explicitly.

## Consequences

- Playable starter loop (wood, stone, craft, build, crystal) works beyond the old
  map and matches the rendered world in both styles.
- Rules replay performs canonical tile queries with bounded per-thread caches;
  heavy generator work is avoided for tiles outside settled/vegetated cells.
- Legacy v1 contract artifact, fixtures and tests remain untouched.
