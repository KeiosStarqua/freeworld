//! Deterministic canonical points-of-interest and wildlife spawn descriptors.
//!
//! Purely derived from the world seed/world ID/epoch/bounds with integer
//! arithmetic and domain-separated hash streams. Nothing here changes the
//! frozen `fw-geography-1` chunk/entity goldens.
use std::cell::RefCell;
use std::collections::BTreeMap;

use freeworld_world_spatial::floor_div;
use freeworld_world_types::{hash_domain, CHUNK_SIZE, REGION_SIZE_CHUNKS};

use crate::geography::{
    biome_for, BIOME_COASTAL, BIOME_DESERT, BIOME_FOREST, BIOME_MOUNTAIN, BIOME_PLAINS,
    BIOME_SNOW, BIOME_WETLAND,
};
use crate::hash::{stream_u64, unit32};
use crate::terrain::{macro_at, sample_base_height, sample_tile};
use crate::world::World;

/// Coarse anchor cell for canonical POIs (tiles).
pub const ANCHOR_CELL: i32 = 256;
const REGION_TILES: i32 = CHUNK_SIZE * REGION_SIZE_CHUNKS;
const MAX_SITE_RADIUS: i32 = 3;
const MAX_SITE_SLOPE: i32 = 200;
const MAX_QUERY_RADIUS: i32 = 1024;
const MAX_SITE_RESULTS: usize = 64;

pub const SITE_TEMPLATE_VILLAGE: u16 = 1;
pub const SITE_TEMPLATE_ABANDONED_CAMP: u16 = 2;
pub const SITE_TEMPLATE_ORE_DEPOSIT: u16 = 3;
pub const SITE_TEMPLATE_RUINS: u16 = 4;
pub const SITE_TEMPLATE_SCENIC_VIEWPOINT: u16 = 5;
pub const SITE_TEMPLATE_FOREST_GROVE: u16 = 6;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ResourceSpawnTemplate {
    pub resource_id: &'static str,
    pub min_count: u8,
    pub max_count: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SiteTemplate {
    pub template: u16,
    pub id: &'static str,
    pub name: &'static str,
    pub biomes: &'static [&'static str],
    pub min_distance: i32,
    pub footprint_width: i32,
    pub footprint_depth: i32,
    pub discovery_radius: i32,
    pub safe_zone: bool,
    pub service_npc_templates: &'static [&'static str],
    pub resource_spawns: &'static [ResourceSpawnTemplate],
    pub encounter_template_id: Option<&'static str>,
}

impl SiteTemplate {
    pub fn footprint_radius(&self) -> i32 {
        ((self.footprint_width.max(self.footprint_depth) + 1) / 2).max(1)
    }
}

static SITE_TEMPLATES: [SiteTemplate; 6] = [
    SiteTemplate {
        template: SITE_TEMPLATE_VILLAGE,
        id: "village",
        name: "Village",
        biomes: &["meadow", "coast"],
        min_distance: 64,
        footprint_width: 5,
        footprint_depth: 5,
        discovery_radius: 10,
        safe_zone: true,
        service_npc_templates: &["village_elder", "trader_mira", "harbor_guide"],
        resource_spawns: &[
            ResourceSpawnTemplate { resource_id: "berry_bush", min_count: 1, max_count: 3 },
            ResourceSpawnTemplate { resource_id: "spring", min_count: 1, max_count: 2 },
        ],
        encounter_template_id: None,
    },
    SiteTemplate {
        template: SITE_TEMPLATE_ABANDONED_CAMP,
        id: "abandoned_camp",
        name: "Abandoned Camp",
        biomes: &["meadow", "forest"],
        min_distance: 48,
        footprint_width: 3,
        footprint_depth: 3,
        discovery_radius: 6,
        safe_zone: true,
        service_npc_templates: &[],
        resource_spawns: &[ResourceSpawnTemplate {
            resource_id: "broadleaf_tree",
            min_count: 1,
            max_count: 2,
        }],
        encounter_template_id: None,
    },
    SiteTemplate {
        template: SITE_TEMPLATE_ORE_DEPOSIT,
        id: "ore_deposit",
        name: "Ore Deposit",
        biomes: &["highland", "crystal_cavern"],
        min_distance: 64,
        footprint_width: 3,
        footprint_depth: 3,
        discovery_radius: 6,
        safe_zone: false,
        service_npc_templates: &[],
        resource_spawns: &[
            ResourceSpawnTemplate { resource_id: "copper_ore", min_count: 1, max_count: 3 },
            ResourceSpawnTemplate { resource_id: "iron_ore", min_count: 1, max_count: 2 },
            ResourceSpawnTemplate { resource_id: "crystal_spire", min_count: 1, max_count: 2 },
        ],
        encounter_template_id: None,
    },
    SiteTemplate {
        template: SITE_TEMPLATE_RUINS,
        id: "ruins",
        name: "Ruins",
        biomes: &["highland", "forest", "crystal_cavern"],
        min_distance: 80,
        footprint_width: 4,
        footprint_depth: 4,
        discovery_radius: 8,
        safe_zone: false,
        service_npc_templates: &[],
        resource_spawns: &[ResourceSpawnTemplate {
            resource_id: "crystal_spire",
            min_count: 1,
            max_count: 1,
        }],
        encounter_template_id: Some("ruin_guardian"),
    },
    SiteTemplate {
        template: SITE_TEMPLATE_SCENIC_VIEWPOINT,
        id: "scenic_viewpoint",
        name: "Scenic Viewpoint",
        biomes: &["coast", "highland"],
        min_distance: 40,
        footprint_width: 1,
        footprint_depth: 1,
        discovery_radius: 10,
        safe_zone: true,
        service_npc_templates: &[],
        resource_spawns: &[],
        encounter_template_id: None,
    },
    SiteTemplate {
        template: SITE_TEMPLATE_FOREST_GROVE,
        id: "forest_grove",
        name: "Forest Grove",
        biomes: &["forest"],
        min_distance: 40,
        footprint_width: 3,
        footprint_depth: 3,
        discovery_radius: 6,
        safe_zone: true,
        service_npc_templates: &[],
        resource_spawns: &[
            ResourceSpawnTemplate { resource_id: "pine_tree", min_count: 1, max_count: 2 },
            ResourceSpawnTemplate { resource_id: "broadleaf_tree", min_count: 1, max_count: 2 },
            ResourceSpawnTemplate { resource_id: "berry_bush", min_count: 1, max_count: 2 },
        ],
        encounter_template_id: None,
    },
];

pub fn site_templates() -> &'static [SiteTemplate] {
    &SITE_TEMPLATES
}

pub fn site_template(id: &str) -> Option<&'static SiteTemplate> {
    SITE_TEMPLATES.iter().find(|t| t.id == id)
}

pub fn site_template_by_id(template: u16) -> Option<&'static SiteTemplate> {
    SITE_TEMPLATES.iter().find(|t| t.template == template)
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct ResourceSpawn {
    pub resource_id: String,
    pub min_count: u8,
    pub max_count: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct SiteDescriptor {
    /// Lowercase hex of the 16-byte stable site ID.
    pub id: String,
    pub template: u16,
    pub template_id: String,
    pub name: String,
    /// Canonical anchor tile and terrain height (raw eighth-tile units).
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub anchor_ax: i32,
    pub anchor_az: i32,
    pub biome: String,
    pub min_distance: i32,
    pub footprint_width: i32,
    pub footprint_depth: i32,
    pub footprint_radius: i32,
    pub discovery_radius: i32,
    pub safe_zone: bool,
    pub service_npc_templates: Vec<String>,
    pub resource_spawns: Vec<ResourceSpawn>,
    pub encounter_template_id: Option<String>,
}

impl SiteDescriptor {
    pub fn footprint_contains(&self, x: i32, z: i32) -> bool {
        let r = self.footprint_radius;
        (x - self.x).abs() <= r && (z - self.z).abs() <= r
    }
}

/// Pure discovery check: tile is inside the site's circular discovery radius.
pub fn within_discovery(site: &SiteDescriptor, x: i32, z: i32) -> bool {
    let dx = x as i64 - site.x as i64;
    let dz = z as i64 - site.z as i64;
    let r = site.discovery_radius as i64;
    dx * dx + dz * dz <= r * r
}

/// Map a worldgen biome to the gameplay content biome ID.
fn content_biome_name(biome: u8, height: i32, sea_level: i32) -> Option<&'static str> {
    match biome {
        BIOME_PLAINS | BIOME_DESERT => Some("meadow"),
        BIOME_FOREST => Some("forest"),
        BIOME_MOUNTAIN if height >= sea_level + 500 => Some("crystal_cavern"),
        BIOME_MOUNTAIN | BIOME_SNOW => Some("highland"),
        BIOME_WETLAND => Some("wetland"),
        BIOME_COASTAL => Some("coast"),
        _ => None,
    }
}

fn tile_biome(world: &World, x: i32, z: i32, h: i32) -> u8 {
    let hx = sample_base_height(world, x + 1, z);
    let hz = sample_base_height(world, x, z + 1);
    let slope = (hx - h).abs() + (hz - h).abs();
    biome_for(macro_at(world, x, z), h, slope, world.sea_level)
}

/// Gameplay content biome at a dry tile, matching chunk biome rules.
pub fn content_biome_at(world: &World, x: i32, z: i32) -> Option<&'static str> {
    if !world.bounds.contains(x, z) {
        return None;
    }
    let (h, water) = sample_tile(world, x, z);
    if water.is_some() || h <= world.sea_level {
        return None;
    }
    content_biome_name(tile_biome(world, x, z, h), h, world.sea_level)
}

fn site_slope(world: &World, x: i32, z: i32, h: i32) -> i32 {
    let mut slope = 0;
    for (dx, dz) in [(-3, 0), (3, 0), (0, -3), (0, 3)] {
        let (nh, _) = sample_tile(world, x + dx, z + dz);
        slope += (nh - h).abs();
    }
    slope
}

fn footprint_dry(world: &World, x: i32, z: i32, radius: i32) -> bool {
    if radius <= 0 {
        return true;
    }
    let offsets = [
        (radius, 0),
        (-radius, 0),
        (0, radius),
        (0, -radius),
        (radius, radius),
        (radius, -radius),
        (-radius, radius),
        (-radius, -radius),
    ];
    for (dx, dz) in offsets {
        let px = x + dx;
        let pz = z + dz;
        if !world.bounds.contains(px, pz) {
            return false;
        }
        let (h, water) = sample_tile(world, px, pz);
        if water.is_some() || h <= world.sea_level {
            return false;
        }
    }
    true
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct SiteCandidate {
    template: u16,
    ax: i32,
    az: i32,
    x: i32,
    z: i32,
    y: i32,
    biome: &'static str,
    rank: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct SiteCellKey {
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

fn site_candidate(world: &World, ax: i32, az: i32) -> Option<SiteCandidate> {
    let key = SiteCellKey {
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
        static SITE_CACHE: RefCell<Vec<(SiteCellKey, Option<SiteCandidate>)>> =
            const { RefCell::new(Vec::new()) };
    }
    if let Some(hit) = SITE_CACHE.with(|c| {
        c.borrow()
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| *v)
    }) {
        return hit;
    }
    let value = site_candidate_uncached(world, ax, az);
    SITE_CACHE.with(|c| {
        let mut cache = c.borrow_mut();
        if cache.len() >= 512 {
            cache.remove(0);
        }
        cache.push((key, value));
    });
    value
}

fn site_candidate_uncached(world: &World, ax: i32, az: i32) -> Option<SiteCandidate> {
    let ox = unit32(&world.seed, "site/anchor-x", ax as i64, az as i64, 0) % ANCHOR_CELL as u32;
    let oz = unit32(&world.seed, "site/anchor-z", ax as i64, az as i64, 0) % ANCHOR_CELL as u32;
    let x = ax * ANCHOR_CELL + ox as i32;
    let z = az * ANCHOR_CELL + oz as i32;
    if !world.bounds.contains(x, z) {
        return None;
    }
    let (h, water) = sample_tile(world, x, z);
    if water.is_some() || h <= world.sea_level {
        return None;
    }
    if site_slope(world, x, z, h) > MAX_SITE_SLOPE {
        return None;
    }
    let biome = content_biome_name(tile_biome(world, x, z, h), h, world.sea_level)?;
    let mut best: Option<(&SiteTemplate, u64)> = None;
    for t in site_templates() {
        if !t.biomes.contains(&biome) {
            continue;
        }
        if !footprint_dry(world, x, z, t.footprint_radius()) {
            continue;
        }
        let prio = stream_u64(&world.seed, "site/priority", ax as i64, az as i64, t.template as u32);
        let better = match best {
            None => true,
            Some((bt, bp)) => prio > bp || (prio == bp && t.template < bt.template),
        };
        if better {
            best = Some((t, prio));
        }
    }
    let (template, rank) = best?;
    Some(SiteCandidate {
        template: template.template,
        ax,
        az,
        x,
        z,
        y: h,
        biome,
        rank,
    })
}

fn better_candidate(a: &SiteCandidate, b: &SiteCandidate) -> bool {
    a.rank > b.rank || (a.rank == b.rank && (a.ax, a.az) < (b.ax, b.az))
}

fn winning_site(world: &World, ax: i32, az: i32) -> Option<SiteCandidate> {
    let own = site_candidate(world, ax, az)?;
    let own_t = site_template_by_id(own.template)?;
    let own_radius = own_t.footprint_radius();
    for dz in -1..=1 {
        for dx in -1..=1 {
            if dx == 0 && dz == 0 {
                continue;
            }
            let Some(other) = site_candidate(world, ax + dx, az + dz) else {
                continue;
            };
            let other_t = site_template_by_id(other.template)?;
            let ddx = (other.x - own.x) as i64;
            let ddz = (other.z - own.z) as i64;
            let dist2 = ddx * ddx + ddz * ddz;
            let required = own_t
                .min_distance
                .max(other_t.min_distance)
                .max(own_radius + other_t.footprint_radius()) as i64;
            if dist2 < required * required && better_candidate(&other, &own) {
                return None;
            }
        }
    }
    Some(own)
}

fn site_id(world: &World, template: u16, ax: i32, az: i32) -> String {
    let epoch = world.epoch.to_le_bytes();
    let t = template.to_le_bytes();
    let axb = ax.to_le_bytes();
    let azb = az.to_le_bytes();
    let h = hash_domain(
        "freeworld/world-storage/1/site-id",
        &[&world.world_id.0, &epoch, &t, &axb, &azb],
    );
    h.hex()[..32].to_string()
}

fn site_descriptor(world: &World, c: &SiteCandidate) -> SiteDescriptor {
    let t = site_template_by_id(c.template).expect("candidate template exists");
    SiteDescriptor {
        id: site_id(world, c.template, c.ax, c.az),
        template: c.template,
        template_id: t.id.to_string(),
        name: t.name.to_string(),
        x: c.x,
        y: c.y,
        z: c.z,
        anchor_ax: c.ax,
        anchor_az: c.az,
        biome: c.biome.to_string(),
        min_distance: t.min_distance,
        footprint_width: t.footprint_width,
        footprint_depth: t.footprint_depth,
        footprint_radius: t.footprint_radius(),
        discovery_radius: t.discovery_radius,
        safe_zone: t.safe_zone,
        service_npc_templates: t.service_npc_templates.iter().map(|s| s.to_string()).collect(),
        resource_spawns: t
            .resource_spawns
            .iter()
            .map(|r| ResourceSpawn {
                resource_id: r.resource_id.to_string(),
                min_count: r.min_count,
                max_count: r.max_count,
            })
            .collect(),
        encounter_template_id: t.encounter_template_id.map(str::to_string),
    }
}

fn sort_dedup_sites(mut sites: Vec<SiteDescriptor>) -> Vec<SiteDescriptor> {
    sites.sort_by(|a, b| a.id.cmp(&b.id));
    sites.dedup_by(|a, b| a.id == b.id);
    sites
}

/// Canonical sites whose anchor tile lies inside region `(rx, rz)`.
pub fn sites_in_region(world: &World, rx: i32, rz: i32) -> Vec<SiteDescriptor> {
    let min_x = rx * REGION_TILES;
    let max_x = min_x + REGION_TILES - 1;
    let min_z = rz * REGION_TILES;
    let max_z = min_z + REGION_TILES - 1;
    let ax0 = floor_div(min_x, ANCHOR_CELL);
    let ax1 = floor_div(max_x, ANCHOR_CELL);
    let az0 = floor_div(min_z, ANCHOR_CELL);
    let az1 = floor_div(max_z, ANCHOR_CELL);
    let mut out = Vec::new();
    for az in az0..=az1 {
        for ax in ax0..=ax1 {
            if let Some(win) = winning_site(world, ax, az) {
                if win.x >= min_x && win.x <= max_x && win.z >= min_z && win.z <= max_z {
                    out.push(site_descriptor(world, &win));
                }
            }
        }
    }
    sort_dedup_sites(out)
}

/// Canonical sites within `radius` tiles of `(x, z)`, nearest first.
pub fn sites_near(world: &World, x: i32, z: i32, radius: i32) -> Vec<SiteDescriptor> {
    let r = radius.clamp(0, MAX_QUERY_RADIUS);
    let min_x = x.saturating_sub(r);
    let max_x = x.saturating_add(r);
    let min_z = z.saturating_sub(r);
    let max_z = z.saturating_add(r);
    let ax0 = floor_div(min_x, ANCHOR_CELL);
    let ax1 = floor_div(max_x, ANCHOR_CELL);
    let az0 = floor_div(min_z, ANCHOR_CELL);
    let az1 = floor_div(max_z, ANCHOR_CELL);
    let r2 = (r as i64) * (r as i64);
    let mut found: Vec<(i64, SiteDescriptor)> = Vec::new();
    for az in az0..=az1 {
        for ax in ax0..=ax1 {
            let Some(win) = winning_site(world, ax, az) else {
                continue;
            };
            let dx = win.x as i64 - x as i64;
            let dz = win.z as i64 - z as i64;
            let d2 = dx * dx + dz * dz;
            if d2 <= r2 {
                found.push((d2, site_descriptor(world, &win)));
            }
        }
    }
    found.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.id.cmp(&b.1.id)));
    found
        .into_iter()
        .take(MAX_SITE_RESULTS)
        .map(|(_, s)| s)
        .collect()
}

/// Canonical sites whose footprint intersects chunk `(cx, cz)`.
pub fn site_for_chunk(world: &World, cx: i32, cz: i32) -> Vec<SiteDescriptor> {
    let min_x = cx.saturating_mul(CHUNK_SIZE);
    let max_x = min_x.saturating_add(CHUNK_SIZE - 1);
    let min_z = cz.saturating_mul(CHUNK_SIZE);
    let max_z = min_z.saturating_add(CHUNK_SIZE - 1);
    let ax0 = floor_div(min_x.saturating_sub(MAX_SITE_RADIUS), ANCHOR_CELL);
    let ax1 = floor_div(max_x.saturating_add(MAX_SITE_RADIUS), ANCHOR_CELL);
    let az0 = floor_div(min_z.saturating_sub(MAX_SITE_RADIUS), ANCHOR_CELL);
    let az1 = floor_div(max_z.saturating_add(MAX_SITE_RADIUS), ANCHOR_CELL);
    let mut out = Vec::new();
    for az in az0..=az1 {
        for ax in ax0..=ax1 {
            let Some(win) = winning_site(world, ax, az) else {
                continue;
            };
            let r = site_template_by_id(win.template)
                .map(|t| t.footprint_radius())
                .unwrap_or(0);
            if win.x + r < min_x
                || win.x - r > max_x
                || win.z + r < min_z
                || win.z - r > max_z
            {
                continue;
            }
            out.push(site_descriptor(world, &win));
        }
    }
    sort_dedup_sites(out)
}

/// Canonical site whose footprint contains tile `(x, z)`.
pub fn site_at(world: &World, x: i32, z: i32) -> Option<SiteDescriptor> {
    if !world.bounds.contains(x, z) {
        return None;
    }
    let ax0 = floor_div(x.saturating_sub(MAX_SITE_RADIUS), ANCHOR_CELL);
    let ax1 = floor_div(x.saturating_add(MAX_SITE_RADIUS), ANCHOR_CELL);
    let az0 = floor_div(z.saturating_sub(MAX_SITE_RADIUS), ANCHOR_CELL);
    let az1 = floor_div(z.saturating_add(MAX_SITE_RADIUS), ANCHOR_CELL);
    let mut out = Vec::new();
    for az in az0..=az1 {
        for ax in ax0..=ax1 {
            if let Some(win) = winning_site(world, ax, az) {
                let r = site_template_by_id(win.template)
                    .map(|t| t.footprint_radius())
                    .unwrap_or(0);
                if (x - win.x).abs() <= r && (z - win.z).abs() <= r {
                    out.push(site_descriptor(world, &win));
                }
            }
        }
    }
    sort_dedup_sites(out).into_iter().next()
}

pub const WILDLIFE_RABBIT: u16 = 1;
pub const WILDLIFE_DEER: u16 = 2;
pub const WILDLIFE_BOAR: u16 = 3;
pub const WILDLIFE_STONE_GUARDIAN: u16 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WildlifeTemplate {
    pub template: u16,
    pub id: &'static str,
    pub name: &'static str,
    pub species: &'static str,
    pub behavior: &'static str,
    pub biomes: &'static [&'static str],
    pub max_per_chunk: u8,
    pub max_per_region: u8,
    pub hp: i32,
    pub damage_min: i32,
    pub damage_max: i32,
    pub encounter_template_id: Option<&'static str>,
}

static WILDLIFE_TEMPLATES: [WildlifeTemplate; 4] = [
    WildlifeTemplate {
        template: WILDLIFE_RABBIT,
        id: "rabbit",
        name: "Rabbit",
        species: "rabbit",
        behavior: "passive",
        biomes: &["meadow", "forest"],
        max_per_chunk: 2,
        max_per_region: 8,
        hp: 10,
        damage_min: 0,
        damage_max: 0,
        encounter_template_id: Some("small_game"),
    },
    WildlifeTemplate {
        template: WILDLIFE_DEER,
        id: "deer",
        name: "Deer",
        species: "deer",
        behavior: "passive",
        biomes: &["meadow", "forest"],
        max_per_chunk: 1,
        max_per_region: 4,
        hp: 18,
        damage_min: 0,
        damage_max: 0,
        encounter_template_id: Some("small_game"),
    },
    WildlifeTemplate {
        template: WILDLIFE_BOAR,
        id: "boar",
        name: "Boar",
        species: "boar",
        behavior: "territorial",
        biomes: &["meadow", "forest"],
        max_per_chunk: 1,
        max_per_region: 4,
        hp: 45,
        damage_min: 6,
        damage_max: 10,
        encounter_template_id: Some("boar_charge"),
    },
    WildlifeTemplate {
        template: WILDLIFE_STONE_GUARDIAN,
        id: "stone_guardian",
        name: "Stone Guardian",
        species: "guardian",
        behavior: "hostile",
        biomes: &["highland", "crystal_cavern"],
        max_per_chunk: 1,
        max_per_region: 2,
        hp: 100,
        damage_min: 8,
        damage_max: 12,
        encounter_template_id: Some("ruin_guardian"),
    },
];

pub fn wildlife_templates() -> &'static [WildlifeTemplate] {
    &WILDLIFE_TEMPLATES
}

pub fn wildlife_template(id: &str) -> Option<&'static WildlifeTemplate> {
    WILDLIFE_TEMPLATES.iter().find(|t| t.id == id)
}

pub fn wildlife_template_by_id(template: u16) -> Option<&'static WildlifeTemplate> {
    WILDLIFE_TEMPLATES.iter().find(|t| t.template == template)
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct WildlifeDescriptor {
    /// Lowercase hex of the 16-byte stable entity ID.
    pub id: String,
    pub template: u16,
    pub wildlife_id: String,
    pub species: String,
    pub behavior: String,
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub chunk_x: i32,
    pub chunk_z: i32,
    pub hp: i32,
    pub damage_min: i32,
    pub damage_max: i32,
    pub encounter_template_id: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct WildlifeCandidate {
    template: u16,
    cx: i32,
    cz: i32,
    slot: u8,
    x: i32,
    z: i32,
    rank: u64,
}

fn wildlife_valid(world: &World, c: &WildlifeCandidate, t: &WildlifeTemplate) -> Option<i32> {
    if !world.bounds.contains(c.x, c.z) {
        return None;
    }
    let (h, water) = sample_tile(world, c.x, c.z);
    if water.is_some() || h <= world.sea_level + 2 {
        return None;
    }
    if site_slope(world, c.x, c.z, h) > MAX_SITE_SLOPE {
        return None;
    }
    let biome = content_biome_name(tile_biome(world, c.x, c.z, h), h, world.sea_level)?;
    if !t.biomes.contains(&biome) {
        return None;
    }
    if crate::entities::structure_at(world, c.x, c.z) {
        return None;
    }
    if site_at(world, c.x, c.z).is_some() {
        return None;
    }
    Some(h)
}

fn wildlife_id(world: &World, template: u16, cx: i32, cz: i32, slot: u8) -> String {
    let epoch = world.epoch.to_le_bytes();
    let t = template.to_le_bytes();
    let cxb = cx.to_le_bytes();
    let czb = cz.to_le_bytes();
    let s = [slot];
    let h = hash_domain(
        "freeworld/world-storage/1/wildlife-id",
        &[&world.world_id.0, &epoch, &t, &cxb, &czb, &s],
    );
    h.hex()[..32].to_string()
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct WildlifeRegionKey {
    seed: [u8; 16],
    world_id: [u8; 32],
    epoch: u32,
    min_x: i32,
    max_x: i32,
    min_z: i32,
    max_z: i32,
    sea_level: i32,
    min_height: i32,
    max_height: i32,
    rx: i32,
    rz: i32,
}

fn wildlife_region_uncached(world: &World, rx: i32, rz: i32) -> Vec<WildlifeDescriptor> {
    let base_cx = rx * REGION_SIZE_CHUNKS;
    let base_cz = rz * REGION_SIZE_CHUNKS;
    let mut out = Vec::new();
    for t in wildlife_templates() {
        let slots = t.max_per_chunk as i32;
        let mut cands = Vec::new();
        for dz in 0..REGION_SIZE_CHUNKS {
            for dx in 0..REGION_SIZE_CHUNKS {
                let cx = base_cx + dx;
                let cz = base_cz + dz;
                for slot in 0..slots {
                    let salt = t.template as u32 * 8 + slot as u32;
                    let roll =
                        unit32(&world.seed, "wildlife/chance", cx as i64, cz as i64, salt) % 16;
                    if roll != 0 {
                        continue;
                    }
                    let lx = (unit32(&world.seed, "wildlife/anchor-x", cx as i64, cz as i64, salt)
                        % CHUNK_SIZE as u32) as i32;
                    let lz = (unit32(&world.seed, "wildlife/anchor-z", cx as i64, cz as i64, salt)
                        % CHUNK_SIZE as u32) as i32;
                    let x = cx * CHUNK_SIZE + lx;
                    let z = cz * CHUNK_SIZE + lz;
                    let rank = stream_u64(&world.seed, "wildlife/priority", cx as i64, cz as i64, salt);
                    cands.push(WildlifeCandidate {
                        template: t.template,
                        cx,
                        cz,
                        slot: slot as u8,
                        x,
                        z,
                        rank,
                    });
                }
            }
        }
        cands.sort_by(|a, b| {
            b.rank
                .cmp(&a.rank)
                .then_with(|| (a.cx, a.cz, a.slot).cmp(&(b.cx, b.cz, b.slot)))
        });
        let mut per_chunk: BTreeMap<(i32, i32), u8> = BTreeMap::new();
        let mut selected = 0u8;
        for c in cands {
            if selected >= t.max_per_region {
                break;
            }
            let key = (c.cx, c.cz);
            if per_chunk.get(&key).copied().unwrap_or(0) >= t.max_per_chunk {
                continue;
            }
            let Some(y) = wildlife_valid(world, &c, t) else {
                continue;
            };
            out.push(WildlifeDescriptor {
                id: wildlife_id(world, c.template, c.cx, c.cz, c.slot),
                template: t.template,
                wildlife_id: t.id.to_string(),
                species: t.species.to_string(),
                behavior: t.behavior.to_string(),
                x: c.x,
                y,
                z: c.z,
                chunk_x: c.cx,
                chunk_z: c.cz,
                hp: t.hp,
                damage_min: t.damage_min,
                damage_max: t.damage_max,
                encounter_template_id: t.encounter_template_id.map(str::to_string),
            });
            *per_chunk.entry(key).or_insert(0) += 1;
            selected += 1;
        }
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

fn wildlife_region_with<F, R>(world: &World, rx: i32, rz: i32, f: F) -> R
where
    F: FnOnce(&[WildlifeDescriptor]) -> R,
{
    let key = WildlifeRegionKey {
        seed: world.seed,
        world_id: world.world_id.0,
        epoch: world.epoch,
        min_x: world.bounds.min_x,
        max_x: world.bounds.max_x,
        min_z: world.bounds.min_z,
        max_z: world.bounds.max_z,
        sea_level: world.sea_level,
        min_height: world.min_height,
        max_height: world.max_height,
        rx,
        rz,
    };
    thread_local! {
        static WILDLIFE_CACHE: RefCell<Vec<(WildlifeRegionKey, Vec<WildlifeDescriptor>)>> =
            const { RefCell::new(Vec::new()) };
    }
    let hit = WILDLIFE_CACHE.with(|c| c.borrow().iter().position(|(k, _)| *k == key));
    if let Some(idx) = hit {
        return WILDLIFE_CACHE.with(|c| f(&c.borrow()[idx].1));
    }
    let list = wildlife_region_uncached(world, rx, rz);
    WILDLIFE_CACHE.with(|c| {
        let mut cache = c.borrow_mut();
        if cache.len() >= 8 {
            cache.remove(0);
        }
        cache.push((key, list));
        let idx = cache.len() - 1;
        f(&cache[idx].1)
    })
}

/// All canonical wildlife descriptors in region `(rx, rz)`.
pub fn wildlife_in_region(world: &World, rx: i32, rz: i32) -> Vec<WildlifeDescriptor> {
    wildlife_region_with(world, rx, rz, |list| list.to_vec())
}

/// Canonical wildlife anchors owned by chunk `(cx, cz)`.
pub fn wildlife_in_chunk(world: &World, cx: i32, cz: i32) -> Vec<WildlifeDescriptor> {
    let rx = floor_div(cx, REGION_SIZE_CHUNKS);
    let rz = floor_div(cz, REGION_SIZE_CHUNKS);
    wildlife_region_with(world, rx, rz, |list| {
        list.iter()
            .filter(|d| d.chunk_x == cx && d.chunk_z == cz)
            .cloned()
            .collect()
    })
}

/// Canonical wildlife anchored at exact tile `(x, z)`.
pub fn wildlife_at(world: &World, x: i32, z: i32) -> Option<WildlifeDescriptor> {
    if !world.bounds.contains(x, z) {
        return None;
    }
    let rx = floor_div(x, REGION_TILES);
    let rz = floor_div(z, REGION_TILES);
    wildlife_region_with(world, rx, rz, |list| {
        list.iter().find(|d| d.x == x && d.z == z).cloned()
    })
}
