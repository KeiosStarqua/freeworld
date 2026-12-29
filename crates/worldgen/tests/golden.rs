use freeworld_world_types::Hash32;
use freeworld_worldgen::{generate_base_chunk_at, generate_region_plan, sample_macro, world::World};
use serde_json::Value;

fn fixture() -> Value {
    let text = include_str!("../../../tests/fixtures/world-storage/v1/worldgen-golden.json");
    serde_json::from_str(text).unwrap()
}

fn world() -> World {
    World::new(Hash32([0xaa; 32]), 1, [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef])
}

#[test]
fn native_generator_matches_wasm_golden_vectors() {
    let f = fixture();
    let w = world();
    for m in f["macros"].as_array().unwrap() {
        let x = m["x"].as_i64().unwrap() as i32;
        let z = m["z"].as_i64().unwrap() as i32;
        let sample = sample_macro(&w, x, z);
        assert_eq!(sample.continentalness as i64, m["continentalness"].as_i64().unwrap());
        assert_eq!(sample.elevation as i64, m["elevation"].as_i64().unwrap());
        assert_eq!(sample.temperature as i64, m["temperature"].as_i64().unwrap());
        assert_eq!(sample.moisture as i64, m["moisture"].as_i64().unwrap());
        assert_eq!(freeworld_worldgen::terrain::sample_base_height(&w, x, z) as i64, m["height"].as_i64().unwrap());
    }
    let region = generate_region_plan(&w, 0, 0);
    let r = &f["region"];
    assert_eq!(region.digest.hex(), r["digest"].as_str().unwrap());
    assert_eq!(
        region.cells.iter().filter(|c| c.river).count() as i64,
        r["riverCells"].as_i64().unwrap()
    );
    assert_eq!(
        region.cells.iter().filter(|c| c.lake).count() as i64,
        r["lakeCells"].as_i64().unwrap()
    );
    for c in f["chunks"].as_array().unwrap() {
        let cx = c["cx"].as_i64().unwrap() as i32;
        let cz = c["cz"].as_i64().unwrap() as i32;
        let got = generate_base_chunk_at(&w, cx, cz).unwrap();
        let exp_h: Vec<i32> = serde_json::from_value(c["heights"].clone()).unwrap();
        let exp_b: Vec<u8> = serde_json::from_value(c["biomes"].clone()).unwrap();
        let exp_m: Vec<u8> = serde_json::from_value(c["materials"].clone()).unwrap();
        let exp_w: Vec<i32> = serde_json::from_value(c["water"].clone()).unwrap();
        assert_eq!(got.heights, exp_h, "heights mismatch chunk {cx},{cz}");
        assert_eq!(got.biomes, exp_b, "biomes mismatch chunk {cx},{cz}");
        assert_eq!(got.materials, exp_m, "materials mismatch chunk {cx},{cz}");
        assert_eq!(got.water, exp_w, "water mismatch chunk {cx},{cz}");
        let exp_entities: Vec<freeworld_worldgen::entities::EntityDescriptor> =
            serde_json::from_value(c["entities"].clone()).unwrap();
        assert_eq!(got.entities, exp_entities, "entities mismatch chunk {cx},{cz}");
    }
}
