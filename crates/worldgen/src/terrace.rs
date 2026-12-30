//! Experimental `strata-terrace-1` canonical terrain profile.
//!
//! Only built when the `terrace-profile` Cargo feature is enabled, so the
//! deployed `fw-geography-1` WASM artifacts stay byte-identical.
use crate::world::World;

pub const TERRAIN_PROFILE_STRATA_TERRACE_1: u8 = 1;
pub const STRATA_TERRACE_STEP8: i32 = 4;

/// Floor-quantize dry terrain around the sea level anchor. Submerged cells are
/// left untouched by `sample_tile` so rivers, lakes and shores keep hydrology.
pub fn quantize_height(world: &World, h: i32) -> i32 {
    let anchor = world.sea_level;
    let mut q = anchor + (h - anchor).div_euclid(STRATA_TERRACE_STEP8) * STRATA_TERRACE_STEP8;
    if h > anchor && q <= anchor {
        q = anchor + STRATA_TERRACE_STEP8;
    }
    q.clamp(world.min_height, world.max_height)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chunk::generate_base_chunk;
    use crate::terrain::sample_tile;
    use crate::world::World;
    use freeworld_world_types::{Hash32, NO_WATER};

    fn world(profile: u8) -> World {
        let mut w = World::new(
            Hash32([5; 32]),
            1,
            [
                0xd5, 0x6b, 0x7d, 0xaf, 0x01, 0xec, 0x5e, 0x1b, 0x58, 0x88, 0x78, 0x36, 0x2a, 0x2c,
                0xc4, 0x7c,
            ],
        );
        w.terrain_profile = profile;
        w
    }

    #[test]
    fn quantize_floors_negatives_and_keeps_sea_anchor() {
        let w = world(TERRAIN_PROFILE_STRATA_TERRACE_1);
        assert_eq!(quantize_height(&w, 15), 12);
        assert_eq!(quantize_height(&w, 16), 16);
        assert_eq!(quantize_height(&w, 1), 4);
        assert_eq!(quantize_height(&w, -1), -4);
        assert_eq!(quantize_height(&w, 0), 0);
    }

    #[test]
    fn chunk_terrace_keeps_water_and_matches_sample_tile() {
        let plain = world(0);
        let stepped = world(TERRAIN_PROFILE_STRATA_TERRACE_1);
        let before = generate_base_chunk(&plain, 0, 0).unwrap();
        let after = generate_base_chunk(&stepped, 0, 0).unwrap();
        assert_eq!(before.water, after.water);
        let mut changed = 0;
        for lz in 0..32usize {
            for lx in 0..32usize {
                let cell = lz * 32 + lx;
                let (h, water) = sample_tile(&stepped, lx as i32, lz as i32);
                assert_eq!(after.heights[lz * 33 + lx], h);
                assert_eq!(after.water[cell] != NO_WATER, water.is_some());
                if after.water[cell] == NO_WATER {
                    assert_eq!(h % STRATA_TERRACE_STEP8, 0);
                    if h != before.heights[lz * 33 + lx] {
                        changed += 1;
                    }
                } else {
                    assert_eq!(after.heights[lz * 33 + lx], before.heights[lz * 33 + lx]);
                }
            }
        }
        assert!(changed > 0);
        let ocean = generate_base_chunk(&stepped, 10, 10).unwrap();
        let ocean_plain = generate_base_chunk(&plain, 10, 10).unwrap();
        assert_eq!(ocean.heights, ocean_plain.heights);
        assert_eq!(ocean.water, ocean_plain.water);
    }
}
