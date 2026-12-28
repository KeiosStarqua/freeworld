//! World-chat room rules (pure, no Freenet types). State is a bounded ring of
//! the latest `MAX_MESSAGES` signed chat packets `{m, s}`. `m` is the exact
//! canonical JSON body signed by the browser:
//! `[1, context, author, seq, name, text]`; `s` is the Ed25519 signature
//! (128 hex) over the UTF-8 bytes of `m`. There is no authoritative clock:
//! `seq` is the sender's millisecond-ish counter, used only for ordering.
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const VERSION: u64 = 1;
pub const MAX_MESSAGES: usize = 200;
pub const MAX_TEXT_CHARS: usize = 200;
pub const MAX_TEXT_BYTES: usize = 800;
pub const MAX_NAME_CHARS: usize = 20;
pub const MAX_BODY_BYTES: usize = 1280;
pub const MAX_DELTA_PACKETS: usize = 8;
pub const MAX_STATE_BYTES: usize = 400_000;
/// Absolute sanity range for `seq` (ms): 2023-11-14 .. 2100-01-01.
pub const MIN_SEQ: u64 = 1_700_000_000_000;
pub const MAX_SEQ: u64 = 4_102_444_800_000;
/// New deltas may not claim more than this beyond the newest seq in state.
pub const FUTURE_WINDOW_MS: u64 = 300_000;
/// Admission burst limit per author inside `BURST_WINDOW_MS` (matches client).
pub const BURST_MAX: usize = 5;
pub const BURST_WINDOW_MS: u64 = 10_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reject {
    Parse,
    Body,
    Context,
    Author,
    Seq,
    Text,
    Name,
    Signature,
    TooMany,
    Future,
    Rate,
    NonCanonical,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Packet {
    pub m: String,
    pub s: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(deny_unknown_fields)]
pub struct Room {
    pub events: Vec<Packet>,
}

#[derive(Debug, Clone)]
pub struct Checked {
    pub author: String,
    pub seq: u64,
    pub packet: Packet,
}

/// Parameters are the signing context, e.g. `freeworld/chat/world`.
pub fn context_ok(context: &str) -> bool {
    let Some(rest) = context.strip_prefix("freeworld/chat/") else {
        return false;
    };
    !rest.is_empty()
        && rest.len() <= 32
        && rest
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn plain(text: &str) -> bool {
    !text
        .chars()
        .any(|c| (c as u32) <= 0x1f || ((c as u32) >= 0x7f && (c as u32) <= 0x9f))
}

fn lower_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Intrinsic validity: shape, bounds, canonical form and signature. Contains
/// no relative-to-state rule so a valid packet stays valid in any state.
pub fn check_packet(p: &Packet, context: &str) -> Result<Checked, Reject> {
    if p.m.len() > MAX_BODY_BYTES || !lower_hex(&p.s, 128) {
        return Err(Reject::Body);
    }
    let (version, ctx, author, seq, name, text): (u64, String, String, String, String, String) =
        serde_json::from_str(&p.m).map_err(|_| Reject::Parse)?;
    if version != VERSION {
        return Err(Reject::Body);
    }
    if ctx != context {
        return Err(Reject::Context);
    }
    if !lower_hex(&author, 64) {
        return Err(Reject::Author);
    }
    let canonical_seq = !seq.is_empty()
        && !seq.starts_with('0')
        && seq.len() <= 16
        && seq.bytes().all(|b| b.is_ascii_digit());
    let seq_n: u64 = if canonical_seq { seq.parse().map_err(|_| Reject::Seq)? } else { 0 };
    if !(MIN_SEQ..=MAX_SEQ).contains(&seq_n) {
        return Err(Reject::Seq);
    }
    if name.trim() != name
        || name.is_empty()
        || name.chars().count() > MAX_NAME_CHARS
        || !plain(&name)
    {
        return Err(Reject::Name);
    }
    if text.trim() != text
        || text.is_empty()
        || text.chars().count() > MAX_TEXT_CHARS
        || text.len() > MAX_TEXT_BYTES
        || !plain(&text)
    {
        return Err(Reject::Text);
    }
    let canonical = serde_json::to_string(&(version, &ctx, &author, &seq, &name, &text))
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

fn sort_key(c: &Checked) -> (u64, String) {
    (c.seq, c.author.clone())
}

/// Union, one message per `(author, seq)` (larger `m` wins), sorted by
/// `(seq, author)`, truncated to the newest `MAX_MESSAGES`. Commutative,
/// idempotent and associative because it is a top-N of a set union.
pub fn merge(sets: &[&[Checked]]) -> Vec<Checked> {
    let mut by_slot: BTreeMap<(u64, String), Checked> = BTreeMap::new();
    for set in sets {
        for c in *set {
            let slot = sort_key(c);
            match by_slot.get(&slot) {
                Some(old) if old.packet.m >= c.packet.m => {}
                _ => {
                    by_slot.insert(slot, c.clone());
                }
            }
        }
    }
    let mut all: Vec<Checked> = by_slot.into_values().collect();
    if all.len() > MAX_MESSAGES {
        all.drain(..all.len() - MAX_MESSAGES);
    }
    all
}

pub fn check_all(packets: &[Packet], context: &str) -> Result<Vec<Checked>, Reject> {
    packets.iter().map(|p| check_packet(p, context)).collect()
}

/// Parse a state or delta payload: `{"events":[..]}` or a bare packet array.
pub fn parse_packets(bytes: &[u8]) -> Result<Vec<Packet>, Reject> {
    if bytes.is_empty() {
        return Ok(vec![]);
    }
    if bytes.len() > MAX_STATE_BYTES {
        return Err(Reject::TooMany);
    }
    if bytes[0] == b'{' {
        serde_json::from_slice::<Room>(bytes).map(|r| r.events).map_err(|_| Reject::Parse)
    } else {
        serde_json::from_slice(bytes).map_err(|_| Reject::Parse)
    }
}

pub fn encode(checked: &[Checked]) -> Vec<u8> {
    let room = Room { events: checked.iter().map(|c| c.packet.clone()).collect() };
    serde_json::to_vec(&room).unwrap_or_default()
}

/// Installed state must be valid, within the ring bound, strictly sorted by
/// `(seq, author)` with unique slots, and byte-canonical.
pub fn validate_state(bytes: &[u8], context: &str) -> Result<Vec<Checked>, Reject> {
    if bytes.is_empty() {
        return Ok(vec![]);
    }
    let packets = parse_packets(bytes)?;
    if bytes[0] != b'{' || packets.len() > MAX_MESSAGES {
        return Err(Reject::TooMany);
    }
    let checked = check_all(&packets, context)?;
    let sorted = checked.windows(2).all(|w| sort_key(&w[0]) < sort_key(&w[1]));
    if !sorted || encode(&checked) != bytes {
        return Err(Reject::NonCanonical);
    }
    Ok(checked)
}

/// Apply untrusted incoming packets. `admit` adds clock-free admission
/// control (future clamp + per-author burst) and is only used for deltas;
/// peer state merges are intrinsic-valid only, so convergence is preserved.
pub fn apply(
    state: &[Checked],
    incoming: &[Packet],
    context: &str,
    admit: bool,
) -> Result<Vec<Checked>, Reject> {
    if admit && incoming.len() > MAX_DELTA_PACKETS {
        return Err(Reject::TooMany);
    }
    let fresh = check_all(incoming, context)?;
    if admit {
        let mut seen: Vec<Checked> = state.to_vec();
        for c in &fresh {
            if state.iter().any(|s| sort_key(s) == sort_key(c)) {
                continue;
            }
            let newest = seen.iter().map(|s| s.seq).max();
            if c.seq > newest.map_or(MAX_SEQ, |n| (n + FUTURE_WINDOW_MS).min(MAX_SEQ)) {
                return Err(Reject::Future);
            }
            let recent = seen
                .iter()
                .filter(|s| s.author == c.author && s.seq + BURST_WINDOW_MS > c.seq && s.seq <= c.seq)
                .count();
            if recent >= BURST_MAX {
                return Err(Reject::Rate);
            }
            seen.push(c.clone());
        }
    }
    Ok(merge(&[state, &fresh]))
}

/// 8-byte SHA-256 prefix of `m` (hex) identifies a message in summaries.
pub fn short_id(p: &Packet) -> String {
    hex::encode(&Sha256::digest(p.m.as_bytes())[..8])
}

pub fn summary(checked: &[Checked]) -> Vec<u8> {
    let ids: Vec<String> = checked.iter().map(|c| short_id(&c.packet)).collect();
    serde_json::to_vec(&ids).unwrap_or_default()
}

/// Bare packet array of messages the summary does not list (empty if none).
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
