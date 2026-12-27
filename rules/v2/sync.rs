//! Self-contained v2 summary/delta synchronization (P03).
//! Framing is fixed binary with version, profile ID and encoding mode. The
//! contract representation is deterministic and stateless: a Freenet contract
//! call decodes its state argument, builds a summary or delta and never relies
//! on a previous process's memory cache. Summaries/deltas are transport aids,
//! never validity proofs; every packet is authenticated before admission.
use super::codec::{content_id, Packet, MAX_BODY_BYTES};
use super::profile::Profile;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

pub const SYNC_FORMAT_VERSION: u8 = 1;
pub const STATE_FORMAT_VERSION: u8 = 1;
pub const BUCKET_COUNT: usize = 64;
pub const MAX_SUMMARY_BYTES: usize = 3072;
pub const MAX_DELTA_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_DELTA_PACKETS: usize = 1_000_000;
pub const FINGERPRINT_BYTES: usize = 16;
pub const SUMMARY_MODE_FINGERPRINT: u8 = 1;
pub const SUMMARY_MODE_BUCKET: u8 = 2;
pub const DELTA_MODE_FULL: u8 = 1;
pub const DELTA_MODE_FINGERPRINT: u8 = 2;
pub const DELTA_MODE_BUCKET: u8 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SyncError {
    BadProfile,
    BadHex,
    BadVersion,
    BadMode,
    BadProfileId,
    Truncated,
    InvalidFraming,
    TrailingBytes,
    TooLarge,
}

impl SyncError {
    pub fn code(self) -> &'static str {
        match self {
            SyncError::BadProfile => "BAD_PROFILE",
            SyncError::BadHex => "BAD_HEX",
            SyncError::BadVersion => "BAD_VERSION",
            SyncError::BadMode => "BAD_MODE",
            SyncError::BadProfileId => "BAD_PROFILE_ID",
            SyncError::Truncated => "TRUNCATED",
            SyncError::InvalidFraming => "INVALID_FRAMING",
            SyncError::TrailingBytes => "TRAILING_BYTES",
            SyncError::TooLarge => "TOO_LARGE",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DeltaMode {
    Full,
    Fingerprint,
    Bucket,
}

impl DeltaMode {
    pub fn as_u8(self) -> u8 {
        match self {
            DeltaMode::Full => DELTA_MODE_FULL,
            DeltaMode::Fingerprint => DELTA_MODE_FINGERPRINT,
            DeltaMode::Bucket => DELTA_MODE_BUCKET,
        }
    }

    pub fn from_u8(value: u8) -> Result<Self, SyncError> {
        match value {
            DELTA_MODE_FULL => Ok(DeltaMode::Full),
            DELTA_MODE_FINGERPRINT => Ok(DeltaMode::Fingerprint),
            DELTA_MODE_BUCKET => Ok(DeltaMode::Bucket),
            _ => Err(SyncError::BadMode),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BucketCommitment {
    pub count: u32,
    pub digest: [u8; 32],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SummaryBody {
    Fingerprints(Vec<[u8; 16]>),
    Buckets(BTreeMap<u8, BucketCommitment>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Summary {
    pub profile_id: String,
    pub root: String,
    pub body: SummaryBody,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Delta {
    pub profile_id: String,
    pub mode: DeltaMode,
    pub packets: Vec<Packet>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SyncUpdate {
    Full(Vec<Packet>),
    Delta(Vec<Packet>),
    StateAndDelta { state: Vec<Packet>, delta: Vec<Packet> },
}

fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    let digest = Sha256::digest(data);
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_be_bytes());
}

fn read_u32(bytes: &[u8], cursor: &mut usize) -> Result<u32, SyncError> {
    let end = (*cursor).checked_add(4).ok_or(SyncError::Truncated)?;
    if end > bytes.len() {
        return Err(SyncError::Truncated);
    }
    let mut arr = [0u8; 4];
    arr.copy_from_slice(&bytes[*cursor..end]);
    *cursor = end;
    Ok(u32::from_be_bytes(arr))
}

fn profile_id_hex(profile: &Profile) -> Result<String, SyncError> {
    profile.validate().map_err(|_| SyncError::BadProfile)?;
    Ok(profile.profile_id())
}

fn decode_hex_32(value: &str) -> Result<[u8; 32], SyncError> {
    let bytes = value.as_bytes();
    if bytes.len() != 64
        || !bytes
            .iter()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
    {
        return Err(SyncError::BadHex);
    }
    let decoded = hex::decode(value).map_err(|_| SyncError::BadHex)?;
    if decoded.len() != 32 {
        return Err(SyncError::BadHex);
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&decoded);
    Ok(out)
}

fn profile_raw(profile: &Profile) -> Result<[u8; 32], SyncError> {
    decode_hex_32(&profile_id_hex(profile)?)
}

pub fn packet_digest(packet: &Packet) -> [u8; 32] {
    let mut buf = Vec::new();
    buf.extend_from_slice(b"freeworld-packet-digest/v2\0");
    push_u32(&mut buf, packet.m.len() as u32);
    buf.extend_from_slice(packet.m.as_bytes());
    push_u32(&mut buf, packet.s.len() as u32);
    buf.extend_from_slice(packet.s.as_bytes());
    sha256_bytes(&buf)
}

/// Normalize to one selected packet per body ID (lexicographically smallest
/// signature wins), sorted by ID. Duplicates never grow the set.
pub fn normalize_packets(packets: &[Packet]) -> Vec<(String, Packet)> {
    let mut map: BTreeMap<String, Packet> = BTreeMap::new();
    for packet in packets {
        let id = content_id(&packet.m);
        let replace = map
            .get(&id)
            .map_or(true, |old| packet.s.as_str() < old.s.as_str());
        if replace {
            map.insert(id, packet.clone());
        }
    }
    map.into_iter().collect()
}

pub fn durable_root(profile: &Profile, packets: &[Packet]) -> Result<String, SyncError> {
    let prof = profile_raw(profile)?;
    let entries = normalize_packets(packets);
    let mut buf = Vec::new();
    buf.extend_from_slice(b"freeworld-durable-root/v2\0");
    buf.extend_from_slice(&prof);
    push_u32(&mut buf, entries.len() as u32);
    for (id, packet) in &entries {
        buf.extend_from_slice(id.as_bytes());
        buf.extend_from_slice(&packet_digest(packet));
    }
    Ok(hex::encode(sha256_bytes(&buf)))
}

pub fn bucket_of_id(id: &str) -> Result<u8, SyncError> {
    let bytes = id.as_bytes();
    if bytes.len() != 64
        || !bytes
            .iter()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
    {
        return Err(SyncError::BadHex);
    }
    let first = u8::from_str_radix(&id[0..2], 16).map_err(|_| SyncError::BadHex)?;
    Ok(first >> 2)
}

fn bucket_digest(profile_raw_id: &[u8; 32], bucket: u8, entries: &[(String, Packet)]) -> [u8; 32] {
    let mut buf = Vec::new();
    buf.extend_from_slice(b"freeworld-bucket/v2\0");
    buf.extend_from_slice(profile_raw_id);
    buf.push(bucket);
    push_u32(&mut buf, entries.len() as u32);
    for (id, packet) in entries {
        buf.extend_from_slice(id.as_bytes());
        buf.extend_from_slice(&packet_digest(packet));
    }
    sha256_bytes(&buf)
}

fn bucket_commits(
    profile: &Profile,
    entries: &[(String, Packet)],
) -> Result<BTreeMap<u8, BucketCommitment>, SyncError> {
    let prof = profile_raw(profile)?;
    let mut grouped: BTreeMap<u8, Vec<(String, Packet)>> = BTreeMap::new();
    for entry in entries {
        let bucket = bucket_of_id(&entry.0)?;
        grouped.entry(bucket).or_default().push(entry.clone());
    }
    let mut out = BTreeMap::new();
    for (bucket, members) in grouped {
        let digest = bucket_digest(&prof, bucket, &members);
        out.insert(
            bucket,
            BucketCommitment {
                count: members.len() as u32,
                digest,
            },
        );
    }
    Ok(out)
}

fn summary_header(profile_raw_id: &[u8; 32], mode: u8, root: &[u8; 32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(66);
    out.push(SYNC_FORMAT_VERSION);
    out.extend_from_slice(profile_raw_id);
    out.push(mode);
    out.extend_from_slice(root);
    out
}

pub fn encode_summary(profile: &Profile, packets: &[Packet]) -> Result<Vec<u8>, SyncError> {
    let prof = profile_raw(profile)?;
    let entries = normalize_packets(packets);
    let root_hex = durable_root(profile, packets)?;
    let root = decode_hex_32(&root_hex)?;

    let mut fingerprints: Vec<[u8; 16]> = entries
        .iter()
        .map(|(_, packet)| {
            let digest = packet_digest(packet);
            let mut fp = [0u8; 16];
            fp.copy_from_slice(&digest[..FINGERPRINT_BYTES]);
            fp
        })
        .collect();
    fingerprints.sort();
    let mut fp_body = Vec::new();
    push_u32(&mut fp_body, fingerprints.len() as u32);
    for fp in &fingerprints {
        fp_body.extend_from_slice(fp);
    }
    let mut fp_frame = summary_header(&prof, SUMMARY_MODE_FINGERPRINT, &root);
    fp_frame.extend_from_slice(&fp_body);

    let commits = bucket_commits(profile, &entries)?;
    let mut bucket_body = Vec::new();
    bucket_body.push(commits.len() as u8);
    for (bucket, commit) in &commits {
        bucket_body.push(*bucket);
        push_u32(&mut bucket_body, commit.count);
        bucket_body.extend_from_slice(&commit.digest);
    }
    let mut bucket_frame = summary_header(&prof, SUMMARY_MODE_BUCKET, &root);
    bucket_frame.extend_from_slice(&bucket_body);

    let chosen = if fp_frame.len() < bucket_frame.len() {
        fp_frame
    } else {
        bucket_frame
    };
    if chosen.len() > MAX_SUMMARY_BYTES {
        return Err(SyncError::TooLarge);
    }
    Ok(chosen)
}

pub fn decode_summary(bytes: &[u8]) -> Result<Summary, SyncError> {
    if bytes.len() > MAX_SUMMARY_BYTES {
        return Err(SyncError::TooLarge);
    }
    if bytes.len() < 66 {
        return Err(SyncError::Truncated);
    }
    if bytes[0] != SYNC_FORMAT_VERSION {
        return Err(SyncError::BadVersion);
    }
    let profile_id = hex::encode(&bytes[1..33]);
    let mode = bytes[33];
    let root = hex::encode(&bytes[34..66]);
    if mode == SUMMARY_MODE_FINGERPRINT {
        if bytes.len() < 70 {
            return Err(SyncError::Truncated);
        }
        let mut cursor = 66usize;
        let count = read_u32(bytes, &mut cursor)? as usize;
        let expected = count
            .checked_mul(FINGERPRINT_BYTES)
            .and_then(|n| n.checked_add(70))
            .ok_or(SyncError::Truncated)?;
        if bytes.len() != expected {
            return Err(SyncError::InvalidFraming);
        }
        let mut fingerprints: Vec<[u8; 16]> = Vec::with_capacity(count);
        for index in 0..count {
            let offset = 70 + index * FINGERPRINT_BYTES;
            let mut fp = [0u8; 16];
            fp.copy_from_slice(&bytes[offset..offset + FINGERPRINT_BYTES]);
            fingerprints.push(fp);
        }
        for pair in fingerprints.windows(2) {
            if pair[0] > pair[1] {
                return Err(SyncError::InvalidFraming);
            }
        }
        return Ok(Summary {
            profile_id,
            root,
            body: SummaryBody::Fingerprints(fingerprints),
        });
    }
    if mode == SUMMARY_MODE_BUCKET {
        if bytes.len() < 67 {
            return Err(SyncError::Truncated);
        }
        let bucket_count = bytes[66] as usize;
        if bucket_count > BUCKET_COUNT {
            return Err(SyncError::InvalidFraming);
        }
        let expected = 67usize
            .checked_add(bucket_count.checked_mul(37).ok_or(SyncError::InvalidFraming)?)
            .ok_or(SyncError::InvalidFraming)?;
        if bytes.len() != expected {
            return Err(SyncError::InvalidFraming);
        }
        let mut cursor = 67usize;
        let mut buckets: BTreeMap<u8, BucketCommitment> = BTreeMap::new();
        let mut previous: Option<u8> = None;
        for _ in 0..bucket_count {
            let bucket = bytes[cursor];
            cursor += 1;
            let count = read_u32(bytes, &mut cursor)?;
            let end = cursor.checked_add(32).ok_or(SyncError::Truncated)?;
            if end > bytes.len() {
                return Err(SyncError::Truncated);
            }
            let mut digest = [0u8; 32];
            digest.copy_from_slice(&bytes[cursor..end]);
            cursor = end;
            if usize::from(bucket) >= BUCKET_COUNT {
                return Err(SyncError::InvalidFraming);
            }
            if let Some(prev) = previous {
                if bucket <= prev {
                    return Err(SyncError::InvalidFraming);
                }
            }
            if count == 0 {
                return Err(SyncError::InvalidFraming);
            }
            previous = Some(bucket);
            buckets.insert(bucket, BucketCommitment { count, digest });
        }
        return Ok(Summary {
            profile_id,
            root,
            body: SummaryBody::Buckets(buckets),
        });
    }
    Err(SyncError::BadMode)
}

fn write_packet(out: &mut Vec<u8>, packet: &Packet) {
    push_u32(out, packet.m.len() as u32);
    out.extend_from_slice(packet.m.as_bytes());
    push_u32(out, packet.s.len() as u32);
    out.extend_from_slice(packet.s.as_bytes());
}

fn read_packet(bytes: &[u8], cursor: &mut usize) -> Result<Packet, SyncError> {
    let m_len = read_u32(bytes, cursor)? as usize;
    if m_len > MAX_BODY_BYTES {
        return Err(SyncError::InvalidFraming);
    }
    let m_end = (*cursor).checked_add(m_len).ok_or(SyncError::Truncated)?;
    if m_end > bytes.len() {
        return Err(SyncError::Truncated);
    }
    let m = std::str::from_utf8(&bytes[*cursor..m_end])
        .map_err(|_| SyncError::InvalidFraming)?
        .to_string();
    *cursor = m_end;
    let s_len = read_u32(bytes, cursor)? as usize;
    if s_len > 128 {
        return Err(SyncError::InvalidFraming);
    }
    let s_end = (*cursor).checked_add(s_len).ok_or(SyncError::Truncated)?;
    if s_end > bytes.len() {
        return Err(SyncError::Truncated);
    }
    let s = std::str::from_utf8(&bytes[*cursor..s_end])
        .map_err(|_| SyncError::InvalidFraming)?
        .to_string();
    *cursor = s_end;
    Ok(Packet { m, s })
}

pub fn encode_delta(
    profile: &Profile,
    mode: DeltaMode,
    packets: &[Packet],
) -> Result<Vec<u8>, SyncError> {
    let entries = normalize_packets(packets);
    if entries.is_empty() {
        return Ok(Vec::new());
    }
    if entries.len() > MAX_DELTA_PACKETS {
        return Err(SyncError::TooLarge);
    }
    let prof = profile_raw(profile)?;
    let mut out = Vec::new();
    out.push(SYNC_FORMAT_VERSION);
    out.extend_from_slice(&prof);
    out.push(mode.as_u8());
    push_u32(&mut out, entries.len() as u32);
    for (_, packet) in &entries {
        write_packet(&mut out, packet);
    }
    if out.len() > MAX_DELTA_BYTES {
        return Err(SyncError::TooLarge);
    }
    Ok(out)
}

pub fn decode_delta(bytes: &[u8]) -> Result<Option<Delta>, SyncError> {
    if bytes.is_empty() {
        return Ok(None);
    }
    if bytes.len() > MAX_DELTA_BYTES {
        return Err(SyncError::TooLarge);
    }
    if bytes.len() < 38 {
        return Err(SyncError::Truncated);
    }
    if bytes[0] != SYNC_FORMAT_VERSION {
        return Err(SyncError::BadVersion);
    }
    let profile_id = hex::encode(&bytes[1..33]);
    let mode = DeltaMode::from_u8(bytes[33])?;
    let mut cursor = 34usize;
    let count = read_u32(bytes, &mut cursor)? as usize;
    if count > MAX_DELTA_PACKETS {
        return Err(SyncError::TooLarge);
    }
    let mut packets: Vec<Packet> = Vec::new();
    for _ in 0..count {
        packets.push(read_packet(bytes, &mut cursor)?);
    }
    if cursor != bytes.len() {
        return Err(SyncError::TrailingBytes);
    }
    Ok(Some(Delta {
        profile_id,
        mode,
        packets,
    }))
}

pub fn delta_packets(profile: &Profile, bytes: &[u8]) -> Result<Vec<Packet>, SyncError> {
    match decode_delta(bytes)? {
        None => Ok(Vec::new()),
        Some(frame) => {
            if frame.profile_id != profile_id_hex(profile)? {
                return Err(SyncError::BadProfileId);
            }
            Ok(frame.packets)
        }
    }
}

fn full_delta(profile: &Profile, entries: &[(String, Packet)]) -> Result<Vec<u8>, SyncError> {
    let packets: Vec<Packet> = entries.iter().map(|(_, packet)| packet.clone()).collect();
    encode_delta(profile, DeltaMode::Full, &packets)
}

pub fn compute_delta(
    profile: &Profile,
    local_packets: &[Packet],
    peer_summary_bytes: &[u8],
) -> Result<Vec<u8>, SyncError> {
    let local_id = profile_id_hex(profile)?;
    let entries = normalize_packets(local_packets);
    let summary = if peer_summary_bytes.is_empty() {
        None
    } else {
        decode_summary(peer_summary_bytes).ok()
    };
    let summary = match summary {
        Some(summary) if summary.profile_id == local_id => summary,
        _ => return full_delta(profile, &entries),
    };
    let local_root = durable_root(profile, local_packets)?;
    if summary.root == local_root {
        return Ok(Vec::new());
    }
    let empty_body = match &summary.body {
        SummaryBody::Fingerprints(fingerprints) => fingerprints.is_empty(),
        SummaryBody::Buckets(buckets) => buckets.is_empty(),
    };
    if empty_body {
        return full_delta(profile, &entries);
    }
    match &summary.body {
        SummaryBody::Fingerprints(fingerprints) => {
            let known: BTreeSet<[u8; 16]> = fingerprints.iter().copied().collect();
            let mut selected: Vec<Packet> = Vec::new();
            for (_, packet) in &entries {
                let digest = packet_digest(packet);
                let mut fp = [0u8; 16];
                fp.copy_from_slice(&digest[..FINGERPRINT_BYTES]);
                if !known.contains(&fp) {
                    selected.push(packet.clone());
                }
            }
            if selected.is_empty() {
                Ok(Vec::new())
            } else {
                encode_delta(profile, DeltaMode::Fingerprint, &selected)
            }
        }
        SummaryBody::Buckets(peer_buckets) => {
            let local = bucket_commits(profile, &entries)?;
            let mut differing: BTreeSet<u8> = BTreeSet::new();
            for (bucket, commit) in &local {
                let same = peer_buckets
                    .get(bucket)
                    .map_or(false, |peer| peer == commit);
                if !same {
                    differing.insert(*bucket);
                }
            }
            let mut selected: Vec<Packet> = Vec::new();
            for (id, packet) in &entries {
                let bucket = bucket_of_id(id)?;
                if differing.contains(&bucket) {
                    selected.push(packet.clone());
                }
            }
            if selected.is_empty() {
                Ok(Vec::new())
            } else {
                encode_delta(profile, DeltaMode::Bucket, &selected)
            }
        }
    }
}

pub fn merge_packet_sets(a: &[Packet], b: &[Packet]) -> Vec<Packet> {
    let mut all: Vec<Packet> = Vec::with_capacity(a.len() + b.len());
    all.extend_from_slice(a);
    all.extend_from_slice(b);
    normalize_packets(&all)
        .into_iter()
        .map(|(_, packet)| packet)
        .collect()
}

pub fn apply_sync_update(current: &[Packet], update: &SyncUpdate) -> Vec<Packet> {
    let mut out = current.to_vec();
    match update {
        SyncUpdate::Full(packets) => out = merge_packet_sets(&out, packets),
        SyncUpdate::Delta(packets) => out = merge_packet_sets(&out, packets),
        SyncUpdate::StateAndDelta { state, delta } => {
            out = merge_packet_sets(&out, state);
            out = merge_packet_sets(&out, delta);
        }
    }
    out
}

/// Deterministic stateless contract state representation: version, profile ID,
/// sorted normalized durable packets. Includes pending, rejected and alternate
/// selected signature envelopes (no secret material).
pub fn encode_contract_state(profile: &Profile, packets: &[Packet]) -> Result<Vec<u8>, SyncError> {
    let entries = normalize_packets(packets);
    let prof = profile_raw(profile)?;
    let mut out = Vec::new();
    out.push(STATE_FORMAT_VERSION);
    out.extend_from_slice(&prof);
    push_u32(&mut out, entries.len() as u32);
    for (_, packet) in &entries {
        write_packet(&mut out, packet);
    }
    if out.len() > MAX_DELTA_BYTES {
        return Err(SyncError::TooLarge);
    }
    Ok(out)
}

pub fn decode_contract_state(profile: &Profile, bytes: &[u8]) -> Result<Vec<Packet>, SyncError> {
    if bytes.len() > MAX_DELTA_BYTES {
        return Err(SyncError::TooLarge);
    }
    if bytes.len() < 37 {
        return Err(SyncError::Truncated);
    }
    if bytes[0] != STATE_FORMAT_VERSION {
        return Err(SyncError::BadVersion);
    }
    let prof = profile_raw(profile)?;
    if &bytes[1..33] != &prof[..] {
        return Err(SyncError::BadProfileId);
    }
    let mut cursor = 33usize;
    let count = read_u32(bytes, &mut cursor)? as usize;
    if count > MAX_DELTA_PACKETS {
        return Err(SyncError::TooLarge);
    }
    let mut packets = Vec::new();
    for _ in 0..count {
        packets.push(read_packet(bytes, &mut cursor)?);
    }
    if cursor != bytes.len() {
        return Err(SyncError::TrailingBytes);
    }
    Ok(packets)
}

pub fn contract_summarize_state(
    profile: &Profile,
    state_bytes: &[u8],
) -> Result<Vec<u8>, SyncError> {
    let packets = decode_contract_state(profile, state_bytes)?;
    encode_summary(profile, &packets)
}

pub fn contract_get_state_delta(
    profile: &Profile,
    state_bytes: &[u8],
    summary_bytes: &[u8],
) -> Result<Vec<u8>, SyncError> {
    let packets = decode_contract_state(profile, state_bytes)?;
    compute_delta(profile, &packets, summary_bytes)
}

pub fn contract_apply_update(
    profile: &Profile,
    state_bytes: &[u8],
    updates: &[SyncUpdate],
) -> Result<Vec<u8>, SyncError> {
    let mut packets = decode_contract_state(profile, state_bytes)?;
    for update in updates {
        packets = apply_sync_update(&packets, update);
    }
    encode_contract_state(profile, &packets)
}

/// Convenience helper matching P02's sha256 hex convention for callers that
/// need a packet digest string without importing codec internals.
pub fn packet_digest_hex(packet: &Packet) -> String {
    hex::encode(packet_digest(packet))
}
