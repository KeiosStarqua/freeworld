//! Canonical WSv1 terrain/resource queries shared by the browser engine and the
//! Freenet game contract. The fixed shared default world seed keeps gameplay in
//! step with the rendered `fw-geography-1` chunks; legacy v1 domains keep their
//! own finite terrain in `terrain.rs`.
use freeworld_world_types::{hash_domain, Bounds};
use freeworld_worldgen::entities::{
    entity_at, structure_at, surface_entity_at, surface_resources_in_chunk,
};
use freeworld_worldgen::sites::{
    self, SiteDescriptor, WildlifeDescriptor,
};
use freeworld_worldgen::terrain::sample_tile;
use freeworld_worldgen::world::World;
use std::cell::RefCell;
use std::collections::HashMap;

/// Pinned default shared-world epoch (rules change migration, ADR 0018).
pub const DEFAULT_EPOCH: u32 = 4;
/// Pinned default shared-world seed (`packages/world-storage/src/ids.ts`).
pub const DEFAULT_SEED: [u8; 16] = [
    0xd5, 0x6b, 0x7d, 0xaf, 0x01, 0xec, 0x5e, 0x1b, 0x58, 0x88, 0x78, 0x36, 0x2a, 0x2c, 0xc4, 0x7c,
];

/// Resource codes match the legacy engine ABI: 1 pine, 2 stone, 3 flax/fiber,
/// 4 crystal, 5 oak/broadleaf.
pub const RESOURCE_PINE: u8 = 1;
pub const RESOURCE_STONE: u8 = 2;
pub const RESOURCE_FIBER: u8 = 3;
pub const RESOURCE_CRYSTAL: u8 = 4;
pub const RESOURCE_BROADLEAF: u8 = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TileRule {
    /// Height in eighth-tile units (same units as the streamed chunk heights).
    pub height: i32,
    pub water: bool,
    pub resource: u8,
    /// A generated settlement building occupies this tile.
    pub structure: bool,
}

fn default_world() -> World {
    let owner = hash_domain("freeworld/world-storage/1/default-owner", &[]);
    let nonce = hash_domain("freeworld/world-storage/1/default-nonce", &[]);
    let world_id = freeworld_world_types::world_id(owner.as_bytes(), nonce.as_bytes());
    World::new(world_id, DEFAULT_EPOCH, DEFAULT_SEED)
}

#[cfg(terrace_profile)]
fn default_world_profile(terrain_profile: u8) -> World {
    let mut world = default_world();
    world.terrain_profile = terrain_profile;
    world
}

pub fn in_bounds(x: i32, z: i32) -> bool {
    Bounds::default().contains(x, z)
}

fn template_resource(template: u16) -> u8 {
    match template {
        5 => RESOURCE_PINE,
        6 => RESOURCE_BROADLEAF,
        7 | 9 => RESOURCE_FIBER,
        8 => RESOURCE_STONE,
        10 => RESOURCE_CRYSTAL,
        _ => 0,
    }
}

/// Surface gameplay resources in chunk `(cx, cz)` (stone boulders and crystals).
pub fn chunk_resources(cx: i32, cz: i32) -> Vec<(String, u16, i32, i32, u8)> {
    if !freeworld_world_spatial::valid_chunk(freeworld_world_spatial::ChunkCoord { cx, cz }) {
        return Vec::new();
    }
    surface_resources_in_chunk(&default_world(), cx, cz)
        .into_iter()
        .map(|e| {
            (
                e.id,
                e.template,
                e.x / 8,
                e.z / 8,
                template_resource(e.template),
            )
        })
        .collect()
}

/// Canonical POI descriptors within `radius` tiles of `(x, z)` (nearest first).
pub fn sites_near(x: i32, z: i32, radius: i32) -> Vec<SiteDescriptor> {
    if !in_bounds(x, z) {
        return Vec::new();
    }
    sites::sites_near(&default_world(), x, z, radius)
}

/// Canonical site whose footprint contains `(x, z)`.
pub fn site_at(x: i32, z: i32) -> Option<SiteDescriptor> {
    if !in_bounds(x, z) {
        return None;
    }
    sites::site_at(&default_world(), x, z)
}

/// Canonical wildlife anchors owned by chunk `(cx, cz)`.
pub fn wildlife_in_chunk(cx: i32, cz: i32) -> Vec<WildlifeDescriptor> {
    if !freeworld_world_spatial::valid_chunk(freeworld_world_spatial::ChunkCoord { cx, cz }) {
        return Vec::new();
    }
    sites::wildlife_in_chunk(&default_world(), cx, cz)
}

/// Canonical wildlife anchored exactly at tile `(x, z)`.
pub fn wildlife_at(x: i32, z: i32) -> Option<WildlifeDescriptor> {
    if !in_bounds(x, z) {
        return None;
    }
    sites::wildlife_at(&default_world(), x, z)
}

pub fn tile_rule(x: i32, z: i32) -> TileRule {
    if !in_bounds(x, z) {
        return TileRule {
            height: 0,
            water: true,
            resource: 0,
            structure: false,
        };
    }
    thread_local! {
        static CACHE: RefCell<HashMap<(i32, i32), TileRule>> = RefCell::new(HashMap::new());
    }
    if let Some(hit) = CACHE.with(|c| c.borrow().get(&(x, z)).copied()) {
        return hit;
    }
    let world = default_world();
    let (height, water) = sample_tile(&world, x, z);
    let mut resource = 0u8;
    if let Some(e) = entity_at(&world, x, z) {
        resource = template_resource(e.template);
    } else if let Some(e) = surface_entity_at(&world, x, z) {
        resource = template_resource(e.template);
    }
    let rule = TileRule {
        height,
        water: water.is_some(),
        resource,
        structure: structure_at(&world, x, z),
    };
    CACHE.with(|c| {
        let mut cache = c.borrow_mut();
        if cache.len() >= 8192 {
            cache.clear();
        }
        cache.insert((x, z), rule);
    });
    rule
}

#[cfg(terrace_profile)]
pub fn chunk_resources_profile(
    terrain_profile: u8,
    cx: i32,
    cz: i32,
) -> Vec<(String, u16, i32, i32, u8)> {
    if !freeworld_world_spatial::valid_chunk(freeworld_world_spatial::ChunkCoord { cx, cz }) {
        return Vec::new();
    }
    let world = default_world_profile(terrain_profile);
    surface_resources_in_chunk(&world, cx, cz)
        .into_iter()
        .map(|e| {
            (
                e.id,
                e.template,
                e.x / 8,
                e.z / 8,
                template_resource(e.template),
            )
        })
        .collect()
}

#[cfg(terrace_profile)]
pub fn sites_near_profile(
    terrain_profile: u8,
    x: i32,
    z: i32,
    radius: i32,
) -> Vec<SiteDescriptor> {
    if !in_bounds(x, z) {
        return Vec::new();
    }
    sites::sites_near(&default_world_profile(terrain_profile), x, z, radius)
}

#[cfg(terrace_profile)]
pub fn site_at_profile(terrain_profile: u8, x: i32, z: i32) -> Option<SiteDescriptor> {
    if !in_bounds(x, z) {
        return None;
    }
    sites::site_at(&default_world_profile(terrain_profile), x, z)
}

#[cfg(terrace_profile)]
pub fn wildlife_in_chunk_profile(
    terrain_profile: u8,
    cx: i32,
    cz: i32,
) -> Vec<WildlifeDescriptor> {
    if !freeworld_world_spatial::valid_chunk(freeworld_world_spatial::ChunkCoord { cx, cz }) {
        return Vec::new();
    }
    sites::wildlife_in_chunk(&default_world_profile(terrain_profile), cx, cz)
}

#[cfg(terrace_profile)]
pub fn wildlife_at_profile(
    terrain_profile: u8,
    x: i32,
    z: i32,
) -> Option<WildlifeDescriptor> {
    if !in_bounds(x, z) {
        return None;
    }
    sites::wildlife_at(&default_world_profile(terrain_profile), x, z)
}

#[cfg(terrace_profile)]
pub fn tile_rule_profile(terrain_profile: u8, x: i32, z: i32) -> TileRule {
    if !in_bounds(x, z) {
        return TileRule {
            height: 0,
            water: true,
            resource: 0,
            structure: false,
        };
    }
    thread_local! {
        static CACHE: RefCell<HashMap<(u8, i32, i32), TileRule>> =
            RefCell::new(HashMap::new());
    }
    if let Some(hit) = CACHE.with(|c| c.borrow().get(&(terrain_profile, x, z)).copied()) {
        return hit;
    }
    let world = default_world_profile(terrain_profile);
    let (height, water) = sample_tile(&world, x, z);
    let mut resource = 0u8;
    if let Some(e) = entity_at(&world, x, z) {
        resource = template_resource(e.template);
    } else if let Some(e) = surface_entity_at(&world, x, z) {
        resource = template_resource(e.template);
    }
    let rule = TileRule {
        height,
        water: water.is_some(),
        resource,
        structure: structure_at(&world, x, z),
    };
    CACHE.with(|c| {
        let mut cache = c.borrow_mut();
        if cache.len() >= 8192 {
            cache.clear();
        }
        cache.insert((terrain_profile, x, z), rule);
    });
    rule
}

#[cfg(test)]
mod tests {
    use super::*;
    use freeworld_worldgen::chunk::generate_base_chunk;

    #[test]
    fn default_world_matches_shared_ids() {
        let world = default_world();
        assert_eq!(world.seed, DEFAULT_SEED);
        assert_eq!(world.epoch, DEFAULT_EPOCH);
        assert_eq!(world.bounds, Bounds::default());
        assert_eq!(
            world.world_id.hex(),
            "9bce1b77a739275f0635d5f7da7221dc911adb1ac56f7e8aa45d9d87cf0a60af"
        );
    }

    #[test]
    fn tile_rule_matches_canonical_chunk_entities_and_surface_resources() {
        let world = default_world();
        let chunk = generate_base_chunk(&world, 0, 0).unwrap();
        let mut by_tile = std::collections::BTreeMap::new();
        for e in &chunk.entities {
            if e.template >= 5 {
                by_tile.insert((e.x / 8, e.z / 8), template_resource(e.template));
            }
        }
        for e in surface_resources_in_chunk(&world, 0, 0) {
            by_tile.insert((e.x / 8, e.z / 8), template_resource(e.template));
        }
        for lx in 0..32 {
            for lz in 0..32 {
                let x = lx;
                let z = lz;
                let expected = by_tile.get(&(x, z)).copied().unwrap_or(0);
                let got = tile_rule(x, z);
                assert_eq!(got.resource, expected, "tile {x},{z}");
                assert_eq!(got.height, chunk.heights[(lz * 33 + lx) as usize]);
                let wet = chunk.water[(lz * 32 + lx) as usize] != freeworld_world_types::NO_WATER;
                assert_eq!(got.water, wet, "water {x},{z}");
            }
        }
    }

    #[test]
    fn far_coordinates_resolve_and_starter_has_wood_and_stone() {
        let a = tile_rule(73, 0);
        assert_eq!(a, tile_rule(73, 0));
        assert!(in_bounds(-500_000, 500_000));
        let (mut wood, mut stone, mut crystal) = (0, 0, 0);
        for x in -40..=40 {
            for z in -40..=40 {
                match tile_rule(x, z).resource {
                    RESOURCE_PINE | RESOURCE_BROADLEAF => wood += 1,
                    RESOURCE_STONE => stone += 1,
                    RESOURCE_CRYSTAL => crystal += 1,
                    _ => {}
                }
            }
        }
        assert!(wood > 0, "starter wood");
        assert!(stone > 0, "starter stone");
        assert!(crystal > 0, "starter crystal");
    }

    #[test]
    #[cfg(terrace_profile)]
    fn terrace_profile_matches_generator_and_does_not_change_ws1() {
        use freeworld_worldgen::terrace::TERRAIN_PROFILE_STRATA_TERRACE_1;
        let plain = default_world();
        let stepped = default_world_profile(TERRAIN_PROFILE_STRATA_TERRACE_1);
        let plain_chunk = generate_base_chunk(&plain, 0, 0).unwrap();
        let stepped_chunk = generate_base_chunk(&stepped, 0, 0).unwrap();
        assert_eq!(plain_chunk.water, stepped_chunk.water);
        let mut changed = 0;
        for lz in 0..32usize {
            for lx in 0..32usize {
                let got = tile_rule_profile(
                    TERRAIN_PROFILE_STRATA_TERRACE_1,
                    lx as i32,
                    lz as i32,
                );
                assert_eq!(got.height, stepped_chunk.heights[lz * 33 + lx]);
                let wet = stepped_chunk.water[lz * 32 + lx] != freeworld_world_types::NO_WATER;
                assert_eq!(got.water, wet);
                if got.height != plain_chunk.heights[lz * 33 + lx] {
                    changed += 1;
                }
            }
        }
        assert!(changed > 0);
        assert_eq!(tile_rule(2, 7).height, 9);
        assert_eq!(
            tile_rule_profile(TERRAIN_PROFILE_STRATA_TERRACE_1, 2, 7).height,
            8
        );
    }
}
