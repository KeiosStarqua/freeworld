//! Bounded mergeable shard states, summaries and deltas.
use std::collections::BTreeMap;

use freeworld_world_types::{MAX_ENTITY_PAGE_SLOTS, MAX_TERRAIN_CELLS};

use crate::params::Params;
use crate::records::{
    hash32, record_hash, validate_epoch_state, EntityRecord, HeadRecord, ManifestRecord,
    TerrainRecord,
};

pub const MAX_STATE_RECORDS: usize = 256;
pub const MAX_UPDATE_RECORDS: usize = 64;
pub const MAX_SUMMARY_ENTRIES: usize = 256;

const MAGIC_TERRAIN: &[u8; 5] = b"FWTS1";
const MAGIC_ENTITY: &[u8; 5] = b"FWES1";
const MAGIC_SUMMARY: &[u8; 5] = b"FWSU1";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdateKind {
    State,
    Delta,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Summary {
    pub root: [u8; 32],
    pub entries: Vec<(u16, [u8; 32])>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum ListKind {
    Terrain,
    Entity,
}

fn decode_list(
    kind: ListKind,
    bytes: &[u8],
    max_count: usize,
    strict_sorted: bool,
) -> Result<Vec<(u16, Vec<u8>)>, &'static str> {
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    let magic = match kind {
        ListKind::Terrain => MAGIC_TERRAIN,
        ListKind::Entity => MAGIC_ENTITY,
    };
    if bytes.len() < 7 || &bytes[..5] != magic {
        return Err("Bad shard state magic");
    }
    let count = u16::from_be_bytes([bytes[5], bytes[6]]) as usize;
    if count > max_count {
        return Err("Too many shard records");
    }
    let rec_len = match kind {
        ListKind::Terrain => crate::records::TERRAIN_RECORD_LEN,
        ListKind::Entity => crate::records::ENTITY_RECORD_LEN,
    };
    if bytes.len() != 7 + count * rec_len {
        return Err("Bad shard state length");
    }
    let mut out = Vec::with_capacity(count);
    let mut prev_key: Option<u16> = None;
    for i in 0..count {
        let rec = &bytes[7 + i * rec_len..7 + (i + 1) * rec_len];
        let key = match kind {
            ListKind::Terrain => {
                let r = TerrainRecord::decode(rec)?;
                r.key()
            }
            ListKind::Entity => {
                let r = EntityRecord::decode(rec)?;
                r.key()
            }
        };
        if strict_sorted {
            if let Some(p) = prev_key {
                if key <= p {
                    return Err("Shard records not strictly sorted");
                }
            }
            prev_key = Some(key);
        }
        out.push((key, rec.to_vec()));
    }
    Ok(out)
}

fn encode_list_terrain(map: &BTreeMap<u16, TerrainRecord>) -> Vec<u8> {
    let mut out = Vec::with_capacity(7 + map.len() * crate::records::TERRAIN_RECORD_LEN);
    out.extend_from_slice(MAGIC_TERRAIN);
    out.extend_from_slice(&(map.len() as u16).to_be_bytes());
    for r in map.values() {
        out.extend_from_slice(&r.encode());
    }
    out
}

fn encode_list_entity(map: &BTreeMap<u16, EntityRecord>) -> Vec<u8> {
    let mut out = Vec::with_capacity(7 + map.len() * crate::records::ENTITY_RECORD_LEN);
    out.extend_from_slice(MAGIC_ENTITY);
    out.extend_from_slice(&(map.len() as u16).to_be_bytes());
    for r in map.values() {
        out.extend_from_slice(&r.encode());
    }
    out
}

fn parse_terrain(
    params: &Params,
    bytes: &[u8],
    max_count: usize,
    strict: bool,
) -> Result<BTreeMap<u16, TerrainRecord>, &'static str> {
    if !matches!(params, Params::Terrain { .. }) {
        return Err("Not a terrain shard");
    }
    let list = decode_list(ListKind::Terrain, bytes, max_count, strict)?;
    let mut map = BTreeMap::new();
    for (key, rec) in list {
        let r = TerrainRecord::decode(&rec)?;
        r.validate(params)?;
        if r.key() != key {
            return Err("Terrain key mismatch");
        }
        let entry = map.entry(key).or_insert_with(|| r.clone());
        if !strict && r != *entry && r.rank() > entry.rank() {
            *entry = r;
        }
    }
    Ok(map)
}

fn parse_entities(
    params: &Params,
    bytes: &[u8],
    max_count: usize,
    strict: bool,
) -> Result<BTreeMap<u16, EntityRecord>, &'static str> {
    if !matches!(params, Params::Entities { .. }) {
        return Err("Not an entity shard");
    }
    let list = decode_list(ListKind::Entity, bytes, max_count, strict)?;
    let mut map = BTreeMap::new();
    for (key, rec) in list {
        let r = EntityRecord::decode(&rec)?;
        r.validate(params)?;
        if r.key() != key {
            return Err("Entity key mismatch");
        }
        let entry = map.entry(key).or_insert_with(|| r.clone());
        if !strict && r != *entry && r.rank() > entry.rank() {
            *entry = r;
        }
    }
    Ok(map)
}

fn summary_bytes(root: [u8; 32], entries: &[(u16, [u8; 32])]) -> Vec<u8> {
    let mut out = Vec::with_capacity(7 + entries.len() * 34);
    out.extend_from_slice(MAGIC_SUMMARY);
    out.extend_from_slice(&root);
    out.extend_from_slice(&(entries.len() as u16).to_be_bytes());
    for (k, h) in entries {
        out.extend_from_slice(&k.to_be_bytes());
        out.extend_from_slice(h);
    }
    out
}

pub fn decode_summary(bytes: &[u8]) -> Result<Summary, &'static str> {
    if bytes.len() < 39 || &bytes[..5] != MAGIC_SUMMARY {
        return Err("Bad summary magic");
    }
    let mut root = [0u8; 32];
    root.copy_from_slice(&bytes[5..37]);
    let count = u16::from_be_bytes([bytes[37], bytes[38]]) as usize;
    if count > MAX_SUMMARY_ENTRIES || bytes.len() != 39 + count * 34 {
        return Err("Bad summary length");
    }
    let mut entries = Vec::with_capacity(count);
    for i in 0..count {
        let base = 39 + i * 34;
        let key = u16::from_be_bytes([bytes[base], bytes[base + 1]]);
        let mut h = [0u8; 32];
        h.copy_from_slice(&bytes[base + 2..base + 34]);
        entries.push((key, h));
    }
    if !entries.windows(2).all(|w| w[0].0 < w[1].0) {
        return Err("Summary entries not sorted");
    }
    Ok(Summary { root, entries })
}

// ---- Terrain shard ----

pub fn terrain_state(params: &Params, state: &[u8]) -> Result<Vec<u8>, &'static str> {
    let map = parse_terrain(params, state, MAX_STATE_RECORDS as usize, true)?;
    Ok(encode_list_terrain(&map))
}

pub fn validate_terrain_state(params: &Params, state: &[u8]) -> Result<(), &'static str> {
    terrain_state(params, state).map(|_| ())
}

pub fn update_terrain_state(
    params: &Params,
    current: &[u8],
    updates: &[(Vec<u8>, UpdateKind)],
) -> Result<Vec<u8>, &'static str> {
    let mut map = parse_terrain(params, current, MAX_STATE_RECORDS as usize, true)?;
    for (bytes, kind) in updates {
        let incoming = match kind {
            UpdateKind::State => parse_terrain(params, bytes, MAX_STATE_RECORDS as usize, true)?,
            UpdateKind::Delta => parse_terrain(params, bytes, MAX_UPDATE_RECORDS, false)?,
        };
        if incoming.len() > MAX_UPDATE_RECORDS && *kind == UpdateKind::Delta {
            return Err("Delta exceeds record limit");
        }
        for (k, r) in incoming {
            match map.get(&k) {
                Some(old) if *old == r => {}
                Some(old) if old.rank() >= r.rank() => {}
                _ => {
                    map.insert(k, r);
                }
            }
        }
    }
    if map.len() > MAX_TERRAIN_CELLS as usize {
        return Err("Terrain shard too large");
    }
    Ok(encode_list_terrain(&map))
}

pub fn summarize_terrain_state(params: &Params, state: &[u8]) -> Result<Vec<u8>, &'static str> {
    let map = parse_terrain(params, state, MAX_STATE_RECORDS as usize, true)?;
    let canonical = encode_list_terrain(&map);
    let root = hash32(&canonical);
    let entries: Vec<(u16, [u8; 32])> = map
        .iter()
        .map(|(k, r)| (*k, record_hash(&r.encode())))
        .collect();
    Ok(summary_bytes(root, &entries))
}

pub fn terrain_state_delta(
    params: &Params,
    state: &[u8],
    remote_summary: &[u8],
) -> Result<Vec<u8>, &'static str> {
    let map = parse_terrain(params, state, MAX_STATE_RECORDS as usize, true)?;
    let canonical = encode_list_terrain(&map);
    let root = hash32(&canonical);
    let summary = decode_summary(remote_summary)?;
    if summary.root == root {
        return Ok(encode_list_terrain(&BTreeMap::new()));
    }
    let remote: BTreeMap<u16, [u8; 32]> = summary.entries.into_iter().collect();
    let mut out = BTreeMap::new();
    for (k, r) in map {
        let h = record_hash(&r.encode());
        if remote.get(&k) != Some(&h) {
            out.insert(k, r);
        }
    }
    Ok(encode_list_terrain(&out))
}

// ---- Entity shard ----

pub fn entity_state(params: &Params, state: &[u8]) -> Result<Vec<u8>, &'static str> {
    let map = parse_entities(params, state, MAX_ENTITY_PAGE_SLOTS as usize, true)?;
    Ok(encode_list_entity(&map))
}

pub fn validate_entity_state(params: &Params, state: &[u8]) -> Result<(), &'static str> {
    entity_state(params, state).map(|_| ())
}

pub fn update_entity_state(
    params: &Params,
    current: &[u8],
    updates: &[(Vec<u8>, UpdateKind)],
) -> Result<Vec<u8>, &'static str> {
    let mut map = parse_entities(params, current, MAX_ENTITY_PAGE_SLOTS as usize, true)?;
    for (bytes, kind) in updates {
        let incoming = match kind {
            UpdateKind::State => {
                parse_entities(params, bytes, MAX_ENTITY_PAGE_SLOTS as usize, true)?
            }
            UpdateKind::Delta => parse_entities(params, bytes, MAX_UPDATE_RECORDS, false)?,
        };
        for (k, r) in incoming {
            match map.get(&k) {
                Some(old) if *old == r => {}
                Some(old) if old.rank() >= r.rank() => {}
                _ => {
                    map.insert(k, r);
                }
            }
        }
    }
    if map.len() > MAX_ENTITY_PAGE_SLOTS as usize {
        return Err("Entity shard too large");
    }
    Ok(encode_list_entity(&map))
}

pub fn summarize_entity_state(params: &Params, state: &[u8]) -> Result<Vec<u8>, &'static str> {
    let map = parse_entities(params, state, MAX_ENTITY_PAGE_SLOTS as usize, true)?;
    let canonical = encode_list_entity(&map);
    let root = hash32(&canonical);
    let entries: Vec<(u16, [u8; 32])> = map
        .iter()
        .map(|(k, r)| (*k, record_hash(&r.encode())))
        .collect();
    Ok(summary_bytes(root, &entries))
}

pub fn entity_state_delta(
    params: &Params,
    state: &[u8],
    remote_summary: &[u8],
) -> Result<Vec<u8>, &'static str> {
    let map = parse_entities(params, state, MAX_ENTITY_PAGE_SLOTS as usize, true)?;
    let canonical = encode_list_entity(&map);
    let root = hash32(&canonical);
    let summary = decode_summary(remote_summary)?;
    if summary.root == root {
        return Ok(encode_list_entity(&BTreeMap::new()));
    }
    let remote: BTreeMap<u16, [u8; 32]> = summary.entries.into_iter().collect();
    let mut out = BTreeMap::new();
    for (k, r) in map {
        let h = record_hash(&r.encode());
        if remote.get(&k) != Some(&h) {
            out.insert(k, r);
        }
    }
    Ok(encode_list_entity(&out))
}

// ---- Single-register shards (Head, Manifest) ----

fn single_summary(state: &[u8]) -> Vec<u8> {
    let root = hash32(state);
    if state.is_empty() {
        summary_bytes(root, &[])
    } else {
        summary_bytes(root, &[(0, root)])
    }
}

fn single_delta(state: &[u8], remote_summary: &[u8]) -> Result<Vec<u8>, &'static str> {
    let summary = decode_summary(remote_summary)?;
    if summary.root == hash32(state) {
        Ok(Vec::new())
    } else {
        Ok(state.to_vec())
    }
}

pub fn head_state(params: &Params, state: &[u8]) -> Result<Option<HeadRecord>, &'static str> {
    if !matches!(params, Params::Head { .. }) {
        return Err("Not a head shard");
    }
    if state.is_empty() {
        return Ok(None);
    }
    let r = HeadRecord::decode(state)?;
    r.validate(params)?;
    Ok(Some(r))
}

pub fn validate_head_state(params: &Params, state: &[u8]) -> Result<(), &'static str> {
    head_state(params, state).map(|_| ())
}

pub fn update_head_state(
    params: &Params,
    current: &[u8],
    updates: &[(Vec<u8>, UpdateKind)],
) -> Result<Vec<u8>, &'static str> {
    let mut best = head_state(params, current)?;
    for (bytes, _) in updates {
        let next = head_state(params, bytes)?;
        if let Some(n) = next {
            if best.as_ref().is_none_or(|old| n.rank() > old.rank()) {
                best = Some(n);
            }
        }
    }
    Ok(match best {
        Some(r) => r.encode(),
        None => Vec::new(),
    })
}

pub fn summarize_head_state(params: &Params, state: &[u8]) -> Result<Vec<u8>, &'static str> {
    head_state(params, state)?;
    let canonical = match head_state(params, state)? {
        Some(r) => r.encode(),
        None => Vec::new(),
    };
    Ok(single_summary(&canonical))
}

pub fn head_state_delta(
    params: &Params,
    state: &[u8],
    remote_summary: &[u8],
) -> Result<Vec<u8>, &'static str> {
    let canonical = match head_state(params, state)? {
        Some(r) => r.encode(),
        None => Vec::new(),
    };
    single_delta(&canonical, remote_summary).map_err(|_| "Bad summary")
}

pub fn manifest_state(
    params: &Params,
    state: &[u8],
) -> Result<Option<ManifestRecord>, &'static str> {
    if !matches!(params, Params::Manifest { .. }) {
        return Err("Not a manifest shard");
    }
    if state.is_empty() {
        return Ok(None);
    }
    let r = ManifestRecord::decode(state)?;
    r.validate(params)?;
    Ok(Some(r))
}

pub fn validate_manifest_state(params: &Params, state: &[u8]) -> Result<(), &'static str> {
    manifest_state(params, state).map(|_| ())
}

pub fn update_manifest_state(
    params: &Params,
    current: &[u8],
    updates: &[(Vec<u8>, UpdateKind)],
) -> Result<Vec<u8>, &'static str> {
    let mut best = manifest_state(params, current)?;
    for (bytes, _) in updates {
        let next = manifest_state(params, bytes)?;
        if let Some(n) = next {
            if best.as_ref().is_none_or(|old| n.rank() > old.rank()) {
                best = Some(n);
            }
        }
    }
    Ok(match best {
        Some(r) => r.encode(),
        None => Vec::new(),
    })
}

pub fn summarize_manifest_state(
    params: &Params,
    state: &[u8],
) -> Result<Vec<u8>, &'static str> {
    let canonical = match manifest_state(params, state)? {
        Some(r) => r.encode(),
        None => Vec::new(),
    };
    Ok(single_summary(&canonical))
}

pub fn manifest_state_delta(
    params: &Params,
    state: &[u8],
    remote_summary: &[u8],
) -> Result<Vec<u8>, &'static str> {
    let canonical = match manifest_state(params, state)? {
        Some(r) => r.encode(),
        None => Vec::new(),
    };
    single_delta(&canonical, remote_summary).map_err(|_| "Bad summary")
}

// ---- Immutable epoch shard ----

pub fn validate_epoch(params: &Params, state: &[u8]) -> Result<(), &'static str> {
    if state.is_empty() {
        return Ok(());
    }
    validate_epoch_state(params, state)
}

pub fn update_epoch_state_shard(
    params: &Params,
    current: &[u8],
    updates: &[(Vec<u8>, UpdateKind)],
) -> Result<Vec<u8>, &'static str> {
    let raw: Vec<Vec<u8>> = updates.iter().map(|(b, _)| b.clone()).collect();
    crate::records::update_epoch_state(params, current, &raw)
}

pub fn summarize_epoch_state(params: &Params, state: &[u8]) -> Result<Vec<u8>, &'static str> {
    validate_epoch(params, state)?;
    Ok(single_summary(state))
}

pub fn epoch_state_delta(
    params: &Params,
    state: &[u8],
    remote_summary: &[u8],
) -> Result<Vec<u8>, &'static str> {
    validate_epoch(params, state)?;
    single_delta(state, remote_summary).map_err(|_| "Bad summary")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::records::{EntityRecord, TerrainRecord};
    use ed25519_dalek::SigningKey;

    fn key() -> SigningKey {
        SigningKey::from_bytes(&[9u8; 32])
    }
    fn terrain_params() -> Params {
        let pk = key().verifying_key().to_bytes();
        Params::Terrain {
            world_id: [1; 32],
            epoch: 1,
            cx: -1,
            cz: 0,
            page: 0,
            layer: 0,
            owner: pk,
            writers: vec![pk],
        }
    }
    fn rec(cell: u16, rev: u64, val: i32, key: &SigningKey) -> TerrainRecord {
        let mut r = TerrainRecord {
            world_id: [1; 32],
            epoch: 1,
            cx: -1,
            cz: 0,
            page: 0,
            layer: 0,
            cell,
            value: val,
            revision: rev,
            writer: [0; 32],
            sig: [0; 64],
        };
        r.sign(key);
        r
    }
    fn list(recs: &[TerrainRecord]) -> Vec<u8> {
        let mut map = BTreeMap::new();
        for r in recs {
            map.insert(r.key(), r.clone());
        }
        encode_list_terrain(&map)
    }

    #[test]
    fn terrain_merge_is_commutative_idempotent_and_associative() {
        let params = terrain_params();
        let k = key();
        let a = rec(1, 2, 10, &k);
        let b = rec(1, 3, 20, &k);
        let c = rec(2, 1, 30, &k);
        let ba = list(&[a.clone()]);
        let bb = list(&[b.clone()]);
        let bc = list(&[c.clone()]);
        let merge = |base: &[u8], delta: &[u8]| {
            update_terrain_state(&params, base, &[(delta.to_vec(), UpdateKind::Delta)]).unwrap()
        };
        // Commutative: both delivery orders reach the per-key max.
        assert_eq!(merge(&ba, &bb), merge(&bb, &ba));
        // Idempotent: replaying the same delta changes nothing.
        let ab = merge(&ba, &bb);
        assert_eq!(merge(&ab, &bb), ab);
        // Associative: grouping of independent deltas does not matter.
        let left = merge(&ab, &bc);
        let bc_merged = merge(&bb, &bc);
        let right = merge(&ba, &bc_merged);
        assert_eq!(left, right);
        // Higher revision wins regardless of arrival order.
        assert_eq!(ab, bb);
        // Full state update behaves like a delta.
        let rev = update_terrain_state(&params, &ba, &[(bb.clone(), UpdateKind::State)]).unwrap();
        assert_eq!(rev, ab);
        // Tamper/oversize checks are covered by malformed_and_oversize_records_are_rejected.
    }

    #[test]
    fn delta_round_trip_and_summary() {
        let params = terrain_params();
        let k = key();
        let state = list(&[rec(1, 1, 10, &k), rec(2, 2, 20, &k)]);
        let sum = summarize_terrain_state(&params, &state).unwrap();
        assert_eq!(decode_summary(&sum).unwrap().entries.len(), 2);
        let partial = list(&[rec(1, 1, 10, &k)]);
        let psum = summarize_terrain_state(&params, &partial).unwrap();
        let delta = terrain_state_delta(&params, &state, &psum).unwrap();
        let merged = update_terrain_state(&params, &partial, &[(delta, UpdateKind::Delta)]).unwrap();
        assert_eq!(merged, state);
        let equal = terrain_state_delta(&params, &state, &sum).unwrap();
        assert_eq!(equal, list(&[]));
    }

    #[test]
    fn malformed_and_oversize_records_are_rejected() {
        let params = terrain_params();
        let k = key();
        let valid = list(&[rec(1, 1, 10, &k)]);
        let mut tampered = valid.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert!(validate_terrain_state(&params, &tampered).is_err());
        let mut r = rec(1, 1, 10, &k);
        r.value = 99_999;
        let bad = list(&[r]);
        assert!(validate_terrain_state(&params, &bad).is_err());
    }

    #[test]
    fn entity_merge_max_per_slot() {
        let k = key();
        let pk = k.verifying_key().to_bytes();
        let params = Params::Entities {
            world_id: [2; 32],
            epoch: 1,
            cx: 0,
            cz: 0,
            page: 0,
            owner: pk,
            writers: vec![pk],
        };
        let mut a = EntityRecord {
            world_id: [2; 32],
            epoch: 1,
            cx: 0,
            cz: 0,
            page: 0,
            slot: 3,
            template: 1,
            entity_id: [1; 16],
            x: 0,
            y: 0,
            z: 0,
            rot: 0,
            scale: 1024,
            state: 1,
            asset_hash: [0; 32],
            revision: 1,
            writer: [0; 32],
            sig: [0; 64],
        };
        let mut b = a.clone();
        b.revision = 2;
        b.state = 0;
        a.sign(&k);
        b.sign(&k);
        let map_a = {
            let mut m = BTreeMap::new();
            m.insert(3, a);
            encode_list_entity(&m)
        };
        let map_b = {
            let mut m = BTreeMap::new();
            m.insert(3, b);
            encode_list_entity(&m)
        };
        let merged =
            update_entity_state(&params, &map_a, &[(map_b.clone(), UpdateKind::Delta)]).unwrap();
        assert_eq!(merged, map_b);
        let merged2 =
            update_entity_state(&params, &map_b, &[(map_a.clone(), UpdateKind::Delta)]).unwrap();
        assert_eq!(merged, merged2);
    }
}
