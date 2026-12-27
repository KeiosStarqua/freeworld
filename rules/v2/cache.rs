//! Local acceleration caches for v2 incremental replay (P03).
//! Cached checkpoints contain only public protocol/game data and never any
//! signing secret. They are acceleration hints only: a corrupt, stale or
//! mismatched entry is discarded and replay falls back to verified packets.
use super::codec::{canonical_value_string, content_id, sha256_hex, Packet, VerifiedIntent};
use super::profile::{Profile, RULES_VERSION};
use super::reference::{outcome_json, Outcome, ReplayError};
use crate::game::Game;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const CHECKPOINT_FORMAT_VERSION: u32 = 1;

#[derive(Clone)]
pub struct Checkpoint {
    pub format_version: u32,
    pub profile_id: String,
    pub domain: String,
    pub reducer_version: String,
    pub length: usize,
    pub prefix_digest: String,
    pub order: Vec<String>,
    pub ordered: Vec<(usize, String)>,
    pub game: Game,
    pub heads: BTreeMap<String, (u64, String)>,
    /// Outcomes for ordered prefix items only. Pending/cycle metadata is
    /// rebuilt from the current verified set after suffix replay.
    pub records: BTreeMap<String, Outcome>,
    pub checksum: String,
}

fn game_root(game: &Game) -> Result<String, ReplayError> {
    let value = serde_json::to_value(game).map_err(|_| ReplayError::Serialization)?;
    let text = canonical_value_string(&value).map_err(|_| ReplayError::Serialization)?;
    Ok(sha256_hex(text.as_bytes()))
}

/// Digest of the exact canonical ordered ID prefix.
pub fn prefix_digest(profile_id: &str, ids: &[String]) -> String {
    let value = json!(["freeworld-prefix", 1, profile_id, ids]);
    match canonical_value_string(&value) {
        Ok(text) => sha256_hex(text.as_bytes()),
        Err(_) => String::new(),
    }
}

pub fn checkpoint_checksum(cp: &Checkpoint) -> Result<String, ReplayError> {
    let ordered: Vec<Value> = cp.ordered.iter().map(|(d, id)| json!([*d, id])).collect();
    let records: Vec<Value> = cp
        .records
        .iter()
        .map(|(id, outcome)| json!([id, outcome_json(outcome)]))
        .collect();
    let heads: Vec<Value> = cp
        .heads
        .iter()
        .map(|(author, (seq, id))| json!([author, seq.to_string(), id]))
        .collect();
    let snapshot = json!([
        "freeworld-checkpoint",
        CHECKPOINT_FORMAT_VERSION,
        &cp.profile_id,
        &cp.domain,
        &cp.reducer_version,
        cp.length as u64,
        &cp.prefix_digest,
        cp.order.clone(),
        ordered,
        records,
        heads,
        game_root(&cp.game)?
    ]);
    let text = canonical_value_string(&snapshot).map_err(|_| ReplayError::Serialization)?;
    Ok(sha256_hex(text.as_bytes()))
}

pub fn make_checkpoint(
    profile: &Profile,
    length: usize,
    prefix_digest_value: String,
    order: Vec<String>,
    ordered: Vec<(usize, String)>,
    game: Game,
    heads: BTreeMap<String, (u64, String)>,
    records: BTreeMap<String, Outcome>,
) -> Result<Checkpoint, ReplayError> {
    let mut cp = Checkpoint {
        format_version: CHECKPOINT_FORMAT_VERSION,
        profile_id: profile.profile_id(),
        domain: profile.intent_domain(),
        reducer_version: RULES_VERSION.to_string(),
        length,
        prefix_digest: prefix_digest_value,
        order,
        ordered,
        game,
        heads,
        records,
        checksum: String::new(),
    };
    cp.checksum = checkpoint_checksum(&cp)?;
    Ok(cp)
}

pub fn validate_checkpoint(
    profile: &Profile,
    cp: &Checkpoint,
    expected_prefix_ids: &[String],
) -> bool {
    if cp.format_version != CHECKPOINT_FORMAT_VERSION {
        return false;
    }
    let profile_id = profile.profile_id();
    if cp.profile_id != profile_id
        || cp.domain != profile.intent_domain()
        || cp.reducer_version != RULES_VERSION
    {
        return false;
    }
    if cp.length != expected_prefix_ids.len()
        || cp.order.len() != cp.length
        || cp.ordered.len() != cp.length
    {
        return false;
    }
    for (index, expected) in expected_prefix_ids.iter().enumerate() {
        if cp.order.get(index) != Some(expected) || cp.ordered.get(index).map(|(_, id)| id) != Some(expected) {
            return false;
        }
    }
    if prefix_digest(&profile_id, &cp.order) != cp.prefix_digest {
        return false;
    }
    let order_keys: BTreeSet<&str> = cp.order.iter().map(|id| id.as_str()).collect();
    for id in cp.records.keys() {
        if !order_keys.contains(id.as_str()) {
            return false;
        }
    }
    match checkpoint_checksum(cp) {
        Ok(checksum) => checksum == cp.checksum,
        Err(_) => false,
    }
}

#[derive(Clone, Default)]
pub struct CheckpointCache {
    pub max_entries: usize,
    entries: Vec<Checkpoint>,
}

impl CheckpointCache {
    pub fn new(max_entries: usize) -> Self {
        Self {
            max_entries,
            entries: Vec::new(),
        }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn entries(&self) -> &[Checkpoint] {
        &self.entries
    }

    pub(crate) fn entries_mut(&mut self) -> &mut Vec<Checkpoint> {
        &mut self.entries
    }

    /// Drop projections longer than the common prefix and report invalidations.
    pub fn retain_at_most(&mut self, max_length: usize) -> usize {
        let before = self.entries.len();
        self.entries.retain(|cp| cp.length <= max_length);
        before - self.entries.len()
    }

    pub fn latest_length_at_most(&self, max_length: usize) -> Option<usize> {
        self.entries
            .iter()
            .filter(|cp| cp.length <= max_length)
            .map(|cp| cp.length)
            .max()
    }

    pub fn get_exact(&self, length: usize) -> Option<&Checkpoint> {
        self.entries.iter().find(|cp| cp.length == length)
    }

    pub fn contains_length(&self, length: usize) -> bool {
        self.entries.iter().any(|cp| cp.length == length)
    }

    pub fn remove_length(&mut self, length: usize) -> bool {
        let before = self.entries.len();
        self.entries.retain(|cp| cp.length != length);
        self.entries.len() != before
    }

    /// Insert a checkpoint, keeping the newest `max_entries` by length.
    /// Returns the number of evicted projection entries (never log records).
    pub fn insert(&mut self, cp: Checkpoint) -> usize {
        if self.max_entries == 0 {
            return 0;
        }
        if let Some(existing) = self.entries.iter_mut().find(|old| old.length == cp.length) {
            *existing = cp;
        } else {
            self.entries.push(cp);
        }
        self.entries.sort_by_key(|entry| entry.length);
        let mut evicted = 0usize;
        while self.entries.len() > self.max_entries {
            self.entries.remove(0);
            evicted += 1;
        }
        evicted
    }
}

pub enum SignatureLookup {
    Hit(VerifiedIntent),
    Miss,
    Corrupt,
}

/// Verified-signature cache keyed by exact immutable (domain, m, s) bytes.
/// No secret or signer state is stored; a mismatched entry is dropped.
#[derive(Clone)]
pub struct SignatureCache {
    pub max_entries: usize,
    entries: BTreeMap<(String, String, String), VerifiedIntent>,
}

impl SignatureCache {
    pub fn new(max_entries: usize) -> Self {
        Self {
            max_entries,
            entries: BTreeMap::new(),
        }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub(crate) fn entries_mut(&mut self) -> &mut BTreeMap<(String, String, String), VerifiedIntent> {
        &mut self.entries
    }

    pub fn lookup(&mut self, profile: &Profile, packet: &Packet) -> SignatureLookup {
        let domain = profile.intent_domain();
        let key = (domain.clone(), packet.m.clone(), packet.s.clone());
        let entry = match self.entries.get(&key) {
            Some(entry) => entry.clone(),
            None => return SignatureLookup::Miss,
        };
        let valid = entry.id == content_id(&packet.m)
            && entry.intent.domain == domain
            && entry.signature == packet.s;
        if valid {
            SignatureLookup::Hit(entry)
        } else {
            self.entries.remove(&key);
            SignatureLookup::Corrupt
        }
    }

    pub fn insert(&mut self, profile: &Profile, packet: &Packet, verified: VerifiedIntent) {
        if self.max_entries == 0 {
            return;
        }
        let key = (
            profile.intent_domain(),
            packet.m.clone(),
            packet.s.clone(),
        );
        self.entries.insert(key, verified);
        while self.entries.len() > self.max_entries {
            let first = match self.entries.keys().next().cloned() {
                Some(key) => key,
                None => break,
            };
            self.entries.remove(&first);
        }
    }
}
