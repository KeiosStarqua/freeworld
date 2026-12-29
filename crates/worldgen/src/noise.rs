//! Integer-only value noise and fixed-point fBm (no floating point in authoritative branches).
use crate::hash::signed;

const FP: i64 = 65_536;

fn floor_div_i64(a: i64, b: i64) -> i64 {
    let q = a / b;
    if a % b != 0 && ((a < 0) != (b < 0)) {
        q - 1
    } else {
        q
    }
}

fn smooth(t: i64) -> i64 {
    // t in [0, FP]
    (t * t * (3 * FP - 2 * t)) / (FP * FP)
}

fn lerp(a: i64, b: i64, t: i64) -> i64 {
    a + ((b - a) * t) / FP
}

/// Value noise in [-1_000_000, 1_000_000]; x/z are 16.16 fixed-point tile coordinates.
pub fn value_noise(
    seed: &[u8; 16],
    purpose: &str,
    x_fp: i64,
    z_fp: i64,
    scale_tiles: i64,
    salt: u32,
) -> i64 {
    let scale = scale_tiles.max(1) * FP;
    let gx = floor_div_i64(x_fp, scale);
    let gz = floor_div_i64(z_fp, scale);
    let fx = x_fp - gx * scale;
    let fz = z_fp - gz * scale;
    let tx = smooth((fx * FP) / scale);
    let tz = smooth((fz * FP) / scale);
    let a = signed(seed, purpose, gx, gz, salt);
    let b = signed(seed, purpose, gx + 1, gz, salt);
    let c = signed(seed, purpose, gx, gz + 1, salt);
    let d = signed(seed, purpose, gx + 1, gz + 1, salt);
    lerp(lerp(a, b, tx), lerp(c, d, tx), tz)
}

/// Normalized fixed-point fBm in [-1_000_000, 1_000_000].
pub fn fbm(
    seed: &[u8; 16],
    purpose: &str,
    x: i32,
    z: i32,
    base_scale: i64,
    octaves: u32,
) -> i64 {
    let xf = x as i64 * FP;
    let zf = z as i64 * FP;
    let mut scale = base_scale.max(1);
    let mut amp: i64 = 1_000_000;
    let mut sum: i64 = 0;
    let mut max_sum: i64 = 0;
    for i in 0..octaves.max(1) {
        let v = value_noise(seed, purpose, xf, zf, scale, i);
        sum += v * amp;
        max_sum += 1_000_000 * amp;
        amp /= 2;
        scale = (scale / 2).max(1);
    }
    if max_sum == 0 {
        0
    } else {
        (sum * 1_000_000) / max_sum
    }
}

/// Ridged noise in [-1_000_000, 1_000_000] (peaks where value noise crosses zero).
pub fn ridged(
    seed: &[u8; 16],
    purpose: &str,
    x: i32,
    z: i32,
    base_scale: i64,
    octaves: u32,
) -> i64 {
    let xf = x as i64 * FP;
    let zf = z as i64 * FP;
    let mut scale = base_scale.max(1);
    let mut amp: i64 = 1_000_000;
    let mut sum: i64 = 0;
    let mut max_sum: i64 = 0;
    for i in 0..octaves.max(1) {
        let v = value_noise(seed, purpose, xf, zf, scale, i);
        let r = 1_000_000 - v.abs();
        sum += (r * 2 - 1_000_000) * amp;
        max_sum += 1_000_000 * amp;
        amp /= 2;
        scale = (scale / 2).max(1);
    }
    if max_sum == 0 {
        0
    } else {
        (sum * 1_000_000) / max_sum
    }
}
