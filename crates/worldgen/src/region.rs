//! Region-level coarse watershed and shared border river portals.
use std::cell::RefCell;

use freeworld_world_types::{
    Bounds, Hash32, CHUNK_SIZE, REGION_SIZE, REGION_SIZE_CHUNKS,
};
use freeworld_world_spatial::{chunk_in_region, floor_div, floor_mod, region_min};

use crate::hash::stream_u64;
use crate::geography::macro_height;
use crate::world::World;

pub const GRID: usize = REGION_SIZE_CHUNKS as usize;
pub const CELL_TILES: i32 = REGION_SIZE / REGION_SIZE_CHUNKS;
const RIVER_MIN_ACCUM: u32 = 5;
const LAKE_MIN_ACCUM: u32 = 4;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Portal {
    /// 0 = horizontal edge (z = boundary), 1 = vertical edge (x = boundary)
    pub axis: u8,
    pub x: i32,
    pub z: i32,
    pub height: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegionCell {
    pub height: i32,
    pub water_level: Option<i32>,
    pub river: bool,
    pub lake: bool,
    pub accum: u32,
    pub in_x: i32,
    pub in_z: i32,
    pub out_x: i32,
    pub out_z: i32,
    pub width: i32,
    pub depth: i32,
}

#[derive(Clone, Debug)]
pub struct RegionPlan {
    pub rx: i32,
    pub rz: i32,
    pub cells: Vec<RegionCell>,
    pub portals: Vec<Portal>,
    pub digest: Hash32,
}

fn portal_exists(seed: &[u8; 16], x: i32, z: i32) -> bool {
    stream_u64(seed, "river-portal", x as i64, z as i64, 0) % 6 == 0
}

fn portal_at(world: &World, x: i32, z: i32) -> Option<Portal> {
    if !portal_exists(&world.seed, x, z) {
        return None;
    }
    Some(Portal {
        axis: if x % REGION_SIZE == 0 { 1 } else { 0 },
        x,
        z,
        height: macro_height(
            &world.seed,
            x,
            z,
            world.sea_level,
            world.min_height,
            world.max_height,
        ),
    })
}

fn cell_center(rx: i32, rz: i32, ix: usize, iz: usize) -> (i32, i32) {
    (
        region_min(rx) + ix as i32 * CELL_TILES + CELL_TILES / 2,
        region_min(rz) + iz as i32 * CELL_TILES + CELL_TILES / 2,
    )
}

fn portal_for_boundary(world: &World, rx: i32, rz: i32, ix: usize, iz: usize) -> Vec<Portal> {
    let mut out = Vec::new();
    let base_x = region_min(rx);
    let base_z = region_min(rz);
    let (cx, cz) = cell_center(rx, rz, ix, iz);
    if ix == 0 {
        if let Some(p) = portal_at(world, base_x, cz) {
            out.push(p);
        }
    }
    if ix == GRID - 1 {
        if let Some(p) = portal_at(world, base_x + REGION_SIZE, cz) {
            out.push(p);
        }
    }
    if iz == 0 {
        if let Some(p) = portal_at(world, cx, base_z) {
            out.push(p);
        }
    }
    if iz == GRID - 1 {
        if let Some(p) = portal_at(world, cx, base_z + REGION_SIZE) {
            out.push(p);
        }
    }
    out
}

fn compute_region(world: &World, rx: i32, rz: i32) -> RegionPlan {
    let mut heights = vec![0i32; GRID * GRID];
    let mut portals = Vec::new();
    for iz in 0..GRID {
        for ix in 0..GRID {
            let (cx, cz) = cell_center(rx, rz, ix, iz);
            heights[iz * GRID + ix] = macro_height(
                &world.seed,
                cx,
                cz,
                world.sea_level,
                world.min_height,
                world.max_height,
            );
            portals.extend(portal_for_boundary(world, rx, rz, ix, iz));
        }
    }
    const DIRS: [(i32, i32); 8] = [
        (0, -1),
        (1, -1),
        (1, 0),
        (1, 1),
        (0, 1),
        (-1, 1),
        (-1, 0),
        (-1, -1),
    ];
    let mut receiver: Vec<Option<usize>> = vec![None; GRID * GRID];
    let mut portal_out: Vec<Option<(i32, i32)>> = vec![None; GRID * GRID];
    let mut portal_in: Vec<Option<(i32, i32)>> = vec![None; GRID * GRID];
    for iz in 0..GRID {
        for ix in 0..GRID {
            let i = iz * GRID + ix;
            let h = heights[i];
            let mut best = h;
            for (dx, dz) in DIRS {
                let nx = ix as i32 + dx;
                let nz = iz as i32 + dz;
                if nx < 0 || nz < 0 || nx >= GRID as i32 || nz >= GRID as i32 {
                    continue;
                }
                let ni = nz as usize * GRID + nx as usize;
                let nh = heights[ni];
                if nh < best {
                    best = nh;
                    receiver[i] = Some(ni);
                    portal_out[i] = None;
                }
            }
            for p in portal_for_boundary(world, rx, rz, ix, iz) {
                if p.height < best {
                    best = p.height;
                    receiver[i] = None;
                    portal_out[i] = Some((p.x, p.z));
                }
                if p.height > h {
                    let better = match portal_in[i] {
                        None => true,
                        Some((px, pz)) => {
                            portal_at(world, px, pz).map(|old| p.height > old.height).unwrap_or(true)
                        }
                    };
                    if better {
                        portal_in[i] = Some((p.x, p.z));
                    }
                }
            }
        }
    }
    // Deterministic flow accumulation: higher cells first, tie by cell index.
    let mut order: Vec<usize> = (0..GRID * GRID).collect();
    order.sort_by(|&a, &b| heights[b].cmp(&heights[a]).then(a.cmp(&b)));
    let mut accum: Vec<u32> = (0..GRID * GRID)
        .map(|i| 1 + if portal_in[i].is_some() { 2 } else { 0 })
        .collect();
    for &i in &order {
        if let Some(ri) = receiver[i] {
            accum[ri] = accum[ri].saturating_add(accum[i]);
        }
    }
    let mut cells = Vec::with_capacity(GRID * GRID);
    for iz in 0..GRID {
        for ix in 0..GRID {
            let i = iz * GRID + ix;
            let h = heights[i];
            let (cx, cz) = cell_center(rx, rz, ix, iz);
            let out = match receiver[i] {
                Some(ri) => {
                    let nx = ri % GRID;
                    let nz = ri / GRID;
                    let (x, z) = cell_center(rx, rz, nx, nz);
                    Some((x, z))
                }
                None => portal_out[i],
            };
            let inflow = portal_in[i].or_else(|| {
                let mut best: Option<(u32, usize)> = None;
                for (dx, dz) in DIRS {
                    let nx = ix as i32 - dx;
                    let nz = iz as i32 - dz;
                    if nx < 0 || nz < 0 || nx >= GRID as i32 || nz >= GRID as i32 {
                        continue;
                    }
                    let ni = nz as usize * GRID + nx as usize;
                    if receiver[ni] != Some(i) {
                        continue;
                    }
                    match best {
                        None => best = Some((accum[ni], ni)),
                        Some((ba, bi)) => {
                            if accum[ni] > ba || (accum[ni] == ba && ni < bi) {
                                best = Some((accum[ni], ni));
                            }
                        }
                    }
                }
                best.map(|(_, ni)| {
                    let nx = ni % GRID;
                    let nz = ni / GRID;
                    (cx + (nx as i32 - ix as i32) * CELL_TILES, cz + (nz as i32 - iz as i32) * CELL_TILES)
                })
            });
            let (in_x, in_z) = inflow.unwrap_or((cx, cz));
            let has_out = out.is_some();
            let river = accum[i] >= RIVER_MIN_ACCUM && has_out && h > world.sea_level + 2;
            let lake = !has_out && accum[i] >= LAKE_MIN_ACCUM && h > world.sea_level + 6;
            let water_level = if river || lake {
                Some(h.max(world.sea_level))
            } else {
                None
            };
            let width = if river {
                (2 + accum[i] / 4).clamp(2, 7) as i32
            } else if lake {
                (3 + accum[i] / 2).clamp(3, 12) as i32
            } else {
                0
            };
            let depth = if river {
                (2 + accum[i] / 4).clamp(2, 6) as i32
            } else if lake {
                2
            } else {
                0
            };
            let (out_x, out_z) = out.unwrap_or((cx, cz));
            cells.push(RegionCell {
                height: h,
                water_level,
                river,
                lake,
                accum: accum[i],
                in_x,
                in_z,
                out_x,
                out_z,
                width,
                depth,
            });
        }
    }
    let mut hsh = blake3::Hasher::new();
    hsh.update(b"freeworld/world-storage/1/region\0");
    hsh.update(&rx.to_le_bytes());
    hsh.update(&rz.to_le_bytes());
    for c in &cells {
        hsh.update(&c.height.to_le_bytes());
        hsh.update(&[c.river as u8, c.lake as u8]);
        hsh.update(&c.accum.to_le_bytes());
        hsh.update(&c.in_x.to_le_bytes());
        hsh.update(&c.in_z.to_le_bytes());
        hsh.update(&c.out_x.to_le_bytes());
        hsh.update(&c.out_z.to_le_bytes());
    }
    let mut digest = [0u8; 32];
    digest.copy_from_slice(hsh.finalize().as_bytes());
    RegionPlan {
        rx,
        rz,
        cells,
        portals,
        digest: Hash32(digest),
    }
}

thread_local! {
    static REGION_CACHE: RefCell<Vec<(CacheKey, RegionPlan)>> = const { RefCell::new(Vec::new()) };
}

#[derive(Clone, PartialEq, Eq)]
struct CacheKey {
    rx: i32,
    rz: i32,
    seed: [u8; 16],
    world_id: Hash32,
    epoch: u32,
    bounds: Bounds,
    sea: i32,
    min_h: i32,
    max_h: i32,
}

impl CacheKey {
    fn of(world: &World, rx: i32, rz: i32) -> Self {
        Self {
            rx,
            rz,
            seed: world.seed,
            world_id: world.world_id,
            epoch: world.epoch,
            bounds: world.bounds,
            sea: world.sea_level,
            min_h: world.min_height,
            max_h: world.max_height,
        }
    }
}

/// Deterministic region plan with a small per-thread cache (pure output, cache only avoids recompute).
pub fn generate_region(world: &World, rx: i32, rz: i32) -> RegionPlan {
    with_region_plan(world, rx, rz, |plan| plan.clone())
}

/// Borrow the cached region plan without cloning (pure output; cache only avoids recompute).
pub(crate) fn with_region_plan<R>(world: &World, rx: i32, rz: i32, f: impl FnOnce(&RegionPlan) -> R) -> R {
    let key = CacheKey::of(world, rx, rz);
    REGION_CACHE.with(|c| {
        {
            let cache = c.borrow();
            if let Some((_, plan)) = cache.iter().find(|(k, _)| *k == key) {
                return f(plan);
            }
        }
        let plan = compute_region(world, rx, rz);
        {
            let mut cache = c.borrow_mut();
            if cache.len() >= 8 {
                cache.remove(0);
            }
            cache.push((key, plan));
        }
        let cache = c.borrow();
        f(&cache[cache.len() - 1].1)
    })
}

/// Region plan containing a chunk.
pub fn region_for_chunk(world: &World, cx: i32, cz: i32) -> RegionPlan {
    let rx = floor_div(cx, REGION_SIZE_CHUNKS);
    let rz = floor_div(cz, REGION_SIZE_CHUNKS);
    generate_region(world, rx, rz)
}

/// Portal height at a region boundary, exposed for continuity tests.
pub fn border_portal(world: &World, x: i32, z: i32) -> Option<i32> {
    portal_at(world, x, z).map(|p| p.height)
}

/// Bitmask helper for tests/summary.
pub fn region_summary(plan: &RegionPlan) -> serde_json::Value {
    let river = plan.cells.iter().filter(|c| c.river).count();
    let lakes = plan.cells.iter().filter(|c| c.lake).count();
    serde_json::json!({
        "rx": plan.rx,
        "rz": plan.rz,
        "digest": plan.digest.hex(),
        "riverCells": river,
        "lakeCells": lakes,
        "portals": plan.portals.len(),
        "cellCount": plan.cells.len(),
        "chunkGrid": GRID,
    })
}

pub fn cell_of_tile(x: i32, z: i32) -> (i32, usize, usize) {
    let rx = floor_div(x, REGION_SIZE);
    let lx = floor_mod(x, REGION_SIZE);
    let lz = floor_mod(z, REGION_SIZE);
    (rx, (lx / CELL_TILES) as usize, (lz / CELL_TILES) as usize)
}

pub fn chunk_cell(cx: i32, cz: i32) -> (usize, usize) {
    (chunk_in_region(cx) as usize, chunk_in_region(cz) as usize)
}

/// Distance point to segment squared, all coordinates scaled identically.
pub fn dist_sq_to_segment(px: i64, pz: i64, ax: i64, az: i64, bx: i64, bz: i64) -> i128 {
    let dx = (bx - ax) as i128;
    let dz = (bz - az) as i128;
    let len2 = dx * dx + dz * dz;
    let qx = (px - ax) as i128;
    let qz = (pz - az) as i128;
    if len2 == 0 {
        return qx * qx + qz * qz;
    }
    let mut t = (qx * dx + qz * dz) * 1024 / len2;
    if t < 0 {
        t = 0;
    }
    if t > 1024 {
        t = 1024;
    }
    let cx = dx * t;
    let cz = dz * t;
    let ex = qx * 1024 - cx;
    let ez = qz * 1024 - cz;
    (ex * ex + ez * ez) / (1024 * 1024)
}

pub const _CHUNK_TILES: i32 = CHUNK_SIZE;

#[cfg(test)]
mod tests {
    use super::*;
    use freeworld_world_types::Hash32;

    fn world() -> World {
        World::new(Hash32([7u8; 32]), 1, [9u8; 16])
    }

    #[test]
    fn region_is_deterministic_and_has_water_or_land() {
        let w = world();
        let a = generate_region(&w, 0, 0);
        let b = compute_region(&w, 0, 0);
        assert_eq!(a.digest, b.digest);
        assert_eq!(a.cells.len(), GRID * GRID);
        assert!(a.cells.iter().any(|c| c.water_level.is_some()));
    }

    #[test]
    fn portal_is_shared_between_neighboring_regions() {
        let w = world();
        let left = generate_region(&w, 0, 0);
        let right = generate_region(&w, 1, 0);
        let left_edge: Vec<_> = left
            .portals
            .iter()
            .filter(|p| p.axis == 1 && p.x == REGION_SIZE)
            .collect();
        let right_edge: Vec<_> = right
            .portals
            .iter()
            .filter(|p| p.axis == 1 && p.x == REGION_SIZE)
            .collect();
        assert_eq!(left_edge.len(), right_edge.len());
        for (a, b) in left_edge.iter().zip(right_edge.iter()) {
            assert_eq!(a.x, b.x);
            assert_eq!(a.z, b.z);
            assert_eq!(a.height, b.height);
        }
    }
}
