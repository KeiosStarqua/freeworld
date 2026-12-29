//! Macro geography, climate, biomes and base surface height.
use crate::noise::{fbm, ridged};

pub const BIOME_OCEAN: u8 = 0;
pub const BIOME_COASTAL: u8 = 1;
pub const BIOME_PLAINS: u8 = 2;
pub const BIOME_FOREST: u8 = 3;
pub const BIOME_MOUNTAIN: u8 = 4;
pub const BIOME_WETLAND: u8 = 5;
pub const BIOME_DESERT: u8 = 6;
pub const BIOME_SNOW: u8 = 7;

pub const MATERIAL_WATER: u8 = 0;
pub const MATERIAL_SAND: u8 = 1;
pub const MATERIAL_GRASS: u8 = 2;
pub const MATERIAL_DIRT: u8 = 3;
pub const MATERIAL_STONE: u8 = 4;
pub const MATERIAL_SNOW: u8 = 5;
pub const MATERIAL_MUD: u8 = 6;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MacroSample {
    pub continentalness: i32,
    pub elevation: i32,
    pub temperature: i32,
    pub moisture: i32,
}

pub fn sample_macro(seed: &[u8; 16], x: i32, z: i32) -> MacroSample {
    let continentalness = fbm(seed, "height/continental", x, z, 512, 4) as i32;
    let elevation = fbm(seed, "height/elevation", x, z, 128, 5) as i32;
    let temperature = fbm(seed, "climate/temperature", x, z, 1024, 3) as i32;
    let moisture = fbm(seed, "climate/moisture", x, z, 384, 4) as i32;
    MacroSample {
        continentalness,
        elevation,
        temperature,
        moisture,
    }
}

pub fn macro_height(seed: &[u8; 16], x: i32, z: i32, sea_level: i32, min_h: i32, max_h: i32) -> i32 {
    let m = sample_macro(seed, x, z);
    let mut h = (m.continentalness as i64 * 120) / 1_000_000
        + (m.elevation as i64 * 60) / 1_000_000;
    if h > 0 && m.elevation > 120_000 {
        let r = ridged(seed, "height/ridges", x, z, 192, 4);
        let mountain = ((r - 150_000).max(0) as i64 * 520) / 850_000;
        let land = (h * 3 / 80).clamp(0, 100);
        h += (mountain * land) / 100;
    }
    let total = (h + sea_level as i64).clamp(min_h as i64, max_h as i64);
    total as i32
}

pub fn biome_for(m: MacroSample, height: i32, slope: i32, sea_level: i32) -> u8 {
    if height <= sea_level - 16 {
        return BIOME_OCEAN;
    }
    if height <= sea_level + 2 {
        return BIOME_COASTAL;
    }
    if height >= sea_level + 380 {
        return BIOME_MOUNTAIN;
    }
    if m.temperature <= -300_000 {
        return BIOME_SNOW;
    }
    if slope >= 160 {
        return BIOME_MOUNTAIN;
    }
    if m.moisture >= 180_000 {
        if m.temperature <= -100_000 {
            return BIOME_SNOW;
        }
        if m.moisture >= 420_000 && height <= sea_level + 24 {
            return BIOME_WETLAND;
        }
        return BIOME_FOREST;
    }
    if m.moisture <= -200_000 {
        return BIOME_DESERT;
    }
    BIOME_PLAINS
}

pub fn material_for(biome: u8, height: i32, slope: i32, sea_level: i32) -> u8 {
    if height <= sea_level - 4 && biome == BIOME_OCEAN {
        return MATERIAL_WATER;
    }
    if height <= sea_level + 2 || biome == BIOME_COASTAL {
        return MATERIAL_SAND;
    }
    if biome == BIOME_SNOW {
        return MATERIAL_SNOW;
    }
    if biome == BIOME_MOUNTAIN || slope >= 140 {
        return MATERIAL_STONE;
    }
    if biome == BIOME_WETLAND {
        return MATERIAL_MUD;
    }
    if biome == BIOME_DESERT {
        return MATERIAL_SAND;
    }
    if height <= sea_level + 6 {
        return MATERIAL_DIRT;
    }
    MATERIAL_GRASS
}
