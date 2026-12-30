//! Deterministic bounded game-log checkpoints and archive segments.
//!
//! A checkpoint is **evidence, not authority**. In an open union game log there is
//! no global finality: checkpoints are content-addressed archive evidence and a
//! replay cache, never a mechanism to silently truncate, prune or discard
//! conflicting/late branches. `relate_chains` reports forks with both tails
//! retained; `plan_replay` explicitly returns `NeedsFullReplay` when a late branch
//! changes the checkpointed prefix and `InvalidCheckpoint` when chain evidence is
//! tampered or discontinuous.
//!
//! Optional `FinalityCertificate` validation is for an opted-in **stewarded
//! pilot** only (explicit steward set/version, threshold signatures, no
//! double-signing). It introduces trusted stewards and is **not** global
//! Freenet consensus; offline quorum and rollback limitations remain. The open
//! game default stays provisional and nonfinancial.
use std::collections::BTreeMap;

use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use freeworld_world_game::{json, project, state_packets, Log, Packet};
use freeworld_world_types::hash_domain;

use crate::codec::{Reader, Writer};

pub const ARCHIVE_SEGMENT_MAGIC: &[u8; 5] = b"FWAS1";
pub const SUMMARY_MAGIC: &[u8; 5] = b"FWCS1";
pub const FINALITY_MAGIC: &[u8; 5] = b"FWFC1";
pub const CHECKPOINT_VERSION: u16 = 1;

pub const DEFAULT_MAX_SEGMENT_EVENTS: usize = 256;
pub const DEFAULT_MAX_SEGMENT_BYTES: usize = 256 * 1024;
pub const HARD_MAX_SEGMENT_EVENTS: usize = 4096;
pub const MAX_DOMAIN_LEN: usize = 64;
pub const MAX_CHAIN_SEGMENTS: usize = 4096;
pub const ZERO_HASH: [u8; 32] = [0u8; 32];

const EVENT_HASH_DOMAIN: &str = "freeworld/checkpoint/v1/event";
const EVENTS_HASH_DOMAIN: &str = "freeworld/checkpoint/v1/events";
const SEGMENT_HASH_DOMAIN: &str = "freeworld/checkpoint/v1/segment";
const STATE_ROOT_DOMAIN: &str = "freeworld/checkpoint/v1/state-root";

pub const BUDGET_TARGET_STATE_BYTES: usize = 1024 * 1024;
pub const BUDGET_HARD_STATE_BYTES: usize = 2 * 1024 * 1024;
pub const BUDGET_MAX_UPDATE_BYTES: usize = 256 * 1024;
pub const BUDGET_MAX_SUMMARY_BYTES: usize = 4 * 1024;
pub const BUDGET_RECOVERY_RESERVE_BYTES: usize = 128 * 1024;

pub const FINALITY_VERSION: u16 = 1;
pub const MAX_FINALITY_SIGNERS: usize = 16;
pub const FINALITY_SIGN_PREFIX: &[u8] = b"freeworld/checkpoint-finality/1/sign\0";

fn domain_ok(domain: &str) -> bool {
    !domain.is_empty() && domain.len() <= MAX_DOMAIN_LEN && domain.is_ascii()
}

/// Deterministic root for projected game state bytes (or any state slice).
pub fn state_root_from_bytes(state: &[u8]) -> [u8; 32] {
    hash_domain(STATE_ROOT_DOMAIN, &[state]).0
}

/// Canonical serialized size of one signed packet in event bytes (compact JSON).
pub fn estimate_serialized_event_bytes(packet: &Packet) -> usize {
    json(packet).len()
}

/// Sum of canonical serialized packet bytes.
pub fn estimate_serialized_events_bytes(packets: &[Packet]) -> usize {
    packets.iter().map(estimate_serialized_event_bytes).sum()
}

/// Canonical encoded size of one archive segment in bytes.
pub fn estimate_segment_encoded_bytes(segment: &ArchiveSegment) -> Result<usize, &'static str> {
    Ok(segment.encode()?.len())
}

/// Deterministic segmentation limits: at most `max_events` and `max_bytes`
/// canonical event bytes per archive segment.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SegmentLimits {
    pub max_events: usize,
    pub max_bytes: usize,
}

impl Default for SegmentLimits {
    fn default() -> Self {
        Self {
            max_events: DEFAULT_MAX_SEGMENT_EVENTS,
            max_bytes: DEFAULT_MAX_SEGMENT_BYTES,
        }
    }
}

impl SegmentLimits {
    pub fn new(max_events: usize, max_bytes: usize) -> Result<Self, &'static str> {
        let limits = Self {
            max_events,
            max_bytes,
        };
        limits.validate()?;
        Ok(limits)
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        if self.max_events == 0 || self.max_events > HARD_MAX_SEGMENT_EVENTS {
            return Err("Bad segment event limit");
        }
        if self.max_bytes == 0 {
            return Err("Bad segment byte limit");
        }
        Ok(())
    }
}

/// Checkpoint identity metadata embedded in each archive segment.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CheckpointMetadata {
    pub version: u16,
    pub domain: String,
    pub epoch: u32,
}

/// Content-addressed archive segment over a contiguous sequence range.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArchiveSegment {
    /// Domain-separated BLAKE3 hash of the canonical segment body (content ID).
    pub segment_id: [u8; 32],
    pub prev_segment_hash: [u8; 32],
    pub checkpoint: CheckpointMetadata,
    pub seq_from: u64,
    pub seq_to: u64,
    pub event_count: u32,
    /// Sum of canonical serialized packet bytes in this segment.
    pub event_bytes_len: u32,
    pub event_hashes: Vec<[u8; 32]>,
    /// Hash of canonical events bytes (seq + length-prefixed packet per event).
    pub events_hash: [u8; 32],
    pub state_root_after: [u8; 32],
}

fn canonical_events_bytes(
    seq_from: u64,
    events: &[Packet],
) -> Result<(Vec<u8>, Vec<[u8; 32]>, u32), &'static str> {
    let mut bytes = Vec::new();
    let mut hashes = Vec::with_capacity(events.len());
    let mut packet_total: u64 = 0;
    for (i, packet) in events.iter().enumerate() {
        let seq = seq_from
            .checked_add(i as u64)
            .ok_or("Sequence range overflow")?;
        let packet_bytes = json(packet);
        let len = u32::try_from(packet_bytes.len()).map_err(|_| "Event too large")?;
        packet_total = packet_total
            .checked_add(packet_bytes.len() as u64)
            .ok_or("Segment byte length overflow")?;
        let mut encoded = Vec::with_capacity(8 + 4 + packet_bytes.len());
        encoded.extend_from_slice(&seq.to_be_bytes());
        encoded.extend_from_slice(&len.to_be_bytes());
        encoded.extend_from_slice(&packet_bytes);
        hashes.push(hash_domain(EVENT_HASH_DOMAIN, &[&encoded]).0);
        bytes.extend_from_slice(&encoded);
    }
    let total = u32::try_from(packet_total).map_err(|_| "Segment byte length overflow")?;
    Ok((bytes, hashes, total))
}

impl ArchiveSegment {
    fn validate_shape(&self) -> Result<(), &'static str> {
        if self.checkpoint.version != CHECKPOINT_VERSION {
            return Err("Unsupported checkpoint version");
        }
        if !domain_ok(&self.checkpoint.domain) {
            return Err("Invalid checkpoint domain");
        }
        let count = self.event_count as usize;
        if count == 0 || count > HARD_MAX_SEGMENT_EVENTS || self.event_hashes.len() != count {
            return Err("Bad segment event count");
        }
        if self.event_bytes_len == 0 {
            return Err("Empty segment events");
        }
        let expected_to = self
            .seq_from
            .checked_add(count as u64 - 1)
            .ok_or("Sequence range overflow")?;
        if expected_to != self.seq_to {
            return Err("Bad segment sequence range");
        }
        Ok(())
    }

    fn encode_body(&self) -> Result<Vec<u8>, &'static str> {
        self.validate_shape()?;
        let mut w = Writer::new();
        w.bytes(ARCHIVE_SEGMENT_MAGIC)
            .u16(self.checkpoint.version)
            .u16(self.checkpoint.domain.len() as u16)
            .bytes(self.checkpoint.domain.as_bytes())
            .u32(self.checkpoint.epoch)
            .bytes(&self.prev_segment_hash)
            .u64(self.seq_from)
            .u64(self.seq_to)
            .u32(self.event_count)
            .u32(self.event_bytes_len);
        for hash in &self.event_hashes {
            w.bytes(hash);
        }
        w.bytes(&self.events_hash).bytes(&self.state_root_after);
        Ok(w.into_vec())
    }

    fn compute_id(&self) -> Result<[u8; 32], &'static str> {
        let body = self.encode_body()?;
        Ok(hash_domain(SEGMENT_HASH_DOMAIN, &[&body]).0)
    }

    /// Canonical binary encoding with deterministic field order.
    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        let mut body = self.encode_body()?;
        body.extend_from_slice(&self.segment_id);
        Ok(body)
    }

    /// Strict canonical decode; rejects bad magic, noncanonical bytes, mismatched
    /// content hash and inconsistent sequence ranges.
    pub fn decode(bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() < 5 || &bytes[..5] != ARCHIVE_SEGMENT_MAGIC {
            return Err("Bad segment magic");
        }
        if bytes.len() < 5 + 32 {
            return Err("Bad segment length");
        }
        let body_len = bytes.len() - 32;
        let mut r = Reader::new(&bytes[..body_len]);
        if r.take(5)? != ARCHIVE_SEGMENT_MAGIC.as_slice() {
            return Err("Bad segment magic");
        }
        let version = r.u16()?;
        if version != CHECKPOINT_VERSION {
            return Err("Unsupported checkpoint version");
        }
        let domain_len = r.u16()? as usize;
        if domain_len == 0 || domain_len > MAX_DOMAIN_LEN {
            return Err("Invalid checkpoint domain");
        }
        let domain_bytes = r.take(domain_len)?;
        let domain = std::str::from_utf8(domain_bytes)
            .map_err(|_| "Invalid checkpoint domain")?
            .to_string();
        if !domain_ok(&domain) {
            return Err("Invalid checkpoint domain");
        }
        let epoch = r.u32()?;
        let prev_segment_hash = r.array::<32>()?;
        let seq_from = r.u64()?;
        let seq_to = r.u64()?;
        let count_raw = r.u32()?;
        if count_raw == 0 || count_raw as usize > HARD_MAX_SEGMENT_EVENTS {
            return Err("Bad segment event count");
        }
        let event_count = count_raw;
        let count = count_raw as usize;
        let event_bytes_len = r.u32()?;
        let expected_rest = count
            .checked_mul(32)
            .and_then(|n| n.checked_add(64))
            .ok_or("Bad segment length")?;
        if r.remaining() != expected_rest {
            return Err("Bad segment length");
        }
        let mut event_hashes = Vec::with_capacity(count);
        for _ in 0..count {
            event_hashes.push(r.array::<32>()?);
        }
        let events_hash = r.array::<32>()?;
        let state_root_after = r.array::<32>()?;
        r.finish()?;
        let mut segment_id = [0u8; 32];
        segment_id.copy_from_slice(&bytes[body_len..]);
        let segment = Self {
            segment_id,
            prev_segment_hash,
            checkpoint: CheckpointMetadata {
                version,
                domain,
                epoch,
            },
            seq_from,
            seq_to,
            event_count,
            event_bytes_len,
            event_hashes,
            events_hash,
            state_root_after,
        };
        segment.validate_shape()?;
        if segment.compute_id()? != segment.segment_id {
            return Err("Segment hash mismatch");
        }
        if segment.encode()? != bytes {
            return Err("Noncanonical segment");
        }
        Ok(segment)
    }

    /// Verify content hash, structural consistency and configured size limits.
    pub fn validate(&self, limits: &SegmentLimits) -> Result<(), &'static str> {
        limits.validate()?;
        self.validate_shape()?;
        if self.event_count as usize > limits.max_events {
            return Err("Segment exceeds event limit");
        }
        if self.event_bytes_len as usize > limits.max_bytes {
            return Err("Segment exceeds byte limit");
        }
        if self.segment_id == ZERO_HASH {
            return Err("Missing segment id");
        }
        if self.compute_id()? != self.segment_id {
            return Err("Segment hash mismatch");
        }
        Ok(())
    }

    /// Verify that `events` are the exact signed packets committed by this segment.
    pub fn verify_segment_events(&self, events: &[Packet]) -> Result<(), &'static str> {
        self.validate_shape()?;
        if self.compute_id()? != self.segment_id {
            return Err("Segment hash mismatch");
        }
        if events.len() != self.event_count as usize {
            return Err("Segment event count mismatch");
        }
        for packet in events {
            packet.decode(&self.checkpoint.domain, true)?;
        }
        let (canonical, hashes, bytes_len) = canonical_events_bytes(self.seq_from, events)?;
        if bytes_len != self.event_bytes_len {
            return Err("Segment event bytes mismatch");
        }
        if hashes != self.event_hashes {
            return Err("Segment event hash mismatch");
        }
        let events_hash = hash_domain(EVENTS_HASH_DOMAIN, &[&canonical]).0;
        if events_hash != self.events_hash {
            return Err("Segment events hash mismatch");
        }
        Ok(())
    }
}

/// Build one content-addressed segment from ordered packets starting at `seq_from`.
pub fn build_segment(
    domain: &str,
    epoch: u32,
    prev_segment_hash: [u8; 32],
    seq_from: u64,
    events: &[Packet],
    state_root_after: [u8; 32],
    limits: &SegmentLimits,
) -> Result<ArchiveSegment, &'static str> {
    limits.validate()?;
    if !domain_ok(domain) {
        return Err("Invalid checkpoint domain");
    }
    if events.is_empty() {
        return Err("Empty segment");
    }
    if events.len() > limits.max_events || events.len() > HARD_MAX_SEGMENT_EVENTS {
        return Err("Segment exceeds event limit");
    }
    for packet in events {
        packet.decode(domain, true)?;
    }
    let mut total = 0usize;
    for packet in events {
        total = total
            .checked_add(estimate_serialized_event_bytes(packet))
            .ok_or("Segment byte length overflow")?;
    }
    if total > limits.max_bytes {
        return Err("Segment exceeds byte limit");
    }
    let seq_to = seq_from
        .checked_add(events.len() as u64 - 1)
        .ok_or("Sequence range overflow")?;
    let (canonical, event_hashes, event_bytes_len) = canonical_events_bytes(seq_from, events)?;
    let events_hash = hash_domain(EVENTS_HASH_DOMAIN, &[&canonical]).0;
    let mut segment = ArchiveSegment {
        segment_id: ZERO_HASH,
        prev_segment_hash,
        checkpoint: CheckpointMetadata {
            version: CHECKPOINT_VERSION,
            domain: domain.to_string(),
            epoch,
        },
        seq_from,
        seq_to,
        event_count: events.len() as u32,
        event_bytes_len,
        event_hashes,
        events_hash,
        state_root_after,
    };
    segment.segment_id = segment.compute_id()?;
    Ok(segment)
}

fn chunk_packet_ranges(
    packets: &[Packet],
    limits: &SegmentLimits,
) -> Result<Vec<(usize, usize)>, &'static str> {
    limits.validate()?;
    if packets.is_empty() {
        return Ok(Vec::new());
    }
    let mut ranges = Vec::new();
    let mut start = 0usize;
    let mut count = 0usize;
    let mut bytes = 0usize;
    for (i, packet) in packets.iter().enumerate() {
        let event_bytes = estimate_serialized_event_bytes(packet);
        if event_bytes > limits.max_bytes {
            return Err("Event exceeds segment byte limit");
        }
        let next_bytes = bytes
            .checked_add(event_bytes)
            .ok_or("Segment byte length overflow")?;
        if count > 0 && (count + 1 > limits.max_events || next_bytes > limits.max_bytes) {
            ranges.push((start, i));
            start = i;
            count = 0;
            bytes = 0;
        }
        count += 1;
        bytes = bytes
            .checked_add(event_bytes)
            .ok_or("Segment byte length overflow")?;
    }
    ranges.push((start, packets.len()));
    Ok(ranges)
}

/// Deterministically segment ordered packets (starting at `start_seq`) into
/// content-addressed segments, applying each segment to `state_before` to compute
/// `state_root_after` via the existing game projection.
pub fn build_archive_segments(
    domain: &str,
    epoch: u32,
    start_seq: u64,
    packets: &[Packet],
    state_before: &[u8],
    limits: &SegmentLimits,
) -> Result<Vec<ArchiveSegment>, &'static str> {
    limits.validate()?;
    if !domain_ok(domain) {
        return Err("Invalid checkpoint domain");
    }
    if packets.is_empty() {
        return Ok(Vec::new());
    }
    let ranges = chunk_packet_ranges(packets, limits)?;
    let existing = state_packets(state_before)?;
    let mut log = Log::default();
    log.append(domain, existing, true)?;
    let mut prev_segment_hash = ZERO_HASH;
    let mut next_seq = Some(start_seq);
    let mut out = Vec::with_capacity(ranges.len());
    for (a, b) in ranges {
        let seq = next_seq.ok_or("Sequence range overflow")?;
        let chunk = &packets[a..b];
        log.append(domain, chunk.to_vec(), true)?;
        let state = project(&log, domain)?;
        let root = state_root_from_bytes(&state);
        let segment = build_segment(
            domain,
            epoch,
            prev_segment_hash,
            seq,
            chunk,
            root,
            limits,
        )?;
        next_seq = segment.seq_to.checked_add(1);
        prev_segment_hash = segment.segment_id;
        out.push(segment);
    }
    Ok(out)
}

/// Validate a segment chain's hashes, continuity, domain/epoch binding and limits.
/// Rejects tampered, out-of-range, oversized, duplicate and discontinuous segments
/// without pruning any evidence.
pub fn validate_chain(
    segments: &[ArchiveSegment],
    domain: &str,
    epoch: u32,
    limits: &SegmentLimits,
) -> Result<(), &'static str> {
    limits.validate()?;
    if !domain_ok(domain) {
        return Err("Invalid checkpoint domain");
    }
    if segments.len() > MAX_CHAIN_SEGMENTS {
        return Err("Too many archive segments");
    }
    let mut prev_id = ZERO_HASH;
    let mut next_seq: Option<u64> = None;
    let mut started = false;
    for segment in segments {
        segment.validate(limits)?;
        if segment.checkpoint.domain != domain || segment.checkpoint.epoch != epoch {
            return Err("Segment domain or epoch mismatch");
        }
        if segment.prev_segment_hash != prev_id {
            return Err("Segment continuity mismatch");
        }
        if started {
            let expected = next_seq.ok_or("Sequence range overflow")?;
            if segment.seq_from != expected {
                return Err("Segment sequence gap or overlap");
            }
        }
        next_seq = segment.seq_to.checked_add(1);
        prev_id = segment.segment_id;
        started = true;
    }
    Ok(())
}

/// Relation between two valid archive chains in an open union (never pruned).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChainRelation {
    Equal,
    RightExtendsLeft { common_segments: usize },
    LeftExtendsRight { common_segments: usize },
    /// Forked chains: both tails are retained as evidence, never silently dropped.
    Diverged {
        common_segments: usize,
        left_tail: Vec<ArchiveSegment>,
        right_tail: Vec<ArchiveSegment>,
    },
}

pub fn relate_chains(
    left: &[ArchiveSegment],
    right: &[ArchiveSegment],
    limits: &SegmentLimits,
) -> Result<ChainRelation, &'static str> {
    limits.validate()?;
    if left.is_empty() || right.is_empty() {
        return Err("Empty archive chain");
    }
    let (ld, le) = (left[0].checkpoint.domain.clone(), left[0].checkpoint.epoch);
    let (rd, re) = (right[0].checkpoint.domain.clone(), right[0].checkpoint.epoch);
    validate_chain(left, &ld, le, limits)?;
    validate_chain(right, &rd, re, limits)?;
    if ld != rd || le != re {
        return Err("Chain domain or epoch mismatch");
    }
    let mut common = 0usize;
    while common < left.len() && common < right.len() && left[common] == right[common] {
        common += 1;
    }
    if common == left.len() && common == right.len() {
        Ok(ChainRelation::Equal)
    } else if common == left.len() {
        Ok(ChainRelation::RightExtendsLeft {
            common_segments: common,
        })
    } else if common == right.len() {
        Ok(ChainRelation::LeftExtendsRight {
            common_segments: common,
        })
    } else {
        Ok(ChainRelation::Diverged {
            common_segments: common,
            left_tail: left[common..].to_vec(),
            right_tail: right[common..].to_vec(),
        })
    }
}

/// Compact checkpoint summary (used for size metrics and summary budget checks).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SummarySegment {
    pub segment_id: [u8; 32],
    pub seq_from: u64,
    pub seq_to: u64,
    pub state_root_after: [u8; 32],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CheckpointSummary {
    pub version: u16,
    pub domain: String,
    pub epoch: u32,
    pub head_segment_id: [u8; 32],
    pub segments: Vec<SummarySegment>,
}

impl CheckpointSummary {
    pub fn from_chain(segments: &[ArchiveSegment]) -> Result<Self, &'static str> {
        if segments.is_empty() || segments.len() > MAX_CHAIN_SEGMENTS {
            return Err("Bad summary segment count");
        }
        let domain = segments[0].checkpoint.domain.clone();
        let epoch = segments[0].checkpoint.epoch;
        let mut entries = Vec::with_capacity(segments.len());
        for segment in segments {
            if segment.checkpoint.domain != domain || segment.checkpoint.epoch != epoch {
                return Err("Segment domain or epoch mismatch");
            }
            entries.push(SummarySegment {
                segment_id: segment.segment_id,
                seq_from: segment.seq_from,
                seq_to: segment.seq_to,
                state_root_after: segment.state_root_after,
            });
        }
        Ok(Self {
            version: CHECKPOINT_VERSION,
            domain,
            epoch,
            head_segment_id: segments[segments.len() - 1].segment_id,
            segments: entries,
        })
    }

    fn validate(&self) -> Result<(), &'static str> {
        if self.version != CHECKPOINT_VERSION {
            return Err("Unsupported checkpoint version");
        }
        if !domain_ok(&self.domain) {
            return Err("Invalid checkpoint domain");
        }
        if self.segments.is_empty() || self.segments.len() > MAX_CHAIN_SEGMENTS {
            return Err("Bad summary segment count");
        }
        if self.segments[self.segments.len() - 1].segment_id != self.head_segment_id {
            return Err("Summary head mismatch");
        }
        let mut next_seq: Option<u64> = None;
        for entry in &self.segments {
            if entry.segment_id == ZERO_HASH || entry.seq_to < entry.seq_from {
                return Err("Bad summary segment entry");
            }
            if let Some(expected) = next_seq {
                if entry.seq_from != expected {
                    return Err("Summary sequence gap or overlap");
                }
            }
            next_seq = entry.seq_to.checked_add(1);
        }
        Ok(())
    }

    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        self.validate()?;
        let mut w = Writer::new();
        w.bytes(SUMMARY_MAGIC)
            .u16(self.version)
            .u16(self.domain.len() as u16)
            .bytes(self.domain.as_bytes())
            .u32(self.epoch)
            .bytes(&self.head_segment_id)
            .u32(self.segments.len() as u32);
        for entry in &self.segments {
            w.bytes(&entry.segment_id)
                .u64(entry.seq_from)
                .u64(entry.seq_to)
                .bytes(&entry.state_root_after);
        }
        Ok(w.into_vec())
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, &'static str> {
        let mut r = Reader::new(bytes);
        if r.take(5)? != SUMMARY_MAGIC.as_slice() {
            return Err("Bad summary magic");
        }
        let version = r.u16()?;
        if version != CHECKPOINT_VERSION {
            return Err("Unsupported checkpoint version");
        }
        let domain_len = r.u16()? as usize;
        if domain_len == 0 || domain_len > MAX_DOMAIN_LEN {
            return Err("Invalid checkpoint domain");
        }
        let domain = std::str::from_utf8(r.take(domain_len)?)
            .map_err(|_| "Invalid checkpoint domain")?
            .to_string();
        let epoch = r.u32()?;
        let head_segment_id = r.array::<32>()?;
        let count = r.u32()? as usize;
        if count == 0 || count > MAX_CHAIN_SEGMENTS {
            return Err("Bad summary segment count");
        }
        if r.remaining() != count.checked_mul(80).ok_or("Bad summary length")? {
            return Err("Bad summary length");
        }
        let mut segments = Vec::with_capacity(count);
        for _ in 0..count {
            segments.push(SummarySegment {
                segment_id: r.array::<32>()?,
                seq_from: r.u64()?,
                seq_to: r.u64()?,
                state_root_after: r.array::<32>()?,
            });
        }
        r.finish()?;
        let summary = Self {
            version,
            domain,
            epoch,
            head_segment_id,
            segments,
        };
        summary.validate()?;
        if summary.encode()? != bytes {
            return Err("Noncanonical summary");
        }
        Ok(summary)
    }
}

/// Encode the compact summary of a checkpoint chain.
pub fn encode_chain_summary(segments: &[ArchiveSegment]) -> Result<Vec<u8>, &'static str> {
    CheckpointSummary::from_chain(segments)?.encode()
}

/// Bounded replay assumptions. Full replay/projection is O(prefix + new events)
/// memory and time, capped by these explicit limits; tail extension projects at
/// segment boundaries, so its projection work is O(segments * events) with the
/// segment count bounded by `max_replay_events / max_events`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReplayLimits {
    pub segments: SegmentLimits,
    pub max_replay_events: usize,
    pub max_state_bytes: usize,
}

impl Default for ReplayLimits {
    fn default() -> Self {
        Self {
            segments: SegmentLimits::default(),
            max_replay_events: 16 * 1024,
            max_state_bytes: BUDGET_HARD_STATE_BYTES,
        }
    }
}

impl ReplayLimits {
    pub fn validate(&self) -> Result<(), &'static str> {
        self.segments.validate()?;
        if self.max_replay_events == 0 {
            return Err("Bad replay event limit");
        }
        if self.max_state_bytes == 0 {
            return Err("Bad replay state limit");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanMetrics {
    pub prefix_segments: usize,
    pub prefix_events: usize,
    pub packets_read: usize,
    pub events_read_bytes: usize,
    pub new_events: usize,
    pub new_segments: usize,
    pub events_written_bytes: usize,
    pub segments_written_bytes: usize,
    pub summary_bytes: usize,
    pub projected_state_bytes: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TailExtension {
    pub new_segments: Vec<ArchiveSegment>,
    pub projected_state: Vec<u8>,
    pub projected_state_root: [u8; 32],
    pub projected_seq_to: u64,
    pub next_seq: Option<u64>,
    pub metrics: PlanMetrics,
}

/// Explicit replay decision. Never silently trusts a cached checkpoint.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReplayDecision {
    TailExtension(TailExtension),
    NeedsFullReplay { reason: &'static str },
    InvalidCheckpoint { reason: &'static str },
}

fn state_matches_chain(
    domain: &str,
    state: &[u8],
    prefix: &[ArchiveSegment],
    prefix_events: usize,
) -> Result<Vec<Packet>, &'static str> {
    let packets = state_packets(state).map_err(|_| "Malformed checkpoint state")?;
    if packets.len() != prefix_events {
        return Err("Checkpoint event count mismatch");
    }
    let last = prefix.last().ok_or("No checkpoint prefix")?;
    if state_root_from_bytes(state) != last.state_root_after {
        return Err("Checkpoint state root mismatch");
    }
    let mut index = 0usize;
    for segment in prefix {
        if index as u64 != segment.seq_from {
            return Err("Checkpoint sequence range mismatch");
        }
        let end = index + segment.event_count as usize;
        if end > packets.len() {
            return Err("Checkpoint event count mismatch");
        }
        let slice = &packets[index..end];
        for packet in slice {
            packet
                .decode(domain, true)
                .map_err(|_| "Invalid packet in checkpoint state")?;
        }
        let (canonical, hashes, bytes_len) =
            canonical_events_bytes(segment.seq_from, slice).map_err(|_| "Checkpoint state mismatch")?;
        let events_hash = hash_domain(EVENTS_HASH_DOMAIN, &[&canonical]).0;
        if hashes != segment.event_hashes
            || bytes_len != segment.event_bytes_len
            || events_hash != segment.events_hash
        {
            return Err("Checkpoint event hash mismatch");
        }
        index = end;
    }
    if index != packets.len() {
        return Err("Checkpoint event count mismatch");
    }
    Ok(packets)
}

/// Given checkpoint state bytes, a saved checkpoint chain prefix and new packets,
/// decide whether the tail extends safely or a full replay is required.
///
/// * `InvalidCheckpoint`: chain evidence is invalid/tampered/out of limits.
/// * `NeedsFullReplay`: chain is valid but state/prefix no longer matches, a late
///   branch reorders or changes the checkpointed prefix, or replay bounds are hit.
/// * `TailExtension`: state matches the verified prefix and new packets only add a
///   deterministic tail, returning planned content-addressed tail segments.
pub fn plan_replay(
    domain: &str,
    epoch: u32,
    state: &[u8],
    prefix: &[ArchiveSegment],
    new_packets: &[Packet],
    limits: &ReplayLimits,
) -> Result<ReplayDecision, &'static str> {
    limits.validate()?;
    if !domain_ok(domain) {
        return Err("Invalid checkpoint domain");
    }
    if prefix.is_empty() {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "No checkpoint prefix",
        });
    }
    if prefix.len() > MAX_CHAIN_SEGMENTS {
        return Ok(ReplayDecision::InvalidCheckpoint {
            reason: "Too many archive segments",
        });
    }
    if let Err(reason) = validate_chain(prefix, domain, epoch, &limits.segments) {
        return Ok(ReplayDecision::InvalidCheckpoint { reason });
    }
    if prefix[0].seq_from != 0 {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Checkpoint does not start at sequence 0",
        });
    }
    let mut prefix_events_u64 = 0u64;
    for segment in prefix {
        prefix_events_u64 += segment.event_count as u64;
    }
    if prefix_events_u64 > limits.max_replay_events as u64 {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Checkpoint exceeds replay event bound",
        });
    }
    let prefix_events = prefix_events_u64 as usize;
    if state.len() > limits.max_state_bytes {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "State exceeds replay state bound",
        });
    }
    if prefix_events
        .checked_add(new_packets.len())
        .is_none_or(|n| n > limits.max_replay_events)
    {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Replay exceeds event bound",
        });
    }
    let existing = match state_matches_chain(domain, state, prefix, prefix_events) {
        Ok(packets) => packets,
        Err(reason) => return Ok(ReplayDecision::NeedsFullReplay { reason }),
    };
    let mut log = Log::default();
    if log.append(domain, existing.clone(), true).is_err() {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Invalid packet in checkpoint state",
        });
    }
    if log.append(domain, new_packets.to_vec(), true).is_err() {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Invalid new packet",
        });
    }
    let projected_state = match project(&log, domain) {
        Ok(state) => state,
        Err(_) => {
            return Ok(ReplayDecision::NeedsFullReplay {
                reason: "Projection failed",
            })
        }
    };
    if projected_state.len() > limits.max_state_bytes {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Projected state exceeds replay state bound",
        });
    }
    let projected_events = match state_packets(&projected_state) {
        Ok(events) => events,
        Err(_) => {
            return Ok(ReplayDecision::NeedsFullReplay {
                reason: "Projected state malformed",
            })
        }
    };
    if projected_events.len() < prefix_events {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Late branch changes checkpoint prefix",
        });
    }
    // A late packet that sorts inside the checkpointed prefix invalidates the cache.
    let mut prefix_index = 0usize;
    for segment in prefix {
        let end = prefix_index + segment.event_count as usize;
        if end > projected_events.len() {
            return Ok(ReplayDecision::NeedsFullReplay {
                reason: "Late branch changes checkpoint prefix",
            });
        }
        let slice = &projected_events[prefix_index..end];
        for packet in slice {
            if packet.decode(domain, true).is_err() {
                return Ok(ReplayDecision::NeedsFullReplay {
                    reason: "Invalid projected packet",
                });
            }
        }
        let Ok((canonical, hashes, bytes_len)) =
            canonical_events_bytes(segment.seq_from, slice)
        else {
            return Ok(ReplayDecision::NeedsFullReplay {
                reason: "Late branch changes checkpoint prefix",
            });
        };
        let events_hash = hash_domain(EVENTS_HASH_DOMAIN, &[&canonical]).0;
        if hashes != segment.event_hashes
            || bytes_len != segment.event_bytes_len
            || events_hash != segment.events_hash
        {
            return Ok(ReplayDecision::NeedsFullReplay {
                reason: "Late branch changes checkpoint prefix",
            });
        }
        prefix_index = end;
    }
    let tail_events = projected_events[prefix_events..].to_vec();
    let ranges = match chunk_packet_ranges(&tail_events, &limits.segments) {
        Ok(ranges) => ranges,
        Err(reason) => return Err(reason),
    };
    if prefix.len() + ranges.len() > MAX_CHAIN_SEGMENTS {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Archive chain limit exceeded",
        });
    }

    let mut all_segments = prefix.to_vec();
    let mut new_segments = Vec::with_capacity(ranges.len());
    let mut prev_hash = prefix[prefix.len() - 1].segment_id;
    let mut next_seq = Some(prefix_events as u64);
    let mut segment_log = Log::default();
    if segment_log.append(domain, existing.clone(), true).is_err() {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Invalid packet in checkpoint state",
        });
    }
    let mut events_written_bytes = 0usize;
    let mut segments_written_bytes = 0usize;
    let mut projected_seq_to = prefix[prefix.len() - 1].seq_to;
    for (a, b) in ranges {
        let seq = next_seq.ok_or("Sequence range overflow")?;
        let chunk = &tail_events[a..b];
        if segment_log.append(domain, chunk.to_vec(), true).is_err() {
            return Ok(ReplayDecision::NeedsFullReplay {
                reason: "Invalid new packet",
            });
        }
        let seg_state = match project(&segment_log, domain) {
            Ok(state) => state,
            Err(_) => {
                return Ok(ReplayDecision::NeedsFullReplay {
                    reason: "Projection failed",
                })
            }
        };
        let root = state_root_from_bytes(&seg_state);
        let segment = build_segment(
            domain,
            epoch,
            prev_hash,
            seq,
            chunk,
            root,
            &limits.segments,
        )?;
        events_written_bytes += chunk
            .iter()
            .map(estimate_serialized_event_bytes)
            .sum::<usize>();
        segments_written_bytes += segment.encode()?.len();
        projected_seq_to = segment.seq_to;
        next_seq = segment.seq_to.checked_add(1);
        prev_hash = segment.segment_id;
        all_segments.push(segment.clone());
        new_segments.push(segment);
    }
    let projected_state_root = state_root_from_bytes(&projected_state);
    if let Some(last) = new_segments.last() {
        if last.state_root_after != projected_state_root {
            return Ok(ReplayDecision::NeedsFullReplay {
                reason: "Projected state mismatch",
            });
        }
    } else if projected_state_root != prefix[prefix.len() - 1].state_root_after {
        return Ok(ReplayDecision::NeedsFullReplay {
            reason: "Projected state mismatch",
        });
    }
    let summary_bytes = encode_chain_summary(&all_segments)?.len();
    let mut events_read_bytes = estimate_serialized_events_bytes(&existing);
    events_read_bytes += estimate_serialized_events_bytes(new_packets);
    let metrics = PlanMetrics {
        prefix_segments: prefix.len(),
        prefix_events,
        packets_read: existing.len() + new_packets.len(),
        events_read_bytes,
        new_events: tail_events.len(),
        new_segments: new_segments.len(),
        events_written_bytes,
        segments_written_bytes,
        summary_bytes,
        projected_state_bytes: projected_state.len(),
    };
    Ok(ReplayDecision::TailExtension(TailExtension {
        new_segments,
        projected_state,
        projected_state_root,
        projected_seq_to,
        next_seq,
        metrics,
    }))
}

// ---- Storage budget / estimators ----

/// Proposed engineering budgets (not platform guarantees; tune with measured
/// node limits). A near-full recovery reserve stays free below the hard cap so
/// corrections, settlement and refunds remain possible.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StorageBudget {
    pub target_state_bytes: usize,
    pub hard_state_bytes: usize,
    pub max_update_bytes: usize,
    pub max_summary_bytes: usize,
    pub recovery_reserve_bytes: usize,
}

impl Default for StorageBudget {
    fn default() -> Self {
        Self {
            target_state_bytes: BUDGET_TARGET_STATE_BYTES,
            hard_state_bytes: BUDGET_HARD_STATE_BYTES,
            max_update_bytes: BUDGET_MAX_UPDATE_BYTES,
            max_summary_bytes: BUDGET_MAX_SUMMARY_BYTES,
            recovery_reserve_bytes: BUDGET_RECOVERY_RESERVE_BYTES,
        }
    }
}

impl StorageBudget {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.hard_state_bytes == 0 || self.target_state_bytes == 0 {
            return Err("Bad storage budget");
        }
        if self.recovery_reserve_bytes >= self.hard_state_bytes {
            return Err("Recovery reserve exceeds hard cap");
        }
        let usable = self.hard_state_bytes - self.recovery_reserve_bytes;
        if self.target_state_bytes > usable {
            return Err("Bad storage budget");
        }
        if self.max_update_bytes == 0 || self.max_summary_bytes == 0 {
            return Err("Bad storage budget");
        }
        Ok(())
    }

    pub fn usable_state_bytes(&self) -> Result<usize, &'static str> {
        self.validate()?;
        Ok(self.hard_state_bytes - self.recovery_reserve_bytes)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BudgetLevel {
    Ok,
    Warning,
    Rejected,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BudgetAssessment {
    pub level: BudgetLevel,
    pub projected_state_bytes: usize,
    pub hard_headroom_bytes: usize,
    pub usable_headroom_bytes: usize,
    pub recovery_reserve_bytes: usize,
    pub update_bytes: usize,
}

/// Deterministically assess an incoming update against state/update caps and the
/// recovery reserve. Crossing the target warns; crossing the usable cap
/// (hard cap minus recovery reserve) or the update cap rejects.
pub fn assess_storage_update(
    budget: &StorageBudget,
    current_state_bytes: usize,
    update_bytes: usize,
) -> Result<BudgetAssessment, &'static str> {
    budget.validate()?;
    let usable = budget.hard_state_bytes - budget.recovery_reserve_bytes;
    let mut assessment = BudgetAssessment {
        level: BudgetLevel::Ok,
        projected_state_bytes: current_state_bytes,
        hard_headroom_bytes: budget.hard_state_bytes.saturating_sub(current_state_bytes),
        usable_headroom_bytes: usable.saturating_sub(current_state_bytes),
        recovery_reserve_bytes: budget.recovery_reserve_bytes,
        update_bytes,
    };
    if update_bytes > budget.max_update_bytes {
        assessment.level = BudgetLevel::Rejected;
        return Ok(assessment);
    }
    let projected = current_state_bytes
        .checked_add(update_bytes)
        .ok_or("State size overflow")?;
    assessment.projected_state_bytes = projected;
    assessment.hard_headroom_bytes = budget.hard_state_bytes.saturating_sub(projected);
    assessment.usable_headroom_bytes = usable.saturating_sub(projected);
    assessment.level = if projected > usable {
        BudgetLevel::Rejected
    } else if projected > budget.target_state_bytes {
        BudgetLevel::Warning
    } else {
        BudgetLevel::Ok
    };
    Ok(assessment)
}

/// Check a compact checkpoint summary against the configured summary cap.
pub fn assess_summary_bytes(
    budget: &StorageBudget,
    summary_bytes: usize,
) -> Result<BudgetLevel, &'static str> {
    budget.validate()?;
    if summary_bytes > budget.max_summary_bytes {
        Ok(BudgetLevel::Rejected)
    } else if summary_bytes > budget.max_summary_bytes - budget.max_summary_bytes / 4 {
        Ok(BudgetLevel::Warning)
    } else {
        Ok(BudgetLevel::Ok)
    }
}

// ---- Optional stewarded-pilot finality certificates ----
// NOT global consensus: this is an opted-in trusted steward threshold certificate.

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FinalityPolicy {
    pub version: u16,
    pub domain: String,
    pub epoch: u32,
    /// Sorted, strictly unique steward public keys.
    pub signers: Vec<[u8; 32]>,
    pub threshold: u8,
}

impl FinalityPolicy {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.version != FINALITY_VERSION {
            return Err("Unsupported finality version");
        }
        if !domain_ok(&self.domain) {
            return Err("Invalid finality domain");
        }
        if self.signers.is_empty() || self.signers.len() > MAX_FINALITY_SIGNERS {
            return Err("Bad finality signer set");
        }
        if !self.signers.windows(2).all(|w| w[0] < w[1]) {
            return Err("Unsorted or duplicate finality signer");
        }
        if self.threshold == 0 || self.threshold as usize > self.signers.len() {
            return Err("Bad finality threshold");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FinalitySignature {
    pub signer: [u8; 32],
    pub sig: [u8; 64],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FinalityCertificate {
    pub version: u16,
    pub domain: String,
    pub epoch: u32,
    pub checkpoint_root: [u8; 32],
    pub seq_to: u64,
    /// Sorted by signer with no duplicate signer entries.
    pub signatures: Vec<FinalitySignature>,
}

impl FinalityCertificate {
    fn body_bytes(&self) -> Result<Vec<u8>, &'static str> {
        if self.version != FINALITY_VERSION {
            return Err("Unsupported finality version");
        }
        if !domain_ok(&self.domain) {
            return Err("Invalid finality domain");
        }
        let mut w = Writer::new();
        w.u16(self.version)
            .u16(self.domain.len() as u16)
            .bytes(self.domain.as_bytes())
            .u32(self.epoch)
            .bytes(&self.checkpoint_root)
            .u64(self.seq_to);
        Ok(w.into_vec())
    }

    pub fn signing_message(&self) -> Result<Vec<u8>, &'static str> {
        let body = self.body_bytes()?;
        let mut msg = Vec::with_capacity(FINALITY_SIGN_PREFIX.len() + body.len());
        msg.extend_from_slice(FINALITY_SIGN_PREFIX);
        msg.extend_from_slice(&body);
        Ok(msg)
    }

    pub fn sign(&mut self, key: &SigningKey) -> Result<(), &'static str> {
        let signer = key.verifying_key().to_bytes();
        if self.signatures.iter().any(|s| s.signer == signer) {
            return Err("Duplicate finality signer");
        }
        let message = self.signing_message()?;
        self.signatures.push(FinalitySignature {
            signer,
            sig: key.sign(&message).to_bytes(),
        });
        self.signatures.sort_by(|a, b| a.signer.cmp(&b.signer));
        Ok(())
    }

    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        let body = self.body_bytes()?;
        if self.signatures.len() > MAX_FINALITY_SIGNERS {
            return Err("Too many finality signatures");
        }
        if !self.signatures.windows(2).all(|w| w[0].signer < w[1].signer) {
            return Err("Unsorted or duplicate finality signer");
        }
        let mut w = Writer::new();
        w.bytes(FINALITY_MAGIC)
            .bytes(&body)
            .u16(self.signatures.len() as u16);
        for signature in &self.signatures {
            w.bytes(&signature.signer).bytes(&signature.sig);
        }
        Ok(w.into_vec())
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, &'static str> {
        let mut r = Reader::new(bytes);
        if r.take(5)? != FINALITY_MAGIC.as_slice() {
            return Err("Bad finality certificate magic");
        }
        let version = r.u16()?;
        if version != FINALITY_VERSION {
            return Err("Unsupported finality version");
        }
        let domain_len = r.u16()? as usize;
        if domain_len == 0 || domain_len > MAX_DOMAIN_LEN {
            return Err("Invalid finality domain");
        }
        let domain = std::str::from_utf8(r.take(domain_len)?)
            .map_err(|_| "Invalid finality domain")?
            .to_string();
        if !domain_ok(&domain) {
            return Err("Invalid finality domain");
        }
        let epoch = r.u32()?;
        let checkpoint_root = r.array::<32>()?;
        let seq_to = r.u64()?;
        let count = r.u16()? as usize;
        if count > MAX_FINALITY_SIGNERS {
            return Err("Too many finality signatures");
        }
        if r.remaining() != count.checked_mul(96).ok_or("Bad finality length")? {
            return Err("Bad finality length");
        }
        let mut signatures = Vec::with_capacity(count);
        for _ in 0..count {
            signatures.push(FinalitySignature {
                signer: r.array::<32>()?,
                sig: r.array::<64>()?,
            });
        }
        r.finish()?;
        let cert = Self {
            version,
            domain,
            epoch,
            checkpoint_root,
            seq_to,
            signatures,
        };
        if !cert.signatures.windows(2).all(|w| w[0].signer < w[1].signer) {
            return Err("Unsorted or duplicate finality signer");
        }
        if cert.encode()? != bytes {
            return Err("Noncanonical finality certificate");
        }
        Ok(cert)
    }
}

fn validate_cert_against_policy(
    policy: &FinalityPolicy,
    cert: &FinalityCertificate,
) -> Result<(), &'static str> {
    policy.validate()?;
    if cert.version != policy.version
        || cert.domain != policy.domain
        || cert.epoch != policy.epoch
    {
        return Err("Finality certificate binding mismatch");
    }
    if cert.signatures.len() > policy.signers.len()
        || cert.signatures.len() > MAX_FINALITY_SIGNERS
    {
        return Err("Too many finality signatures");
    }
    if !cert.signatures.windows(2).all(|w| w[0].signer < w[1].signer) {
        return Err("Duplicate or unsorted finality signer");
    }
    let message = cert.signing_message()?;
    for signature in &cert.signatures {
        if policy.signers.binary_search(&signature.signer).is_err() {
            return Err("Unknown finality signer");
        }
        let vk = VerifyingKey::from_bytes(&signature.signer)
            .map_err(|_| "Invalid finality signer key")?;
        vk.verify_strict(&message, &Signature::from_bytes(&signature.sig))
            .map_err(|_| "Bad finality signature")?;
    }
    if cert.signatures.len() < policy.threshold as usize {
        return Err("Finality threshold not met");
    }
    Ok(())
}

/// Validate an opted-in stewarded-pilot threshold finality certificate.
///
/// This certifies a checkpoint root/sequence under an explicit steward set and
/// version. It is **not** global Freenet consensus; offline quorum and rollback
/// limitations apply.
pub fn verify_finality_certificate(
    policy: &FinalityPolicy,
    cert: &FinalityCertificate,
    expected_root: [u8; 32],
    expected_seq_to: u64,
) -> Result<(), &'static str> {
    validate_cert_against_policy(policy, cert)?;
    if cert.checkpoint_root != expected_root || cert.seq_to != expected_seq_to {
        return Err("Finality certificate binding mismatch");
    }
    Ok(())
}

/// Pure, bounded check that no certificate/signer in the provided set
/// double-signs a conflicting root for the same epoch and sequence, and that no
/// two certificates at the same sequence claim different roots. Conflicting
/// certificates must halt settlement until resolved; none are pruned here.
pub fn check_no_double_signing(
    policy: &FinalityPolicy,
    certificates: &[FinalityCertificate],
) -> Result<(), &'static str> {
    policy.validate()?;
    let mut cert_roots: BTreeMap<u64, [u8; 32]> = BTreeMap::new();
    let mut signer_roots: BTreeMap<(u64, [u8; 32]), [u8; 32]> = BTreeMap::new();
    for cert in certificates {
        validate_cert_against_policy(policy, cert)?;
        for signature in &cert.signatures {
            let key = (cert.seq_to, signature.signer);
            match signer_roots.get(&key) {
                Some(root) if *root != cert.checkpoint_root => {
                    return Err("Double signing detected")
                }
                _ => {
                    signer_roots.insert(key, cert.checkpoint_root);
                }
            }
        }
        match cert_roots.get(&cert.seq_to) {
            Some(root) if *root != cert.checkpoint_root => {
                return Err("Conflicting finality certificates")
            }
            _ => {
                cert_roots.insert(cert.seq_to, cert.checkpoint_root);
            }
        }
    }
    Ok(())
}
