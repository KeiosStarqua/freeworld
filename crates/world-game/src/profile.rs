//! Each atlas gets a distinct Freenet instance and signature domain. Additional
//! presets are data, never code downloaded from another player.
pub struct Profile {
    pub seed: u32,
    pub yield_rate: u8,
    pub grow: u8,
    pub commons: bool,
    /// WSv1 domains use the canonical `fw-geography-1` world; legacy domains keep the finite map.
    pub canonical: bool,
    /// Experimental canonical `strata-terrace-1` profile (feature-gated).
    #[cfg(terrace_profile)]
    pub terrain_profile: u8,
}

fn default_profile() -> Profile {
    Profile {
        seed: 7351,
        yield_rate: 1,
        grow: 2,
        commons: false,
        canonical: false,
        #[cfg(terrace_profile)]
        terrain_profile: 0,
    }
}

/// WSv1 game domains are `freeworld/v1/ws1-<16 hex>-e<epoch>`.
fn game_domain_rest(rest: &str) -> bool {
    let Some(body) = rest.strip_prefix("ws1-") else {
        return false;
    };
    let Some((hex, epoch)) = body.split_once("-e") else {
        return false;
    };
    if hex.len() != 16
        || !hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        || epoch.is_empty()
        || !epoch.bytes().all(|b| b.is_ascii_digit())
    {
        return false;
    }
    epoch.parse::<u32>().is_ok_and(|n| n.to_string() == epoch)
}

#[cfg(terrace_profile)]
/// Experimental solo terrace profile domains: `freeworld/v1/wst-<16 hex>-e<epoch>`.
fn terrace_domain_rest(rest: &str) -> bool {
    let Some(body) = rest.strip_prefix("wst-") else {
        return false;
    };
    let Some((hex, epoch)) = body.split_once("-e") else {
        return false;
    };
    if hex.len() != 16
        || !hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        || epoch.is_empty()
        || !epoch.bytes().all(|b| b.is_ascii_digit())
    {
        return false;
    }
    epoch.parse::<u32>().is_ok_and(|n| n.to_string() == epoch)
}

pub fn parse(domain: &str) -> super::Result<Profile> {
    let rest = domain
        .strip_prefix("freeworld/v1/")
        .ok_or("Invalid atlas")?;
    if game_domain_rest(rest) {
        return Ok(Profile {
            canonical: true,
            ..default_profile()
        });
    }
    #[cfg(terrace_profile)]
    if terrace_domain_rest(rest) {
        return Ok(Profile {
            canonical: true,
            terrain_profile: freeworld_worldgen::terrace::TERRAIN_PROFILE_STRATA_TERRACE_1,
            ..default_profile()
        });
    }
    let mut fields = rest.split('/');
    let name = fields.next().ok_or("Atlas name missing")?;
    if name.is_empty()
        || name.len() > 24
        || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("Invalid atlas name");
    }
    let Some(seed) = fields.next() else {
        return Ok(default_profile());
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
        canonical: false,
        #[cfg(terrace_profile)]
        terrain_profile: 0,
    })
}

#[cfg(all(test, terrace_profile))]
mod terrace_tests {
    use super::*;

    #[test]
    fn wst_domain_selects_the_experimental_terrace_profile() {
        let p = parse("freeworld/v1/wst-9bce1b77a739275f-e2").unwrap();
        assert!(p.canonical);
        assert_eq!(
            p.terrain_profile,
            freeworld_worldgen::terrace::TERRAIN_PROFILE_STRATA_TERRACE_1
        );
        let ws1 = parse("freeworld/v1/ws1-9bce1b77a739275f-e2").unwrap();
        assert!(ws1.canonical);
        assert_eq!(ws1.terrain_profile, 0);
    }
}
