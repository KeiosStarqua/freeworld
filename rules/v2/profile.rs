//! Immutable v2 profile identity and signing contexts. The profile ID never
//! depends on the final contract key or compiled WASM digest; deployment maps
//! profileId to those artifacts in the release manifest.
use sha2::{Digest, Sha256};

pub const FORMAT_VERSION: u32 = 2;
pub const RULES_VERSION: &str = "freeworld-rules/v2";
pub const TERRAIN_VERSION: u32 = 1;
pub const MAX_NAMESPACE_LEN: usize = 24;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProfileType {
    Open,
    Stewarded,
}

impl ProfileType {
    pub fn as_str(self) -> &'static str {
        match self {
            ProfileType::Open => "open",
            ProfileType::Stewarded => "stewarded",
        }
    }
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "open" => Some(ProfileType::Open),
            "stewarded" => Some(ProfileType::Stewarded),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SigningContext {
    Intent,
    Presence,
    Moderation,
    Receipt,
}

impl SigningContext {
    pub fn as_str(self) -> &'static str {
        match self {
            SigningContext::Intent => "intent",
            SigningContext::Presence => "presence",
            SigningContext::Moderation => "moderation",
            SigningContext::Receipt => "receipt",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Profile {
    pub rules_version: String,
    pub atlas_namespace: String,
    pub terrain_version: u32,
    pub profile_type: ProfileType,
    pub seed: u32,
    pub yield_rate: u8,
    pub grow: u8,
    pub commons: bool,
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn push_json_string(out: &mut String, value: &str) {
    out.push('"');
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

impl Profile {
    pub fn new(
        atlas_namespace: &str,
        profile_type: ProfileType,
        seed: u32,
        yield_rate: u8,
        grow: u8,
        commons: bool,
    ) -> Result<Self, &'static str> {
        let profile = Profile {
            rules_version: RULES_VERSION.into(),
            atlas_namespace: atlas_namespace.into(),
            terrain_version: TERRAIN_VERSION,
            profile_type,
            seed,
            yield_rate,
            grow,
            commons,
        };
        profile.validate()?;
        Ok(profile)
    }

    pub fn open(
        atlas_namespace: &str,
        seed: u32,
        yield_rate: u8,
        grow: u8,
        commons: bool,
    ) -> Result<Self, &'static str> {
        Self::new(
            atlas_namespace,
            ProfileType::Open,
            seed,
            yield_rate,
            grow,
            commons,
        )
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        if self.rules_version != RULES_VERSION {
            return Err("BAD_PROFILE");
        }
        let bytes = self.atlas_namespace.as_bytes();
        if bytes.is_empty()
            || bytes.len() > MAX_NAMESPACE_LEN
            || !bytes
                .iter()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
            || !bytes[0].is_ascii_alphanumeric()
            || !bytes[bytes.len() - 1].is_ascii_alphanumeric()
        {
            return Err("BAD_PROFILE");
        }
        if self.terrain_version != TERRAIN_VERSION
            || !(1..=4).contains(&self.yield_rate)
            || !(1..=6).contains(&self.grow)
        {
            return Err("BAD_PROFILE");
        }
        Ok(())
    }

    /// Canonical genesis descriptor, hashed before profileId derivation so the
    /// profile digest binds terrain version, policy and release type.
    pub fn genesis_bytes(&self) -> Vec<u8> {
        let mut out = String::from("[\"freeworld-genesis\",2,");
        push_json_string(&mut out, &self.rules_version);
        out.push(',');
        push_json_string(&mut out, &self.atlas_namespace);
        out.push_str(&format!(
            ",{},\"{}\",{},{},{},{}]",
            self.terrain_version,
            self.profile_type.as_str(),
            self.seed,
            self.yield_rate,
            self.grow,
            if self.commons { "true" } else { "false" }
        ));
        out.into_bytes()
    }

    pub fn genesis_digest(&self) -> String {
        sha256_hex(&self.genesis_bytes())
    }

    pub fn profile_id(&self) -> String {
        let mut out = String::from("[\"freeworld-profile\",2,");
        push_json_string(&mut out, &self.rules_version);
        out.push(',');
        push_json_string(&mut out, &self.atlas_namespace);
        out.push_str(&format!(",{},", self.terrain_version));
        push_json_string(&mut out, self.profile_type.as_str());
        out.push_str(&format!(",{},{},{},", self.seed, self.yield_rate, self.grow));
        out.push_str(if self.commons { "true" } else { "false" });
        out.push(',');
        push_json_string(&mut out, &self.genesis_digest());
        out.push(']');
        sha256_hex(out.as_bytes())
    }

    pub fn domain(&self, context: SigningContext) -> String {
        format!(
            "freeworld/v{}/{}/{}",
            FORMAT_VERSION,
            context.as_str(),
            self.profile_id()
        )
    }

    pub fn intent_domain(&self) -> String {
        self.domain(SigningContext::Intent)
    }

    pub(crate) fn v1_profile(&self) -> crate::profile::Profile {
        crate::profile::Profile {
            seed: self.seed,
            yield_rate: self.yield_rate,
            grow: self.grow,
            commons: self.commons,
        }
    }
}
