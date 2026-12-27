//! Each atlas gets a distinct Freenet instance and signature domain. Additional
//! presets are data, never code downloaded from another player.
pub struct Profile {
    pub seed: u32,
    pub yield_rate: u8,
    pub grow: u8,
    pub commons: bool,
}
pub fn parse(domain: &str) -> super::Result<Profile> {
    let mut fields = domain
        .strip_prefix("freeworld/v1/")
        .ok_or("Invalid atlas")?
        .split('/');
    let name = fields.next().ok_or("Atlas name missing")?;
    if name.is_empty()
        || name.len() > 24
        || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("Invalid atlas name");
    }
    let Some(seed) = fields.next() else {
        return Ok(Profile {
            seed: 7351,
            yield_rate: 1,
            grow: 2,
            commons: false,
        });
    };
    let seed = seed.parse().map_err(|_| "Invalid seed")?;
    let yield_rate = fields
        .next()
        .and_then(|v| v.parse().ok())
        .filter(|n| (1..=4).contains(n))
        .ok_or("Yield must be 1 to 4")?;
    let grow = fields
        .next()
        .and_then(|v| v.parse().ok())
        .filter(|n| (1..=6).contains(n))
        .ok_or("Waterings must be 1 to 6")?;
    let commons = match fields.next() {
        Some("open") => true,
        Some("town") => false,
        _ => return Err("Land must be open or town"),
    };
    if fields.next().is_some() {
        return Err("Unexpected profile data");
    }
    Ok(Profile {
        seed,
        yield_rate,
        grow,
        commons,
    })
}
