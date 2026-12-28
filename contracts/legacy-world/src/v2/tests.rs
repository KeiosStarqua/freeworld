use super::*;
use ed25519_dalek::SigningKey;

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn pk(key: &SigningKey) -> String {
    hex::encode(key.verifying_key().to_bytes())
}

fn event(
    profile: &Profile,
    key: &SigningKey,
    seq: u64,
    prev: Option<String>,
    basis: Option<String>,
    action: V2Action,
) -> (Packet, String) {
    let intent = Intent::new(
        profile,
        pk(key),
        seq,
        prev,
        basis,
        "haven".into(),
        action,
    );
    let encoded = encode_intent(profile, &intent).unwrap();
    let packet = sign_intent(profile, key, &intent).unwrap();
    (packet, encoded.id)
}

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

#[test]
fn profile_and_golden_vectors_match_fixture() {
    let value: serde_json::Value =
        serde_json::from_str(include_str!("../../../../tests/fixtures/v2/profile.json")).unwrap();
    let profile = fixture_profile();
    assert_eq!(
        profile.profile_id(),
        value["profile"]["profile_id"].as_str().unwrap()
    );
    assert_eq!(
        profile.genesis_digest(),
        value["profile"]["genesis_digest"].as_str().unwrap()
    );
    assert_eq!(
        profile.intent_domain(),
        value["profile"]["intent_domain"].as_str().unwrap()
    );
    let golden: serde_json::Value =
        serde_json::from_str(include_str!("../../../../tests/fixtures/v2/golden-intents.json")).unwrap();
    let vectors = golden["vectors"].as_array().unwrap();
    assert_eq!(vectors.len(), 21);
    for vector in vectors {
        let packet = Packet {
            m: vector["expected_body"].as_str().unwrap().into(),
            s: vector["signature"].as_str().unwrap().into(),
        };
        let verified = decode_verified(&profile, &packet).unwrap();
        assert_eq!(verified.id, vector["id"].as_str().unwrap());
        let reencoded = encode_intent(&profile, &verified.intent).unwrap();
        assert_eq!(reencoded.body, packet.m);
        assert_eq!(reencoded.id, verified.id);
    }
    let norm = &golden["normalization"];
    let author = vectors[0]["author"].as_str().unwrap().to_string();
    let intent = Intent::new(
        &profile,
        author,
        1,
        None,
        None,
        "haven".into(),
        V2Action::Name {
            text: norm["input"].as_str().unwrap().into(),
        },
    );
    let encoded = encode_intent(&profile, &intent).unwrap();
    assert_eq!(encoded.body, norm["expected_body"].as_str().unwrap());
    assert_eq!(encoded.id, norm["id"].as_str().unwrap());
    assert!(!encoded.body.contains('\u{301}'));
}

#[test]
fn fw004_duplicate_and_wrong_context() {
    let profile = fixture_profile();
    let alice = key(1);
    let (harvest, _) = event(
        &profile,
        &alice,
        1,
        None,
        None,
        V2Action::Gather { x: 0, z: 7 },
    );
    let once = reference_replay(&profile, &[harvest.clone()]).unwrap();
    let repeated = reference_replay(
        &profile,
        &[harvest.clone(), harvest.clone(), harvest.clone()],
    )
    .unwrap();
    assert_eq!(
        state_roots(&profile, &once.state).unwrap(),
        state_roots(&profile, &repeated.state).unwrap()
    );
    assert_eq!(repeated.state.records.len(), 1);
    assert_eq!(repeated.state.game.history.len(), 1);
    let mut wrong = harvest;
    wrong.m = wrong.m.replace("freeworld/v2/intent/", "freeworld/v2/presence/");
    let mixed = reference_replay(&profile, &[wrong]).unwrap();
    assert_eq!(mixed.admission_errors.len(), 1);
    assert_eq!(mixed.admission_errors[0].code, "BAD_DOMAIN");
    assert_eq!(mixed.state.game.history.len(), 0);
}

#[test]
fn fw005_permutations_and_fork_and_pending() {
    let profile = fixture_profile();
    let alice = key(1);
    let bob = key(2);
    let cara = key(3);
    let (e1, e1id) = event(
        &profile,
        &alice,
        1,
        None,
        None,
        V2Action::Gather { x: 0, z: 7 },
    );
    let (e2, _) = event(
        &profile,
        &alice,
        2,
        Some(e1id.clone()),
        Some(e1id.clone()),
        V2Action::Craft { item: "plank".into() },
    );
    let (e3, _) = event(
        &profile,
        &bob,
        1,
        None,
        None,
        V2Action::Gather { x: 2, z: 7 },
    );
    let (e4, _) = event(
        &profile,
        &cara,
        1,
        None,
        None,
        V2Action::Gather { x: 4, z: 9 },
    );
    let events = vec![e1, e2, e3, e4];
    let base = reference_replay(&profile, &events).unwrap();
    let base_roots = state_roots(&profile, &base.state).unwrap();
    for a in 0..4 {
        for b in 0..4 {
            if b == a {
                continue;
            }
            for c in 0..4 {
                if c == a || c == b {
                    continue;
                }
                for d in 0..4 {
                    if d == a || d == b || d == c {
                        continue;
                    }
                    let packets = vec![
                        events[a].0.clone(),
                        events[b].0.clone(),
                        events[c].0.clone(),
                        events[d].0.clone(),
                    ];
                    let run = reference_replay(&profile, &packets).unwrap();
                    assert_eq!(state_roots(&profile, &run.state).unwrap(), base_roots);
                    assert_eq!(run.state.order, base.state.order);
                    assert_eq!(run.state.game.history.len(), 4);
                }
            }
        }
    }

    // FW-006 fork: two seq 2 contenders and their seq 3 descendants.
    let (gen1, gen1id) = event(
        &profile,
        &alice,
        1,
        None,
        None,
        V2Action::Gather { x: 0, z: 7 },
    );
    let (fork_a, fork_a_id) = event(
        &profile,
        &alice,
        2,
        Some(gen1id.clone()),
        Some(gen1id.clone()),
        V2Action::Gather { x: 2, z: 7 },
    );
    let (fork_b, fork_b_id) = event(
        &profile,
        &alice,
        2,
        Some(gen1id.clone()),
        Some(gen1id.clone()),
        V2Action::Craft { item: "plank".into() },
    );
    let (child_a, child_a_id) = event(
        &profile,
        &alice,
        3,
        Some(fork_a_id.clone()),
        Some(fork_a_id.clone()),
        V2Action::Craft { item: "plank".into() },
    );
    let (child_b, child_b_id) = event(
        &profile,
        &alice,
        3,
        Some(fork_b_id.clone()),
        Some(fork_b_id.clone()),
        V2Action::Gather { x: 2, z: 7 },
    );
    let fork_packets = vec![gen1, fork_a, fork_b, child_a, child_b];
    let fork_state = reference_replay(&profile, &fork_packets).unwrap();
    let winner_id = if fork_a_id < fork_b_id {
        &fork_a_id
    } else {
        &fork_b_id
    };
    let loser_id = if fork_a_id < fork_b_id {
        &fork_b_id
    } else {
        &fork_a_id
    };
    let winning_child = if fork_a_id < fork_b_id {
        &child_a_id
    } else {
        &child_b_id
    };
    let losing_child = if fork_a_id < fork_b_id {
        &child_b_id
    } else {
        &child_a_id
    };
    assert!(matches!(
        fork_state.state.records.get(winner_id),
        Some(Outcome::Applied(_))
    ));
    assert!(matches!(
        fork_state.state.records.get(loser_id),
        Some(Outcome::Rejected(RejectCode::SeqConflict))
    ));
    assert!(matches!(
        fork_state.state.records.get(winning_child),
        Some(Outcome::Applied(_))
    ));
    assert!(matches!(
        fork_state.state.records.get(losing_child),
        Some(Outcome::Rejected(RejectCode::BadPrev))
    ));
    let mut reversed = fork_packets.clone();
    reversed.reverse();
    let fork_rev = reference_replay(&profile, &reversed).unwrap();
    assert_eq!(
        state_roots(&profile, &fork_state.state).unwrap(),
        state_roots(&profile, &fork_rev.state).unwrap()
    );

    // FW-007 child before parent, then plan/commit parent.
    let (parent, parent_id) = event(
        &profile,
        &bob,
        1,
        None,
        None,
        V2Action::Gather { x: 0, z: 7 },
    );
    let (child, child_id) = event(
        &profile,
        &bob,
        2,
        Some(parent_id.clone()),
        Some(parent_id.clone()),
        V2Action::Craft { item: "plank".into() },
    );
    let pending = reference_replay(&profile, &[child.clone()]).unwrap();
    assert!(matches!(
        pending.state.records.get(&child_id),
        Some(Outcome::Pending(ids)) if ids == &vec![parent_id.clone()]
    ));
    assert_eq!(pending.state.game.history.len(), 0);
    let mut state = pending.state;
    let plan_value = plan(&profile, &state, &[parent]).unwrap();
    let report = commit(&mut state, plan_value).unwrap();
    assert_eq!(report.roots.game_root.len(), 64);
    assert_eq!(state.order, vec![parent_id, child_id.clone()]);
    assert_eq!(state.game.history.len(), 2);
    assert!(matches!(
        state.records.get(&child_id),
        Some(Outcome::Applied(_))
    ));
    let effects_before = state.records.get(&child_id).cloned();
    let next_plan = plan(&profile, &state, &[child]).unwrap();
    let next_report = commit(&mut state, next_plan).unwrap();
    assert!(next_report.changes.is_empty());
    assert_eq!(state.records.get(&child_id).cloned(), effects_before);
    assert_eq!(state.game.history.len(), 2);
}
