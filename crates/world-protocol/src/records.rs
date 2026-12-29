//! Canonical signed records and epoch config for World Storage Protocol v1.
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use freeworld_world_types::{
    Bounds, MAX_HEIGHT, MAX_MANIFEST_HASHES, MAX_TEMPLATE_ID, MIN_HEIGHT, NO_WATER,
};

use crate::codec::{Reader, Writer};
use crate::params::Params;

pub const SIGN_PREFIX: &[u8] = b"freeworld/world-storage/1/sign\0";
pub const RECORD_VERSION: u8 = 1;
pub const TYPE_TERRAIN: u8 = 1;
pub const TYPE_ENTITY: u8 = 2;
pub const TYPE_HEAD: u8 = 3;
pub const TYPE_EPOCH: u8 = 4;
pub const TYPE_MANIFEST: u8 = 5;

pub const TERRAIN_LAYER_HEIGHT: u8 = 0;
pub const TERRAIN_LAYER_MATERIAL: u8 = 1;
pub const TERRAIN_LAYER_WATER: u8 = 2;
pub const TERRAIN_LAYER_RESET: u8 = 3;

pub const TERRAIN_RECORD_LEN: usize = 159;
pub const ENTITY_RECORD_LEN: usize = 221;
pub const HEAD_RECORD_LEN: usize = 174;

pub fn verify_signature(pk: &[u8; 32], msg: &[u8], sig: &[u8; 64]) -> bool {
    let Ok(vk) = VerifyingKey::from_bytes(pk) else {
        return false;
    };
    vk.verify_strict(msg, &Signature::from_bytes(sig)).is_ok()
}

pub fn record_hash(bytes: &[u8]) -> [u8; 32] {
    *blake3::hash(bytes).as_bytes()
}

pub fn hash32(data: &[u8]) -> [u8; 32] {
    record_hash(data)
}

fn signing_message(payload: &[u8]) -> Vec<u8> {
    let mut msg = Vec::with_capacity(SIGN_PREFIX.len() + payload.len());
    msg.extend_from_slice(SIGN_PREFIX);
    msg.extend_from_slice(payload);
    msg
}

pub fn sign_payload(key: &SigningKey, payload: &[u8]) -> [u8; 64] {
    key.sign(&signing_message(payload)).to_bytes()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TerrainRecord {
    pub world_id: [u8; 32],
    pub epoch: u32,
    pub cx: i32,
    pub cz: i32,
    pub page: u16,
    pub layer: u8,
    pub cell: u16,
    pub value: i32,
    pub revision: u64,
    pub writer: [u8; 32],
    pub sig: [u8; 64],
}

impl TerrainRecord {
    pub fn signed_bytes(&self) -> Vec<u8> {
        let mut w = Writer::new();
        w.u8(RECORD_VERSION)
            .u8(TYPE_TERRAIN)
            .bytes(&self.world_id)
            .u32(self.epoch)
            .i32(self.cx)
            .i32(self.cz)
            .u16(self.page)
            .u8(self.layer)
            .u16(self.cell)
            .i32(self.value)
            .u64(self.revision)
            .bytes(&self.writer);
        w.into_vec()
    }
    pub fn encode(&self) -> Vec<u8> {
        let mut v = self.signed_bytes();
        v.extend_from_slice(&self.sig);
        v
    }
    pub fn decode(b: &[u8]) -> Result<Self, &'static str> {
        if b.len() != TERRAIN_RECORD_LEN {
            return Err("Bad terrain record length");
        }
        let mut r = Reader::new(b);
        let ver = r.u8()?;
        let ty = r.u8()?;
        if ver != RECORD_VERSION || ty != TYPE_TERRAIN {
            return Err("Bad terrain record header");
        }
        let world_id = r.array::<32>()?;
        let epoch = r.u32()?;
        let cx = r.i32()?;
        let cz = r.i32()?;
        let page = r.u16()?;
        let layer = r.u8()?;
        let cell = r.u16()?;
        let value = r.i32()?;
        let revision = r.u64()?;
        let writer = r.array::<32>()?;
        let sig = r.array::<64>()?;
        r.finish()?;
        Ok(Self {
            world_id,
            epoch,
            cx,
            cz,
            page,
            layer,
            cell,
            value,
            revision,
            writer,
            sig,
        })
    }
    pub fn verify(&self) -> bool {
        verify_signature(&self.writer, &signing_message(&self.signed_bytes()), &self.sig)
    }
    pub fn sign(&mut self, key: &SigningKey) {
        self.writer = key.verifying_key().to_bytes();
        self.sig = sign_payload(key, &self.signed_bytes());
    }
    pub fn key(&self) -> u16 {
        self.cell
    }
    pub fn rank(&self) -> (u64, [u8; 32], [u8; 32]) {
        (self.revision, self.writer, record_hash(&self.encode()))
    }
    pub fn validate(&self, params: &Params) -> Result<(), &'static str> {
        let Params::Terrain {
            world_id,
            epoch,
            cx,
            cz,
            page,
            layer,
            writers,
            ..
        } = params
        else {
            return Err("Terrain record with wrong params kind");
        };
        if &self.world_id != world_id
            || self.epoch != *epoch
            || self.cx != *cx
            || self.cz != *cz
            || self.page != *page
            || self.layer != *layer
        {
            return Err("Terrain record shard binding mismatch");
        }
        if self.cell >= 256 {
            return Err("Terrain cell out of range");
        }
        if writers.binary_search(&self.writer).is_err() {
            return Err("Unauthorized terrain writer");
        }
        let value_ok = match self.layer {
            TERRAIN_LAYER_HEIGHT => {
                (MIN_HEIGHT..=MAX_HEIGHT).contains(&self.value)
            }
            TERRAIN_LAYER_MATERIAL => (0..=6).contains(&self.value),
            TERRAIN_LAYER_WATER => {
                self.value == NO_WATER || (MIN_HEIGHT..=MAX_HEIGHT).contains(&self.value)
            }
            TERRAIN_LAYER_RESET => self.value == 0,
            _ => false,
        };
        if !value_ok {
            return Err("Terrain value out of range");
        }
        if !self.verify() {
            return Err("Bad terrain signature");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EntityRecord {
    pub world_id: [u8; 32],
    pub epoch: u32,
    pub cx: i32,
    pub cz: i32,
    pub page: u16,
    pub slot: u16,
    pub template: u16,
    pub entity_id: [u8; 16],
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub rot: u16,
    pub scale: u16,
    pub state: u8,
    pub asset_hash: [u8; 32],
    pub revision: u64,
    pub writer: [u8; 32],
    pub sig: [u8; 64],
}

impl EntityRecord {
    pub fn signed_bytes(&self) -> Vec<u8> {
        let mut w = Writer::new();
        w.u8(RECORD_VERSION)
            .u8(TYPE_ENTITY)
            .bytes(&self.world_id)
            .u32(self.epoch)
            .i32(self.cx)
            .i32(self.cz)
            .u16(self.page)
            .u16(self.slot)
            .u16(self.template)
            .bytes(&self.entity_id)
            .i32(self.x)
            .i32(self.y)
            .i32(self.z)
            .u16(self.rot)
            .u16(self.scale)
            .u8(self.state)
            .bytes(&self.asset_hash)
            .u64(self.revision)
            .bytes(&self.writer);
        w.into_vec()
    }
    pub fn encode(&self) -> Vec<u8> {
        let mut v = self.signed_bytes();
        v.extend_from_slice(&self.sig);
        v
    }
    pub fn decode(b: &[u8]) -> Result<Self, &'static str> {
        if b.len() != ENTITY_RECORD_LEN {
            return Err("Bad entity record length");
        }
        let mut r = Reader::new(b);
        if r.u8()? != RECORD_VERSION || r.u8()? != TYPE_ENTITY {
            return Err("Bad entity record header");
        }
        let world_id = r.array::<32>()?;
        let epoch = r.u32()?;
        let cx = r.i32()?;
        let cz = r.i32()?;
        let page = r.u16()?;
        let slot = r.u16()?;
        let template = r.u16()?;
        let entity_id = r.array::<16>()?;
        let x = r.i32()?;
        let y = r.i32()?;
        let z = r.i32()?;
        let rot = r.u16()?;
        let scale = r.u16()?;
        let state = r.u8()?;
        let asset_hash = r.array::<32>()?;
        let revision = r.u64()?;
        let writer = r.array::<32>()?;
        let sig = r.array::<64>()?;
        r.finish()?;
        Ok(Self {
            world_id,
            epoch,
            cx,
            cz,
            page,
            slot,
            template,
            entity_id,
            x,
            y,
            z,
            rot,
            scale,
            state,
            asset_hash,
            revision,
            writer,
            sig,
        })
    }
    pub fn verify(&self) -> bool {
        verify_signature(&self.writer, &signing_message(&self.signed_bytes()), &self.sig)
    }
    pub fn sign(&mut self, key: &SigningKey) {
        self.writer = key.verifying_key().to_bytes();
        self.sig = sign_payload(key, &self.signed_bytes());
    }
    pub fn key(&self) -> u16 {
        self.slot
    }
    pub fn rank(&self) -> (u64, [u8; 32], [u8; 32]) {
        (self.revision, self.writer, record_hash(&self.encode()))
    }
    pub fn validate(&self, params: &Params) -> Result<(), &'static str> {
        let Params::Entities {
            world_id,
            epoch,
            cx,
            cz,
            page,
            writers,
            ..
        } = params
        else {
            return Err("Entity record with wrong params kind");
        };
        if &self.world_id != world_id
            || self.epoch != *epoch
            || self.cx != *cx
            || self.cz != *cz
            || self.page != *page
        {
            return Err("Entity record shard binding mismatch");
        }
        if self.slot >= 64 {
            return Err("Entity slot out of range");
        }
        if self.template == 0 || self.template > MAX_TEMPLATE_ID {
            return Err("Unknown entity template");
        }
        if self.state > 1 || self.scale == 0 || self.scale > 8192 {
            return Err("Entity field out of range");
        }
        let limit = ((freeworld_world_types::MAX_COORD as i64) + 2) * 8;
        if (self.x as i64).abs() > limit || (self.z as i64).abs() > limit {
            return Err("Entity coordinate out of range");
        }
        if writers.binary_search(&self.writer).is_err() {
            return Err("Unauthorized entity writer");
        }
        if !self.verify() {
            return Err("Bad entity signature");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HeadRecord {
    pub world_id: [u8; 32],
    pub revision: u64,
    pub epoch: u32,
    pub config_hash: [u8; 32],
    pub owner: [u8; 32],
    pub sig: [u8; 64],
}

impl HeadRecord {
    pub fn signed_bytes(&self) -> Vec<u8> {
        let mut w = Writer::new();
        w.u8(RECORD_VERSION)
            .u8(TYPE_HEAD)
            .bytes(&self.world_id)
            .u64(self.revision)
            .u32(self.epoch)
            .bytes(&self.config_hash)
            .bytes(&self.owner);
        w.into_vec()
    }
    pub fn encode(&self) -> Vec<u8> {
        let mut v = self.signed_bytes();
        v.extend_from_slice(&self.sig);
        v
    }
    pub fn decode(b: &[u8]) -> Result<Self, &'static str> {
        if b.len() != HEAD_RECORD_LEN {
            return Err("Bad head record length");
        }
        let mut r = Reader::new(b);
        if r.u8()? != RECORD_VERSION || r.u8()? != TYPE_HEAD {
            return Err("Bad head record header");
        }
        let world_id = r.array::<32>()?;
        let revision = r.u64()?;
        let epoch = r.u32()?;
        let config_hash = r.array::<32>()?;
        let owner = r.array::<32>()?;
        let sig = r.array::<64>()?;
        r.finish()?;
        Ok(Self {
            world_id,
            revision,
            epoch,
            config_hash,
            owner,
            sig,
        })
    }
    pub fn verify(&self) -> bool {
        verify_signature(&self.owner, &signing_message(&self.signed_bytes()), &self.sig)
    }
    pub fn sign(&mut self, key: &SigningKey) {
        self.owner = key.verifying_key().to_bytes();
        self.sig = sign_payload(key, &self.signed_bytes());
    }
    pub fn rank(&self) -> (u64, [u8; 32], [u8; 32]) {
        (self.revision, self.owner, record_hash(&self.encode()))
    }
    pub fn validate(&self, params: &Params) -> Result<(), &'static str> {
        let Params::Head { world_id, owner } = params else {
            return Err("Head record with wrong params kind");
        };
        if &self.world_id != world_id || &self.owner != owner {
            return Err("Head binding mismatch");
        }
        if self.epoch == 0 {
            return Err("Head epoch must be positive");
        }
        if !self.verify() {
            return Err("Bad head signature");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EpochConfig {
    pub world_id: [u8; 32],
    pub epoch: u32,
    pub owner: [u8; 32],
    pub seed: [u8; 16],
    pub generator_id: String,
    pub artifact_hash: [u8; 32],
    pub bounds: Bounds,
    pub chunk_size: u16,
    pub region_size_chunks: u16,
    pub height_unit_denominator: u16,
    pub sea_level: i32,
    pub min_height: i32,
    pub max_height: i32,
    pub catalog_hash: [u8; 32],
    pub terrain_code_hash: [u8; 32],
    pub entities_code_hash: [u8; 32],
    pub policy_mode: u8,
    pub writers: Vec<[u8; 32]>,
    pub previous_epoch: Option<u32>,
}

impl EpochConfig {
    pub fn encode_payload(&self) -> Result<Vec<u8>, &'static str> {
        if self.generator_id.is_empty() || self.generator_id.len() > 64 {
            return Err("Bad generator id");
        }
        if self.writers.len() > 16 || !self.writers.windows(2).all(|w| w[0] < w[1]) {
            return Err("Bad epoch writers");
        }
        if !self.bounds.valid() || self.min_height > self.sea_level || self.max_height < self.sea_level {
            return Err("Bad epoch bounds");
        }
        let mut w = Writer::new();
        w.u8(RECORD_VERSION)
            .u8(TYPE_EPOCH)
            .bytes(&self.world_id)
            .u32(self.epoch)
            .bytes(&self.owner)
            .bytes(&self.seed)
            .u8(self.generator_id.len() as u8)
            .bytes(self.generator_id.as_bytes())
            .bytes(&self.artifact_hash)
            .i32(self.bounds.min_x)
            .i32(self.bounds.max_x)
            .i32(self.bounds.min_z)
            .i32(self.bounds.max_z)
            .u16(self.chunk_size)
            .u16(self.region_size_chunks)
            .u16(self.height_unit_denominator)
            .i32(self.sea_level)
            .i32(self.min_height)
            .i32(self.max_height)
            .bytes(&self.catalog_hash)
            .bytes(&self.terrain_code_hash)
            .bytes(&self.entities_code_hash)
            .u8(self.policy_mode)
            .u8(self.writers.len() as u8);
        for wkey in &self.writers {
            w.bytes(wkey);
        }
        match self.previous_epoch {
            Some(e) => {
                w.u8(1).u32(e);
            }
            None => {
                w.u8(0);
            }
        }
        Ok(w.into_vec())
    }

    pub fn decode_payload(b: &[u8]) -> Result<Self, &'static str> {
        let mut r = Reader::new(b);
        if r.u8()? != RECORD_VERSION || r.u8()? != TYPE_EPOCH {
            return Err("Bad epoch header");
        }
        let world_id = r.array::<32>()?;
        let epoch = r.u32()?;
        let owner = r.array::<32>()?;
        let seed = r.array::<16>()?;
        let glen = r.u8()? as usize;
        if glen == 0 || glen > 64 {
            return Err("Bad generator id");
        }
        let gen_bytes = r.take(glen)?;
        let generator_id = std::str::from_utf8(gen_bytes)
            .map_err(|_| "Bad generator id")?
            .to_string();
        let artifact_hash = r.array::<32>()?;
        let bounds = Bounds {
            min_x: r.i32()?,
            max_x: r.i32()?,
            min_z: r.i32()?,
            max_z: r.i32()?,
        };
        let chunk_size = r.u16()?;
        let region_size_chunks = r.u16()?;
        let height_unit_denominator = r.u16()?;
        let sea_level = r.i32()?;
        let min_height = r.i32()?;
        let max_height = r.i32()?;
        let catalog_hash = r.array::<32>()?;
        let terrain_code_hash = r.array::<32>()?;
        let entities_code_hash = r.array::<32>()?;
        let policy_mode = r.u8()?;
        let count = r.u8()? as usize;
        if count > 16 {
            return Err("Too many epoch writers");
        }
        let mut writers = Vec::with_capacity(count);
        for _ in 0..count {
            writers.push(r.array::<32>()?);
        }
        let previous_epoch = match r.u8()? {
            0 => None,
            1 => Some(r.u32()?),
            _ => return Err("Bad previousEpoch flag"),
        };
        r.finish()?;
        let cfg = Self {
            world_id,
            epoch,
            owner,
            seed,
            generator_id,
            artifact_hash,
            bounds,
            chunk_size,
            region_size_chunks,
            height_unit_denominator,
            sea_level,
            min_height,
            max_height,
            catalog_hash,
            terrain_code_hash,
            entities_code_hash,
            policy_mode,
            writers,
            previous_epoch,
        };
        if cfg.encode_payload()? != b {
            return Err("Noncanonical epoch config");
        }
        if cfg.epoch == 0
            || cfg.chunk_size != 32
            || cfg.region_size_chunks != 32
            || cfg.height_unit_denominator != 8
            || cfg.policy_mode != 1
        {
            return Err("Unsupported epoch config value");
        }
        Ok(cfg)
    }

    pub fn digest(&self) -> Result<[u8; 32], &'static str> {
        Ok(hash32(&self.encode_payload()?))
    }
}

pub fn epoch_state(payload: &[u8], key: &SigningKey) -> Vec<u8> {
    let mut out = payload.to_vec();
    out.extend_from_slice(&sign_payload(key, payload));
    out
}

pub fn validate_epoch_state(params: &Params, state: &[u8]) -> Result<(), &'static str> {
    let Params::Epoch {
        world_id,
        epoch,
        owner,
        config_digest,
    } = params
    else {
        return Err("Epoch state with wrong params kind");
    };
    if state.len() < 2 + 64 {
        return Err("Bad epoch state length");
    }
    let (payload, sig_bytes) = state.split_at(state.len() - 64);
    let mut sig = [0u8; 64];
    sig.copy_from_slice(sig_bytes);
    if hash32(payload) != *config_digest {
        return Err("Epoch config digest mismatch");
    }
    if !verify_signature(owner, &signing_message(payload), &sig) {
        return Err("Bad epoch signature");
    }
    let cfg = EpochConfig::decode_payload(payload)?;
    if &cfg.world_id != world_id || cfg.epoch != *epoch || &cfg.owner != owner {
        return Err("Epoch binding mismatch");
    }
    Ok(())
}

pub fn update_epoch_state(
    params: &Params,
    current: &[u8],
    updates: &[Vec<u8>],
) -> Result<Vec<u8>, &'static str> {
    if !current.is_empty() {
        validate_epoch_state(params, current)?;
    }
    let mut state = current.to_vec();
    for u in updates {
        validate_epoch_state(params, u)?;
        if state.is_empty() {
            state = u.clone();
        } else if state != *u {
            return Err("WorldEpoch is immutable");
        }
    }
    Ok(state)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManifestRecord {
    pub world_id: [u8; 32],
    pub slot: u16,
    pub revision: u64,
    pub root: [u8; 32],
    pub content_hashes: Vec<[u8; 32]>,
    pub author: [u8; 32],
    pub sig: [u8; 64],
}

impl ManifestRecord {
    pub fn signed_bytes(&self) -> Vec<u8> {
        let mut w = Writer::new();
        w.u8(RECORD_VERSION)
            .u8(TYPE_MANIFEST)
            .bytes(&self.world_id)
            .u16(self.slot)
            .u64(self.revision)
            .bytes(&self.root)
            .u16(self.content_hashes.len() as u16);
        for h in &self.content_hashes {
            w.bytes(h);
        }
        w.bytes(&self.author);
        w.into_vec()
    }
    pub fn encode(&self) -> Vec<u8> {
        let mut v = self.signed_bytes();
        v.extend_from_slice(&self.sig);
        v
    }
    pub fn decode(b: &[u8]) -> Result<Self, &'static str> {
        if b.len() < 174 {
            return Err("Bad manifest length");
        }
        let mut r = Reader::new(b);
        if r.u8()? != RECORD_VERSION || r.u8()? != TYPE_MANIFEST {
            return Err("Bad manifest header");
        }
        let world_id = r.array::<32>()?;
        let slot = r.u16()?;
        let revision = r.u64()?;
        let root = r.array::<32>()?;
        let count = r.u16()? as usize;
        if count > MAX_MANIFEST_HASHES as usize {
            return Err("Too many manifest hashes");
        }
        let mut hashes = Vec::with_capacity(count);
        for _ in 0..count {
            hashes.push(r.array::<32>()?);
        }
        let author = r.array::<32>()?;
        let sig = r.array::<64>()?;
        r.finish()?;
        Ok(Self {
            world_id,
            slot,
            revision,
            root,
            content_hashes: hashes,
            author,
            sig,
        })
    }
    pub fn verify(&self) -> bool {
        verify_signature(&self.author, &signing_message(&self.signed_bytes()), &self.sig)
    }
    pub fn sign(&mut self, key: &SigningKey) {
        self.author = key.verifying_key().to_bytes();
        self.sig = sign_payload(key, &self.signed_bytes());
    }
    pub fn rank(&self) -> (u64, [u8; 32], [u8; 32]) {
        (self.revision, self.author, record_hash(&self.encode()))
    }
    pub fn validate(&self, params: &Params) -> Result<(), &'static str> {
        let Params::Manifest {
            world_id,
            author,
            slot,
        } = params
        else {
            return Err("Manifest record with wrong params kind");
        };
        if &self.world_id != world_id || &self.author != author || self.slot != *slot {
            return Err("Manifest binding mismatch");
        }
        if self.content_hashes.len() > MAX_MANIFEST_HASHES as usize
            || !self.content_hashes.windows(2).all(|w| w[0] < w[1])
        {
            return Err("Bad manifest hash list");
        }
        if !self.verify() {
            return Err("Bad manifest signature");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::params::Params;

    fn key() -> SigningKey {
        SigningKey::from_bytes(&[7u8; 32])
    }

    fn terrain_params() -> Params {
        let pk = key().verifying_key().to_bytes();
        Params::Terrain {
            world_id: [1; 32],
            epoch: 2,
            cx: -1,
            cz: 0,
            page: 1,
            layer: 0,
            owner: pk,
            writers: vec![pk],
        }
    }

    #[test]
    fn terrain_record_round_trip_and_verify() {
        let params = terrain_params();
        let mut r = TerrainRecord {
            world_id: [1; 32],
            epoch: 2,
            cx: -1,
            cz: 0,
            page: 1,
            layer: 0,
            cell: 255,
            value: 24,
            revision: 17,
            writer: [0; 32],
            sig: [0; 64],
        };
        r.sign(&key());
        assert_eq!(r.encode().len(), TERRAIN_RECORD_LEN);
        let decoded = TerrainRecord::decode(&r.encode()).unwrap();
        assert_eq!(decoded, r);
        assert!(decoded.verify());
        decoded.validate(&params).unwrap();
        let mut tampered = decoded.clone();
        tampered.value = 25;
        assert!(!tampered.verify());
        assert!(tampered.validate(&params).is_err());
    }

    #[test]
    fn entity_record_round_trip() {
        let pk = key().verifying_key().to_bytes();
        let params = Params::Entities {
            world_id: [2; 32],
            epoch: 1,
            cx: -1,
            cz: 3,
            page: 0,
            owner: pk,
            writers: vec![pk],
        };
        let mut e = EntityRecord {
            world_id: [2; 32],
            epoch: 1,
            cx: -1,
            cz: 3,
            page: 0,
            slot: 63,
            template: 5,
            entity_id: [9; 16],
            x: -8,
            y: 32,
            z: 24,
            rot: 1000,
            scale: 1024,
            state: 1,
            asset_hash: [0; 32],
            revision: 1,
            writer: [0; 32],
            sig: [0; 64],
        };
        e.sign(&key());
        assert_eq!(e.encode().len(), ENTITY_RECORD_LEN);
        let d = EntityRecord::decode(&e.encode()).unwrap();
        assert_eq!(d, e);
        d.validate(&params).unwrap();
    }

    #[test]
    fn head_and_manifest_round_trip() {
        let pk = key().verifying_key().to_bytes();
        let hp = Params::Head {
            world_id: [3; 32],
            owner: pk,
        };
        let mut h = HeadRecord {
            world_id: [3; 32],
            revision: 2,
            epoch: 1,
            config_hash: [4; 32],
            owner: [0; 32],
            sig: [0; 64],
        };
        h.sign(&key());
        assert_eq!(HeadRecord::decode(&h.encode()).unwrap(), h);
        h.validate(&hp).unwrap();

        let mp = Params::Manifest {
            world_id: [5; 32],
            author: pk,
            slot: 4,
        };
        let mut m = ManifestRecord {
            world_id: [5; 32],
            slot: 4,
            revision: 9,
            root: [6; 32],
            content_hashes: vec![[1; 32], [2; 32]],
            author: [0; 32],
            sig: [0; 64],
        };
        m.sign(&key());
        assert_eq!(ManifestRecord::decode(&m.encode()).unwrap(), m);
        m.validate(&mp).unwrap();
    }

    #[test]
    fn epoch_state_is_immutable_and_signed() {
        let pk = key().verifying_key().to_bytes();
        let cfg = EpochConfig {
            world_id: [8; 32],
            epoch: 1,
            owner: pk,
            seed: [9; 16],
            generator_id: "fw-geography-1".into(),
            artifact_hash: [1; 32],
            bounds: Bounds::default(),
            chunk_size: 32,
            region_size_chunks: 32,
            height_unit_denominator: 8,
            sea_level: 0,
            min_height: -2048,
            max_height: 8192,
            catalog_hash: [2; 32],
            terrain_code_hash: [3; 32],
            entities_code_hash: [4; 32],
            policy_mode: 1,
            writers: vec![pk],
            previous_epoch: None,
        };
        let payload = cfg.encode_payload().unwrap();
        let state = epoch_state(&payload, &key());
        let params = Params::Epoch {
            world_id: [8; 32],
            epoch: 1,
            owner: pk,
            config_digest: cfg.digest().unwrap(),
        };
        validate_epoch_state(&params, &state).unwrap();
        assert_eq!(
            update_epoch_state(&params, &[], &[state.clone()]).unwrap(),
            state
        );
        let other = Params::Epoch {
            world_id: [8; 32],
            epoch: 1,
            owner: pk,
            config_digest: [0; 32],
        };
        assert!(validate_epoch_state(&other, &state).is_err());
    }
}
