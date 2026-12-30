use ed25519_dalek::{Signer, SigningKey};
use freeworld_world_game::canonical;
use freeworld_world_game::encounter::{
    AttackStyle, CombatantStatus, Phase, RewardStatus, ENEMY_TARGET_ID,
};
use freeworld_world_game::game::{Action, Game, Player};
use freeworld_world_game::inventory::{self, EquipmentSlot, InventoryAction};
use freeworld_world_game::profile::Profile;
use freeworld_world_game::village::{
    Bundle, HandoffTerms, Role, VillagePolicy, VisibilityPolicy,
};
use freeworld_world_game::{json, Log, Packet};
use freeworld_worldgen::sites::SiteDescriptor;
use std::collections::BTreeMap;

fn pk(n: u64) -> String {
    format!("{n:064x}")
}

fn key(seed: u8) -> (SigningKey, String) {
    let sk = SigningKey::from_bytes(&[seed; 32]);
    let p = hex::encode(sk.verifying_key().to_bytes());
    (sk, p)
}

fn profile(canonical: bool) -> Profile {
    Profile {
        seed: 7351,
        yield_rate: 1,
        grow: 2,
        commons: false,
        canonical,
        #[cfg(terrace_profile)]
        terrain_profile: 0,
    }
}

fn fresh(canonical: bool) -> Game {
    Game::new(profile(canonical))
}

fn player(pk: &str, bag: &[(&str, u32)]) -> Player {
    let mut p = Player {
        name: "Test".into(),
        realm: "haven".into(),
        ..Default::default()
    };
    for (item, qty) in bag {
        p.bag.insert((*item).to_string(), *qty);
    }
    p.inventory = inventory::migrate_legacy_bag(pk, &p.bag).unwrap();
    p
}

fn apply(game: &mut Game, id: &str, pk: &str, action: Action) -> Result<(), &'static str> {
    game.apply(id, pk, "haven", &action)
}

fn state(game: &Game) -> serde_json::Value {
    serde_json::to_value(game).unwrap()
}

fn bundle(pairs: &[(&str, u32)]) -> Bundle {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_string(), *v))
        .collect()
}

fn encounter_with_generation(game: &Game, generation: u64) -> String {
    game.encounters
        .encounters
        .iter()
        .find(|(_, e)| e.target.enemy_generation == generation)
        .map(|(id, _)| id.clone())
        .unwrap()
}

fn ruins_site() -> SiteDescriptor {
    for cz in (-2..=2).map(|i| i * 512) {
        for cx in (-2..=2).map(|i| i * 512) {
            if let Some(site) = canonical::sites_near(cx, cz, 512)
                .into_iter()
                .find(|s| s.template_id == "ruins")
            {
                return site;
            }
        }
    }
    panic!("no canonical ruins site found");
}

// ---------------------------------------------------------------------------
// Legacy migration and replay parity
// ---------------------------------------------------------------------------

fn sign_legacy(seed: u8, parent: &str, action: Action) -> Packet {
    let domain = "freeworld/v1/test";
    let sk = SigningKey::from_bytes(&[seed; 32]);
    let pk = hex::encode(sk.verifying_key().to_bytes());
    let m = serde_json::to_string(&(domain, pk, "haven", parent, action)).unwrap();
    let s = hex::encode(sk.sign(m.as_bytes()).to_bytes());
    Packet { m, s }
}

#[test]
fn legacy_bag_migration_and_old_packet_replay_parity() {
    let legacy = r#"{
        "players": {
            "1111111111111111111111111111111111111111111111111111111111111111": {
                "name": "Scout 11111",
                "realm": "haven",
                "bag": {"wood": 2, "bread": 1},
                "homes": {},
                "memberships": {}
            }
        },
        "realms": {
            "haven": {
                "name": "Haven",
                "seed": 7351,
                "yield_rate": 1,
                "grow": 2,
                "commons": false,
                "by": "",
                "buildings": {},
                "cleared": [],
                "nations": {},
                "trades": {},
                "notes": {}
            }
        },
        "designs": {},
        "history": []
    }"#;
    let p1 = hex::encode(
        SigningKey::from_bytes(&[9u8; 32])
            .verifying_key()
            .to_bytes(),
    );
    let legacy = legacy.replace(&"1".repeat(64), &p1);
    let mut game: Game = serde_json::from_str(&legacy).unwrap();
    let restored = &game.players[&p1];
    assert_eq!(restored.inventory.owner, p1);
    assert_eq!(restored.inventory.item_totals(), restored.bag);
    assert_eq!(restored.inventory.count_of("wood"), 2);
    assert_eq!(restored.inventory.count_of("bread"), 1);
    game.validate().unwrap();

    // Old signed Craft and Eat packets consume from the migrated canonical inventory.
    let craft_pkt = sign_legacy(9, "root", Action::Craft("plank".into()));
    let craft_msg = craft_pkt.decode("freeworld/v1/test", true).unwrap();
    game.apply(&craft_pkt.id(), &craft_msg.1, &craft_msg.2, &craft_msg.4)
        .unwrap();
    let eat_pkt = sign_legacy(9, &craft_pkt.id(), Action::Eat("bread".into()));
    let eat_msg = eat_pkt.decode("freeworld/v1/test", true).unwrap();
    game.apply(&eat_pkt.id(), &eat_msg.1, &eat_msg.2, &eat_msg.4)
        .unwrap();
    let player = &game.players[&p1];
    assert_eq!(player.bag.get("plank").copied(), Some(2));
    assert!(!player.bag.contains_key("wood"));
    assert!(!player.bag.contains_key("bread"));
    assert_eq!(player.inventory.item_totals(), player.bag);
    assert_eq!(player.survival.hunger, 100);
    game.validate().unwrap();

    // Signed legacy Gather/Craft packets replay identically through the new rules.
    let domain = "freeworld/v1/test";
    let build_log = || {
        let a = sign_legacy(7, "root", Action::Gather(0, 7));
        let b = sign_legacy(7, &a.id(), Action::Craft("plank".into()));
        let c = sign_legacy(7, &b.id(), Action::Gather(2, 7));
        vec![a, b, c]
    };
    let mut forward = Log::default();
    forward.append(domain, build_log(), true).unwrap();
    let mut again = Log::default();
    again.append(domain, build_log(), true).unwrap();
    let v1 = forward.view(domain).unwrap();
    let v2 = again.view(domain).unwrap();
    assert!(v1.rejected.is_empty(), "{:?}", v1.rejected);
    assert_eq!(json(&v1), json(&v2));
    let signer = SigningKey::from_bytes(&[7u8; 32]);
    let pk7 = hex::encode(signer.verifying_key().to_bytes());
    let p = &v1.game.players[&pk7];
    assert_eq!(p.bag.get("wood").copied(), Some(1));
    assert_eq!(p.bag.get("plank").copied(), Some(2));
    assert_eq!(p.inventory.item_totals(), p.bag);
    assert!(p.inventory.owner == pk7);
    v1.game.validate().unwrap();
}

#[test]
fn old_player_projection_serializes_inventory_survival_progress() {
    let legacy_player = r#"{
        "name": "Scout 12345",
        "realm": "haven",
        "bag": {"wood": 2},
        "homes": {},
        "memberships": {}
    }"#;
    let p: Player = serde_json::from_str(legacy_player).unwrap();
    let encoded = serde_json::to_value(&p).unwrap();
    assert!(encoded.get("inventory").is_some());
    assert!(encoded["inventory"].get("slots").is_some());
    assert!(encoded["inventory"].get("equipment").is_some());
    assert!(encoded["inventory"].get("unique_items").is_some());
    assert!(encoded["inventory"].get("weight_100").is_some());
    assert!(encoded.get("survival").is_some());
    assert!(encoded.get("progress").is_some());
    assert!(encoded.get("bag").is_some());
}

// ---------------------------------------------------------------------------
// Inventory, equipment, durability, drops, chests
// ---------------------------------------------------------------------------

#[test]
fn inventory_move_split_equip_use_and_rejections_are_atomic() {
    let mut game = fresh(false);
    let p = pk(1);
    game.players
        .insert(p.clone(), player(&p, &[("wood", 10), ("stone", 5), ("axe", 1), ("berries", 2)]));
    let wood_slot = game.players[&p].inventory.find_slot("wood").unwrap();
    let free = game.players[&p].inventory.first_free_slot().unwrap();
    apply(
        &mut game,
        "mv1",
        &p,
        Action::Inventory(InventoryAction::MoveStack {
            from: wood_slot,
            to: free,
            count: 4,
        }),
    )
    .unwrap();
    assert_eq!(game.players[&p].inventory.count_of("wood"), 10);
    assert_eq!(game.players[&p].bag.get("wood").copied(), Some(10));
    let split_to = game.players[&p].inventory.first_free_slot().unwrap();
    apply(
        &mut game,
        "sp1",
        &p,
        Action::Inventory(InventoryAction::SplitStack {
            from: wood_slot,
            to: split_to,
            count: 2,
        }),
    )
    .unwrap();
    assert_eq!(game.players[&p].inventory.count_of("wood"), 10);
    apply(
        &mut game,
        "mg1",
        &p,
        Action::Inventory(InventoryAction::MergeStack {
            from: split_to,
            to: wood_slot,
        }),
    )
    .unwrap();
    assert_eq!(game.players[&p].inventory.count_of("wood"), 10);
    // Invalid move/atomic rejection leaves serialized state unchanged.
    let before = state(&game);
    assert!(apply(
        &mut game,
        "bad-mv",
        &p,
        Action::Inventory(InventoryAction::MoveStack {
            from: wood_slot,
            to: 99,
            count: 1,
        }),
    )
    .is_err());
    assert!(apply(
        &mut game,
        "bad-grant",
        &p,
        Action::Inventory(InventoryAction::Grant {
            effect_id: "cheat".into(),
            item_id: "crystal".into(),
            qty: 99,
        }),
    )
    .is_err());
    assert!(apply(
        &mut game,
        "bad-pickup",
        &p,
        Action::Inventory(InventoryAction::Drop {
            slot_id: wood_slot,
            count: 1,
        }),
    )
    .is_err());
    assert_eq!(state(&game), before);

    // Equip / unequip unique tool.
    let axe_slot = game.players[&p].inventory.find_slot("axe").unwrap();
    apply(
        &mut game,
        "eq1",
        &p,
        Action::Inventory(InventoryAction::Equip {
            slot_id: axe_slot,
            target: EquipmentSlot::MainHand,
        }),
    )
    .unwrap();
    assert!(game.players[&p].inventory.equipment.contains_key(&EquipmentSlot::MainHand));
    assert_eq!(game.players[&p].bag.get("axe").copied(), Some(1));
    apply(
        &mut game,
        "ue1",
        &p,
        Action::Inventory(InventoryAction::Unequip {
            from: EquipmentSlot::MainHand,
            to: 20,
        }),
    )
    .unwrap();
    assert!(game.players[&p].inventory.equipment.is_empty());
    assert_eq!(game.players[&p].inventory.count_of("axe"), 1);

    // UseItem consumes food exactly once and applies Survival::eat.
    let berry_slot = game.players[&p].inventory.find_slot("berries").unwrap();
    let hunger_before = game.players[&p].survival.hunger;
    apply(
        &mut game,
        "use1",
        &p,
        Action::Inventory(InventoryAction::UseItem {
            slot_id: berry_slot,
        }),
    )
    .unwrap();
    assert_eq!(game.players[&p].survival.hunger, hunger_before + 8);
    assert_eq!(game.players[&p].inventory.count_of("berries"), 1);
    assert_eq!(game.players[&p].bag.get("berries").copied(), Some(1));
    // Hunger full: rejected without consuming the second berry.
    game.players.get_mut(&p).unwrap().survival.hunger = 100;
    let full = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "use2",
            &p,
            Action::Inventory(InventoryAction::UseItem {
                slot_id: berry_slot,
            }),
        ),
        Err("Hunger is already full")
    );
    assert_eq!(state(&game), full);
    assert_eq!(game.players[&p].inventory.count_of("berries"), 1);
    // Unknown/non-consumable item rejected without mutation.
    let stone_slot = game.players[&p].inventory.find_slot("stone").unwrap();
    let snap = state(&game);
    assert!(apply(
        &mut game,
        "use3",
        &p,
        Action::Inventory(InventoryAction::UseItem {
            slot_id: stone_slot,
        }),
    )
    .is_err());
    assert_eq!(state(&game), snap);
    game.validate().unwrap();
}

#[test]
fn tool_bonus_durability_repair_and_salvage() {
    let mut game = fresh(false);
    let p = pk(2);
    game.players.insert(p.clone(), player(&p, &[("axe", 1)]));
    // Rejected gather leaves durability untouched.
    assert_eq!(apply(&mut game, "g0", &p, Action::Gather(0, 8)), Err("No resource on this tile"));
    let durability = |g: &Game| {
        let inv = &g.players[&p].inventory;
        inv.unique_items.values().next().unwrap().durability
    };
    assert_eq!(durability(&game), 100);
    // Accepted gather spends one durability and adds the +2 tool bonus.
    apply(&mut game, "g1", &p, Action::Gather(0, 7)).unwrap();
    assert_eq!(durability(&game), 99);
    assert_eq!(game.players[&p].bag.get("wood").copied(), Some(5));
    // Repeating the same tile is rejected and consumes no durability.
    assert_eq!(apply(&mut game, "g2", &p, Action::Gather(0, 7)), Err("Already gathered"));
    assert_eq!(durability(&game), 99);

    // Equipped tool is used and equipped tools can't be repaired directly;
    // unequip then repair at the anvil of the inventory API.
    let axe_slot = game.players[&p].inventory.find_slot("axe").unwrap();
    apply(
        &mut game,
        "eq",
        &p,
        Action::Inventory(InventoryAction::Equip {
            slot_id: axe_slot,
            target: EquipmentSlot::MainHand,
        }),
    )
    .unwrap();
    let stone_before = game.players[&p].inventory.count_of("stone");
    assert_eq!(
        apply(
            &mut game,
            "repair-equipped",
            &p,
            Action::Inventory(InventoryAction::Repair {
                slot_id: axe_slot,
                units: 1,
            }),
        ),
        Err("Empty slot")
    );
    apply(
        &mut game,
        "uneq",
        &p,
        Action::Inventory(InventoryAction::Unequip {
            from: EquipmentSlot::MainHand,
            to: 10,
        }),
    )
    .unwrap();
    // Need repair material (stone) in inventory.
    game.players.get_mut(&p).unwrap().bag.insert("stone".into(), 2);
    apply(
        &mut game,
        "repair",
        &p,
        Action::Inventory(InventoryAction::Repair {
            slot_id: 10,
            units: 1,
        }),
    )
    .unwrap();
    assert_eq!(game.players[&p].inventory.count_of("stone"), 1);
    let repaired = game.players[&p].inventory.unique_items.values().next().unwrap().durability;
    assert!(repaired >= 99);
    // Salvage consumes the unique tool and yields exact recipe salvage.
    let wood_before = game.players[&p].inventory.count_of("wood");
    apply(
        &mut game,
        "salvage",
        &p,
        Action::Inventory(InventoryAction::Salvage { slot_id: 10 }),
    )
    .unwrap();
    assert_eq!(game.players[&p].inventory.count_of("axe"), 0);
    assert_eq!(game.players[&p].inventory.count_of("wood"), wood_before + 1);
    assert_eq!(game.players[&p].inventory.count_of("stone"), 2);
    // Second salvage rejects and leaves state unchanged.
    let snap = state(&game);
    assert!(apply(
        &mut game,
        "salvage2",
        &p,
        Action::Inventory(InventoryAction::Salvage { slot_id: 10 }),
    )
    .is_err());
    assert_eq!(state(&game), snap);
    let _ = stone_before;
    game.validate().unwrap();
}

#[test]
fn drop_pickup_conserve_and_reject_atomically() {
    let mut game = fresh(false);
    let p = pk(3);
    game.players
        .insert(p.clone(), player(&p, &[("wood", 5), ("axe", 1)]));
    apply(
        &mut game,
        "drop1",
        &p,
        Action::Drop {
            x: 10,
            z: 10,
            item_id: "wood".into(),
            qty: 3,
        },
    )
    .unwrap();
    assert_eq!(game.players[&p].bag.get("wood").copied(), Some(2));
    assert_eq!(game.realms["haven"].drops["10,10"].len(), 1);
    assert_eq!(game.realms["haven"].drops["10,10"][0].qty, 3);
    apply(
        &mut game,
        "pick1",
        &p,
        Action::Pickup {
            x: 10,
            z: 10,
            item_id: "wood".into(),
            qty: 1,
        },
    )
    .unwrap();
    assert_eq!(game.players[&p].bag.get("wood").copied(), Some(3));
    assert_eq!(game.realms["haven"].drops["10,10"][0].qty, 2);
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "pick-bad",
            &p,
            Action::Pickup {
                x: 10,
                z: 10,
                item_id: "wood".into(),
                qty: 5,
            },
        ),
        Err("No such drop here")
    );
    assert_eq!(state(&game), snap);
    assert_eq!(
        apply(
            &mut game,
            "drop-bad",
            &p,
            Action::Drop {
                x: 10,
                z: 10,
                item_id: "wood".into(),
                qty: 99,
            },
        ),
        Err("Not enough items")
    );
    assert_eq!(state(&game), snap);
    assert_eq!(
        apply(
            &mut game,
            "drop-unknown",
            &p,
            Action::Drop {
                x: 10,
                z: 10,
                item_id: "mystery".into(),
                qty: 1,
            },
        ),
        Err("Unknown item")
    );
    assert_eq!(state(&game), snap);
    apply(
        &mut game,
        "pick2",
        &p,
        Action::Pickup {
            x: 10,
            z: 10,
            item_id: "wood".into(),
            qty: 2,
        },
    )
    .unwrap();
    assert_eq!(game.players[&p].bag.get("wood").copied(), Some(5));
    assert!(!game.realms["haven"].drops.contains_key("10,10"));
    // Unique tool drop/pickup preserves the durable instance and durability.
    apply(
        &mut game,
        "drop-axe",
        &p,
        Action::Drop {
            x: 11,
            z: 11,
            item_id: "axe".into(),
            qty: 1,
        },
    )
    .unwrap();
    assert_eq!(game.players[&p].inventory.count_of("axe"), 0);
    assert_eq!(
        game.realms["haven"].drops["11,11"][0]
            .unique
            .as_ref()
            .unwrap()
            .durability,
        100
    );
    apply(
        &mut game,
        "pick-axe",
        &p,
        Action::Pickup {
            x: 11,
            z: 11,
            item_id: "axe".into(),
            qty: 1,
        },
    )
    .unwrap();
    assert_eq!(game.players[&p].inventory.count_of("axe"), 1);
    assert_eq!(
        game.players[&p]
            .inventory
            .unique_items
            .values()
            .next()
            .unwrap()
            .durability,
        100
    );
    assert!(!game.realms["haven"].drops.contains_key("11,11"));
    game.validate().unwrap();
}

#[test]
fn chest_build_store_take_owner_acl_and_remove_guard() {
    let mut game = fresh(false);
    let owner = pk(4);
    let other = pk(5);
    game.players
        .insert(owner.clone(), player(&owner, &[("plank", 4), ("wood", 3)]));
    game.players.insert(other.clone(), player(&other, &[]));
    apply(
        &mut game,
        "bchest",
        &owner,
        Action::Build(0, 8, "chest".into(), String::new()),
    )
    .unwrap();
    assert_eq!(game.players[&owner].bag.get("plank").copied(), None);
    assert!(game.realms["haven"].buildings.contains_key("0,8"));
    assert!(game.realms["haven"].containers.contains_key("0,8"));
    apply(
        &mut game,
        "store",
        &owner,
        Action::ChestStore {
            x: 0,
            z: 8,
            item_id: "wood".into(),
            qty: 2,
        },
    )
    .unwrap();
    assert_eq!(game.players[&owner].bag.get("wood").copied(), Some(1));
    assert_eq!(game.realms["haven"].containers["0,8"].count_of("wood"), 2);
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "other-store",
            &other,
            Action::ChestStore {
                x: 0,
                z: 8,
                item_id: "wood".into(),
                qty: 1,
            },
        ),
        Err("Only the chest owner can use this chest")
    );
    assert_eq!(state(&game), snap);
    apply(
        &mut game,
        "take",
        &owner,
        Action::ChestTake {
            x: 0,
            z: 8,
            item_id: "wood".into(),
            qty: 1,
        },
    )
    .unwrap();
    assert_eq!(game.players[&owner].bag.get("wood").copied(), Some(2));
    assert_eq!(game.realms["haven"].containers["0,8"].count_of("wood"), 1);
    let snap = state(&game);
    assert_eq!(
        apply(&mut game, "remove-nonempty", &owner, Action::Remove(0, 8)),
        Err("Chest is not empty")
    );
    assert_eq!(state(&game), snap);
    apply(
        &mut game,
        "take-rest",
        &owner,
        Action::ChestTake {
            x: 0,
            z: 8,
            item_id: "wood".into(),
            qty: 1,
        },
    )
    .unwrap();
    assert_eq!(game.players[&owner].bag.get("wood").copied(), Some(3));
    apply(&mut game, "remove-empty", &owner, Action::Remove(0, 8)).unwrap();
    assert!(!game.realms["haven"].buildings.contains_key("0,8"));
    assert!(!game.realms["haven"].containers.contains_key("0,8"));
    assert_eq!(
        apply(
            &mut game,
            "store-gone",
            &owner,
            Action::ChestStore {
                x: 0,
                z: 8,
                item_id: "wood".into(),
                qty: 1,
            },
        ),
        Err("No chest here")
    );
    game.validate().unwrap();
}

// ---------------------------------------------------------------------------
// Encounters
// ---------------------------------------------------------------------------

fn encounter_id(game: &Game) -> String {
    assert_eq!(game.encounters.encounters.len(), 1);
    game.encounters.encounters.keys().next().unwrap().clone()
}

fn heavy_choice(encounter: &str, turn: u32) -> Action {
    Action::EncounterChoice {
        encounter: encounter.into(),
        turn,
        choice: freeworld_world_game::encounter::Choice::Attack {
            target: ENEMY_TARGET_ID.into(),
            style: AttackStyle::Heavy,
        },
    }
}

#[test]
fn encounter_two_player_victory_claim_once_settle_and_generation_consumed() {
    let mut game = fresh(true);
    let site = ruins_site();
    let p1 = pk(11);
    let p2 = pk(12);
    game.players.insert(p1.clone(), player(&p1, &[]));
    game.players.insert(p2.clone(), player(&p2, &[]));
    // Legacy domain rejects encounters before touching state.
    let mut legacy = fresh(false);
    legacy.players.insert(p1.clone(), player(&p1, &[]));
    let legacy_before = state(&legacy);
    assert_eq!(
        apply(
            &mut legacy,
            "legacy-enc",
            &p1,
            Action::EncounterStart {
                template: "ruin_guardian".into(),
                site: "ruins".into(),
                x: 0,
                z: 0,
                generation: 1,
            },
        ),
        Err("Encounters require a canonical world")
    );
    assert_eq!(state(&legacy), legacy_before);

    apply(
        &mut game,
        "start",
        &p1,
        Action::EncounterStart {
            template: "ruin_guardian".into(),
            site: site.id.clone(),
            x: site.x,
            z: site.z,
            generation: 7,
        },
    )
    .unwrap();
    let id = encounter_id(&game);
    let e = &game.encounters.encounters[&id];
    assert_eq!(e.target.site, site.id);
    assert_eq!(e.target.enemy_generation, 7);
    // Overlapping active encounter rejected.
    assert_eq!(
        apply(
            &mut game,
            "start-overlap",
            &p2,
            Action::EncounterStart {
                template: "ruin_guardian".into(),
                site: site.id.clone(),
                x: site.x,
                z: site.z,
                generation: 7,
            },
        ),
        Err("Another encounter is active here")
    );
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "start-parallel",
            &p1,
            Action::EncounterStart {
                template: "ruin_guardian".into(),
                site: site.id.clone(),
                x: site.x,
                z: site.z,
                generation: 8,
            },
        ),
        Err("Already in an active encounter")
    );
    assert_eq!(state(&game), snap);
    // Wrong template/site rejected.
    assert_eq!(
        apply(
            &mut game,
            "bad-template",
            &p2,
            Action::EncounterStart {
                template: "small_game".into(),
                site: site.id.clone(),
                x: site.x,
                z: site.z,
                generation: 9,
            },
        ),
        Err("Encounter template does not match site")
    );

    apply(
        &mut game,
        "join",
        &p2,
        Action::EncounterJoin(id.clone()),
    )
    .unwrap();
    apply(&mut game, "begin", &p1, Action::EncounterBegin(id.clone())).unwrap();
    assert_eq!(game.encounters.encounters[&id].phase, Phase::CollectChoices);

    // Duplicate same choice is idempotent; conflicting choice is rejected.
    apply(&mut game, "c1-a", &p1, heavy_choice(&id, 1)).unwrap();
    let after_choice = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "c1-conflict",
            &p1,
            Action::EncounterChoice {
                encounter: id.clone(),
                turn: 1,
                choice: freeworld_world_game::encounter::Choice::Guard,
            },
        ),
        Err("Choice already submitted")
    );
    assert_eq!(state(&game), after_choice);
    assert_eq!(
        apply(&mut game, "c1-a-dup", &p1, heavy_choice(&id, 1)),
        Err("Choice already submitted")
    );
    assert_eq!(state(&game), after_choice);

    let mut actions = 0;
    loop {
        let phase = game.encounters.encounters[&id].phase;
        if phase != Phase::CollectChoices {
            break;
        }
        let turn = game.encounters.encounters[&id].turn;
        let active: Vec<String> = game.encounters.encounters[&id]
            .participants
            .iter()
            .filter(|(_, c)| c.status == CombatantStatus::Active && !c.missing)
            .map(|(pk, _)| pk.clone())
            .collect();
        for participant in active {
            let phase_now = game.encounters.encounters[&id].phase;
            if phase_now != Phase::CollectChoices {
                break;
            }
            let exists = game.encounters.encounters[&id]
                .participants
                .get(&participant)
                .is_some_and(|c| {
                    c.status == CombatantStatus::Active && !c.missing && !game.encounters.encounters[&id].choices.contains_key(&participant)
                });
            if !exists {
                continue;
            }
            let action_id = format!("hit-{turn}-{actions}");
            actions += 1;
            apply(&mut game, &action_id, &participant, heavy_choice(&id, turn)).unwrap();
        }
        assert!(actions < 60, "encounter did not terminate");
    }
    let phase = game.encounters.encounters[&id].phase;
    assert_eq!(phase, Phase::Victory);
    // Duplicate resolve of an already resolved turn is idempotent.
    let resolved_turn = game.encounters.encounters[&id].turn;
    let before_dup = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "resolve-dup",
            &p1,
            Action::EncounterResolve {
                encounter: id.clone(),
                turn: resolved_turn,
            },
        ),
        Err("Turn already resolved")
    );
    assert_eq!(state(&game), before_dup);

    // Claim once into inventory.
    apply(&mut game, "claim", &p1, Action::EncounterClaim(id.clone())).unwrap();
    let crystal = game.players[&p1].inventory.count_of("crystal");
    assert!(crystal > 0);
    assert_eq!(game.players[&p1].bag.get("crystal").copied(), Some(crystal));
    let snap = state(&game);
    assert_eq!(
        apply(&mut game, "claim-again", &p1, Action::EncounterClaim(id.clone())),
        Err("Reward already claimed")
    );
    assert_eq!(state(&game), snap);

    apply(&mut game, "settle", &p1, Action::EncounterSettle(id.clone())).unwrap();
    assert_eq!(game.encounters.encounters[&id].phase, Phase::Settled);
    assert!(game.encounters.encounters[&id].reward_state.generation_consumed);
    let before = game.encounters.clone();
    assert_eq!(
        apply(
            &mut game,
            "start-consumed",
            &p1,
            Action::EncounterStart {
                template: "ruin_guardian".into(),
                site: site.id.clone(),
                x: site.x,
                z: site.z,
                generation: 7,
            },
        ),
        Err("Enemy generation is already consumed")
    );
    assert_eq!(game.encounters, before);
    game.validate().unwrap();
}

#[test]
fn encounter_retreat_peaceful_missing_item_use_and_escrow() {
    let mut game = fresh(true);
    let site = ruins_site();
    let p = pk(21);
    game.players.insert(p.clone(), player(&p, &[]));
    // Retreat path.
    apply(
        &mut game,
        "rs",
        &p,
        Action::EncounterStart {
            template: "ruin_guardian".into(),
            site: site.id.clone(),
            x: site.x,
            z: site.z,
            generation: 21,
        },
    )
    .unwrap();
    let rid = encounter_id(&game);
    apply(&mut game, "rb", &p, Action::EncounterBegin(rid.clone())).unwrap();
    apply(&mut game, "rr", &p, Action::EncounterRetreat(rid.clone())).unwrap();
    assert_eq!(game.encounters.encounters[&rid].phase, Phase::Retreat);
    apply(&mut game, "rset", &p, Action::EncounterSettle(rid.clone())).unwrap();
    assert_eq!(
        apply(&mut game, "rclaim", &p, Action::EncounterClaim(rid)),
        Err("No claimable reward")
    );

    // Peaceful story path.
    apply(
        &mut game,
        "ps",
        &p,
        Action::EncounterStart {
            template: "ruin_guardian".into(),
            site: site.id.clone(),
            x: site.x,
            z: site.z,
            generation: 22,
        },
    )
    .unwrap();
    let pid = encounter_with_generation(&game, 22);
    apply(
        &mut game,
        "pp",
        &p,
        Action::EncounterPeaceful {
            encounter: pid.clone(),
            story_id: "story:ruin_truce".into(),
        },
    )
    .unwrap();
    assert!(game.encounters.encounters[&pid].peaceful);
    assert_eq!(
        apply(&mut game, "pclaim", &p, Action::EncounterClaim(pid.clone())),
        Err("No claimable reward")
    );
    apply(&mut game, "psettle", &p, Action::EncounterSettle(pid)).unwrap();

    // Missing participant auto-guards and is excluded after two missing turns.
    let p2 = pk(22);
    game.players.insert(p2.clone(), player(&p2, &[]));
    apply(
        &mut game,
        "ms",
        &p,
        Action::EncounterStart {
            template: "ruin_guardian".into(),
            site: site.id.clone(),
            x: site.x,
            z: site.z,
            generation: 23,
        },
    )
    .unwrap();
    let mid = encounter_with_generation(&game, 23);
    apply(&mut game, "mj", &p2, Action::EncounterJoin(mid.clone())).unwrap();
    apply(&mut game, "mb", &p, Action::EncounterBegin(mid.clone())).unwrap();
    apply(&mut game, "mm", &p, Action::EncounterMissing(mid.clone())).unwrap();
    assert!(game.encounters.encounters[&mid].participants[&p].missing);
    // p2 chooses each turn; p is auto-guarded then exits after two turns.
    for _ in 0..3 {
        let phase = game.encounters.encounters[&mid].phase;
        if phase != Phase::CollectChoices {
            break;
        }
        let turn = game.encounters.encounters[&mid].turn;
        apply(&mut game, &format!("mhit-{turn}"), &p2, heavy_choice(&mid, turn)).unwrap();
    }
    let participant = &game.encounters.encounters[&mid].participants[&p];
    assert!(matches!(
        participant.status,
        CombatantStatus::Exited | CombatantStatus::Downed
    ));

    // Reward escrow on full inventory, then claim after freeing a slot.
    let p3 = pk(23);
    game.players
        .insert(p3.clone(), player(&p3, &[("seed", 24 * 64)]));
    assert_eq!(game.players[&p3].inventory.slots.len(), 24);
    apply(
        &mut game,
        "es",
        &p3,
        Action::EncounterStart {
            template: "ruin_guardian".into(),
            site: site.id.clone(),
            x: site.x,
            z: site.z,
            generation: 24,
        },
    )
    .unwrap();
    let eid = encounter_with_generation(&game, 24);
    apply(&mut game, "eb", &p3, Action::EncounterBegin(eid.clone())).unwrap();
    let mut hits = 0;
    while game.encounters.encounters[&eid].phase == Phase::CollectChoices {
        let turn = game.encounters.encounters[&eid].turn;
        apply(
            &mut game,
            &format!("ehit-{hits}"),
            &p3,
            heavy_choice(&eid, turn),
        )
        .unwrap();
        hits += 1;
        assert!(hits < 30);
    }
    assert_eq!(game.encounters.encounters[&eid].phase, Phase::Victory);
    apply(&mut game, "eclaim-full", &p3, Action::EncounterClaim(eid.clone())).unwrap();
    assert_eq!(
        game.encounters.encounters[&eid]
            .reward_for(&p3)
            .unwrap()
            .status,
        RewardStatus::Escrowed
    );
    assert_eq!(game.players[&p3].inventory.count_of("crystal"), 0);
    apply(
        &mut game,
        "edrop",
        &p3,
        Action::Drop {
            x: 0,
            z: 10,
            item_id: "seed".into(),
            qty: 64,
        },
    )
    .unwrap();
    apply(&mut game, "eclaim", &p3, Action::EncounterClaim(eid.clone())).unwrap();
    assert_eq!(
        game.encounters.encounters[&eid]
            .reward_for(&p3)
            .unwrap()
            .status,
        RewardStatus::Claimed
    );
    assert!(game.players[&p3].inventory.count_of("crystal") > 0);
    assert_eq!(
        apply(&mut game, "eclaim-again", &p3, Action::EncounterClaim(eid)),
        Err("Reward already claimed")
    );

    // Encounter item use consumes from authoritative inventory exactly once.
    let p4 = pk(24);
    game.players
        .insert(p4.clone(), player(&p4, &[("berries", 3)]));
    apply(
        &mut game,
        "us",
        &p4,
        Action::EncounterStart {
            template: "ruin_guardian".into(),
            site: site.id.clone(),
            x: site.x,
            z: site.z,
            generation: 25,
        },
    )
    .unwrap();
    let uid = encounter_with_generation(&game, 25);
    apply(&mut game, "ub", &p4, Action::EncounterBegin(uid.clone())).unwrap();
    apply(&mut game, "uhit1", &p4, heavy_choice(&uid, 1)).unwrap();
    if game.encounters.encounters[&uid].phase == Phase::CollectChoices {
        let turn = game.encounters.encounters[&uid].turn;
        apply(
            &mut game,
            "uuse",
            &p4,
            Action::EncounterChoice {
                encounter: uid.clone(),
                turn,
                choice: freeworld_world_game::encounter::Choice::UseItem {
                    item_ref: "berries".into(),
                },
            },
        )
        .unwrap();
        assert_eq!(game.players[&p4].inventory.count_of("berries"), 2);
        assert_eq!(game.players[&p4].bag.get("berries").copied(), Some(2));
    }
    game.validate().unwrap();
}

// ---------------------------------------------------------------------------
// Villages, parties, market, handoffs
// ---------------------------------------------------------------------------

#[test]
fn village_roles_treasury_project_completion_refund_and_unauthorized() {
    let mut game = fresh(false);
    let owner = pk(31);
    let member = pk(32);
    let outsider = pk(33);
    game.players.insert(owner.clone(), player(&owner, &[("wood", 20), ("stone", 12)]));
    game.players.insert(member.clone(), player(&member, &[("wood", 10), ("stone", 5)]));
    game.players.insert(outsider.clone(), player(&outsider, &[]));
    apply(
        &mut game,
        "found",
        &owner,
        Action::VillageFound {
            id: "v1".into(),
            name: "Haven".into(),
            x: 10,
            z: 10,
            w: 2,
            h: 2,
        },
    )
    .unwrap();
    assert_eq!(game.players[&owner].bag.get("wood").copied(), Some(10));
    assert_eq!(game.players[&owner].bag.get("stone").copied(), Some(2));
    assert_eq!(game.villages.villages["v1"].role_of(&owner), Role::Owner);
    assert_eq!(game.villages.villages["v1"].treasury["wood"], 10);

    // Join request -> approve -> member role; member cannot withdraw.
    apply(&mut game, "req", &member, Action::VillageRequest { village: "v1".into() }).unwrap();
    apply(
        &mut game,
        "appr",
        &owner,
        Action::VillageApprove {
            village: "v1".into(),
            target: member.clone(),
            role: Role::Member,
        },
    )
    .unwrap();
    assert_eq!(game.villages.villages["v1"].role_of(&member), Role::Member);
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "bad-withdraw",
            &member,
            Action::VillageWithdraw {
                village: "v1".into(),
                items: bundle(&[("wood", 1)]),
                approver: None,
            },
        ),
        Err("Not authorized")
    );
    assert_eq!(state(&game), snap);
    assert_eq!(
        apply(
            &mut game,
            "bad-policy",
            &member,
            Action::VillageSetPolicy {
                village: "v1".into(),
                policy: VillagePolicy::default(),
            },
        ),
        Err("Not authorized")
    );
    assert_eq!(state(&game), snap);
    assert_eq!(
        apply(
            &mut game,
            "bad-expand",
            &member,
            Action::VillageExpand {
                village: "v1".into(),
                x: 12,
                z: 10,
                w: 1,
                h: 1,
            },
        ),
        Err("Not authorized")
    );
    assert_eq!(state(&game), snap);

    // Member deposits to treasury; owner withdraws; unauthorized rejected.
    let member_wood = game.players[&member].inventory.count_of("wood");
    apply(
        &mut game,
        "dep1",
        &member,
        Action::VillageDeposit {
            village: "v1".into(),
            items: bundle(&[("wood", 4)]),
        },
    )
    .unwrap();
    assert_eq!(game.players[&member].inventory.count_of("wood"), member_wood - 4);
    assert_eq!(game.villages.villages["v1"].treasury["wood"], 14);
    apply(
        &mut game,
        "wd1",
        &owner,
        Action::VillageWithdraw {
            village: "v1".into(),
            items: bundle(&[("wood", 2)]),
            approver: None,
        },
    )
    .unwrap();
    assert_eq!(game.players[&owner].inventory.count_of("wood"), 12);
    assert_eq!(game.villages.villages["v1"].treasury["wood"], 12);
    // Project lifecycle: contribute exactly once, complete once.
    // Give member extra materials and create project as owner.
    apply(
        &mut game,
        "proj",
        &owner,
        Action::VillageProjectCreate {
            village: "v1".into(),
            id: "p1".into(),
            definition: "well".into(),
            x: 12,
            z: 12,
            required: bundle(&[("wood", 4), ("stone", 2)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "contrib1",
        &member,
        Action::VillageProjectContribute {
            village: "v1".into(),
            id: "p1".into(),
            items: bundle(&[("wood", 2)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "contrib2",
        &owner,
        Action::VillageProjectContribute {
            village: "v1".into(),
            id: "p1".into(),
            items: bundle(&[("wood", 2), ("stone", 2)]),
        },
    )
    .unwrap();
    assert_eq!(
        game.villages.villages["v1"].projects["p1"].status,
        freeworld_world_game::village::ProjectStatus::Funded
    );
    apply(
        &mut game,
        "complete1",
        &owner,
        Action::VillageProjectComplete {
            village: "v1".into(),
            id: "p1".into(),
        },
    )
    .unwrap();
    assert_eq!(
        game.villages.villages["v1"].projects["p1"].status,
        freeworld_world_game::village::ProjectStatus::Completed
    );
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "complete2",
            &owner,
            Action::VillageProjectComplete {
                village: "v1".into(),
                id: "p1".into(),
            },
        ),
        Err("Invalid state transition")
    );
    assert_eq!(state(&game), snap);

    // Cancel project refunds exact contributors atomically once.
    let member_wood_before = game.players[&member].inventory.count_of("wood");
    apply(
        &mut game,
        "proj2",
        &owner,
        Action::VillageProjectCreate {
            village: "v1".into(),
            id: "p2".into(),
            definition: "bridge".into(),
            x: 13,
            z: 13,
            required: bundle(&[("wood", 2)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "c2",
        &member,
        Action::VillageProjectContribute {
            village: "v1".into(),
            id: "p2".into(),
            items: bundle(&[("wood", 2)]),
        },
    )
    .unwrap();
    assert_eq!(
        game.players[&member].inventory.count_of("wood"),
        member_wood_before - 2
    );
    apply(
        &mut game,
        "cancel2",
        &owner,
        Action::VillageProjectCancel {
            village: "v1".into(),
            id: "p2".into(),
        },
    )
    .unwrap();
    assert_eq!(
        game.players[&member].inventory.count_of("wood"),
        member_wood_before
    );
    assert_eq!(
        game.villages.villages["v1"].projects["p2"].status,
        freeworld_world_game::village::ProjectStatus::Cancelled
    );
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "cancel-again",
            &owner,
            Action::VillageProjectCancel {
                village: "v1".into(),
                id: "p2".into(),
            },
        ),
        Err("Invalid state transition")
    );
    assert_eq!(state(&game), snap);

    // Ownership transfer requires named acceptance, then steward recovery.
    apply(
        &mut game,
        "pol",
        &owner,
        Action::VillageSetPolicy {
            village: "v1".into(),
            policy: VillagePolicy {
                admission_open: true,
                visitor_harvest: false,
                visitor_build: false,
                visitor_storage: false,
                visitor_door: false,
                steward_recovery_ticks: 1,
            },
        },
    )
    .unwrap();
    apply(
        &mut game,
        "prop",
        &owner,
        Action::VillageProposeOwner {
            village: "v1".into(),
            target: member.clone(),
        },
    )
    .unwrap();
    assert_eq!(
        apply(
            &mut game,
            "wrong-accept",
            &owner,
            Action::VillageAcceptOwner { village: "v1".into() },
        ),
        Err("Not authorized")
    );
    apply(
        &mut game,
        "accept-owner",
        &member,
        Action::VillageAcceptOwner { village: "v1".into() },
    )
    .unwrap();
    assert_eq!(game.villages.villages["v1"].role_of(&member), Role::Owner);
    assert_eq!(game.villages.villages["v1"].role_of(&owner), Role::Steward);
    // A party action advances the deterministic tick without touching the village.
    apply(&mut game, "party-tick", &member, Action::PartyCreate { id: "pt".into(), capacity: 4 }).unwrap();
    apply(
        &mut game,
        "recover",
        &owner,
        Action::VillageRecover { village: "v1".into() },
    )
    .unwrap();
    assert_eq!(game.villages.villages["v1"].role_of(&owner), Role::Owner);
    apply(&mut game, "stay-away", &outsider, Action::PartyLeave).err();

    // Kick/leave/cancel owner flows on a second village.
    game.players.insert(outsider.clone(), player(&outsider, &[("wood", 10), ("stone", 10)]));
    apply(
        &mut game,
        "found2",
        &outsider,
        Action::VillageFound {
            id: "v2".into(),
            name: "Outpost".into(),
            x: 20,
            z: 20,
            w: 1,
            h: 1,
        },
    )
    .unwrap();
    apply(&mut game, "join2", &member, Action::VillageJoin { village: "v2".into() }).unwrap();
    apply(
        &mut game,
        "setrole2",
        &outsider,
        Action::VillageSetRole {
            village: "v2".into(),
            target: member.clone(),
            role: Role::Builder,
        },
    )
    .unwrap();
    assert_eq!(game.villages.villages["v2"].role_of(&member), Role::Builder);
    apply(
        &mut game,
        "propose2",
        &outsider,
        Action::VillageProposeOwner {
            village: "v2".into(),
            target: member.clone(),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "cancel-owner2",
        &outsider,
        Action::VillageCancelOwner { village: "v2".into() },
    )
    .unwrap();
    let applicant = pk(34);
    game.players.insert(applicant.clone(), player(&applicant, &[]));
    apply(
        &mut game,
        "req2",
        &applicant,
        Action::VillageRequest { village: "v2".into() },
    )
    .unwrap();
    apply(
        &mut game,
        "reject2",
        &outsider,
        Action::VillageReject {
            village: "v2".into(),
            target: applicant.clone(),
        },
    )
    .unwrap();
    assert_eq!(game.villages.villages["v2"].role_of(&applicant), Role::Visitor);
    apply(
        &mut game,
        "kick2",
        &outsider,
        Action::VillageKick {
            village: "v2".into(),
            target: member.clone(),
        },
    )
    .unwrap();
    assert_eq!(game.villages.villages["v2"].role_of(&member), Role::Visitor);
    game.validate().unwrap();
}

#[test]
fn party_lifecycle_and_bounds() {
    let mut game = fresh(false);
    let a = pk(41);
    let b = pk(42);
    let c = pk(43);
    for p in [&a, &b, &c] {
        game.players.insert((*p).clone(), player(p, &[]));
    }
    apply(&mut game, "pc", &a, Action::PartyCreate { id: "p1".into(), capacity: 4 }).unwrap();
    assert_eq!(game.parties.party_of(&a), Some("p1"));
    assert_eq!(
        apply(&mut game, "dup", &a, Action::PartyCreate { id: "p2".into(), capacity: 4 }),
        Err("Already in a party")
    );
    apply(&mut game, "inv", &a, Action::PartyInvite { party: "p1".into(), target: b.clone() }).unwrap();
    let snap = state(&game);
    assert_eq!(
        apply(&mut game, "inv-unauth", &b, Action::PartyInvite { party: "p1".into(), target: c.clone() }),
        Err("Not authorized")
    );
    assert_eq!(state(&game), snap);
    apply(&mut game, "acc", &b, Action::PartyAccept { party: "p1".into() }).unwrap();
    assert_eq!(game.parties.parties["p1"].members.len(), 2);
    apply(&mut game, "leave", &b, Action::PartyLeave).unwrap();
    assert_eq!(game.parties.party_of(&b), None);
    apply(&mut game, "inv2", &a, Action::PartyInvite { party: "p1".into(), target: b.clone() }).unwrap();
    apply(&mut game, "acc2", &b, Action::PartyAccept { party: "p1".into() }).unwrap();
    apply(&mut game, "kick", &a, Action::PartyKick { target: b.clone() }).unwrap();
    assert_eq!(game.parties.party_of(&b), None);
    assert_eq!(
        apply(&mut game, "leave-none", &c, Action::PartyLeave),
        Err("Not a member")
    );
    apply(&mut game, "leave-last", &a, Action::PartyLeave).unwrap();
    assert!(!game.parties.parties.contains_key("p1"));
    game.validate().unwrap();
}

#[test]
fn market_fill_cancel_expire_races_conserve_and_use_inventory() {
    let mut game = fresh(false);
    let seller = pk(51);
    let buyer1 = pk(52);
    let buyer2 = pk(53);
    game.players.insert(seller.clone(), player(&seller, &[("wood", 22)]));
    game.players.insert(buyer1.clone(), player(&buyer1, &[("stone", 15)]));
    game.players.insert(buyer2.clone(), player(&buyer2, &[("stone", 15)]));
    apply(
        &mut game,
        "dep-s",
        &seller,
        Action::MarketDeposit {
            market: "m1".into(),
            items: bundle(&[("wood", 20)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "dep-b1",
        &buyer1,
        Action::MarketDeposit {
            market: "m1".into(),
            items: bundle(&[("stone", 10)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "dep-b2",
        &buyer2,
        Action::MarketDeposit {
            market: "m1".into(),
            items: bundle(&[("stone", 10)]),
        },
    )
    .unwrap();
    assert_eq!(game.players[&seller].inventory.count_of("wood"), 2);
    assert_eq!(game.markets["m1"].total_items().unwrap(), bundle(&[("wood", 20), ("stone", 20)]));
    // Order locks escrow from seller account.
    apply(
        &mut game,
        "ord1",
        &seller,
        Action::MarketOrder {
            market: "m1".into(),
            id: "o1".into(),
            give: bundle(&[("wood", 2)]),
            want: bundle(&[("stone", 3)]),
            qty: 5,
            visibility: VisibilityPolicy::Public,
            expires: None,
        },
    )
    .unwrap();
    assert_eq!(game.markets["m1"].orders["o1"].escrow_remaining, bundle(&[("wood", 10)]));
    // Buyer can't pay without market funds after withdrawal.
    apply(
        &mut game,
        "wd-b2",
        &buyer2,
        Action::MarketWithdraw {
            market: "m1".into(),
            items: bundle(&[("stone", 10)]),
        },
    )
    .unwrap();
    assert_eq!(game.players[&buyer2].inventory.count_of("stone"), 15);
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "fill-poor",
            &buyer2,
            Action::MarketFill {
                market: "m1".into(),
                id: "o1".into(),
                qty: 1,
            },
        ),
        Err("Insufficient funds")
    );
    assert_eq!(state(&game), snap);
    // Partial fill, double-fill rejection, cancel remaining escrow.
    apply(
        &mut game,
        "fill1",
        &buyer1,
        Action::MarketFill {
            market: "m1".into(),
            id: "o1".into(),
            qty: 2,
        },
    )
    .unwrap();
    assert_eq!(game.markets["m1"].accounts[&buyer1]["wood"], 4);
    assert_eq!(game.markets["m1"].accounts[&seller]["stone"], 6);
    apply(
        &mut game,
        "cancel1",
        &seller,
        Action::MarketCancel {
            market: "m1".into(),
            id: "o1".into(),
        },
    )
    .unwrap();
    assert_eq!(
        game.markets["m1"].orders["o1"].status,
        freeworld_world_game::village::OrderStatus::Cancelled
    );
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "fill-cancelled",
            &buyer1,
            Action::MarketFill {
                market: "m1".into(),
                id: "o1".into(),
                qty: 1,
            },
        ),
        Err("Invalid state transition")
    );
    assert_eq!(state(&game), snap);
    assert_eq!(
        apply(
            &mut game,
            "cancel-again",
            &seller,
            Action::MarketCancel {
                market: "m1".into(),
                id: "o1".into(),
            },
        ),
        Err("Invalid state transition")
    );
    assert_eq!(state(&game), snap);
    // Withdraw delivered goods and payment back into inventories.
    apply(
        &mut game,
        "wd-b1",
        &buyer1,
        Action::MarketWithdraw {
            market: "m1".into(),
            items: bundle(&[("wood", 4)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "wd-s",
        &seller,
        Action::MarketWithdraw {
            market: "m1".into(),
            items: bundle(&[("stone", 6), ("wood", 10)]),
        },
    )
    .unwrap();
    assert_eq!(game.players[&buyer1].inventory.count_of("wood"), 4);
    assert_eq!(game.players[&seller].inventory.count_of("stone"), 6);
    assert_eq!(
        game.markets["m1"].total_items().unwrap(),
        bundle(&[("wood", 6), ("stone", 4)])
    );

    // Race: one unit order, two buyers; only one fill wins.
    apply(
        &mut game,
        "dep-b1b",
        &buyer1,
        Action::MarketDeposit {
            market: "m1".into(),
            items: bundle(&[("stone", 5)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "dep-b2b",
        &buyer2,
        Action::MarketDeposit {
            market: "m1".into(),
            items: bundle(&[("stone", 5)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "dep-sb",
        &seller,
        Action::MarketDeposit {
            market: "m1".into(),
            items: bundle(&[("wood", 2)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "ord-race",
        &seller,
        Action::MarketOrder {
            market: "m1".into(),
            id: "race".into(),
            give: bundle(&[("wood", 1)]),
            want: bundle(&[("stone", 1)]),
            qty: 1,
            visibility: VisibilityPolicy::Public,
            expires: None,
        },
    )
    .unwrap();
    let base = game.clone();
    let mut a_first = base.clone();
    apply(
        &mut a_first,
        "race-a",
        &buyer1,
        Action::MarketFill {
            market: "m1".into(),
            id: "race".into(),
            qty: 1,
        },
    )
    .unwrap();
    assert_eq!(
        apply(
            &mut a_first,
            "race-b",
            &buyer2,
            Action::MarketFill {
                market: "m1".into(),
                id: "race".into(),
                qty: 1,
            },
        ),
        Err("Invalid state transition")
    );
    let mut b_first = base.clone();
    apply(
        &mut b_first,
        "race-b",
        &buyer2,
        Action::MarketFill {
            market: "m1".into(),
            id: "race".into(),
            qty: 1,
        },
    )
    .unwrap();
    assert_eq!(
        apply(
            &mut b_first,
            "race-a",
            &buyer1,
            Action::MarketFill {
                market: "m1".into(),
                id: "race".into(),
                qty: 1,
            },
        ),
        Err("Invalid state transition")
    );
    // Cancel vs fill race.
    let mut cancel_first = base.clone();
    apply(
        &mut cancel_first,
        "ord-race2",
        &seller,
        Action::MarketOrder {
            market: "m1".into(),
            id: "race2".into(),
            give: bundle(&[("wood", 1)]),
            want: bundle(&[("stone", 1)]),
            qty: 1,
            visibility: VisibilityPolicy::Public,
            expires: None,
        },
    )
    .unwrap();
    apply(
        &mut cancel_first,
        "race-c",
        &seller,
        Action::MarketCancel {
            market: "m1".into(),
            id: "race2".into(),
        },
    )
    .unwrap();
    assert_eq!(
        apply(
            &mut cancel_first,
            "race-cf",
            &buyer1,
            Action::MarketFill {
                market: "m1".into(),
                id: "race2".into(),
                qty: 1,
            },
        ),
        Err("Invalid state transition")
    );

    // Deterministic expiry refunds escrow once.
    let tick = game.history.len() as u64 + 1;
    apply(
        &mut game,
        "ord-exp",
        &seller,
        Action::MarketOrder {
            market: "m1".into(),
            id: "exp".into(),
            give: bundle(&[("wood", 1)]),
            want: bundle(&[("stone", 1)]),
            qty: 1,
            visibility: VisibilityPolicy::Public,
            expires: Some(tick),
        },
    )
    .unwrap();
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "fill-expired",
            &buyer1,
            Action::MarketFill {
                market: "m1".into(),
                id: "exp".into(),
                qty: 1,
            },
        ),
        Err("Order expired")
    );
    assert_eq!(state(&game), snap);
    apply(
        &mut game,
        "expire",
        &seller,
        Action::MarketExpire {
            market: "m1".into(),
            id: "exp".into(),
        },
    )
    .unwrap();
    assert_eq!(
        game.markets["m1"].orders["exp"].status,
        freeworld_world_game::village::OrderStatus::Expired
    );
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "expire2",
            &seller,
            Action::MarketExpire {
                market: "m1".into(),
                id: "exp".into(),
            },
        ),
        Err("Invalid state transition")
    );
    assert_eq!(state(&game), snap);
    game.validate().unwrap();
}

#[test]
fn handoff_two_signatures_capacity_and_conservation() {
    let mut game = fresh(false);
    let (sk_a, a) = key(61);
    let (sk_b, b) = key(62);
    game.players.insert(a.clone(), player(&a, &[("wood", 2)]));
    game.players.insert(b.clone(), player(&b, &[("stone", 1)]));
    apply(&mut game, "oa", &a, Action::HandoffOpen { capacity: 10 }).unwrap();
    apply(&mut game, "ob", &b, Action::HandoffOpen { capacity: 10 }).unwrap();
    apply(
        &mut game,
        "da",
        &a,
        Action::HandoffDeposit {
            items: bundle(&[("wood", 2)]),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "db",
        &b,
        Action::HandoffDeposit {
            items: bundle(&[("stone", 1)]),
        },
    )
    .unwrap();
    assert_eq!(game.players[&a].inventory.count_of("wood"), 0);
    let terms = HandoffTerms {
        id: "h1".into(),
        proposer: a.clone(),
        counterparty: b.clone(),
        give: bundle(&[("wood", 1)]),
        want: bundle(&[("stone", 1)]),
    };
    let sig_a = hex::encode(sk_a.sign(&terms.signing_bytes().unwrap()).to_bytes());
    let sig_b = hex::encode(sk_b.sign(&terms.signing_bytes().unwrap()).to_bytes());
    apply(
        &mut game,
        "prop",
        &a,
        Action::HandoffPropose {
            id: "h1".into(),
            counterparty: b.clone(),
            give: bundle(&[("wood", 1)]),
            want: bundle(&[("stone", 1)]),
            sig: sig_a,
        },
    )
    .unwrap();
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "accept-wrong-sig",
            &b,
            Action::HandoffAccept {
                id: "h1".into(),
                sig: "0".repeat(128),
            },
        ),
        Err("Invalid signature")
    );
    assert_eq!(state(&game), snap);
    apply(
        &mut game,
        "accept",
        &b,
        Action::HandoffAccept {
            id: "h1".into(),
            sig: sig_b.clone(),
        },
    )
    .unwrap();
    assert_eq!(
        game.handoffs.accounts[&a].items,
        bundle(&[("wood", 1), ("stone", 1)])
    );
    assert_eq!(game.handoffs.accounts[&b].items, bundle(&[("wood", 1)]));
    let snap = state(&game);
    assert_eq!(
        apply(
            &mut game,
            "accept-twice",
            &b,
            Action::HandoffAccept {
                id: "h1".into(),
                sig: sig_b,
            },
        ),
        Err("Invalid state transition")
    );
    assert_eq!(state(&game), snap);
    apply(
        &mut game,
        "wa",
        &a,
        Action::HandoffWithdraw {
            items: bundle(&[("stone", 1)]),
        },
    )
    .unwrap();
    assert_eq!(game.players[&a].inventory.count_of("stone"), 1);
    // Gift cancel path.
    let gift = HandoffTerms {
        id: "h2".into(),
        proposer: a.clone(),
        counterparty: b.clone(),
        give: bundle(&[("wood", 1)]),
        want: Bundle::new(),
    };
    let gift_sig = hex::encode(sk_a.sign(&gift.signing_bytes().unwrap()).to_bytes());
    apply(
        &mut game,
        "gift",
        &a,
        Action::HandoffPropose {
            id: "h2".into(),
            counterparty: b.clone(),
            give: bundle(&[("wood", 1)]),
            want: Bundle::new(),
            sig: gift_sig.clone(),
        },
    )
    .unwrap();
    apply(
        &mut game,
        "gift-cancel",
        &a,
        Action::HandoffCancel {
            id: "h2".into(),
            sig: gift_sig,
        },
    )
    .unwrap();
    assert_eq!(
        game.handoffs.offers["h2"].status,
        freeworld_world_game::village::HandoffStatus::Cancelled
    );
    assert_eq!(
        apply(
            &mut game,
            "gift-accept-after-cancel",
            &b,
            Action::HandoffAccept {
                id: "h2".into(),
                sig: hex::encode(sk_b.sign(&gift.signing_bytes().unwrap()).to_bytes()),
            },
        ),
        Err("Invalid state transition")
    );
    // Conservation: player inventories + handoff accounts + market-like escrow.
    let mut total: BTreeMap<String, u32> = BTreeMap::new();
    for p in game.players.values() {
        for (k, v) in p.inventory.item_totals() {
            *total.entry(k).or_default() += v;
        }
    }
    for acc in game.handoffs.accounts.values() {
        for (k, v) in &acc.items {
            *total.entry(k.clone()).or_default() += v;
        }
    }
    assert_eq!(total.get("wood").copied(), Some(2));
    assert_eq!(total.get("stone").copied(), Some(1));
    game.validate().unwrap();
}

#[test]
fn new_action_packets_fit_the_768_byte_envelope() {
    let domain = "freeworld/v1/ws1-0123456789abcdef-e1";
    let player_pk = pk(99);
    let actions = vec![
        Action::Inventory(InventoryAction::MoveStack {
            from: 0,
            to: 1,
            count: 2,
        }),
        Action::EncounterStart {
            template: "ruin_guardian".into(),
            site: "0123456789abcdef0123456789abcdef".into(),
            x: 12345,
            z: -12345,
            generation: 42,
        },
        Action::VillageSetPolicy {
            village: "v1".into(),
            policy: VillagePolicy::default(),
        },
        Action::HandoffPropose {
            id: "h1".into(),
            counterparty: pk(100),
            give: bundle(&[("wood", 2)]),
            want: bundle(&[("stone", 1)]),
            sig: "a".repeat(128),
        },
    ];
    for action in actions {
        let m = serde_json::to_string(&(domain, player_pk.clone(), "haven", "root", action)).unwrap();
        assert!(m.len() <= 768, "packet m too large: {} bytes: {m}", m.len());
    }
}
