use freeworld_world_game::game::{Action, Game, Player};
use freeworld_world_game::profile::Profile;
use freeworld_world_game::progression::{CharacterProgress, SkillId};
use freeworld_world_game::survival::{SurvivalStatus, RESPAWN_STAMINA};
use freeworld_world_game::terrain;

fn profile() -> Profile {
    Profile {
        seed: 7351,
        yield_rate: 1,
        grow: 2,
        commons: false,
        canonical: false,
        #[cfg(terrace_profile)]
        terrain_profile: 0,
    }
}

fn pk() -> String {
    format!("{:064x}", 1)
}

fn fresh_game() -> Game {
    Game::new(profile())
}

fn apply(game: &mut Game, id: &str, action: Action) -> Result<(), &'static str> {
    game.apply(id, &pk(), "haven", &action)
}

fn fresh_player_game() -> Game {
    let mut game = fresh_game();
    game.players.insert(
        pk(),
        Player {
            realm: "haven".into(),
            ..Default::default()
        },
    );
    game
}

#[test]
fn effort_spends_stamina_and_rejections_leave_state_unchanged() {
    let mut game = fresh_game();
    apply(&mut game, "g1", Action::Gather(0, 7)).unwrap();
    let player = &game.players[&pk()];
    assert_eq!(
        (
            player.survival.stamina,
            player.survival.hunger,
            player.survival.effort_counter
        ),
        (96, 80, 4)
    );
    assert_eq!(player.bag.get("wood").copied(), Some(3));
    assert_eq!(player.progress.skill_xp(SkillId::Woodcutting), 1);
    assert!(game.realms["haven"].cleared.contains("0,7"));

    // Stone mining costs 6 stamina; crossing 10 effort drops hunger by one.
    apply(&mut game, "g2", Action::Gather(2, 7)).unwrap();
    let player = &game.players[&pk()];
    assert_eq!(
        (player.survival.stamina, player.survival.hunger, player.survival.effort_counter),
        (90, 79, 10)
    );
    assert_eq!(player.progress.skill_xp(SkillId::Mining), 1);

    let cleared = game.realms["haven"].cleared.clone();
    let snap = game.players[&pk()].clone();
    game.players.get_mut(&pk()).unwrap().survival.stamina = 3;
    let weak = game.players[&pk()].clone();
    assert_eq!(
        apply(&mut game, "g3", Action::Gather(-3, 6)),
        Err("Not enough stamina")
    );
    assert_eq!(game.players[&pk()], weak);
    assert_eq!(game.realms["haven"].cleared, cleared);
    assert_eq!(weak.bag, snap.bag);

    // Downed travelers cannot spend effort or eat.
    {
        let player = game.players.get_mut(&pk()).unwrap();
        player.survival.status = SurvivalStatus::Downed;
        player.survival.hp = 0;
        player.survival.stamina = 100;
        player.bag.insert("bread".into(), 1);
    }
    let downed = game.players[&pk()].clone();
    assert_eq!(
        apply(&mut game, "g4", Action::Gather(3, 4)),
        Err("Traveler is downed")
    );
    assert_eq!(
        apply(&mut game, "e1", Action::Eat("bread".into())),
        Err("Traveler is downed")
    );
    assert_eq!(game.players[&pk()], downed);
    assert_eq!(game.realms["haven"].cleared, cleared);
}

#[test]
fn eat_and_rest_consume_once_and_clamp() {
    let mut game = fresh_player_game();
    {
        let player = game.players.get_mut(&pk()).unwrap();
        player.survival.hunger = 50;
        player.bag.insert("berries".into(), 1);
        player.bag.insert("bread".into(), 2);
        player.bag.insert("stew".into(), 2);
        player.bag.insert("wood".into(), 1);
    }
    apply(&mut game, "e1", Action::Eat("berries".into())).unwrap();
    assert_eq!(game.players[&pk()].survival.hunger, 58);
    assert!(!game.players[&pk()].bag.contains_key("berries"));
    apply(&mut game, "e2", Action::Eat("bread".into())).unwrap();
    assert_eq!(game.players[&pk()].survival.hunger, 78);
    assert_eq!(game.players[&pk()].bag.get("bread").copied(), Some(1));
    apply(&mut game, "e3", Action::Eat("stew".into())).unwrap();
    assert_eq!(game.players[&pk()].survival.hunger, 100);
    assert_eq!(game.players[&pk()].bag.get("stew").copied(), Some(1));

    let snap = game.players[&pk()].clone();
    assert_eq!(
        apply(&mut game, "e4", Action::Eat("stew".into())),
        Err("Hunger is already full")
    );
    assert_eq!(
        apply(&mut game, "e5", Action::Eat("wood".into())),
        Err("Unknown food")
    );
    assert_eq!(
        apply(&mut game, "e6", Action::Eat("berries".into())),
        Err("Missing food")
    );
    assert_eq!(game.players[&pk()], snap);

    // Build a hut and rest there.
    let mut game = fresh_game();
    apply(&mut game, "w1", Action::Gather(0, 7)).unwrap();
    apply(&mut game, "c1", Action::Craft("plank".into())).unwrap();
    apply(&mut game, "s1", Action::Gather(2, 7)).unwrap();
    apply(
        &mut game,
        "b1",
        Action::Build(0, 8, "hut".into(), String::new()),
    )
    .unwrap();
    assert_eq!(game.players[&pk()].survival.stamina, 80);
    {
        let player = game.players.get_mut(&pk()).unwrap();
        player.survival.stamina = 30;
        player.bag.insert("bread".into(), 2);
    }
    let hunger_before = game.players[&pk()].survival.hunger;
    apply(&mut game, "r1", Action::Rest(0, 8)).unwrap();
    assert_eq!(game.players[&pk()].survival.stamina, 70);
    assert_eq!(game.players[&pk()].survival.hunger, hunger_before);
    assert_eq!(game.players[&pk()].bag.get("bread").copied(), Some(1));
    apply(&mut game, "r2", Action::Rest(0, 8)).unwrap();
    assert_eq!(game.players[&pk()].survival.stamina, 100);
    assert!(!game.players[&pk()].bag.contains_key("bread"));

    game.players.get_mut(&pk()).unwrap().bag.insert("bread".into(), 1);
    let snap = game.players[&pk()].clone();
    assert_eq!(
        apply(&mut game, "r3", Action::Rest(0, 8)),
        Err("Stamina is already full")
    );
    assert_eq!(game.players[&pk()], snap);

    game.players.get_mut(&pk()).unwrap().survival.stamina = 20;
    let snap = game.players[&pk()].clone();
    assert_eq!(
        apply(&mut game, "r4", Action::Rest(1, 8)),
        Err("Rest requires your own camp or bed")
    );
    assert_eq!(game.players[&pk()], snap);

    game.players.get_mut(&pk()).unwrap().bag.remove("bread");
    let snap = game.players[&pk()].clone();
    assert_eq!(
        apply(&mut game, "r5", Action::Rest(0, 8)),
        Err("Need food to rest")
    );
    assert_eq!(game.players[&pk()], snap);
}

#[test]
fn xp_awards_dedup_on_duplicate_effect_and_reorder_converges() {
    let mut game = fresh_game();
    apply(&mut game, "w0", Action::Gather(0, 7)).unwrap();
    game.players.get_mut(&pk()).unwrap().bag.insert("wood".into(), 4);
    apply(&mut game, "dup1", Action::Craft("plank".into())).unwrap();
    apply(&mut game, "dup1", Action::Craft("plank".into())).unwrap();
    let player = &game.players[&pk()];
    assert_eq!(player.progress.skill_xp(SkillId::Crafting), 3);
    assert_eq!(player.bag.get("plank").copied(), Some(4));

    let mut forward = fresh_game();
    let mut reverse = fresh_game();
    for (id, action) in [
        ("a1", Action::Gather(0, 7)),
        ("a2", Action::Craft("plank".into())),
        ("a3", Action::Gather(2, 7)),
    ] {
        apply(&mut forward, id, action).unwrap();
    }
    for (id, action) in [
        ("a3", Action::Gather(2, 7)),
        ("a1", Action::Gather(0, 7)),
        ("a2", Action::Craft("plank".into())),
    ] {
        apply(&mut reverse, id, action).unwrap();
    }
    // Physical slot indices depend on first-acquisition order in a 24-slot
    // inventory; economy, survival, progression and item/equipment state must
    // still converge across reordered independent actions.
    let f = &forward.players[&pk()];
    let r = &reverse.players[&pk()];
    assert_eq!(f.bag, r.bag);
    assert_eq!(f.survival, r.survival);
    assert_eq!(f.progress, r.progress);
    assert_eq!(f.inventory.item_totals(), r.inventory.item_totals());
    assert_eq!(f.inventory.equipment, r.inventory.equipment);
    assert_eq!(f.inventory.unique_items, r.inventory.unique_items);
    assert_eq!(f.inventory.revision, r.inventory.revision);
    assert_eq!(
        forward.players[&pk()].progress.skill_xp(SkillId::Crafting),
        3
    );
    assert_eq!(
        forward.players[&pk()].progress.skill_xp(SkillId::Woodcutting),
        1
    );
    assert_eq!(
        forward.players[&pk()].progress.skill_xp(SkillId::Mining),
        1
    );
}

#[test]
fn quest_accept_advance_and_claim_once_credits_items() {
    let mut game = fresh_player_game();
    let empty = serde_json::to_value(&game).unwrap();
    assert_eq!(
        apply(&mut game, "q0", Action::QuestAccept("nope".into())),
        Err("Unknown quest")
    );
    assert_eq!(serde_json::to_value(&game).unwrap(), empty);

    let before = serde_json::to_value(&game).unwrap();
    assert_eq!(
        apply(
            &mut game,
            "q1",
            Action::QuestClaim("welcome_to_the_frontier".into())
        ),
        Err("Quest is not active")
    );
    assert_eq!(
        apply(&mut game, "q2", Action::QuestAccept("first_tools".into())),
        Err("Quest prerequisite not completed")
    );
    assert_eq!(serde_json::to_value(&game).unwrap(), before);

    apply(
        &mut game,
        "q3",
        Action::QuestAccept("welcome_to_the_frontier".into()),
    )
    .unwrap();
    let snap = serde_json::to_value(&game.players[&pk()]).unwrap();
    assert_eq!(
        apply(
            &mut game,
            "q4",
            Action::QuestAccept("welcome_to_the_frontier".into())
        ),
        Err("Quest already active")
    );
    assert_eq!(serde_json::to_value(&game.players[&pk()]).unwrap(), snap);

    apply(&mut game, "g1", Action::Gather(0, 7)).unwrap();
    assert!(
        game.players[&pk()].progress.active_quests["welcome_to_the_frontier"].completed
    );
    let xp_before = game.players[&pk()]
        .progress
        .skill_xp(SkillId::Exploration);
    apply(
        &mut game,
        "claim-welcome",
        Action::QuestClaim("welcome_to_the_frontier".into()),
    )
    .unwrap();
    let player = &game.players[&pk()];
    assert!(player
        .progress
        .completed_quests
        .contains("welcome_to_the_frontier"));
    assert!(player.progress.has_unlock("guide:resource"));
    assert_eq!(
        player.progress.skill_xp(SkillId::Exploration),
        xp_before + 5
    );
    let snap = serde_json::to_value(&game.players[&pk()]).unwrap();
    assert_eq!(
        apply(
            &mut game,
            "claim-welcome-again",
            Action::QuestClaim("welcome_to_the_frontier".into())
        ),
        Err("Quest already claimed")
    );
    assert_eq!(serde_json::to_value(&game.players[&pk()]).unwrap(), snap);

    apply(&mut game, "q5", Action::QuestAccept("first_tools".into())).unwrap();
    let snap = serde_json::to_value(&game.players[&pk()]).unwrap();
    assert_eq!(
        apply(
            &mut game,
            "claim-early",
            Action::QuestClaim("first_tools".into())
        ),
        Err("Quest is not complete")
    );
    assert_eq!(serde_json::to_value(&game.players[&pk()]).unwrap(), snap);

    for (index, tile) in [(0, 7), (-3, 6), (3, 4), (3, 10)].into_iter().skip(1).enumerate() {
        apply(&mut game, &format!("wood-{index}"), Action::Gather(tile.0, tile.1)).unwrap();
    }
    let mut stone_tiles = vec![(2, 7), (-3, 9)];
    'outer: for x in -20..=20 {
        for z in -20..=20 {
            if terrain::tile(7351, x, z).1 == 2 && !stone_tiles.contains(&(x, z)) {
                stone_tiles.push((x, z));
                if stone_tiles.len() == 3 {
                    break 'outer;
                }
            }
        }
    }
    for (index, tile) in stone_tiles.iter().enumerate() {
        apply(&mut game, &format!("stone-{index}"), Action::Gather(tile.0, tile.1)).unwrap();
    }
    apply(&mut game, "craft-axe", Action::Craft("axe".into())).unwrap();
    let player = &game.players[&pk()];
    assert!(player.progress.active_quests["first_tools"].completed);
    let bread_before = player.bag.get("bread").copied().unwrap_or(0);
    let craft_xp = player.progress.skill_xp(SkillId::Crafting);
    apply(
        &mut game,
        "claim-tools",
        Action::QuestClaim("first_tools".into()),
    )
    .unwrap();
    let player = &game.players[&pk()];
    assert_eq!(
        player.bag.get("bread").copied(),
        Some(bread_before + 1)
    );
    assert_eq!(player.progress.skill_xp(SkillId::Crafting), craft_xp + 3);
    assert_eq!(player.progress.skill_xp(SkillId::Woodcutting), 4);
    assert_eq!(player.progress.skill_xp(SkillId::Mining), 3);
    let bread_after = player.bag.get("bread").copied();
    let snap = serde_json::to_value(&game.players[&pk()]).unwrap();
    assert_eq!(
        apply(
            &mut game,
            "claim-tools-again",
            Action::QuestClaim("first_tools".into())
        ),
        Err("Quest already claimed")
    );
    assert_eq!(
        game.players[&pk()].bag.get("bread").copied(),
        bread_after
    );
    assert_eq!(serde_json::to_value(&game.players[&pk()]).unwrap(), snap);
}

#[test]
fn respawn_recovers_only_a_downed_player() {
    let mut game = fresh_player_game();
    {
        let player = game.players.get_mut(&pk()).unwrap();
        player.survival.status = SurvivalStatus::Downed;
        player.survival.hp = 0;
        player.survival.stamina = 0;
    }
    apply(&mut game, "respawn", Action::Respawn).unwrap();
    let player = &game.players[&pk()];
    assert_eq!(player.survival.hp, 50);
    assert_eq!(player.survival.stamina, RESPAWN_STAMINA);
    assert_eq!(player.survival.stamina, 100);
    assert_eq!(player.survival.status, SurvivalStatus::Alive);

    // Alive players are rejected and state is unchanged.
    let before = serde_json::to_value(&game).unwrap();
    assert_eq!(
        apply(&mut game, "respawn-again", Action::Respawn),
        Err("Traveler is not downed")
    );
    assert_eq!(serde_json::to_value(&game).unwrap(), before);
    game.validate().unwrap();
}

#[test]
fn respawn_action_serializes_as_unit_variant() {
    let encoded = serde_json::to_string(&Action::Respawn).unwrap();
    assert_eq!(encoded, "\"Respawn\"");
    let decoded: Action = serde_json::from_str(&encoded).unwrap();
    assert!(matches!(decoded, Action::Respawn));
}

fn apply_as(
    game: &mut Game,
    who: &str,
    id: &str,
    action: Action,
) -> Result<(), &'static str> {
    game.apply(id, who, "haven", &action)
}

fn find_resources(
    seed: u32,
    resources: &[u8],
    count: usize,
    used: &mut Vec<(i32, i32)>,
) -> Vec<(i32, i32)> {
    let mut found = Vec::new();
    for x in -terrain::R..=terrain::R {
        for z in -terrain::R..=terrain::R {
            if found.len() == count {
                return found;
            }
            if used.contains(&(x, z)) {
                continue;
            }
            if resources.contains(&terrain::tile(seed, x, z).1) {
                used.push((x, z));
                found.push((x, z));
            }
        }
    }
    assert_eq!(found.len(), count, "not enough resource tiles");
    found
}

fn act(game: &mut Game, who: &str, id: &str, action: Action) {
    apply_as(game, who, id, action).unwrap_or_else(|e| panic!("{id}: {e}"));
}

#[test]
fn every_starter_quest_completes_through_real_actions() {
    let seed = 7351;
    let a = pk();
    let b = format!("{:064x}", 2);
    let mut used = Vec::new();
    let a_wood = find_resources(seed, &[1, 5], 5, &mut used);
    let b_wood = a_wood[4];
    let stone = find_resources(seed, &[2], 5, &mut used);
    let crystal = find_resources(seed, &[4], 1, &mut used)[0];
    let mut game = fresh_game();

    // welcome_to_the_frontier: gather any resource.
    act(
        &mut game,
        &a,
        "a-accept-welcome",
        Action::QuestAccept("welcome_to_the_frontier".into()),
    );
    act(
        &mut game,
        &a,
        "a-gather-s0",
        Action::Gather(stone[0].0, stone[0].1),
    );
    game.apply(
        "a-claim-welcome",
        &a,
        "haven",
        &Action::QuestClaim("welcome_to_the_frontier".into()),
    )
    .unwrap();

    // first_tools: 3 gather wood, 3 gather stone, 1 craft tool.
    act(
        &mut game,
        &a,
        "a-accept-tools",
        Action::QuestAccept("first_tools".into()),
    );
    for (index, tile) in a_wood[..3].iter().enumerate() {
        act(
            &mut game,
            &a,
            &format!("a-gather-w{index}"),
            Action::Gather(tile.0, tile.1),
        );
    }
    for (index, tile) in stone[1..4].iter().enumerate() {
        act(
            &mut game,
            &a,
            &format!("a-gather-s{}", index + 1),
            Action::Gather(tile.0, tile.1),
        );
    }
    act(&mut game, &a, "a-craft-axe", Action::Craft("axe".into()));
    game.apply(
        "a-claim-tools",
        &a,
        "haven",
        &Action::QuestClaim("first_tools".into()),
    )
    .unwrap();

    // neighbor_in_need: player A offers and buys, player B offers and buys.
    act(
        &mut game,
        &a,
        "a-accept-neighbor",
        Action::QuestAccept("neighbor_in_need".into()),
    );
    act(
        &mut game,
        &a,
        "a-offer",
        Action::Offer("wood".into(), 1, "stone".into(), 1, "Trade".into()),
    );
    act(
        &mut game,
        &b,
        "b-gather-w",
        Action::Gather(b_wood.0, b_wood.1),
    );
    act(
        &mut game,
        &b,
        "b-gather-s",
        Action::Gather(stone[4].0, stone[4].1),
    );
    act(
        &mut game,
        &b,
        "b-offer",
        Action::Offer("wood".into(), 1, "stone".into(), 1, "Trade".into()),
    );
    act(&mut game, &a, "a-buy", Action::Buy("b-offer".into()));
    act(&mut game, &b, "b-buy", Action::Buy("a-offer".into()));
    game.apply(
        "a-claim-neighbor",
        &a,
        "haven",
        &Action::QuestClaim("neighbor_in_need".into()),
    )
    .unwrap();

    // a_place_to_rest: build a campfire and a hut, then rest to recover.
    act(
        &mut game,
        &a,
        "a-accept-rest",
        Action::QuestAccept("a_place_to_rest".into()),
    );
    act(
        &mut game,
        &a,
        "a-build-campfire",
        Action::Build(1, 8, "campfire".into(), String::new()),
    );
    act(&mut game, &a, "a-craft-plank-1", Action::Craft("plank".into()));
    act(
        &mut game,
        &a,
        "a-build-hut",
        Action::Build(0, 8, "hut".into(), String::new()),
    );
    game.apply(
        "a-claim-rest",
        &a,
        "haven",
        &Action::QuestClaim("a_place_to_rest".into()),
    )
    .unwrap();
    act(&mut game, &a, "a-rest", Action::Rest(0, 8));

    // food_for_tomorrow: farm, tend, harvest, bake bread.
    act(
        &mut game,
        &a,
        "a-accept-food",
        Action::QuestAccept("food_for_tomorrow".into()),
    );
    act(
        &mut game,
        &a,
        "a-build-farm",
        Action::Build(2, 8, "farm".into(), String::new()),
    );
    act(&mut game, &a, "a-tend-1", Action::Tend(2, 8));
    act(&mut game, &a, "a-tend-2", Action::Tend(2, 8));
    act(&mut game, &a, "a-reap", Action::Reap(2, 8));
    act(&mut game, &a, "a-craft-bread", Action::Craft("bread".into()));
    game.apply(
        "a-claim-food",
        &a,
        "haven",
        &Action::QuestClaim("food_for_tomorrow".into()),
    )
    .unwrap();

    // a_workshop: workbench, chest, and repairing a used tool.
    act(
        &mut game,
        &a,
        "a-accept-workshop",
        Action::QuestAccept("a_workshop".into()),
    );
    act(
        &mut game,
        &a,
        "a-gather-w3",
        Action::Gather(a_wood[3].0, a_wood[3].1),
    );
    // a_wood[4] belongs to B; find a fresh tile for A's second workbench gather.
    let extra_wood = find_resources(seed, &[1, 5], 1, &mut used)[0];
    act(
        &mut game,
        &a,
        "a-gather-w4",
        Action::Gather(extra_wood.0, extra_wood.1),
    );
    act(&mut game, &a, "a-craft-plank-2", Action::Craft("plank".into()));
    act(&mut game, &a, "a-craft-plank-3", Action::Craft("plank".into()));
    act(
        &mut game,
        &a,
        "a-build-workbench",
        Action::Build(3, 8, "workbench".into(), String::new()),
    );
    act(&mut game, &a, "a-craft-plank-4", Action::Craft("plank".into()));
    act(&mut game, &a, "a-craft-plank-5", Action::Craft("plank".into()));
    act(
        &mut game,
        &a,
        "a-build-chest",
        Action::Build(0, 9, "chest".into(), String::new()),
    );
    let axe_slot = game.players[&a].inventory.find_slot("axe").unwrap();
    act(
        &mut game,
        &a,
        "a-repair",
        Action::Inventory(freeworld_world_game::inventory::InventoryAction::Repair {
            slot_id: axe_slot,
            units: 1,
        }),
    );
    game.apply(
        "a-claim-workshop",
        &a,
        "haven",
        &Action::QuestClaim("a_workshop".into()),
    )
    .unwrap();

    // beyond_the_shore: build a portal and travel to another realm.
    act(
        &mut game,
        &a,
        "a-accept-shore",
        Action::QuestAccept("beyond_the_shore".into()),
    );
    act(
        &mut game,
        &a,
        "a-gather-crystal",
        Action::Gather(crystal.0, crystal.1),
    );
    act(
        &mut game,
        &a,
        "a-build-portal",
        Action::Build(4, 8, "portal".into(), "ember".into()),
    );
    act(&mut game, &a, "a-travel", Action::Travel(4, 8));
    assert_eq!(game.players[&a].realm, "ember");
    game.apply(
        "a-claim-shore",
        &a,
        "ember",
        &Action::QuestClaim("beyond_the_shore".into()),
    )
    .unwrap();
    let completed = &game.players[&a].progress.completed_quests;
    for quest in [
        "welcome_to_the_frontier",
        "first_tools",
        "a_place_to_rest",
        "food_for_tomorrow",
        "a_workshop",
        "beyond_the_shore",
        "neighbor_in_need",
    ] {
        assert!(completed.contains(quest), "missing {quest}");
    }
    game.validate().unwrap();
}

#[test]
fn old_view_without_new_player_fields_defaults_cleanly() {
    let legacy_player = r#"{
        "name": "Scout 12345",
        "realm": "haven",
        "bag": {"wood": 2},
        "homes": {},
        "memberships": {}
    }"#;
    let player: Player = serde_json::from_str(legacy_player).unwrap();
    assert_eq!(player.name, "Scout 12345");
    assert_eq!(player.bag.get("wood").copied(), Some(2));
    assert_eq!(
        (
            player.survival.hp,
            player.survival.hunger,
            player.survival.stamina
        ),
        (100, 80, 100)
    );
    assert_eq!(player.survival.status, SurvivalStatus::Alive);
    assert_eq!(player.survival.effort_counter, 0);
    assert_eq!(player.survival.spawn_anchor.realm, "haven");
    assert_eq!(
        (player.survival.spawn_anchor.x, player.survival.spawn_anchor.z),
        (0, 8)
    );
    assert_eq!(player.progress, CharacterProgress::new());
    assert_eq!(player.progress.validate(), Ok(()));

    // A whole old game projection also defaults when new player fields are absent.
    let legacy_game = r#"{
        "players": {
            "1111111111111111111111111111111111111111111111111111111111111111": {
                "name": "Scout 11111",
                "realm": "haven",
                "bag": {},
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
    let game: Game = serde_json::from_str(legacy_game).unwrap();
    let restored = &game.players[&"1".repeat(64)];
    assert_eq!(restored.survival.hp, 100);
    assert_eq!(restored.progress, CharacterProgress::new());
    let encoded = serde_json::to_value(restored).unwrap();
    assert!(encoded.get("survival").is_some());
    assert!(encoded.get("progress").is_some());
}
