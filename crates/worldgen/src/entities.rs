//! Deterministic settlements and vegetation descriptors for a base chunk.
use freeworld_world_types::{
    hash_domain, CHUNK_SIZE, MAX_TEMPLATE_ID, NO_WATER,
};

use freeworld_world_spatial::{halo_index, halo_index as hi};

use crate::hash::{stream_u64, unit32};
use crate::geography::{
    biome_for, BIOME_COASTAL, BIOME_DESERT, BIOME_FOREST, BIOME_MOUNTAIN, BIOME_PLAINS,
    BIOME_SNOW, BIOME_WETLAND,
};
use crate::terrain::{base_height_raw, sample_base_height, sample_tile};
use crate::world::World;

pub const TEMPLATE_HALL: u16 = 1;
pub const TEMPLATE_HOUSE: u16 = 2;
pub const TEMPLATE_MILL: u16 = 3;
pub const TEMPLATE_WELL: u16 = 4;
pub const TEMPLATE_PINE: u16 = 5;
pub const TEMPLATE_BROADLEAF: u16 = 6;
pub const TEMPLATE_CACTUS: u16 = 7;
pub const TEMPLATE_ROCK: u16 = 8;
pub const TEMPLATE_REED: u16 = 9;
/// Gameplay surface-resource layer (not part of the frozen `chunk` entity goldens
/// or Strata's nine-template scenic catalog).
pub const SURFACE_CRYSTAL: u16 = 10;

const ANCHOR_CELL: i32 = 256;
const BUILDINGS: [(u16, i32, i32, i32); 5] = [
    (TEMPLATE_HALL, 5, 0, 0),
    (TEMPLATE_HOUSE, 3, 9, 0),
    (TEMPLATE_MILL, 4, 0, 9),
    (TEMPLATE_HOUSE, 3, -9, 0),
    (TEMPLATE_WELL, 2, 0, -6),
];

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct EntityDescriptor {
    /// Lowercase hex of 16-byte stable entity ID.
    pub id: String,
    pub template: u16,
    /// Position/rotation/scale are integer quantized; x/z/y are in 1/8 tile units.
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub rot: u16,
    /// 1024 = 1.0 scale.
    pub scale: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Settlement {
    ax: i32,
    az: i32,
    x: i32,
    z: i32,
    rank: u64,
}

fn floor_div(a: i32, b: i32) -> i32 {
    freeworld_world_spatial::floor_div(a, b)
}

fn exact_height(world: &World, x: i32, z: i32) -> i32 {
    if !world.bounds.contains(x, z) {
        return world.sea_level;
    }
    base_height_raw(world, x, z)
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct SettlementKey {
    seed: [u8; 16],
    min_x: i32,
    max_x: i32,
    min_z: i32,
    max_z: i32,
    sea_level: i32,
    min_height: i32,
    max_height: i32,
    ax: i32,
    az: i32,
}

fn settlement_candidate(world: &World, ax: i32, az: i32) -> Option<Settlement> {
    let key = SettlementKey {
        seed: world.seed,
        min_x: world.bounds.min_x,
        max_x: world.bounds.max_x,
        min_z: world.bounds.min_z,
        max_z: world.bounds.max_z,
        sea_level: world.sea_level,
        min_height: world.min_height,
        max_height: world.max_height,
        ax,
        az,
    };
    thread_local! {
        static SETTLEMENT_CACHE: std::cell::RefCell<Vec<(SettlementKey, Option<Settlement>)>> =
            const { std::cell::RefCell::new(Vec::new()) };
    }
    if let Some(hit) = SETTLEMENT_CACHE.with(|c| {
        c.borrow()
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| *v)
    }) {
        return hit;
    }
    let value = settlement_candidate_uncached(world, ax, az);
    SETTLEMENT_CACHE.with(|c| {
        let mut cache = c.borrow_mut();
        if cache.len() >= 256 {
            cache.remove(0);
        }
        cache.push((key, value));
    });
    value
}

fn settlement_candidate_uncached(world: &World, ax: i32, az: i32) -> Option<Settlement> {
    let ox = unit32(&world.seed, "settlement/x", ax as i64, az as i64, 0) % 128;
    let oz = unit32(&world.seed, "settlement/z", ax as i64, az as i64, 0) % 128;
    let x = ax * ANCHOR_CELL + 64 + ox as i32;
    let z = az * ANCHOR_CELL + 64 + oz as i32;
    if !world.bounds.contains(x, z) {
        return None;
    }
    let h = exact_height(world, x, z);
    if h <= world.sea_level + 8 || h > world.sea_level + 340 {
        return None;
    }
    let slope = (exact_height(world, x + 6, z) - h).abs()
        + (exact_height(world, x - 6, z) - h).abs()
        + (exact_height(world, x, z + 6) - h).abs()
        + (exact_height(world, x, z - 6) - h).abs();
    if slope > 90 {
        return None;
    }
    let m = crate::terrain::macro_at(world, x, z);
    let biome = biome_for(m, h, slope, world.sea_level);
    if !matches!(
        biome,
        BIOME_PLAINS | BIOME_FOREST | BIOME_WETLAND | BIOME_DESERT | BIOME_COASTAL
    ) {
        return None;
    }
    let near_water = [(-96, 0), (96, 0), (0, -96), (0, 96)].iter().any(|(dx, dz)| {
        let nx = x + dx;
        let nz = z + dz;
        world.bounds.contains(nx, nz) && exact_height(world, nx, nz) <= world.sea_level + 2
    });
    let prio = stream_u64(&world.seed, "settlement/priority", ax as i64, az as i64, 0);
    let rank = if near_water {
        (1u64 << 63) | (prio >> 1)
    } else {
        prio >> 1
    };
    Some(Settlement {
        ax,
        az,
        x,
        z,
        rank,
    })
}

fn better(a: &Settlement, b: &Settlement) -> bool {
    a.rank > b.rank || (a.rank == b.rank && (a.ax, a.az) < (b.ax, b.az))
}

fn winning_settlement(world: &World, ax: i32, az: i32) -> Option<Settlement> {
    let own = settlement_candidate(world, ax, az)?;
    let mut best = own;
    for dz in -1..=1 {
        for dx in -1..=1 {
            if dx == 0 && dz == 0 {
                continue;
            }
            if let Some(other) = settlement_candidate(world, ax + dx, az + dz) {
                if better(&other, &best) {
                    best = other;
                }
            }
        }
    }
    if best.ax == ax && best.az == az {
        Some(best)
    } else {
        None
    }
}

fn entity_id(world: &World, template: u16, ax: i64, az: i64, index: u32, salt: u32) -> String {
    let usec = world.epoch.to_le_bytes();
    let t = template.to_le_bytes();
    let axb = ax.to_le_bytes();
    let azb = az.to_le_bytes();
    let ib = index.to_le_bytes();
    let sb = salt.to_le_bytes();
    let h = hash_domain(
        "freeworld/world-storage/1/entity-id",
        &[&world.world_id.0, &usec, &t, &axb, &azb, &ib, &sb],
    );
    h.hex()[..32].to_string()
}

fn veg_id(world: &World, template: u16, x: i32, z: i32) -> String {
    let usec = world.epoch.to_le_bytes();
    let t = template.to_le_bytes();
    let xb = x.to_le_bytes();
    let zb = z.to_le_bytes();
    let h = hash_domain(
        "freeworld/world-storage/1/vegetation-id",
        &[&world.world_id.0, &usec, &t, &xb, &zb],
    );
    h.hex()[..32].to_string()
}

fn valid_template(t: u16) -> bool {
    (1..=MAX_TEMPLATE_ID).contains(&t)
}

fn vegetation_for(
    world: &World,
    gx: i32,
    gz: i32,
    h: i32,
    slope: i32,
) -> Option<(u16, u16, u16)> {
    let m = crate::terrain::macro_at(world, gx, gz);
    let biome = biome_for(m, h, slope, world.sea_level);
    let roll = unit32(&world.seed, "vegetation/roll", gx as i64, gz as i64, 0) % 1000;
    let (template, threshold) = match biome {
        BIOME_FOREST => {
            if roll < 130 {
                if roll % 2 == 0 {
                    (TEMPLATE_PINE, 130)
                } else {
                    (TEMPLATE_BROADLEAF, 130)
                }
            } else {
                return None;
            }
        }
        BIOME_PLAINS => {
            if roll < 24 {
                (TEMPLATE_BROADLEAF, 24)
            } else {
                return None;
            }
        }
        BIOME_WETLAND => {
            if roll < 90 {
                (TEMPLATE_BROADLEAF, 90)
            } else {
                return None;
            }
        }
        BIOME_DESERT => {
            if roll < 12 {
                (TEMPLATE_CACTUS, 12)
            } else {
                return None;
            }
        }
        BIOME_COASTAL => {
            if roll < 8 {
                (TEMPLATE_REED, 8)
            } else {
                return None;
            }
        }
        BIOME_MOUNTAIN => {
            if roll < 16 {
                (TEMPLATE_ROCK, 16)
            } else {
                return None;
            }
        }
        BIOME_SNOW => {
            if roll < 18 {
                (TEMPLATE_PINE, 18)
            } else {
                return None;
            }
        }
        _ => return None,
    };
    if roll >= threshold || !valid_template(template) {
        return None;
    }
    let rot = (unit32(&world.seed, "vegetation/rot", gx as i64, gz as i64, 0) & 0xffff) as u16;
    let scale = 768 + (unit32(&world.seed, "vegetation/scale", gx as i64, gz as i64, 0) % 512)
        as u16;
    Some((template, rot, scale))
}

fn structure_blocks(world: &World, x: i32, z: i32) -> bool {
    let cx = floor_div(x, CHUNK_SIZE);
    let cz = floor_div(z, CHUNK_SIZE);
    let min_x = cx * CHUNK_SIZE;
    let max_x = min_x + CHUNK_SIZE - 1;
    let min_z = cz * CHUNK_SIZE;
    let max_z = min_z + CHUNK_SIZE - 1;
    let ax0 = floor_div(min_x - 16, ANCHOR_CELL);
    let ax1 = floor_div(max_x + 16, ANCHOR_CELL);
    let az0 = floor_div(min_z - 16, ANCHOR_CELL);
    let az1 = floor_div(max_z + 16, ANCHOR_CELL);
    for az in az0..=az1 {
        for ax in ax0..=ax1 {
            let Some(win) = winning_settlement(world, ax, az) else {
                continue;
            };
            for (_, radius, dx, dz) in BUILDINGS {
                let bx = win.x + dx;
                let bz = win.z + dz;
                if bx + radius < min_x
                    || bx - radius > max_x
                    || bz + radius < min_z
                    || bz - radius > max_z
                    || !world.bounds.contains(bx, bz)
                {
                    continue;
                }
                if (x - bx).abs() <= radius + 1 && (z - bz).abs() <= radius + 1 {
                    return true;
                }
            }
        }
    }
    false
}

/// Whether a generated settlement building occupies the tile (blocks vegetation and building).
pub fn structure_at(world: &World, x: i32, z: i32) -> bool {
    world.bounds.contains(x, z) && structure_blocks(world, x, z)
}

/// One generated entity at an exact global tile, using the same rule as chunk generation.
pub fn entity_at(world: &World, x: i32, z: i32) -> Option<EntityDescriptor> {
    if !world.bounds.contains(x, z) {
        return None;
    }
    let h = sample_base_height(world, x, z);
    if h <= world.sea_level + 2 {
        return None;
    }
    let hx = sample_base_height(world, x + 1, z);
    let hz = sample_base_height(world, x, z + 1);
    let slope = (hx - h).abs() + (hz - h).abs();
    let (template, rot, scale) = vegetation_for(world, x, z, h, slope)?;
    if structure_blocks(world, x, z) {
        return None;
    }
    Some(EntityDescriptor {
        id: veg_id(world, template, x, z),
        template,
        x: x * 8,
        y: h,
        z: z * 8,
        rot,
        scale,
    })
}

fn surface_candidate(seed: &[u8; 16], x: i32, z: i32) -> Option<u16> {
    if unit32(seed, "surface/rock", x as i64, z as i64, 0) % 128 == 0 {
        return Some(TEMPLATE_ROCK);
    }
    if unit32(seed, "surface/crystal", x as i64, z as i64, 0) % 2048 == 0 {
        return Some(SURFACE_CRYSTAL);
    }
    None
}

fn surface_id(world: &World, template: u16, x: i32, z: i32) -> String {
    let usec = world.epoch.to_le_bytes();
    let t = template.to_le_bytes();
    let xb = x.to_le_bytes();
    let zb = z.to_le_bytes();
    let h = hash_domain(
        "freeworld/world-storage/1/surface-entity-id",
        &[&world.world_id.0, &usec, &t, &xb, &zb],
    );
    h.hex()[..32].to_string()
}

/// Deterministic gameplay surface resource (stone boulder or crystal) on dry,
/// unoccupied canonical land. Separate from `fw-geography-1` scenic entities so
/// existing world goldens stay frozen.
pub fn surface_entity_at(world: &World, x: i32, z: i32) -> Option<EntityDescriptor> {
    if !world.bounds.contains(x, z) {
        return None;
    }
    let template = surface_candidate(&world.seed, x, z)?;
    let (h, water) = sample_tile(world, x, z);
    if water.is_some() || h <= world.sea_level + 2 {
        return None;
    }
    if structure_blocks(world, x, z) || entity_at(world, x, z).is_some() {
        return None;
    }
    let rot = (unit32(&world.seed, "surface/rot", x as i64, z as i64, 0) & 0xffff) as u16;
    let scale =
        900 + (unit32(&world.seed, "surface/scale", x as i64, z as i64, 0) % 200) as u16;
    Some(EntityDescriptor {
        id: surface_id(world, template, x, z),
        template,
        x: x * 8,
        y: h,
        z: z * 8,
        rot,
        scale,
    })
}

/// Surface resources whose tile belongs to chunk `(cx, cz)`.
pub fn surface_resources_in_chunk(world: &World, cx: i32, cz: i32) -> Vec<EntityDescriptor> {
    let mut out = Vec::new();
    let min_x = cx * CHUNK_SIZE;
    let min_z = cz * CHUNK_SIZE;
    for lz in 0..CHUNK_SIZE {
        for lx in 0..CHUNK_SIZE {
            let x = min_x + lx;
            let z = min_z + lz;
            if surface_candidate(&world.seed, x, z).is_none() {
                continue;
            }
            if let Some(e) = surface_entity_at(world, x, z) {
                out.push(e);
            }
        }
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// Generate base entities owned by or intersecting chunk `(cx, cz)`.
pub fn generate_entities(
    world: &World,
    cx: i32,
    cz: i32,
    heights: &[i32],
) -> Vec<EntityDescriptor> {
    let _ = NO_WATER;
    let min_x = cx * CHUNK_SIZE;
    let max_x = min_x + CHUNK_SIZE - 1;
    let min_z = cz * CHUNK_SIZE;
    let max_z = min_z + CHUNK_SIZE - 1;
    let mut entities: Vec<EntityDescriptor> = Vec::new();
    let mut blockers: Vec<(i32, i32, i32)> = Vec::new();

    // Winning settlements within a 16-tile halo around the chunk.
    let ax0 = floor_div(min_x - 16, ANCHOR_CELL);
    let ax1 = floor_div(max_x + 16, ANCHOR_CELL);
    let az0 = floor_div(min_z - 16, ANCHOR_CELL);
    let az1 = floor_div(max_z + 16, ANCHOR_CELL);
    for az in az0..=az1 {
        for ax in ax0..=ax1 {
            let Some(win) = winning_settlement(world, ax, az) else {
                continue;
            };
            for (idx, (template, radius, dx, dz)) in BUILDINGS.iter().enumerate() {
                if !valid_template(*template) {
                    continue;
                }
                let bx = win.x + dx;
                let bz = win.z + dz;
                if bx + radius < min_x
                    || bx - radius > max_x
                    || bz + radius < min_z
                    || bz - radius > max_z
                {
                    continue;
                }
                if !world.bounds.contains(bx, bz) {
                    continue;
                }
                let y = sample_base_height(world, bx, bz);
                let id = entity_id(world, *template, ax as i64, az as i64, idx as u32, 0);
                entities.push(EntityDescriptor {
                    id,
                    template: *template,
                    x: bx * 8,
                    y,
                    z: bz * 8,
                    rot: ((idx % 4) as u16) * 16384,
                    scale: 1024,
                });
                blockers.push((bx, bz, *radius));
            }
        }
    }

    // Vegetation/resources on each cell of the chunk.
    for lz in 0..CHUNK_SIZE {
        for lx in 0..CHUNK_SIZE {
            let gx = min_x + lx;
            let gz = min_z + lz;
            if !world.bounds.contains(gx, gz) {
                continue;
            }
            let h = heights[hi(lx, lz)];
            if h <= world.sea_level + 2 {
                continue;
            }
            let blocked = blockers
                .iter()
                .any(|(bx, bz, r)| (gx - bx).abs() <= r + 1 && (gz - bz).abs() <= r + 1);
            if blocked {
                continue;
            }
            let hx = heights[halo_index(lx + 1, lz)];
            let hz = heights[halo_index(lx, lz + 1)];
            let slope = (hx - h).abs() + (hz - h).abs();
            let Some((template, rot, scale)) = vegetation_for(world, gx, gz, h, slope) else {
                continue;
            };
            entities.push(EntityDescriptor {
                id: veg_id(world, template, gx, gz),
                template,
                x: gx * 8,
                y: h,
                z: gz * 8,
                rot,
                scale,
            });
        }
    }
    entities.sort_by(|a, b| a.id.cmp(&b.id));
    entities
}
