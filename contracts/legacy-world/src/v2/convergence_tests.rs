//! P03 Rust tests for FW-008..FW-010, incremental replay, cache fallback,
//! summaries/deltas, merge laws and fixed fault schedules. Checked in for
//! native/WASM-compatible builds; local Rust compilation is BLOCKED in this
//! environment (see reports/P03.md).
use super::cache::{prefix_digest, validate_checkpoint};
use super::codec::canonical_value_string;
use super::index::{
    IndexConfig, ReplayIndex, DEFAULT_CHECKPOINT_INTERVAL, DEFAULT_MAX_CHECKPOINTS,
};
use super::sync::{
    apply_sync_update, compute_delta, contract_apply_update, contract_get_state_delta,
    contract_summarize_state, decode_contract_state, decode_delta, decode_summary, delta_packets,
    durable_root, encode_contract_state, encode_summary, merge_packet_sets, normalize_packets,
    SyncUpdate, DELTA_MODE_BUCKET, DELTA_MODE_FULL, MAX_SUMMARY_BYTES, SUMMARY_MODE_BUCKET,
    SUMMARY_MODE_FINGERPRINT,
};
use super::*;
use ed25519_dalek::SigningKey;

fn fixture_profile() -> Profile {
    let value: serde_json::Value =
        serde_json::from_str(include_str!("../../../../tests/fixtures/v2/profile.json")).unwrap();
    let p = &value["profile"];
    Profile::open(
        p["atlas_namespace"].as_str().unwrap(),
        p["seed"].as_u64().unwrap() as u32,
        p["yield_rate"].as_u64().unwrap() as u8,
        p["grow"].as_u64().unwrap() as u8,
        p["commons"].as_bool().unwrap(),
    )
    .unwrap()
}

fn test_profiles() -> Vec<Profile> {
    vec![
        fixture_profile(),
        Profile::new(
            "p03-stewarded-test",
            ProfileType::Stewarded,
            7351,
            1,
            2,
            false,
        )
        .unwrap(),
    ]
}

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn pk(signing: &SigningKey) -> String {
    hex::encode(signing.verifying_key().to_bytes())
}

fn sign_event(
    profile: &Profile,
    signing: &SigningKey,
    seq: u64,
    prev: Option<String>,
    basis: Option<String>,
    action: V2Action,
) -> (Packet, String) {
    let intent = Intent::new(profile, pk(signing), seq, prev, basis, "haven".into(), action);
    let encoded = encode_intent(profile, &intent).unwrap();
    let packet = sign_intent(profile, signing, &intent).unwrap();
    (packet, encoded.id)
}

fn packets_of(events: &[(Packet, String)]) -> Vec<Packet> {
    events.iter().map(|(packet, _)| packet.clone()).collect()
}

fn assert_matches_reference(
    index: &ReplayIndex,
    profile: &Profile,
    packets: &[Packet],
    label: &str,
) {
    let report = reference_replay(profile, packets).unwrap();
    let expected_roots = state_roots(profile, &report.state).unwrap();
    assert_eq!(index.roots().unwrap(), expected_roots, "{label}: roots");
    assert_eq!(index.state().order, report.state.order, "{label}: order");
    assert_eq!(
        index.state().records.len(),
        report.state.records.len(),
        "{label}: record count"
    );
    for (id, outcome) in &report.state.records {
        assert_eq!(
            index.state().records.get(id),
            Some(outcome),
            "{label}: outcome {id}"
        );
    }
    let index_game =
        canonical_value_string(&serde_json::to_value(&index.state().game).unwrap()).unwrap();
    let ref_game =
        canonical_value_string(&serde_json::to_value(&report.state.game).unwrap()).unwrap();
    assert_eq!(index_game, ref_game, "{label}: game");
}

fn small_config() -> IndexConfig {
    IndexConfig {
        checkpoint_interval: 2,
        max_checkpoints: 8,
        signature_cache_entries: 64,
    }
}

#[test]
fn fw008_late_earlier_branch_invalidates_cache_and_matches_full_replay() {
    for profile in test_profiles() {
        let mut events: Vec<(Packet, String)> = Vec::new();
        for i in 0u8..10 {
            let author = key(20 + i);
            events.push(sign_event(
                &profile,
                &author,
                1,
                None,
                None,
                V2Action::Name {
                    text: format!("Scout{i}"),
                },
            ));
        }
        events.sort_by(|a, b| a.1.cmp(&b.1));
        let late = events.remove(0);
        let initial = packets_of(&events);
        let mut index = ReplayIndex::new(&profile, small_config()).unwrap();
        let first = index.ingest(&initial).unwrap();
        assert!(!index.cache.is_empty(), "checkpoint created before late branch");
        assert_matches_reference(&index, &profile, &initial, "initial");
        let second = index.ingest(&[late.0.clone()]).unwrap();
        let all = [initial.clone(), vec![late.0.clone()]].concat();
        assert_matches_reference(&index, &profile, &all, "late branch");
        assert_eq!(second.common_prefix, 0);
        assert!(!second.cache_hit);
        assert_eq!(second.used_checkpoint_length, 0);
        assert!(second.counters.cache_invalidations > 0);
        assert!(second.counters.full_reducer_calls > first.counters.full_reducer_calls);
        let reference = reference_replay(&profile, &all).unwrap();
        assert_eq!(
            index.roots().unwrap(),
            state_roots(&profile, &reference.state).unwrap()
        );
    }
}

#[test]
fn tail_extension_reuses_checkpoint_without_full_reducer() {
    for profile in test_profiles() {
        let author = key(1);
        let mut events: Vec<(Packet, String)> = Vec::new();
        let mut prev: Option<String> = None;
        for seq in 1u64..=6 {
            let event = sign_event(
                &profile,
                &author,
                seq,
                prev.clone(),
                prev.clone(),
                V2Action::Name {
                    text: format!("Tail{seq}"),
                },
            );
            prev = Some(event.1.clone());
            events.push(event);
        }
        let mut index = ReplayIndex::new(&profile, small_config()).unwrap();
        let initial = index.ingest(&packets_of(&events)).unwrap();
        assert_eq!(index.checkpoint_lengths(), vec![2, 4, 6]);
        let next = sign_event(
            &profile,
            &author,
            7,
            prev.clone(),
            prev,
            V2Action::Name {
                text: "Tail7".into(),
            },
        );
        let report = index.ingest(&[next.0.clone()]).unwrap();
        assert_eq!(report.common_prefix, 6);
        assert_eq!(report.used_checkpoint_length, 6);
        assert_eq!(report.replayed_records, 1);
        assert!(report.cache_hit);
        assert_eq!(
            report.counters.cache_hits,
            initial.counters.cache_hits + 1
        );
        assert_eq!(
            report.counters.full_reducer_calls,
            initial.counters.full_reducer_calls
        );
        let all = [packets_of(&events), vec![next.0]].concat();
        assert_matches_reference(&index, &profile, &all, "tail extension");
    }
}

#[test]
fn prefix_replay_and_restore_match_full_replay_after_every_prefix() {
    for profile in test_profiles() {
        let alice = key(1);
        let bob = key(2);
        let mut events: Vec<(Packet, String)> = Vec::new();
        let mut a_prev: Option<String> = None;
        let mut b_prev: Option<String> = None;
        for seq in 1u64..=5 {
            let ea = sign_event(
                &profile,
                &alice,
                seq,
                a_prev.clone(),
                a_prev.clone(),
                V2Action::Name {
                    text: format!("A{seq}"),
                },
            );
            a_prev = Some(ea.1.clone());
            events.push(ea);
            let eb = sign_event(
                &profile,
                &bob,
                seq,
                b_prev.clone(),
                b_prev.clone(),
                V2Action::Gather {
                    x: (seq as i32 % 3) + 1,
                    z: 7,
                },
            );
            b_prev = Some(eb.1.clone());
            events.push(eb);
        }
        let mut index = ReplayIndex::new(&profile, small_config()).unwrap();
        let mut packets: Vec<Packet> = Vec::new();
        for (i, (packet, _)) in events.iter().enumerate() {
            packets.push(packet.clone());
            index.ingest(&[packet.clone()]).unwrap();
            assert_matches_reference(&index, &profile, &packets, "prefix");
            if i % 4 == 3 {
                let mut restored = ReplayIndex::new(&profile, small_config()).unwrap();
                restored.ingest(&packets).unwrap();
                assert_matches_reference(&restored, &profile, &packets, "restore");
            }
        }
    }
}

#[test]
fn corrupted_checkpoint_and_signature_cache_fall_back_to_verified_replay() {
    for profile in test_profiles() {
        let author = key(4);
        let mut events: Vec<(Packet, String)> = Vec::new();
        let mut prev: Option<String> = None;
        for seq in 1u64..=6 {
            let event = sign_event(
                &profile,
                &author,
                seq,
                prev.clone(),
                prev.clone(),
                V2Action::Name {
                    text: format!("Cache{seq}"),
                },
            );
            prev = Some(event.1.clone());
            events.push(event);
        }
        let mut index = ReplayIndex::new(&profile, small_config()).unwrap();
        index.ingest(&packets_of(&events)).unwrap();
        {
            let entries = index.cache.entries_mut();
            let last = entries.last_mut().unwrap();
            last.checksum = "0".repeat(64);
            last.game.history.push((
                "tampered".into(),
                "x".into(),
                "haven".into(),
                "corrupt".into(),
            ));
        }
        let ext = sign_event(
            &profile,
            &author,
            7,
            prev.clone(),
            prev,
            V2Action::Name {
                text: "Cache7".into(),
            },
        );
        let report = index.ingest(&[ext.0.clone()]).unwrap();
        assert!(report.counters.cache_invalidations > 0);
        let mut all = packets_of(&events);
        all.push(ext.0.clone());
        assert_matches_reference(&index, &profile, &all, "corrupt checkpoint");
        let key = (
            profile.intent_domain(),
            ext.0.m.clone(),
            ext.0.s.clone(),
        );
        if let Some(entry) = index.sig_cache.entries_mut().get_mut(&key) {
            entry.intent.domain = "wrong/domain".into();
        }
        let again = index.ingest(&[ext.0.clone()]).unwrap();
        assert!(again.counters.signature_cache_corrupt > 0);
        assert!(again.admission_errors.is_empty());
        assert_matches_reference(&index, &profile, &all, "corrupt signature cache");
    }
}

#[test]
fn fw009_reconcile_full_delta_combined_merge_laws_and_zero_byte_equal() {
    for profile in test_profiles() {
        let alice = key(1);
        let bob = key(2);
        let cara = key(3);
        let dave = key(4);
        let e1 = sign_event(&profile, &alice, 1, None, None, V2Action::Gather { x: 0, z: 7 });
        let e2 = sign_event(
            &profile,
            &alice,
            2,
            Some(e1.1.clone()),
            Some(e1.1.clone()),
            V2Action::Craft {
                item: "plank".into(),
            },
        );
        let e3 = sign_event(&profile, &bob, 1, None, None, V2Action::Gather { x: 2, z: 7 });
        let e4 = sign_event(&profile, &cara, 1, None, None, V2Action::Gather { x: 4, z: 9 });
        let failed = sign_event(
            &profile,
            &cara,
            2,
            Some(e4.1.clone()),
            Some(e4.1.clone()),
            V2Action::Craft {
                item: "lantern".into(),
            },
        );
        let missing = sha256_hex(b"p03/missing-parent");
        let orphan = sign_event(
            &profile,
            &dave,
            2,
            Some(missing.clone()),
            Some(missing),
            V2Action::Gather { x: -3, z: 9 },
        );
        let events = [e1, e2, e3, e4, failed, orphan];
        let packets_a = packets_of(&events);
        let reference = reference_replay(&profile, &packets_a).unwrap();
        let roots_a = state_roots(&profile, &reference.state).unwrap();
        let summary_a = encode_summary(&profile, &packets_a).unwrap();
        let empty_summary = encode_summary(&profile, &[]).unwrap();
        assert!(compute_delta(&profile, &packets_a, &summary_a).unwrap().is_empty());
        let full_delta = compute_delta(&profile, &packets_a, &empty_summary).unwrap();
        assert_eq!(full_delta[33], DELTA_MODE_FULL);
        let unknown_delta = compute_delta(&profile, &packets_a, b"not-a-summary").unwrap();
        assert_eq!(unknown_delta, full_delta);
        let empty_bytes_delta = compute_delta(&profile, &packets_a, &[]).unwrap();
        assert_eq!(empty_bytes_delta, full_delta);
        let full_frame = decode_delta(&full_delta).unwrap().unwrap();
        assert_eq!(
            full_frame.packets.len(),
            normalize_packets(&packets_a).len()
        );
        let from_empty_full = apply_sync_update(&[], &SyncUpdate::Full(packets_a.clone()));
        let from_empty_delta = apply_sync_update(
            &[],
            &SyncUpdate::Delta(delta_packets(&profile, &full_delta).unwrap()),
        );
        let from_empty_combined = apply_sync_update(
            &[],
            &SyncUpdate::StateAndDelta {
                state: packets_a.clone(),
                delta: delta_packets(&profile, &full_delta).unwrap(),
            },
        );
        for packets in [&from_empty_full, &from_empty_delta, &from_empty_combined] {
            let run = reference_replay(&profile, packets.as_slice()).unwrap();
            assert_eq!(state_roots(&profile, &run.state).unwrap(), roots_a);
        }
        let equal_full = apply_sync_update(
            &packets_a,
            &SyncUpdate::Full(packets_a.clone()),
        );
        let equal_combined = apply_sync_update(
            &packets_a,
            &SyncUpdate::StateAndDelta {
                state: packets_a.clone(),
                delta: vec![],
            },
        );
        assert_eq!(equal_full, equal_combined);
        // Sparse divergence and reciprocal convergence.
        let extra = sign_event(
            &profile,
            &dave,
            1,
            None,
            None,
            V2Action::Name {
                text: "Peer".into(),
            },
        );
        let peer_packets = [
            events[0].0.clone(),
            events[1].0.clone(),
            events[2].0.clone(),
            events[5].0.clone(),
            extra.0.clone(),
        ]
        .to_vec();
        let peer_summary = encode_summary(&profile, &peer_packets).unwrap();
        let delta_to_peer = compute_delta(&profile, &packets_a, &peer_summary).unwrap();
        let delta_to_peer_packets = delta_packets(&profile, &delta_to_peer).unwrap();
        assert!(!delta_to_peer_packets.is_empty());
        assert!(delta_to_peer_packets.len() < full_frame.packets.len());
        let peer_after =
            apply_sync_update(&peer_packets, &SyncUpdate::Delta(delta_to_peer_packets));
        let union = merge_packet_sets(&packets_a, &peer_packets);
        let delta_to_a =
            compute_delta(&profile, &peer_after, &encode_summary(&profile, &packets_a).unwrap())
                .unwrap();
        let a_after = apply_sync_update(
            &packets_a,
            &SyncUpdate::Delta(delta_packets(&profile, &delta_to_a).unwrap()),
        );
        let union_ref = reference_replay(&profile, &union).unwrap();
        let union_roots = state_roots(&profile, &union_ref.state).unwrap();
        assert_eq!(
            state_roots(&profile, &reference_replay(&profile, &a_after).unwrap().state).unwrap(),
            union_roots
        );
        assert_eq!(
            state_roots(&profile, &reference_replay(&profile, &peer_after).unwrap().state).unwrap(),
            union_roots
        );
        // Four merge laws: identity, commutative, associative, idempotent.
        let empty: Vec<Packet> = vec![];
        assert_eq!(merge_packet_sets(&packets_a, &empty), merge_packet_sets(&empty, &packets_a));
        assert_eq!(
            merge_packet_sets(&packets_a, &packets_a),
            normalize_packets(&packets_a)
                .into_iter()
                .map(|(_, packet)| packet)
                .collect::<Vec<_>>()
        );
        assert_eq!(
            merge_packet_sets(&packets_a, &peer_packets),
            merge_packet_sets(&peer_packets, &packets_a)
        );
        let ab = merge_packet_sets(&packets_a, &peer_packets);
        let bc = merge_packet_sets(&peer_packets, &union);
        assert_eq!(
            merge_packet_sets(&ab, &union),
            merge_packet_sets(&packets_a, &bc)
        );
        // Orphan/rejected include durable packets and change durable root.
        let without_orphan: Vec<Packet> =
            events[..5].iter().map(|(packet, _)| packet.clone()).collect();
        assert_ne!(
            durable_root(&profile, &packets_a).unwrap(),
            durable_root(&profile, &without_orphan).unwrap()
        );
        assert_ne!(
            durable_root(&profile, &packets_a).unwrap(),
            durable_root(&profile, &[]).unwrap()
        );
        // Signature tie at envelope selection layer.
        let base = events[0].0.clone();
        let mut alt = base.clone();
        alt.s = format!("{}{}", if base.s.starts_with('0') { "1" } else { "0" }, &base.s[1..]);
        assert_ne!(
            durable_root(&profile, &[base.clone()]).unwrap(),
            durable_root(&profile, &[alt.clone()]).unwrap()
        );
        let normalized = normalize_packets(&[alt.clone(), base.clone()]);
        assert_eq!(normalized.len(), 1);
        assert_eq!(
            normalized[0].1.s,
            if base.s < alt.s { base.s.clone() } else { alt.s.clone() }
        );
        assert!(!compute_delta(
            &profile,
            &[base],
            &encode_summary(&profile, &[alt]).unwrap()
        )
        .unwrap()
        .is_empty());
        // Cross-profile summaries cannot compare equal; wrong profile requests full.
        let other = if profile.profile_type == ProfileType::Open {
            Profile::new("p03-other", ProfileType::Stewarded, 7351, 1, 2, false).unwrap()
        } else {
            fixture_profile()
        };
        assert_ne!(
            durable_root(&profile, &packets_a).unwrap(),
            durable_root(&other, &packets_a).unwrap()
        );
        let wrong = compute_delta(
            &profile,
            &packets_a,
            &encode_summary(&other, &packets_a).unwrap(),
        )
        .unwrap();
        assert_eq!(wrong[33], DELTA_MODE_FULL);
    }
}

#[test]
fn framing_bounds_missing_buckets_and_stateless_contract_seam() {
    let profile = fixture_profile();
    let alice = key(1);
    let mut events: Vec<(Packet, String)> = Vec::new();
    let mut prev: Option<String> = None;
    for seq in 1u64..=4 {
        let event = sign_event(
            &profile,
            &alice,
            seq,
            prev.clone(),
            prev,
            V2Action::Name {
                text: format!("Wire{seq}"),
            },
        );
        prev = Some(event.1.clone());
        events.push(event);
    }
    let packets = packets_of(&events);
    let tiny = encode_summary(&profile, &packets[..1]).unwrap();
    match decode_summary(&tiny).unwrap().body {
        SummaryBody::Fingerprints(_) => {}
        _ => panic!("tiny summary should use fingerprint mode"),
    }
    let summary = encode_summary(&profile, &packets).unwrap();
    assert!(summary.len() <= MAX_SUMMARY_BYTES);
    let decoded = decode_summary(&summary).unwrap();
    assert_eq!(decoded.profile_id, profile.profile_id());
    assert_eq!(decoded.root, durable_root(&profile, &packets).unwrap());
    assert!(compute_delta(&profile, &packets, &summary).unwrap().is_empty());
    for bad in [
        summary[..10].to_vec(),
        [summary.clone(), vec![0]].concat(),
        [vec![99], summary[1..].to_vec()].concat(),
        vec![1u8; MAX_SUMMARY_BYTES + 1],
    ] {
        assert!(decode_summary(&bad).is_err());
        let delta = compute_delta(&profile, &packets, &bad).unwrap();
        assert_eq!(delta[33], DELTA_MODE_FULL);
    }
    assert!(decode_delta(&[]).unwrap().is_none());
    let delta = compute_delta(&profile, &packets, &encode_summary(&profile, &[]).unwrap()).unwrap();
    assert!(decode_delta(&delta[..12]).is_err());
    assert!(decode_delta(&[delta.clone(), vec![1]].concat()).is_err());
    let empty_bucket_frame = {
        let mut frame = Vec::with_capacity(67);
        frame.push(SYNC_FORMAT_VERSION);
        frame.extend_from_slice(&profile_raw_for_test(&profile));
        frame.push(SUMMARY_MODE_BUCKET);
        frame.extend_from_slice(&decode_hex_32_for_test(&durable_root(&profile, &[]).unwrap()));
        frame.push(0);
        frame
    };
    let empty_bucket_delta =
        compute_delta(&profile, &packets, &empty_bucket_frame).unwrap();
    assert_eq!(empty_bucket_delta[33], DELTA_MODE_FULL);
    let mut partial = empty_bucket_frame.clone();
    partial.extend_from_slice(&[0, 0, 0, 0, 1]);
    partial.extend_from_slice(&[0u8; 32]);
    partial[66] = 1;
    partial[34..66].fill(0);
    let partial_delta = compute_delta(&profile, &packets, &partial).unwrap();
    assert_eq!(partial_delta[33], DELTA_MODE_BUCKET);
    assert_eq!(
        decode_delta(&partial_delta).unwrap().unwrap().packets.len(),
        packets.len()
    );
    // Stateless deterministic contract state seam.
    let state_bytes = encode_contract_state(&profile, &packets).unwrap();
    assert_eq!(
        decode_contract_state(&profile, &state_bytes).unwrap().len(),
        packets.len()
    );
    let mut reversed = packets.clone();
    reversed.reverse();
    assert_eq!(encode_contract_state(&profile, &reversed).unwrap(), state_bytes);
    assert_eq!(
        contract_summarize_state(&profile, &state_bytes).unwrap(),
        summary
    );
    let contract_delta = contract_get_state_delta(
        &profile,
        &state_bytes,
        &encode_summary(&profile, &[]).unwrap(),
    )
    .unwrap();
    assert_eq!(contract_delta[33], DELTA_MODE_FULL);
    assert!(
        contract_get_state_delta(
            &profile,
            &encode_contract_state(&profile, &[]).unwrap(),
            &summary,
        )
        .unwrap()
        .is_empty()
    );
    let combined = contract_apply_update(
        &profile,
        &encode_contract_state(&profile, &[]).unwrap(),
        &[SyncUpdate::StateAndDelta {
            state: packets,
            delta: vec![],
        }],
    )
    .unwrap();
    assert_eq!(combined, state_bytes);
    let other = Profile::new("p03-other-contract", ProfileType::Open, 7351, 1, 2, false).unwrap();
    assert_eq!(
        decode_contract_state(&other, &state_bytes),
        Err(super::sync::SyncError::BadProfileId)
    );
}

fn profile_raw_for_test(profile: &Profile) -> Vec<u8> {
    hex::decode(profile.profile_id()).unwrap()
}

fn decode_hex_32_for_test(hex_value: &str) -> Vec<u8> {
    let bytes = hex::decode(hex_value).unwrap();
    assert_eq!(bytes.len(), 32);
    bytes
}

#[test]
fn pending_rejected_tombstones_survive_and_no_blind_prefix_pruning() {
    let profile = fixture_profile();
    let alice = key(1);
    let cara = key(3);
    let base = sign_event(&profile, &alice, 1, None, None, V2Action::Gather { x: 0, z: 7 });
    let orphan = sign_event(
        &profile,
        &alice,
        2,
        Some(base.1.clone()),
        Some(base.1.clone()),
        V2Action::Craft {
            item: "plank".into(),
        },
    );
    let rejected = sign_event(
        &profile,
        &cara,
        1,
        None,
        None,
        V2Action::Craft {
            item: "lantern".into(),
        },
    );
    let config = IndexConfig {
        checkpoint_interval: 1,
        max_checkpoints: 2,
        signature_cache_entries: 64,
    };
    let mut index = ReplayIndex::new(&profile, config).unwrap();
    index.ingest(&[orphan.0.clone()]).unwrap();
    assert_eq!(
        index.state().records.get(&orphan.1),
        Some(&Outcome::Pending(vec![base.1.clone()]))
    );
    index.ingest(&[rejected.0.clone()]).unwrap();
    assert_eq!(
        index.state().records.get(&rejected.1),
        Some(&Outcome::Rejected(RejectCode::RuleDenied))
    );
    let before = index.ingest(&[base.0.clone()]).unwrap();
    assert_eq!(index.state().order.len(), 3);
    assert_eq!(index.state().packets.len(), 3);
    assert_eq!(
        index.state().records.get(&orphan.1).cloned().map(|o| matches!(o, Outcome::Applied(_))),
        Some(true)
    );
    assert!(matches!(
        index.state().records.get(&rejected.1),
        Some(Outcome::Rejected(RejectCode::RuleDenied))
    ));
    assert!(before
        .changes
        .iter()
        .any(|change| matches!(change, Change::OutcomeChanged { id, .. } if id == &orphan.1)));
    let all = vec![base.0.clone(), orphan.0, rejected.0];
    assert_matches_reference(&index, &profile, &all, "durability");
    let summary = encode_summary(&profile, &all).unwrap();
    let delta = compute_delta(&profile, &all, &encode_summary(&profile, &[]).unwrap()).unwrap();
    assert_eq!(decode_delta(&delta).unwrap().unwrap().packets.len(), 3);
    assert!(!summary.is_empty());
}

#[test]
fn fw010_2000_record_summary_budget_and_worst_delta_bytes() {
    let profile = fixture_profile();
    let packets: Vec<Packet> = (0..2000)
        .map(|i| Packet {
            m: format!("p03-bench-packet-{i}"),
            s: "a".repeat(128),
        })
        .collect();
    let summary = encode_summary(&profile, &packets).unwrap();
    assert!(summary.len() <= MAX_SUMMARY_BYTES);
    match decode_summary(&summary).unwrap().body {
        SummaryBody::Buckets(buckets) => assert_eq!(buckets.len(), super::sync::BUCKET_COUNT),
        _ => panic!("2000-record summary should use bucket commitments"),
    }
    let sparse_peer: Vec<Packet> = packets
        .iter()
        .enumerate()
        .filter(|(i, _)| *i != 1234)
        .map(|(_, packet)| packet.clone())
        .collect();
    let sparse = compute_delta(
        &profile,
        &packets,
        &encode_summary(&profile, &sparse_peer).unwrap(),
    )
    .unwrap();
    let sparse_frame = decode_delta(&sparse).unwrap().unwrap();
    assert_eq!(sparse_frame.mode, DeltaMode::Bucket);
    assert!(sparse_frame.packets.len() > 1);
    assert!(sparse_frame.packets.len() < 2000);
    let full = compute_delta(&profile, &packets, &encode_summary(&profile, &[]).unwrap()).unwrap();
    let full_frame = decode_delta(&full).unwrap().unwrap();
    assert_eq!(full_frame.mode, DeltaMode::Full);
    assert_eq!(full_frame.packets.len(), 2000);
    assert!(compute_delta(&profile, &packets, &summary).unwrap().is_empty());
}

fn lcg(state: &mut u64) -> u64 {
    *state = state
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    *state >> 33
}

fn shuffle(items: &mut [(Packet, String)], state: &mut u64) {
    let mut i = items.len();
    while i > 1 {
        i -= 1;
        let j = (lcg(state) as usize) % (i + 1);
        items.swap(i, j);
    }
}

#[test]
fn one_thousand_fixed_fault_schedules_match_reference_replay() {
    let mut pools: Vec<(Profile, Vec<(Packet, String)>)> = Vec::new();
    for (index, profile) in test_profiles().into_iter().enumerate() {
        let alice = key(1);
        let bob = key(2);
        let cara = key(3);
        let dave = key(4);
        let a1 = sign_event(&profile, &alice, 1, None, None, V2Action::Gather { x: 0, z: 7 });
        let a2 = sign_event(
            &profile,
            &alice,
            2,
            Some(a1.1.clone()),
            Some(a1.1.clone()),
            V2Action::Craft {
                item: "plank".into(),
            },
        );
        let a2fork = sign_event(
            &profile,
            &alice,
            2,
            Some(a1.1.clone()),
            Some(a1.1.clone()),
            V2Action::Gather { x: 2, z: 7 },
        );
        let b1 = sign_event(&profile, &bob, 1, None, None, V2Action::Gather { x: 2, z: 7 });
        let b2 = sign_event(
            &profile,
            &bob,
            2,
            Some(b1.1.clone()),
            Some(b1.1.clone()),
            V2Action::Craft {
                item: "lantern".into(),
            },
        );
        let c1 = sign_event(
            &profile,
            &cara,
            1,
            None,
            None,
            V2Action::Name {
                text: "Fault".into(),
            },
        );
        let c2 = sign_event(
            &profile,
            &cara,
            2,
            Some(c1.1.clone()),
            Some(c1.1.clone()),
            V2Action::Gather { x: 4, z: 9 },
        );
        let d1 = sign_event(&profile, &dave, 1, None, None, V2Action::Gather { x: -3, z: 9 });
        let missing = sha256_hex(format!("p03/fault-missing-{index}").as_bytes());
        let orphan = sign_event(
            &profile,
            &dave,
            2,
            Some(missing.clone()),
            Some(missing),
            V2Action::Gather { x: 0, z: 7 },
        );
        pools.push((profile, vec![a1, a2, a2fork, b1, b2, c1, c2, d1, orphan]));
    }
    for seed in 0u64..1000 {
        let mut state = seed ^ 0x50303;
        let (profile, pool) = &pools[(seed as usize) % pools.len()];
        let mut selected: Vec<(Packet, String)> = (*pool).clone();
        shuffle(&mut selected, &mut state);
        let count = 5 + (lcg(&mut state) as usize) % (pool.len() - 4);
        selected.truncate(count);
        let chunk_count = 2 + (lcg(&mut state) as usize) % 3;
        let mut chunks: Vec<Vec<Packet>> = vec![Vec::new(); chunk_count];
        for (packet, _) in &selected {
            let chunk = (lcg(&mut state) as usize) % chunk_count;
            chunks[chunk].push(packet.clone());
        }
        let config = IndexConfig {
            checkpoint_interval: 2 + (lcg(&mut state) as usize) % 3,
            max_checkpoints: 2 + (lcg(&mut state) as usize) % 3,
            signature_cache_entries: 64,
        };
        let mut index = ReplayIndex::new(profile, config.clone()).unwrap();
        let mut seen: Vec<Packet> = Vec::new();
        for (chunk_index, chunk) in chunks.iter().enumerate() {
            if chunk_index > 0 && seed % 7 == 0 && !index.cache.is_empty() {
                let entries = index.cache.entries_mut();
                let last = entries.last_mut().unwrap();
                if seed % 14 == 0 {
                    last.checksum = format!("{:064}", seed);
                } else {
                    last.reducer_version = format!("corrupt-{seed}");
                }
            }
            index.ingest(chunk).unwrap();
            seen.extend(chunk.iter().cloned());
            let label = format!("schedule {seed} chunk {chunk_index}");
            assert_matches_reference(&index, profile, &seen, &label);
            if chunk_index == 0 && seed % 13 == 0 {
                let mut restored = ReplayIndex::new(profile, config.clone()).unwrap();
                restored.ingest(&seen).unwrap();
                let restore_label = format!("schedule {seed} restore");
                assert_matches_reference(&restored, profile, &seen, &restore_label);
            }
        }
    }
}

#[test]
fn p03_sync_framing_vectors_match_checked_in_fixture() {
    let profile = fixture_profile();
    let value: serde_json::Value =
        serde_json::from_str(include_str!("../../../../tests/fixtures/v2/p03-sync-vectors.json"))
            .unwrap();
    assert_eq!(profile.profile_id(), value["profile_id"].as_str().unwrap());
    let packets: Vec<Packet> = value["packets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|packet| Packet {
            m: packet["m"].as_str().unwrap().to_string(),
            s: packet["s"].as_str().unwrap().to_string(),
        })
        .collect();
    assert_eq!(
        durable_root(&profile, &packets).unwrap(),
        value["durable_root"].as_str().unwrap()
    );
    let summary = encode_summary(&profile, &packets).unwrap();
    assert_eq!(hex::encode(&summary), value["summary_hex"].as_str().unwrap());
    assert_eq!(
        summary.len() as u64,
        value["summary_bytes"].as_u64().unwrap()
    );
    let full = compute_delta(&profile, &packets, &encode_summary(&profile, &[]).unwrap()).unwrap();
    assert_eq!(hex::encode(&full), value["full_delta_hex"].as_str().unwrap());
    let sparse = compute_delta(
        &profile,
        &packets,
        &encode_summary(&profile, &packets[1..]).unwrap(),
    )
    .unwrap();
    assert_eq!(
        hex::encode(&sparse),
        value["sparse_delta_hex"].as_str().unwrap()
    );
    let normalized: Vec<Packet> = normalize_packets(&packets)
        .into_iter()
        .map(|(_, packet)| packet)
        .collect();
    assert_eq!(
        hex::encode(encode_delta(&profile, DeltaMode::Full, &normalized).unwrap()),
        value["full_delta_hex"].as_str().unwrap()
    );
    assert_eq!(
        hex::encode(encode_contract_state(&profile, &packets).unwrap()),
        value["contract_state_hex"].as_str().unwrap()
    );
    assert_eq!(
        prefix_digest(
            &profile.profile_id(),
            &["a".repeat(64), "b".repeat(64)]
        ),
        value["prefix_digest"].as_str().unwrap()
    );
}

#[test]
fn cache_validation_rejects_stale_or_tampered_checkpoint() {
    let profile = fixture_profile();
    let alice = key(1);
    let mut events: Vec<(Packet, String)> = Vec::new();
    let mut prev: Option<String> = None;
    for seq in 1u64..=4 {
        let event = sign_event(
            &profile,
            &alice,
            seq,
            prev.clone(),
            prev,
            V2Action::Name {
                text: format!("Check{seq}"),
            },
        );
        prev = Some(event.1.clone());
        events.push(event);
    }
    let mut index = ReplayIndex::new(&profile, small_config()).unwrap();
    index.ingest(&packets_of(&events)).unwrap();
    let expected: Vec<String> = index.state().order.clone();
    let cp = index.cache.entries().last().unwrap().clone();
    let prefix = &expected[..cp.length];
    assert!(validate_checkpoint(&profile, &cp, prefix));
    let mut bad = cp.clone();
    bad.reducer_version = "freeworld-rules/v1".into();
    assert!(!validate_checkpoint(&profile, &bad, prefix));
    let mut bad = cp.clone();
    bad.domain = "wrong/domain".into();
    assert!(!validate_checkpoint(&profile, &bad, prefix));
    let mut bad = cp.clone();
    bad.prefix_digest = "0".repeat(64);
    assert!(!validate_checkpoint(&profile, &bad, prefix));
    let mut wrong_prefix = prefix.to_vec();
    if let Some(first) = wrong_prefix.first_mut() {
        *first = "0".repeat(64);
    }
    assert!(!validate_checkpoint(&profile, &cp, &wrong_prefix));
    // Defaults are the documented proposal, not hard-coded hidden tuning.
    assert_eq!(DEFAULT_CHECKPOINT_INTERVAL, 128);
    assert_eq!(DEFAULT_MAX_CHECKPOINTS, 8);
}
