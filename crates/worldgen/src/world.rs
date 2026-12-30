//! Immutable world description used by the deterministic generator.
use freeworld_world_types::{
    Bounds, Hash32, HEIGHT_UNIT_DENOMINATOR, MAX_HEIGHT, MIN_HEIGHT, SEA_LEVEL,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct World {
    pub world_id: Hash32,
    pub epoch: u32,
    pub seed: [u8; 16],
    pub bounds: Bounds,
    pub sea_level: i32,
    pub min_height: i32,
    pub max_height: i32,
    #[cfg(terrace_profile)]
    pub terrain_profile: u8,
}

impl World {
    pub fn new(world_id: Hash32, epoch: u32, seed: [u8; 16]) -> Self {
        Self {
            world_id,
            epoch,
            seed,
            bounds: Bounds::default(),
            sea_level: SEA_LEVEL,
            min_height: MIN_HEIGHT,
            max_height: MAX_HEIGHT,
            #[cfg(terrace_profile)]
            terrain_profile: 0,
        }
    }

    pub fn height_denominator(&self) -> i32 {
        HEIGHT_UNIT_DENOMINATOR
    }

    pub fn clamp_height(&self, h: i32) -> i32 {
        h.clamp(self.min_height, self.max_height)
    }
}
