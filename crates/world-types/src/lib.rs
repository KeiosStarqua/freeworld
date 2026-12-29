//! Shared immutable constants and hashing for FreeWorld World Storage Protocol v1.
pub const PROTOCOL: &str = "freeworld/world-storage/1";
pub const GENERATOR_ID: &str = "fw-geography-1";

pub const CHUNK_SIZE: i32 = 32;
pub const REGION_SIZE_CHUNKS: i32 = 32;
pub const REGION_SIZE: i32 = CHUNK_SIZE * REGION_SIZE_CHUNKS;
pub const HEIGHT_UNIT_DENOMINATOR: i32 = 8;

pub const MIN_COORD: i32 = -1_048_576;
pub const MAX_COORD: i32 = 1_048_575;
pub const SEA_LEVEL: i32 = 0;
pub const MIN_HEIGHT: i32 = -2048;
pub const MAX_HEIGHT: i32 = 8192;

pub const MAX_TERRAIN_CELLS: u16 = 256;
pub const MAX_ENTITY_PAGE_SLOTS: u16 = 64;
pub const MAX_TEMPLATE_ID: u16 = 15;
pub const MAX_MANIFEST_HASHES: u16 = 64;
pub const MAX_WRITERS: usize = 16;

pub const NO_WATER: i32 = i32::MIN;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
pub struct Hash32(pub [u8; 32]);

impl Hash32 {
    pub fn from_hex(s: &str) -> Option<Self> {
        if s.len() != 64 {
            return None;
        }
        let mut out = [0u8; 32];
        hex::decode_to_slice(s, &mut out).ok()?;
        Some(Self(out))
    }
    pub fn hex(&self) -> String {
        hex::encode(self.0)
    }
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

/// Domain-separated, length-prefixed BLAKE3 hash.
pub fn hash_domain(domain: &str, parts: &[&[u8]]) -> Hash32 {
    let mut h = blake3::Hasher::new();
    h.update(domain.as_bytes());
    h.update(&[0u8]);
    for part in parts {
        h.update(&(part.len() as u32).to_be_bytes());
        h.update(part);
    }
    let out = h.finalize();
    let mut bytes = [0u8; 32];
    bytes.copy_from_slice(out.as_bytes());
    Hash32(bytes)
}

/// Application-level World ID = BLAKE3(domain || creator_pk || world_nonce).
pub fn world_id(creator_pk: &[u8; 32], nonce: &[u8; 32]) -> Hash32 {
    hash_domain("freeworld/world-storage/1/world-id", &[creator_pk, nonce])
}

/// Signature/projection domain for a WSv1 game contract instance.
pub fn game_domain(world_id: &[u8; 32], epoch: u32) -> String {
    format!("freeworld/v1/ws1-{}-e{}", hex::encode(&world_id[..8]), epoch)
}

pub fn valid_coord(v: i32) -> bool {
    (MIN_COORD..=MAX_COORD).contains(&v)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Bounds {
    pub min_x: i32,
    pub max_x: i32,
    pub min_z: i32,
    pub max_z: i32,
}

impl Default for Bounds {
    fn default() -> Self {
        Self {
            min_x: MIN_COORD,
            max_x: MAX_COORD,
            min_z: MIN_COORD,
            max_z: MAX_COORD,
        }
    }
}

impl Bounds {
    pub fn valid(&self) -> bool {
        self.min_x >= MIN_COORD
            && self.max_x <= MAX_COORD
            && self.min_z >= MIN_COORD
            && self.max_z <= MAX_COORD
            && self.min_x <= self.max_x
            && self.min_z <= self.max_z
    }
    pub fn contains(&self, x: i32, z: i32) -> bool {
        x >= self.min_x && x <= self.max_x && z >= self.min_z && z <= self.max_z
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_domain_format() {
        let mut id = [0u8; 32];
        id[..8].copy_from_slice(&[0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]);
        assert_eq!(
            game_domain(&id, 1),
            "freeworld/v1/ws1-0123456789abcdef-e1"
        );
        assert_eq!(
            game_domain(&id, 42),
            "freeworld/v1/ws1-0123456789abcdef-e42"
        );
    }
}
