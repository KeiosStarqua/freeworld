//! Integer-only generation. Heights are in eighths of a tile. Sea level is zero.
pub const R: i32 = 72;
pub fn mix(mut n: u32) -> u32 {
    n ^= n >> 16;
    n = n.wrapping_mul(0x7feb352d);
    n ^= n >> 15;
    n = n.wrapping_mul(0x846ca68b);
    n ^ (n >> 16)
}
pub fn roll(seed: u32, x: i32, z: i32) -> u32 {
    mix(seed ^ (x as u32).wrapping_mul(0x9e3779b9) ^ (z as u32).wrapping_mul(0x85ebca6b))
}
fn noise(seed: u32, x: i32, z: i32, scale: i32) -> i32 {
    let (a, b) = (x.div_euclid(scale), z.div_euclid(scale));
    let (u, v) = (x.rem_euclid(scale), z.rem_euclid(scale));
    let get = |i, j| (roll(seed, i, j) % 201) as i32 - 100;
    let row = |j| get(a, j) * (scale - u) + get(a + 1, j) * u;
    (row(b) * (scale - v) + row(b + 1) * v) / (scale * scale)
}
// Resources: 0 clear, 1 pine, 2 stone, 3 grass, 4 crystals, 5 broadleaf.
pub fn tile(seed: u32, x: i32, z: i32) -> (i32, u8) {
    let d = x * x + z * z;
    let rugged = noise(seed, x, z, 14);
    let small = noise(seed ^ 45, x, z, 5);
    let ridge = |cx: i32, cz: i32, h: i32| {
        (h - (((x - cx) * (x - cx) + (z - cz) * (z - cz)) * 12).isqrt()).max(0)
    };
    let peaks = ridge(-23, -30, 94)
        .max(ridge(18, -39, 108))
        .max(ridge(34, -31, 80))
        .max(ridge(-33, 19, 76))
        .max(ridge(31, 28, 62));
    let mut height = 11 + rugged / 9 + small / 19 + peaks;
    height = height.min((3450 - d) / 36 + small / 7 + rugged / 5);
    let river = (x + 8 - (z + 10).abs() / 5 - noise(seed ^ 235, 0, z, 16) / 17).abs();
    height = height.min((river - 2) * 4 - 1 + small / 40);
    if x.abs() <= 4 && (z - 8).abs() <= 4 {
        height = 9 + (z - 8) / 3;
    }
    let r = roll(seed ^ 1222, x, z) % 100;
    let mut resource = if height <= 3 || height >= 68 {
        0
    } else if r < if height > 24 { 7 } else { 2 } {
        4
    } else if r < if height > 24 { 32 } else { 9 } {
        2
    } else if r < (24 + noise(seed ^ 99, x, z, 9) / 5).clamp(12, 42) as u32 {
        if height > 18 || r % 3 == 0 {
            1
        } else {
            5
        }
    } else if (48..59).contains(&r) {
        3
    } else {
        0
    };
    if x.abs() <= 4 && (z - 8).abs() <= 4 {
        resource = match (x, z) {
            (0, 7) | (-3, 6) | (3, 4) => 1,
            (2, 7) | (-3, 9) => 2,
            (-1, 8) | (2, 6) => 3,
            (4, 9) => 4,
            (-4, 5) | (3, 10) => 5,
            _ => 0,
        };
    }
    (height, resource)
}
#[cfg(not(feature = "contract"))]
pub fn grid(seed: u32) -> Vec<(i32, u8)> {
    (-R..=R)
        .flat_map(|z| (-R..=R).map(move |x| tile(seed, x, z)))
        .collect()
}
