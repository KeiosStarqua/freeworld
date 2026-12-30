//! Chunk/tile terrain sampling on top of macro geography + region hydrology.
use freeworld_world_spatial::{chunk_in_region, chunk_of, floor_div, region_min};

use crate::geography::{biome_for, macro_height, material_for, sample_macro, MacroSample};
use crate::region::{dist_sq_to_segment, with_region_plan, RegionPlan};
use crate::world::World;

pub fn base_height_raw(world: &World, x: i32, z: i32) -> i32 {
    macro_height(
        &world.seed,
        x,
        z,
        world.sea_level,
        world.min_height,
        world.max_height,
    )
}

fn cell_center(world: &World, rx: i32, rz: i32, ix: usize, iz: usize) -> (i32, i32) {
    let _ = world;
    (
        region_min(rx) + ix as i32 * 32 + 16,
        region_min(rz) + iz as i32 * 32 + 16,
    )
}

fn carve_with_plan(
    world: &World,
    plan: &RegionPlan,
    x: i32,
    z: i32,
    base_h: i32,
) -> (i32, Option<i32>) {
    let cx = chunk_of(x);
    let cz = chunk_of(z);
    let ix = chunk_in_region(cx) as usize;
    let iz = chunk_in_region(cz) as usize;
    let cell = &plan.cells[iz * 32 + ix];
    let mut h = base_h;
    let mut water: Option<i32> = None;
    if cell.river {
        let scale = 16i64;
        let d2 = dist_sq_to_segment(
            x as i64 * scale,
            z as i64 * scale,
            cell.in_x as i64 * scale,
            cell.in_z as i64 * scale,
            cell.out_x as i64 * scale,
            cell.out_z as i64 * scale,
        );
        let r = cell.width as i128 * scale as i128;
        if d2 <= r * r {
            let level = cell.water_level.unwrap_or(base_h).max(world.sea_level);
            let bed = level - cell.depth;
            if h > bed {
                h = bed;
            }
            water = Some(level);
        }
    }
    if cell.lake {
        let (ccx, ccz) = cell_center(world, plan.rx, plan.rz, ix, iz);
        let dx = (x - ccx) as i64;
        let dz = (z - ccz) as i64;
        let r = cell.width as i64;
        if dx * dx + dz * dz <= r * r {
            let level = cell.water_level.unwrap_or(base_h).max(world.sea_level);
            let bed = level - cell.depth;
            if h > bed {
                h = bed;
            }
            water = Some(level);
        }
    }
    if h < world.sea_level {
        water = Some(world.sea_level);
    }
    (world.clamp_height(h), water)
}

/// Authoritative base height at global tile coordinate (eighth-tile units).
#[cfg(not(terrace_profile))]
pub fn sample_base_height(world: &World, x: i32, z: i32) -> i32 {
    if !world.bounds.contains(x, z) {
        return world.sea_level;
    }
    let base = base_height_raw(world, x, z);
    let rx = floor_div(x, 1024);
    let rz = floor_div(z, 1024);
    with_region_plan(world, rx, rz, |plan| carve_with_plan(world, plan, x, z, base).0)
}

/// Authoritative base height at global tile coordinate (eighth-tile units).
#[cfg(terrace_profile)]
pub fn sample_base_height(world: &World, x: i32, z: i32) -> i32 {
    sample_tile(world, x, z).0
}

/// Height plus optional water surface for a global tile coordinate.
#[cfg(not(terrace_profile))]
pub fn sample_tile(world: &World, x: i32, z: i32) -> (i32, Option<i32>) {
    if !world.bounds.contains(x, z) {
        return (world.sea_level, Some(world.sea_level));
    }
    let base = base_height_raw(world, x, z);
    let rx = floor_div(x, 1024);
    let rz = floor_div(z, 1024);
    with_region_plan(world, rx, rz, |plan| carve_with_plan(world, plan, x, z, base))
}

/// Height plus optional water surface for a global tile coordinate.
#[cfg(terrace_profile)]
pub fn sample_tile(world: &World, x: i32, z: i32) -> (i32, Option<i32>) {
    if !world.bounds.contains(x, z) {
        return (world.sea_level, Some(world.sea_level));
    }
    let base = base_height_raw(world, x, z);
    let rx = floor_div(x, 1024);
    let rz = floor_div(z, 1024);
    let (height, water) =
        with_region_plan(world, rx, rz, |plan| carve_with_plan(world, plan, x, z, base));
    if water.is_none() && world.terrain_profile == crate::terrace::TERRAIN_PROFILE_STRATA_TERRACE_1 {
        (crate::terrace::quantize_height(world, height), water)
    } else {
        (height, water)
    }
}

pub fn macro_at(world: &World, x: i32, z: i32) -> MacroSample {
    sample_macro(&world.seed, x, z)
}

pub fn biome_material(world: &World, x: i32, z: i32, h: i32, slope: i32) -> (u8, u8) {
    let m = sample_macro(&world.seed, x, z);
    let b = biome_for(m, h, slope, world.sea_level);
    let mat = material_for(b, h, slope, world.sea_level);
    (b, mat)
}
