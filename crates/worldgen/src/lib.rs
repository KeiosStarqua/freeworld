//! FreeWorld World Storage Protocol v1 — deterministic procedural generator.
//! One crate compiled for native validation/tests and browser WASM.
#![allow(unexpected_cfgs)]

pub mod chunk;
pub mod entities;
pub mod hash;
pub mod geography;
pub mod noise;
pub mod region;
pub mod sites;
pub mod terrain;
#[cfg(terrace_profile)]
pub mod terrace;
pub mod world;

#[cfg(feature = "wasm-abi")]
use std::cell::RefCell;

use freeworld_world_types::{hash_domain, Bounds, Hash32, NO_WATER, PROTOCOL};
use serde_json::{json, Value};

use chunk::generate_base_chunk;
use entities::EntityDescriptor;
use region::{generate_region, region_summary};
use terrain::sample_base_height;
use world::World;

pub use chunk::{generate_base_chunk as generate_chunk, BaseChunk};
pub use geography::{
    biome_for, MacroSample, BIOME_COASTAL, BIOME_DESERT, BIOME_FOREST, BIOME_MOUNTAIN,
    BIOME_OCEAN, BIOME_PLAINS, BIOME_SNOW, BIOME_WETLAND, MATERIAL_DIRT, MATERIAL_GRASS,
    MATERIAL_MUD, MATERIAL_SAND, MATERIAL_SNOW, MATERIAL_STONE, MATERIAL_WATER,
};
pub use region::{RegionCell, RegionPlan};

/// Protocol interface: macro sample at a global tile coordinate.
pub fn sample_macro(w: &World, x: i32, z: i32) -> MacroSample {
    geography::sample_macro(&w.seed, x, z)
}

/// Protocol interface: deterministic region plan.
pub fn generate_region_plan(w: &World, rx: i32, rz: i32) -> RegionPlan {
    generate_region(w, rx, rz)
}

/// Protocol interface: base height (eighth-tile units) at global coordinate.
pub fn sample_base_height_at(w: &World, x: i32, z: i32) -> i32 {
    sample_base_height(w, x, z)
}

/// Protocol interface: sorted entities/spawn candidates for a chunk.
pub fn spawn_candidates(w: &World, cx: i32, cz: i32) -> Result<Vec<EntityDescriptor>, &'static str> {
    Ok(generate_base_chunk(w, cx, cz)?.entities)
}

/// Protocol interface: generate a base chunk (33x33 heights + 32x32 cells + entities).
pub fn generate_base_chunk_at(w: &World, cx: i32, cz: i32) -> Result<BaseChunk, &'static str> {
    generate_base_chunk(w, cx, cz)
}

fn parse_hex<const N: usize>(v: &Value, key: &str) -> Result<[u8; N], String> {
    let s = v
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Missing {key}"))?;
    if s.len() != N * 2 {
        return Err(format!("Invalid {key} length"));
    }
    let mut out = [0u8; N];
    hex::decode_to_slice(s, &mut out).map_err(|_| format!("Invalid {key} hex"))?;
    Ok(out)
}

#[cfg(not(terrace_profile))]
fn world_from_value(v: &Value) -> Result<World, String> {
    let seed = parse_hex::<16>(v, "seed")?;
    let world_id = match v.get("worldId").and_then(Value::as_str) {
        Some(s) => Hash32::from_hex(s).ok_or("Invalid worldId")?,
        None => Hash32([0u8; 32]),
    };
    let epoch = v.get("epoch").and_then(Value::as_u64).unwrap_or(1) as u32;
    let bounds = Bounds {
        min_x: v.get("minX").and_then(Value::as_i64).unwrap_or(Bounds::default().min_x as i64) as i32,
        max_x: v.get("maxX").and_then(Value::as_i64).unwrap_or(Bounds::default().max_x as i64) as i32,
        min_z: v.get("minZ").and_then(Value::as_i64).unwrap_or(Bounds::default().min_z as i64) as i32,
        max_z: v.get("maxZ").and_then(Value::as_i64).unwrap_or(Bounds::default().max_z as i64) as i32,
    };
    if !bounds.valid() {
        return Err("Invalid world bounds".into());
    }
    let sea_level = v.get("seaLevel").and_then(Value::as_i64).unwrap_or(0) as i32;
    let min_height = v.get("minHeight").and_then(Value::as_i64).unwrap_or(-2048) as i32;
    let max_height = v.get("maxHeight").and_then(Value::as_i64).unwrap_or(8192) as i32;
    if min_height > sea_level || max_height < sea_level {
        return Err("Invalid height bounds".into());
    }
    Ok(World {
        world_id,
        epoch,
        seed,
        bounds,
        sea_level,
        min_height,
        max_height,
    })
}

#[cfg(terrace_profile)]
fn world_from_value(v: &Value) -> Result<World, String> {
    let seed = parse_hex::<16>(v, "seed")?;
    let world_id = match v.get("worldId").and_then(Value::as_str) {
        Some(s) => Hash32::from_hex(s).ok_or("Invalid worldId")?,
        None => Hash32([0u8; 32]),
    };
    let epoch = v.get("epoch").and_then(Value::as_u64).unwrap_or(1) as u32;
    let bounds = Bounds {
        min_x: v.get("minX").and_then(Value::as_i64).unwrap_or(Bounds::default().min_x as i64) as i32,
        max_x: v.get("maxX").and_then(Value::as_i64).unwrap_or(Bounds::default().max_x as i64) as i32,
        min_z: v.get("minZ").and_then(Value::as_i64).unwrap_or(Bounds::default().min_z as i64) as i32,
        max_z: v.get("maxZ").and_then(Value::as_i64).unwrap_or(Bounds::default().max_z as i64) as i32,
    };
    if !bounds.valid() {
        return Err("Invalid world bounds".into());
    }
    let sea_level = v.get("seaLevel").and_then(Value::as_i64).unwrap_or(0) as i32;
    let min_height = v.get("minHeight").and_then(Value::as_i64).unwrap_or(-2048) as i32;
    let max_height = v.get("maxHeight").and_then(Value::as_i64).unwrap_or(8192) as i32;
    if min_height > sea_level || max_height < sea_level {
        return Err("Invalid height bounds".into());
    }
    let terrain_profile = match v.get("terrainProfile").and_then(Value::as_str) {
        None | Some("fw-geography-1") => 0,
        Some("strata-terrace-1") => terrace::TERRAIN_PROFILE_STRATA_TERRACE_1,
        Some(_) => return Err("Invalid terrain profile".into()),
    };
    Ok(World {
        world_id,
        epoch,
        seed,
        bounds,
        sea_level,
        min_height,
        max_height,
        terrain_profile,
    })
}

fn entities_json(entities: &[EntityDescriptor]) -> Value {
    Value::Array(
        entities
            .iter()
            .map(|e| {
                json!({
                    "id": e.id,
                    "template": e.template,
                    "x": e.x,
                    "y": e.y,
                    "z": e.z,
                    "rot": e.rot,
                    "scale": e.scale,
                })
            })
            .collect(),
    )
}

/// Deterministic JSON ABI used by browser WASM, native tests and TS wrapper.
pub fn request_json(input: &str) -> String {
    let v: Value = match serde_json::from_str(input) {
        Ok(v) => v,
        Err(e) => return json!({"error": format!("Malformed request: {e}")}).to_string(),
    };
    let op = v.get("op").and_then(Value::as_str).unwrap_or("");
    let result: Result<Value, String> = (|| match op {
        "worldId" => {
            let creator = parse_hex::<32>(&v, "creatorPk")?;
            let nonce = parse_hex::<32>(&v, "nonce")?;
            Ok(json!({
                "protocol": PROTOCOL,
                "worldId": freeworld_world_types::world_id(&creator, &nonce).hex(),
            }))
        }
        "macro" => {
            let w = world_from_value(&v)?;
            let x = v.get("x").and_then(Value::as_i64).ok_or("Missing x")? as i32;
            let z = v.get("z").and_then(Value::as_i64).ok_or("Missing z")? as i32;
            let m = sample_macro(&w, x, z);
            let h = sample_base_height(&w, x, z);
            Ok(json!({
                "continentalness": m.continentalness,
                "elevation": m.elevation,
                "temperature": m.temperature,
                "moisture": m.moisture,
                "height": h,
            }))
        }
        "height" => {
            let w = world_from_value(&v)?;
            let x = v.get("x").and_then(Value::as_i64).ok_or("Missing x")? as i32;
            let z = v.get("z").and_then(Value::as_i64).ok_or("Missing z")? as i32;
            if !world_world_coord_valid(x, z) {
                return Err("Coordinate out of range".into());
            }
            Ok(json!({ "height": sample_base_height(&w, x, z) }))
        }
        "region" => {
            let w = world_from_value(&v)?;
            let rx = v.get("rx").and_then(Value::as_i64).ok_or("Missing rx")? as i32;
            let rz = v.get("rz").and_then(Value::as_i64).ok_or("Missing rz")? as i32;
            let plan = generate_region(&w, rx, rz);
            Ok(region_summary(&plan))
        }
        "chunk" => {
            let w = world_from_value(&v)?;
            let cx = v.get("cx").and_then(Value::as_i64).ok_or("Missing cx")? as i32;
            let cz = v.get("cz").and_then(Value::as_i64).ok_or("Missing cz")? as i32;
            let c = generate_base_chunk(&w, cx, cz)?;
            Ok(json!({
                "cx": c.cx,
                "cz": c.cz,
                "halo": 33,
                "size": 32,
                "heights": c.heights,
                "biomes": c.biomes,
                "materials": c.materials,
                "water": c.water,
                "noWater": NO_WATER,
                "entities": entities_json(&c.entities),
            }))
        }
        "spawn" => {
            let w = world_from_value(&v)?;
            let cx = v.get("cx").and_then(Value::as_i64).ok_or("Missing cx")? as i32;
            let cz = v.get("cz").and_then(Value::as_i64).ok_or("Missing cz")? as i32;
            let list = spawn_candidates(&w, cx, cz).map_err(str::to_string)?;
            Ok(json!({ "entities": entities_json(&list) }))
        }
        "sites" => {
            let w = world_from_value(&v)?;
            let x = v.get("x").and_then(Value::as_i64).ok_or("Missing x")? as i32;
            let z = v.get("z").and_then(Value::as_i64).ok_or("Missing z")? as i32;
            let r = v.get("r").and_then(Value::as_i64).unwrap_or(64) as i32;
            Ok(json!({ "sites": sites::sites_near(&w, x, z, r) }))
        }
        "wildlife" => {
            let w = world_from_value(&v)?;
            let cx = v.get("cx").and_then(Value::as_i64).ok_or("Missing cx")? as i32;
            let cz = v.get("cz").and_then(Value::as_i64).ok_or("Missing cz")? as i32;
            Ok(json!({ "wildlife": sites::wildlife_in_chunk(&w, cx, cz) }))
        }
        "generatorId" => Ok(json!({
            "protocol": PROTOCOL,
            "generator": freeworld_world_types::GENERATOR_ID,
            "chunkSize": freeworld_world_types::CHUNK_SIZE,
            "regionSizeChunks": freeworld_world_types::REGION_SIZE_CHUNKS,
            "artifactHash": hash_domain("freeworld/world-storage/1/worldgen-artifact", &[freeworld_world_types::GENERATOR_ID.as_bytes()]).hex(),
        })),
        _ => Err("Bad operation".into()),
    })();
    match result {
        Ok(v) => v.to_string(),
        Err(e) => json!({ "error": e }).to_string(),
    }
}

fn world_world_coord_valid(x: i32, z: i32) -> bool {
    freeworld_world_types::valid_coord(x) && freeworld_world_types::valid_coord(z)
}


#[cfg(feature = "wasm-abi")]
thread_local! {
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[cfg(feature = "wasm-abi")]
#[no_mangle]
pub extern "C" fn reserve(n: usize) -> *mut u8 {
    let b = vec![0u8; n].into_boxed_slice();
    Box::into_raw(b) as *mut u8
}

#[cfg(feature = "wasm-abi")]
#[no_mangle]
pub unsafe extern "C" fn run(ptr: *mut u8, n: usize) -> *const u8 {
    let bytes = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, n));
    let input = match std::str::from_utf8(&bytes) {
        Ok(s) => s,
        Err(_) => "{\"error\":\"Invalid UTF-8\"}",
    };
    let result = request_json(input);
    OUT.with(|out| {
        *out.borrow_mut() = result.into_bytes();
        out.borrow().as_ptr()
    })
}

#[cfg(feature = "wasm-abi")]
#[no_mangle]
pub extern "C" fn size() -> usize {
    OUT.with(|o| o.borrow().len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use freeworld_world_types::Hash32;

    fn req(v: Value) -> Value {
        serde_json::from_str(&request_json(&v.to_string())).unwrap()
    }

    fn base() -> Value {
        json!({
            "seed": "0123456789abcdef0123456789abcdef",
            "worldId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "epoch": 1,
            "cx": 0,
            "cz": 0
        })
    }

    #[test]
    fn world_id_is_domain_separated() {
        let out = req(json!({"op":"worldId","creatorPk":"11".repeat(32),"nonce":"22".repeat(32)}));
        assert_eq!(out["worldId"].as_str().unwrap().len(), 64);
        let w = World::new(Hash32([1u8; 32]), 1, [2u8; 16]);
        assert_ne!(freeworld_world_types::world_id(&[1u8;32], &[2u8;32]).0, w.world_id.0);
    }

    #[test]
    fn chunk_abi_matches_native() {
        let mut q = base();
        q["op"] = json!("chunk");
        let out = req(q);
        let w = world::World::new(Hash32([0xaa; 32]), 1, [1, 35, 69, 103, 137, 171, 205, 239, 1, 35, 69, 103, 137, 171, 205, 239]);
        let native = generate_base_chunk(&w, 0, 0).unwrap();
        assert_eq!(out["heights"].as_array().unwrap().len(), 1089);
        assert_eq!(out["biomes"].as_array().unwrap().len(), 1024);
        assert_eq!(
            out["heights"][0].as_i64().unwrap() as i32,
            native.heights[0]
        );
        assert_eq!(
            out["entities"].as_array().unwrap().len(),
            native.entities.len()
        );
    }

    #[test]
    fn bad_requests_are_errors() {
        assert!(req(json!({"op":"nope"}))["error"].is_string());
        assert!(req(json!({"op":"chunk","seed":"zz","cx":0,"cz":0}))["error"].is_string());
    }

    #[test]
    fn sites_and_wildlife_abi_are_bounded_arrays() {
        let mut q = base();
        q["op"] = json!("sites");
        q["x"] = json!(0);
        q["z"] = json!(0);
        q["r"] = json!(64);
        let sites = req(q);
        assert!(sites["sites"].is_array());
        assert!(sites["sites"].as_array().unwrap().len() <= 64);
        let mut w = base();
        w["op"] = json!("wildlife");
        w["cx"] = json!(0);
        w["cz"] = json!(0);
        let wildlife = req(w);
        assert!(wildlife["wildlife"].is_array());
    }
}
