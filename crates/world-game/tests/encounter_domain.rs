use freeworld_world_game::encounter::*;
use freeworld_world_game::inventory::{Inventory, InventoryAction};
use freeworld_world_game::survival::{Food, SpawnAnchor, Survival, SurvivalError, SurvivalStatus};
use std::collections::BTreeMap;

fn pk(n: u64) -> String {
    format!("{n:064x}")
}

fn anchor() -> SpawnAnchor {
    SpawnAnchor {
        realm: "haven".into(),
        x: 0,
        z: 0,
    }
}

fn target_for(template: TemplateId, generation: u64) -> TargetRef {
    TargetRef::new("shared", "haven", "site-1", template, 2, 2, generation)
}

fn req(
    template: TemplateId,
    actor: &str,
    participants: &[String],
    generation: u64,
) -> StartRequest {
    let refs: Vec<&str> = participants.iter().map(|s| s.as_str()).collect();
    StartRequest::new(
        target_for(template, generation),
        anchor(),
        actor,
        &refs,
    )
}

fn started(template: TemplateId, pks: &[String], generation: u64) -> (EncounterBook, String) {
    let mut book = EncounterBook::new();
    let id = book
        .start(&req(template, &pks[0], pks, generation))
        .unwrap();
    book.begin(&id).unwrap();
    (book, id)
}

fn feedback<'a>(book: &'a EncounterBook, id: &str) -> &'a Encounter {
    &book.encounters[id]
}

fn book_target_key(book: &EncounterBook, id: &str) -> String {
    feedback(book, id).target.generation_key()
}

fn kill_with_heavy(book: &mut EncounterBook, id: &str, actor: &str) {
    for _ in 0..40 {
        match feedback(book, id).phase {
            Phase::Victory => return,
            Phase::CollectChoices => {
                book.submit(
                    id,
                    actor,
                    feedback(book, id).turn,
                    Choice::Attack {
                        target: ENEMY_TARGET_ID.into(),
                        style: AttackStyle::Heavy,
                    },
                )
                .unwrap();
            }
            other => panic!("unexpected phase {other:?}"),
        }
    }
    panic!("encounter did not reach victory");
}

#[test]
fn templates_have_expected_stats_and_content_invariants() {
    assert_eq!(TemplateId::parse("small_game"), Some(TemplateId::SmallGame));
    assert_eq!(TemplateId::parse("small"), Some(TemplateId::SmallGame));
    assert_eq!(TemplateId::parse("boar_charge"), Some(TemplateId::BoarCharge));
    assert_eq!(TemplateId::parse("boar"), Some(TemplateId::BoarCharge));
    assert_eq!(TemplateId::parse("ruin_guardian"), Some(TemplateId::RuinGuardian));
    assert_eq!(TemplateId::parse("guardian"), Some(TemplateId::RuinGuardian));
    assert_eq!(TemplateId::parse("unknown"), None);

    assert_eq!(
        (TemplateId::SmallGame.max_hp(), TemplateId::SmallGame.max_turns()),
        (20, 12)
    );
    assert_eq!(
        (TemplateId::BoarCharge.max_hp(), TemplateId::BoarCharge.max_turns()),
        (45, 12)
    );
    assert_eq!(
        (TemplateId::RuinGuardian.max_hp(), TemplateId::RuinGuardian.max_turns()),
        (100, 24)
    );
    for template in TemplateId::ALL {
        let bundle = reward_bundle(template, 1, 1);
        assert_eq!(bundle.len(), 1);
        assert!(bundle[0].qty >= 1 && bundle[0].qty <= MAX_REWARD_QTY);
        assert!(reward_bundle(template, 1, 0).is_empty());
        assert!(reward_bundle(template, 5, 10_000)[0].qty <= MAX_REWARD_QTY);
        assert!(bundle[0].item_id == template.reward_item());
    }
    assert_eq!(encounter_item_effect("bandage"), Some(15));
    assert_eq!(encounter_item_effect("laser"), None);
}

#[test]
fn start_and_join_validation_enforces_bounds_reach_generation_and_safe_zone() {
    let p1 = pk(1);
    let p2 = pk(2);

    // Out of reach.
    let mut far = req(TemplateId::SmallGame, &p1, &[p1.clone()], 1);
    far.anchor.x = 100;
    assert_eq!(
        EncounterBook::new().start(&far).unwrap_err(),
        EncounterError::OutOfReach
    );

    // Wrong realm.
    let mut wrong_realm = req(TemplateId::SmallGame, &p1, &[p1.clone()], 1);
    wrong_realm.anchor.realm = "ember".into();
    assert_eq!(
        EncounterBook::new().start(&wrong_realm).unwrap_err(),
        EncounterError::WrongRealm
    );

    // Safe zone.
    let mut safe = req(TemplateId::SmallGame, &p1, &[p1.clone()], 1);
    safe.in_safe_zone = true;
    assert_eq!(
        EncounterBook::new().start(&safe).unwrap_err(),
        EncounterError::SafeZone
    );

    // Generation mismatch between expected and target.
    let mut stale = req(TemplateId::SmallGame, &p1, &[p1.clone()], 2);
    stale.expected_generation = 1;
    assert_eq!(
        EncounterBook::new().start(&stale).unwrap_err(),
        EncounterError::GenerationMismatch
    );

    // Bad difficulty, duplicate, invalid key, actor missing from party.
    let mut bad_diff = req(TemplateId::SmallGame, &p1, &[p1.clone()], 1);
    bad_diff.difficulty = 6;
    assert_eq!(
        EncounterBook::new().start(&bad_diff).unwrap_err(),
        EncounterError::InvalidDifficulty
    );
    let dup = req(
        TemplateId::SmallGame,
        &p1,
        &[p1.clone(), p1.clone()],
        1,
    );
    assert_eq!(
        EncounterBook::new().start(&dup).unwrap_err(),
        EncounterError::DuplicateParticipant
    );
    let bad_pk = req(TemplateId::SmallGame, "nope", &["nope".into()], 1);
    assert_eq!(
        EncounterBook::new().start(&bad_pk).unwrap_err(),
        EncounterError::ActorNotInParty
    );
    let not_in_party = req(TemplateId::SmallGame, &p1, &[p2.clone()], 1);
    assert_eq!(
        EncounterBook::new().start(&not_in_party).unwrap_err(),
        EncounterError::ActorNotInParty
    );

    // Default party bound is 4.
    let five: Vec<String> = (1..=5).map(pk).collect();
    assert_eq!(
        EncounterBook::new()
            .start(&req(TemplateId::SmallGame, &five[0], &five, 1))
            .unwrap_err(),
        EncounterError::BadParty
    );

    // Configurable bound up to 8, and join before the permitted turn only.
    let mut book8 = EncounterBook::with_max_participants(8).unwrap();
    let id = book8
        .start(&req(
            TemplateId::SmallGame,
            &five[0],
            &five,
            1,
        ))
        .unwrap();
    // Join before begin works.
    let mut join = JoinRequest::new(&id, &pk(6), anchor(), 1);
    join.inventory_snapshot.insert("bandage".into(), 1);
    book8.join(&join).unwrap();
    assert_eq!(
        feedback(&book8, &id).inventory_snapshots[&pk(6)]["bandage"],
        1
    );
    assert_eq!(
        feedback(&book8, &id).participants[&pk(6)].equipment_snapshot_ref,
        format!("equip:{}", pk(6))
    );
    // Duplicate join.
    assert_eq!(book8.join(&join).unwrap_err(), EncounterError::AlreadyJoined);
    // Join with wrong generation/out of reach/safe zone.
    let mut wrong_gen = JoinRequest::new(&id, &pk(7), anchor(), 2);
    assert_eq!(
        book8.join(&wrong_gen).unwrap_err(),
        EncounterError::GenerationMismatch
    );
    wrong_gen.expected_generation = 1;
    wrong_gen.in_safe_zone = true;
    assert_eq!(book8.join(&wrong_gen).unwrap_err(), EncounterError::SafeZone);
    wrong_gen.in_safe_zone = false;
    wrong_gen.anchor.x = 99;
    assert_eq!(book8.join(&wrong_gen).unwrap_err(), EncounterError::OutOfReach);

    book8.begin(&id).unwrap();
    let late = JoinRequest::new(&id, &pk(7), anchor(), 1);
    assert_eq!(book8.join(&late).unwrap_err(), EncounterError::JoinClosed);

    // Party full at 4 default: start with 4, join 5th rejected.
    let mut book = EncounterBook::new();
    let four: Vec<String> = (1..=4).map(pk).collect();
    let id4 = book
        .start(&req(TemplateId::SmallGame, &four[0], &four, 1))
        .unwrap();
    let fifth = JoinRequest::new(&id4, &pk(5), anchor(), 1);
    assert_eq!(book.join(&fifth).unwrap_err(), EncounterError::PartyFull);
}

#[test]
fn participant_order_does_not_change_identity_or_state() {
    let p1 = pk(1);
    let p2 = pk(2);
    let a = Encounter::new(
        &req(TemplateId::SmallGame, &p1, &[p1.clone(), p2.clone()], 9),
        4,
    )
    .unwrap();
    let b = Encounter::new(
        &req(TemplateId::SmallGame, &p1, &[p2.clone(), p1.clone()], 9),
        4,
    )
    .unwrap();
    assert_eq!(a.id, b.id);
    assert_eq!(a.state_root(), b.state_root());
    assert_eq!(a.validate(), Ok(()));
}

#[test]
fn every_choice_permutation_converges_and_duplicates_are_idempotent() {
    let p1 = pk(1);
    let p2 = pk(2);
    let p3 = pk(3);
    let party = vec![p1.clone(), p2.clone(), p3.clone()];
    let (base, id) = started(TemplateId::RuinGuardian, &party, 1);
    let turn = feedback(&base, &id).turn;
    let submissions = vec![
        ChoiceSubmission {
            encounter_id: id.clone(),
            actor: p1.clone(),
            turn,
            choice: Choice::Guard,
        },
        ChoiceSubmission {
            encounter_id: id.clone(),
            actor: p2.clone(),
            turn,
            choice: Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Light,
            },
        },
        ChoiceSubmission {
            encounter_id: id.clone(),
            actor: p3.clone(),
            turn,
            choice: Choice::Support { target: p1.clone() },
        },
    ];
    let permutations = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ];
    let mut roots = Vec::new();
    let mut states = Vec::new();
    for order in permutations {
        let mut book = base.clone();
        let batch: Vec<ChoiceSubmission> = order
            .iter()
            .map(|&i| submissions[i].clone())
            .collect();
        let receipts = book.replay_choices(&batch).unwrap();
        assert_eq!(receipts.len(), 3);
        assert!(receipts.iter().any(|r| r.resolved));
        let enc = feedback(&book, &id);
        assert_eq!(enc.phase, Phase::CollectChoices);
        assert_eq!(enc.turn, 2);
        assert_eq!(enc.resolved_turn_ids.len(), 1);
        assert_eq!(enc.turn_outcomes.len(), 1);
        assert_eq!(enc.validate(), Ok(()));
        roots.push(book.state_root());
        states.push(book);
    }
    assert!(roots.windows(2).all(|w| w[0] == w[1]));
    assert!(states.windows(2).all(|w| w[0] == w[1]));

    // Replay the same batch again on a finished turn: duplicates are no-ops.
    let mut replay = base.clone();
    let batch: Vec<ChoiceSubmission> = submissions.clone();
    replay.replay_choices(&batch).unwrap();
    let root_after_one = replay.state_root();
    let all_once = replay.state_root();
    for sub in &batch {
        let receipt = replay.submit_choice(sub.clone()).unwrap();
        assert!(receipt.duplicate);
        assert!(!receipt.resolved);
        assert_eq!(replay.state_root(), all_once);
    }
    // Duplicate submissions mixed into the initial permutation also converge.
    let mut mixed = base.clone();
    let mut with_dups = vec![submissions[1].clone(), submissions[0].clone()];
    with_dups.push(submissions[1].clone());
    with_dups.push(submissions[2].clone());
    with_dups.push(submissions[0].clone());
    let receipts = mixed.replay_choices(&with_dups).unwrap();
    assert_eq!(receipts.iter().filter(|r| r.duplicate).count(), 2);
    assert_eq!(mixed.state_root(), root_after_one);
}

#[test]
fn invalid_target_turn_fork_and_duplicate_leave_state_unchanged() {
    let p1 = pk(1);
    let p2 = pk(2);
    let party = vec![p1.clone(), p2.clone()];
    let mut book = EncounterBook::new();
    let id = book
        .start(&req(TemplateId::SmallGame, &p1, &party, 1))
        .unwrap();
    // Before begin: choices are rejected.
    assert_eq!(
        book.submit(&id, &p1, 1, Choice::Guard).unwrap_err(),
        EncounterError::BadPhase
    );
    book.begin(&id).unwrap();
    let root0 = book.state_root();

    // Friendly fire / PvP target rejected.
    let err = book
        .submit(
            &id,
            &p1,
            1,
            Choice::Attack {
                target: p2.clone(),
                style: AttackStyle::Light,
            },
        )
        .unwrap_err();
    assert_eq!(err, EncounterError::InvalidTarget);
    assert_eq!(book.state_root(), root0);

    // Targeting the enemy with Support is rejected.
    let err = book
        .submit(
            &id,
            &p1,
            1,
            Choice::Support {
                target: ENEMY_TARGET_ID.into(),
            },
        )
        .unwrap_err();
    assert_eq!(err, EncounterError::InvalidTarget);
    assert_eq!(book.state_root(), root0);

    // Unknown support target and dummy PvP target.
    assert_eq!(
        book.submit(&id, &p1, 1, Choice::Support { target: pk(9) })
            .unwrap_err(),
        EncounterError::InvalidTarget
    );
    assert_eq!(
        book.submit(
            &id,
            &p1,
            1,
            Choice::Attack {
                target: pk(9),
                style: AttackStyle::Light,
            },
        )
        .unwrap_err(),
        EncounterError::InvalidTarget
    );

    // Wrong turn.
    assert_eq!(
        book.submit(&id, &p1, 2, Choice::Guard).unwrap_err(),
        EncounterError::StaleTurn
    );
    assert_eq!(book.state_root(), root0);

    // Non-participant.
    assert_eq!(
        book.submit(&id, &pk(9), 1, Choice::Guard).unwrap_err(),
        EncounterError::NotParticipant
    );
    assert_eq!(book.state_root(), root0);

    // First valid submission does not resolve a two-player turn.
    let first = book.submit(&id, &p1, 1, Choice::Guard).unwrap();
    assert!(!first.resolved);
    let root1 = book.state_root();
    let dup = book.submit(&id, &p1, 1, Choice::Guard).unwrap();
    assert!(dup.duplicate && !dup.resolved);
    assert_eq!(book.state_root(), root1);
    // Fork rejected atomically.
    let err = book
        .submit(
            &id,
            &p1,
            1,
            Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Light,
            },
        )
        .unwrap_err();
    assert_eq!(err, EncounterError::ChoiceConflict);
    assert_eq!(book.state_root(), root1);

    // Second player resolves; explicit resolve is idempotent.
    let second = book.submit(&id, &p2, 1, Choice::Guard).unwrap();
    assert!(second.resolved);
    let root2 = book.state_root();
    let again = book.resolve(&id, 1).unwrap();
    assert!(again.duplicate);
    assert_eq!(book.state_root(), root2);

    // Old-turn duplicates are no-ops; conflicting old-turn choice is stale.
    let old_dup = book.submit(&id, &p1, 1, Choice::Guard).unwrap();
    assert!(old_dup.duplicate);
    assert_eq!(book.state_root(), root2);
    assert_eq!(
        book.submit(&id, &p1, 1, Choice::Dodge).unwrap_err(),
        EncounterError::StaleTurn
    );
    assert_eq!(book.state_root(), root2);
}

#[test]
fn two_parties_contest_one_enemy_generation_and_one_wins() {
    let a = pk(1);
    let b = pk(2);
    let c = pk(3);
    let d = pk(4);
    let mut book = EncounterBook::new();
    let target = target_for(TemplateId::SmallGame, 5);
    let req_a = StartRequest::new(target.clone(), anchor(), &a, &[&a, &b]);
    let id_a = book.start(&req_a).unwrap();

    // Second party cannot start the same active target.
    let req_b = StartRequest::new(target.clone(), anchor(), &c, &[&c, &d]);
    assert_eq!(book.start(&req_b).unwrap_err(), EncounterError::TargetBusy);
    // Same actor cannot overlap another target.
    let other = StartRequest::new(
        target_for(TemplateId::SmallGame, 6),
        anchor(),
        &a,
        &[&a],
    );
    assert_eq!(
        book.start(&other).unwrap_err(),
        EncounterError::ParallelEncounter
    );
    // Duplicate start request for the same active target is still a contest.
    assert_eq!(
        book.start(&req_a).unwrap_err(),
        EncounterError::TargetBusy
    );
    // Party A (solo attacker a, b guards) wins and settles.
    book.begin(&id_a).unwrap();
    for _ in 0..20 {
        if feedback(&book, &id_a).phase == Phase::Victory {
            break;
        }
        let turn = feedback(&book, &id_a).turn;
        book.submit(
            &id_a,
            &a,
            turn,
            Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Heavy,
            },
        )
        .unwrap();
        if feedback(&book, &id_a).phase == Phase::CollectChoices {
            book.submit(&id_a, &b, turn, Choice::Guard).unwrap();
        }
    }
    assert_eq!(feedback(&book, &id_a).phase, Phase::Victory);
    assert!(feedback(&book, &id_a).reward_for(&a).is_some());
    let key = book_target_key(&book, &id_a);
    book.settle(&id_a).unwrap();
    assert!(book.consumed_generations.contains(&key));
    assert!(book.active_by_target.is_empty());
    // Same generation is consumed once; a new generation on the same site is allowed.
    assert_eq!(
        book.start(&req_b).unwrap_err(),
        EncounterError::GenerationConsumed
    );
    let req_new_gen = StartRequest::new(
        target_for(TemplateId::SmallGame, 6),
        anchor(),
        &c,
        &[&c, &d],
    );
    let id_new = book.start(&req_new_gen).unwrap();
    assert_ne!(id_new, id_a);
    assert_eq!(book.validate(), Ok(()));
}

#[test]
fn item_use_is_snapshot_based_consumed_once_and_invalid_heal_consumes_nothing() {
    let p1 = pk(1);
    let inv = {
        // The encounter snapshot is the callback-free inventory representation;
        // bandage is an encounter consumable not present in the legacy registry.
        let mut inv = Inventory::new(&p1);
        inv.grant("berries-gift", "berries", 2).unwrap();
        inv
    };
    let snapshot = inventory_snapshot(&inv);
    assert_eq!(snapshot.get("berries"), Some(&2));
    let mut book = EncounterBook::new();
    let mut start = req(TemplateId::RuinGuardian, &p1, &[p1.clone()], 1);
    let mut full_snapshot = snapshot;
    full_snapshot.insert("bandage".into(), 1);
    start.inventory_snapshots.insert(p1.clone(), full_snapshot);
    let id = book.start(&start).unwrap();
    book.begin(&id).unwrap();

    // Full HP: invalid heal rejected with no consumption and no mutation.
    let root0 = book.state_root();
    assert_eq!(
        book.submit(
            &id,
            &p1,
            1,
            Choice::UseItem {
                item_ref: "berries".into(),
            },
        )
        .unwrap_err(),
        EncounterError::InvalidItemUse
    );
    assert_eq!(book.state_root(), root0);
    assert!(!feedback(&book, &id).consumed_items.contains_key(&p1));

    // Unknown item and unavailable item.
    assert!(matches!(
        book.submit(
            &id,
            &p1,
            1,
            Choice::UseItem {
                item_ref: "laser".into(),
            },
        )
        .unwrap_err(),
        EncounterError::UnknownItem(_)
    ));
    assert_eq!(
        book.submit(
            &id,
            &p1,
            1,
            Choice::UseItem {
                item_ref: "bread".into(),
            },
        )
        .unwrap_err(),
        EncounterError::ItemUnavailable
    );
    assert_eq!(book.state_root(), root0);

    // Turn 1 attack takes guardian damage; turn 2 bandage heals once.
    book.submit(
        &id,
        &p1,
        1,
        Choice::Attack {
            target: ENEMY_TARGET_ID.into(),
            style: AttackStyle::Light,
        },
    )
    .unwrap();
    let hp_after_t1 = feedback(&book, &id).participants[&p1].hp;
    assert!(hp_after_t1 < 100);
    let r = book
        .submit(
            &id,
            &p1,
            2,
            Choice::UseItem {
                item_ref: "bandage".into(),
            },
        )
        .unwrap();
    let outcome = r.outcome.unwrap();
    assert_eq!(feedback(&book, &id).consumed_items[&p1]["bandage"], 1);
    let item_action = outcome
        .actions
        .iter()
        .find(|a| a.item_consumed.as_deref() == Some("bandage"))
        .unwrap();
    assert_eq!(
        item_action.healed,
        Some(BANDAGE_HEAL.min(100 - hp_after_t1))
    );
    assert_eq!(feedback(&book, &id).phase, Phase::CollectChoices);
    assert_eq!(feedback(&book, &id).validate(), Ok(()));

    // Bandage is exhausted and rejected without mutation.
    let turn3 = feedback(&book, &id).turn;
    let root3 = book.state_root();
    assert_eq!(
        book.submit(
            &id,
            &p1,
            turn3,
            Choice::UseItem {
                item_ref: "bandage".into(),
            },
        )
        .unwrap_err(),
        EncounterError::ItemUnavailable
    );
    assert_eq!(book.state_root(), root3);

    // Two berries: one consumed per turn, third use unavailable.
    book.submit(
        &id,
        &p1,
        turn3,
        Choice::UseItem {
            item_ref: "berries".into(),
        },
    )
    .unwrap();
    assert_eq!(feedback(&book, &id).consumed_items[&p1]["berries"], 1);
    let turn4 = feedback(&book, &id).turn;
    book.submit(
        &id,
        &p1,
        turn4,
        Choice::UseItem {
            item_ref: "berries".into(),
        },
    )
    .unwrap();
    assert_eq!(feedback(&book, &id).consumed_items[&p1]["berries"], 2);
    let turn5 = feedback(&book, &id).turn;
    let root5 = book.state_root();
    assert_eq!(
        book.submit(
            &id,
            &p1,
            turn5,
            Choice::UseItem {
                item_ref: "berries".into(),
            },
        )
        .unwrap_err(),
        EncounterError::ItemUnavailable
    );
    assert_eq!(book.state_root(), root5);
}

#[test]
fn guard_dodge_heavy_and_target_tie_break_are_deterministic() {
    // Damage table bounds and determinism.
    for actor_n in 1..40u64 {
        let actor = pk(actor_n);
        for turn in 1..=24u32 {
            let light = deterministic_damage(
                "enc",
                TemplateId::SmallGame,
                1,
                &actor,
                turn,
                AttackStyle::Light,
            );
            let heavy = deterministic_damage(
                "enc",
                TemplateId::SmallGame,
                1,
                &actor,
                turn,
                AttackStyle::Heavy,
            );
            assert!((6..=12).contains(&light));
            assert!((12..=18).contains(&heavy));
            assert_eq!(
                light,
                deterministic_damage("enc", TemplateId::SmallGame, 1, &actor, turn, AttackStyle::Light)
            );
        }
    }
    assert!(LIGHT_STAMINA_COST < HEAVY_STAMINA_COST);

    // Guard reduces small-game Nip 4 to 2; unguarded is 4.
    let p1 = pk(1);
    let (mut guarded, gid) = started(TemplateId::SmallGame, &[p1.clone()], 1);
    let r = guarded.submit(&gid, &p1, 1, Choice::Guard).unwrap();
    let strike = r.outcome.unwrap().enemy_strike.unwrap();
    assert!(strike.guarded);
    assert_eq!((strike.raw_damage, strike.damage), (4, 2));
    assert_eq!(feedback(&guarded, &gid).participants[&p1].hp, 98);

    let (mut open, oid) = started(TemplateId::SmallGame, &[p1.clone()], 1);
    let r = open
        .submit(
            &oid,
            &p1,
            1,
            Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Light,
            },
        )
        .unwrap();
    let strike = r.outcome.unwrap().enemy_strike.unwrap();
    assert!(!strike.guarded);
    assert_eq!((strike.raw_damage, strike.damage), (4, 4));
    assert_eq!(feedback(&open, &oid).participants[&p1].hp, 96);

    // Boar Gore 7 guarded is floor(7/2) = 3.
    let (mut boar, bid) = started(TemplateId::BoarCharge, &[p1.clone()], 1);
    let r = boar.submit(&bid, &p1, 1, Choice::Guard).unwrap();
    let strike = r.outcome.unwrap().enemy_strike.unwrap();
    assert_eq!((strike.raw_damage, strike.damage), (7, 3));

    // Solo dodge avoids the telegraphed attack; heavy costs stamina.
    let (mut dodge, did) = started(TemplateId::SmallGame, &[p1.clone()], 1);
    let r = dodge.submit(&did, &p1, 1, Choice::Dodge).unwrap();
    let outcome = r.outcome.unwrap();
    let strike = outcome.enemy_strike.unwrap();
    assert!(strike.dodged && strike.damage == 0);
    assert_eq!(outcome.participant_hp[&p1], 100);
    assert_eq!(
        feedback(&dodge, &did).participants[&p1].stamina,
        100 - DODGE_STAMINA_COST + TURN_STAMINA_REGEN
    );

    let (mut heavy, hid) = started(TemplateId::RuinGuardian, &[p1.clone()], 1);
    let r = heavy
        .submit(
            &hid,
            &p1,
            1,
            Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Heavy,
            },
        )
        .unwrap();
    let outcome = r.outcome.unwrap();
    let action = &outcome.actions[0];
    assert!((12..=18).contains(&action.raw_damage.unwrap()));
    assert_eq!(
        feedback(&heavy, &hid).participants[&p1].stamina,
        100 - HEAVY_STAMINA_COST + TURN_STAMINA_REGEN
    );
    assert_eq!(feedback(&heavy, &hid).enemy.hp, 100 - action.damage.unwrap());

    // Insufficient stamina rejects heavy without mutating.
    let mut book = EncounterBook::new();
    let id = book
        .start(&req(TemplateId::SmallGame, &p1, &[p1.clone()], 1))
        .unwrap();
    book.encounters
        .get_mut(&id)
        .unwrap()
        .participants
        .get_mut(&p1)
        .unwrap()
        .stamina = 5;
    book.begin(&id).unwrap();
    let root = book.state_root();
    assert_eq!(
        book.submit(
            &id,
            &p1,
            1,
            Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Heavy,
            },
        )
        .unwrap_err(),
        EncounterError::NotEnoughStamina {
            required: HEAVY_STAMINA_COST,
            available: 5
        }
    );
    assert_eq!(book.state_root(), root);

    // Dodge only valid when the actor is the telegraph target and damage > 0.
    let p2 = pk(2);
    let (mut party, pid) = started(TemplateId::SmallGame, &[p1.clone(), p2.clone()], 1);
    // Equal threat 0 -> lowest pk p1 is telegraphed target.
    assert_eq!(
        feedback(&party, &pid).enemy.telegraph.as_ref().unwrap().target,
        Some(p1.clone())
    );
    let root = party.state_root();
    assert_eq!(
        party
            .submit(&pid, &p2, 1, Choice::Dodge)
            .unwrap_err(),
        EncounterError::InvalidDodge
    );
    assert_eq!(party.state_root(), root);

    // Threat changes choose the next telegraph target deterministically.
    party
        .submit(
            &pid,
            &p2,
            1,
            Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Light,
            },
        )
        .unwrap();
    party.submit(&pid, &p1, 1, Choice::Guard).unwrap();
    assert_eq!(feedback(&party, &pid).turn, 2);
    assert_eq!(
        feedback(&party, &pid).enemy.telegraph.as_ref().unwrap().target,
        Some(p2.clone())
    );

    // Recharge telegraph has zero damage so Dodge is invalid.
    let (mut guarder, gid2) = started(TemplateId::SmallGame, &[p1.clone()], 1);
    guarder.submit(&gid2, &p1, 1, Choice::Guard).unwrap();
    guarder.submit(&gid2, &p1, 2, Choice::Guard).unwrap();
    assert_eq!(feedback(&guarder, &gid2).turn, 3);
    let tele = feedback(&guarder, &gid2).enemy.telegraph.as_ref().unwrap();
    assert_eq!(tele.damage, 0);
    assert_eq!(
        guarder.submit(&gid2, &p1, 3, Choice::Dodge).unwrap_err(),
        EncounterError::InvalidDodge
    );
}

#[test]
fn missing_participant_auto_guards_then_excludes_and_rejoin_restores() {
    let p1 = pk(1);
    let p2 = pk(2);
    let party = vec![p1.clone(), p2.clone()];
    let (mut book, id) = started(TemplateId::SmallGame, &party, 1);

    // Marking missing alone does not block the present player.
    book.mark_missing(&id, &p2).unwrap();
    // p1 still needs to submit; resolution then auto-guards p2.
    let r = book
        .submit(
            &id,
            &p1,
            1,
            Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Light,
            },
        )
        .unwrap();
    assert!(r.resolved);
    let outcome = r.outcome.unwrap();
    assert_eq!(outcome.auto_guarded, vec![p2.clone()]);
    let auto = outcome
        .actions
        .iter()
        .find(|a| a.actor == p2)
        .unwrap();
    assert!(auto.auto_guarded);
    assert!(matches!(auto.choice, Choice::Guard));
    assert_eq!(
        feedback(&book, &id).participants[&p2].missing_turns,
        1
    );
    assert_eq!(feedback(&book, &id).turn, 2);

    // A missing participant cannot submit; second unattended turn excludes them.
    assert_eq!(
        book.submit(&id, &p2, 2, Choice::Guard).unwrap_err(),
        EncounterError::Absent
    );
    book.submit(&id, &p1, 2, Choice::Guard).unwrap();
    let enc = feedback(&book, &id);
    assert_eq!(enc.participants[&p2].status, CombatantStatus::Exited);
    assert!(enc.phase == Phase::CollectChoices || enc.phase == Phase::Victory);
    // p1 can keep playing solo without being blocked forever.
    if enc.phase == Phase::CollectChoices {
        let turn = enc.turn;
        let r = book
            .submit(
                &id,
                &p1,
                turn,
                Choice::Attack {
                    target: ENEMY_TARGET_ID.into(),
                    style: AttackStyle::Heavy,
                },
            )
            .unwrap();
        assert!(r.resolved);
        assert!(r.outcome.unwrap().auto_guarded.is_empty());
    }

    // Rejoin before exclusion clears the missing flag.
    let (mut book2, id2) = started(TemplateId::SmallGame, &party, 1);
    book2.mark_missing(&id2, &p2).unwrap();
    book2.mark_present(&id2, &p2).unwrap();
    assert!(!feedback(&book2, &id2).participants[&p2].missing);
    book2
        .submit(
            &id2,
            &p2,
            1,
            Choice::Attack {
                target: ENEMY_TARGET_ID.into(),
                style: AttackStyle::Light,
            },
        )
        .unwrap();
    book2.submit(&id2, &p1, 1, Choice::Guard).unwrap();
    let enc = feedback(&book2, &id2);
    assert_eq!(enc.participants[&p2].status, CombatantStatus::Active);
    assert_eq!(enc.turn_outcomes[&1].auto_guarded, Vec::<String>::new());

    // All participants missing resolves and retreats deterministically.
    let (mut abandoned, aid) = started(TemplateId::SmallGame, &party, 1);
    abandoned.mark_missing(&aid, &p1).unwrap();
    abandoned.mark_missing(&aid, &p2).unwrap();
    let enc = feedback(&abandoned, &aid);
    assert_eq!(enc.phase, Phase::Retreat);
    assert_eq!(enc.closed_reason, Some(ClosedReason::Abandoned));
    assert!(enc.resolved_turn_ids.len() <= 2);
    assert_eq!(enc.validate(), Ok(()));
}

#[test]
fn retreat_is_immediate_when_solo_and_grants_no_reward() {
    let p1 = pk(1);
    let (mut book, id) = started(TemplateId::SmallGame, &[p1.clone()], 1);
    let r = book.submit(&id, &p1, 1, Choice::Retreat).unwrap();
    let outcome = r.outcome.unwrap();
    assert_eq!(outcome.phase, Phase::Retreat);
    assert_eq!(outcome.closed_reason, Some(ClosedReason::Withdrawn));
    let enc = feedback(&book, &id);
    assert_eq!(enc.phase, Phase::Retreat);
    assert_eq!(enc.participants[&p1].status, CombatantStatus::Retreated);
    assert_eq!(enc.participants[&p1].hp, 100);
    assert!(enc.reward_state.rewards.is_empty());
    assert!(!enc.story_granted);
    assert_eq!(
        book.submit(&id, &p1, 1, Choice::Guard).unwrap_err(),
        EncounterError::StaleTurn
    );
    let root_retreat = book.state_root();
    assert_eq!(
        book.submit(&id, &p1, 2, Choice::Guard).unwrap_err(),
        EncounterError::BadPhase
    );
    assert_eq!(book.state_root(), root_retreat);
    let settle = book.settle(&id).unwrap();
    assert!(!settle.duplicate);
    assert_eq!(book.settle(&id).unwrap().duplicate, true);
    assert_eq!(feedback(&book, &id).phase, Phase::Settled);
    let mut inv = Inventory::new(&p1);
    assert_eq!(
        book.claim_reward(&id, &p1, &mut inv).unwrap_err(),
        EncounterError::NoReward
    );
    assert_eq!(feedback(&book, &id).validate(), Ok(()));
}

#[test]
fn death_and_respawn_hook_uses_phase_05_survival() {
    let p1 = pk(1);
    let (mut book, id) = started(TemplateId::RuinGuardian, &[p1.clone()], 1);
    let mut survival = Survival::new(anchor());
    // Not downed yet: hook rejects.
    assert_eq!(
        book.apply_defeat_to_survival(&id, &p1, &mut survival)
            .unwrap_err(),
        EncounterError::NotDowned
    );
    // Self-support every turn does no damage; the guardian eventually downs us.
    for _ in 0..40 {
        if feedback(&book, &id).phase != Phase::CollectChoices {
            break;
        }
        let turn = feedback(&book, &id).turn;
        book.submit(&id, &p1, turn, Choice::Support { target: p1.clone() })
            .unwrap();
    }
    let enc = feedback(&book, &id);
    assert_eq!(enc.phase, Phase::Defeat);
    assert_eq!(enc.closed_reason, Some(ClosedReason::Defeated));
    assert_eq!(enc.participants[&p1].status, CombatantStatus::Downed);
    assert_eq!(enc.participants[&p1].hp, 0);
    assert_eq!(enc.downed_participants(), vec![p1.clone()]);
    assert!(enc.reward_state.rewards.is_empty());
    assert!(!enc.story_granted);

    let receipt = book
        .apply_defeat_to_survival(&id, &p1, &mut survival)
        .unwrap();
    assert!(receipt.downed && !receipt.respawned);
    assert_eq!(survival.hp, 0);
    assert_eq!(survival.status, SurvivalStatus::Downed);
    // Idempotent down hook.
    let again = book
        .apply_defeat_to_survival(&id, &p1, &mut survival)
        .unwrap();
    assert!(again.downed);
    assert_eq!(survival.hp, 0);

    let receipt = book
        .apply_respawn_to_survival(&id, &p1, &mut survival)
        .unwrap();
    assert!(receipt.respawned && !receipt.downed);
    assert_eq!(survival.status, SurvivalStatus::Alive);
    assert_eq!(survival.hp, 50);
    assert_eq!(survival.stamina, 100);
    let before = survival.clone();
    assert_eq!(
        book.apply_respawn_to_survival(&id, &p1, &mut survival)
            .unwrap_err(),
        EncounterError::Survival(SurvivalError::NotDowned)
    );
    assert_eq!(survival, before);
    // Survival food/effort rules remain intact after respawn.
    assert!(survival.eat(Food::Berries).is_ok());

    // A non-downed encounter participant cannot be killed through the hook.
    let p2 = pk(2);
    let (book2, id2) = started(TemplateId::SmallGame, &[p2.clone()], 1);
    let mut s2 = Survival::new(anchor());
    assert_eq!(
        book2
            .apply_defeat_to_survival(&id2, &p2, &mut s2)
            .unwrap_err(),
        EncounterError::NotDowned
    );
    assert_eq!(s2.status, SurvivalStatus::Alive);
    assert_eq!(s2.hp, 100);
}

#[test]
fn rewards_claim_once_into_inventory_and_escrow_when_capacity_full() {
    let p1 = pk(1);
    let (mut book, id) = started(TemplateId::RuinGuardian, &[p1.clone()], 1);
    // Before victory: no rewards and no claim.
    let root0 = book.state_root();
    assert_eq!(
        feedback(&book, &id).preview_reward(&p1).unwrap(),
        Vec::<LootItem>::new()
    );
    assert_eq!(book.state_root(), root0);
    let mut inv = Inventory::new(&p1);
    assert_eq!(
        book.claim_reward(&id, &p1, &mut inv).unwrap_err(),
        EncounterError::NoReward
    );

    kill_with_heavy(&mut book, &id, &p1);
    let enc = feedback(&book, &id);
    assert_eq!(enc.phase, Phase::Victory);
    assert!(enc.story_granted);
    let entry = enc.reward_for(&p1).unwrap();
    assert_eq!(
        entry.reward_id,
        reward_id(&id, 1, &p1)
    );
    assert_eq!(entry.status, RewardStatus::Pending);
    let bundle = entry.bundle.clone();
    assert!(!bundle.is_empty());
    assert!(bundle[0].qty <= MAX_REWARD_QTY);
    // Preview remains side-effect free and cannot create claims.
    let root_victory = book.state_root();
    assert_eq!(feedback(&book, &id).preview_reward(&p1).unwrap(), bundle);
    assert_eq!(book.state_root(), root_victory);
    assert!(book.claim_reward(&id, &p1, &mut inv).is_ok());
    // Claim consumed the reward; a fresh inventory still cannot claim twice.
    let mut fresh = Inventory::new(&p1);
    assert_eq!(
        book.claim_reward(&id, &p1, &mut fresh).unwrap_err(),
        EncounterError::AlreadyClaimed
    );
    assert_eq!(fresh.count_of("crystal"), 0);
    let claimed = inv.count_of("crystal");
    assert_eq!(claimed, bundle[0].qty);
    assert_eq!(
        book.claim_reward(&id, &p1, &mut inv).unwrap_err(),
        EncounterError::AlreadyClaimed
    );
    assert_eq!(inv.count_of("crystal"), claimed);
    assert!(feedback(&book, &id).reward_state.claimed_reward_ids.contains(&reward_id(&id, 1, &p1)));

    // Capacity full -> escrow, no partial grant, claim later after freeing space.
    let p2 = pk(2);
    let (mut book2, id2) = started(TemplateId::RuinGuardian, &[p2.clone()], 1);
    kill_with_heavy(&mut book2, &id2, &p2);
    let mut full = Inventory::with_limits(&p2, 1, 100_000);
    full.grant("fill", "wood", 1).unwrap();
    let root_full = full.clone();
    let outcome = book2.claim_reward(&id2, &p2, &mut full).unwrap();
    assert_eq!(outcome.status, RewardStatus::Escrowed);
    assert!(outcome.delivered.is_empty());
    assert_eq!(outcome.escrowed.len(), 1);
    assert!(outcome.inventory_error.is_some());
    assert_eq!(full, root_full);
    let escrowed = feedback(&book2, &id2).reward_for(&p2).unwrap();
    assert_eq!(escrowed.status, RewardStatus::Escrowed);
    assert_eq!(escrowed.escrow_bundle, escrowed.bundle);
    // Free a slot and claim the escrowed bundle.
    full.apply(&InventoryAction::Drop {
        slot_id: 0,
        count: 1,
    })
    .unwrap();
    let outcome = book2.claim_reward(&id2, &p2, &mut full).unwrap();
    assert_eq!(outcome.status, RewardStatus::Claimed);
    assert!(outcome.escrowed.is_empty());
    assert_eq!(full.count_of("crystal"), outcome.delivered[0].qty);
    assert_eq!(
        book2.claim_reward(&id2, &p2, &mut full).unwrap_err(),
        EncounterError::AlreadyClaimed
    );
    assert_eq!(feedback(&book2, &id2).validate(), Ok(()));

    // Unknown-to-inventory reward (hide) is retained as escrow, never dropped.
    let p3 = pk(3);
    let (mut book3, id3) = started(TemplateId::SmallGame, &[p3.clone()], 1);
    kill_with_heavy(&mut book3, &id3, &p3);
    let mut inv3 = Inventory::new(&p3);
    let outcome = book3.claim_reward(&id3, &p3, &mut inv3).unwrap();
    assert_eq!(outcome.status, RewardStatus::Escrowed);
    assert_eq!(outcome.escrowed[0].item_id, "hide");
    assert_eq!(inv3.count_of("hide"), 0);
    assert_eq!(
        feedback(&book3, &id3).reward_for(&p3).unwrap().status,
        RewardStatus::Escrowed
    );
}

#[test]
fn peaceful_story_path_grants_story_only_and_no_material_reward() {
    let p1 = pk(1);
    let mut book = EncounterBook::new();
    let id = book
        .start(&req(TemplateId::SmallGame, &p1, &[p1.clone()], 3))
        .unwrap();
    let root_waiting = book.state_root();
    let preview = feedback(&book, &id).preview_reward(&p1).unwrap();
    assert!(preview.is_empty());
    assert_eq!(book.state_root(), root_waiting);
    // Claim before any outcome is rejected.
    let mut inv = Inventory::new(&p1);
    assert_eq!(
        book.claim_reward(&id, &p1, &mut inv).unwrap_err(),
        EncounterError::NoReward
    );
    let receipt = book
        .resolve_peaceful(&id, &p1, "story:boar_truce")
        .unwrap();
    assert!(!receipt.duplicate);
    assert_eq!(receipt.story_id, "story:boar_truce");
    let enc = feedback(&book, &id);
    assert!(enc.peaceful && enc.story_granted);
    assert_eq!(enc.phase, Phase::Victory);
    assert!(enc.reward_state.rewards.is_empty());
    assert!(!enc.reward_state.material_rewards_granted);
    assert!(enc.preview_reward(&p1).unwrap().is_empty());
    assert_eq!(
        book.claim_reward(&id, &p1, &mut inv).unwrap_err(),
        EncounterError::NoReward
    );
    assert_eq!(inv.count_of("hide"), 0);
    // Duplicate peaceful resolution is an idempotent no-op.
    let root = book.state_root();
    let dup = book
        .resolve_peaceful(&id, &p1, "story:boar_truce")
        .unwrap();
    assert!(dup.duplicate);
    assert_eq!(book.state_root(), root);
    // Settle consumes the generation once; rewards never materialize.
    book.settle(&id).unwrap();
    assert_eq!(
        book.claim_reward(&id, &p1, &mut inv).unwrap_err(),
        EncounterError::NoReward
    );
    assert_eq!(
        book.resolve_peaceful(&id, &p1, "story:other").unwrap_err(),
        EncounterError::BadPhase
    );
    let new_gen = StartRequest::new(
        target_for(TemplateId::SmallGame, 3),
        anchor(),
        &p1,
        &[&p1],
    );
    assert_eq!(
        book.start(&new_gen).unwrap_err(),
        EncounterError::GenerationConsumed
    );
    assert_eq!(feedback(&book, &id).validate(), Ok(()));
}

#[test]
fn turn_cap_ends_in_retreat_for_basic_and_boss_templates() {
    for (template, cap) in [
        (TemplateId::SmallGame, 12u32),
        (TemplateId::RuinGuardian, 24u32),
    ] {
        let p1 = pk(1);
        let (mut book, id) = started(template, &[p1.clone()], 1);
        for turn in 1..=cap {
            assert_eq!(feedback(&book, &id).phase, Phase::CollectChoices);
            assert_eq!(feedback(&book, &id).turn, turn);
            book.submit(&id, &p1, turn, Choice::Guard).unwrap();
        }
        let enc = feedback(&book, &id);
        assert_eq!(enc.phase, Phase::Retreat);
        assert_eq!(enc.closed_reason, Some(ClosedReason::TurnCap));
        assert_eq!(enc.turn, cap);
        assert_eq!(enc.resolved_turn_ids.len(), cap as usize);
        assert_eq!(enc.turn_outcomes.len(), cap as usize);
        assert!(enc.reward_state.rewards.is_empty());
        assert_eq!(enc.validate(), Ok(()));
    }
}

#[test]
fn serialization_roundtrip_preserves_state_and_root() {
    let p1 = pk(1);
    let p2 = pk(2);
    let mut book = EncounterBook::new();
    let mut start = req(TemplateId::BoarCharge, &p1, &[p1.clone(), p2.clone()], 4);
    start.inventory_snapshots.insert(
        p1.clone(),
        BTreeMap::from([("bandage".to_string(), 2u32)]),
    );
    let id = book.start(&start).unwrap();
    book.begin(&id).unwrap();
    // Partially collected turn: p1 selected, p2 has not.
    book.submit(
        &id,
        &p1,
        1,
        Choice::Attack {
            target: ENEMY_TARGET_ID.into(),
            style: AttackStyle::Light,
        },
    )
    .unwrap();
    let root = book.state_root();
    let enc = feedback(&book, &id);
    let json = serde_json::to_string(enc).unwrap();
    let back: Encounter = serde_json::from_str(&json).unwrap();
    assert_eq!(enc, &back);
    assert_eq!(back.state_root(), enc.state_root());
    assert_eq!(back.validate(), Ok(()));

    let book_json = serde_json::to_string(&book).unwrap();
    let book_back: EncounterBook = serde_json::from_str(&book_json).unwrap();
    assert_eq!(book_back, book);
    assert_eq!(book_back.state_root(), root);
    assert_eq!(book_back.validate(), Ok(()));

    // Resolving through the round-tripped book matches the original.
    let mut a = book.clone();
    let mut b = book_back;
    a.submit(&id, &p2, 1, Choice::Guard).unwrap();
    b.submit(&id, &p2, 1, Choice::Guard).unwrap();
    assert_eq!(a.state_root(), b.state_root());
    assert_eq!(feedback(&a, &id), feedback(&b, &id));

    // Serialized item consumption survives as well (consumed at resolution).
    let turn = feedback(&a, &id).turn;
    let hp = feedback(&a, &id).participants[&p1].hp;
    assert_eq!(feedback(&a, &id).phase, Phase::CollectChoices);
    assert!(hp < 100);
    a.submit(
        &id,
        &p1,
        turn,
        Choice::UseItem {
            item_ref: "bandage".into(),
        },
    )
    .unwrap();
    a.submit(&id, &p2, turn, Choice::Guard).unwrap();
    let enc = feedback(&a, &id);
    let back: Encounter = serde_json::from_str(&serde_json::to_string(enc).unwrap()).unwrap();
    assert_eq!(enc, &back);
    assert!(back.consumed_items.contains_key(&p1));
    assert_eq!(back.consumed_items[&p1]["bandage"], 1);
}
