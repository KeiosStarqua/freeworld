use freeworld_world_game::inventory::{
    item_def, migrate_legacy_bag, EquipmentSlot, Inventory, InventoryAction, ToolSource, ToolType,
    UseEffect,
};
use freeworld_world_game::progression::{
    quest_def, CharacterProgress, EffectApplication, Reward, SkillId,
};
use freeworld_world_game::survival::{Food, SpawnAnchor, Survival, SurvivalStatus};
use std::collections::BTreeMap;

#[test]
fn inventory_food_effects_match_survival_food_values() {
    for (food, item_id) in [
        (Food::Berries, "berries"),
        (Food::Bread, "bread"),
        (Food::Stew, "stew"),
    ] {
        assert_eq!(food.item_id(), item_id);
        let def = item_def(item_id).unwrap();
        assert_eq!(
            def.use_effect,
            Some(UseEffect::Food {
                hunger: food.hunger()
            })
        );
    }
}

#[test]
fn migrated_bag_drives_inventory_survival_and_progression() {
    let legacy = BTreeMap::from([
        ("wood".to_string(), 70),
        ("stone".to_string(), 5),
        ("bread".to_string(), 2),
        ("axe".to_string(), 1),
    ]);
    let mut inventory = migrate_legacy_bag("traveler", &legacy).unwrap();
    assert_eq!(inventory.count_of("wood"), 70);
    assert_eq!(inventory.count_of("axe"), 1);
    assert_eq!(inventory.validate(), Ok(()));

    let mut survival = Survival::new(SpawnAnchor {
        realm: "haven".into(),
        x: 1,
        z: 2,
    });
    assert_eq!((survival.hp, survival.hunger, survival.stamina), (100, 80, 100));

    // Equip the migrated axe and spend durability only on an accepted tool use.
    let axe_slot = inventory.find_slot("axe").unwrap();
    inventory
        .apply(&InventoryAction::Equip {
            slot_id: axe_slot,
            target: EquipmentSlot::MainHand,
        })
        .unwrap();
    let receipt = inventory
        .apply(&InventoryAction::UseTool {
            source: ToolSource::Equipped(EquipmentSlot::MainHand),
            tool_type: ToolType::Axe,
            min_tier: 1,
            durability_cost: 4,
        })
        .unwrap();
    assert_eq!(receipt.durability_after, Some(96));
    survival.spend_effort(freeworld_world_game::survival::EffortAction::Gather).unwrap();
    assert_eq!(survival.stamina, 96);

    // Use a food item and apply the matching survival effect.
    let bread_slot = inventory.find_slot("bread").unwrap();
    let use_receipt = inventory
        .apply(&InventoryAction::UseItem {
            slot_id: bread_slot,
        })
        .unwrap();
    let hunger = match use_receipt.use_effect {
        Some(UseEffect::Food { hunger }) => hunger,
        None => panic!("bread must restore hunger"),
    };
    survival.eat(Food::Bread).unwrap();
    assert_eq!(hunger, 20);
    assert_eq!(survival.hunger, 100);
    assert_eq!(inventory.count_of("bread"), 1);

    // Run the starter quest chain step by step through effect ids and claim once.
    let welcome = quest_def("welcome_to_the_frontier").unwrap();
    progress_accept_and_claim(
        &mut CharacterProgress::new(),
        &welcome,
        &[("ev-welcome", "reach_resource", 1)],
    );
}

fn progress_accept_and_claim(
    progress: &mut CharacterProgress,
    def: &freeworld_world_game::progression::QuestDef,
    actions: &[(&str, &str, u32)],
) {
    progress.accept_quest(def).unwrap();
    for (effect_id, objective_id, amount) in actions {
        progress
            .advance_quest(effect_id, &def.id, objective_id, *amount)
            .unwrap();
    }
    let claim = progress.claim_quest(def).unwrap();
    assert_eq!(claim.quest_id, def.id);
}

#[test]
fn starter_quest_chain_claim_rewards_apply_once() {
    let mut progress = CharacterProgress::new();
    let welcome = quest_def("welcome_to_the_frontier").unwrap();
    progress.accept_quest(&welcome).unwrap();
    let event = progress
        .apply_effect(
            &EffectApplication::new("move:0:0:1")
                .with_xp(SkillId::Exploration, 5)
                .with_quest_event("welcome_to_the_frontier", "reach_resource", 1),
        )
        .unwrap();
    assert!(event.applied);
    assert_eq!(progress.skill_xp(SkillId::Exploration), 5);
    // Duplicate effect id is an idempotent no-op.
    let before = progress.clone();
    let duplicate = progress
        .apply_effect(
            &EffectApplication::new("move:0:0:1")
                .with_xp(SkillId::Exploration, 5)
                .with_quest_event("welcome_to_the_frontier", "reach_resource", 1),
        )
        .unwrap();
    assert!(!duplicate.applied);
    assert_eq!(progress, before);

    let claim = progress.claim_quest(&welcome).unwrap();
    assert!(!claim.rewards.is_empty());
    assert!(progress.has_unlock("guide:resource"));
    assert_eq!(progress.completed_quests.len(), 1);

    // A crafting effect both grants XP and advances the next quest atomically.
    let first_tools = quest_def("first_tools").unwrap();
    progress.accept_quest(&first_tools).unwrap();
    progress
        .apply_effect(
            &EffectApplication::new("gather:wood:0")
                .with_xp(SkillId::Woodcutting, 1)
                .with_quest_event("first_tools", "wood", 3),
        )
        .unwrap();
    assert_eq!(progress.skill_xp(SkillId::Woodcutting), 1);
    assert_eq!(
        progress.active_quests["first_tools"]
            .objective_counters
            .get("wood"),
        Some(&3)
    );
    progress
        .advance_quest("gather:stone:0", "first_tools", "stone", 3)
        .unwrap();
    progress
        .advance_quest("craft:tool:0", "first_tools", "stone_tool", 1)
        .unwrap();
    let claim = progress.claim_quest(&first_tools).unwrap();
    assert_eq!(progress.skill_xp(SkillId::Crafting), 3);
    let bread_qty: u32 = claim
        .rewards
        .iter()
        .map(|reward| match reward {
            Reward::Item { item_id, qty } if item_id == "bread" => *qty,
            _ => 0,
        })
        .sum();
    assert_eq!(bread_qty, 1);

    // Grant the claimed bread into an inventory and eat it once.
    let mut inventory = Inventory::new("traveler");
    inventory.grant("quest:first_tools:v1:claim", "bread", bread_qty).unwrap();
    let slot = inventory.find_slot("bread").unwrap();
    let use_receipt = inventory
        .apply(&InventoryAction::UseItem { slot_id: slot })
        .unwrap();
    assert_eq!(use_receipt.use_effect, Some(UseEffect::Food { hunger: 20 }));
    assert_eq!(inventory.count_of("bread"), 0);

    let mut survival = Survival::new(SpawnAnchor {
        realm: "haven".into(),
        x: 0,
        z: 0,
    });
    survival.eat(Food::Bread).unwrap();
    assert_eq!(survival.status, SurvivalStatus::Alive);
    assert_eq!(survival.hunger, 100);
}
