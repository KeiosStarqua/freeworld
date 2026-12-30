//! FreeWorld's replicated state is a signed set. The economy is a deterministic
//! projection, not a bag of balances submitted by a client.
//!
//! This is the reusable copy of the legacy game rules for World Storage
//! Protocol v1; the domain is derived from WSv1 contract params.
#![allow(unexpected_cfgs)]
#[cfg(feature = "browser-abi")]
pub mod browser;
pub mod canonical;
pub mod encounter;
pub mod game;
pub mod inventory;
pub mod profile;
pub mod progression;
pub mod terrain;
pub mod survival;
pub mod village;

use ed25519_dalek::{Signature, VerifyingKey};
use game::{Action, Game};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap as Map, BTreeSet as Set};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Packet {
    pub m: String,
    pub s: String,
}
#[derive(Deserialize)]
pub struct Msg(pub String, pub String, pub String, pub String, pub Action); // domain, author, realm, parent (or presence time), command
pub type Result<T> = std::result::Result<T, &'static str>;
pub fn json<T: Serialize>(v: &T) -> Vec<u8> {
    serde_json::to_vec(v).expect("serializable projection")
}
pub fn hash(bytes: &[u8]) -> String {
    hex::encode(&Sha256::digest(bytes)[..16])
}

impl Packet {
    pub fn decode(&self, domain: &str, verify: bool) -> Result<Msg> {
        if self.m.len() > 768 || self.s.len() != 128 {
            return Err("Bad envelope length");
        }
        let msg: Msg = serde_json::from_str(&self.m).map_err(|_| "Malformed action")?;
        if msg.0 != domain
            || !domain.starts_with("freeworld/v1/")
            || domain.len() > 64
            || msg.1.len() != 64
            || msg.2.len() > 32
            || msg.3.len() > 32
        {
            return Err("Wrong atlas or malformed header");
        }
        let mut pk = [0u8; 32];
        hex::decode_to_slice(&msg.1, &mut pk).map_err(|_| "Bad key")?;
        if hex::encode(pk) != msg.1 {
            return Err("Noncanonical key");
        }
        if verify {
            let mut sig = [0u8; 64];
            hex::decode_to_slice(&self.s, &mut sig).map_err(|_| "Bad signature encoding")?;
            if hex::encode(sig) != self.s {
                return Err("Noncanonical signature");
            }
            VerifyingKey::from_bytes(&pk)
                .map_err(|_| "Invalid public key")?
                .verify_strict(self.m.as_bytes(), &Signature::from_bytes(&sig))
                .map_err(|_| "Invalid signature")?;
        }
        if let Action::Here(x, z, yaw) = msg.4 {
            let canonical = crate::profile::parse(domain).map(|p| p.canonical).unwrap_or(false);
            let limit = if canonical {
                freeworld_world_types::MAX_COORD * 100
            } else {
                7200
            };
            if x < -limit
                || x > limit
                || z < -limit
                || z > limit
                || !(-360..=360).contains(&yaw)
                || msg.3.len() != 13
                || !msg.3.bytes().all(|b| b.is_ascii_digit())
            {
                return Err("Invalid presence");
            }
        } else if msg.3 != "root"
            && (msg.3.len() != 32 || !msg.3.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            return Err("Invalid parent");
        }
        Ok(msg)
    }
    pub fn id(&self) -> String {
        hash(self.m.as_bytes())
    }
}
#[derive(Default, Clone)]
pub struct Log {
    moves: Map<String, Packet>,
    // Per-key last value. Presence never influences a material game decision.
    visitors: Map<String, (String, String, Packet)>,
}
#[derive(Serialize)]
pub struct View {
    pub game: Game,
    pub tip: String,
    pub rejected: Map<String, String>,
    pub visitors: Map<String, (String, String, i32, i32, i32)>,
}
impl Log {
    pub fn append(&mut self, domain: &str, events: Vec<Packet>, verify: bool) -> Result<()> {
        for p in events {
            let id = p.id();
            if self.moves.get(&id) == Some(&p) {
                continue;
            }
            let msg = p.decode(domain, verify)?;
            if matches!(msg.4, Action::Here(..)) {
                if self
                    .visitors
                    .get(&msg.1)
                    .is_none_or(|(time, old, _)| (&msg.3, &id) > (time, old))
                {
                    self.visitors.insert(msg.1, (msg.3, id, p));
                }
            } else if self.moves.get(&id).is_none_or(|old| old.s < p.s) {
                self.moves.insert(id, p);
            }
        }
        Ok(())
    }
    pub fn events(&self) -> Vec<Packet> {
        self.moves
            .values()
            .chain(self.visitors.values().map(|v| &v.2))
            .cloned()
            .collect()
    }
    pub fn view(&self, domain: &str) -> Result<View> {
        let mut children = Map::<String, Vec<String>>::new();
        let mut commands = Map::new();
        for (id, p) in &self.moves {
            let m = p.decode(domain, false)?;
            children.entry(m.3.clone()).or_default().push(id.clone());
            commands.insert(id.clone(), m);
        }
        let mut view = View {
            game: Game::new(profile::parse(domain)?),
            tip: "root".into(),
            rejected: Map::new(),
            visitors: Map::new(),
        };
        // Breadth first gives each action its parent's depth + 1. Each layer
        // is sorted by signed payload digest. Orphans wait for missing parents.
        let mut ready = Set::from(["root".to_string()]);
        while !ready.is_empty() {
            let mut next = Set::new();
            for id in ready {
                if let Some(m) = commands.remove(&id) {
                    if let Err(why) = view.game.apply(&id, &m.1, &m.2, &m.4) {
                        view.rejected.insert(id.clone(), why.into());
                    }
                    view.tip = id.clone();
                }
                if let Some(kids) = children.remove(&id) {
                    next.extend(kids)
                }
            }
            ready = next;
        }
        for (pk, (time, _, p)) in &self.visitors {
            let m = p.decode(domain, false)?;
            if let Action::Here(x, z, yaw)
            = m.4
        {
                view.visitors
                    .insert(pk.clone(), (time.clone(), m.2, x, z, yaw));
            }
        }
        Ok(view)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StateFile {
    pub events: Vec<Packet>,
    pub seal: String,
}

/// Parse a state or update payload: empty -> no packets, `{...}` -> StateFile,
/// otherwise a JSON array of packets.
pub fn state_packets(bytes: &[u8]) -> Result<Vec<Packet>> {
    if bytes.is_empty() {
        return Ok(vec![]);
    }
    if bytes.first() == Some(&b'{') {
        return serde_json::from_slice::<StateFile>(bytes)
            .map(|s| s.events)
            .map_err(|_| "Invalid game state");
    }
    serde_json::from_slice(bytes).map_err(|_| "Invalid game update")
}

/// Project the authoritative ledger into contract state bytes.
pub fn project(log: &Log, domain: &str) -> Result<Vec<u8>> {
    let events = log.events();
    if events.is_empty() {
        return Ok(b"[]".to_vec());
    }
    let v = log.view(domain)?;
    Ok(json(&StateFile {
        events,
        seal: hash(&json(&v)),
    }))
}

pub fn fingerprint(p: &Packet) -> [u8; 16] {
    let h = Sha256::digest(json(p));
    h[..16].try_into().unwrap()
}

#[cfg(test)]
mod tests;
