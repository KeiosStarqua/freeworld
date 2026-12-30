use ed25519_dalek::{Signer, SigningKey};
use freeworld_world_game::village::*;
use std::collections::BTreeSet;

fn pk(n: u64) -> String {
    format!("{n:064x}")
}

fn key(seed: u8) -> (SigningKey, String) {
    let sk = SigningKey::from_bytes(&[seed; 32]);
    let p = hex::encode(sk.verifying_key().to_bytes());
    (sk, p)
}

fn b(pairs: &[(&str, u32)]) -> Bundle {
    pairs
        .iter()
        .map(|(item, qty)| (item.to_string(), *qty))
        .collect()
}

fn sign(sk: &SigningKey, terms: &HandoffTerms) -> String {
    let bytes = terms.signing_bytes().unwrap();
    hex::encode(sk.sign(&bytes).to_bytes())
}

fn land() -> LandRules {
    LandRules {
        roads: BTreeSet::from([(5, 5)]),
        spawns: BTreeSet::from([(0, 0)]),
    }
}

fn found(
    book: &mut VillageBook,
    id: &str,
    founder: &str,
    x: i32,
    z: i32,
    tick: u64,
) {
    book.found(
        id,
        founder,
        "Haven",
        claim_rect(x, z, 4, 4).unwrap(),
        b(&[("wood", 10), ("stone", 10)]),
        tick,
    )
    .unwrap();
}

#[test]
fn village_roles_policy_treasury_and_escalation() {
    let mut book = VillageBook::new(land());
    let owner = pk(1);
    let steward = pk(2);
    let member = pk(3);
    let outsider = pk(4);
    found(&mut book, "v1", &owner, 10, 10, 0);

    assert_eq!(book.villages["v1"].policy_version, 1);
    assert_eq!(book.villages["v1"].role_of(&owner), Role::Owner);
    assert_eq!(book.villages["v1"].role_of(&outsider), Role::Visitor);

    // Role matrix: owner has transfer, steward lacks it, builders/members are
    // narrower, visitors are gated by policy.
    for p in [
        Permission::Harvest,
        Permission::Build,
        Permission::Storage,
        Permission::Door,
        Permission::Membership,
        Permission::Invite,
        Permission::Kick,
        Permission::Transfer,
        Permission::TreasuryWithdraw,
        Permission::ProjectCreate,
        Permission::ProjectContribute,
    ] {
        assert!(Role::Owner.allows(p));
    }
    assert!(!Role::Steward.allows(Permission::Transfer));
    assert!(Role::Steward.allows(Permission::TreasuryWithdraw));
    assert!(Role::Builder.allows(Permission::Build));
    assert!(!Role::Builder.allows(Permission::Kick));
    assert!(!Role::Member.allows(Permission::Build));
    assert!(Role::Member.allows(Permission::ProjectContribute));
    assert!(!Role::Visitor.allows(Permission::Harvest));

    let v = &book.villages["v1"];
    assert!(!v.can(&outsider, Permission::Harvest));
    assert!(!v.can(&outsider, Permission::Build));

    // Invite and promote.
    book.invite(&owner, "v1", &steward, 1).unwrap();
    book.invite(&owner, "v1", &member, 2).unwrap();
    assert_eq!(book.villages["v1"].role_of(&member), Role::Member);

    // Malicious escalation attempts:
    // - a Member cannot manage roles at all;
    // - a Steward cannot promote a peer to Steward or transfer ownership;
    // - a Steward cannot touch the Owner or their own rank.
    assert_eq!(
        book.set_role(&member, "v1", &steward, Role::Builder, 3)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    book.set_role(&owner, "v1", &steward, Role::Steward, 4)
        .unwrap();
    assert_eq!(
        book.set_role(&steward, "v1", &member, Role::Steward, 5)
            .unwrap_err(),
        DomainError::InvalidRoleChange
    );
    assert_eq!(
        book.set_role(&steward, "v1", &owner, Role::Visitor, 5)
            .unwrap_err(),
        DomainError::InvalidRoleChange
    );
    assert_eq!(
        book.set_role(&steward, "v1", &steward, Role::Owner, 5)
            .unwrap_err(),
        DomainError::InvalidRoleChange
    );
    assert_eq!(
        book.kick(&member, "v1", &steward, 5).unwrap_err(),
        DomainError::Unauthorized
    );
    assert_eq!(
        book.kick(&steward, "v1", &owner, 5).unwrap_err(),
        DomainError::InvalidRoleChange
    );
    book.set_role(&owner, "v1", &steward, Role::Builder, 6)
        .unwrap();
    assert_eq!(book.villages["v1"].role_of(&steward), Role::Builder);
    book.set_role(&owner, "v1", &steward, Role::Steward, 7)
        .unwrap();

    // Private inventory is not modeled here; policy/role changes must never
    // move treasury funds.
    let treasury_before = book.villages["v1"].treasury.clone();
    let mut policy = book.villages["v1"].policy.clone();
    policy.visitor_harvest = true;
    assert_eq!(
        book.set_policy("v1", &steward, policy.clone(), 8)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    let version = book.set_policy("v1", &owner, policy.clone(), 9).unwrap();
    assert_eq!(version, 2);
    assert_eq!(book.villages["v1"].policy_version, 2);
    // Applying the identical policy is not a rule change.
    assert_eq!(book.set_policy("v1", &owner, policy.clone(), 10).unwrap(), 2);
    assert_eq!(book.villages["v1"].policy_version, 2);
    assert!(book.villages["v1"].can(&outsider, Permission::Harvest));
    assert_eq!(book.villages["v1"].treasury, treasury_before);

    // Treasury: deposits by members, withdrawals only by owner or owner-approved
    // steward, checked arithmetic, no admin mint.
    book.deposit(&member, "v1", b(&[("wood", 3)]), 11).unwrap();
    assert_eq!(
        book.villages["v1"].treasury,
        b(&[("wood", 13), ("stone", 10)])
    );
    let snap = book.villages["v1"].clone();
    assert_eq!(
        book.withdraw(&member, "v1", None, b(&[("wood", 1)]), 12)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    assert_eq!(book.villages["v1"], snap);
    assert_eq!(
        book.withdraw(&steward, "v1", None, b(&[("wood", 1)]), 12)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    assert_eq!(book.villages["v1"], snap);
    let wr = book
        .withdraw(&steward, "v1", Some(&owner), b(&[("wood", 2)]), 13)
        .unwrap();
    assert_eq!(wr.withdrawn, b(&[("wood", 2)]));
    assert_eq!(wr.approver.as_deref(), Some(owner.as_str()));
    assert_eq!(
        book.villages["v1"].treasury,
        b(&[("wood", 11), ("stone", 10)])
    );
    let wr = book
        .withdraw(&owner, "v1", Some(&owner), b(&[("stone", 4)]), 14)
        .unwrap();
    assert_eq!(wr.treasury_after, b(&[("wood", 11), ("stone", 6)]));
    let snap = book.villages["v1"].clone();
    assert_eq!(
        book.withdraw(&owner, "v1", None, b(&[("wood", 99)]), 15)
            .unwrap_err(),
        DomainError::InsufficientFunds
    );
    assert_eq!(book.villages["v1"], snap);

    // Overflow/zero deposits rejected.
    assert_eq!(
        book.deposit(&member, "v1", b(&[("wood", 0)]), 16)
            .unwrap_err(),
        DomainError::InvalidAmount
    );
    assert_eq!(
        book.deposit(&member, "v1", b(&[("wood", MAX_BUNDLE_QTY + 1)]), 16)
            .unwrap_err(),
        DomainError::InvalidAmount
    );

    // Open/closed admission.
    let mut closed = book.villages["v1"].policy.clone();
    closed.admission_open = false;
    assert_eq!(book.set_policy("v1", &owner, closed, 17).unwrap(), 3);
    let newcomer = pk(5);
    assert_eq!(
        book.join("v1", &newcomer, 18).unwrap_err(),
        DomainError::AdmissionClosed
    );
    book.request_join("v1", &newcomer, 18).unwrap();
    assert!(book.villages["v1"].membership_requests.contains(&newcomer));
    assert_eq!(
        book.approve_join(&member, "v1", &newcomer, Role::Member, 19)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    assert_eq!(
        book.approve_join(&steward, "v1", &newcomer, Role::Steward, 19)
            .unwrap_err(),
        DomainError::InvalidRoleChange
    );
    book.approve_join(&steward, "v1", &newcomer, Role::Member, 19)
        .unwrap();
    assert_eq!(book.villages["v1"].role_of(&newcomer), Role::Member);
    assert!(!book.villages["v1"].membership_requests.contains(&newcomer));

    // Owner cannot leave while others remain; sole member dissolves and frees.
    assert_eq!(
        book.leave("v1", &owner, 20).unwrap_err(),
        DomainError::MustTransferOwnership
    );
    book.leave("v1", &member, 20).unwrap();
    assert_eq!(book.villages["v1"].role_of(&member), Role::Visitor);
    book.validate().unwrap();
}

#[test]
fn claims_are_bounded_non_overlapping_and_respect_public_land() {
    let mut book = VillageBook::new(land());
    let owner = pk(1);
    let other = pk(2);
    let cost = b(&[("wood", 10), ("stone", 10)]);

    // Protected roads and spawn tiles reject claims.
    assert_eq!(
        book.found(
            "road",
            &owner,
            "Road",
            BTreeSet::from([(5, 5)]),
            cost.clone(),
            0
        )
        .unwrap_err(),
        DomainError::ProtectedLand
    );
    assert_eq!(
        book.found(
            "spawn",
            &owner,
            "Spawn",
            claim_rect(0, 0, 2, 2).unwrap(),
            cost.clone(),
            0
        )
        .unwrap_err(),
        DomainError::ProtectedLand
    );

    // Oversize/empty rectangles rejected before allocation.
    assert_eq!(
        claim_rect(0, 0, 65, 64).unwrap_err(),
        DomainError::ClaimTooLarge
    );
    assert_eq!(claim_rect(0, 0, 0, 4).unwrap_err(), DomainError::ClaimEmpty);
    let mut huge = BTreeSet::new();
    for i in 0..(MAX_CLAIM_TILES as i32 + 1) {
        huge.insert((i % 100, i / 100));
    }
    assert_eq!(
        book.found("huge", &owner, "Huge", huge, cost.clone(), 0)
            .unwrap_err(),
        DomainError::ClaimTooLarge
    );

    found(&mut book, "v1", &owner, 10, 10, 0);
    assert_eq!(
        book.found(
            "overlap",
            &other,
            "Overlap",
            claim_rect(12, 12, 4, 4).unwrap(),
            cost.clone(),
            0
        )
        .unwrap_err(),
        DomainError::ClaimOverlap
    );
    found(&mut book, "v2", &other, 20, 20, 0);

    // Expansion cannot overlap another village or protected roads.
    let mut cross = claim_rect(15, 15, 1, 1).unwrap();
    cross.insert((20, 20));
    assert_eq!(
        book.expand_claim(&owner, "v1", cross, 1).unwrap_err(),
        DomainError::ClaimOverlap
    );
    let mut on_road = BTreeSet::from([(16, 16)]);
    on_road.insert((5, 5));
    assert_eq!(
        book.expand_claim(&owner, "v1", on_road, 2).unwrap_err(),
        DomainError::ProtectedLand
    );
    // Unauthorized member cannot expand.
    book.invite(&owner, "v1", &pk(3), 3).unwrap();
    assert_eq!(
        book.expand_claim(&pk(3), "v1", claim_rect(16, 16, 1, 1).unwrap(), 4)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    // Valid bounded expansion.
    book.expand_claim(&owner, "v1", claim_rect(16, 16, 1, 1).unwrap(), 5)
        .unwrap();
    assert!(book.villages["v1"].claim.contains(&(16, 16)));
    book.validate().unwrap();

    // Sole owner leaving dissolves the village and releases the claim.
    let solo = pk(9);
    found(&mut book, "solo", &solo, 40, 40, 6);
    let claim = book.villages["solo"].claim.clone();
    assert_eq!(
        book.found("solo2", &other, "Solo2", claim.clone(), cost.clone(), 7)
            .unwrap_err(),
        DomainError::ClaimOverlap
    );
    book.leave("solo", &solo, 8).unwrap();
    assert!(!book.villages.contains_key("solo"));
    book.found("solo2", &other, "Solo2", claim, cost, 9)
        .unwrap();
    book.validate().unwrap();
}

#[test]
fn owner_transfer_requires_named_acceptance_and_recovery_is_explicit() {
    let mut book = VillageBook::new(land());
    let owner = pk(1);
    let successor = pk(2);
    let other = pk(3);
    found(&mut book, "v1", &owner, 10, 10, 0);
    book.invite(&owner, "v1", &successor, 1).unwrap();
    book.invite(&owner, "v1", &other, 2).unwrap();

    assert_eq!(
        book.propose_owner("v1", &successor, &other, 3)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    book.propose_owner("v1", &owner, &successor, 4).unwrap();
    assert_eq!(
        book.propose_owner("v1", &owner, &other, 4)
            .unwrap_err(),
        DomainError::PendingTransfer
    );
    // Only the named successor may accept; another member is rejected.
    assert_eq!(
        book.accept_owner("v1", &other, 5).unwrap_err(),
        DomainError::Unauthorized
    );
    assert_eq!(book.villages["v1"].role_of(&owner), Role::Owner);
    book.cancel_owner_transfer("v1", &owner).unwrap();
    assert_eq!(
        book.cancel_owner_transfer("v1", &owner).unwrap_err(),
        DomainError::NoPendingTransfer
    );
    book.propose_owner("v1", &owner, &successor, 6).unwrap();
    let receipt = book.accept_owner("v1", &successor, 7).unwrap();
    assert_eq!(receipt.from, owner);
    assert_eq!(receipt.to, successor);
    assert_eq!(book.villages["v1"].role_of(&successor), Role::Owner);
    assert_eq!(book.villages["v1"].role_of(&owner), Role::Steward);
    assert!(book.villages["v1"].pending_owner.is_none());
    assert_eq!(
        book.propose_owner("v1", &owner, &other, 8).unwrap_err(),
        DomainError::Unauthorized
    );
    book.validate().unwrap();

    // Explicit-tick Steward recovery protects against founder abandonment.
    let mut book = VillageBook::new(land());
    found(&mut book, "v2", &owner, 30, 30, 0);
    book.invite(&owner, "v2", &successor, 1).unwrap();
    book.set_role(&owner, "v2", &successor, Role::Steward, 2)
        .unwrap();
    book.deposit(&owner, "v2", b(&[("wood", 1)]), 5).unwrap();
    assert_eq!(
        book.recover_abandoned("v2", &successor, 1004).unwrap_err(),
        DomainError::NotExpired
    );
    assert_eq!(
        book.recover_abandoned("v2", &other, 1005).unwrap_err(),
        DomainError::Unauthorized
    );
    let receipt = book.recover_abandoned("v2", &successor, 1005).unwrap();
    assert_eq!(receipt.from, owner);
    assert_eq!(receipt.to, successor);
    assert_eq!(book.villages["v2"].role_of(&successor), Role::Owner);
    assert_eq!(book.villages["v2"].role_of(&owner), Role::Member);
    book.validate().unwrap();
}

#[test]
fn projects_contribute_once_complete_once_and_refund_exact() {
    let mut book = VillageBook::new(land());
    let owner = pk(1);
    let builder = pk(2);
    let member = pk(3);
    let visitor = pk(4);
    found(&mut book, "v1", &owner, 10, 10, 0);
    book.invite(&owner, "v1", &builder, 1).unwrap();
    book.set_role(&owner, "v1", &builder, Role::Steward, 2)
        .unwrap();
    book.invite(&owner, "v1", &member, 3).unwrap();

    // Only ProjectCreate roles can create; only known definitions.
    assert_eq!(
        book.create_project(
            &member,
            "v1",
            "p1",
            "mill",
            (20, 20),
            b(&[("wood", 10), ("stone", 4)]),
            4
        )
        .unwrap_err(),
        DomainError::Unauthorized
    );
    assert_eq!(
        book.create_project(
            &owner,
            "v1",
            "p1",
            "castle",
            (20, 20),
            b(&[("wood", 10)]),
            4
        )
        .unwrap_err(),
        DomainError::InvalidId
    );
    book.create_project(
        &owner,
        "v1",
        "p1",
        "mill",
        (20, 20),
        b(&[("wood", 10), ("stone", 4)]),
        5,
    )
    .unwrap();

    // Contributions are exact, bounded, effect-id unique, member-only.
    assert_eq!(
        book.contribute_project(&visitor, "v1", "p1", b(&[("wood", 1)]), "e0", 6)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    book.contribute_project(&member, "v1", "p1", b(&[("wood", 4)]), "e1", 7)
        .unwrap();
    let snap = book.villages["v1"].projects["p1"].clone();
    assert_eq!(
        book.contribute_project(&member, "v1", "p1", b(&[("wood", 1)]), "e1", 8)
            .unwrap_err(),
        DomainError::DuplicateEffect
    );
    assert_eq!(book.villages["v1"].projects["p1"], snap);
    assert_eq!(
        book.contribute_project(&member, "v1", "p1", b(&[("wood", 7)]), "e-over", 8)
            .unwrap_err(),
        DomainError::OverContribution
    );
    assert_eq!(book.villages["v1"].projects["p1"], snap);
    assert_eq!(
        book.contribute_project(&member, "v1", "p1", b(&[("crystal", 1)]), "e-wrong", 8)
            .unwrap_err(),
        DomainError::InvalidBundle
    );
    assert_eq!(book.villages["v1"].projects["p1"], snap);

    let receipt = book
        .contribute_project(
            &builder,
            "v1",
            "p1",
            b(&[("wood", 6), ("stone", 4)]),
            "e2",
            9,
        )
        .unwrap();
    assert_eq!(receipt.status, ProjectStatus::Funded);
    assert_eq!(receipt.funded_after, b(&[("wood", 10), ("stone", 4)]));
    assert_eq!(book.villages["v1"].projects["p1"].stage, 1);
    // Funded projects reject further contributions.
    assert_eq!(
        book.contribute_project(&member, "v1", "p1", b(&[("wood", 1)]), "e3", 10)
            .unwrap_err(),
        DomainError::InvalidTransition
    );

    // Completion is authorized once.
    assert_eq!(
        book.complete_project(&member, "v1", "p1", "done", 11)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    let done = book.complete_project(&builder, "v1", "p1", "done", 12).unwrap();
    assert!(done.completed);
    let p = book.villages["v1"].projects["p1"].clone();
    assert_eq!(p.status, ProjectStatus::Completed);
    assert_eq!(p.stage, 2);
    assert!(p.funded.is_empty());
    assert_eq!(p.completion_effect.as_deref(), Some("done"));
    assert_eq!(
        book.complete_project(&owner, "v1", "p1", "done2", 13)
            .unwrap_err(),
        DomainError::InvalidTransition
    );
    assert_eq!(
        book.cancel_project(&owner, "v1", "p1", "cancel-done", 13)
            .unwrap_err(),
        DomainError::InvalidTransition
    );
    assert_eq!(book.villages["v1"].projects["p1"], p);
    book.validate().unwrap();

    // Blocked project cancels with exact per-contributor refunds, once.
    book.create_project(
        &owner,
        "v1",
        "p2",
        "bridge",
        (21, 21),
        b(&[("wood", 6)]),
        14,
    )
    .unwrap();
    book.contribute_project(&member, "v1", "p2", b(&[("wood", 2)]), "p2-a", 15)
        .unwrap();
    book.contribute_project(&builder, "v1", "p2", b(&[("wood", 2)]), "p2-b", 16)
        .unwrap();
    assert_eq!(
        book.cancel_project(&member, "v1", "p2", "p2-cancel", 17)
            .unwrap_err(),
        DomainError::Unauthorized
    );
    book.block_project(&owner, "v1", "p2", "road closed", 17)
        .unwrap();
    assert_eq!(
        book.block_project(&owner, "v1", "p2", "again", 18)
            .unwrap_err(),
        DomainError::InvalidTransition
    );
    let cancel = book
        .cancel_project(&owner, "v1", "p2", "p2-cancel", 19)
        .unwrap();
    assert_eq!(
        cancel.refunds,
        std::collections::BTreeMap::from([
            (member.clone(), b(&[("wood", 2)])),
            (builder.clone(), b(&[("wood", 2)])),
        ])
    );
    let p2 = &book.villages["v1"].projects["p2"];
    assert_eq!(p2.status, ProjectStatus::Cancelled);
    assert!(p2.funded.is_empty());
    assert_eq!(
        book.cancel_project(&owner, "v1", "p2", "p2-cancel-2", 20)
            .unwrap_err(),
        DomainError::InvalidTransition
    );
    book.validate().unwrap();
}

#[test]
fn party_bounds_invites_kick_leave_and_deterministic_leader() {
    let mut book = PartyBook::default();
    let leader = pk(1);
    let p2 = pk(2);
    let p3 = pk(3);
    let p4 = pk(4);
    let p5 = pk(5);

    // Bounded 4..=8 capacity.
    assert_eq!(
        book.create(&leader, "p", MIN_PARTY_CAPACITY - 1).unwrap_err(),
        DomainError::InvalidAmount
    );
    assert_eq!(
        book.create(&leader, "p", MAX_PARTY_CAPACITY + 1).unwrap_err(),
        DomainError::InvalidAmount
    );
    book.create(&leader, "p", 4).unwrap();
    assert_eq!(
        book.create(&leader, "p2", 4).unwrap_err(),
        DomainError::AlreadyInParty
    );
    assert_eq!(
        book.invite(&leader, "p", &leader).unwrap_err(),
        DomainError::InvalidRoleChange
    );
    assert_eq!(
        book.invite(&p2, "p", &p3).unwrap_err(),
        DomainError::Unauthorized
    );
    // Invited but not accepted cannot act; duplicates rejected.
    book.invite(&leader, "p", &p2).unwrap();
    assert_eq!(
        book.invite(&leader, "p", &p2).unwrap_err(),
        DomainError::AlreadyExists
    );
    assert_eq!(
        book.accept(&p3, "p").unwrap_err(),
        DomainError::NotFound
    );
    book.accept(&p2, "p").unwrap();
    assert_eq!(
        book.accept(&p2, "p").unwrap_err(),
        DomainError::AlreadyInParty
    );
    book.invite(&leader, "p", &p3).unwrap();
    book.accept(&p3, "p").unwrap();
    book.invite(&leader, "p", &p4).unwrap();
    book.accept(&p4, "p").unwrap();
    // Full at capacity 4.
    assert_eq!(
        book.invite(&leader, "p", &p5).unwrap_err(),
        DomainError::CapacityFull
    );
    assert_eq!(book.party_of(&p3), Some("p"));
    assert_eq!(book.parties["p"].members.len(), 4);
    book.validate().unwrap();

    // Kick is leader-only; target leaves membership index.
    assert_eq!(
        book.kick(&p2, &p4).unwrap_err(),
        DomainError::Unauthorized
    );
    assert_eq!(
        book.kick(&leader, &leader).unwrap_err(),
        DomainError::InvalidRoleChange
    );
    book.kick(&leader, &p2).unwrap();
    assert_eq!(book.party_of(&p2), None);
    assert_eq!(book.kick(&leader, &p2).unwrap_err(), DomainError::NotMember);

    // Leader leaving promotes the lexicographically smallest remaining member.
    book.leave(&leader).unwrap();
    assert_eq!(book.parties["p"].leader, p3);
    assert_eq!(book.party_of(&leader), None);
    assert_eq!(book.party_of(&p3), Some("p"));
    book.validate().unwrap();

    // Remaining members leave; last leave dissolves the party.
    book.leave(&p4).unwrap();
    assert_eq!(book.parties["p"].leader, p3);
    assert_eq!(book.leave(&p2).unwrap_err(), DomainError::NotMember);
    assert_eq!(book.leave(&p3).unwrap(), ());
    assert_eq!(book.leave(&p3).unwrap_err(), DomainError::NotMember);
    assert!(!book.parties.contains_key("p"));
    assert_eq!(book.party_of(&p4), None);
    book.validate().unwrap();

    // Scoped membership: a member cannot accept into a second party.
    book.create(&p2, "a", 4).unwrap();
    book.create(&p3, "b", 4).unwrap();
    book.invite(&p2, "a", &p4).unwrap();
    book.accept(&p4, "a").unwrap();
    assert_eq!(
        book.invite(&p3, "b", &p4).unwrap_err(),
        DomainError::AlreadyInParty
    );
    book.validate().unwrap();
}

#[test]
fn market_partial_fills_races_cancel_and_expiry_conserve() {
    let seller = pk(10);
    let buyer1 = pk(11);
    let buyer2 = pk(12);
    let buyer3 = pk(13);
    let mut market = Market::new("m1").unwrap();
    market.deposit(&seller, b(&[("wood", 20)])).unwrap();
    market.deposit(&buyer1, b(&[("stone", 10)])).unwrap();
    market.deposit(&buyer2, b(&[("stone", 10)])).unwrap();
    let conserved = market.total_items().unwrap();
    assert_eq!(conserved, b(&[("wood", 20), ("stone", 20)]));

    let receipt = market
        .create_order(
            &seller,
            "o1",
            b(&[("wood", 2)]),
            b(&[("stone", 3)]),
            5,
            VisibilityPolicy::Public,
            Some(100),
            0,
            "create-1",
        )
        .unwrap();
    assert_eq!(receipt.escrow_locked, b(&[("wood", 10)]));
    assert_eq!(market.accounts[&seller], b(&[("wood", 10)]));
    market.validate().unwrap();
    assert_eq!(market.total_items().unwrap(), conserved);
    // Duplicate effect, duplicate order, and insufficient seller goods are
    // rejected without side effects.
    let snap = market.clone();
    assert_eq!(
        market
            .create_order(
                &seller,
                "o1b",
                b(&[("wood", 1)]),
                b(&[("stone", 1)]),
                1,
                VisibilityPolicy::Public,
                None,
                0,
                "create-1",
            )
            .unwrap_err(),
        DomainError::DuplicateEffect
    );
    assert_eq!(market, snap);
    assert_eq!(
        market
            .create_order(
                &seller,
                "o1",
                b(&[("wood", 1)]),
                b(&[("stone", 1)]),
                1,
                VisibilityPolicy::Public,
                None,
                0,
                "create-x",
            )
            .unwrap_err(),
        DomainError::AlreadyExists
    );
    assert_eq!(market, snap);
    let empty_seller = buyer3.clone();
    market
        .deposit(&empty_seller, b(&[("stone", 1)]))
        .unwrap();
    let conserved = market.total_items().unwrap();
    let snap = market.clone();
    assert_eq!(
        market
            .create_order(
                &empty_seller,
                "o-bad",
                b(&[("wood", 1)]),
                b(&[("stone", 1)]),
                1,
                VisibilityPolicy::Public,
                None,
                0,
                "create-bad",
            )
            .unwrap_err(),
        DomainError::InsufficientItems
    );
    assert_eq!(market, snap);

    // Partial fill arithmetic.
    let fill1 = market
        .fill_order(&buyer1, "o1", 2, "f1", 1)
        .unwrap();
    assert_eq!(fill1.qty, 2);
    assert_eq!(fill1.consumed_escrow, b(&[("wood", 4)]));
    assert_eq!(fill1.payment_bundle, b(&[("stone", 6)]));
    assert_eq!(fill1.filled_after, 2);
    assert_eq!(fill1.status_after, OrderStatus::PartiallyFilled);
    assert_eq!(
        market.accounts[&buyer1],
        b(&[("wood", 4), ("stone", 4)])
    );
    assert_eq!(
        market.accounts[&seller],
        b(&[("wood", 10), ("stone", 6)])
    );
    assert_eq!(
        market.orders["o1"].escrow_remaining,
        b(&[("wood", 6)])
    );
    assert_eq!(market.orders["o1"].version, 2);
    assert_eq!(market.total_items().unwrap(), conserved);

    market.fill_order(&buyer1, "o1", 1, "f2", 2).unwrap();
    assert_eq!(
        market.orders["o1"].escrow_remaining,
        b(&[("wood", 4)])
    );
    let snap = market.clone();
    assert_eq!(
        market
            .fill_order(&buyer2, "o1", 5, "f-over", 3)
            .unwrap_err(),
        DomainError::InsufficientItems
    );
    assert_eq!(market, snap);
    assert_eq!(
        market
            .fill_order(&buyer3, "o1", 1, "f-poor", 3)
            .unwrap_err(),
        DomainError::InsufficientFunds
    );
    assert_eq!(market, snap);
    let fill3 = market.fill_order(&buyer2, "o1", 2, "f3", 4).unwrap();
    assert_eq!(fill3.filled_after, 5);
    assert_eq!(fill3.status_after, OrderStatus::Filled);
    assert!(market.orders["o1"].escrow_remaining.is_empty());
    assert_eq!(
        market.accounts[&seller],
        b(&[("wood", 10), ("stone", 15)])
    );
    assert_eq!(market.accounts[&buyer1], b(&[("wood", 6), ("stone", 1)]));
    assert_eq!(market.accounts[&buyer2], b(&[("wood", 4), ("stone", 4)]));
    assert_eq!(market.total_items().unwrap(), conserved);
    assert_eq!(
        market
            .fill_order(&buyer1, "o1", 1, "f-late", 5)
            .unwrap_err(),
        DomainError::InvalidTransition
    );
    market.validate().unwrap();

    // Cancel only seller, only remaining escrow, once.
    market
        .create_order(
            &seller,
            "o2",
            b(&[("wood", 2)]),
            b(&[("stone", 1)]),
            3,
            VisibilityPolicy::PartyScoped,
            Some(200),
            70,
            "create-2",
        )
        .unwrap();
    market.fill_order(&buyer1, "o2", 1, "f4", 71).unwrap();
    assert_eq!(
        market.orders["o2"].escrow_remaining,
        b(&[("wood", 4)])
    );
    let snap = market.clone();
    assert_eq!(
        market.cancel_order(&buyer1, "o2", "c-wrong").unwrap_err(),
        DomainError::Unauthorized
    );
    assert_eq!(market, snap);
    let cancel = market.cancel_order(&seller, "o2", "cancel-2").unwrap();
    assert_eq!(cancel.refunded, b(&[("wood", 4)]));
    assert_eq!(cancel.filled, 1);
    assert_eq!(cancel.status, OrderStatus::Cancelled);
    assert_eq!(market.accounts[&seller], b(&[("wood", 8), ("stone", 16)]));
    assert!(market.orders["o2"].escrow_remaining.is_empty());
    assert_eq!(market.total_items().unwrap(), conserved);
    assert_eq!(
        market.cancel_order(&seller, "o2", "cancel-3").unwrap_err(),
        DomainError::InvalidTransition
    );
    assert_eq!(
        market.fill_order(&buyer2, "o2", 1, "f-after-cancel", 72).unwrap_err(),
        DomainError::InvalidTransition
    );
    market.validate().unwrap();

    // Explicit deterministic expiry; no wall clock.
    market
        .create_order(
            &seller,
            "o3",
            b(&[("wood", 1)]),
            b(&[("stone", 1)]),
            2,
            VisibilityPolicy::Public,
            Some(50),
            10,
            "create-3",
        )
        .unwrap();
    market.fill_order(&buyer2, "o3", 1, "f5", 20).unwrap();
    assert_eq!(market.orders["o3"].escrow_remaining, b(&[("wood", 1)]));
    let snap = market.clone();
    assert_eq!(
        market.expire_order("o3", 49).unwrap_err(),
        DomainError::NotExpired
    );
    assert_eq!(market, snap);
    assert_eq!(
        market.fill_order(&buyer2, "o3", 1, "f6", 50).unwrap_err(),
        DomainError::ExpiredOrder
    );
    assert_eq!(market, snap);
    let expired = market.expire_order("o3", 50).unwrap();
    assert_eq!(expired.refunded, b(&[("wood", 1)]));
    assert_eq!(expired.status, OrderStatus::Expired);
    assert_eq!(market.orders["o3"].status, OrderStatus::Expired);
    assert!(market.orders["o3"].escrow_remaining.is_empty());
    assert_eq!(market.total_items().unwrap(), conserved);
    assert_eq!(
        market.expire_order("o3", 51).unwrap_err(),
        DomainError::InvalidTransition
    );
    assert_eq!(
        market.fill_order(&buyer2, "o3", 1, "f7", 51).unwrap_err(),
        DomainError::InvalidTransition
    );
    market
        .create_order(
            &seller,
            "o4",
            b(&[("wood", 1)]),
            b(&[("stone", 1)]),
            1,
            VisibilityPolicy::Public,
            None,
            60,
            "create-4",
        )
        .unwrap();
    assert_eq!(
        market.expire_order("o4", 1000).unwrap_err(),
        DomainError::NoExpiryPolicy
    );
    market.validate().unwrap();

    // Simultaneous buy/cancel and last-unit races: whichever canonical action
    // arrives first wins; the loser fails unchanged and conservation holds.
    market.deposit(&buyer1, b(&[("stone", 5)])).unwrap();
    market.deposit(&buyer2, b(&[("stone", 5)])).unwrap();
    market
        .create_order(
            &seller,
            "o5",
            b(&[("wood", 1)]),
            b(&[("stone", 1)]),
            1,
            VisibilityPolicy::Public,
            None,
            80,
            "create-5",
        )
        .unwrap();
    let conserved = market.total_items().unwrap();
    let base = market.clone();
    let mut buy_first = base.clone();
    assert!(buy_first.fill_order(&buyer1, "o5", 1, "race-b1", 81).is_ok());
    assert_eq!(
        buy_first
            .fill_order(&buyer2, "o5", 1, "race-b2", 81)
            .unwrap_err(),
        DomainError::InvalidTransition
    );
    assert_eq!(buy_first.total_items().unwrap(), conserved);
    buy_first.validate().unwrap();

    let mut other_first = base.clone();
    assert!(other_first
        .fill_order(&buyer2, "o5", 1, "race-b2", 81)
        .is_ok());
    assert_eq!(
        other_first
            .fill_order(&buyer1, "o5", 1, "race-b1", 81)
            .unwrap_err(),
        DomainError::InvalidTransition
    );
    assert_eq!(other_first.total_items().unwrap(), conserved);
    other_first.validate().unwrap();

    // Cancel wins vs fill race.
    let mut cancel_first = base.clone();
    assert!(cancel_first.cancel_order(&seller, "o5", "race-c").is_ok());
    assert_eq!(
        cancel_first
            .fill_order(&buyer1, "o5", 1, "race-b1", 82)
            .unwrap_err(),
        DomainError::InvalidTransition
    );
    assert_eq!(cancel_first.total_items().unwrap(), conserved);
    cancel_first.validate().unwrap();
    assert_eq!(conserved, market.total_items().unwrap());
}

#[test]
fn handoff_requires_two_signatures_and_checks_capacity() {
    let (sk_a, a) = key(21);
    let (sk_b, b_pk) = key(22);
    let (sk_c, c) = key(23);
    let mut book = HandoffBook::default();
    book.open_account(&a, 10).unwrap();
    book.open_account(&b_pk, 4).unwrap();
    book.open_account(&c, 10).unwrap();
    book.deposit(&a, b(&[("wood", 5)])).unwrap();
    book.deposit(&b_pk, b(&[("stone", 4)])).unwrap();
    let conserved = {
        let mut total = Bundle::new();
        for acc in book.accounts.values() {
            total = bundle_add(&total, &acc.items).unwrap();
        }
        total
    };
    assert_eq!(conserved, b(&[("wood", 5), ("stone", 4)]));

    // Gift to a full account is rejected without griefing the recipient.
    let gift = HandoffTerms {
        id: "gift-1".into(),
        proposer: a.clone(),
        counterparty: b_pk.clone(),
        give: b(&[("wood", 1)]),
        want: Bundle::new(),
    };
    let good_sig = sign(&sk_a, &gift);
    assert_eq!(
        book.propose(gift.clone(), "00").unwrap_err(),
        DomainError::InvalidSignature
    );
    book.propose(gift.clone(), &good_sig).unwrap();
    let snap = book.clone();
    assert_eq!(
        book.accept("gift-1", &sign(&sk_b, &gift)).unwrap_err(),
        DomainError::InsufficientCapacity
    );
    assert_eq!(book, snap);
    assert_eq!(book.offers["gift-1"].status, HandoffStatus::Pending);
    // Only the proposer can cancel, with the proposer's signature.
    assert_eq!(
        book.cancel("gift-1", &c, &sign(&sk_c, &gift)).unwrap_err(),
        DomainError::Unauthorized
    );
    book.cancel("gift-1", &a, &good_sig).unwrap();
    assert_eq!(
        book.accept("gift-1", &sign(&sk_b, &gift)).unwrap_err(),
        DomainError::InvalidTransition
    );
    book.validate().unwrap();

    // Two-signature barter; both balances and capacity validated atomically.
    let trade = HandoffTerms {
        id: "trade-1".into(),
        proposer: a.clone(),
        counterparty: b_pk.clone(),
        give: b(&[("wood", 2)]),
        want: b(&[("stone", 2)]),
    };
    let sig_a = sign(&sk_a, &trade);
    let sig_b = sign(&sk_b, &trade);
    book.propose(trade.clone(), &sig_a).unwrap();
    assert_eq!(
        book.accept("trade-1", &sign(&sk_c, &trade)).unwrap_err(),
        DomainError::InvalidSignature
    );
    let receipt = book.accept("trade-1", &sig_b).unwrap();
    assert_eq!(receipt.delivered, b(&[("wood", 2)]));
    assert_eq!(receipt.received, b(&[("stone", 2)]));
    assert_eq!(
        book.accounts[&a].items,
        b(&[("wood", 3), ("stone", 2)])
    );
    assert_eq!(
        book.accounts[&b_pk].items,
        b(&[("wood", 2), ("stone", 2)])
    );
    assert_eq!(
        book.offers["trade-1"].status,
        HandoffStatus::Accepted
    );
    assert_eq!(book.offers["trade-1"].version, 2);
    assert_eq!(
        book.accept("trade-1", &sig_b).unwrap_err(),
        DomainError::InvalidTransition
    );
    let total = {
        let mut total = Bundle::new();
        for acc in book.accounts.values() {
            total = bundle_add(&total, &acc.items).unwrap();
        }
        total
    };
    assert_eq!(total, conserved);
    book.validate().unwrap();

    // Insufficient goods and insufficient payment leave state unchanged.
    let poor_give = HandoffTerms {
        id: "trade-2".into(),
        proposer: a.clone(),
        counterparty: c.clone(),
        give: b(&[("wood", 9)]),
        want: Bundle::new(),
    };
    book.propose(poor_give.clone(), &sign(&sk_a, &poor_give))
        .unwrap();
    let snap = book.clone();
    assert_eq!(
        book.accept("trade-2", &sign(&sk_c, &poor_give))
            .unwrap_err(),
        DomainError::InsufficientItems
    );
    assert_eq!(book, snap);
    let poor_want = HandoffTerms {
        id: "trade-3".into(),
        proposer: a.clone(),
        counterparty: c.clone(),
        give: b(&[("wood", 1)]),
        want: b(&[("stone", 5)]),
    };
    book.propose(poor_want.clone(), &sign(&sk_a, &poor_want))
        .unwrap();
    let snap = book.clone();
    assert_eq!(
        book.accept("trade-3", &sign(&sk_c, &poor_want))
            .unwrap_err(),
        DomainError::InsufficientItems
    );
    assert_eq!(book, snap);

    // Bounded payloads.
    let mut huge = Bundle::new();
    for i in 0..(MAX_BUNDLE_ENTRIES + 1) {
        huge.insert(format!("item{i}"), 1);
    }
    let dummy = "0".repeat(128);
    let oversized = HandoffTerms {
        id: "gift-2".into(),
        proposer: a.clone(),
        counterparty: b_pk.clone(),
        give: huge,
        want: Bundle::new(),
    };
    assert_eq!(
        book.propose(oversized, &dummy).unwrap_err(),
        DomainError::BundleTooLarge
    );
    let long_id = HandoffTerms {
        id: "x".repeat(MAX_ID_LEN + 1),
        proposer: a.clone(),
        counterparty: b_pk.clone(),
        give: b(&[("wood", 1)]),
        want: Bundle::new(),
    };
    assert_eq!(
        book.propose(long_id, &dummy).unwrap_err(),
        DomainError::InvalidId
    );
    let self_trade = HandoffTerms {
        id: "self".into(),
        proposer: a.clone(),
        counterparty: a.clone(),
        give: b(&[("wood", 1)]),
        want: Bundle::new(),
    };
    assert_eq!(
        book.propose(self_trade, &dummy).unwrap_err(),
        DomainError::InvalidRoleChange
    );
    book.validate().unwrap();
}

fn build_replay_state() -> (VillageBook, PartyBook, Market, HandoffBook) {
    let owner = pk(1);
    let steward = pk(2);
    let member = pk(3);
    let seller = pk(10);
    let buyer = pk(11);
    let (sk_a, a) = key(31);
    let (sk_b, b_pk) = key(32);

    let mut villages = VillageBook::new(land());
    found(&mut villages, "v1", &owner, 10, 10, 0);
    villages.invite(&owner, "v1", &steward, 1).unwrap();
    villages
        .set_role(&owner, "v1", &steward, Role::Steward, 2)
        .unwrap();
    villages.invite(&owner, "v1", &member, 3).unwrap();
    let mut policy = villages.villages["v1"].policy.clone();
    policy.visitor_door = true;
    villages.set_policy("v1", &owner, policy, 4).unwrap();
    villages
        .deposit(&member, "v1", b(&[("wood", 2)]), 5)
        .unwrap();
    villages
        .create_project(
            &owner,
            "v1",
            "p1",
            "well",
            (12, 12),
            b(&[("wood", 4), ("stone", 2)]),
            6,
        )
        .unwrap();
    villages
        .contribute_project(&steward, "v1", "p1", b(&[("wood", 2)]), "c1", 7)
        .unwrap();
    villages
        .contribute_project(&member, "v1", "p1", b(&[("wood", 2), ("stone", 2)]), "c2", 8)
        .unwrap();
    villages
        .complete_project(&owner, "v1", "p1", "complete-1", 9)
        .unwrap();

    let mut parties = PartyBook::default();
    parties.create(&owner, "party", 4).unwrap();
    parties.invite(&owner, "party", &steward).unwrap();
    parties.accept(&steward, "party").unwrap();
    parties.invite(&owner, "party", &member).unwrap();
    parties.accept(&member, "party").unwrap();

    let mut market = Market::new("m1").unwrap();
    market.deposit(&seller, b(&[("wood", 20)])).unwrap();
    market.deposit(&buyer, b(&[("stone", 10)])).unwrap();
    market
        .create_order(
            &seller,
            "o1",
            b(&[("wood", 2)]),
            b(&[("stone", 3)]),
            5,
            VisibilityPolicy::VillageScoped,
            Some(100),
            0,
            "create-1",
        )
        .unwrap();
    market.fill_order(&buyer, "o1", 2, "fill-1", 1).unwrap();

    let mut handoffs = HandoffBook::default();
    handoffs.open_account(&a, 10).unwrap();
    handoffs.open_account(&b_pk, 10).unwrap();
    handoffs.deposit(&a, b(&[("wood", 5)])).unwrap();
    handoffs.deposit(&b_pk, b(&[("stone", 4)])).unwrap();
    let terms = HandoffTerms {
        id: "h1".into(),
        proposer: a.clone(),
        counterparty: b_pk.clone(),
        give: b(&[("wood", 2)]),
        want: b(&[("stone", 2)]),
    };
    handoffs
        .propose(terms.clone(), &sign(&sk_a, &terms))
        .unwrap();
    handoffs.accept("h1", &sign(&sk_b, &terms)).unwrap();

    (villages, parties, market, handoffs)
}

#[test]
fn serde_roundtrip_and_replay_determinism() {
    let (villages, parties, market, handoffs) = build_replay_state();
    villages.validate().unwrap();
    parties.validate().unwrap();
    market.validate().unwrap();
    handoffs.validate().unwrap();

    let vj = serde_json::to_string(&villages).unwrap();
    let pj = serde_json::to_string(&parties).unwrap();
    let mj = serde_json::to_string(&market).unwrap();
    let hj = serde_json::to_string(&handoffs).unwrap();
    assert_eq!(
        serde_json::from_str::<VillageBook>(&vj).unwrap(),
        villages
    );
    assert_eq!(serde_json::from_str::<PartyBook>(&pj).unwrap(), parties);
    assert_eq!(serde_json::from_str::<Market>(&mj).unwrap(), market);
    assert_eq!(serde_json::from_str::<HandoffBook>(&hj).unwrap(), handoffs);

    // Replaying the same action sequence on a fresh instance yields identical
    // state, revisions and serialized bytes.
    let (villages2, parties2, market2, handoffs2) = build_replay_state();
    assert_eq!(serde_json::to_string(&villages2).unwrap(), vj);
    assert_eq!(serde_json::to_string(&parties2).unwrap(), pj);
    assert_eq!(serde_json::to_string(&market2).unwrap(), mj);
    assert_eq!(serde_json::to_string(&handoffs2).unwrap(), hj);
    assert_eq!(villages2, villages);
    assert_eq!(parties2, parties);
    assert_eq!(market2, market);
    assert_eq!(handoffs2, handoffs);
    assert_eq!(market.revision, market2.revision);
}
