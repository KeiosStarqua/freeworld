//! Base chunk generation with 33x33 height halo and 32x32 cell arrays.
use freeworld_world_spatial::{halo_index, cell_index, valid_chunk, ChunkCoord};
use freeworld_world_types::{
    CHUNK_SIZE, HEIGHT_UNIT_DENOMINATOR, NO_WATER, REGION_SIZE, REGION_SIZE_CHUNKS,
};

use crate::entities::{generate_entities, EntityDescriptor};
use crate::terrain::{biome_material, sample_base_height, sample_tile};
use crate::world::World;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BaseChunk {
    pub cx: i32,
    pub cz: i32,
    pub heights: Vec<i32>,
    pub biomes: Vec<u8>,
    pub materials: Vec<u8>,
    pub water: Vec<i32>,
    pub entities: Vec<EntityDescriptor>,
}

impl BaseChunk {
    pub fn height_at(&self, lx: i32, lz: i32) -> Option<i32> {
        if !(0..=CHUNK_SIZE).contains(&lx) || !(0..=CHUNK_SIZE).contains(&lz) {
            return None;
        }
        self.heights.get(halo_index(lx, lz)).copied()
    }
    pub fn cell_height(&self, lx: i32, lz: i32) -> i32 {
        self.heights[halo_index(lx, lz)]
    }
    pub fn water_at(&self, lx: i32, lz: i32) -> Option<i32> {
        if !(0..CHUNK_SIZE).contains(&lx) || !(0..CHUNK_SIZE).contains(&lz) {
            return None;
        }
        let w = self.water[cell_index(lx, lz)];
        if w == NO_WATER {
            None
        } else {
            Some(w)
        }
    }
}

pub fn generate_base_chunk(world: &World, cx: i32, cz: i32) -> Result<BaseChunk, &'static str> {
    if !valid_chunk(ChunkCoord { cx, cz }) {
        return Err("Chunk coordinates out of range");
    }
    if cx.checked_mul(REGION_SIZE_CHUNKS).is_none()
        || cz.checked_mul(REGION_SIZE_CHUNKS).is_none()
    {
        return Err("Chunk coordinate overflow");
    }
    let _ = REGION_SIZE;
    let mut heights = vec![0i32; 33 * 33];
    for lz in 0..=CHUNK_SIZE {
        for lx in 0..=CHUNK_SIZE {
            let gx = cx * CHUNK_SIZE + lx;
            let gz = cz * CHUNK_SIZE + lz;
            heights[halo_index(lx, lz)] = sample_base_height(world, gx, gz);
        }
    }
    let mut biomes = vec![0u8; 32 * 32];
    let mut materials = vec![0u8; 32 * 32];
    let mut water = vec![NO_WATER; 32 * 32];
    for lz in 0..CHUNK_SIZE {
        for lx in 0..CHUNK_SIZE {
            let gx = cx * CHUNK_SIZE + lx;
            let gz = cz * CHUNK_SIZE + lz;
            let idx = cell_index(lx, lz);
            let h = heights[halo_index(lx, lz)];
            let hx = heights[halo_index(lx + 1, lz)];
            let hz = heights[halo_index(lx, lz + 1)];
            let slope = (hx - h).abs() + (hz - h).abs();
            let (b, m) = biome_material(world, gx, gz, h, slope);
            biomes[idx] = b;
            materials[idx] = m;
            let (_, w) = sample_tile(world, gx, gz);
            if let Some(level) = w {
                water[idx] = level;
            }
        }
    }
    let entities = generate_entities(world, cx, cz, &heights);
    Ok(BaseChunk {
        cx,
        cz,
        heights,
        biomes,
        materials,
        water,
        entities,
    })
}

pub fn sample_height_with_unit(world: &World, x: i32, z: i32) -> i32 {
    sample_base_height(world, x, z) * HEIGHT_UNIT_DENOMINATOR
}

#[cfg(test)]
mod tests {
    use super::*;
    use freeworld_world_types::{Hash32, NO_WATER};

    fn world() -> World {
        World::new(Hash32([3u8; 32]), 1, [42u8; 16])
    }

    #[test]
    fn chunk_shapes_and_halo_match_neighbor() {
        let w = world();
        let a = generate_base_chunk(&w, 0, 0).unwrap();
        let b = generate_base_chunk(&w, 1, 0).unwrap();
        assert_eq!(a.heights.len(), 1089);
        assert_eq!(a.biomes.len(), 1024);
        assert_eq!(a.materials.len(), 1024);
        assert_eq!(a.water.len(), 1024);
        assert!(a.water.iter().all(|&x| x == NO_WATER || x >= -2048));
        for lz in 0..=32 {
            assert_eq!(
                a.heights[halo_index(32, lz)],
                b.heights[halo_index(0, lz)],
                "shared border vertex row {lz}"
            );
        }
    }

    #[test]
    fn negative_and_far_coordinates_are_deterministic() {
        let w = world();
        let a = generate_base_chunk(&w, -1, -1).unwrap();
        let b = generate_base_chunk(&w, -1, -1).unwrap();
        assert_eq!(a, b);
        let c = generate_base_chunk(&w, 30_000, -30_000).unwrap();
        let d = generate_base_chunk(&w, 30_000, -30_000).unwrap();
        assert_eq!(c, d);
    }

    #[test]
    fn entity_at_matches_generated_chunk_vegetation() {
        let w = world();
        for (cx, cz) in [(0, 0), (-1, 0), (0, -1), (3, -2)] {
            let chunk = generate_base_chunk(&w, cx, cz).unwrap();
            let mut expected = std::collections::BTreeMap::new();
            for e in &chunk.entities {
                if e.template >= 5 {
                    assert_eq!(e.x % 8, 0);
                    assert_eq!(e.z % 8, 0);
                    expected.insert((e.x / 8, e.z / 8), (e.template, e.rot, e.scale, e.x, e.y, e.z));
                }
            }
            for lx in 0..CHUNK_SIZE {
                for lz in 0..CHUNK_SIZE {
                    let x = cx * CHUNK_SIZE + lx;
                    let z = cz * CHUNK_SIZE + lz;
                    let got = crate::entities::entity_at(&w, x, z)
                        .map(|e| (e.template, e.rot, e.scale, e.x, e.y, e.z));
                    assert_eq!(got, expected.get(&(x, z)).copied(), "tile {x},{z}");
                }
            }
        }
    }

    #[test]
    fn entities_have_unique_sorted_ids_and_valid_templates() {
        let w = world();
        let chunk = generate_base_chunk(&w, 0, 0).unwrap();
        let mut ids: Vec<_> = chunk.entities.iter().map(|e| e.id.clone()).collect();
        let sorted = {
            let mut s = ids.clone();
            s.sort();
            s
        };
        assert_eq!(ids, sorted);
        ids.dedup();
        assert_eq!(ids.len(), chunk.entities.len());
        for e in &chunk.entities {
            assert!((1..=15).contains(&e.template));
            assert_eq!(e.id.len(), 32);
        }
    }
}
