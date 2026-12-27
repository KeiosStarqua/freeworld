//! Separate presence channel rules. This module is intentionally standalone
//! and never touches `Log`, `Game`, protocol roots, or durable packets.
//! Presence samples use their own signing context
//! (`freeworld/v2/presence/<profile_id>`) and are ordered per author by the
//! canonical maximum `(sequence, packetId)`. Stale avatars expire locally
//! 15 seconds after the last strictly newer live sample (swept at 1 Hz); a
//! GET snapshot is never treated as fresh activity.
use ed25519_dalek::{Signature, VerifyingKey};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const PRESENCE_VERSION: u64 = 1;
pub const STALE_AFTER_MS: u64 = 15_000;
pub const SWEEP_INTERVAL_MS: u64 = 1_000;
pub const MAX_POSITION_HUNDREDTHS: i64 = 7_200;
pub const MAX_SEQ: u32 = u32::MAX;
pub const MAX_PRESENCE_BODY_BYTES: usize = 512;
pub const FACING_STEP: i64 = 5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PresenceError {
    TooLarge,
    BadBody,
    BadVersion,
    BadContext,
    BadAuthor,
    BadSeq,
    BadRealm,
    BadPosition,
    BadFacing,
    BadVisible,
    BadSignature,
    NonCanonical,
    StaleSample,
    SeqExhausted,
}

impl PresenceError {
    pub fn code(self) -> &'static str {
        match self {
            PresenceError::TooLarge => "TOO_LARGE",
            PresenceError::BadBody => "BAD_BODY",
            PresenceError::BadVersion => "BAD_VERSION",
            PresenceError::BadContext => "BAD_CONTEXT",
            PresenceError::BadAuthor => "BAD_AUTHOR",
            PresenceError::BadSeq => "BAD_SEQ",
            PresenceError::BadRealm => "BAD_REALM",
            PresenceError::BadPosition => "BAD_POSITION",
            PresenceError::BadFacing => "BAD_FACING",
            PresenceError::BadVisible => "BAD_VISIBLE",
            PresenceError::BadSignature => "BAD_SIGNATURE",
            PresenceError::NonCanonical => "NON_CANONICAL",
            PresenceError::StaleSample => "STALE_SAMPLE",
            PresenceError::SeqExhausted => "SEQ_EXHAUSTED",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PresencePacket {
    pub m: String,
    pub s: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PresenceSample {
    pub context: String,
    pub author: String,
    pub seq: u32,
    pub realm: String,
    pub x: i32,
    pub z: i32,
    pub facing: u16,
    pub visible: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedPresence {
    pub id: String,
    pub sample: PresenceSample,
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn is_lower_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn valid_realm(s: &str) -> bool {
    if s.is_empty() || s.len() > 64 {
        return false;
    }
    let bytes = s.as_bytes();
    let edge = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    if !edge(bytes[0]) || !edge(bytes[bytes.len() - 1]) {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

fn parse_seq(value: &Value) -> Result<u32, PresenceError> {
    let s = value.as_str().ok_or(PresenceError::BadSeq)?;
    if s.is_empty() || s.len() > 10 || s.starts_with('0') {
        return Err(PresenceError::BadSeq);
    }
    if !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err(PresenceError::BadSeq);
    }
    let seq: u32 = s.parse().map_err(|_| PresenceError::BadSeq)?;
    if seq == 0 || seq.to_string() != s {
        return Err(PresenceError::BadSeq);
    }
    Ok(seq)
}

pub fn decode_verified(
    expected_context: &str,
    packet: &PresencePacket,
) -> Result<VerifiedPresence, PresenceError> {
    if packet.m.len() > MAX_PRESENCE_BODY_BYTES {
        return Err(PresenceError::TooLarge);
    }
    if !is_lower_hex(&packet.s, 128) {
        return Err(PresenceError::BadSignature);
    }
    let value: Value = serde_json::from_str(&packet.m).map_err(|_| PresenceError::BadBody)?;
    let arr = value.as_array().ok_or(PresenceError::BadBody)?;
    if arr.len() != 9 {
        return Err(PresenceError::BadBody);
    }
    if arr[0].as_u64() != Some(PRESENCE_VERSION) {
        return Err(PresenceError::BadVersion);
    }
    let context = arr[1].as_str().ok_or(PresenceError::BadContext)?;
    if context != expected_context {
        return Err(PresenceError::BadContext);
    }
    let author = arr[2].as_str().ok_or(PresenceError::BadAuthor)?;
    if !is_lower_hex(author, 64) {
        return Err(PresenceError::BadAuthor);
    }
    let seq = parse_seq(&arr[3])?;
    let realm = arr[4].as_str().ok_or(PresenceError::BadRealm)?;
    if !valid_realm(realm) {
        return Err(PresenceError::BadRealm);
    }
    let x = arr[5].as_i64().ok_or(PresenceError::BadPosition)?;
    let z = arr[6].as_i64().ok_or(PresenceError::BadPosition)?;
    if x.abs() > MAX_POSITION_HUNDREDTHS || z.abs() > MAX_POSITION_HUNDREDTHS {
        return Err(PresenceError::BadPosition);
    }
    let facing = arr[7].as_i64().ok_or(PresenceError::BadFacing)?;
    if !(0..360).contains(&facing) || facing % FACING_STEP != 0 {
        return Err(PresenceError::BadFacing);
    }
    let visible = arr[8].as_bool().ok_or(PresenceError::BadVisible)?;
    let canonical = serde_json::to_string(&value).map_err(|_| PresenceError::BadBody)?;
    if canonical != packet.m {
        return Err(PresenceError::NonCanonical);
    }
    let pk_bytes = hex::decode(author).map_err(|_| PresenceError::BadAuthor)?;
    let mut pk = [0u8; 32];
    pk.copy_from_slice(&pk_bytes);
    let key = VerifyingKey::from_bytes(&pk).map_err(|_| PresenceError::BadAuthor)?;
    let sig_bytes = hex::decode(&packet.s).map_err(|_| PresenceError::BadSignature)?;
    let mut sig = [0u8; 64];
    sig.copy_from_slice(&sig_bytes);
    let signature = Signature::from_bytes(&sig);
    key.verify_strict(packet.m.as_bytes(), &signature)
        .map_err(|_| PresenceError::BadSignature)?;
    let id = sha256_hex(packet.m.as_bytes());
    Ok(VerifiedPresence {
        id,
        sample: PresenceSample {
            context: context.to_string(),
            author: author.to_string(),
            seq,
            realm: realm.to_string(),
            x: x as i32,
            z: z as i32,
            facing: facing as u16,
            visible,
        },
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PresenceEntry {
    pub sample: PresenceSample,
    pub id: String,
    /// `None` means the sample was only observed from a GET/snapshot and is
    /// never treated as fresh live activity.
    pub last_fresh_ms: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PresenceUpdate {
    Accepted,
    Duplicate,
    Stale,
}

/// Canonical order: integer sequence first, then packet ID byte order.
pub fn compare_seq_id(a_seq: u32, a_id: &str, b_seq: u32, b_id: &str) -> std::cmp::Ordering {
    a_seq
        .cmp(&b_seq)
        .then_with(|| a_id.as_bytes().cmp(b_id.as_bytes()))
}

#[derive(Default, Clone, Debug)]
pub struct PresenceBook {
    entries: BTreeMap<String, PresenceEntry>,
}

impl PresenceBook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn ingest(
        &mut self,
        expected_context: &str,
        packet: &PresencePacket,
        fresh_at_ms: Option<u64>,
    ) -> Result<PresenceUpdate, PresenceError> {
        let verified = decode_verified(expected_context, packet)?;
        Ok(self.apply_verified(verified, fresh_at_ms)?)
    }

    pub fn apply_verified(
        &mut self,
        verified: VerifiedPresence,
        fresh_at_ms: Option<u64>,
    ) -> Result<PresenceUpdate, PresenceError> {
        let author = verified.sample.author.clone();
        if let Some(existing) = self.entries.get(&author) {
            match compare_seq_id(verified.sample.seq, &verified.id, existing.sample.seq, &existing.id) {
                std::cmp::Ordering::Less => return Ok(PresenceUpdate::Stale),
                std::cmp::Ordering::Equal => return Ok(PresenceUpdate::Duplicate),
                std::cmp::Ordering::Greater => {}
            }
        }
        self.entries.insert(
            author,
            PresenceEntry {
                sample: verified.sample,
                id: verified.id,
                // A GET is never fresh activity, even when it carries a newer
                // sequence number. Only live receipt supplies a fresh timestamp.
                last_fresh_ms: fresh_at_ms,
            },
        );
        Ok(PresenceUpdate::Accepted)
    }

    pub fn sweep(&mut self, now_ms: u64) -> Vec<String> {
        let stale: Vec<String> = self
            .entries
            .iter()
            .filter(|(_, entry)| match entry.last_fresh_ms {
                None => true,
                Some(at) => now_ms.saturating_sub(at) > STALE_AFTER_MS,
            })
            .map(|(author, _)| author.clone())
            .collect();
        for author in &stale {
            self.entries.remove(author);
        }
        stale
    }

    pub fn max_for(&self, author: &str) -> Option<(u32, String)> {
        self.entries
            .get(author)
            .map(|entry| (entry.sample.seq, entry.id.clone()))
    }

    pub fn next_sequence(&self, author: &str) -> Result<u32, PresenceError> {
        match self.max_for(author) {
            None => Ok(1),
            Some((seq, _)) => seq.checked_add(1).ok_or(PresenceError::SeqExhausted),
        }
    }

    pub fn entries(&self) -> &BTreeMap<String, PresenceEntry> {
        &self.entries
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn body(context: &str, author: &str, seq: u32) -> String {
        format!(
            "[1,\"{}\",\"{}\",\"{}\",\"haven\",100,-200,45,true]",
            context, author, seq
        )
    }

    fn signed(context: &str, key: &SigningKey, seq: u32) -> PresencePacket {
        let author = hex::encode(key.verifying_key().to_bytes());
        let m = body(context, &author, seq);
        let s = hex::encode(key.sign(m.as_bytes()).to_bytes());
        PresencePacket { m, s }
    }

    #[test]
    fn presence_orders_and_never_uses_get_as_fresh() {
        let context = "freeworld/v2/presence/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let author = hex::encode(key.verifying_key().to_bytes());
        let mut book = PresenceBook::new();
        let p1 = signed(context, &key, 1);
        let p2 = signed(context, &key, 2);
        assert_eq!(book.ingest(context, &p2, Some(1000)).unwrap(), PresenceUpdate::Accepted);
        assert_eq!(book.ingest(context, &p1, Some(1000)).unwrap(), PresenceUpdate::Stale);
        assert_eq!(book.sweep(16_001), vec![author.clone()]);
        assert_eq!(book.ingest(context, &p2, None).unwrap(), PresenceUpdate::Accepted);
        assert_eq!(book.sweep(0), vec![author]);
        assert_eq!(book.next_sequence(&hex::encode(key.verifying_key().to_bytes())).unwrap(), 1);
    }
}
