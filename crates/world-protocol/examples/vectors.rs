use ed25519_dalek::SigningKey;
use freeworld_world_protocol::*;
use freeworld_world_types::Bounds;
use serde_json::json;

fn main() {
    let key = SigningKey::from_bytes(&[7u8; 32]);
    let pk = key.verifying_key().to_bytes();
    let params = vec![
        ("head", Params::Head { world_id: [1; 32], owner: pk }),
        ("epoch", Params::Epoch { world_id: [8; 32], epoch: 1, owner: pk, config_digest: [9; 32] }),
        ("terrain", Params::Terrain { world_id: [1; 32], epoch: 2, cx: -1, cz: 0, page: 1, layer: 0, owner: pk, writers: vec![pk] }),
        ("entities", Params::Entities { world_id: [2; 32], epoch: 1, cx: -1, cz: 3, page: 0, owner: pk, writers: vec![pk] }),
        ("manifest", Params::Manifest { world_id: [5; 32], author: pk, slot: 4 }),
    ];
    let params_json: Vec<_> = params.iter().map(|(n, p)| json!({"name": n, "hex": hex::encode(p.encode().unwrap())})).collect();

    let mk_terrain = |cell: u16, value: i32, revision: u64| {
        let mut r = TerrainRecord {
            world_id: [1; 32], epoch: 2, cx: -1, cz: 0, page: 1, layer: 0,
            cell, value, revision, writer: [0; 32], sig: [0; 64],
        };
        r.sign(&key);
        r
    };
    let t0 = mk_terrain(1, 10, 1);
    let t1 = mk_terrain(1, 20, 2);
    let t2 = mk_terrain(2, 30, 1);
    let tp = params[2].1.clone();
    let state_a = update_terrain_state(&tp, &[], &[(encode_terrain_records_probe(&[t0.clone(), t2.clone()]), UpdateKind::State)]).unwrap();
    let state_b = update_terrain_state(&tp, &[], &[(encode_terrain_records_probe(&[t1.clone()]), UpdateKind::State)]).unwrap();
    let summary_a = summarize_terrain_state(&tp, &state_a).unwrap();
    let delta_b = terrain_state_delta(&tp, &state_b, &summary_a).unwrap();
    let merged = update_terrain_state(&tp, &state_a, &[(delta_b.clone(), UpdateKind::Delta)]).unwrap();

    let mut h = HeadRecord { world_id: [1; 32], revision: 2, epoch: 1, config_hash: [4; 32], owner: [0; 32], sig: [0; 64] };
    h.sign(&key);
    let hp = params[0].1.clone();
    let head_sum = summarize_head_state(&hp, &h.encode()).unwrap();

    let mut m = ManifestRecord { world_id: [5; 32], slot: 4, revision: 9, root: [6; 32], content_hashes: vec![[1; 32], [2; 32]], author: [0; 32], sig: [0; 64] };
    m.sign(&key);
    let mp = params[4].1.clone();
    let manifest_sum = summarize_manifest_state(&mp, &m.encode()).unwrap();

    let mut e = EntityRecord {
        world_id: [2; 32], epoch: 1, cx: -1, cz: 3, page: 0, slot: 63, template: 5,
        entity_id: [9; 16], x: -8, y: 32, z: 24, rot: 1000, scale: 1024, state: 1,
        asset_hash: [0; 32], revision: 1, writer: [0; 32], sig: [0; 64],
    };
    e.sign(&key);
    let ep = params[3].1.clone();
    let estate = update_entity_state(&ep, &[], &[(encode_entity_probe(&[e.clone()]), UpdateKind::State)]).unwrap();
    let esum = summarize_entity_state(&ep, &estate).unwrap();

    let cfg = EpochConfig {
        world_id: [8; 32], epoch: 1, owner: pk, seed: [9; 16],
        generator_id: "fw-geography-1".into(), artifact_hash: [1; 32], bounds: Bounds::default(),
        chunk_size: 32, region_size_chunks: 32, height_unit_denominator: 8,
        sea_level: 0, min_height: -2048, max_height: 8192,
        catalog_hash: [2; 32], terrain_code_hash: [3; 32], entities_code_hash: [4; 32],
        policy_mode: 1, writers: vec![pk], previous_epoch: None,
    };
    let payload = cfg.encode_payload().unwrap();
    let state = epoch_state(&payload, &key);

    let out = json!({
        "pk": hex::encode(pk),
        "params": params_json,
        "terrain": {
            "record0": hex::encode(t0.encode()),
            "record1": hex::encode(t1.encode()),
            "record2": hex::encode(t2.encode()),
            "stateA": hex::encode(&state_a),
            "stateB": hex::encode(&state_b),
            "summaryA": hex::encode(&summary_a),
            "deltaB": hex::encode(&delta_b),
            "merged": hex::encode(&merged),
        },
        "head": { "record": hex::encode(h.encode()), "summary": hex::encode(&head_sum) },
        "manifest": { "record": hex::encode(m.encode()), "summary": hex::encode(&manifest_sum) },
        "entity": { "record": hex::encode(e.encode()), "state": hex::encode(&estate), "summary": hex::encode(&esum) },
        "epoch": { "payload": hex::encode(&payload), "digest": hex::encode(cfg.digest().unwrap()), "state": hex::encode(&state) }
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}

fn encode_terrain_records_probe(recs: &[TerrainRecord]) -> Vec<u8> {
    let mut m = std::collections::BTreeMap::new();
    for r in recs { m.insert(r.key(), r.clone()); }
    let mut out = b"FWTS1".to_vec();
    out.extend_from_slice(&(m.len() as u16).to_be_bytes());
    for r in m.values() { out.extend_from_slice(&r.encode()); }
    out
}
fn encode_entity_probe(recs: &[EntityRecord]) -> Vec<u8> {
    let mut m = std::collections::BTreeMap::new();
    for r in recs { m.insert(r.key(), r.clone()); }
    let mut out = b"FWES1".to_vec();
    out.extend_from_slice(&(m.len() as u16).to_be_bytes());
    for r in m.values() { out.extend_from_slice(&r.encode()); }
    out
}
