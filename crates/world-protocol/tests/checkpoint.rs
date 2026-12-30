use ed25519_dalek::{Signer, SigningKey};
use freeworld_world_game::game::Action;
use freeworld_world_game::{project, state_packets, Log, Packet};
use freeworld_world_protocol::checkpoint::*;

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{:02x}", b));
    }
    out
}

fn domain() -> String {
    "freeworld/v1/ws1-0101010101010101-e1".to_string()
}

fn signed(domain: &str, seed: u8, x: i32, z: i32) -> Packet {
    let key = SigningKey::from_bytes(&[seed; 32]);
    let pk = hex(&key.verifying_key().to_bytes());
    let m = serde_json::to_string(&(domain, pk, "haven", "root", Action::Gather(x, z))).unwrap();
    let s = hex(&key.sign(m.as_bytes()).to_bytes());
    Packet { m, s }
}

fn project_packets(domain: &str, packets: &[Packet]) -> Vec<u8> {
    let mut log = Log::default();
    log.append(domain, packets.to_vec(), true).unwrap();
    project(&log, domain).unwrap()
}

fn setup_prefix(count: usize) -> (String, Vec<Packet>, Vec<u8>, Vec<ArchiveSegment>) {
    let domain = domain();
    let packets: Vec<Packet> = (0..count)
        .map(|i| signed(&domain, (10 + i) as u8, (i as i32) * 3 + 1, 7))
        .collect();
    let state = project_packets(&domain, &packets);
    let ordered = state_packets(&state).unwrap();
    let segments = build_archive_segments(
        &domain,
        1,
        0,
        &ordered,
        b"[]",
        &SegmentLimits::default(),
    )
    .unwrap();
    (domain, ordered, state, segments)
}

fn packet_with_id_above(domain: &str, seed: u8, min_id: &str) -> Packet {
    for x in 0..50_000 {
        let packet = signed(domain, seed, x, 5);
        if packet.id().as_str() > min_id {
            return packet;
        }
    }
    panic!("no packet id above threshold");
}

fn packet_with_id_below(domain: &str, seed: u8, max_id: &str) -> Packet {
    for x in 0..50_000 {
        let packet = signed(domain, seed, x, 6);
        if packet.id().as_str() < max_id {
            return packet;
        }
    }
    panic!("no packet id below threshold");
}

#[test]
fn segmentation_is_deterministic_and_respects_limits() {
    let domain = domain();
    let packets: Vec<Packet> = (0..10)
        .map(|i| signed(&domain, (20 + i) as u8, i as i32 + 1, 3))
        .collect();
    let state = project_packets(&domain, &packets);
    let ordered = state_packets(&state).unwrap();
    let limits = SegmentLimits::new(4, 100_000).unwrap();
    let first = build_archive_segments(&domain, 1, 0, &ordered, b"[]", &limits).unwrap();
    let second = build_archive_segments(&domain, 1, 0, &ordered, b"[]", &limits).unwrap();
    assert_eq!(first, second);
    assert_eq!(first.len(), 3);
    assert_eq!(first[0].event_count, 4);
    assert_eq!(first[1].event_count, 4);
    assert_eq!(first[2].event_count, 2);
    assert_eq!((first[0].seq_from, first[0].seq_to), (0, 3));
    assert_eq!((first[1].seq_from, first[1].seq_to), (4, 7));
    assert_eq!((first[2].seq_from, first[2].seq_to), (8, 9));
    assert_eq!(first[0].prev_segment_hash, ZERO_HASH);
    assert_eq!(first[1].prev_segment_hash, first[0].segment_id);
    assert_eq!(first[2].prev_segment_hash, first[1].segment_id);
    validate_chain(&first, &domain, 1, &limits).unwrap();
    for segment in &first {
        assert_ne!(segment.segment_id, ZERO_HASH);
        let decoded = ArchiveSegment::decode(&segment.encode().unwrap()).unwrap();
        assert_eq!(&decoded, segment);
        segment.validate(&limits).unwrap();
    }
    assert_eq!(
        first.last().unwrap().state_root_after,
        state_root_from_bytes(&state)
    );
    // 10 events > 9 bytes is still 3 segments by count; byte limit also splits.
    let byte_limits = SegmentLimits::new(100, 2 * estimate_serialized_event_bytes(&ordered[0])).unwrap();
    let by_bytes = build_archive_segments(&domain, 1, 0, &ordered, b"[]", &byte_limits).unwrap();
    assert!(by_bytes.len() >= 5);
    for segment in &by_bytes {
        assert!(segment.event_bytes_len as usize <= byte_limits.max_bytes);
        assert!(segment.event_count as usize <= byte_limits.max_events);
    }
    assert_eq!(
        by_bytes.iter().map(|s| s.event_count as usize).sum::<usize>(),
        ordered.len()
    );
}

#[test]
fn segment_build_rejects_empty_oversize_and_bad_packets() {
    let domain = domain();
    let packet = signed(&domain, 1, 2, 3);
    let root = [0u8; 32];
    let limits = SegmentLimits::default();
    assert!(build_segment(&domain, 1, ZERO_HASH, 0, &[], root, &limits).is_err());
    let tiny = SegmentLimits::new(10, estimate_serialized_event_bytes(&packet) - 1).unwrap();
    assert!(build_segment(&domain, 1, ZERO_HASH, 0, &[packet.clone()], root, &tiny).is_err());
    let too_many = SegmentLimits::new(0, 1024);
    assert!(too_many.is_err());
    let max_one = SegmentLimits::new(1, 1024).unwrap();
    assert!(build_segment(
        &domain,
        1,
        ZERO_HASH,
        0,
        &[packet.clone(), packet.clone()],
        root,
        &max_one
    )
    .is_err());
    // Wrong domain and bad signature.
    let wrong_domain = signed("freeworld/v1/ws1-0202020202020202-e1", 2, 2, 3);
    assert!(build_segment(&domain, 1, ZERO_HASH, 0, &[wrong_domain], root, &limits).is_err());
    let mut bad_sig = packet.clone();
    bad_sig.s = "00".repeat(64);
    assert!(build_segment(&domain, 1, ZERO_HASH, 0, &[bad_sig], root, &limits).is_err());
    // Sequence edge: single event at u64::MAX is valid; two overflow.
    let at_max = build_segment(&domain, 1, ZERO_HASH, u64::MAX, &[packet.clone()], root, &limits).unwrap();
    assert_eq!((at_max.seq_from, at_max.seq_to), (u64::MAX, u64::MAX));
    assert_eq!(ArchiveSegment::decode(&at_max.encode().unwrap()).unwrap(), at_max);
    assert!(build_segment(
        &domain,
        1,
        ZERO_HASH,
        u64::MAX,
        &[packet.clone(), packet],
        root,
        &limits
    )
    .is_err());
}

#[test]
fn decode_rejects_tampering_and_noncanonical_bytes() {
    let domain = domain();
    let packet = signed(&domain, 3, 4, 5);
    let root = [9u8; 32];
    let segment = build_segment(
        &domain,
        1,
        ZERO_HASH,
        0,
        &[packet],
        root,
        &SegmentLimits::default(),
    )
    .unwrap();
    let encoded = segment.encode().unwrap();
    // Flip a byte inside the body (state root).
    let mut tampered = encoded.clone();
    let body_pos = encoded.len() - 32 - 5;
    tampered[body_pos] ^= 1;
    assert!(ArchiveSegment::decode(&tampered).is_err());
    // Trailing / truncated bytes.
    let mut extra = encoded.clone();
    extra.push(0);
    assert!(ArchiveSegment::decode(&extra).is_err());
    assert!(ArchiveSegment::decode(&encoded[..encoded.len() - 1]).is_err());
    assert!(ArchiveSegment::decode(b"FWAS1").is_err());
    // Direct struct tamper without updating content address.
    let mut bad = segment.clone();
    bad.state_root_after[0] ^= 1;
    assert!(bad.validate(&SegmentLimits::default()).is_err());
    // Oversized declared event count is rejected before allocation.
    let domain_len = domain.len();
    let count_off = 5 + 2 + 2 + domain_len + 4 + 32 + 8 + 8;
    let mut huge_count = encoded.clone();
    huge_count[count_off..count_off + 4].copy_from_slice(&0xffff_ffffu32.to_be_bytes());
    assert!(ArchiveSegment::decode(&huge_count).is_err());
    // Noncanonical domain (empty) rejected.
    assert!(ArchiveSegment::decode(b"FWAS1\0\0\0\0").is_err());
}

#[test]
fn chain_validation_rejects_tamper_gaps_duplicates_and_limits() {
    let domain = domain();
    let limits = SegmentLimits::new(2, 100_000).unwrap();
    let packets: Vec<Packet> = (0..4)
        .map(|i| signed(&domain, (30 + i) as u8, i as i32 + 1, 9))
        .collect();
    let state = project_packets(&domain, &packets);
    let ordered = state_packets(&state).unwrap();
    let chain = build_archive_segments(&domain, 1, 0, &ordered, b"[]", &limits).unwrap();
    assert_eq!(chain.len(), 2);
    validate_chain(&chain, &domain, 1, &limits).unwrap();

    // Duplicate segment.
    let mut dup = chain.clone();
    dup.push(chain[1].clone());
    assert!(validate_chain(&dup, &domain, 1, &limits).is_err());
    // Out-of-order swap.
    let swapped = vec![chain[1].clone(), chain[0].clone()];
    assert!(validate_chain(&swapped, &domain, 1, &limits).is_err());
    // Tampered segment hash.
    let mut tampered = chain.clone();
    tampered[0].prev_segment_hash[0] = 1;
    assert!(validate_chain(&tampered, &domain, 1, &limits).is_err());
    // Domain / epoch mismatch.
    assert!(validate_chain(&chain, "freeworld/v1/ws1-ffffffffffffffff-e1", 1, &limits).is_err());
    assert!(validate_chain(&chain, &domain, 2, &limits).is_err());
    // Oversized under a tighter limit.
    let tight = SegmentLimits::new(1, 100_000).unwrap();
    assert!(validate_chain(&chain, &domain, 1, &tight).is_err());

    // Wrong prev hash (recomputed content address) breaks continuity.
    let wrong_prev = build_segment(
        &domain,
        1,
        [7u8; 32],
        chain[1].seq_from,
        &ordered[2..4],
        chain[1].state_root_after,
        &limits,
    )
    .unwrap();
    assert!(validate_chain(&[chain[0].clone(), wrong_prev], &domain, 1, &limits).is_err());

    // Sequence gap (recomputed content address) breaks continuity of seq.
    let gap = build_segment(
        &domain,
        1,
        chain[0].segment_id,
        5,
        &ordered[2..4],
        chain[1].state_root_after,
        &limits,
    )
    .unwrap();
    assert!(validate_chain(&[chain[0].clone(), gap], &domain, 1, &limits).is_err());

    // Segment at u64::MAX followed by another segment overflows the sequence.
    let at_max = build_segment(
        &domain,
        1,
        ZERO_HASH,
        u64::MAX,
        &[ordered[0].clone()],
        [0u8; 32],
        &limits,
    )
    .unwrap();
    let after_max = build_segment(
        &domain,
        1,
        at_max.segment_id,
        0,
        &[ordered[1].clone()],
        [0u8; 32],
        &limits,
    )
    .unwrap();
    assert!(validate_chain(&[at_max, after_max], &domain, 1, &limits).is_err());
}

#[test]
fn event_verification_detects_tampering_and_duplicates() {
    let domain = domain();
    let a = signed(&domain, 41, 1, 1);
    let b = signed(&domain, 42, 2, 2);
    let limits = SegmentLimits::default();
    let segment = build_segment(
        &domain,
        1,
        ZERO_HASH,
        0,
        &[a.clone(), b.clone()],
        [1u8; 32],
        &limits,
    )
    .unwrap();
    segment.verify_segment_events(&[a.clone(), b.clone()]).unwrap();
    // Missing, extra, duplicate and swapped events.
    assert!(segment.verify_segment_events(&[a.clone()]).is_err());
    assert!(segment.verify_segment_events(&[a.clone(), b.clone(), a.clone()]).is_err());
    assert!(segment.verify_segment_events(&[b.clone(), a.clone()]).is_err());
    let mut bad = b.clone();
    bad.s = "ff".repeat(64);
    assert!(segment.verify_segment_events(&[a, bad]).is_err());
}

#[test]
fn plan_replay_extends_tail_and_reuses_checkpoint() {
    let (domain, ordered, state, prefix) = setup_prefix(5);
    let last_id = ordered.last().unwrap().id();
    let tail_a = packet_with_id_above(&domain, 77, &last_id);
    let tail_b = packet_with_id_above(&domain, 78, &tail_a.id());
    assert!(tail_a.id() > last_id);
    assert!(tail_b.id() > tail_a.id());
    // Pass the new packets out of order; projection canonicalizes deterministically.
    let new_packets = vec![tail_b.clone(), tail_a.clone()];
    let decision = plan_replay(
        &domain,
        1,
        &state,
        &prefix,
        &new_packets,
        &ReplayLimits::default(),
    )
    .unwrap();
    let ReplayDecision::TailExtension(ext) = decision else {
        panic!("expected tail extension, got {:?}", decision);
    };
    let mut all_log = Log::default();
    all_log.append(&domain, ordered.clone(), true).unwrap();
    all_log.append(&domain, new_packets.clone(), true).unwrap();
    let expected_state = project(&all_log, &domain).unwrap();
    assert_eq!(ext.projected_state, expected_state);
    assert_eq!(
        ext.projected_state_root,
        state_root_from_bytes(&expected_state)
    );
    assert_eq!(ext.projected_seq_to, 6);
    assert_eq!(ext.next_seq, Some(7));
    assert!(!ext.new_segments.is_empty());
    let mut full_chain = prefix.clone();
    full_chain.extend(ext.new_segments.iter().cloned());
    validate_chain(&full_chain, &domain, 1, &SegmentLimits::default()).unwrap();
    assert_eq!(
        ext.new_segments.last().unwrap().state_root_after,
        ext.projected_state_root
    );
    assert_eq!(full_chain.len(), prefix.len() + ext.new_segments.len());
    let projected_tail = state_packets(&expected_state).unwrap();
    let mut tail_index = 5;
    for segment in &ext.new_segments {
        let slice = &projected_tail[tail_index..tail_index + segment.event_count as usize];
        segment.verify_segment_events(slice).unwrap();
        tail_index += segment.event_count as usize;
        assert!(segment.seq_from >= 5);
    }
    assert_eq!(tail_index, projected_tail.len());
    assert_eq!(ext.metrics.prefix_segments, prefix.len());
    assert_eq!(ext.metrics.prefix_events, 5);
    assert_eq!(ext.metrics.packets_read, 7);
    assert_eq!(ext.metrics.new_events, 2);
    assert_eq!(ext.metrics.new_segments, ext.new_segments.len());
    assert_eq!(ext.metrics.events_written_bytes, estimate_serialized_events_bytes(&projected_tail[5..]));
    assert_eq!(
        ext.metrics.events_read_bytes,
        estimate_serialized_events_bytes(&ordered) + estimate_serialized_events_bytes(&new_packets)
    );
    assert_eq!(
        ext.metrics.summary_bytes,
        encode_chain_summary(&full_chain).unwrap().len()
    );
    assert_eq!(ext.metrics.projected_state_bytes, expected_state.len());
    assert_eq!(
        ext.metrics.segments_written_bytes,
        ext.new_segments
            .iter()
            .map(|s| s.encode().unwrap().len())
            .sum::<usize>()
    );

    // Idempotent duplicate of an existing event produces no new segments.
    let dup_decision = plan_replay(
        &domain,
        1,
        &state,
        &prefix,
        &[ordered[0].clone()],
        &ReplayLimits::default(),
    )
    .unwrap();
    let ReplayDecision::TailExtension(dup) = dup_decision else {
        panic!("expected idempotent tail extension");
    };
    assert!(dup.new_segments.is_empty());
    assert_eq!(dup.projected_state, state);
    assert_eq!(dup.metrics.new_events, 0);
    assert_eq!(dup.projected_seq_to, 4);
    assert_eq!(dup.next_seq, Some(5));
}

#[test]
fn plan_replay_late_branch_and_bad_checkpoints_are_explicit() {
    let (domain, ordered, state, prefix) = setup_prefix(5);
    let last_id = ordered.last().unwrap().id();
    // A packet whose canonical id sorts inside the checkpointed prefix is a late branch.
    let late = packet_with_id_below(&domain, 88, &last_id);
    let decision = plan_replay(
        &domain,
        1,
        &state,
        &prefix,
        &[late],
        &ReplayLimits::default(),
    )
    .unwrap();
    assert_eq!(
        decision,
        ReplayDecision::NeedsFullReplay {
            reason: "Late branch changes checkpoint prefix"
        }
    );

    // Empty prefix cannot be reused.
    let empty = plan_replay(
        &domain,
        1,
        &state,
        &[],
        &[],
        &ReplayLimits::default(),
    )
    .unwrap();
    assert!(matches!(empty, ReplayDecision::NeedsFullReplay { .. }));

    // Valid chain whose saved state no longer matches -> full replay, not trust.
    let wrong_state = project_packets(
        &domain,
        &[signed(&domain, 55, 1234, 1234)],
    );
    let mismatch = plan_replay(
        &domain,
        1,
        &wrong_state,
        &prefix,
        &[],
        &ReplayLimits::default(),
    )
    .unwrap();
    assert!(matches!(mismatch, ReplayDecision::NeedsFullReplay { .. }));
    let malformed = plan_replay(
        &domain,
        1,
        b"not json",
        &prefix,
        &[],
        &ReplayLimits::default(),
    )
    .unwrap();
    assert!(matches!(malformed, ReplayDecision::NeedsFullReplay { .. }));

    // Tampered chain evidence -> InvalidCheckpoint.
    let mut tampered = prefix.clone();
    tampered[0].state_root_after[0] ^= 1;
    let invalid = plan_replay(
        &domain,
        1,
        &state,
        &tampered,
        &[],
        &ReplayLimits::default(),
    )
    .unwrap();
    assert!(matches!(invalid, ReplayDecision::InvalidCheckpoint { .. }));
    let wrong_epoch = plan_replay(
        &domain,
        2,
        &state,
        &prefix,
        &[],
        &ReplayLimits::default(),
    )
    .unwrap();
    assert!(matches!(wrong_epoch, ReplayDecision::InvalidCheckpoint { .. }));

    // Bounds are explicit full-replay decisions too.
    let mut limits = ReplayLimits::default();
    limits.max_replay_events = 4;
    let bounded = plan_replay(&domain, 1, &state, &prefix, &[], &limits).unwrap();
    assert!(matches!(bounded, ReplayDecision::NeedsFullReplay { .. }));
    let mut limits = ReplayLimits::default();
    limits.max_state_bytes = 8;
    let bounded = plan_replay(&domain, 1, &state, &prefix, &[], &limits).unwrap();
    assert!(matches!(bounded, ReplayDecision::NeedsFullReplay { .. }));
    let mut limits = ReplayLimits::default();
    limits.segments = SegmentLimits::new(1, 100_000).unwrap();
    let oversized = plan_replay(&domain, 1, &state, &prefix, &[], &limits).unwrap();
    assert!(matches!(oversized, ReplayDecision::InvalidCheckpoint { .. }));
}

#[test]
fn open_union_relation_retains_conflicting_branches() {
    let (domain, ordered, _, prefix) = setup_prefix(2);
    let limits = SegmentLimits::default();
    let seq = prefix.last().unwrap().seq_to + 1;
    let prev = prefix.last().unwrap().segment_id;
    let branch_a_packet = signed(&domain, 91, 100, 1);
    let branch_b_packet = signed(&domain, 92, 200, 1);
    let root_from = |extra: &Packet| {
        let mut packets = ordered.clone();
        packets.push(extra.clone());
        state_root_from_bytes(&project_packets(&domain, &packets))
    };
    let seg_a = build_segment(
        &domain,
        1,
        prev,
        seq,
        &[branch_a_packet.clone()],
        root_from(&branch_a_packet),
        &limits,
    )
    .unwrap();
    let seg_b = build_segment(
        &domain,
        1,
        prev,
        seq,
        &[branch_b_packet.clone()],
        root_from(&branch_b_packet),
        &limits,
    )
    .unwrap();
    assert_ne!(seg_a.segment_id, seg_b.segment_id);
    let left = [prefix.clone(), vec![seg_a.clone()]].concat();
    let right = [prefix.clone(), vec![seg_b.clone()]].concat();
    validate_chain(&left, &domain, 1, &limits).unwrap();
    validate_chain(&right, &domain, 1, &limits).unwrap();
    match relate_chains(&left, &right, &limits).unwrap() {
        ChainRelation::Diverged {
            common_segments,
            left_tail,
            right_tail,
        } => {
            assert_eq!(common_segments, prefix.len());
            assert_eq!(left_tail, vec![seg_a.clone()]);
            assert_eq!(right_tail, vec![seg_b.clone()]);
        }
        other => panic!("expected diverged branches, got {:?}", other),
    }
    assert_eq!(
        relate_chains(&prefix, &left, &limits).unwrap(),
        ChainRelation::RightExtendsLeft {
            common_segments: prefix.len()
        }
    );
    assert_eq!(
        relate_chains(&left, &prefix, &limits).unwrap(),
        ChainRelation::LeftExtendsRight {
            common_segments: prefix.len()
        }
    );
    assert_eq!(
        relate_chains(&left, &left, &limits).unwrap(),
        ChainRelation::Equal
    );
}

#[test]
fn summary_round_trip_and_strict_decode() {
    let (domain, ordered, _state, _) = setup_prefix(6);
    let split_limits = SegmentLimits::new(3, 100_000).unwrap();
    let prefix =
        build_archive_segments(&domain, 1, 0, &ordered, b"[]", &split_limits).unwrap();
    assert_eq!(prefix.len(), 2);
    let summary = CheckpointSummary::from_chain(&prefix).unwrap();
    let encoded = summary.encode().unwrap();
    assert_eq!(CheckpointSummary::decode(&encoded).unwrap(), summary);
    assert_eq!(encode_chain_summary(&prefix).unwrap(), encoded);
    assert_eq!(summary.head_segment_id, prefix.last().unwrap().segment_id);
    assert_eq!(summary.segments.len(), prefix.len());
    let mut tampered = encoded.clone();
    tampered[0] ^= 1;
    assert!(CheckpointSummary::decode(&tampered).is_err());
    // Mutating the head segment id breaks the summary head binding.
    let head_offset = 5 + 2 + 2 + summary.domain.len() + 4;
    let mut tampered_head = encoded.clone();
    tampered_head[head_offset] ^= 1;
    assert!(CheckpointSummary::decode(&tampered_head).is_err());
    let mut extra = encoded.clone();
    extra.push(1);
    assert!(CheckpointSummary::decode(&extra).is_err());
    assert!(CheckpointSummary::from_chain(&[]).is_err());
    // Summary from wrong chain with mismatched domain/epoch is rejected.
    let mut mixed = prefix.clone();
    mixed[1].checkpoint.epoch = 9;
    assert!(CheckpointSummary::from_chain(&mixed).is_err());
}

#[test]
fn storage_budget_boundaries_and_estimators() {
    let budget = StorageBudget::default();
    budget.validate().unwrap();
    let usable = budget.usable_state_bytes().unwrap();
    assert_eq!(usable, BUDGET_HARD_STATE_BYTES - BUDGET_RECOVERY_RESERVE_BYTES);

    let ok = assess_storage_update(&budget, 0, budget.max_update_bytes).unwrap();
    assert_eq!(ok.level, BudgetLevel::Ok);
    let at_target = assess_storage_update(&budget, budget.target_state_bytes, 0).unwrap();
    assert_eq!(at_target.level, BudgetLevel::Ok);
    let over_target = assess_storage_update(&budget, budget.target_state_bytes + 1, 0).unwrap();
    assert_eq!(over_target.level, BudgetLevel::Warning);
    assert_eq!(
        over_target.usable_headroom_bytes,
        usable - budget.target_state_bytes - 1
    );
    let at_usable = assess_storage_update(&budget, usable, 0).unwrap();
    assert_eq!(at_usable.level, BudgetLevel::Warning);
    assert_eq!(at_usable.usable_headroom_bytes, 0);
    let over_usable = assess_storage_update(&budget, usable + 1, 0).unwrap();
    assert_eq!(over_usable.level, BudgetLevel::Rejected);
    let update_cap = assess_storage_update(&budget, 0, budget.max_update_bytes + 1).unwrap();
    assert_eq!(update_cap.level, BudgetLevel::Rejected);
    assert!(assess_storage_update(&budget, usize::MAX, 1).is_err());

    let mut bad = budget;
    bad.recovery_reserve_bytes = bad.hard_state_bytes;
    assert!(bad.validate().is_err());
    let mut bad = budget;
    bad.target_state_bytes = usable + 1;
    assert!(bad.validate().is_err());
    let mut bad = budget;
    bad.max_summary_bytes = 0;
    assert!(bad.validate().is_err());

    let quarter_guard = budget.max_summary_bytes - budget.max_summary_bytes / 4;
    assert_eq!(
        assess_summary_bytes(&budget, quarter_guard).unwrap(),
        BudgetLevel::Ok
    );
    assert_eq!(
        assess_summary_bytes(&budget, quarter_guard + 1).unwrap(),
        BudgetLevel::Warning
    );
    assert_eq!(
        assess_summary_bytes(&budget, budget.max_summary_bytes).unwrap(),
        BudgetLevel::Warning
    );
    assert_eq!(
        assess_summary_bytes(&budget, budget.max_summary_bytes + 1).unwrap(),
        BudgetLevel::Rejected
    );

    let packet = signed(&domain(), 5, 1, 2);
    assert_eq!(
        estimate_serialized_event_bytes(&packet),
        serde_json::to_vec(&packet).unwrap().len()
    );
    assert_eq!(
        estimate_serialized_events_bytes(&[packet.clone(), packet.clone()]),
        estimate_serialized_event_bytes(&packet) * 2
    );
    let segment = build_segment(
        &domain(),
        1,
        ZERO_HASH,
        0,
        &[packet],
        [0u8; 32],
        &SegmentLimits::default(),
    )
    .unwrap();
    assert_eq!(
        estimate_segment_encoded_bytes(&segment).unwrap(),
        segment.encode().unwrap().len()
    );
    assert!(segment.event_bytes_len as usize <= BUDGET_MAX_UPDATE_BYTES);
}

#[test]
fn finality_certificate_threshold_and_duplicate_signer_rejection() {
    let keys: Vec<SigningKey> = (0..3)
        .map(|i| SigningKey::from_bytes(&[100 + i as u8; 32]))
        .collect();
    let mut signers: Vec<[u8; 32]> = keys.iter().map(|k| k.verifying_key().to_bytes()).collect();
    signers.sort();
    let policy = FinalityPolicy {
        version: FINALITY_VERSION,
        domain: domain(),
        epoch: 1,
        signers,
        threshold: 2,
    };
    policy.validate().unwrap();
    let mut cert = FinalityCertificate {
        version: FINALITY_VERSION,
        domain: domain(),
        epoch: 1,
        checkpoint_root: [7u8; 32],
        seq_to: 42,
        signatures: vec![],
    };
    cert.sign(&keys[0]).unwrap();
    cert.sign(&keys[1]).unwrap();
    verify_finality_certificate(&policy, &cert, [7u8; 32], 42).unwrap();
    let encoded = cert.encode().unwrap();
    let decoded = FinalityCertificate::decode(&encoded).unwrap();
    assert_eq!(decoded, cert);
    verify_finality_certificate(&policy, &decoded, [7u8; 32], 42).unwrap();
    // Wrong binding/root/sequence/version.
    assert!(verify_finality_certificate(&policy, &cert, [8u8; 32], 42).is_err());
    assert!(verify_finality_certificate(&policy, &cert, [7u8; 32], 43).is_err());
    let mut bad_version = policy.clone();
    bad_version.version = 2;
    assert!(bad_version.validate().is_err());
    let mut bad_policy = policy.clone();
    bad_policy.signers.reverse();
    assert!(bad_policy.validate().is_err());
    let mut bad_threshold = policy.clone();
    bad_threshold.threshold = 0;
    assert!(bad_threshold.validate().is_err());
    let mut bad_threshold = policy.clone();
    bad_threshold.threshold = 4;
    assert!(bad_threshold.validate().is_err());

    // Duplicate signer cannot be added through sign(), and raw duplicates fail verify.
    assert_eq!(
        cert.sign(&keys[0]).unwrap_err(),
        "Duplicate finality signer"
    );
    let mut raw_dup = cert.clone();
    raw_dup.signatures.push(raw_dup.signatures[0].clone());
    raw_dup.signatures.sort_by(|a, b| a.signer.cmp(&b.signer));
    assert!(verify_finality_certificate(&policy, &raw_dup, [7u8; 32], 42).is_err());
    assert!(raw_dup.encode().is_err());

    // Threshold not met.
    let mut one = FinalityCertificate {
        version: FINALITY_VERSION,
        domain: domain(),
        epoch: 1,
        checkpoint_root: [7u8; 32],
        seq_to: 42,
        signatures: vec![],
    };
    one.sign(&keys[0]).unwrap();
    assert_eq!(
        verify_finality_certificate(&policy, &one, [7u8; 32], 42).unwrap_err(),
        "Finality threshold not met"
    );

    // Unknown signer.
    let outsider = SigningKey::from_bytes(&[200u8; 32]);
    let mut unknown = FinalityCertificate {
        version: FINALITY_VERSION,
        domain: domain(),
        epoch: 1,
        checkpoint_root: [7u8; 32],
        seq_to: 42,
        signatures: vec![],
    };
    unknown.sign(&outsider).unwrap();
    unknown.sign(&keys[0]).unwrap();
    assert_eq!(
        verify_finality_certificate(&policy, &unknown, [7u8; 32], 42).unwrap_err(),
        "Unknown finality signer"
    );

    // Tampered header fails strict decode; tampered signature fails verification.
    let mut bad_magic = encoded.clone();
    bad_magic[0] ^= 1;
    assert!(FinalityCertificate::decode(&bad_magic).is_err());
    let mut tampered_sig = encoded.clone();
    let last = tampered_sig.len() - 1;
    tampered_sig[last] ^= 1;
    let decoded_sig = FinalityCertificate::decode(&tampered_sig).unwrap();
    assert!(verify_finality_certificate(&policy, &decoded_sig, [7u8; 32], 42).is_err());
    let mut extra = encoded.clone();
    extra.push(0);
    assert!(FinalityCertificate::decode(&extra).is_err());

    // No double-signing / conflicting certificate detection.
    let make = |root: [u8; 32], seq_to: u64, sign_keys: &[&SigningKey]| {
        let mut c = FinalityCertificate {
            version: FINALITY_VERSION,
            domain: domain(),
            epoch: 1,
            checkpoint_root: root,
            seq_to,
            signatures: vec![],
        };
        for key in sign_keys {
            c.sign(key).unwrap();
        }
        c
    };
    let cert_a = make([7u8; 32], 42, &[&keys[0], &keys[1]]);
    let cert_next = make([8u8; 32], 43, &[&keys[1], &keys[2]]);
    check_no_double_signing(&policy, &[cert_a.clone(), cert_next]).unwrap();
    let cert_conflict_shared = make([9u8; 32], 42, &[&keys[1], &keys[2]]);
    assert_eq!(
        check_no_double_signing(&policy, &[cert_a.clone(), cert_conflict_shared]).unwrap_err(),
        "Double signing detected"
    );
    // Four stewards allow disjoint conflicting thresholds (2-of-4).
    let keys4: Vec<SigningKey> = (0..4)
        .map(|i| SigningKey::from_bytes(&[150 + i as u8; 32]))
        .collect();
    let mut signers4: Vec<[u8; 32]> =
        keys4.iter().map(|k| k.verifying_key().to_bytes()).collect();
    signers4.sort();
    let policy4 = FinalityPolicy {
        version: FINALITY_VERSION,
        domain: domain(),
        epoch: 1,
        signers: signers4,
        threshold: 2,
    };
    let make4 = |root: [u8; 32], sign_keys: &[&SigningKey]| {
        let mut c = FinalityCertificate {
            version: FINALITY_VERSION,
            domain: domain(),
            epoch: 1,
            checkpoint_root: root,
            seq_to: 50,
            signatures: vec![],
        };
        for key in sign_keys {
            c.sign(key).unwrap();
        }
        c
    };
    let left = make4([1u8; 32], &[&keys4[0], &keys4[1]]);
    let right = make4([2u8; 32], &[&keys4[2], &keys4[3]]);
    assert_eq!(
        check_no_double_signing(&policy4, &[left, right]).unwrap_err(),
        "Conflicting finality certificates"
    );
}
