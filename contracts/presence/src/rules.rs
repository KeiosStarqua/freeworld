//! Bounded per-region presence contract rules (pure, no Freenet types).
//!
//! Parameters bind one contract instance to a world prefix, epoch, realm and
//! region tile `(rx, rz)`. State is the latest `MAX_SAMPLES` signed `Here`
//! packets, one per author:
//! `{"events":[{"m":"...","s":"..."}]}`.
//! `m` is the canonical JSON tuple:
//! `[domain, authorPkHex, realm, seq13, {"Here":[qx,qz,yaw]}]`
//! and `s` is the Ed25519 signature (128 lowercase hex) over `m` bytes.
//! There is no clock and no wall-time in merge: ordering is by numeric `seq`.
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const MAX_SAMPLES: usize = 64;
pub const MAX_DELTA_PACKETS: usize = 16;
pub const MAX_STATE_BYTES: usize = 65_536;
pub const MAX_BODY_BYTES: usize = 512;
pub const MAX_REGIONAL_SEQ: u64 = 9_999_999_999_999;
pub const MAX_POSITION_HUNDREDTHS: i64 = 104_857_600;
pub const MAX_TILES: i32 = 1_048_576;
pub const MAX_REALM_BYTES: usize = 32;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reject {
    Params,
    Parse,
    Body,
    Domain,
    Author,
    Realm,
    Seq,
    Position,
    Yaw,
    Signature,
    NonCanonical,
    TooMany,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Params {
    pub world_prefix: [u8; 8],
    pub epoch: u32,
    pub rx: i32,
    pub rz: i32,
    pub realm: String,
}

fn realm_ok(realm: &str) -> bool {
    let b = realm.as_bytes();
    if b.is_empty() || b.len() > MAX_REALM_BYTES {
        return false;
    }
    let edge = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    if !edge(b[0]) || !edge(b[b.len() - 1]) {
        return false;
    }
    b.iter().all(|&c| edge(c) || c == b'-')
}

fn tiles_ok(v: i32) -> bool {
    (v as i64).abs() <= MAX_TILES as i64
}

impl Params {
    pub fn new(
        world_prefix: [u8; 8],
        epoch: u32,
        rx: i32,
        rz: i32,
        realm: &str,
    ) -> Result<Self, Reject> {
        if !realm_ok(realm) || !tiles_ok(rx) || !tiles_ok(rz) {
            return Err(Reject::Params);
        }
        Ok(Params { world_prefix, epoch, rx, rz, realm: realm.to_string() })
    }

    /// Fixed wire format:
    /// magic `FWPR1` (5) + worldPrefix8 (8) + epoch u32 BE (4) +
    /// rx i32 BE (4) + rz i32 BE (4) + realmLen u8 (1) + realm UTF-8 (1..32).
    pub fn decode(bytes: &[u8]) -> Result<Self, Reject> {
        if bytes.len() < 5 + 8 + 4 + 4 + 4 + 1 + 1 || &bytes[..5] != b"FWPR1" {
            return Err(Reject::Params);
        }
        let mut world_prefix = [0u8; 8];
        world_prefix.copy_from_slice(&bytes[5..13]);
        let mut at = 13;
        let epoch = u32::from_be_bytes(bytes[at..at + 4].try_into().map_err(|_| Reject::Params)?);
        at += 4;
        let rx = i32::from_be_bytes(bytes[at..at + 4].try_into().map_err(|_| Reject::Params)?);
        at += 4;
        let rz = i32::from_be_bytes(bytes[at..at + 4].try_into().map_err(|_| Reject::Params)?);
        at += 4;
        let realm_len = bytes[at] as usize;
        at += 1;
        if realm_len == 0 || realm_len > MAX_REALM_BYTES || bytes.len() != at + realm_len {
            return Err(Reject::Params);
        }
        let realm = std::str::from_utf8(&bytes[at..]).map_err(|_| Reject::Params)?;
        Params::new(world_prefix, epoch, rx, rz, realm)
    }

    pub fn encode(&self) -> Result<Vec<u8>, Reject> {
        if !realm_ok(&self.realm) || !tiles_ok(self.rx) || !tiles_ok(self.rz) {
            return Err(Reject::Params);
        }
        let realm = self.realm.as_bytes();
        let mut out = Vec::with_capacity(26 + realm.len());
        out.extend_from_slice(b"FWPR1");
        out.extend_from_slice(&self.world_prefix);
        out.extend_from_slice(&self.epoch.to_be_bytes());
        out.extend_from_slice(&self.rx.to_be_bytes());
        out.extend_from_slice(&self.rz.to_be_bytes());
        out.push(realm.len() as u8);
        out.extend_from_slice(realm);
        Ok(out)
    }

    pub fn domain(&self) -> String {
        format!(
            "freeworld/v1/ws1-{}-e{}",
            hex::encode(self.world_prefix),
            self.epoch
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Packet {
    pub m: String,
    pub s: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(deny_unknown_fields)]
pub struct State {
    pub events: Vec<Packet>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum Action {
    Here([i64; 3]),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Checked {
    pub author: String,
    pub seq: u64,
    pub packet: Packet,
}

fn lower_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Intrinsic validity: shape, bounds, canonical form, params binding and
/// Ed25519 signature. Contains no relative-to-state rule.
pub fn check_packet(p: &Packet, params: &Params) -> Result<Checked, Reject> {
    if p.m.len() > MAX_BODY_BYTES || !lower_hex(&p.s, 128) {
        return Err(Reject::Body);
    }
    let (domain, author, realm, seq, action): (String, String, String, String, Action) =
        serde_json::from_str(&p.m).map_err(|_| Reject::Parse)?;
    if domain != params.domain() {
        return Err(Reject::Domain);
    }
    if !lower_hex(&author, 64) {
        return Err(Reject::Author);
    }
    if realm != params.realm {
        return Err(Reject::Realm);
    }
    if seq.len() != 13 || !seq.bytes().all(|b| b.is_ascii_digit()) {
        return Err(Reject::Seq);
    }
    let seq_n: u64 = seq.parse().map_err(|_| Reject::Seq)?;
    if seq_n > MAX_REGIONAL_SEQ {
        return Err(Reject::Seq);
    }
    let Action::Here([x, z, yaw]) = action;
    if x < -MAX_POSITION_HUNDREDTHS
        || x > MAX_POSITION_HUNDREDTHS
        || z < -MAX_POSITION_HUNDREDTHS
        || z > MAX_POSITION_HUNDREDTHS
    {
        return Err(Reject::Position);
    }
    if !(0..=359).contains(&yaw) {
        return Err(Reject::Yaw);
    }
    let canonical = serde_json::to_string(&(
        &domain,
        &author,
        &realm,
        &seq,
        &Action::Here([x, z, yaw]),
    ))
    .map_err(|_| Reject::Parse)?;
    if canonical != p.m {
        return Err(Reject::NonCanonical);
    }
    let key_bytes: [u8; 32] = hex::decode(&author)
        .map_err(|_| Reject::Author)?
        .try_into()
        .map_err(|_| Reject::Author)?;
    let key = VerifyingKey::from_bytes(&key_bytes).map_err(|_| Reject::Author)?;
    let sig_bytes: [u8; 64] = hex::decode(&p.s)
        .map_err(|_| Reject::Signature)?
        .try_into()
        .map_err(|_| Reject::Signature)?;
    key.verify_strict(p.m.as_bytes(), &Signature::from_bytes(&sig_bytes))
        .map_err(|_| Reject::Signature)?;
    Ok(Checked { author, seq: seq_n, packet: p.clone() })
}

pub fn check_all(packets: &[Packet], params: &Params) -> Result<Vec<Checked>, Reject> {
    packets.iter().map(|p| check_packet(p, params)).collect()
}

fn better(candidate: &Checked, current: &Checked) -> bool {
    (candidate.seq, &candidate.packet.m, &candidate.packet.s)
        > (current.seq, &current.packet.m, &current.packet.s)
}

/// Latest sample per author: highest numeric `seq`, ties resolved by the
/// lexicographically larger `(m, s)`. If more than `MAX_SAMPLES` authors are
/// present, keep the deterministic top `MAX_SAMPLES` by `(seq desc, author
/// asc)`. Output is sorted by author ascending. This is a top-N of a set of
/// per-author maxima: commutative, idempotent and associative.
pub fn merge(sets: &[&[Checked]]) -> Vec<Checked> {
    let mut by_author: BTreeMap<String, Checked> = BTreeMap::new();
    for set in sets {
        for c in *set {
            match by_author.get(&c.author) {
                Some(old) if !better(c, old) => {}
                _ => {
                    by_author.insert(c.author.clone(), c.clone());
                }
            }
        }
    }
    let mut all: Vec<Checked> = by_author.into_values().collect();
    if all.len() > MAX_SAMPLES {
        all.sort_by(|a, b| {
            b.seq
                .cmp(&a.seq)
                .then_with(|| a.author.cmp(&b.author))
        });
        all.truncate(MAX_SAMPLES);
    }
    all.sort_by(|a, b| a.author.cmp(&b.author));
    all
}

pub fn encode(checked: &[Checked]) -> Vec<u8> {
    let state = State {
        events: checked.iter().map(|c| c.packet.clone()).collect(),
    };
    serde_json::to_vec(&state).unwrap_or_default()
}

fn parse_state_struct(bytes: &[u8]) -> Result<State, Reject> {
    if bytes.is_empty() {
        return Ok(State::default());
    }
    if bytes.len() > MAX_STATE_BYTES {
        return Err(Reject::TooMany);
    }
    serde_json::from_slice::<State>(bytes).map_err(|_| Reject::Parse)
}

/// Installed state must be canonical `{"events":[..]}` (or empty), within the
/// sample bound, one event per author sorted by author ascending, every event
/// valid, and byte-canonical.
pub fn validate_state(bytes: &[u8], params: &Params) -> Result<Vec<Checked>, Reject> {
    if bytes.is_empty() {
        return Ok(vec![]);
    }
    if bytes[0] != b'{' {
        return Err(Reject::NonCanonical);
    }
    let state = parse_state_struct(bytes)?;
    if state.events.len() > MAX_SAMPLES {
        return Err(Reject::TooMany);
    }
    let checked = check_all(&state.events, params)?;
    let sorted = checked
        .windows(2)
        .all(|w| w[0].author < w[1].author);
    if !sorted || encode(&checked) != bytes {
        return Err(Reject::NonCanonical);
    }
    Ok(checked)
}

/// Update state payload: canonical installed state format when non-empty.
pub fn parse_state_update(bytes: &[u8], params: &Params) -> Result<Vec<Checked>, Reject> {
    validate_state(bytes, params)
}

/// Delta payload: bare packet array or `{"events":[..]}`, max `MAX_DELTA_PACKETS`.
pub fn parse_delta(bytes: &[u8], params: &Params) -> Result<Vec<Checked>, Reject> {
    if bytes.is_empty() {
        return Ok(vec![]);
    }
    if bytes.len() > MAX_STATE_BYTES {
        return Err(Reject::TooMany);
    }
    let packets: Vec<Packet> = if bytes[0] == b'{' {
        parse_state_struct(bytes)?.events
    } else {
        serde_json::from_slice(bytes).map_err(|_| Reject::Parse)?
    };
    if packets.len() > MAX_DELTA_PACKETS {
        return Err(Reject::TooMany);
    }
    check_all(&packets, params)
}

/// 8-byte SHA-256 prefix of `m` (hex) identifies a packet in summaries.
pub fn short_id(p: &Packet) -> String {
    hex::encode(&Sha256::digest(p.m.as_bytes())[..8])
}

pub fn summary(checked: &[Checked]) -> Vec<u8> {
    let ids: Vec<String> = checked.iter().map(|c| short_id(&c.packet)).collect();
    serde_json::to_vec(&ids).unwrap_or_default()
}

/// Bare packet array of packets the summary does not list (empty if none).
pub fn delta(checked: &[Checked], summary_bytes: &[u8]) -> Vec<u8> {
    let known: Vec<String> = serde_json::from_slice(summary_bytes).unwrap_or_default();
    let missing: Vec<&Packet> = checked
        .iter()
        .map(|c| &c.packet)
        .filter(|p| !known.contains(&short_id(p)))
        .collect();
    if missing.is_empty() {
        Vec::new()
    } else {
        serde_json::to_vec(&missing).unwrap_or_default()
    }
}

/// Parse a delta payload into packets for ABI updates, applying no checks.
pub fn parse_packets_unchecked(bytes: &[u8]) -> Result<Vec<Packet>, Reject> {
    if bytes.is_empty() {
        return Ok(vec![]);
    }
    if bytes.len() > MAX_STATE_BYTES {
        return Err(Reject::TooMany);
    }
    if bytes[0] == b'{' {
        serde_json::from_slice::<State>(bytes)
            .map(|s| s.events)
            .map_err(|_| Reject::Parse)
    } else {
        serde_json::from_slice(bytes).map_err(|_| Reject::Parse)
    }
}
