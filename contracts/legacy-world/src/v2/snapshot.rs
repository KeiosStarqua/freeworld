//! P09 SnapshotV2 checkpoints, archive container, migration/restore guards and
//! Stewarded certified base + bounded suffix bundles.
//!
//! Wired into `rules/v2/mod.rs` by P16; local Rust builds are prohibited in
//! this environment, so the module and embedded tests remain
//! uncompiled/unrun. The additive snapshot schema revision is
//! `freeworld.snapshot.p09.v1`; the frozen P02 protocol fixture version 1 and
//! docs/protocol-v2.md are not reinterpreted.
use super::cache::prefix_digest;
use super::codec::{canonical_value_string, sha256_hex};
use super::profile::{Profile, ProfileType, RULES_VERSION, TERRAIN_VERSION};
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;

pub const SNAPSHOT_SCHEMA: &str = "freeworld.snapshot.v2";
pub const SNAPSHOT_FORMAT_VERSION: u64 = 1;
pub const SNAPSHOT_REVISION: &str = "freeworld.snapshot.p09.v1";
pub const PROTOCOL_FIXTURE_VERSION: u64 = 1;
pub const STEWARDED_SUFFIX_LIMIT: u64 = 256;
pub const STEWARDED_KEEP_PRIOR_BUNDLES: usize = 2;
pub const OPEN_UNLIMITED_HISTORY_SUPPORTED: bool = false;

pub const ARCHIVE_MAGIC: &[u8; 8] = b"FWSNAP2\0";
pub const ARCHIVE_CONTAINER_VERSION: u8 = 1;
pub const CONTAINER_HEADER_BYTES: usize = 52;
pub const MAX_COMPRESSED_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_DECODED_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_HEADER_BYTES: usize = 64 * 1024;
pub const MAX_SECTION_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_SECTIONS: usize = 64;
pub const READ_CHUNK_BYTES: usize = 64 * 1024;

// P10/P11 extension payload schemas pinned by P09 after the roadmap re-run.
// Canonical extension fields use snake_case matching Rust field constants.
pub const P10_EXTENSION_SECTION: &str = "ext.p10.encounters";
pub const P10_EXTENSION_SCHEMA: &str = "freeworld.snapshot.p10.encounters.v1";
pub const P10_ENCOUNTER_STATE_FIELDS: [&str; 26] = [
    "id", "profile_id", "seed", "realm", "site", "generation", "content_version",
    "encounter_def", "phase", "turn", "enemy_stage", "enemy_hp", "enemy_armor",
    "telegraph", "members", "continue_required", "continue_votes", "story_granted",
    "won", "peaceful", "last_resolved", "closed_reason", "deadline_tick",
    "deadline_guards", "peaceful_steps", "manifest",
];
pub const P11_EXTENSION_SECTION: &str = "ext.p11.progression";
pub const P11_EXTENSION_SCHEMA: &str = "freeworld.snapshot.p11.progression.v1";
pub const P11_PROGRESSION_STATE_FIELDS: [&str; 16] = [
    "version", "profile_id", "content_version", "mode", "season_index",
    "base_season_id", "season_id", "season_objectives", "archived_seasons",
    "players", "used_receipts", "crop_cycles", "projects", "contributions",
    "reward_claims", "epoch",
];

pub const CORE_SECTION_IDS: [&str; 17] = [
    "actor_sequence_heads",
    "anchor_revisions",
    "buildings",
    "closed_orders",
    "combat_turns",
    "crops_cleared_generations",
    "custom_definitions",
    "economy_tombstones",
    "game_projection",
    "inventory_groups",
    "land",
    "moderation_policy",
    "open_escrow",
    "ordered_records",
    "progression",
    "project_receipts",
    "unresolved_dependencies",
];

const FORBIDDEN_SECTION_WORDS: [&str; 8] = [
    "private", "secret", "signing", "presence", "avatar", "personal", "traveler", "password",
];

const FORBIDDEN_KEYS: [&str; 14] = [
    "privatekey",
    "private_key",
    "privatekeys",
    "secret",
    "secretkey",
    "signingkey",
    "presence",
    "avatar",
    "transientavatar",
    "transient_avatars",
    "personalpreferences",
    "personal_preferences",
    "travelerfile",
    "password",
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SnapshotError {
    pub code: &'static str,
    pub detail: String,
}

impl SnapshotError {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            code,
            detail: detail.into(),
        }
    }
    pub fn code(&self) -> &'static str {
        self.code
    }
}

type Result<T> = std::result::Result<T, SnapshotError>;

fn fail<T>(code: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(SnapshotError::new(code, detail))
}

#[derive(Clone, Debug)]
pub struct SnapshotLimits {
    pub max_compressed_bytes: usize,
    pub max_decoded_bytes: usize,
    pub max_header_bytes: usize,
    pub max_section_bytes: usize,
    pub max_sections: usize,
}

impl Default for SnapshotLimits {
    fn default() -> Self {
        Self {
            max_compressed_bytes: MAX_COMPRESSED_BYTES,
            max_decoded_bytes: MAX_DECODED_BYTES,
            max_header_bytes: MAX_HEADER_BYTES,
            max_section_bytes: MAX_SECTION_BYTES,
            max_sections: MAX_SECTIONS,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArchiveCompression {
    None,
    Gzip,
}

impl ArchiveCompression {
    pub fn code(self) -> u8 {
        match self {
            ArchiveCompression::None => 0,
            ArchiveCompression::Gzip => 1,
        }
    }
}

pub type SnapshotSections = BTreeMap<String, Value>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Coverage {
    pub kind: String,
    pub start_index: u64,
    pub end_index: u64,
    pub record_count: u64,
    pub ordered_ids_digest: String,
    pub covered_record_digest: Option<String>,
    pub suffix_limit: Option<u64>,
}

impl Coverage {
    pub fn open(prefix_length: u64, prefix_digest_hex: &str) -> Self {
        Self {
            kind: "open-checkpoint".into(),
            start_index: 0,
            end_index: prefix_length,
            record_count: prefix_length,
            ordered_ids_digest: prefix_digest_hex.into(),
            covered_record_digest: None,
            suffix_limit: None,
        }
    }
    pub fn stewarded(prefix_length: u64, prefix_digest_hex: &str, covered_digest: Option<String>) -> Self {
        Self {
            kind: "stewarded-base".into(),
            start_index: 0,
            end_index: prefix_length,
            record_count: prefix_length,
            ordered_ids_digest: prefix_digest_hex.into(),
            covered_record_digest: covered_digest,
            suffix_limit: Some(STEWARDED_SUFFIX_LIMIT),
        }
    }
    fn to_value(&self) -> Value {
        json!({
            "kind": &self.kind,
            "startIndex": self.start_index,
            "endIndex": self.end_index,
            "recordCount": self.record_count,
            "orderedIdsDigest": &self.ordered_ids_digest,
            "coveredRecordDigest": &self.covered_record_digest,
            "suffixLimit": &self.suffix_limit,
        })
    }
    fn from_value(value: &Value) -> Result<Self> {
        let map = as_object(value, "BAD_COVERAGE")?;
        for key in map.keys() {
            if ![
                "kind", "startIndex", "endIndex", "recordCount", "orderedIdsDigest",
                "coveredRecordDigest", "suffixLimit",
            ]
            .contains(&key.as_str())
            {
                return fail("BAD_COVERAGE", key.clone());
            }
        }
        Ok(Self {
            kind: str_field(value, "kind", "BAD_COVERAGE")?.to_string(),
            start_index: u64_field(value, "startIndex", "BAD_COVERAGE")?,
            end_index: u64_field(value, "endIndex", "BAD_COVERAGE")?,
            record_count: u64_field(value, "recordCount", "BAD_COVERAGE")?,
            ordered_ids_digest: str_field(value, "orderedIdsDigest", "BAD_COVERAGE")?.to_string(),
            covered_record_digest: opt_str_field(value, "coveredRecordDigest", "BAD_COVERAGE")?,
            suffix_limit: match field(value, "suffixLimit", "BAD_COVERAGE")? {
                Value::Null => None,
                Value::Number(n) => Some(n.as_u64().ok_or(SnapshotError::new("BAD_COVERAGE", "suffixLimit"))?),
                _ => return fail("BAD_COVERAGE", "suffixLimit"),
            },
        })
    }
}

#[derive(Clone, Debug)]
pub struct SnapshotInput {
    pub profile: Profile,
    pub atlas_key: String,
    pub source_release: String,
    pub epoch: u64,
    pub prefix_length: u64,
    pub prefix_digest: String,
    pub game_root: String,
    pub protocol_root: String,
    pub previous_snapshot_digest: Option<String>,
    pub coverage: Coverage,
    pub anchor: Option<Value>,
    pub sections: SnapshotSections,
    pub extensions: Option<Vec<String>>,
}

#[derive(Clone, Debug)]
pub struct SnapshotV2 {
    pub header: Value,
    pub sections: SnapshotSections,
    pub canonical_bytes: Vec<u8>,
    pub digest: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SectionEntry {
    pub id: String,
    pub bytes: u64,
    pub sha256: String,
}

fn as_object<'a>(value: &'a Value, code: &'static str) -> Result<&'a serde_json::Map<String, Value>> {
    value
        .as_object()
        .ok_or_else(|| SnapshotError::new(code, "expected object"))
}

fn field<'a>(value: &'a Value, key: &str, code: &'static str) -> Result<&'a Value> {
    as_object(value, code)?
        .get(key)
        .ok_or_else(|| SnapshotError::new(code, format!("missing {key}")))
}

fn str_field<'a>(value: &'a Value, key: &str, code: &'static str) -> Result<&'a str> {
    field(value, key, code)?
        .as_str()
        .ok_or_else(|| SnapshotError::new(code, format!("{key} not string")))
}

fn opt_str_field(value: &Value, key: &str, code: &'static str) -> Result<Option<String>> {
    match field(value, key, code)? {
        Value::Null => Ok(None),
        Value::String(s) => Ok(Some(s.clone())),
        _ => fail(code, format!("{key} not string/null")),
    }
}

fn u64_field(value: &Value, key: &str, code: &'static str) -> Result<u64> {
    field(value, key, code)?
        .as_u64()
        .ok_or_else(|| SnapshotError::new(code, format!("{key} not u64")))
}

fn is_hex_len(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_hex64(value: &str) -> bool {
    is_hex_len(value, 64)
}

fn is_hex128(value: &str) -> bool {
    is_hex_len(value, 128)
}

fn is_valid_namespace(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.is_empty() || bytes.len() > 24 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() || !bytes[bytes.len() - 1].is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

fn is_valid_atlas_key(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.is_empty() || bytes.len() > 128 {
        return false;
    }
    bytes.iter().all(|b| {
        b.is_ascii_alphanumeric() || matches!(*b, b'.' | b'_' | b':' | b'/' | b'-')
    })
}

pub fn is_core_section(id: &str) -> bool {
    CORE_SECTION_IDS.contains(&id)
}

pub fn is_extension_section(id: &str) -> bool {
    let parts: Vec<&str> = id.split('.').collect();
    if parts.len() != 3 || parts[0] != "ext" {
        return false;
    }
    if parts[1].is_empty() || parts[1].len() > 24 || parts[2].is_empty() || parts[2].len() > 32 {
        return false;
    }
    for part in &parts[1..] {
        let bytes = part.as_bytes();
        if !bytes[0].is_ascii_lowercase() {
            return false;
        }
        if !bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
        {
            return false;
        }
    }
    !FORBIDDEN_SECTION_WORDS.iter().any(|word| id.contains(word))
}

pub fn check_section_id(id: &str) -> Result<()> {
    if id.is_empty() || id.len() > 64 {
        return fail("BAD_SECTION_ID", id);
    }
    let lower = id.to_ascii_lowercase();
    for word in FORBIDDEN_SECTION_WORDS {
        if lower.contains(word) {
            return fail("FORBIDDEN_SECTION", id);
        }
    }
    if !is_core_section(id) && !is_extension_section(id) {
        return fail("UNKNOWN_SECTION", id);
    }
    Ok(())
}

fn check_forbidden_keys(value: &Value, path: &str) -> Result<()> {
    match value {
        Value::Array(items) => {
            for (index, item) in items.iter().enumerate() {
                check_forbidden_keys(item, &format!("{path}[{index}]"))?;
            }
        }
        Value::Object(map) => {
            for (key, item) in map {
                let lower = key.to_ascii_lowercase();
                if FORBIDDEN_KEYS.contains(&lower.as_str()) || FORBIDDEN_KEYS.contains(&key.as_str()) {
                    return fail("FORBIDDEN_FIELD", format!("{path}.{key}"));
                }
                check_forbidden_keys(item, &format!("{path}.{key}"))?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub fn validate_p10_extension(value: &Value) -> Result<()> {
    let map = as_object(value, "BAD_EXTENSION_PAYLOAD")?;
    let allowed = ["schema", "provider", "fields", "encounters", "active_by_actor"];
    for key in map.keys() {
        if !allowed.contains(&key.as_str()) {
            return fail("BAD_EXTENSION_PAYLOAD", format!("p10 unknown key {key}"));
        }
    }
    if str_field(value, "schema", "BAD_EXTENSION_PAYLOAD")? != P10_EXTENSION_SCHEMA {
        return fail("BAD_EXTENSION_PAYLOAD", "p10 schema");
    }
    if str_field(value, "provider", "BAD_EXTENSION_PAYLOAD")? != "P10" {
        return fail("BAD_EXTENSION_PAYLOAD", "p10 provider");
    }
    let fields = field(value, "fields", "BAD_EXTENSION_PAYLOAD")?
        .as_array()
        .ok_or_else(|| SnapshotError::new("BAD_EXTENSION_PAYLOAD", "p10 fields"))?;
    if fields.len() != P10_ENCOUNTER_STATE_FIELDS.len()
        || fields
            .iter()
            .zip(P10_ENCOUNTER_STATE_FIELDS.iter())
            .any(|(value, expected)| value.as_str() != Some(*expected))
    {
        return fail("BAD_EXTENSION_PAYLOAD", "p10 fields list");
    }
    let encounters = as_object(field(value, "encounters", "BAD_EXTENSION_PAYLOAD")?, "BAD_EXTENSION_PAYLOAD")?;
    for (id, encounter) in encounters {
        if !is_hex64(id) {
            return fail("BAD_EXTENSION_PAYLOAD", "p10 encounter id");
        }
        let entry = as_object(encounter, "BAD_EXTENSION_PAYLOAD")?;
        for field_name in P10_ENCOUNTER_STATE_FIELDS {
            if !entry.contains_key(field_name) {
                return fail("BAD_EXTENSION_PAYLOAD", format!("p10 missing {field_name}"));
            }
        }
        for key in entry.keys() {
            if !P10_ENCOUNTER_STATE_FIELDS.contains(&key.as_str()) {
                return fail("BAD_EXTENSION_PAYLOAD", format!("p10 unknown field {key}"));
            }
        }
        if str_field(encounter, "id", "BAD_EXTENSION_PAYLOAD")? != id.as_str()
            || !is_hex64(str_field(encounter, "profile_id", "BAD_EXTENSION_PAYLOAD")?)
        {
            return fail("BAD_EXTENSION_PAYLOAD", "p10 encounter id/profile");
        }
    }
    let active = as_object(
        field(value, "active_by_actor", "BAD_EXTENSION_PAYLOAD")?,
        "BAD_EXTENSION_PAYLOAD",
    )?;
    for (actor, active_id) in active {
        let active_id = active_id
            .as_str()
            .ok_or_else(|| SnapshotError::new("BAD_EXTENSION_PAYLOAD", "p10 active id"))?;
        if !is_hex64(actor) || !is_hex64(active_id) || !encounters.contains_key(active_id) {
            return fail("BAD_EXTENSION_PAYLOAD", "p10 active_by_actor");
        }
    }
    check_forbidden_keys(value, P10_EXTENSION_SECTION)
}

pub fn validate_p11_extension(value: &Value) -> Result<()> {
    let map = as_object(value, "BAD_EXTENSION_PAYLOAD")?;
    let mut allowed: Vec<&str> = vec!["schema", "provider", "fields"];
    allowed.extend(P11_PROGRESSION_STATE_FIELDS.iter().copied());
    for key in map.keys() {
        if !allowed.contains(&key.as_str()) {
            return fail("BAD_EXTENSION_PAYLOAD", format!("p11 unknown key {key}"));
        }
    }
    if str_field(value, "schema", "BAD_EXTENSION_PAYLOAD")? != P11_EXTENSION_SCHEMA {
        return fail("BAD_EXTENSION_PAYLOAD", "p11 schema");
    }
    if str_field(value, "provider", "BAD_EXTENSION_PAYLOAD")? != "P11" {
        return fail("BAD_EXTENSION_PAYLOAD", "p11 provider");
    }
    let fields = field(value, "fields", "BAD_EXTENSION_PAYLOAD")?
        .as_array()
        .ok_or_else(|| SnapshotError::new("BAD_EXTENSION_PAYLOAD", "p11 fields"))?;
    if fields.len() != P11_PROGRESSION_STATE_FIELDS.len()
        || fields
            .iter()
            .zip(P11_PROGRESSION_STATE_FIELDS.iter())
            .any(|(value, expected)| value.as_str() != Some(*expected))
    {
        return fail("BAD_EXTENSION_PAYLOAD", "p11 fields list");
    }
    for field_name in P11_PROGRESSION_STATE_FIELDS {
        if !map.contains_key(field_name) {
            return fail("BAD_EXTENSION_PAYLOAD", format!("p11 missing {field_name}"));
        }
    }
    if u64_field(value, "version", "BAD_EXTENSION_PAYLOAD")? != 1 {
        return fail("BAD_EXTENSION_PAYLOAD", "p11 version");
    }
    if !is_hex64(str_field(value, "profile_id", "BAD_EXTENSION_PAYLOAD")?) {
        return fail("BAD_EXTENSION_PAYLOAD", "p11 profile_id");
    }
    if str_field(value, "content_version", "BAD_EXTENSION_PAYLOAD")?.is_empty()
        || str_field(value, "base_season_id", "BAD_EXTENSION_PAYLOAD")?.is_empty()
        || str_field(value, "season_id", "BAD_EXTENSION_PAYLOAD")?.is_empty()
    {
        return fail("BAD_EXTENSION_PAYLOAD", "p11 strings");
    }
    u64_field(value, "season_index", "BAD_EXTENSION_PAYLOAD")?;
    let mode = as_object(field(value, "mode", "BAD_EXTENSION_PAYLOAD")?, "BAD_EXTENSION_PAYLOAD")?;
    let kind = mode
        .get("kind")
        .and_then(Value::as_str)
        .ok_or_else(|| SnapshotError::new("BAD_EXTENSION_PAYLOAD", "p11 mode kind"))?;
    if kind != "open" && kind != "stewarded" {
        return fail("BAD_EXTENSION_PAYLOAD", "p11 mode kind");
    }
    if kind == "stewarded" && !matches!(mode.get("p05_enabled"), Some(Value::Bool(_))) {
        return fail("BAD_EXTENSION_PAYLOAD", "p11 mode p05_enabled");
    }
    for object_field in ["players", "used_receipts", "crop_cycles", "projects", "reward_claims"] {
        as_object(field(value, object_field, "BAD_EXTENSION_PAYLOAD")?, "BAD_EXTENSION_PAYLOAD")?;
    }
    for array_field in ["season_objectives", "archived_seasons", "contributions"] {
        if field(value, array_field, "BAD_EXTENSION_PAYLOAD")?.as_array().is_none() {
            return fail("BAD_EXTENSION_PAYLOAD", format!("p11 {array_field}"));
        }
    }
    match field(value, "epoch", "BAD_EXTENSION_PAYLOAD")? {
        Value::Null => {}
        Value::Number(n) if n.as_u64().is_some() => {}
        _ => return fail("BAD_EXTENSION_PAYLOAD", "p11 epoch"),
    }
    check_forbidden_keys(value, P11_EXTENSION_SECTION)
}

pub fn validate_extension_payload(id: &str, value: &Value) -> Result<()> {
    if id == P10_EXTENSION_SECTION {
        return validate_p10_extension(value);
    }
    if id == P11_EXTENSION_SECTION {
        return validate_p11_extension(value);
    }
    Ok(())
}

fn canonical_bytes(value: &Value, code: &'static str) -> Result<Vec<u8>> {
    canonical_value_string(value)
        .map(|text| text.into_bytes())
        .map_err(|_| SnapshotError::new(code, "canonicalization failed"))
}

fn sha256_bytes(bytes: &[u8]) -> [u8; 32] {
    let digest = Sha256::digest(bytes);
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn read_u16(bytes: &[u8], cursor: &mut usize) -> Result<u16> {
    let end = cursor.checked_add(2).ok_or_else(|| SnapshotError::new("TRUNCATED", "u16"))?;
    if end > bytes.len() {
        return fail("TRUNCATED", "u16");
    }
    let mut arr = [0u8; 2];
    arr.copy_from_slice(&bytes[*cursor..end]);
    *cursor = end;
    Ok(u16::from_be_bytes(arr))
}

fn read_u32(bytes: &[u8], cursor: &mut usize) -> Result<u32> {
    let end = cursor.checked_add(4).ok_or_else(|| SnapshotError::new("TRUNCATED", "u32"))?;
    if end > bytes.len() {
        return fail("TRUNCATED", "u32");
    }
    let mut arr = [0u8; 4];
    arr.copy_from_slice(&bytes[*cursor..end]);
    *cursor = end;
    Ok(u32::from_be_bytes(arr))
}

fn read_exact<'a>(bytes: &'a [u8], cursor: &mut usize, len: usize) -> Result<&'a [u8]> {
    let end = cursor.checked_add(len).ok_or_else(|| SnapshotError::new("TRUNCATED", "bytes"))?;
    if end > bytes.len() {
        return fail("TRUNCATED", "bytes");
    }
    let slice = &bytes[*cursor..end];
    *cursor = end;
    Ok(slice)
}

fn validate_anchor_shape(anchor: &Value, require_signature: bool) -> Result<()> {
    let map = as_object(anchor, "BAD_ANCHOR")?;
    let allowed = [
        "profileId", "epoch", "coverage", "baseRoot", "endIndex", "previousAnchor",
        "endRoot", "rulesVersion", "operator", "signature",
    ];
    for key in map.keys() {
        if !allowed.contains(&key.as_str()) {
            return fail("BAD_ANCHOR", format!("unexpected {key}"));
        }
    }
    if !is_hex64(str_field(anchor, "profileId", "BAD_ANCHOR")?) {
        return fail("BAD_ANCHOR", "profileId");
    }
    u64_field(anchor, "epoch", "BAD_ANCHOR")?;
    let coverage = field(anchor, "coverage", "BAD_ANCHOR")?;
    let cov_map = as_object(coverage, "BAD_ANCHOR")?;
    for key in cov_map.keys() {
        if !["startIndex", "endIndex"].contains(&key.as_str()) {
            return fail("BAD_ANCHOR", format!("coverage.{key}"));
        }
    }
    let start = u64_field(coverage, "startIndex", "BAD_ANCHOR")?;
    let end = u64_field(coverage, "endIndex", "BAD_ANCHOR")?;
    if end < start {
        return fail("BAD_ANCHOR", "coverage order");
    }
    if !is_hex64(str_field(anchor, "baseRoot", "BAD_ANCHOR")?)
        || !is_hex64(str_field(anchor, "endRoot", "BAD_ANCHOR")?)
    {
        return fail("BAD_ANCHOR", "roots");
    }
    if u64_field(anchor, "endIndex", "BAD_ANCHOR")? < end {
        return fail("BAD_ANCHOR", "endIndex");
    }
    match field(anchor, "previousAnchor", "BAD_ANCHOR")? {
        Value::Null => {}
        Value::String(s) if is_hex64(s) => {}
        _ => return fail("BAD_ANCHOR", "previousAnchor"),
    }
    if str_field(anchor, "rulesVersion", "BAD_ANCHOR")? != RULES_VERSION {
        return fail("BAD_ANCHOR", "rulesVersion");
    }
    let operator = str_field(anchor, "operator", "BAD_ANCHOR")?;
    if !is_hex64(operator) {
        return fail("BAD_ANCHOR", "operator");
    }
    let signature = str_field(anchor, "signature", "BAD_ANCHOR")?;
    if require_signature {
        if !is_hex128(signature) {
            return fail("BAD_ANCHOR", "signature");
        }
    } else if !signature.is_empty() && !is_hex128(signature) {
        return fail("BAD_ANCHOR", "signature");
    }
    Ok(())
}

pub fn steward_anchor_body(anchor: &Value) -> Result<String> {
    validate_anchor_shape(anchor, false)?;
    let coverage = field(anchor, "coverage", "BAD_ANCHOR")?;
    let body = json!([
        "freeworld-steward-base",
        1,
        str_field(anchor, "profileId", "BAD_ANCHOR")?,
        u64_field(anchor, "epoch", "BAD_ANCHOR")?,
        u64_field(coverage, "startIndex", "BAD_ANCHOR")?,
        u64_field(coverage, "endIndex", "BAD_ANCHOR")?,
        str_field(anchor, "baseRoot", "BAD_ANCHOR")?,
        u64_field(anchor, "endIndex", "BAD_ANCHOR")?,
        field(anchor, "previousAnchor", "BAD_ANCHOR")?,
        str_field(anchor, "endRoot", "BAD_ANCHOR")?,
        str_field(anchor, "rulesVersion", "BAD_ANCHOR")?,
    ]);
    canonical_value_string(&body).map_err(|_| SnapshotError::new("BAD_ANCHOR", "canonical"))
}

pub fn verify_steward_anchor(
    anchor: &Value,
    expected_profile_id: Option<&str>,
    expected_operator: Option<&str>,
) -> Result<()> {
    validate_anchor_shape(anchor, true)?;
    let profile_id = str_field(anchor, "profileId", "BAD_ANCHOR")?;
    if let Some(expected) = expected_profile_id {
        if profile_id != expected {
            return fail("WRONG_PROFILE", profile_id);
        }
    }
    let operator = str_field(anchor, "operator", "BAD_ANCHOR")?;
    if let Some(expected) = expected_operator {
        if operator != expected {
            return fail("BAD_OPERATOR", operator);
        }
    }
    let body = steward_anchor_body(anchor)?;
    let signature_hex = str_field(anchor, "signature", "BAD_ANCHOR")?;
    let mut pk = [0u8; 32];
    let mut sig = [0u8; 64];
    hex::decode_to_slice(operator, &mut pk).map_err(|_| SnapshotError::new("BAD_ANCHOR", "operator hex"))?;
    hex::decode_to_slice(signature_hex, &mut sig).map_err(|_| SnapshotError::new("BAD_ANCHOR", "signature hex"))?;
    let key = VerifyingKey::from_bytes(&pk).map_err(|_| SnapshotError::new("BAD_ANCHOR", "key"))?;
    key.verify_strict(body.as_bytes(), &Signature::from_bytes(&sig))
        .map_err(|_| SnapshotError::new("BAD_OPERATOR_SIGNATURE", "ed25519"))?;
    Ok(())
}

pub fn sign_anchor_with_key(anchor_without_signature: &Value, signing_key: &SigningKey) -> Result<Value> {
    let mut anchor = anchor_without_signature.clone();
    let obj = anchor
        .as_object_mut()
        .ok_or_else(|| SnapshotError::new("BAD_ANCHOR", "object"))?;
    obj.insert(
        "operator".into(),
        Value::String(hex::encode(signing_key.verifying_key().as_bytes())),
    );
    obj.insert("signature".into(), Value::String(String::new()));
    validate_anchor_shape(&anchor, false)?;
    let body = steward_anchor_body(&anchor)?;
    let signature = signing_key.sign(body.as_bytes());
    let obj = anchor
        .as_object_mut()
        .ok_or_else(|| SnapshotError::new("BAD_ANCHOR", "object"))?;
    obj.insert("signature".into(), Value::String(hex::encode(signature.to_bytes())));
    Ok(anchor)
}

fn validate_coverage_value(value: &Value, prefix_length: u64, profile_type: &str) -> Result<()> {
    let coverage = Coverage::from_value(value)?;
    if coverage.kind != "open-checkpoint" && coverage.kind != "stewarded-base" {
        return fail("BAD_COVERAGE", "kind");
    }
    if profile_type == "open" && coverage.kind != "open-checkpoint" {
        return fail("BAD_COVERAGE", "kind/profile");
    }
    if profile_type == "stewarded" && coverage.kind != "stewarded-base" {
        return fail("BAD_COVERAGE", "kind/profile");
    }
    if coverage.start_index != 0 || coverage.end_index != prefix_length || coverage.record_count != prefix_length {
        return fail("BAD_COVERAGE", "bounds");
    }
    if !is_hex64(&coverage.ordered_ids_digest) {
        return fail("BAD_COVERAGE", "digest");
    }
    if let Some(digest) = &coverage.covered_record_digest {
        if !is_hex64(digest) {
            return fail("BAD_COVERAGE", "covered digest");
        }
    }
    let expected_limit = if profile_type == "stewarded" {
        Some(STEWARDED_SUFFIX_LIMIT)
    } else {
        None
    };
    if coverage.suffix_limit != expected_limit {
        return fail("BAD_COVERAGE", "suffixLimit");
    }
    Ok(())
}

fn validate_header_value(
    header: &Value,
    limits: &SnapshotLimits,
) -> Result<Vec<SectionEntry>> {
    let map = as_object(header, "BAD_HEADER")?;
    let required = [
        "schema", "formatVersion", "snapshotRevision", "profileId", "atlasNamespace",
        "profileType", "atlasKey", "reducerId", "protocolFixtureVersion", "terrainVersion",
        "sourceRelease", "domain", "epoch", "prefixLength", "prefixDigest", "gameRoot",
        "protocolRoot", "coverage", "previousSnapshotDigest", "anchor", "sections", "extensions",
    ];
    for key in map.keys() {
        if !required.contains(&key.as_str()) {
            return fail("BAD_HEADER", format!("unexpected {key}"));
        }
    }
    for key in required {
        if !map.contains_key(key) {
            return fail("BAD_HEADER", format!("missing {key}"));
        }
    }
    if str_field(header, "schema", "BAD_HEADER")? != SNAPSHOT_SCHEMA {
        return fail("BAD_SCHEMA", "schema");
    }
    if u64_field(header, "formatVersion", "BAD_HEADER")? != SNAPSHOT_FORMAT_VERSION {
        return fail("BAD_VERSION", "formatVersion");
    }
    if str_field(header, "snapshotRevision", "BAD_HEADER")? != SNAPSHOT_REVISION {
        return fail("BAD_SCHEMA", "snapshotRevision");
    }
    let profile_id = str_field(header, "profileId", "BAD_HEADER")?;
    if !is_hex64(profile_id) {
        return fail("BAD_PROFILE", "profileId");
    }
    if !is_valid_namespace(str_field(header, "atlasNamespace", "BAD_HEADER")?) {
        return fail("BAD_PROFILE", "atlasNamespace");
    }
    let profile_type = str_field(header, "profileType", "BAD_HEADER")?;
    if profile_type != "open" && profile_type != "stewarded" {
        return fail("BAD_PROFILE", "profileType");
    }
    if !is_valid_atlas_key(str_field(header, "atlasKey", "BAD_HEADER")?) {
        return fail("BAD_ATLAS", "atlasKey");
    }
    if str_field(header, "reducerId", "BAD_HEADER")? != RULES_VERSION {
        return fail("WRONG_REDUCER", "reducerId");
    }
    if u64_field(header, "protocolFixtureVersion", "BAD_HEADER")? != PROTOCOL_FIXTURE_VERSION {
        return fail("WRONG_FIXTURE_VERSION", "protocolFixtureVersion");
    }
    if u64_field(header, "terrainVersion", "BAD_HEADER")? != TERRAIN_VERSION as u64 {
        return fail("WRONG_TERRAIN", "terrainVersion");
    }
    let release = str_field(header, "sourceRelease", "BAD_HEADER")?;
    if release.is_empty() || release.len() > 64 {
        return fail("BAD_HEADER", "sourceRelease");
    }
    let expected_domain = format!("freeworld/v2/intent/{profile_id}");
    if str_field(header, "domain", "BAD_HEADER")? != expected_domain.as_str() {
        return fail("WRONG_DOMAIN", "domain");
    }
    u64_field(header, "epoch", "BAD_HEADER")?;
    let prefix_length = u64_field(header, "prefixLength", "BAD_HEADER")?;
    if !is_hex64(str_field(header, "prefixDigest", "BAD_HEADER")?)
        || !is_hex64(str_field(header, "gameRoot", "BAD_HEADER")?)
        || !is_hex64(str_field(header, "protocolRoot", "BAD_HEADER")?)
    {
        return fail("BAD_DIGEST", "roots");
    }
    validate_coverage_value(field(header, "coverage", "BAD_HEADER")?, prefix_length, profile_type)?;
    if let Some(prev) = opt_str_field(header, "previousSnapshotDigest", "BAD_HEADER")? {
        if !is_hex64(&prev) {
            return fail("BAD_DIGEST", "previousSnapshotDigest");
        }
    }
    let anchor = field(header, "anchor", "BAD_HEADER")?;
    if !anchor.is_null() {
        validate_anchor_shape(anchor, true)?;
        if str_field(anchor, "profileId", "BAD_ANCHOR")? != profile_id.as_str() {
            return fail("BAD_ANCHOR", "profileId");
        }
    }
    if profile_type == "open" && !anchor.is_null() {
        return fail("BAD_ANCHOR", "open anchor");
    }
    let section_values = field(header, "sections", "BAD_HEADER")?
        .as_array()
        .ok_or_else(|| SnapshotError::new("BAD_SECTION", "sections array"))?;
    if section_values.len() > limits.max_sections {
        return fail("TOO_LARGE", "section count");
    }
    let mut entries: Vec<SectionEntry> = Vec::new();
    for value in section_values {
        let entry_map = as_object(value, "BAD_SECTION")?;
        if entry_map.len() != 3
            || !entry_map.contains_key("id")
            || !entry_map.contains_key("bytes")
            || !entry_map.contains_key("sha256")
        {
            return fail("BAD_SECTION", "entry fields");
        }
        let id = str_field(value, "id", "BAD_SECTION")?.to_string();
        check_section_id(&id)?;
        let bytes = u64_field(value, "bytes", "BAD_SECTION")?;
        let sha = str_field(value, "sha256", "BAD_SECTION")?;
        if !is_hex64(sha) {
            return fail("BAD_SECTION", "sha256");
        }
        if let Some(previous) = entries.last() {
            if previous.id.as_str() >= id.as_str() {
                return fail("BAD_SECTION_ORDER", id.clone());
            }
        }
        entries.push(SectionEntry {
            id,
            bytes,
            sha256: sha.to_string(),
        });
    }
    if entries.len() > limits.max_sections {
        return fail("TOO_LARGE", "sections");
    }
    for core in CORE_SECTION_IDS {
        if !entries.iter().any(|entry| entry.id == core) {
            return fail("MISSING_SECTION", core);
        }
    }
    let extension_values = field(header, "extensions", "BAD_HEADER")?
        .as_array()
        .ok_or_else(|| SnapshotError::new("BAD_HEADER", "extensions array"))?;
    let mut extensions: BTreeSet<String> = BTreeSet::new();
    for value in extension_values {
        let id = value
            .as_str()
            .ok_or_else(|| SnapshotError::new("BAD_EXTENSION", "extension id"))?;
        check_section_id(id)?;
        if !is_extension_section(id) {
            return fail("BAD_EXTENSION", id);
        }
        if !extensions.insert(id.to_string()) {
            return fail("BAD_EXTENSION", id);
        }
    }
    for entry in &entries {
        if is_extension_section(&entry.id) {
            if !extensions.contains(&entry.id) {
                return fail("UNREGISTERED_EXTENSION", entry.id.clone());
            }
        } else if extensions.contains(&entry.id) {
            return fail("BAD_EXTENSION", entry.id.clone());
        }
    }
    Ok(entries)
}

pub fn build_snapshot(input: &SnapshotInput, limits: &SnapshotLimits) -> Result<SnapshotV2> {
    input.profile.validate().map_err(|_| SnapshotError::new("BAD_PROFILE", "profile"))?;
    if !is_valid_atlas_key(&input.atlas_key) {
        return fail("BAD_ATLAS", input.atlas_key.clone());
    }
    if input.source_release.is_empty() || input.source_release.len() > 64 {
        return fail("BAD_HEADER", "sourceRelease");
    }
    if !is_hex64(&input.prefix_digest)
        || !is_hex64(&input.game_root)
        || !is_hex64(&input.protocol_root)
    {
        return fail("BAD_DIGEST", "roots");
    }
    if let Some(prev) = &input.previous_snapshot_digest {
        if !is_hex64(prev) {
            return fail("BAD_DIGEST", "previousSnapshotDigest");
        }
    }
    let profile_id = input.profile.profile_id();
    let profile_type = input.profile.profile_type.as_str();
    let coverage_value = input.coverage.to_value();
    validate_coverage_value(&coverage_value, input.prefix_length, profile_type)?;
    let coverage = Coverage::from_value(&coverage_value)?;
    if coverage.ordered_ids_digest.as_str() != input.prefix_digest.as_str() {
        return fail("BAD_COVERAGE", "orderedIdsDigest");
    }
    if let Some(anchor) = &input.anchor {
        validate_anchor_shape(anchor, true)?;
        if str_field(anchor, "profileId", "BAD_ANCHOR")? != profile_id.as_str() {
            return fail("BAD_ANCHOR", "profileId");
        }
    }
    if profile_type == "open" && input.anchor.is_some() {
        return fail("BAD_ANCHOR", "open anchor");
    }
    if input.sections.len() > limits.max_sections {
        return fail("TOO_LARGE", "sections");
    }
    for core in CORE_SECTION_IDS {
        if !input.sections.contains_key(core) {
            return fail("MISSING_SECTION", core);
        }
    }
    let mut entries_json: Vec<Value> = Vec::new();
    let mut section_bytes: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut derived_extensions: Vec<String> = Vec::new();
    for (id, value) in &input.sections {
        check_section_id(id)?;
        check_forbidden_keys(value, id)?;
        validate_extension_payload(id, value)?;
        if is_extension_section(id) {
            derived_extensions.push(id.clone());
        }
        let bytes = canonical_bytes(value, "BAD_SECTION")?;
        if bytes.len() > limits.max_section_bytes {
            return fail("TOO_LARGE", format!("section {id}"));
        }
        let digest = hex::encode(sha256_bytes(&bytes));
        entries_json.push(json!({
            "id": id,
            "bytes": bytes.len() as u64,
            "sha256": digest,
        }));
        section_bytes.insert(id.clone(), bytes);
    }
    derived_extensions.sort();
    if !derived_extensions.is_empty() && input.extensions.is_none() {
        return fail("BAD_EXTENSION", "extension sections must be registered explicitly");
    }
    if let Some(given) = &input.extensions {
        let mut sorted = given.clone();
        sorted.sort();
        if sorted.as_slice() != derived_extensions.as_slice() {
            return fail("BAD_EXTENSION", "extension list mismatch");
        }
    }
    let header = json!({
        "schema": SNAPSHOT_SCHEMA,
        "formatVersion": SNAPSHOT_FORMAT_VERSION,
        "snapshotRevision": SNAPSHOT_REVISION,
        "profileId": &profile_id,
        "atlasNamespace": &input.profile.atlas_namespace,
        "profileType": profile_type,
        "atlasKey": &input.atlas_key,
        "reducerId": RULES_VERSION,
        "protocolFixtureVersion": PROTOCOL_FIXTURE_VERSION,
        "terrainVersion": TERRAIN_VERSION,
        "sourceRelease": &input.source_release,
        "domain": input.profile.intent_domain(),
        "epoch": input.epoch,
        "prefixLength": input.prefix_length,
        "prefixDigest": &input.prefix_digest,
        "gameRoot": &input.game_root,
        "protocolRoot": &input.protocol_root,
        "coverage": coverage_value,
        "previousSnapshotDigest": &input.previous_snapshot_digest,
        "anchor": &input.anchor,
        "sections": entries_json,
        "extensions": derived_extensions,
    });
    validate_header_value(&header, limits)?;
    let header_bytes = canonical_bytes(&header, "BAD_HEADER")?;
    if header_bytes.len() > limits.max_header_bytes {
        return fail("TOO_LARGE", "header");
    }
    let mut canonical = Vec::new();
    canonical.extend_from_slice(&(header_bytes.len() as u32).to_be_bytes());
    canonical.extend_from_slice(&header_bytes);
    canonical.extend_from_slice(&(input.sections.len() as u32).to_be_bytes());
    for (id, bytes) in &section_bytes {
        let id_bytes = id.as_bytes();
        if id_bytes.len() > u16::MAX as usize {
            return fail("BAD_SECTION", "id length");
        }
        canonical.extend_from_slice(&(id_bytes.len() as u16).to_be_bytes());
        canonical.extend_from_slice(id_bytes);
        canonical.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
        canonical.extend_from_slice(&sha256_bytes(bytes));
        canonical.extend_from_slice(bytes);
    }
    if canonical.len() > limits.max_decoded_bytes {
        return fail("TOO_LARGE", "canonical");
    }
    let digest = sha256_hex(&canonical);
    Ok(SnapshotV2 {
        header,
        sections: input.sections.clone(),
        canonical_bytes: canonical,
        digest,
    })
}

pub fn parse_snapshot(bytes: &[u8], limits: &SnapshotLimits) -> Result<SnapshotV2> {
    if bytes.len() > limits.max_decoded_bytes {
        return fail("DECODE_LIMIT", "canonical bytes");
    }
    let mut cursor = 0usize;
    let header_len = read_u32(bytes, &mut cursor)? as usize;
    if header_len > limits.max_header_bytes {
        return fail("TOO_LARGE", "header");
    }
    let header_slice = read_exact(bytes, &mut cursor, header_len)?;
    let header_text = std::str::from_utf8(header_slice)
        .map_err(|_| SnapshotError::new("BAD_HEADER", "utf8"))?;
    let header: Value = serde_json::from_str(header_text)
        .map_err(|_| SnapshotError::new("BAD_HEADER", "json"))?;
    let canonical_header = canonical_value_string(&header)
        .map_err(|_| SnapshotError::new("BAD_HEADER", "canonical"))?;
    if canonical_header.as_str() != header_text {
        return fail("NON_CANONICAL_HEADER", "header");
    }
    let directory = validate_header_value(&header, limits)?;
    let count = read_u32(bytes, &mut cursor)? as usize;
    if count != directory.len() {
        return fail("BAD_SECTION", "section count");
    }
    let mut sections: SnapshotSections = BTreeMap::new();
    let mut previous_id: Option<String> = None;
    for i in 0..count {
        let id_len = read_u16(bytes, &mut cursor)? as usize;
        if id_len == 0 || id_len > 64 {
            return fail("BAD_SECTION", "id length");
        }
        let id_slice = read_exact(bytes, &mut cursor, id_len)?;
        let id = std::str::from_utf8(id_slice)
            .map_err(|_| SnapshotError::new("BAD_SECTION", "id utf8"))?
            .to_string();
        if let Some(prev) = &previous_id {
            if prev.as_str() >= id.as_str() {
                return fail("BAD_SECTION_ORDER", id);
            }
        }
        previous_id = Some(id.clone());
        if directory[i].id.as_str() != id.as_str() {
            return fail("BAD_SECTION", format!("directory mismatch {id}"));
        }
        let section_len = read_u32(bytes, &mut cursor)? as usize;
        if section_len != directory[i].bytes as usize || section_len > limits.max_section_bytes {
            return fail("BAD_SECTION", format!("length {id}"));
        }
        let declared_digest = read_exact(bytes, &mut cursor, 32)?;
        if hex::encode(declared_digest).as_str() != directory[i].sha256.as_str() {
            return fail("BAD_SECTION_DIGEST", id.clone());
        }
        let section_slice = read_exact(bytes, &mut cursor, section_len)?;
        if sha256_hex(section_slice).as_str() != directory[i].sha256.as_str() {
            return fail("BAD_SECTION_DIGEST", id.clone());
        }
        let text = std::str::from_utf8(section_slice)
            .map_err(|_| SnapshotError::new("BAD_SECTION", "utf8"))?;
        let value: Value = serde_json::from_str(text)
            .map_err(|_| SnapshotError::new("BAD_SECTION", "json"))?;
        let canonical = canonical_value_string(&value)
            .map_err(|_| SnapshotError::new("BAD_SECTION", "canonical"))?;
        if canonical.as_str() != text {
            return fail("NON_CANONICAL_SECTION", id.clone());
        }
        check_forbidden_keys(&value, &id)?;
        validate_extension_payload(&id, &value)?;
        sections.insert(id, value);
    }
    if cursor != bytes.len() {
        return fail("TRAILING_BYTES", "canonical");
    }
    if sections.len() != directory.len() {
        return fail("BAD_SECTION", "section count");
    }
    Ok(SnapshotV2 {
        header,
        sections,
        canonical_bytes: bytes.to_vec(),
        digest: sha256_hex(bytes),
    })
}

pub fn verify_snapshot_basic(snapshot: &SnapshotV2, limits: &SnapshotLimits) -> Result<()> {
    let reparsed = parse_snapshot(&snapshot.canonical_bytes, limits)?;
    if reparsed.digest.as_str() != snapshot.digest.as_str() {
        return fail("BAD_DIGEST", "snapshot digest");
    }
    let header = snapshot.header.clone();
    validate_header_value(&header, limits)?;
    if canonical_value_string(&header).map_err(|_| SnapshotError::new("BAD_HEADER", "canonical"))?
        != canonical_value_string(&reparsed.header).map_err(|_| SnapshotError::new("BAD_HEADER", "canonical"))?
    {
        return fail("BAD_HEADER", "header mismatch");
    }
    Ok(())
}

pub fn verify_snapshot_expected(
    snapshot: &SnapshotV2,
    limits: &SnapshotLimits,
    expected_profile: Option<&Profile>,
    expected_profile_id: Option<&str>,
    expected_atlas_key: Option<&str>,
    expected_profile_type: Option<&str>,
    expected_previous_digest: Option<&str>,
) -> Result<()> {
    verify_snapshot_basic(snapshot, limits)?;
    let header = &snapshot.header;
    if let Some(profile) = expected_profile {
        profile.validate().map_err(|_| SnapshotError::new("BAD_PROFILE", "profile"))?;
        if str_field(header, "profileId", "BAD_HEADER")? != profile.profile_id() {
            return fail("WRONG_PROFILE", "profileId");
        }
        if str_field(header, "domain", "BAD_HEADER")? != profile.intent_domain() {
            return fail("WRONG_DOMAIN", "domain");
        }
    }
    if let Some(expected) = expected_profile_id {
        if str_field(header, "profileId", "BAD_HEADER")? != expected {
            return fail("WRONG_PROFILE", expected);
        }
    }
    if let Some(expected) = expected_atlas_key {
        if str_field(header, "atlasKey", "BAD_HEADER")? != expected {
            return fail("WRONG_ATLAS", expected);
        }
    }
    if let Some(expected) = expected_profile_type {
        if str_field(header, "profileType", "BAD_HEADER")? != expected {
            return fail("WRONG_PROFILE_TYPE", expected);
        }
    }
    if let Some(expected) = expected_previous_digest {
        let actual = opt_str_field(header, "previousSnapshotDigest", "BAD_HEADER")?;
        if actual.as_deref() != Some(expected) {
            return fail("BAD_PREVIOUS_DIGEST", expected);
        }
    }
    Ok(())
}

fn read_archive_container(
    bytes: &[u8],
    limits: &SnapshotLimits,
    decompress: Option<&dyn Fn(&[u8], usize) -> Result<Vec<u8>>>,
) -> Result<SnapshotV2> {
    if bytes.len() < CONTAINER_HEADER_BYTES {
        return fail("TRUNCATED", "archive");
    }
    if &bytes[0..8] != ARCHIVE_MAGIC {
        return fail("BAD_MAGIC", "archive");
    }
    if bytes[8] != ARCHIVE_CONTAINER_VERSION {
        return fail("BAD_CONTAINER_VERSION", "archive");
    }
    let codec = bytes[9];
    if codec != 0 && codec != 1 {
        return fail("BAD_CODEC", "archive");
    }
    if bytes[10] != 0 || bytes[11] != 0 {
        return fail("BAD_FLAGS", "archive");
    }
    let uncompressed_len = u32::from_be_bytes([bytes[12], bytes[13], bytes[14], bytes[15]]) as usize;
    let stored_len = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]) as usize;
    if uncompressed_len > limits.max_decoded_bytes {
        return fail("DECODE_LIMIT", "declared uncompressed length");
    }
    if stored_len > limits.max_compressed_bytes {
        return fail("TOO_LARGE", "compressed length");
    }
    if bytes.len() != CONTAINER_HEADER_BYTES + stored_len {
        return fail("TRAILING_BYTES", "archive length");
    }
    let expected_digest = &bytes[20..52];
    let stored = &bytes[CONTAINER_HEADER_BYTES..];
    let canonical: Vec<u8> = if codec == 0 {
        if stored_len != uncompressed_len {
            return fail("BAD_LENGTH", "raw length");
        }
        stored.to_vec()
    } else {
        let decoder = decompress.ok_or_else(|| {
            SnapshotError::new(
                "COMPRESSION_UNSUPPORTED",
                "gzip decoder must be supplied by a P00-approved standard codec",
            )
        })?;
        let decoded = decoder(stored, limits.max_decoded_bytes)?;
        if decoded.len() > limits.max_decoded_bytes {
            return fail("DECODE_LIMIT", "decoded length");
        }
        if decoded.len() != uncompressed_len {
            return fail("BAD_LENGTH", "decoded length");
        }
        decoded
    };
    if &sha256_bytes(&canonical)[..] != expected_digest {
        return fail("BAD_CANONICAL_DIGEST", "archive");
    }
    parse_snapshot(&canonical, limits)
}

pub fn encode_archive_with(
    snapshot: &SnapshotV2,
    compression: ArchiveCompression,
    compress: Option<&dyn Fn(&[u8]) -> Result<Vec<u8>>>,
    limits: &SnapshotLimits,
) -> Result<Vec<u8>> {
    verify_snapshot_basic(snapshot, limits)?;
    if snapshot.canonical_bytes.len() > limits.max_decoded_bytes {
        return fail("DECODE_LIMIT", "canonical bytes");
    }
    let stored: Vec<u8> = match compression {
        ArchiveCompression::None => snapshot.canonical_bytes.clone(),
        ArchiveCompression::Gzip => {
            let encoder = compress.ok_or_else(|| {
                SnapshotError::new(
                    "COMPRESSION_UNSUPPORTED",
                    "standard gzip encoder must be supplied by P00-approved codec",
                )
            })?;
            encoder(&snapshot.canonical_bytes)?
        }
    };
    if stored.len() > limits.max_compressed_bytes {
        return fail("TOO_LARGE", "compressed");
    }
    let mut out = Vec::with_capacity(CONTAINER_HEADER_BYTES + stored.len());
    out.extend_from_slice(ARCHIVE_MAGIC);
    out.push(ARCHIVE_CONTAINER_VERSION);
    out.push(compression.code());
    out.push(0);
    out.push(0);
    out.extend_from_slice(&(snapshot.canonical_bytes.len() as u32).to_be_bytes());
    out.extend_from_slice(&(stored.len() as u32).to_be_bytes());
    out.extend_from_slice(&sha256_bytes(&snapshot.canonical_bytes));
    out.extend_from_slice(&stored);
    Ok(out)
}

pub fn encode_archive(snapshot: &SnapshotV2, compression: ArchiveCompression, limits: &SnapshotLimits) -> Result<Vec<u8>> {
    encode_archive_with(snapshot, compression, None, limits)
}

pub fn decode_archive_with(
    bytes: &[u8],
    limits: &SnapshotLimits,
    decompress: Option<&dyn Fn(&[u8], usize) -> Result<Vec<u8>>>,
) -> Result<SnapshotV2> {
    read_archive_container(bytes, limits, decompress)
}

pub fn decode_archive(bytes: &[u8], limits: &SnapshotLimits) -> Result<SnapshotV2> {
    decode_archive_with(bytes, limits, None)
}

pub fn read_archive_stream<R: Read>(reader: &mut R, limits: &SnapshotLimits) -> Result<Vec<u8>> {
    let max_file = CONTAINER_HEADER_BYTES
        .checked_add(limits.max_compressed_bytes)
        .ok_or_else(|| SnapshotError::new("TOO_LARGE", "archive limit"))?;
    let mut out: Vec<u8> = Vec::new();
    let mut chunk = vec![0u8; READ_CHUNK_BYTES];
    loop {
        let read = reader
            .read(&mut chunk)
            .map_err(|_| SnapshotError::new("BAD_ARCHIVE", "stream read"))?;
        if read == 0 {
            break;
        }
        if out.len() + read > max_file {
            return fail("TOO_LARGE", "compressed file");
        }
        out.extend_from_slice(&chunk[..read]);
    }
    if out.len() < CONTAINER_HEADER_BYTES {
        return fail("TRUNCATED", "stream");
    }
    Ok(out)
}

pub fn parse_archive_stream<R: Read>(
    reader: &mut R,
    limits: &SnapshotLimits,
    decompress: Option<&dyn Fn(&[u8], usize) -> Result<Vec<u8>>>,
) -> Result<SnapshotV2> {
    let bytes = read_archive_stream(reader, limits)?;
    decode_archive_with(&bytes, limits, decompress)
}

// --- Open checkpoint acceleration (original signed log is never pruned) ---

pub fn open_checkpoint_decision(
    snapshot: &SnapshotV2,
    expected_profile_id: &str,
    current_order: &[String],
    limits: &SnapshotLimits,
) -> Result<Value> {
    verify_snapshot_expected(
        snapshot,
        limits,
        None,
        Some(expected_profile_id),
        None,
        Some("open"),
        None,
    )?;
    let header = &snapshot.header;
    let prefix_length = u64_field(header, "prefixLength", "BAD_HEADER")? as usize;
    let expected_prefix_digest = str_field(header, "prefixDigest", "BAD_HEADER")?;
    if prefix_length > current_order.len() {
        return Ok(json!({
            "valid": false,
            "action": "replay_from_genesis",
            "invalidated": true,
            "reason": "PREFIX_LENGTH_CHANGED",
            "prefixLength": prefix_length,
            "orderLength": current_order.len(),
            "originalLogRetained": true,
        }));
    }
    let prefix = &current_order[..prefix_length];
    let actual = prefix_digest(expected_profile_id, prefix);
    if actual.as_str() != expected_prefix_digest {
        return Ok(json!({
            "valid": false,
            "action": "replay_from_earliest_changed_suffix",
            "invalidated": true,
            "reason": "PREFIX_MISMATCH",
            "prefixLength": prefix_length,
            "orderLength": current_order.len(),
            "originalLogRetained": true,
        }));
    }
    Ok(json!({
        "valid": true,
        "action": "reuse_checkpoint",
        "invalidated": false,
        "reason": Value::Null,
        "prefixLength": prefix_length,
        "orderLength": current_order.len(),
        "originalLogRetained": true,
    }))
}

pub fn create_successor_atlas(
    old_profile: &Profile,
    old_snapshot_digest: &str,
    new_profile: &Profile,
    genesis_digest: &str,
    provenance: &str,
    preserved_archive_digest: &str,
    accepted_genesis_digest: Option<&str>,
    operator_key: Option<&str>,
    signature: Option<&str>,
) -> Result<Value> {
    old_profile.validate().map_err(|_| SnapshotError::new("BAD_PROFILE", "old"))?;
    new_profile.validate().map_err(|_| SnapshotError::new("BAD_PROFILE", "new"))?;
    if !is_hex64(old_snapshot_digest) || !is_hex64(genesis_digest) || !is_hex64(preserved_archive_digest) {
        return fail("BAD_DIGEST", "successor");
    }
    if provenance.is_empty() || provenance.len() > 512 {
        return fail("BAD_PROVENANCE", "provenance");
    }
    let accepted_by = if accepted_genesis_digest == Some(genesis_digest) {
        "explicit"
    } else if let (Some(operator), Some(signature_hex)) = (operator_key, signature) {
        if !is_hex64(operator) || !is_hex128(signature_hex) {
            return fail("GENESIS_NOT_ACCEPTED", "bad signature fields");
        }
        let body = json!([
            "freeworld-successor-genesis",
            1,
            old_profile.profile_id(),
            old_snapshot_digest,
            new_profile.profile_id(),
            new_profile.atlas_namespace,
            genesis_digest,
            provenance,
        ]);
        let text = canonical_value_string(&body).map_err(|_| SnapshotError::new("BAD_PROVENANCE", "canonical"))?;
        let mut pk = [0u8; 32];
        let mut sig = [0u8; 64];
        hex::decode_to_slice(operator, &mut pk).map_err(|_| SnapshotError::new("BAD_DIGEST", "operator"))?;
        hex::decode_to_slice(signature_hex, &mut sig).map_err(|_| SnapshotError::new("BAD_DIGEST", "signature"))?;
        let key = VerifyingKey::from_bytes(&pk).map_err(|_| SnapshotError::new("BAD_DIGEST", "key"))?;
        key.verify_strict(text.as_bytes(), &Signature::from_bytes(&sig))
            .map_err(|_| SnapshotError::new("GENESIS_NOT_ACCEPTED", "signature"))?;
        "signature"
    } else {
        return fail("GENESIS_NOT_ACCEPTED", "explicit or signed genesis digest required");
    };
    Ok(json!({
        "schema": "freeworld.successor-atlas.v1",
        "oldProfileId": old_profile.profile_id(),
        "oldSnapshotDigest": old_snapshot_digest,
        "newProfileId": new_profile.profile_id(),
        "newAtlasNamespace": &new_profile.atlas_namespace,
        "genesisDigest": genesis_digest,
        "provenance": provenance,
        "preservedArchiveDigest": preserved_archive_digest,
        "acceptedBy": accepted_by,
        "automaticMerge": false,
        "oldAtlasIndependent": true,
        "unlimitedOpenHistorySupported": OPEN_UNLIMITED_HISTORY_SUPPORTED,
        "releaseBlocker": "OPEN_UNLIMITED_HISTORY_UNSUPPORTED",
    }))
}

pub fn merge_successor_writes() -> Result<()> {
    fail("NO_AUTOMATIC_MERGE", "successor atlases never merge writes automatically")
}

// --- Stewarded certified base + bounded suffix (P05 optional) ---

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StewardedMode {
    pub profile_type: &'static str,
    pub steward_available: bool,
    pub code: Option<&'static str>,
    pub fallback: Option<&'static str>,
    pub local_only: bool,
    pub network_consensus: bool,
}

pub fn resolve_stewarded_mode(profile: &Profile, p05_enabled: bool, operator_key: Option<&str>) -> Result<StewardedMode> {
    profile.validate().map_err(|_| SnapshotError::new("BAD_PROFILE", "profile"))?;
    if profile.profile_type != ProfileType::Stewarded {
        return Ok(StewardedMode {
            profile_type: profile.profile_type.as_str(),
            steward_available: false,
            code: None,
            fallback: Some("open"),
            local_only: true,
            network_consensus: false,
        });
    }
    let has_operator = operator_key.map(is_hex64).unwrap_or(false);
    if !p05_enabled || !has_operator {
        return Ok(StewardedMode {
            profile_type: "stewarded",
            steward_available: false,
            code: Some("STEWARDED_UNSUPPORTED"),
            fallback: Some("open"),
            local_only: true,
            network_consensus: false,
        });
    }
    Ok(StewardedMode {
        profile_type: "stewarded",
        steward_available: true,
        code: None,
        fallback: None,
        local_only: false,
        network_consensus: false,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SuffixRecord {
    pub index: u64,
    pub id: String,
    pub kind: String,
    pub record: Value,
    pub digest: String,
}

impl SuffixRecord {
    pub fn make(profile_id: &str, index: u64, id: &str, kind: &str, record: Value) -> Result<Self> {
        let digest = suffix_record_digest(profile_id, index, id, kind, &record)?;
        Ok(Self {
            index,
            id: id.to_string(),
            kind: kind.to_string(),
            record,
            digest,
        })
    }
    fn validate(&self, profile_id: &str) -> Result<()> {
        if self.id.is_empty() || self.id.len() > 160 {
            return fail("BAD_SUFFIX", "id");
        }
        if !["receipt", "intent", "order", "claim", "record"].contains(&self.kind.as_str()) {
            return fail("BAD_SUFFIX", "kind");
        }
        if !is_hex64(&self.digest) {
            return fail("BAD_SUFFIX", "digest");
        }
        let expected = suffix_record_digest(profile_id, self.index, &self.id, &self.kind, &self.record)?;
        if expected.as_str() != self.digest.as_str() {
            return fail("BAD_SUFFIX_DIGEST", self.id.clone());
        }
        Ok(())
    }
}

pub fn suffix_record_digest(profile_id: &str, index: u64, id: &str, kind: &str, record: &Value) -> Result<String> {
    let value = json!([
        "freeworld-steward-suffix-record",
        1,
        profile_id,
        index,
        id,
        kind,
        record,
    ]);
    let text = canonical_value_string(&value).map_err(|_| SnapshotError::new("BAD_SUFFIX", "canonical"))?;
    Ok(sha256_hex(text.as_bytes()))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SequenceFence {
    pub author: String,
    pub seq: u64,
    pub head_id: String,
}

#[derive(Clone, Debug)]
pub struct StewardedBundle {
    pub profile_id: String,
    pub epoch: u64,
    pub coverage_start: u64,
    pub coverage_end: u64,
    pub base_root: String,
    pub end_index: u64,
    pub previous_anchor: Option<String>,
    pub end_root: String,
    pub snapshot_digest: String,
    pub snapshot: SnapshotV2,
    pub anchor: Value,
    pub suffix: Vec<SuffixRecord>,
    pub covered_receipt_ids: Vec<String>,
    pub closed_claims: Vec<String>,
    pub sequence_fences: Vec<SequenceFence>,
    pub bundle_id: String,
}

fn bundle_core_value(bundle: &StewardedBundle) -> Result<Value> {
    let suffix: Vec<Value> = bundle
        .suffix
        .iter()
        .map(|entry| {
            json!({
                "index": entry.index,
                "id": &entry.id,
                "kind": &entry.kind,
                "record": &entry.record,
                "digest": &entry.digest,
            })
        })
        .collect();
    let fences: Vec<Value> = bundle
        .sequence_fences
        .iter()
        .map(|fence| {
            json!({
                "author": &fence.author,
                "seq": fence.seq,
                "headId": &fence.head_id,
            })
        })
        .collect();
    Ok(json!({
        "schema": "freeworld.steward-bundle.v1",
        "formatVersion": 1,
        "profileId": &bundle.profile_id,
        "profileType": "stewarded",
        "epoch": bundle.epoch,
        "coverage": {
            "startIndex": bundle.coverage_start,
            "endIndex": bundle.coverage_end,
        },
        "baseRoot": &bundle.base_root,
        "endIndex": bundle.end_index,
        "previousAnchor": &bundle.previous_anchor,
        "endRoot": &bundle.end_root,
        "rulesVersion": RULES_VERSION,
        "snapshotDigest": &bundle.snapshot_digest,
        "snapshot": {
            "header": &bundle.snapshot.header,
            "sections": &bundle.snapshot.sections,
        },
        "anchor": &bundle.anchor,
        "suffix": suffix,
        "coveredReceiptIds": &bundle.covered_receipt_ids,
        "closedClaims": &bundle.closed_claims,
        "sequenceFences": fences,
    }))
}

pub fn compute_bundle_id(bundle: &StewardedBundle) -> Result<String> {
    let core = bundle_core_value(bundle)?;
    let text = canonical_value_string(&core).map_err(|_| SnapshotError::new("BAD_BUNDLE", "canonical"))?;
    Ok(sha256_hex(text.as_bytes()))
}

pub fn make_stewarded_bundle(
    profile: &Profile,
    signing_key: &SigningKey,
    epoch: u64,
    snapshot: SnapshotV2,
    suffix: Vec<SuffixRecord>,
    previous_anchor: Option<String>,
    end_root: String,
    covered_receipt_ids: Vec<String>,
    closed_claims: Vec<String>,
    sequence_fences: Vec<SequenceFence>,
    limits: &SnapshotLimits,
) -> Result<StewardedBundle> {
    profile.validate().map_err(|_| SnapshotError::new("BAD_PROFILE", "profile"))?;
    if profile.profile_type != ProfileType::Stewarded {
        return fail("STEWARDED_UNSUPPORTED", "profile must be stewarded");
    }
    verify_snapshot_expected(
        &snapshot,
        limits,
        Some(profile),
        None,
        None,
        Some("stewarded"),
        None,
    )?;
    let profile_id = profile.profile_id();
    let base_index = u64_field(&snapshot.header, "prefixLength", "BAD_HEADER")?;
    let protocol_root = str_field(&snapshot.header, "protocolRoot", "BAD_HEADER")?.to_string();
    let mut checked_suffix: Vec<SuffixRecord> = Vec::new();
    for (offset, entry) in suffix.into_iter().enumerate() {
        let expected_index = base_index
            .checked_add(offset as u64)
            .ok_or_else(|| SnapshotError::new("BAD_SUFFIX", "index overflow"))?;
        if entry.index != expected_index {
            return fail("BAD_SUFFIX_ORDER", format!("expected {expected_index}"));
        }
        entry.validate(&profile_id)?;
        checked_suffix.push(entry);
    }
    let end_index = base_index + checked_suffix.len() as u64;
    let mut covered: BTreeSet<String> = covered_receipt_ids.into_iter().collect();
    let mut claims: BTreeSet<String> = closed_claims.into_iter().collect();
    for entry in &checked_suffix {
        if ["receipt", "order", "claim"].contains(&entry.kind.as_str()) {
            covered.insert(entry.id.clone());
        }
        if ["order", "claim"].contains(&entry.kind.as_str()) {
            claims.insert(entry.id.clone());
        }
    }
    let mut fences = sequence_fences;
    fences.sort_by(|a, b| a.author.cmp(&b.author).then(a.seq.cmp(&b.seq)));
    let anchor_core = json!({
        "profileId": &profile_id,
        "epoch": epoch,
        "coverage": {
            "startIndex": 0,
            "endIndex": base_index,
        },
        "baseRoot": &protocol_root,
        "endIndex": end_index,
        "previousAnchor": &previous_anchor,
        "endRoot": &end_root,
        "rulesVersion": RULES_VERSION,
        "signature": "",
    });
    let anchor = sign_anchor_with_key(&anchor_core, signing_key)?;
    let mut bundle = StewardedBundle {
        profile_id,
        epoch,
        coverage_start: 0,
        coverage_end: base_index,
        base_root: protocol_root,
        end_index,
        previous_anchor,
        end_root,
        snapshot_digest: snapshot.digest.clone(),
        snapshot,
        anchor,
        suffix: checked_suffix,
        covered_receipt_ids: covered.into_iter().collect(),
        closed_claims: claims.into_iter().collect(),
        sequence_fences: fences,
        bundle_id: String::new(),
    };
    bundle.bundle_id = compute_bundle_id(&bundle)?;
    Ok(bundle)
}

pub fn verify_stewarded_bundle(
    bundle: &StewardedBundle,
    profile: &Profile,
    operator_key: Option<&str>,
    seen_epoch: Option<u64>,
    expected_end_root: Option<&str>,
    limits: &SnapshotLimits,
) -> Result<()> {
    profile.validate().map_err(|_| SnapshotError::new("BAD_PROFILE", "profile"))?;
    if profile.profile_type != ProfileType::Stewarded {
        return fail("STEWARDED_UNSUPPORTED", "profile must be stewarded");
    }
    let operator = operator_key.ok_or_else(|| SnapshotError::new("STEWARDED_UNSUPPORTED", "no trusted operator"))?;
    if !is_hex64(operator) {
        return fail("BAD_OPERATOR", operator);
    }
    let profile_id = profile.profile_id();
    if bundle.profile_id.as_str() != profile_id.as_str() {
        return fail("WRONG_PROFILE", bundle.profile_id.clone());
    }
    if let Some(seen) = seen_epoch {
        if bundle.epoch < seen {
            return fail("STALE_EPOCH", bundle.epoch.to_string());
        }
    }
    verify_steward_anchor(&bundle.anchor, Some(&profile_id), Some(operator))?;
    let anchor = &bundle.anchor;
    if str_field(anchor, "profileId", "BAD_ANCHOR")? != bundle.profile_id.as_str()
        || u64_field(anchor, "epoch", "BAD_ANCHOR")? != bundle.epoch
        || str_field(anchor, "baseRoot", "BAD_ANCHOR")? != bundle.base_root.as_str()
        || u64_field(anchor, "endIndex", "BAD_ANCHOR")? != bundle.end_index
        || str_field(anchor, "endRoot", "BAD_ANCHOR")? != bundle.end_root.as_str()
        || str_field(anchor, "rulesVersion", "BAD_ANCHOR")? != RULES_VERSION
        || opt_str_field(anchor, "previousAnchor", "BAD_ANCHOR")?.as_deref()
            != bundle.previous_anchor.as_deref()
    {
        return fail("BAD_ANCHOR", "bundle/anchor mismatch");
    }
    let anchor_cov = field(anchor, "coverage", "BAD_ANCHOR")?;
    if u64_field(anchor_cov, "startIndex", "BAD_ANCHOR")? != bundle.coverage_start
        || u64_field(anchor_cov, "endIndex", "BAD_ANCHOR")? != bundle.coverage_end
    {
        return fail("BAD_COVERAGE", "anchor coverage");
    }
    verify_snapshot_expected(
        &bundle.snapshot,
        limits,
        Some(profile),
        None,
        None,
        Some("stewarded"),
        None,
    )?;
    let snapshot_header = &bundle.snapshot.header;
    if str_field(snapshot_header, "protocolRoot", "BAD_HEADER")? != bundle.base_root.as_str()
        || u64_field(snapshot_header, "prefixLength", "BAD_HEADER")? != bundle.coverage_end
        || bundle.snapshot.digest.as_str() != bundle.snapshot_digest.as_str()
    {
        return fail("BAD_DIGEST", "bundle snapshot");
    }
    let snap_coverage = Coverage::from_value(field(snapshot_header, "coverage", "BAD_HEADER")?)?;
    if snap_coverage.kind != "stewarded-base"
        || snap_coverage.start_index != bundle.coverage_start
        || snap_coverage.end_index != bundle.coverage_end
    {
        return fail("BAD_COVERAGE", "snapshot coverage");
    }
    if bundle.end_index < bundle.coverage_end {
        return fail("BAD_SUFFIX_ORDER", "endIndex");
    }
    if bundle.suffix.len() as u64 != bundle.end_index - bundle.coverage_end {
        return fail("BAD_SUFFIX", "length");
    }
    let mut seen_ids: BTreeSet<String> = BTreeSet::new();
    for (offset, entry) in bundle.suffix.iter().enumerate() {
        let expected_index = bundle.coverage_end + offset as u64;
        if entry.index != expected_index {
            return fail("BAD_SUFFIX_ORDER", entry.index.to_string());
        }
        entry.validate(&bundle.profile_id)?;
        if !seen_ids.insert(entry.id.clone()) {
            return fail("DUPLICATE_SUFFIX", entry.id.clone());
        }
        if ["receipt", "order", "claim"].contains(&entry.kind.as_str())
            && !bundle.covered_receipt_ids.contains(&entry.id)
        {
            return fail("COVERAGE_MISSING", entry.id.clone());
        }
    }
    let mut previous: Option<&str> = None;
    for id in &bundle.covered_receipt_ids {
        if id.is_empty() {
            return fail("BAD_BUNDLE", "coveredReceiptIds");
        }
        if let Some(prev) = previous {
            if prev > id.as_str() {
                return fail("BAD_BUNDLE", "coveredReceiptIds order");
            }
        }
        previous = Some(id.as_str());
    }
    if let Some(expected) = expected_end_root {
        if bundle.end_root.as_str() != expected {
            return fail("END_ROOT_MISMATCH", expected);
        }
    }
    if compute_bundle_id(bundle)?.as_str() != bundle.bundle_id.as_str() {
        return fail("BAD_BUNDLE_ID", bundle.bundle_id.clone());
    }
    Ok(())
}

pub fn select_max_verified_bundle<'a>(
    bundles: &'a [StewardedBundle],
    profile: &Profile,
    operator_key: Option<&str>,
    seen_epoch: Option<u64>,
    limits: &SnapshotLimits,
) -> Result<&'a StewardedBundle> {
    let mut best: Option<&StewardedBundle> = None;
    for bundle in bundles {
        if verify_stewarded_bundle(bundle, profile, operator_key, seen_epoch, None, limits).is_err() {
            continue;
        }
        best = match best {
            None => Some(bundle),
            Some(current) => {
                let key_new = (bundle.epoch, bundle.end_index, bundle.bundle_id.as_str());
                let key_old = (current.epoch, current.end_index, current.bundle_id.as_str());
                if key_new > key_old {
                    Some(bundle)
                } else {
                    Some(current)
                }
            }
        };
    }
    best.ok_or_else(|| SnapshotError::new("NO_VERIFIED_BUNDLE", "no valid steward bundle"))
}

pub fn should_snapshot_stewarded(receipt_count: u64, size_bytes: u64, max_receipts: u64, max_bytes: Option<u64>) -> bool {
    if receipt_count >= max_receipts {
        return true;
    }
    match max_bytes {
        Some(limit) => size_bytes >= limit,
        None => false,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArchiveCopy {
    pub store: String,
    pub digest: String,
    pub valid: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeletionDecision {
    pub delete: bool,
    pub code: &'static str,
    pub archive_copies: usize,
    pub stores: Vec<String>,
}

pub fn verify_archive_copies(copies: &[ArchiveCopy], expected_snapshot_digest: Option<&str>) -> (bool, Vec<String>) {
    let mut stores: BTreeSet<String> = BTreeSet::new();
    let mut count = 0usize;
    for copy in copies {
        if !copy.valid || !is_hex64(&copy.digest) {
            continue;
        }
        if let Some(expected) = expected_snapshot_digest {
            if copy.digest.as_str() != expected {
                continue;
            }
        }
        let store = if copy.store.is_empty() {
            format!("copy-{count}")
        } else {
            copy.store.clone()
        };
        stores.insert(store);
        count += 1;
    }
    let ok = count >= 2 && stores.len() >= 2;
    (ok, stores.into_iter().collect())
}

pub fn can_delete_covered_hot_segments(
    bundle: &StewardedBundle,
    copies: &[ArchiveCopy],
    fresh_restore_verified: bool,
    signed_base_published: bool,
) -> DeletionDecision {
    let (archive_ok, stores) = verify_archive_copies(copies, Some(&bundle.snapshot_digest));
    if !archive_ok {
        return DeletionDecision {
            delete: false,
            code: "MISSING_ARCHIVE",
            archive_copies: stores.len(),
            stores,
        };
    }
    if !fresh_restore_verified {
        return DeletionDecision {
            delete: false,
            code: "FRESH_RESTORE_REQUIRED",
            archive_copies: stores.len(),
            stores,
        };
    }
    if !signed_base_published {
        return DeletionDecision {
            delete: false,
            code: "SIGNED_BASE_REQUIRED",
            archive_copies: stores.len(),
            stores,
        };
    }
    DeletionDecision {
        delete: true,
        code: "DELETE_ALLOWED",
        archive_copies: stores.len(),
        stores,
    }
}

#[derive(Clone, Debug)]
pub struct BundleRotation {
    pub current: StewardedBundle,
    pub prior: Vec<StewardedBundle>,
    pub retired: Vec<String>,
}

pub fn rotate_stewarded_bundles(prior: Vec<StewardedBundle>, new_bundle: StewardedBundle) -> Result<BundleRotation> {
    for old in &prior {
        let new_key = (new_bundle.epoch, new_bundle.end_index, new_bundle.bundle_id.as_str());
        let old_key = (old.epoch, old.end_index, old.bundle_id.as_str());
        if new_bundle.epoch < old.epoch {
            return fail("STALE_EPOCH", new_bundle.epoch.to_string());
        }
        if new_bundle.epoch == old.epoch && new_key <= old_key {
            return fail("STALE_BUNDLE", new_bundle.bundle_id.clone());
        }
    }
    let mut combined = prior;
    combined.push(new_bundle);
    combined.sort_by(|a, b| {
        b.epoch
            .cmp(&a.epoch)
            .then(b.end_index.cmp(&a.end_index))
            .then(b.bundle_id.cmp(&a.bundle_id))
    });
    let mut unique: Vec<StewardedBundle> = Vec::new();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    for bundle in combined {
        if seen.insert(bundle.bundle_id.clone()) {
            unique.push(bundle);
        }
    }
    if unique.is_empty() {
        return fail("NO_BUNDLES", "rotation");
    }
    let current = unique.remove(0);
    let keep = STEWARDED_KEEP_PRIOR_BUNDLES.min(unique.len());
    let prior_kept: Vec<StewardedBundle> = unique.drain(0..keep).collect();
    let retired: Vec<String> = unique.into_iter().map(|b| b.bundle_id).collect();
    Ok(BundleRotation {
        current,
        prior: prior_kept,
        retired,
    })
}

#[derive(Clone, Debug)]
pub struct CoveredLedger {
    pub covered_receipt_ids: BTreeSet<String>,
    pub closed_claims: BTreeSet<String>,
    pub sequence_fences: BTreeMap<String, u64>,
}

pub fn create_covered_ledger(bundle: &StewardedBundle) -> CoveredLedger {
    let mut covered: BTreeSet<String> = bundle.covered_receipt_ids.iter().cloned().collect();
    let mut claims: BTreeSet<String> = bundle.closed_claims.iter().cloned().collect();
    let mut fences: BTreeMap<String, u64> = BTreeMap::new();
    for fence in &bundle.sequence_fences {
        let entry = fences.entry(fence.author.clone()).or_insert(fence.seq);
        if fence.seq > *entry {
            *entry = fence.seq;
        }
    }
    for entry in &bundle.suffix {
        if ["receipt", "order", "claim"].contains(&entry.kind.as_str()) {
            covered.insert(entry.id.clone());
        }
        if ["order", "claim"].contains(&entry.kind.as_str()) {
            claims.insert(entry.id.clone());
        }
    }
    CoveredLedger {
        covered_receipt_ids: covered,
        closed_claims: claims,
        sequence_fences: fences,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoveredRecord {
    pub id: String,
    pub kind: String,
    pub author: Option<String>,
    pub seq: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoverageDelivery {
    pub replayed: u64,
    pub applied: u64,
    pub payout: u64,
}

pub fn deliver_covered_records(
    ledger: &mut CoveredLedger,
    records: &[CoveredRecord],
    payout_for_new: u64,
) -> Result<CoverageDelivery> {
    let mut replayed = 0u64;
    let mut applied = 0u64;
    let mut payout = 0u64;
    for record in records {
        if record.id.is_empty() {
            return fail("BAD_RECORD", "id");
        }
        let fence = record
            .author
            .as_ref()
            .and_then(|author| ledger.sequence_fences.get(author.as_str()).copied());
        let covered = ledger.covered_receipt_ids.contains(&record.id)
            || ledger.closed_claims.contains(&record.id)
            || match (fence, record.seq) {
                (Some(fence_seq), Some(seq)) => seq <= fence_seq,
                _ => false,
            };
        if covered {
            replayed += 1;
            continue;
        }
        ledger.covered_receipt_ids.insert(record.id.clone());
        if record.kind == "order" || record.kind == "claim" {
            ledger.closed_claims.insert(record.id.clone());
        }
        if let (Some(author), Some(seq)) = (&record.author, record.seq) {
            let entry = ledger.sequence_fences.entry(author.clone()).or_insert(seq);
            if seq > *entry {
                *entry = seq;
            }
        }
        applied += 1;
        payout = payout.saturating_add(payout_for_new);
    }
    Ok(CoverageDelivery {
        replayed,
        applied,
        payout,
    })
}

pub fn assert_no_legacy_reimport(genesis_legacy_digest: &str, candidate_legacy_digest: &str) -> Result<()> {
    if genesis_legacy_digest == candidate_legacy_digest {
        return fail("LEGACY_REIMPORT_REFUSED", "legacy history never re-imported as v2 actions");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open_profile() -> Profile {
        Profile::open("p09-snapshot-vector", 7351, 1, 2, false).unwrap()
    }

    fn stewarded_profile() -> Profile {
        Profile::new("p09-steward-test", ProfileType::Stewarded, 7351, 1, 2, false).unwrap()
    }

    fn open_sections(profile: &Profile) -> SnapshotSections {
        let ids = vec!["a".repeat(64)];
        let prefix = prefix_digest(&profile.profile_id(), &ids);
        let mut sections = SnapshotSections::new();
        sections.insert("actor_sequence_heads".into(), json!([]));
        sections.insert("anchor_revisions".into(), json!([]));
        sections.insert("buildings".into(), json!({}));
        sections.insert("closed_orders".into(), json!({}));
        sections.insert("combat_turns".into(), json!({}));
        sections.insert("crops_cleared_generations".into(), json!({}));
        sections.insert("custom_definitions".into(), json!({}));
        sections.insert("economy_tombstones".into(), json!({}));
        sections.insert("game_projection".into(), json!({"players":{},"realms":{},"designs":{},"history":[]}));
        sections.insert("inventory_groups".into(), json!({}));
        sections.insert("land".into(), json!({"cleared":[]}));
        sections.insert("moderation_policy".into(), json!({}));
        sections.insert("open_escrow".into(), json!({}));
        sections.insert("ordered_records".into(), json!({"order": ids.clone(),"ordered": [[1, ids[0].clone()]],"records": []}));
        sections.insert("progression".into(), json!({}));
        sections.insert("project_receipts".into(), json!({}));
        sections.insert("unresolved_dependencies".into(), json!([]));
        let _ = prefix;
        sections
    }

    fn min_snapshot(profile: &Profile, epoch: u64) -> SnapshotV2 {
        let ids = vec!["a".repeat(64)];
        let prefix = prefix_digest(&profile.profile_id(), &ids);
        let coverage = if profile.profile_type == ProfileType::Stewarded {
            Coverage::stewarded(1, &prefix, None)
        } else {
            Coverage::open(1, &prefix)
        };
        build_snapshot(
            &SnapshotInput {
                profile: profile.clone(),
                atlas_key: "p09-test-atlas".into(),
                source_release: "freeworld-v0.2-p09".into(),
                epoch,
                prefix_length: 1,
                prefix_digest: prefix,
                game_root: sha256_hex(b"game"),
                protocol_root: sha256_hex(b"protocol"),
                previous_snapshot_digest: None,
                coverage,
                anchor: None,
                sections: open_sections(profile),
                extensions: None,
            },
            &SnapshotLimits::default(),
        )
        .unwrap()
    }

    #[test]
    fn snapshot_vector_matches_js_mirror_and_archive_bounds() {
        let profile = open_profile();
        let ids = vec!["a".repeat(64)];
        let prefix = prefix_digest(&profile.profile_id(), &ids);
        let mut sections = SnapshotSections::new();
        sections.insert(
            "actor_sequence_heads".into(),
            json!([{"author": "b".repeat(64), "seq": 1, "headId": ids[0]}]),
        );
        sections.insert("anchor_revisions".into(), json!({}));
        sections.insert("buildings".into(), json!({"count": 0}));
        sections.insert("closed_orders".into(), json!({}));
        sections.insert("combat_turns".into(), json!({}));
        sections.insert("crops_cleared_generations".into(), json!({}));
        sections.insert("custom_definitions".into(), json!({}));
        sections.insert(
            "economy_tombstones".into(),
            json!({"terminalOrders": {}, "usedReceipts": [], "harvestReceipts": {}}),
        );
        sections.insert("game_projection".into(), json!({"players":{},"realms":{},"designs":{},"history":[]}));
        sections.insert("inventory_groups".into(), json!({}));
        sections.insert("land".into(), json!({"cleared": ["0,0"], "notes": []}));
        sections.insert("moderation_policy".into(), json!({"revised": false}));
        sections.insert("open_escrow".into(), json!({"orders": {}, "balances": {}}));
        sections.insert("ordered_records".into(), json!({"order": ids.clone(),"ordered": [[1, ids[0].clone()]],"records": []}));
        sections.insert("progression".into(), json!({}));
        sections.insert("project_receipts".into(), json!({}));
        sections.insert("unresolved_dependencies".into(), json!([]));
        let snapshot = build_snapshot(
            &SnapshotInput {
                profile: profile.clone(),
                atlas_key: "p09-vector-atlas".into(),
                source_release: "freeworld-v0.2-p09".into(),
                epoch: 7,
                prefix_length: 1,
                prefix_digest: prefix.clone(),
                game_root: sha256_hex(b"[\"p09-vector-game\",1]"),
                protocol_root: sha256_hex(b"[\"p09-vector-protocol\",1]"),
                previous_snapshot_digest: Some(sha256_hex(b"p09-vector-previous")),
                coverage: Coverage::open(1, &prefix),
                anchor: None,
                sections,
                extensions: None,
            },
            &SnapshotLimits::default(),
        )
        .unwrap();
        // Pinned JS vector: tests/migrations/fixtures/p09-snapshot-vector.json
        assert_eq!(snapshot.canonical_bytes.len(), 4464);
        assert_eq!(snapshot.digest, "32713ec2d06793af2049470fdfd67ac965de0294e9b72e243c5820d719c510b4");
        let archive = encode_archive(&snapshot, ArchiveCompression::None, &SnapshotLimits::default()).unwrap();
        assert_eq!(archive.len(), 4516);
        assert_eq!(
            sha256_hex(&archive),
            "ea324b50a93ef0a4c34c796250e1157a6eb4407e0612a443a8496d5fb376dd48"
        );
        let decoded = decode_archive(&archive, &SnapshotLimits::default()).unwrap();
        assert_eq!(decoded.digest, snapshot.digest);
        // Corruption / truncation / decompression seam.
        assert_eq!(decode_archive(&archive[..20], &SnapshotLimits::default()).unwrap_err().code, "TRUNCATED");
        assert_eq!(decode_archive_with(&archive, &SnapshotLimits::default(), None).unwrap().digest, snapshot.digest);
        assert!(decode_archive(&archive, &SnapshotLimits { max_compressed_bytes: 1, ..SnapshotLimits::default() }).is_err());
        assert_eq!(
            encode_archive(&snapshot, ArchiveCompression::Gzip, &SnapshotLimits::default()).unwrap_err().code,
            "COMPRESSION_UNSUPPORTED"
        );
    }

    #[test]
    fn snapshot_rejects_forbidden_fields_and_unknown_sections() {
        let profile = open_profile();
        let mut sections = open_sections(&profile);
        sections.insert("land".into(), json!({"privateKey": "x"}));
        let prefix = prefix_digest(&profile.profile_id(), &["a".repeat(64)]);
        let result = build_snapshot(
            &SnapshotInput {
                profile,
                atlas_key: "atlas".into(),
                source_release: "release".into(),
                epoch: 0,
                prefix_length: 1,
                prefix_digest: prefix,
                game_root: sha256_hex(b"g"),
                protocol_root: sha256_hex(b"p"),
                previous_snapshot_digest: None,
                coverage: Coverage::open(1, &sha256_hex(b"unused")),
                anchor: None,
                sections,
                extensions: None,
            },
            &SnapshotLimits::default(),
        );
        assert!(result.is_err());
    }

    #[test]
    fn open_checkpoint_decision_invalidates_late_branch_and_keeps_log() {
        let profile = open_profile();
        let snapshot = min_snapshot(&profile, 0);
        let pid = profile.profile_id();
        let order = vec!["a".repeat(64)];
        let ok = open_checkpoint_decision(&snapshot, &pid, &order, &SnapshotLimits::default()).unwrap();
        assert_eq!(ok["valid"], json!(true));
        let mismatch_order = vec!["f".repeat(64)];
        let bad = open_checkpoint_decision(&snapshot, &pid, &mismatch_order, &SnapshotLimits::default()).unwrap();
        assert_eq!(bad["valid"], json!(false));
        assert_eq!(bad["invalidated"], json!(true));
        assert_eq!(bad["originalLogRetained"], json!(true));
        assert_eq!(OPEN_UNLIMITED_HISTORY_SUPPORTED, false);
    }

    #[test]
    fn successor_atlas_requires_acceptance_and_never_merges() {
        let old = open_profile();
        let new = Profile::open("p09-successor", 7351, 1, 2, false).unwrap();
        let snapshot = min_snapshot(&old, 0);
        let genesis = sha256_hex(b"successor-genesis");
        let archive = sha256_hex(b"preserved-archive");
        let result = create_successor_atlas(
            &old,
            &snapshot.digest,
            &new,
            &genesis,
            "deliberate capacity successor",
            &archive,
            Some(&genesis),
            None,
            None,
        )
        .unwrap();
        assert_eq!(result["automaticMerge"], json!(false));
        assert_eq!(result["oldAtlasIndependent"], json!(true));
        assert!(create_successor_atlas(
            &old,
            &snapshot.digest,
            &new,
            &genesis,
            "provenance",
            &archive,
            Some(&sha256_hex(b"other")),
            None,
            None
        )
        .is_err());
        assert_eq!(merge_successor_writes().unwrap_err().code, "NO_AUTOMATIC_MERGE");
    }

    #[test]
    fn stewarded_bundle_verifies_order_stale_epoch_and_deletion_guard() {
        let profile = stewarded_profile();
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let operator = hex::encode(key.verifying_key().as_bytes());
        let snapshot = min_snapshot(&profile, 1);
        let pid = profile.profile_id();
        let suffix = vec![SuffixRecord::make(
            &pid,
            1,
            &"b".repeat(64),
            "receipt",
            json!({"receiptId": "b".repeat(64), "amount": 2}),
        )
        .unwrap()];
        let bundle = make_stewarded_bundle(
            &profile,
            &key,
            1,
            snapshot.clone(),
            suffix,
            None,
            sha256_hex(b"end-root"),
            vec!["b".repeat(64)],
            vec![],
            vec![SequenceFence {
                author: "c".repeat(64),
                seq: 2,
                head_id: "d".repeat(64),
            }],
            &SnapshotLimits::default(),
        )
        .unwrap();
        verify_stewarded_bundle(
            &bundle,
            &profile,
            Some(&operator),
            None,
            Some(&sha256_hex(b"end-root")),
            &SnapshotLimits::default(),
        )
        .unwrap();
        assert_eq!(
            verify_stewarded_bundle(
                &bundle,
                &profile,
                Some(&operator),
                Some(2),
                None,
                &SnapshotLimits::default()
            )
            .unwrap_err()
            .code,
            "STALE_EPOCH"
        );
        assert_eq!(
            verify_stewarded_bundle(&bundle, &profile, None, None, None, &SnapshotLimits::default())
                .unwrap_err()
                .code,
            "STEWARDED_UNSUPPORTED"
        );
        assert_eq!(resolve_stewarded_mode(&profile, false, Some(&operator)).unwrap().code, Some("STEWARDED_UNSUPPORTED"));
        assert_eq!(resolve_stewarded_mode(&profile, true, Some(&operator)).unwrap().network_consensus, false);
        // Covered replay dedupe: zero replayed payout.
        let mut ledger = create_covered_ledger(&bundle);
        let delivery = deliver_covered_records(
            &mut ledger,
            &[
                CoveredRecord {
                    id: "b".repeat(64),
                    kind: "receipt".into(),
                    author: None,
                    seq: None,
                },
                CoveredRecord {
                    id: "fresh".into(),
                    kind: "receipt".into(),
                    author: None,
                    seq: None,
                },
            ],
            5,
        )
        .unwrap();
        assert_eq!(delivery.replayed, 1);
        assert_eq!(delivery.applied, 1);
        assert_eq!(delivery.payout, 5);
        // Missing archive prevents deletion; two independent copies allow it.
        assert_eq!(
            can_delete_covered_hot_segments(&bundle, &[], true, true).code,
            "MISSING_ARCHIVE"
        );
        let copies = vec![
            ArchiveCopy {
                store: "local-a".into(),
                digest: snapshot.digest.clone(),
                valid: true,
            },
            ArchiveCopy {
                store: "remote-b".into(),
                digest: snapshot.digest.clone(),
                valid: true,
            },
        ];
        assert_eq!(
            can_delete_covered_hot_segments(&bundle, &copies, true, true).code,
            "DELETE_ALLOWED"
        );
        assert_eq!(can_delete_covered_hot_segments(&bundle, &copies, false, true).code, "FRESH_RESTORE_REQUIRED");
        assert!(should_snapshot_stewarded(256, 0, STEWARDED_SUFFIX_LIMIT, None));
        assert!(!should_snapshot_stewarded(255, 0, STEWARDED_SUFFIX_LIMIT, None));
        let rotation = rotate_stewarded_bundles(vec![], bundle.clone()).unwrap();
        assert_eq!(rotation.current.bundle_id, bundle.bundle_id);
        assert_eq!(rotation.prior.len(), 0);
        let _ = pid;
    }

    #[test]
    fn p10_p11_extension_payloads_are_pinned_and_validated() {
        assert_eq!(P10_ENCOUNTER_STATE_FIELDS.len(), 26);
        assert_eq!(P11_PROGRESSION_STATE_FIELDS.len(), 16);
        let p10 = json!({
            "schema": P10_EXTENSION_SCHEMA,
            "provider": "P10",
            "fields": P10_ENCOUNTER_STATE_FIELDS,
            "encounters": {},
            "active_by_actor": {},
        });
        validate_extension_payload(P10_EXTENSION_SECTION, &p10).unwrap();
        let bad_p10 = json!({
            "schema": P10_EXTENSION_SCHEMA,
            "provider": "P10",
            "fields": P10_ENCOUNTER_STATE_FIELDS,
            "encounters": {"a": {"id": "a"}},
            "active_by_actor": {},
        });
        assert_eq!(
            validate_extension_payload(P10_EXTENSION_SECTION, &bad_p10).unwrap_err().code,
            "BAD_EXTENSION_PAYLOAD"
        );
        let p11 = json!({
            "schema": P11_EXTENSION_SCHEMA,
            "provider": "P11",
            "fields": P11_PROGRESSION_STATE_FIELDS,
            "version": 1,
            "profile_id": "a".repeat(64),
            "content_version": "seasons-test",
            "mode": {"kind": "open"},
            "season_index": 0,
            "base_season_id": "season_test",
            "season_id": "season_test",
            "season_objectives": [],
            "archived_seasons": [],
            "players": {},
            "used_receipts": {},
            "crop_cycles": {},
            "projects": {},
            "contributions": [],
            "reward_claims": {},
            "epoch": Value::Null,
        });
        validate_extension_payload(P11_EXTENSION_SECTION, &p11).unwrap();
        let mut bad_p11 = p11.clone();
        bad_p11.as_object_mut().unwrap().remove("archived_seasons");
        assert_eq!(
            validate_extension_payload(P11_EXTENSION_SECTION, &bad_p11).unwrap_err().code,
            "BAD_EXTENSION_PAYLOAD"
        );
    }

    #[test]
    fn legacy_reimport_guard_and_section_registry() {
        let digest = "a".repeat(64);
        assert_eq!(
            assert_no_legacy_reimport(digest.as_str(), digest.as_str()).unwrap_err().code,
            "LEGACY_REIMPORT_REFUSED"
        );
        assert!(is_extension_section("ext.p10.encounters"));
        assert!(is_extension_section("ext.p11.progression"));
        assert!(!is_extension_section("ext.P10.Bad"));
        assert_eq!(check_section_id("presence").unwrap_err().code, "FORBIDDEN_SECTION");
    }
}
