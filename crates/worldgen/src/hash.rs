//! Purpose-separated deterministic hash streams for generation.
pub fn stream_u64(seed: &[u8; 16], purpose: &str, x: i64, z: i64, salt: u32) -> u64 {
    let mut h = blake3::Hasher::new();
    h.update(b"freeworld/world-storage/1/generator\0");
    h.update(purpose.as_bytes());
    h.update(&[0u8]);
    h.update(seed);
    h.update(&x.to_le_bytes());
    h.update(&z.to_le_bytes());
    h.update(&salt.to_le_bytes());
    let out = h.finalize();
    let b = out.as_bytes();
    u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]])
}

/// Signed fixed-point value in [-1_000_000, 1_000_000].
pub fn signed(seed: &[u8; 16], purpose: &str, x: i64, z: i64, salt: u32) -> i64 {
    (stream_u64(seed, purpose, x, z, salt) % 2_000_001) as i64 - 1_000_000
}

/// Unsigned unit fraction in [0, u32::MAX].
pub fn unit32(seed: &[u8; 16], purpose: &str, x: i64, z: i64, salt: u32) -> u32 {
    (stream_u64(seed, purpose, x, z, salt) >> 32) as u32
}
