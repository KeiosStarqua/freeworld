//! Deterministic spatial addressing with floor division for negative coordinates.
use freeworld_world_types::{valid_coord, CHUNK_SIZE, REGION_SIZE, REGION_SIZE_CHUNKS};

pub fn floor_div(a: i32, b: i32) -> i32 {
    let q = a / b;
    if a % b != 0 && ((a < 0) != (b < 0)) {
        q - 1
    } else {
        q
    }
}

pub fn floor_mod(a: i32, b: i32) -> i32 {
    a - floor_div(a, b) * b
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ChunkCoord {
    pub cx: i32,
    pub cz: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct RegionCoord {
    pub rx: i32,
    pub rz: i32,
}

/// Returns (chunk, local 0..32). x=-1 => chunk -1, local 31.
pub fn tile_to_chunk(tile: i32) -> (i32, i32) {
    (floor_div(tile, CHUNK_SIZE), floor_mod(tile, CHUNK_SIZE))
}

pub fn chunk_of(tile: i32) -> i32 {
    floor_div(tile, CHUNK_SIZE)
}

pub fn local_of(tile: i32) -> i32 {
    floor_mod(tile, CHUNK_SIZE)
}

pub fn chunk_coord(x: i32, z: i32) -> ChunkCoord {
    ChunkCoord {
        cx: chunk_of(x),
        cz: chunk_of(z),
    }
}

pub fn region_of_chunk(chunk: i32) -> i32 {
    floor_div(chunk, REGION_SIZE_CHUNKS)
}

pub fn region_coord(cx: i32, cz: i32) -> RegionCoord {
    RegionCoord {
        rx: region_of_chunk(cx),
        rz: region_of_chunk(cz),
    }
}

/// Region-local chunk index 0..32.
pub fn chunk_in_region(cx: i32) -> i32 {
    floor_mod(cx, REGION_SIZE_CHUNKS)
}

pub fn chunk_min(c: i32) -> i32 {
    c.saturating_mul(CHUNK_SIZE)
}

pub fn region_min(r: i32) -> i32 {
    r.saturating_mul(REGION_SIZE)
}

pub fn valid_chunk(c: ChunkCoord) -> bool {
    valid_coord(c.cx.saturating_mul(CHUNK_SIZE))
        && valid_coord(c.cx.saturating_mul(CHUNK_SIZE).saturating_add(CHUNK_SIZE - 1))
        && valid_coord(c.cz.saturating_mul(CHUNK_SIZE))
        && valid_coord(c.cz.saturating_mul(CHUNK_SIZE).saturating_add(CHUNK_SIZE - 1))
}

/// Global vertex halo sample index: 33 x 33 samples at (cx*32 + lx, cz*32 + lz).
pub const HALO: i32 = CHUNK_SIZE + 1;
pub const HALO_SAMPLES: usize = (HALO * HALO) as usize;
pub const CELL_SAMPLES: usize = (CHUNK_SIZE * CHUNK_SIZE) as usize;

pub fn halo_index(lx: i32, lz: i32) -> usize {
    (lz * HALO + lx) as usize
}

pub fn cell_index(lx: i32, lz: i32) -> usize {
    (lz * CHUNK_SIZE + lx) as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn negative_floor_division() {
        assert_eq!(tile_to_chunk(-1), (-1, 31));
        assert_eq!(tile_to_chunk(-32), (-1, 0));
        assert_eq!(tile_to_chunk(-33), (-2, 31));
        assert_eq!(tile_to_chunk(0), (0, 0));
        assert_eq!(tile_to_chunk(31), (0, 31));
        assert_eq!(tile_to_chunk(32), (1, 0));
        assert_eq!(region_of_chunk(-1), -1);
        assert_eq!(chunk_in_region(-1), 31);
    }
}
