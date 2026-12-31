//! Game projection. Every failed command must leave the economy unchanged.
use super::canonical::{self, TileRule};
use super::encounter::{
    Choice, CombatModifiers, CombatantStatus, EncounterBook, EncounterError, JoinRequest,
    StartRequest, TargetRef, TemplateId,
};
use super::inventory::{
    self, DroppedItem, Inventory, InventoryAction, InventoryError, MigrationError, ToolSource,
    ToolType, UseEffect,
};
use super::progression::{
    self, CharacterProgress, EffectApplication, ProgressError, Reward, SkillId,
};
use super::survival::{EffortAction, Food, SpawnAnchor, Survival, SurvivalError, SurvivalStatus};
use super::terrain::{tile, R};
use super::village::{
    self, Bundle, DomainError, HandoffBook, HandoffTerms, Market, PartyBook, Role, VillageBook,
    VillagePolicy, VisibilityPolicy,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap as Map, BTreeSet as Set};
type Bag = Map<String, u32>;
type Check = Result<(), &'static str>;
const MAX_DROPS_PER_TILE: usize = 16;
const MAX_DROPS_PER_REALM: usize = 256;
const CHEST_SLOTS: u16 = 24;
const CHEST_WEIGHT_100: u32 = 40_000;
fn require(ok: bool, msg: &'static str) -> Check {
    if ok {
        Ok(())
    } else {
        Err(msg)
    }
}
fn survival_err(err: SurvivalError) -> &'static str {
    match err {
        SurvivalError::Downed => "Traveler is downed",
        SurvivalError::NotDowned => "Traveler is not downed",
        SurvivalError::NotEnoughStamina { .. } => "Not enough stamina",
        SurvivalError::AlreadyFull => "Hunger is already full",
        SurvivalError::AlreadyHealed => "Health is already full",
        SurvivalError::NoCamp => "Rest requires your own camp or bed",
        SurvivalError::MissingRation => "Need food to rest",
        SurvivalError::NotTired => "Stamina is already full",
        SurvivalError::InvalidAmount => "Invalid amount",
        SurvivalError::Overflow => "Effort counter overflow",
        SurvivalError::Invariant(_) => "Invalid survival state",
    }
}
fn progress_err(err: ProgressError) -> &'static str {
    match err {
        ProgressError::InvalidEffectId
        | ProgressError::EmptyEffect
        | ProgressError::InvalidXp
        | ProgressError::InvalidAmount
        | ProgressError::Overflow => "Invalid progression effect",
        ProgressError::InvalidQuestDef(_)
        | ProgressError::QuestVersionMismatch
        | ProgressError::UnsupportedRepeatPolicy
        | ProgressError::InvalidProgress(_) => "Invalid quest",
        ProgressError::PrerequisiteMissing(_) => "Quest prerequisite not completed",
        ProgressError::QuestAlreadyActive(_) => "Quest already active",
        ProgressError::QuestAlreadyCompleted(_) => "Quest already completed",
        ProgressError::QuestNotActive(_) => "Quest is not active",
        ProgressError::QuestAlreadyClaimed(_) => "Quest already claimed",
        ProgressError::UnknownObjective(_) => "Unknown quest objective",
        ProgressError::QuestIncomplete(_) => "Quest is not complete",
    }
}
fn inv_err(err: InventoryError) -> &'static str {
    match err {
        InventoryError::UnknownItem(_) => "Unknown item",
        InventoryError::InvalidSlot(_) => "Invalid slot",
        InventoryError::EmptySlot(_) => "Empty slot",
        InventoryError::SlotOccupied(_) => "Slot is occupied",
        InventoryError::SameSlot => "Same slot",
        InventoryError::InvalidQuantity => "Invalid quantity",
        InventoryError::InvalidAmount => "Invalid amount",
        InventoryError::InvalidEffectId => "Invalid effect id",
        InventoryError::InvalidInstanceId => "Invalid instance id",
        InventoryError::InvalidDrop => "Invalid drop",
        InventoryError::StackLimit { .. } => "Stack limit reached",
        InventoryError::NotStackable => "Item is not stackable",
        InventoryError::IncompatibleStack => "Incompatible stack",
        InventoryError::NotUnique => "Item is not a unique item",
        InventoryError::DuplicateInstance(_) => "Duplicate item instance",
        InventoryError::NotEquippable => "Item cannot be equipped",
        InventoryError::WrongEquipmentSlot { .. } => "Wrong equipment slot",
        InventoryError::EquipmentOccupied(_) => "Equipment slot is occupied",
        InventoryError::NotEquipped(_) => "Nothing equipped there",
        InventoryError::NotTool => "Item is not a tool",
        InventoryError::WrongToolType => "Wrong tool type",
        InventoryError::TierTooLow { .. } => "Tool tier is too low",
        InventoryError::InsufficientDurability { .. } => "Tool durability is too low",
        InventoryError::NotConsumable => "Item is not usable",
        InventoryError::CapacityFull => "Inventory is full",
        InventoryError::WeightExceeded { .. } => "Inventory is too heavy",
        InventoryError::InsufficientItem { .. } => "Not enough items",
        InventoryError::NotRepairable => "Item cannot be repaired",
        InventoryError::RepairFull => "Item is already repaired",
        InventoryError::TooManyRepairUnits => "Too many repair units",
        InventoryError::NotSalvageable => "Item cannot be salvaged",
        InventoryError::Overflow => "Item count overflow",
        InventoryError::RevisionMismatch { .. }
        | InventoryError::InvalidPlan
        | InventoryError::Invariant(_) => "Invalid inventory state",
    }
}
fn migration_err(err: MigrationError) -> &'static str {
    match err {
        MigrationError::UnknownItem(_) => "Unknown legacy item",
        MigrationError::Inventory(e) => inv_err(e),
    }
}
fn domain_err(err: DomainError) -> &'static str {
    match err {
        DomainError::InvalidId => "Invalid id",
        DomainError::InvalidName => "Invalid name",
        DomainError::InvalidPublicKey => "Invalid public key",
        DomainError::InvalidSignature => "Invalid signature",
        DomainError::InvalidItemId => "Invalid item id",
        DomainError::InvalidAmount => "Invalid amount",
        DomainError::InvalidBundle => "Invalid item bundle",
        DomainError::InvalidCoordinate => "Invalid coordinate",
        DomainError::InvalidRoleChange => "Invalid role change",
        DomainError::BundleTooLarge => "Bundle too large",
        DomainError::Overflow => "Overflow",
        DomainError::NotFound => "Not found",
        DomainError::AlreadyExists => "Already exists",
        DomainError::Unauthorized => "Not authorized",
        DomainError::InvalidTransition => "Invalid state transition",
        DomainError::AdmissionClosed => "Village admission is closed",
        DomainError::CapacityFull => "Capacity is full",
        DomainError::InsufficientItems => "Not enough items",
        DomainError::InsufficientFunds => "Insufficient funds",
        DomainError::InsufficientCapacity => "Insufficient capacity",
        DomainError::DuplicateEffect => "Duplicate action effect",
        DomainError::DuplicateMember => "Already a member",
        DomainError::AlreadyInParty => "Already in a party",
        DomainError::NotMember => "Not a member",
        DomainError::ExpiredOrder => "Order expired",
        DomainError::ClaimTooLarge => "Claim too large",
        DomainError::ClaimEmpty => "Claim is empty",
        DomainError::ClaimOverlap => "Claim overlaps another village",
        DomainError::ProtectedLand => "Claim touches protected land",
        DomainError::PendingTransfer => "Ownership transfer pending",
        DomainError::NoPendingTransfer => "No pending ownership transfer",
        DomainError::NotExpired => "Not expired",
        DomainError::NoExpiryPolicy => "Order has no expiry",
        DomainError::OverContribution => "Contribution exceeds requirement",
        DomainError::ProjectNotComplete => "Project is not fully funded",
        DomainError::LimitReached => "Limit reached",
        DomainError::MustTransferOwnership => "Transfer ownership first",
        DomainError::Invariant(_) => "Invalid village state",
    }
}
fn encounter_err(err: EncounterError) -> &'static str {
    match err {
        EncounterError::InvalidLabel => "Invalid encounter label",
        EncounterError::InvalidParticipant => "Invalid participant",
        EncounterError::DuplicateParticipant => "Duplicate participant",
        EncounterError::BadParty => "Invalid party size",
        EncounterError::ActorNotInParty => "Actor not in party",
        EncounterError::InvalidDifficulty => "Invalid difficulty",
        EncounterError::InvalidStoryId => "Invalid story id",
        EncounterError::InvalidSnapshot => "Invalid snapshot",
        EncounterError::WrongRealm => "Wrong realm",
        EncounterError::OutOfReach => "Out of reach",
        EncounterError::GenerationMismatch => "Enemy generation mismatch",
        EncounterError::SafeZone => "Encounters cannot start in a safe zone",
        EncounterError::ParallelEncounter => "Already in an active encounter",
        EncounterError::TargetBusy => "Another encounter is active here",
        EncounterError::GenerationConsumed => "Enemy generation is already consumed",
        EncounterError::PlayerConsumed => "You already claimed this target",
        EncounterError::DuplicateEncounter => "Duplicate encounter",
        EncounterError::UnknownEncounter => "Unknown encounter",
        EncounterError::AlreadyJoined => "Already joined",
        EncounterError::PartyFull => "Encounter party is full",
        EncounterError::JoinClosed => "Encounter already started",
        EncounterError::BadPhase => "Action not allowed in this phase",
        EncounterError::StaleTurn => "Stale turn",
        EncounterError::NotParticipant => "Not a participant",
        EncounterError::NotActive => "Participant is not active",
        EncounterError::Absent => "Participant is marked missing",
        EncounterError::ChoiceConflict => "Choice already submitted",
        EncounterError::InvalidTarget => "Invalid target",
        EncounterError::InvalidDodge => "Invalid dodge",
        EncounterError::NotEnoughStamina { .. } => "Not enough stamina",
        EncounterError::UnknownItem(_) => "Unknown encounter item",
        EncounterError::ItemUnavailable => "Item is not available",
        EncounterError::InvalidItemUse => "Item would have no effect",
        EncounterError::PendingChoices => "Waiting for other participants",
        EncounterError::NotDowned => "Not downed",
        EncounterError::NoReward => "No claimable reward",
        EncounterError::AlreadyClaimed => "Reward already claimed",
        EncounterError::Survival(_) => "Survival check failed",
        EncounterError::Inventory(_) => "Inventory check failed",
        EncounterError::Invariant(_) => "Invalid encounter state",
    }
}
fn sync_player(p: &mut Player, pk: &str) -> Check {
    if p.inventory.owner != pk {
        p.inventory = inventory::migrate_legacy_bag(pk, &p.bag).map_err(migration_err)?;
    } else {
        let totals = p.inventory.item_totals();
        let keys: Set<String> = totals.keys().chain(p.bag.keys()).cloned().collect();
        for key in keys {
            let bag_qty = p.bag.get(&key).copied().unwrap_or(0);
            let inv_qty = totals.get(&key).copied().unwrap_or(0);
            if bag_qty > inv_qty {
                let diff = bag_qty - inv_qty;
                let unique = inventory::item_def(&key).is_some_and(|d| d.unique());
                if unique {
                    for i in 0..diff {
                        let eid = format!("sync:{pk}:{key}:{}:{i}", p.inventory.revision);
                        p.inventory.grant(&eid, &key, 1).map_err(inv_err)?;
                    }
                } else {
                    let eid = format!("sync:{pk}:{key}:{}", p.inventory.revision);
                    p.inventory.grant(&eid, &key, diff).map_err(inv_err)?;
                }
            } else if inv_qty > bag_qty {
                inv_take(&mut p.inventory, &key, inv_qty - bag_qty).map_err(inv_err)?;
            }
        }
    }
    p.bag = p.inventory.item_totals();
    Ok(())
}
fn inv_take(inv: &mut Inventory, item_id: &str, qty: u32) -> Result<(), InventoryError> {
    if qty == 0 {
        return Err(InventoryError::InvalidQuantity);
    }
    let available: u32 = inv
        .slots
        .values()
        .filter(|s| s.item_id == item_id)
        .map(|s| s.qty)
        .sum();
    if available < qty {
        return Err(InventoryError::InsufficientItem {
            item_id: item_id.to_string(),
            needed: qty,
            available,
        });
    }
    let mut remaining = qty;
    while remaining > 0 {
        let (slot_id, stack_qty) = inv
            .slots
            .values()
            .find(|s| s.item_id == item_id)
            .map(|s| (s.slot_id, s.qty))
            .ok_or_else(|| InventoryError::InsufficientItem {
                item_id: item_id.to_string(),
                needed: qty,
                available,
            })?;
        let take = stack_qty.min(remaining);
        inv.apply(&InventoryAction::Drop {
            slot_id,
            count: take,
        })?;
        remaining -= take;
    }
    Ok(())
}
fn inv_pay(inv: &mut Inventory, cost: &[(&str, u32)]) -> Check {
    let mut bill: Map<&str, u32> = Map::new();
    for (k, n) in cost {
        let entry = bill.entry(*k).or_default();
        *entry = entry.checked_add(*n).ok_or("Material cost overflow")?;
    }
    for (k, n) in &bill {
        let have: u32 = inv
            .slots
            .values()
            .filter(|s| s.item_id == *k)
            .map(|s| s.qty)
            .sum();
        require(have >= *n, "Gather more materials first")?;
    }
    for (k, n) in bill {
        inv_take(inv, k, n).map_err(inv_err)?;
    }
    Ok(())
}
fn take_bundle(inv: &mut Inventory, items: &Bundle) -> Check {
    for (k, n) in items {
        let have: u32 = inv
            .slots
            .values()
            .filter(|s| s.item_id == *k)
            .map(|s| s.qty)
            .sum();
        require(have >= *n, "Not enough items")?;
    }
    for (k, n) in items {
        inv_take(inv, k, *n).map_err(inv_err)?;
    }
    Ok(())
}
fn grant_bundle(inv: &mut Inventory, prefix: &str, items: &Bundle) -> Check {
    for (index, (k, n)) in items.iter().enumerate() {
        let eid = format!("{prefix}:{index}:{k}");
        inv.grant(&eid, k, *n).map_err(inv_err)?;
    }
    Ok(())
}
fn transfer_items(
    src: &mut Inventory,
    dst: &mut Inventory,
    item_id: &str,
    qty: u32,
) -> Result<(), InventoryError> {
    if qty == 0 {
        return Err(InventoryError::InvalidQuantity);
    }
    let available: u32 = src
        .slots
        .values()
        .filter(|s| s.item_id == item_id)
        .map(|s| s.qty)
        .sum();
    if available < qty {
        return Err(InventoryError::InsufficientItem {
            item_id: item_id.to_string(),
            needed: qty,
            available,
        });
    }
    let mut remaining = qty;
    while remaining > 0 {
        let (slot_id, stack_qty) = src
            .slots
            .values()
            .find(|s| s.item_id == item_id)
            .map(|s| (s.slot_id, s.qty))
            .ok_or_else(|| InventoryError::InsufficientItem {
                item_id: item_id.to_string(),
                needed: qty,
                available,
            })?;
        let take = stack_qty.min(remaining);
        let plan = Inventory::plan_transfer(src, dst, slot_id, take, None)?;
        Inventory::commit_transfer(src, dst, plan)?;
        remaining -= take;
    }
    Ok(())
}
/// Uses the highest-tier usable tool of the requested type and returns its
/// tier (higher tiers give a larger gather yield). Equipped tools win ties.
fn use_best_tool(inv: &mut Inventory, tool_type: ToolType) -> Option<u8> {
    let equipped = inv
        .equipment
        .get(&inventory::EquipmentSlot::MainHand)
        .and_then(|id| inv.unique_items.get(id))
        .and_then(|u| {
            let def = inventory::item_def(&u.item_id)?;
            (def.tool_type == Some(tool_type) && def.tool_tier.unwrap_or(0) >= 1 && u.durability >= 1)
                .then(|| {
                    (
                        def.tool_tier.unwrap_or(0),
                        ToolSource::Equipped(inventory::EquipmentSlot::MainHand),
                    )
                })
        });
    let carried = inv
        .slots
        .values()
        .filter_map(|s| {
            let instance_id = s.instance_id.as_ref()?;
            let u = inv.unique_items.get(instance_id)?;
            let def = inventory::item_def(&u.item_id)?;
            if def.tool_type == Some(tool_type)
                && def.tool_tier.unwrap_or(0) >= 1
                && u.durability >= 1
            {
                Some((def.tool_tier.unwrap_or(0), ToolSource::Slot(s.slot_id)))
            } else {
                None
            }
        })
        .max_by_key(|candidate| candidate.0);
    let (tier, source) = match (equipped, carried) {
        (Some(equipped), Some(carried)) => {
            if equipped.0 >= carried.0 {
                equipped
            } else {
                carried
            }
        }
        (equipped, carried) => equipped.or(carried)?,
    };
    inv.apply(&InventoryAction::UseTool {
        source,
        tool_type,
        min_tier: 1,
        durability_cost: 1,
    })
    .ok()?;
    Some(tier)
}
/// Deterministic combat bonuses from the traveler's equipped gear.
fn combat_modifiers(inv: &Inventory) -> CombatModifiers {
    let mut weapon_bonus = 0u16;
    let mut armor = 0u16;
    for (slot, instance_id) in &inv.equipment {
        let Some(u) = inv.unique_items.get(instance_id) else {
            continue;
        };
        let Some(def) = inventory::item_def(&u.item_id) else {
            continue;
        };
        match slot {
            inventory::EquipmentSlot::MainHand => {
                if let Some(tier) = def.tool_tier {
                    weapon_bonus = weapon_bonus.max(tier as u16);
                }
            }
            _ => {
                if u.durability >= 1 {
                    armor = armor.saturating_add(1);
                }
            }
        }
    }
    CombatModifiers {
        weapon_bonus: weapon_bonus.min(super::encounter::MAX_WEAPON_BONUS),
        armor: armor.min(super::encounter::MAX_ARMOR),
    }
}
fn new_chest_inventory(owner: &str) -> Inventory {
    Inventory::with_limits(owner, CHEST_SLOTS, CHEST_WEIGHT_100)
}
fn equipment_ref(inv: &Inventory) -> String {
    let bytes = serde_json::to_vec(&inv.equipment).unwrap_or_default();
    format!("equip:{}", crate::hash(&bytes))
}
fn inventory_is_empty(inv: &Inventory) -> bool {
    inv.slots.is_empty() && inv.equipment.is_empty() && inv.unique_items.is_empty()
}
#[cfg(not(terrace_profile))]
fn locate_encounter_site(
    template: TemplateId,
    site: &str,
    x: i32,
    z: i32,
) -> Result<(String, bool), &'static str> {
    if !canonical::in_bounds(x, z) {
        return Err("Outside the map");
    }
    if site.is_empty()
        || site.len() > 64
        || !site
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.:/".contains(&b))
    {
        return Err("Invalid encounter site");
    }
    for desc in canonical::sites_near(x, z, 16) {
        if desc.id == site || desc.template_id == site {
            if desc.encounter_template_id.as_deref() != Some(template.as_str()) {
                return Err("Encounter template does not match site");
            }
            return Ok((desc.id, desc.safe_zone));
        }
    }
    let mut best: Option<(i32, String)> = None;
    let cx0 = (x - 8).div_euclid(32);
    let cx1 = (x + 8).div_euclid(32);
    let cz0 = (z - 8).div_euclid(32);
    let cz1 = (z + 8).div_euclid(32);
    for cz in cz0..=cz1 {
        for cx in cx0..=cx1 {
            for desc in canonical::wildlife_in_chunk(cx, cz) {
                if desc.id != site && desc.wildlife_id != site {
                    continue;
                }
                if desc.encounter_template_id.as_deref() != Some(template.as_str()) {
                    continue;
                }
                let dist = (desc.x - x).abs().max((desc.z - z).abs());
                if dist > 8 {
                    continue;
                }
                let better = match &best {
                    None => true,
                    Some((d, id)) => dist < *d || (dist == *d && desc.id < *id),
                };
                if better {
                    best = Some((dist, desc.id));
                }
            }
        }
    }
    if let Some((_, id)) = best {
        return Ok((id, false));
    }
    Err("Unknown or out-of-reach encounter site")
}
fn encounter_participant(book: &EncounterBook, encounter: &str, pk: &str) -> Check {
    let enc = book
        .encounters
        .get(encounter)
        .ok_or("Unknown encounter")?;
    require(enc.participants.contains_key(pk), "Not a participant")?;
    Ok(())
}
fn apply_encounter_defeats(
    book: &EncounterBook,
    encounter: &str,
    pk: &str,
    p: &mut Player,
    all_players: &Map<String, Player>,
    updated: &mut Vec<(String, Player)>,
) -> Check {
    let enc = book
        .encounters
        .get(encounter)
        .ok_or("Unknown encounter")?;
    for (member, c) in &enc.participants {
        if c.status != CombatantStatus::Downed && c.hp != 0 {
            continue;
        }
        if member == pk {
            book.apply_defeat_to_survival(encounter, member, &mut p.survival)
                .map_err(encounter_err)?;
        } else if let Some(mut other) = all_players.get(member).cloned() {
            sync_player(&mut other, member)?;
            book.apply_defeat_to_survival(encounter, member, &mut other.survival)
                .map_err(encounter_err)?;
            updated.push((member.clone(), other));
        }
    }
    Ok(())
}
fn apply_effects(
    p: &mut Player,
    packet_id: &str,
    xp: Option<(SkillId, u32)>,
    events: &[String],
) -> Check {
    let mut effect = EffectApplication::new(format!("action:{packet_id}"));
    if let Some((skill, amount)) = xp {
        effect = effect.with_xp(skill, amount);
    }
    let active: Vec<(String, u16, bool)> = p
        .progress
        .active_quests
        .iter()
        .map(|(quest_id, state)| (quest_id.clone(), state.version, state.completed))
        .collect();
    for (quest_id, version, completed) in active {
        if completed {
            continue;
        }
        let Some(def) = progression::quest_def(&quest_id) else {
            continue;
        };
        if def.version != version {
            continue;
        }
        for objective in &def.objectives {
            if events.iter().any(|event| event == &objective.event) {
                effect = effect.with_quest_event(quest_id.clone(), objective.id.clone(), 1);
            }
        }
    }
    if effect.xp.is_empty() && effect.quest_events.is_empty() {
        return Ok(());
    }
    p.progress.apply_effect(&effect).map_err(progress_err)?;
    Ok(())
}
fn text(v: &str, max: usize) -> Check {
    require(
        !v.trim().is_empty()
            && v.chars().count() <= max
            && v.chars()
                .all(|c| c.is_alphanumeric() || " ,.'!?-+&()".contains(c)),
        "Use letters, numbers and simple punctuation",
    )
}
fn known(k: &str, designs: &Map<String, Design>) -> bool {
    ["wood", "fiber", "stone", "seed", "grain", "crystal"].contains(&k)
        || recipes().contains_key(k)
        || designs.contains_key(k)
}
fn valid_bundle_ids(items: &Bundle) -> Check {
    for k in items.keys() {
        require(inventory::item_def(k).is_some(), "Unknown item")?;
    }
    Ok(())
}
#[derive(Serialize, Deserialize, Debug, Clone)]
pub enum Action {
    Name(String),
    Gather(i32, i32),
    Craft(String),
    Build(i32, i32, String, String),
    Remove(i32, i32),
    Tend(i32, i32),
    Reap(i32, i32),
    Home(i32, i32),
    Nation(String),
    Join(String),
    Law(bool),
    Leave,
    Respawn,
    Offer(String, u32, String, u32, String),
    Buy(String),
    Cancel(String),
    Realm(String, u32, u8, u8, bool),
    Travel(i32, i32),
    Return,
    Design(String, u8, String, u8),
    Note(i32, i32, String),
    Here(i32, i32, i32),
    Eat(String),
    Rest(i32, i32),
    QuestAccept(String),
    QuestClaim(String),
    /// Signed self-reported position used to validate reach for nearby actions.
    /// Existing players without a position keep the legacy client-checked reach.
    At(i32, i32),
    Inventory(inventory::InventoryAction),
    ChestStore {
        x: i32,
        z: i32,
        item_id: String,
        qty: u32,
    },
    ChestTake {
        x: i32,
        z: i32,
        item_id: String,
        qty: u32,
    },
    Drop {
        x: i32,
        z: i32,
        item_id: String,
        qty: u32,
    },
    Pickup {
        x: i32,
        z: i32,
        item_id: String,
        qty: u32,
    },
    EncounterStart {
        template: String,
        site: String,
        x: i32,
        z: i32,
        generation: u64,
    },
    EncounterJoin(String),
    EncounterBegin(String),
    EncounterChoice {
        encounter: String,
        turn: u32,
        choice: Choice,
    },
    EncounterResolve {
        encounter: String,
        turn: u32,
    },
    EncounterRetreat(String),
    EncounterPeaceful {
        encounter: String,
        story_id: String,
    },
    EncounterSettle(String),
    EncounterClaim(String),
    EncounterMissing(String),
    EncounterRespawn(String),
    VillageFound {
        id: String,
        name: String,
        x: i32,
        z: i32,
        w: u32,
        h: u32,
    },
    VillageExpand {
        village: String,
        x: i32,
        z: i32,
        w: u32,
        h: u32,
    },
    VillageJoin {
        village: String,
    },
    VillageRequest {
        village: String,
    },
    VillageApprove {
        village: String,
        target: String,
        role: Role,
    },
    VillageReject {
        village: String,
        target: String,
    },
    VillageInvite {
        village: String,
        target: String,
    },
    VillageSetRole {
        village: String,
        target: String,
        role: Role,
    },
    VillageKick {
        village: String,
        target: String,
    },
    VillageLeave {
        village: String,
    },
    VillageSetPolicy {
        village: String,
        policy: VillagePolicy,
    },
    VillageProposeOwner {
        village: String,
        target: String,
    },
    VillageAcceptOwner {
        village: String,
    },
    VillageCancelOwner {
        village: String,
    },
    VillageRecover {
        village: String,
    },
    VillageDeposit {
        village: String,
        items: Bundle,
    },
    VillageWithdraw {
        village: String,
        items: Bundle,
        approver: Option<String>,
    },
    VillageProjectCreate {
        village: String,
        id: String,
        definition: String,
        x: i32,
        z: i32,
        required: Bundle,
    },
    VillageProjectContribute {
        village: String,
        id: String,
        items: Bundle,
    },
    VillageProjectBlock {
        village: String,
        id: String,
        reason: String,
    },
    VillageProjectCancel {
        village: String,
        id: String,
    },
    VillageProjectComplete {
        village: String,
        id: String,
    },
    PartyCreate {
        id: String,
        capacity: u8,
    },
    PartyInvite {
        party: String,
        target: String,
    },
    PartyAccept {
        party: String,
    },
    PartyKick {
        target: String,
    },
    PartyLeave,
    MarketDeposit {
        market: String,
        items: Bundle,
    },
    MarketWithdraw {
        market: String,
        items: Bundle,
    },
    MarketOrder {
        market: String,
        id: String,
        give: Bundle,
        want: Bundle,
        qty: u32,
        visibility: VisibilityPolicy,
        expires: Option<u64>,
    },
    MarketFill {
        market: String,
        id: String,
        qty: u32,
    },
    MarketCancel {
        market: String,
        id: String,
    },
    MarketExpire {
        market: String,
        id: String,
    },
    HandoffOpen {
        capacity: u32,
    },
    HandoffDeposit {
        items: Bundle,
    },
    HandoffWithdraw {
        items: Bundle,
    },
    HandoffPropose {
        id: String,
        counterparty: String,
        give: Bundle,
        want: Bundle,
        sig: String,
    },
    HandoffAccept {
        id: String,
        sig: String,
    },
    HandoffCancel {
        id: String,
        sig: String,
    },
}
fn default_survival() -> Survival {
    Survival::new(SpawnAnchor {
        realm: "haven".into(),
        x: 0,
        z: 8,
    })
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct Player {
    pub name: String,
    pub realm: String,
    pub bag: Bag,
    #[serde(default)]
    pub inventory: Inventory,
    pub homes: Map<String, (i32, i32)>,
    pub memberships: Map<String, String>,
    #[serde(default = "default_survival")]
    pub survival: Survival,
    #[serde(default)]
    pub progress: CharacterProgress,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<(i32, i32)>,
}
impl Default for Player {
    fn default() -> Self {
        Self {
            name: String::new(),
            realm: String::new(),
            bag: Bag::new(),
            inventory: Inventory::default(),
            homes: Map::new(),
            memberships: Map::new(),
            survival: default_survival(),
            progress: CharacterProgress::new(),
            at: None,
        }
    }
}
impl Player {
    fn new(pk: &str) -> Self {
        Self {
            name: format!("Scout {}", &pk[..5]),
            realm: "haven".into(),
            inventory: Inventory::new(pk),
            ..Default::default()
        }
    }
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Building {
    pub kind: String,
    pub by: String,
    pub label: String,
    pub growth: u8,
    pub x: i32,
    pub z: i32,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Nation {
    pub name: String,
    pub closed: bool,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Trade {
    pub by: String,
    pub give: String,
    pub n: u32,
    pub want: String,
    pub count: u32,
    pub title: String,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Design {
    pub by: String,
    pub name: String,
    pub style: u8,
    pub material: String,
    pub amount: u8,
}
#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Realm {
    pub name: String,
    pub seed: u32,
    pub yield_rate: u8,
    pub grow: u8,
    pub commons: bool,
    pub by: String,
    pub buildings: Map<String, Building>,
    pub cleared: Set<String>,
    pub nations: Map<String, Nation>,
    pub trades: Map<String, Trade>,
    pub notes: Map<String, (String, String)>,
    #[serde(default)]
    pub containers: Map<String, Inventory>,
    #[serde(default)]
    pub drops: Map<String, Vec<DroppedItem>>,
}
#[derive(Serialize, Clone)]
pub struct Game {
    pub players: Map<String, Player>,
    pub realms: Map<String, Realm>,
    pub designs: Map<String, Design>,
    pub history: Vec<(String, String, String, String)>,
    pub encounters: EncounterBook,
    pub villages: VillageBook,
    pub parties: PartyBook,
    pub markets: Map<String, Market>,
    pub handoffs: HandoffBook,
    #[serde(skip)]
    pub canonical: bool,
    #[cfg(terrace_profile)]
    #[serde(skip)]
    pub terrain_profile: u8,
}
#[derive(Deserialize)]
struct GameWire {
    #[serde(default)]
    players: Map<String, Player>,
    #[serde(default)]
    realms: Map<String, Realm>,
    #[serde(default)]
    designs: Map<String, Design>,
    #[serde(default)]
    history: Vec<(String, String, String, String)>,
    #[serde(default)]
    encounters: EncounterBook,
    #[serde(default)]
    villages: VillageBook,
    #[serde(default)]
    parties: PartyBook,
    #[serde(default)]
    markets: Map<String, Market>,
    #[serde(default)]
    handoffs: HandoffBook,
}
impl<'de> Deserialize<'de> for Game {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let mut wire = GameWire::deserialize(deserializer)?;
        for (pk, p) in wire.players.iter_mut() {
            if p.inventory.owner.is_empty() {
                if let Ok(inv) = inventory::migrate_legacy_bag(pk, &p.bag) {
                    p.inventory = inv;
                }
            }
            if p.inventory.owner == *pk {
                p.bag = p.inventory.item_totals();
            }
        }
        let mut game = Game {
            players: wire.players,
            realms: wire.realms,
            designs: wire.designs,
            history: wire.history,
            encounters: wire.encounters,
            villages: wire.villages,
            parties: wire.parties,
            markets: wire.markets,
            handoffs: wire.handoffs,
            canonical: false,
            #[cfg(terrace_profile)]
            terrain_profile: 0,
        };
        #[cfg(terrace_profile)]
        {
            game.terrain_profile = 0;
        }
        Ok(game)
    }
}
impl Default for Game {
    fn default() -> Self {
        let mut game = Self {
            players: Map::new(),
            realms: Map::new(),
            designs: Map::new(),
            history: Vec::new(),
            encounters: EncounterBook::default(),
            villages: VillageBook::default(),
            parties: PartyBook::default(),
            markets: Map::new(),
            handoffs: HandoffBook::default(),
            canonical: false,
            #[cfg(terrace_profile)]
            terrain_profile: 0,
        };
        #[cfg(terrace_profile)]
        {
            game.terrain_profile = 0;
        }
        game
    }
}
/// Tiles a traveler may act across once they have a signed position.
const REACH_TILES: i32 = 3;

fn check_reach(p: &Player, x: i32, z: i32) -> Check {
    if let Some((ax, az)) = p.at {
        require(
            (ax - x).abs().max((az - z).abs()) <= REACH_TILES,
            "Too far away — move closer",
        )?;
    }
    Ok(())
}

pub fn pos(x: i32, z: i32) -> Result<String, &'static str> {
    require(
        (-R..=R).contains(&x) && (-R..=R).contains(&z),
        "Outside the map",
    )?;
    Ok(format!("{x},{z}"))
}
fn pos_for(canonical: bool, x: i32, z: i32) -> Result<String, &'static str> {
    require(
        if canonical {
            canonical::in_bounds(x, z)
        } else {
            (-R..=R).contains(&x) && (-R..=R).contains(&z)
        },
        "Outside the map",
    )?;
    Ok(format!("{x},{z}"))
}
fn rule_at(canonical: bool, seed: u32, x: i32, z: i32) -> TileRule {
    if canonical {
        canonical::tile_rule(x, z)
    } else {
        let (height, resource) = tile(seed, x, z);
        TileRule {
            height,
            water: height <= 0,
            resource,
            structure: false,
        }
    }
}

#[cfg(terrace_profile)]
fn rule_at_profile(
    canonical: bool,
    seed: u32,
    terrain_profile: u8,
    x: i32,
    z: i32,
) -> TileRule {
    if canonical {
        canonical::tile_rule_profile(terrain_profile, x, z)
    } else {
        rule_at(false, seed, x, z)
    }
}

#[cfg(terrace_profile)]
fn locate_encounter_site_profile(
    template: TemplateId,
    site: &str,
    x: i32,
    z: i32,
    terrain_profile: u8,
) -> Result<(String, bool), &'static str> {
    if !canonical::in_bounds(x, z) {
        return Err("Outside the map");
    }
    if site.is_empty()
        || site.len() > 64
        || !site
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.:/".contains(&b))
    {
        return Err("Invalid encounter site");
    }
    for desc in canonical::sites_near_profile(terrain_profile, x, z, 16) {
        if desc.id == site || desc.template_id == site {
            if desc.encounter_template_id.as_deref() != Some(template.as_str()) {
                return Err("Encounter template does not match site");
            }
            return Ok((desc.id, desc.safe_zone));
        }
    }
    let mut best: Option<(i32, String)> = None;
    let cx0 = (x - 8).div_euclid(32);
    let cx1 = (x + 8).div_euclid(32);
    let cz0 = (z - 8).div_euclid(32);
    let cz1 = (z + 8).div_euclid(32);
    for cz in cz0..=cz1 {
        for cx in cx0..=cx1 {
            for desc in canonical::wildlife_in_chunk_profile(terrain_profile, cx, cz) {
                if desc.id != site && desc.wildlife_id != site {
                    continue;
                }
                if desc.encounter_template_id.as_deref() != Some(template.as_str()) {
                    continue;
                }
                let dist = (desc.x - x).abs().max((desc.z - z).abs());
                if dist > 8 {
                    continue;
                }
                let better = match &best {
                    None => true,
                    Some((d, id)) => dist < *d || (dist == *d && desc.id < *id),
                };
                if better {
                    best = Some((dist, desc.id));
                }
            }
        }
    }
    if let Some((_, id)) = best {
        return Ok((id, false));
    }
    Err("Unknown or out-of-reach encounter site")
}
impl Realm {
    fn claim(&self, x: i32, z: i32) -> Option<&str> {
        self.buildings
            .values()
            .find(|b| b.kind == "hall" && (b.x - x).abs() <= 4 && (b.z - z).abs() <= 4)
            .map(|b| b.by.as_str())
    }
    fn access(&self, x: i32, z: i32, member: &str) -> Check {
        if let Some(owner) = self.claim(x, z) {
            let closed = self.nations.get(owner).map(|n| n.closed).unwrap_or(true);
            require(
                !closed || member == owner,
                "This village reserves land for members",
            )?;
        }
        Ok(())
    }
}
pub fn recipes() -> Map<&'static str, Vec<(&'static str, u32)>> {
    Map::from([
        ("axe", vec![("wood", 2), ("stone", 2)]),
        ("plank", vec![("wood", 2)]),
        ("cloth", vec![("fiber", 2)]),
        ("lantern", vec![("crystal", 1), ("wood", 1)]),
        ("bread", vec![("grain", 2)]),
        ("pick", vec![("stone", 3), ("wood", 1)]),
        ("bandage", vec![("cloth", 1), ("fiber", 1)]),
    ])
}
pub fn costs() -> Map<&'static str, Vec<(&'static str, u32)>> {
    Map::from([
        ("hut", vec![("plank", 2), ("stone", 2)]),
        ("hall", vec![("plank", 3), ("stone", 3), ("cloth", 1)]),
        ("farm", vec![("wood", 1), ("seed", 1)]),
        ("grove", vec![("seed", 1)]),
        ("bridge", vec![("wood", 2)]),
        ("portal", vec![("stone", 2), ("crystal", 1)]),
        ("beacon", vec![("lantern", 1)]),
        ("fence", vec![("wood", 1)]),
        ("path", vec![("stone", 1)]),
        ("mill", vec![("plank", 2), ("cloth", 1)]),
        ("tent", vec![("cloth", 1), ("wood", 1)]),
        ("chest", vec![("plank", 4)]),
        ("campfire", vec![("wood", 3), ("stone", 3)]),
        ("workbench", vec![("plank", 4), ("stone", 2)]),
    ])
}
impl Game {
    pub fn new(profile: super::profile::Profile) -> Self {
        let mut g = Self {
            canonical: profile.canonical,
            ..Self::default()
        };
        #[cfg(terrace_profile)]
        {
            g.terrain_profile = profile.terrain_profile;
        }
        for (id, name, seed, yield_rate, grow) in [
            (
                "haven",
                "Haven",
                profile.seed,
                profile.yield_rate,
                profile.grow,
            ),
            ("ember", "Ember Reach", 81924, 2, 3),
        ] {
            g.realms.insert(
                id.into(),
                Realm {
                    name: name.into(),
                    commons: id == "haven" && profile.commons,
                    seed,
                    yield_rate,
                    grow,
                    ..Default::default()
                },
            );
        }
        g
    }

    pub fn validate(&self) -> Check {
        for (pk, p) in &self.players {
            require(p.inventory.owner == *pk, "Inventory owner mismatch")?;
            p.inventory.validate().map_err(inv_err)?;
            require(p.bag == p.inventory.item_totals(), "Bag is out of sync")?;
            p.survival.validate().map_err(survival_err)?;
            p.progress.validate().map_err(progress_err)?;
        }
        for realm in self.realms.values() {
            for inv in realm.containers.values() {
                inv.validate().map_err(inv_err)?;
            }
        }
        self.encounters.validate().map_err(encounter_err)?;
        self.villages.validate().map_err(domain_err)?;
        self.parties.validate().map_err(domain_err)?;
        for market in self.markets.values() {
            market.validate().map_err(domain_err)?;
        }
        self.handoffs.validate().map_err(domain_err)?;
        Ok(())
    }

    pub fn apply(&mut self, id: &str, pk: &str, world: &str, action: &Action) -> Check {
        let canonical = self.canonical;
        #[cfg(terrace_profile)]
        let terrain_profile = self.terrain_profile;
        let mut p = self
            .players
            .get(pk)
            .cloned()
            .unwrap_or_else(|| Player::new(pk));
        require(p.realm == world, "Player is in a different realm")?;
        sync_player(&mut p, pk)?;
        let w = self.realms.get(world).ok_or("Unknown realm")?;
        let member = p.memberships.get(world).cloned().unwrap_or_default();
        let tick = self.history.len() as u64 + 1;
        let mut updated: Vec<(String, Player)> = Vec::new();
        let label = match action {
            Action::Name(name) => {
                text(name, 20)?;
                p.name = name.clone();
                format!("now travels as {name}")
            }
            Action::Gather(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                w.access(*x, *z, &member)?;
                require(
                    !w.cleared.contains(&key) && !w.buildings.contains_key(&key),
                    "Already gathered",
                )?;
                #[cfg(not(terrace_profile))]
                let res = rule_at(canonical, w.seed, *x, *z).resource;
                #[cfg(terrace_profile)]
                let res = rule_at_profile(canonical, w.seed, terrain_profile, *x, *z).resource;
                let (k, n, tool, effort, skill) = match res {
                    1 | 5 => ("wood", 3, Some(ToolType::Axe), EffortAction::Gather, SkillId::Woodcutting),
                    2 => ("stone", 3, Some(ToolType::Pick), EffortAction::Mining, SkillId::Mining),
                    3 => ("fiber", 2, None, EffortAction::Gather, SkillId::Farming),
                    4 => ("crystal", 1, Some(ToolType::Pick), EffortAction::Mining, SkillId::Mining),
                    _ => return Err("No resource on this tile"),
                };
                let tier = tool.and_then(|t| use_best_tool(&mut p.inventory, t)).unwrap_or(0);
                let yield_bonus = p.progress.yield_bonus(k);
                let amount = (n + 2 * tier as u32 + yield_bonus) * w.yield_rate as u32;
                let effort_key = if matches!(res, 2 | 4) { "mining" } else { "gather" };
                let cost = p.progress.effective_effort_cost(effort.stamina_cost(), effort_key);
                p.survival
                    .spend_effort_cost(effort, cost)
                    .map_err(survival_err)?;
                inv_grant_effect(&mut p, &format!("gather:{id}:{k}"), k, amount)?;
                if matches!(res, 1 | 3 | 5) {
                    inv_grant_effect(&mut p, &format!("gather:{id}:seed"), "seed", 1)?;
                }
                let events = vec!["move:resource".to_string(), format!("gather:{k}")];
                apply_effects(&mut p, id, Some((skill, 1)), &events)?;
                sync_bag(&mut p);
                self.realms.get_mut(world).unwrap().cleared.insert(key);
                format!("gathered {amount} {k}")
            }
            Action::Craft(k) => {
                let (name, q) = if let Some(d) = self.designs.get(k) {
                    inv_pay(&mut p.inventory, &[(&d.material, d.amount as u32)])?;
                    (d.name.clone(), 1)
                } else {
                    let r = recipes();
                    let recipe_cost = r.get(k.as_str()).ok_or("Unknown recipe")?;
                    inv_pay(&mut p.inventory, recipe_cost)?;
                    (
                        k.clone(),
                        if matches!(k.as_str(), "plank" | "bandage") { 2 } else { 1 },
                    )
                };
                let effort_cost = p
                    .progress
                    .effective_effort_cost(EffortAction::Craft.stamina_cost(), "craft");
                p.survival
                    .spend_effort_cost(EffortAction::Craft, effort_cost)
                    .map_err(survival_err)?;
                inv_grant_effect(&mut p, &format!("craft:{id}:{k}"), k, q)?;
                let mut events = vec![format!("craft:{k}")];
                if matches!(k.as_str(), "axe" | "pick") {
                    events.push("craft:tool".into());
                }
                if k == "bread" {
                    events.push("cook:bread".into());
                }
                apply_effects(&mut p, id, Some((SkillId::Crafting, 3)), &events)?;
                sync_bag(&mut p);
                format!("crafted {name}")
            }
            Action::Build(x, z, kind, label) => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                require(!w.buildings.contains_key(&key), "Tile already built on")?;
                #[cfg(not(terrace_profile))]
                let rule = rule_at(canonical, w.seed, *x, *z);
                #[cfg(terrace_profile)]
                let rule = rule_at_profile(canonical, w.seed, terrain_profile, *x, *z);
                require(
                    !rule.water || kind == "bridge",
                    "Build on dry land or use a bridge",
                )?;
                require(rule.height < 64, "Summit is too steep")?;
                require(!rule.structure, "Something is already here")?;
                require(
                    rule.resource == 0 || w.cleared.contains(&key),
                    "Gather the resource first",
                )?;
                w.access(*x, *z, &member)?;
                match kind.as_str() {
                    "portal" => require(
                        label != world && self.realms.contains_key(label),
                        "Select another realm",
                    )?,
                    "hall" => {
                        text(label, 24)?;
                        require(!w.commons, "This world is common land")?;
                        require(member.is_empty(), "Leave your current nation first")?;
                        require(
                            !w.buildings.values().any(|b| {
                                b.kind == "hall"
                                    && (b.by == pk
                                        || ((b.x - *x).abs() <= 8 && (b.z - *z).abs() <= 8))
                            }),
                            "One hall each, at least nine tiles apart",
                        )?;
                    }
                    _ => require(label.is_empty(), "Unexpected building label")?,
                }
                let name = if let Some(d) = self.designs.get(kind) {
                    inv_pay(&mut p.inventory, &[(kind, 1)])?;
                    d.name.clone()
                } else {
                    let c = costs();
                    inv_pay(
                        &mut p.inventory,
                        c.get(kind.as_str()).ok_or("Unknown building")?,
                    )?;
                    kind.clone()
                };
                let effort_cost = p
                    .progress
                    .effective_effort_cost(EffortAction::Build.stamina_cost(), "build");
                p.survival
                    .spend_effort_cost(EffortAction::Build, effort_cost)
                    .map_err(survival_err)?;
                let mut events = vec![format!("build:{kind}")];
                match kind.as_str() {
                    "hut" | "tent" => events.push("build:hut".into()),
                    "campfire" => events.push("build:campfire".into()),
                    "farm" => events.push("plant:seed".into()),
                    "chest" => events.push("craft:chest".into()),
                    _ => {}
                }
                apply_effects(&mut p, id, Some((SkillId::Construction, 5)), &events)?;
                sync_bag(&mut p);
                if kind == "hall" {
                    p.memberships.insert(world.into(), pk.into());
                }
                if kind == "hut" {
                    p.homes.insert(world.into(), (*x, *z));
                }
                let realm = self.realms.get_mut(world).unwrap();
                realm.buildings.insert(
                    key.clone(),
                    Building {
                        kind: kind.clone(),
                        by: pk.into(),
                        x: *x,
                        z: *z,
                        label: label.clone(),
                        growth: 0,
                    },
                );
                if kind == "chest" {
                    realm
                        .containers
                        .insert(key.clone(), new_chest_inventory(&format!("chest:{world}:{key}")));
                }
                if kind == "hall" {
                    format!("founded {label} at {x}, {z}")
                } else {
                    format!("built {name} at {x}, {z}")
                }
            }
            Action::Remove(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                let b = w.buildings.get(&key).ok_or("No building")?;
                require(
                    b.by == pk && b.kind != "hall",
                    "Only owners can remove structures. Halls are permanent",
                )?;
                let name = b.kind.clone();
                if name == "chest" {
                    let has_items = w
                        .containers
                        .get(&key)
                        .is_some_and(|inv| !inventory_is_empty(inv));
                    require(!has_items, "Chest is not empty")?;
                }
                let realm = self.realms.get_mut(world).unwrap();
                realm.buildings.remove(&key);
                realm.containers.remove(&key);
                format!("removed {name}")
            }
            Action::Tend(x, z) | Action::Reap(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                let b = w.buildings.get(&key).ok_or("No planting here")?;
                require(
                    b.by == pk && matches!(b.kind.as_str(), "farm" | "grove"),
                    "Choose your own farm or grove",
                )?;
                let need = w.grow;
                let kind = b.kind.clone();
                let tending = matches!(action, Action::Tend(..));
                if tending {
                    require(b.growth < need, "Ready for harvest")?;
                } else {
                    require(b.growth >= need, "Water the planting first")?;
                }
                let effort_cost = p
                    .progress
                    .effective_effort_cost(EffortAction::Tend.stamina_cost(), "tend");
                p.survival
                    .spend_effort_cost(EffortAction::Tend, effort_cost)
                    .map_err(survival_err)?;
                if tending {
                    let events = vec!["tend:crop".to_string(), format!("tend:{kind}")];
                    apply_effects(&mut p, id, Some((SkillId::Farming, 3)), &events)?;
                    self.realms
                        .get_mut(world)
                        .unwrap()
                        .buildings
                        .get_mut(&key)
                        .unwrap()
                        .growth += 1;
                    "watered a planting".into()
                } else {
                    let k = if kind == "grove" { "wood" } else { "grain" };
                    let bonus = if w.buildings.values().any(|b| {
                        b.kind == "mill" && (b.x - *x).abs() <= 4 && (b.z - *z).abs() <= 4
                    }) {
                        2
                    } else {
                        0
                    };
                    let events = vec!["harvest:crop".to_string(), format!("harvest:{k}")];
                    apply_effects(&mut p, id, Some((SkillId::Farming, 3)), &events)?;
                    let yield_bonus = p.progress.yield_bonus(if kind == "grove" { "wood" } else { "grain" });
                    inv_grant_effect(&mut p, &format!("reap:{id}:{k}"), k, 3 + bonus + yield_bonus)?;
                    inv_grant_effect(&mut p, &format!("reap:{id}:seed"), "seed", 1)?;
                    sync_bag(&mut p);
                    self.realms
                        .get_mut(world)
                        .unwrap()
                        .buildings
                        .get_mut(&key)
                        .unwrap()
                        .growth = 0;
                    format!("harvested {k}")
                }
            }
            Action::Home(x, z) => {
                pos_for(canonical, *x, *z)?;
                #[cfg(not(terrace_profile))]
                let rule = rule_at(canonical, w.seed, *x, *z);
                #[cfg(terrace_profile)]
                let rule = rule_at_profile(canonical, w.seed, terrain_profile, *x, *z);
                require(!rule.water && rule.height > 0, "Mark dry land")?;
                p.homes.insert(world.into(), (*x, *z));
                "marked home".into()
            }
            Action::Nation(name) => {
                text(name, 24)?;
                require(
                    member == pk && !w.nations.contains_key(pk),
                    "Found a village first",
                )?;
                self.realms.get_mut(world).unwrap().nations.insert(
                    pk.into(),
                    Nation {
                        name: name.clone(),
                        closed: true,
                    },
                );
                format!("proclaimed {name}")
            }
            Action::Join(owner) => {
                require(member.is_empty(), "Already a member")?;
                let n = w.nations.get(owner).ok_or("Unknown nation")?;
                p.memberships.insert(world.into(), owner.clone());
                format!("joined {}", n.name)
            }
            Action::Leave => {
                require(
                    !member.is_empty() && member != pk,
                    "Founders stay with their village",
                )?;
                p.memberships.remove(world);
                "left a nation".into()
            }
            Action::Respawn => {
                p.survival.respawn().map_err(survival_err)?;
                "respawned".into()
            }
            Action::Law(closed) => {
                self.realms
                    .get_mut(world)
                    .unwrap()
                    .nations
                    .get_mut(pk)
                    .ok_or("Only founders set laws")?
                    .closed = *closed;
                if *closed {
                    "reserved village land for members".into()
                } else {
                    "opened village land to visitors".into()
                }
            }
            Action::Offer(give, n, want, count, title) => {
                require(
                    *n > 0
                        && *n <= 999
                        && *count > 0
                        && *count <= 999
                        && give != want
                        && known(give, &self.designs)
                        && known(want, &self.designs),
                    "Choose two different goods and quantities 1–999",
                )?;
                if !title.is_empty() {
                    text(title, 48)?;
                }
                inv_pay(&mut p.inventory, &[(give, *n)])?;
                sync_bag(&mut p);
                apply_effects(&mut p, id, None, &["offer".to_string()])?;
                self.realms.get_mut(world).unwrap().trades.insert(
                    id.into(),
                    Trade {
                        by: pk.into(),
                        give: give.clone(),
                        n: *n,
                        want: want.clone(),
                        count: *count,
                        title: title.clone(),
                    },
                );
                if title.is_empty() {
                    "listed a trade".into()
                } else {
                    format!("posted a quest · {title}")
                }
            }
            Action::Buy(order) => {
                let t = w.trades.get(order).cloned().ok_or("Listing already closed")?;
                require(t.by != pk, "This is your listing")?;
                inv_pay(&mut p.inventory, &[(&t.want, t.count)])?;
                inv_grant_effect(
                    &mut p,
                    &format!("buy:{id}:give"),
                    &t.give,
                    t.n,
                )?;
                let mut seller = self
                    .players
                    .get(&t.by)
                    .cloned()
                    .unwrap_or_else(|| Player::new(&t.by));
                sync_player(&mut seller, &t.by)?;
                inv_grant_effect(
                    &mut seller,
                    &format!("buy:{id}:want:{}", t.by),
                    &t.want,
                    t.count,
                )?;
                sync_bag(&mut seller);
                sync_bag(&mut p);
                apply_effects(&mut p, id, None, &["buy".to_string()])?;
                self.realms.get_mut(world).unwrap().trades.remove(order);
                updated.push((t.by.clone(), seller));
                "completed an exchange".into()
            }
            Action::Cancel(order) => {
                let t = w.trades.get(order).cloned().ok_or("Listing already closed")?;
                require(t.by == pk, "Only the seller can cancel")?;
                inv_grant_effect(&mut p, &format!("cancel:{id}"), &t.give, t.n)?;
                sync_bag(&mut p);
                self.realms.get_mut(world).unwrap().trades.remove(order);
                "withdrew a listing".into()
            }
            Action::Realm(name, seed, y, g, c) => {
                text(name, 28)?;
                require(
                    (1..=4).contains(y) && (1..=6).contains(g),
                    "Yield 1–4 and growth 1–6",
                )?;
                self.realms.insert(
                    id.into(),
                    Realm {
                        name: name.clone(),
                        seed: *seed,
                        yield_rate: *y,
                        grow: *g,
                        commons: *c,
                        by: pk.into(),
                        ..Default::default()
                    },
                );
                format!("charted {name}")
            }
            Action::Travel(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                let b = w.buildings.get(&key).ok_or("No gateway here")?;
                require(b.kind == "portal", "Choose a gateway")?;
                p.realm = b.label.clone();
                apply_effects(&mut p, id, None, &["travel".to_string()])?;
                format!("entered {}", self.realms[&p.realm].name)
            }
            Action::Return => {
                require(world != "haven", "Already in Haven")?;
                p.realm = "haven".into();
                "returned to Haven".into()
            }
            Action::Design(name, style, material, amount) => {
                text(name, 22)?;
                require(
                    *style < 6
                        && [
                            "wood", "stone", "crystal", "grain", "cloth", "bread", "plank", "fiber",
                        ]
                        .contains(&material.as_str())
                        && (1..=24).contains(amount),
                    "Invalid design",
                )?;
                self.designs.insert(
                    id.into(),
                    Design {
                        by: pk.into(),
                        name: name.clone(),
                        style: *style,
                        material: material.clone(),
                        amount: *amount,
                    },
                );
                format!("published the {name} recipe")
            }
            Action::Note(x, z, msg) => {
                text(msg, 80)?;
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                w.access(*x, *z, &member)?;
                require(
                    w.notes.get(&key).is_none_or(|n| n.0 == pk),
                    "A traveler has left a note here",
                )?;
                self.realms
                    .get_mut(world)
                    .unwrap()
                    .notes
                    .insert(key, (pk.into(), msg.clone()));
                format!("left a field note at {x}, {z}")
            }
            Action::Eat(item) => {
                let food = match item.as_str() {
                    "berries" => Food::Berries,
                    "bread" => Food::Bread,
                    "stew" => Food::Stew,
                    _ => return Err("Unknown food"),
                };
                require(p.inventory.count_of(item) > 0, "Missing food")?;
                p.survival.eat(food).map_err(survival_err)?;
                inv_take(&mut p.inventory, item, 1).map_err(inv_err)?;
                sync_bag(&mut p);
                let events = vec![format!("eat:{item}")];
                apply_effects(&mut p, id, None, &events)?;
                format!("ate {item}")
            }
            Action::Rest(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                let b = w
                    .buildings
                    .get(&key)
                    .ok_or("Rest requires your own camp or bed")?;
                require(
                    b.by == pk && matches!(b.kind.as_str(), "hut" | "tent" | "hall"),
                    "Rest requires your own camp or bed",
                )?;
                require(
                    p.survival.status != SurvivalStatus::Downed,
                    "Traveler is downed",
                )?;
                let ration = ["bread", "berries", "stew"]
                    .into_iter()
                    .find(|item| p.inventory.count_of(item) > 0)
                    .ok_or("Need food to rest")?;
                p.survival.rest(true, true).map_err(survival_err)?;
                inv_take(&mut p.inventory, ration, 1).map_err(inv_err)?;
                sync_bag(&mut p);
                let events = vec!["rest".to_string()];
                apply_effects(&mut p, id, None, &events)?;
                "rested".into()
            }
            Action::QuestAccept(quest_id) => {
                let def = progression::quest_def(quest_id).ok_or("Unknown quest")?;
                p.progress.accept_quest(&def).map_err(progress_err)?;
                format!("accepted {}", def.id)
            }
            Action::QuestClaim(quest_id) => {
                let def = progression::quest_def(quest_id).ok_or("Unknown quest")?;
                let claim = p.progress.claim_quest(&def).map_err(progress_err)?;
                for reward in &claim.rewards {
                    if let Reward::Item { item_id, qty } = reward {
                        inv_grant_effect(
                            &mut p,
                            &format!("quest:{id}:{}:{item_id}", def.id),
                            item_id,
                            *qty,
                        )?;
                    }
                }
                sync_bag(&mut p);
                format!("claimed {}", def.id)
            }
            Action::Inventory(act) => {
                match act {
                    InventoryAction::Grant { .. } => return Err("Grant is not allowed"),
                    InventoryAction::Pickup { .. } => return Err("Use the world pickup action"),
                    InventoryAction::Drop { .. } => return Err("Use the world drop action"),
                    InventoryAction::UseItem { .. } => {
                        let receipt = p.inventory.apply(act).map_err(inv_err)?;
                        match receipt.use_effect {
                            Some(UseEffect::Food { .. }) => {
                                let item = receipt.item_id.clone().unwrap_or_default();
                                let food = match item.as_str() {
                                    "berries" => Food::Berries,
                                    "bread" => Food::Bread,
                                    "stew" => Food::Stew,
                                    _ => return Err("Unknown food"),
                                };
                                p.survival.eat(food).map_err(survival_err)?;
                                let events = vec![format!("eat:{item}")];
                                apply_effects(&mut p, id, None, &events)?;
                            }
                            Some(UseEffect::Drink { hunger }) => {
                                p.survival.drink(hunger).map_err(survival_err)?;
                            }
                            Some(UseEffect::Heal { hp }) => {
                                p.survival.heal(hp).map_err(survival_err)?;
                            }
                            None => {}
                        }
                        sync_bag(&mut p);
                        "used an item".into()
                    }
                    InventoryAction::Repair { .. } => {
                        p.inventory.apply(act).map_err(inv_err)?;
                        sync_bag(&mut p);
                        apply_effects(&mut p, id, None, &["repair:tool".to_string()])?;
                        "repaired a tool".into()
                    }
                    _ => {
                        p.inventory.apply(act).map_err(inv_err)?;
                        sync_bag(&mut p);
                        "updated inventory".into()
                    }
                }
            }
            Action::ChestStore { x, z, item_id, qty } => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                require(*qty > 0, "Invalid quantity")?;
                require(inventory::item_def(item_id).is_some(), "Unknown item")?;
                let b = w.buildings.get(&key).ok_or("No chest here")?;
                require(b.kind == "chest", "No chest here")?;
                require(b.by == pk, "Only the chest owner can use this chest")?;
                let chest_owner = format!("chest:{world}:{key}");
                let mut chest = w
                    .containers
                    .get(&key)
                    .cloned()
                    .unwrap_or_else(|| new_chest_inventory(&chest_owner));
                transfer_items(&mut p.inventory, &mut chest, item_id, *qty).map_err(inv_err)?;
                sync_bag(&mut p);
                self.realms
                    .get_mut(world)
                    .unwrap()
                    .containers
                    .insert(key, chest);
                "stored items in chest".into()
            }
            Action::ChestTake { x, z, item_id, qty } => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                require(*qty > 0, "Invalid quantity")?;
                require(inventory::item_def(item_id).is_some(), "Unknown item")?;
                let b = w.buildings.get(&key).ok_or("No chest here")?;
                require(b.kind == "chest", "No chest here")?;
                require(b.by == pk, "Only the chest owner can use this chest")?;
                let chest_owner = format!("chest:{world}:{key}");
                let mut chest = w
                    .containers
                    .get(&key)
                    .cloned()
                    .unwrap_or_else(|| new_chest_inventory(&chest_owner));
                transfer_items(&mut chest, &mut p.inventory, item_id, *qty).map_err(inv_err)?;
                sync_bag(&mut p);
                self.realms
                    .get_mut(world)
                    .unwrap()
                    .containers
                    .insert(key, chest);
                "took items from chest".into()
            }
            Action::Drop { x, z, item_id, qty } => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                require(*qty > 0, "Invalid quantity")?;
                require(inventory::item_def(item_id).is_some(), "Unknown item")?;
                let mut remaining = *qty;
                let mut dropped = Vec::new();
                while remaining > 0 {
                    let (slot_id, stack_qty) = p
                        .inventory
                        .slots
                        .values()
                        .find(|s| s.item_id == *item_id)
                        .map(|s| (s.slot_id, s.qty))
                        .ok_or("Not enough items")?;
                    let take = stack_qty.min(remaining);
                    let receipt = p
                        .inventory
                        .apply(&InventoryAction::Drop {
                            slot_id,
                            count: take,
                        })
                        .map_err(inv_err)?;
                    let item = receipt.dropped.ok_or("Invalid drop")?;
                    remaining -= item.qty;
                    dropped.push(item);
                }
                let total: usize = w.drops.values().map(Vec::len).sum();
                let existing = w.drops.get(&key).map(Vec::len).unwrap_or(0);
                require(existing + dropped.len() <= MAX_DROPS_PER_TILE, "Too many drops here")?;
                require(total + dropped.len() <= MAX_DROPS_PER_REALM, "Too many drops here")?;
                sync_bag(&mut p);
                let realm = self.realms.get_mut(world).unwrap();
                realm.drops.entry(key).or_default().extend(dropped);
                format!("dropped {qty} {item_id}")
            }
            Action::Pickup { x, z, item_id, qty } => {
                let key = pos_for(canonical, *x, *z)?;
                check_reach(&p, *x, *z)?;
                require(*qty > 0, "Invalid quantity")?;
                require(inventory::item_def(item_id).is_some(), "Unknown item")?;
                let tile_drops = w.drops.get(&key).cloned().unwrap_or_default();
                let available: u32 = tile_drops
                    .iter()
                    .filter(|d| d.item_id == *item_id)
                    .map(|d| d.qty)
                    .sum();
                require(available >= *qty, "No such drop here")?;
                let mut remaining = *qty;
                let mut next_drops = Vec::new();
                for mut d in tile_drops {
                    if remaining == 0 || d.item_id != *item_id {
                        next_drops.push(d);
                        continue;
                    }
                    let take = if d.unique.is_some() {
                        1
                    } else {
                        d.qty.min(remaining)
                    };
                    let item = DroppedItem {
                        drop_id: d.drop_id.clone(),
                        owner: d.owner.clone(),
                        item_id: d.item_id.clone(),
                        qty: take,
                        quality: d.quality,
                        unique: if d.unique.is_some() {
                            d.unique.clone()
                        } else {
                            None
                        },
                    };
                    p.inventory
                        .apply(&InventoryAction::Pickup {
                            item,
                            to: None,
                        })
                        .map_err(inv_err)?;
                    remaining -= take;
                    if d.unique.is_none() && d.qty > take {
                        d.qty -= take;
                        next_drops.push(d);
                    }
                }
                require(remaining == 0, "No such drop here")?;
                sync_bag(&mut p);
                let realm = self.realms.get_mut(world).unwrap();
                if next_drops.is_empty() {
                    realm.drops.remove(&key);
                } else {
                    realm.drops.insert(key, next_drops);
                }
                format!("picked up {qty} {item_id}")
            }
            Action::EncounterStart {
                template,
                site,
                x,
                z,
                generation,
            } => {
                require(canonical, "Encounters require a canonical world")?;
                check_reach(&p, *x, *z)?;
                require(
                    p.survival.status != SurvivalStatus::Downed,
                    "Traveler is downed",
                )?;
                let template = TemplateId::parse(template).ok_or("Unknown encounter template")?;
                #[cfg(not(terrace_profile))]
                let (site_id, safe_zone) = locate_encounter_site(template, site, *x, *z)?;
                #[cfg(terrace_profile)]
                let (site_id, safe_zone) =
                    locate_encounter_site_profile(template, site, *x, *z, terrain_profile)?;
                let mut req = StartRequest::new(
                    TargetRef::new(
                        world,
                        world,
                        &site_id,
                        template,
                        *x,
                        *z,
                        *generation,
                    ),
                    SpawnAnchor {
                        realm: world.into(),
                        x: *x,
                        z: *z,
                    },
                    pk,
                    &[pk],
                );
                req.in_safe_zone = safe_zone;
                req.difficulty = template.difficulty();
                req.inventory_snapshots
                    .insert(pk.into(), p.inventory.item_totals());
                req.equipment_snapshots
                    .insert(pk.into(), equipment_ref(&p.inventory));
                req.survival_snapshots
                    .insert(pk.into(), (p.survival.hp, p.survival.stamina));
                req.combat_modifiers
                    .insert(pk.into(), combat_modifiers(&p.inventory));
                let mut book = self.encounters.clone();
                let encounter_id = book.start(&req).map_err(encounter_err)?;
                self.encounters = book;
                format!("started encounter {encounter_id}")
            }
            Action::EncounterJoin(encounter_id) => {
                require(
                    p.survival.status != SurvivalStatus::Downed,
                    "Traveler is downed",
                )?;
                let target = self
                    .encounters
                    .encounters
                    .get(encounter_id)
                    .ok_or("Unknown encounter")?
                    .target
                    .clone();
                require(target.realm == world, "Player is in a different realm")?;
                let mut req = JoinRequest::new(
                    encounter_id,
                    pk,
                    SpawnAnchor {
                        realm: target.realm.clone(),
                        x: target.x,
                        z: target.z,
                    },
                    target.enemy_generation,
                );
                req.inventory_snapshot = p.inventory.item_totals();
                req.equipment_snapshot_ref = equipment_ref(&p.inventory);
                req.survival_snapshot = Some((p.survival.hp, p.survival.stamina));
                req.combat_modifiers = combat_modifiers(&p.inventory);
                let mut book = self.encounters.clone();
                book.join(&req).map_err(encounter_err)?;
                self.encounters = book;
                format!("joined encounter {encounter_id}")
            }
            Action::EncounterBegin(encounter_id) => {
                encounter_participant(&self.encounters, encounter_id, pk)?;
                let mut book = self.encounters.clone();
                book.begin(encounter_id).map_err(encounter_err)?;
                self.encounters = book;
                format!("began encounter {encounter_id}")
            }
            Action::EncounterChoice {
                encounter,
                turn,
                choice,
            } => {
                let mut book = self.encounters.clone();
                encounter_participant(&book, encounter, pk)?;
                let old_consumed = book
                    .encounters
                    .get(encounter)
                    .and_then(|e| e.consumed_items.get(pk))
                    .cloned()
                    .unwrap_or_default();
                let receipt = book
                    .submit(encounter, pk, *turn, choice.clone())
                    .map_err(encounter_err)?;
                if receipt.duplicate {
                    return Err("Choice already submitted");
                }
                let new_consumed = book
                    .encounters
                    .get(encounter)
                    .and_then(|e| e.consumed_items.get(pk))
                    .cloned()
                    .unwrap_or_default();
                for (item, qty) in &new_consumed {
                    let before = old_consumed.get(item).copied().unwrap_or(0);
                    if *qty > before {
                        inv_take(&mut p.inventory, item, *qty - before).map_err(inv_err)?;
                    }
                }
                sync_bag(&mut p);
                apply_encounter_defeats(
                    &book,
                    encounter,
                    pk,
                    &mut p,
                    &self.players,
                    &mut updated,
                )?;
                self.encounters = book;
                format!("submitted choice for turn {turn}")
            }
            Action::EncounterResolve { encounter, turn } => {
                let mut book = self.encounters.clone();
                encounter_participant(&book, encounter, pk)?;
                let receipt = book.resolve(encounter, *turn).map_err(encounter_err)?;
                if receipt.duplicate {
                    return Err("Turn already resolved");
                }
                apply_encounter_defeats(
                    &book,
                    encounter,
                    pk,
                    &mut p,
                    &self.players,
                    &mut updated,
                )?;
                self.encounters = book;
                format!("resolved turn {turn}")
            }
            Action::EncounterRetreat(encounter_id) => {
                let mut book = self.encounters.clone();
                encounter_participant(&book, encounter_id, pk)?;
                let turn = book
                    .encounters
                    .get(encounter_id)
                    .ok_or("Unknown encounter")?
                    .turn;
                book.submit(encounter_id, pk, turn, Choice::Retreat)
                    .map_err(encounter_err)?;
                apply_encounter_defeats(
                    &book,
                    encounter_id,
                    pk,
                    &mut p,
                    &self.players,
                    &mut updated,
                )?;
                self.encounters = book;
                format!("retreated from encounter {encounter_id}")
            }
            Action::EncounterPeaceful {
                encounter,
                story_id,
            } => {
                let mut book = self.encounters.clone();
                encounter_participant(&book, encounter, pk)?;
                let receipt = book
                    .resolve_peaceful(encounter, pk, story_id)
                    .map_err(encounter_err)?;
                if receipt.duplicate {
                    return Err("Encounter already resolved");
                }
                self.encounters = book;
                format!("resolved {encounter} peacefully")
            }
            Action::EncounterSettle(encounter_id) => {
                let mut book = self.encounters.clone();
                encounter_participant(&book, encounter_id, pk)?;
                let receipt = book.settle(encounter_id).map_err(encounter_err)?;
                if receipt.duplicate {
                    return Err("Encounter already settled");
                }
                // Write the final combat HP/stamina back into the shared survival
                // state for every participant exactly once (first settle).
                let results: Vec<(String, u16, u16)> = book
                    .encounters
                    .get(encounter_id)
                    .map(|enc| {
                        enc.participants
                            .iter()
                            .map(|(member, c)| (member.clone(), c.hp, c.stamina))
                            .collect()
                    })
                    .unwrap_or_default();
                for (member, hp, stamina) in results {
                    if member == pk {
                        if p.survival.status != SurvivalStatus::Downed {
                            p.survival
                                .sync_from_combat(hp, stamina)
                                .map_err(survival_err)?;
                        }
                    } else if let Some(mut other) = self.players.get(&member).cloned() {
                        sync_player(&mut other, &member)?;
                        if other.survival.status != SurvivalStatus::Downed {
                            other
                                .survival
                                .sync_from_combat(hp, stamina)
                                .map_err(survival_err)?;
                        }
                        updated.push((member, other));
                    }
                }
                self.encounters = book;
                format!("settled encounter {encounter_id}")
            }
            Action::EncounterClaim(encounter_id) => {
                let mut book = self.encounters.clone();
                encounter_participant(&book, encounter_id, pk)?;
                let template = book
                    .encounters
                    .get(encounter_id)
                    .map(|enc| enc.template_id);
                let outcome = book
                    .claim_reward(encounter_id, pk, &mut p.inventory)
                    .map_err(encounter_err)?;
                sync_bag(&mut p);
                self.encounters = book;
                if let Some(template) = template {
                    let xp = template.combat_xp();
                    if xp > 0 {
                        apply_effects(&mut p, id, Some((SkillId::Combat, xp)), &[])?;
                    }
                }
                format!("reward {:?}: {:?}", outcome.status, outcome.delivered)
            }
            Action::EncounterMissing(encounter_id) => {
                let mut book = self.encounters.clone();
                encounter_participant(&book, encounter_id, pk)?;
                book.mark_missing(encounter_id, pk)
                    .map_err(encounter_err)?;
                self.encounters = book;
                format!("marked missing in {encounter_id}")
            }
            Action::EncounterRespawn(encounter_id) => {
                encounter_participant(&self.encounters, encounter_id, pk)?;
                self.encounters
                    .apply_respawn_to_survival(encounter_id, pk, &mut p.survival)
                    .map_err(encounter_err)?;
                format!("respawned from {encounter_id}")
            }
            Action::VillageFound {
                id: village_id,
                name,
                x,
                z,
                w: width,
                h: height,
            } => {
                let claim = village::claim_rect(*x, *z, *width, *height).map_err(domain_err)?;
                for (cx, cz) in &claim {
                    pos_for(canonical, *cx, *cz)?;
                }
                let contribution = village::founding_cost();
                take_bundle(&mut p.inventory, &contribution)?;
                let mut villages = self.villages.clone();
                villages
                    .found(village_id, pk, name, claim, contribution, tick)
                    .map_err(domain_err)?;
                sync_bag(&mut p);
                self.villages = villages;
                format!("founded village {village_id}")
            }
            Action::VillageExpand {
                village,
                x,
                z,
                w: width,
                h: height,
            } => {
                let claim = village::claim_rect(*x, *z, *width, *height).map_err(domain_err)?;
                for (cx, cz) in &claim {
                    pos_for(canonical, *cx, *cz)?;
                }
                let mut villages = self.villages.clone();
                villages
                    .expand_claim(pk, village, claim, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("expanded village {village}")
            }
            Action::VillageJoin { village } => {
                let mut villages = self.villages.clone();
                villages.join(village, pk, tick).map_err(domain_err)?;
                self.villages = villages;
                format!("joined village {village}")
            }
            Action::VillageRequest { village } => {
                let mut villages = self.villages.clone();
                villages.request_join(village, pk, tick).map_err(domain_err)?;
                self.villages = villages;
                format!("requested to join village {village}")
            }
            Action::VillageApprove {
                village,
                target,
                role,
            } => {
                let mut villages = self.villages.clone();
                villages
                    .approve_join(pk, village, target, *role, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("approved {target} in village {village}")
            }
            Action::VillageReject { village, target } => {
                let mut villages = self.villages.clone();
                villages
                    .reject_join(pk, village, target)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("rejected {target} from village {village}")
            }
            Action::VillageInvite { village, target } => {
                let mut villages = self.villages.clone();
                villages
                    .invite(pk, village, target, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("invited {target} to village {village}")
            }
            Action::VillageSetRole {
                village,
                target,
                role,
            } => {
                let mut villages = self.villages.clone();
                villages
                    .set_role(pk, village, target, *role, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("set {target} role in village {village}")
            }
            Action::VillageKick { village, target } => {
                let mut villages = self.villages.clone();
                villages
                    .kick(pk, village, target, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("removed {target} from village {village}")
            }
            Action::VillageLeave { village } => {
                let mut villages = self.villages.clone();
                villages.leave(village, pk, tick).map_err(domain_err)?;
                self.villages = villages;
                format!("left village {village}")
            }
            Action::VillageSetPolicy { village, policy } => {
                let mut villages = self.villages.clone();
                villages
                    .set_policy(village, pk, policy.clone(), tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("updated policy for village {village}")
            }
            Action::VillageProposeOwner { village, target } => {
                let mut villages = self.villages.clone();
                villages
                    .propose_owner(village, pk, target, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("proposed {target} as owner of {village}")
            }
            Action::VillageAcceptOwner { village } => {
                let mut villages = self.villages.clone();
                villages
                    .accept_owner(village, pk, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("accepted ownership of {village}")
            }
            Action::VillageCancelOwner { village } => {
                let mut villages = self.villages.clone();
                villages
                    .cancel_owner_transfer(village, pk)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("cancelled ownership transfer for {village}")
            }
            Action::VillageRecover { village } => {
                let mut villages = self.villages.clone();
                villages
                    .recover_abandoned(village, pk, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("recovered village {village}")
            }
            Action::VillageDeposit { village, items } => {
                valid_bundle_ids(items)?;
                let mut villages = self.villages.clone();
                take_bundle(&mut p.inventory, items)?;
                villages
                    .deposit(pk, village, items.clone(), tick)
                    .map_err(domain_err)?;
                sync_bag(&mut p);
                self.villages = villages;
                format!("deposited into village {village}")
            }
            Action::VillageWithdraw {
                village,
                items,
                approver,
            } => {
                valid_bundle_ids(items)?;
                let mut villages = self.villages.clone();
                villages
                    .withdraw(pk, village, approver.as_deref(), items.clone(), tick)
                    .map_err(domain_err)?;
                grant_bundle(
                    &mut p.inventory,
                    &format!("village-withdraw:{id}"),
                    items,
                )?;
                sync_bag(&mut p);
                self.villages = villages;
                format!("withdrew from village {village}")
            }
            Action::VillageProjectCreate {
                village,
                id: project_id,
                definition,
                x,
                z,
                required,
            } => {
                valid_bundle_ids(required)?;
                let mut villages = self.villages.clone();
                villages
                    .create_project(
                        pk,
                        village,
                        project_id,
                        definition,
                        (*x, *z),
                        required.clone(),
                        tick,
                    )
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("created project {project_id}")
            }
            Action::VillageProjectContribute {
                village,
                id: project_id,
                items,
            } => {
                valid_bundle_ids(items)?;
                let mut villages = self.villages.clone();
                take_bundle(&mut p.inventory, items)?;
                villages
                    .contribute_project(pk, village, project_id, items.clone(), id, tick)
                    .map_err(domain_err)?;
                sync_bag(&mut p);
                self.villages = villages;
                format!("contributed to project {project_id}")
            }
            Action::VillageProjectBlock {
                village,
                id: project_id,
                reason,
            } => {
                let mut villages = self.villages.clone();
                villages
                    .block_project(pk, village, project_id, reason, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("blocked project {project_id}")
            }
            Action::VillageProjectCancel {
                village,
                id: project_id,
            } => {
                let mut villages = self.villages.clone();
                let receipt = villages
                    .cancel_project(pk, village, project_id, id, tick)
                    .map_err(domain_err)?;
                for (contributor, bundle) in &receipt.refunds {
                    let prefix = format!("village-refund:{id}:{contributor}");
                    if contributor == pk {
                        grant_bundle(&mut p.inventory, &prefix, bundle)?;
                        sync_bag(&mut p);
                    } else {
                        let mut other = self
                            .players
                            .get(contributor)
                            .cloned()
                            .ok_or("Unknown contributor")?;
                        sync_player(&mut other, contributor)?;
                        grant_bundle(&mut other.inventory, &prefix, bundle)?;
                        sync_bag(&mut other);
                        updated.push((contributor.clone(), other));
                    }
                }
                self.villages = villages;
                format!("cancelled project {project_id}")
            }
            Action::VillageProjectComplete {
                village,
                id: project_id,
            } => {
                let mut villages = self.villages.clone();
                villages
                    .complete_project(pk, village, project_id, id, tick)
                    .map_err(domain_err)?;
                self.villages = villages;
                format!("completed project {project_id}")
            }
            Action::PartyCreate { id: party_id, capacity } => {
                let mut parties = self.parties.clone();
                parties.create(pk, party_id, *capacity).map_err(domain_err)?;
                self.parties = parties;
                format!("created party {party_id}")
            }
            Action::PartyInvite { party, target } => {
                let mut parties = self.parties.clone();
                parties
                    .invite(pk, party, target)
                    .map_err(domain_err)?;
                self.parties = parties;
                format!("invited {target} to party {party}")
            }
            Action::PartyAccept { party } => {
                let mut parties = self.parties.clone();
                parties.accept(pk, party).map_err(domain_err)?;
                self.parties = parties;
                format!("joined party {party}")
            }
            Action::PartyKick { target } => {
                let mut parties = self.parties.clone();
                parties.kick(pk, target).map_err(domain_err)?;
                self.parties = parties;
                format!("kicked {target} from the party")
            }
            Action::PartyLeave => {
                let mut parties = self.parties.clone();
                parties.leave(pk).map_err(domain_err)?;
                self.parties = parties;
                "left the party".into()
            }
            Action::MarketDeposit {
                market: market_id,
                items,
            } => {
                valid_bundle_ids(items)?;
                let mut market = match self.markets.get(market_id).cloned() {
                    Some(m) => m,
                    None => Market::new(market_id).map_err(domain_err)?,
                };
                take_bundle(&mut p.inventory, items)?;
                market.deposit(pk, items.clone()).map_err(domain_err)?;
                sync_bag(&mut p);
                self.markets.insert(market_id.clone(), market);
                format!("deposited into market {market_id}")
            }
            Action::MarketWithdraw {
                market: market_id,
                items,
            } => {
                valid_bundle_ids(items)?;
                let mut market = self
                    .markets
                    .get(market_id)
                    .cloned()
                    .ok_or("Unknown market")?;
                market.withdraw(pk, items.clone()).map_err(domain_err)?;
                grant_bundle(
                    &mut p.inventory,
                    &format!("market-withdraw:{id}"),
                    items,
                )?;
                sync_bag(&mut p);
                self.markets.insert(market_id.clone(), market);
                format!("withdrew from market {market_id}")
            }
            Action::MarketOrder {
                market: market_id,
                id: order_id,
                give,
                want,
                qty,
                visibility,
                expires,
            } => {
                valid_bundle_ids(give)?;
                valid_bundle_ids(want)?;
                let mut market = self
                    .markets
                    .get(market_id)
                    .cloned()
                    .ok_or("Unknown market")?;
                market
                    .create_order(
                        pk,
                        order_id,
                        give.clone(),
                        want.clone(),
                        *qty,
                        *visibility,
                        *expires,
                        tick,
                        id,
                    )
                    .map_err(domain_err)?;
                self.markets.insert(market_id.clone(), market);
                format!("created order {order_id}")
            }
            Action::MarketFill {
                market: market_id,
                id: order_id,
                qty,
            } => {
                let mut market = self
                    .markets
                    .get(market_id)
                    .cloned()
                    .ok_or("Unknown market")?;
                market
                    .fill_order(pk, order_id, *qty, id, tick)
                    .map_err(domain_err)?;
                self.markets.insert(market_id.clone(), market);
                format!("filled order {order_id}")
            }
            Action::MarketCancel {
                market: market_id,
                id: order_id,
            } => {
                let mut market = self
                    .markets
                    .get(market_id)
                    .cloned()
                    .ok_or("Unknown market")?;
                market
                    .cancel_order(pk, order_id, id)
                    .map_err(domain_err)?;
                self.markets.insert(market_id.clone(), market);
                format!("cancelled order {order_id}")
            }
            Action::MarketExpire {
                market: market_id,
                id: order_id,
            } => {
                let mut market = self
                    .markets
                    .get(market_id)
                    .cloned()
                    .ok_or("Unknown market")?;
                market.expire_order(order_id, tick).map_err(domain_err)?;
                self.markets.insert(market_id.clone(), market);
                format!("expired order {order_id}")
            }
            Action::HandoffOpen { capacity } => {
                let mut handoffs = self.handoffs.clone();
                handoffs
                    .open_account(pk, *capacity)
                    .map_err(domain_err)?;
                self.handoffs = handoffs;
                "opened handoff account".into()
            }
            Action::HandoffDeposit { items } => {
                valid_bundle_ids(items)?;
                let mut handoffs = self.handoffs.clone();
                take_bundle(&mut p.inventory, items)?;
                handoffs.deposit(pk, items.clone()).map_err(domain_err)?;
                sync_bag(&mut p);
                self.handoffs = handoffs;
                "deposited into handoff account".into()
            }
            Action::HandoffWithdraw { items } => {
                valid_bundle_ids(items)?;
                let mut handoffs = self.handoffs.clone();
                handoffs.withdraw(pk, items.clone()).map_err(domain_err)?;
                grant_bundle(
                    &mut p.inventory,
                    &format!("handoff-withdraw:{id}"),
                    items,
                )?;
                sync_bag(&mut p);
                self.handoffs = handoffs;
                "withdrew from handoff account".into()
            }
            Action::HandoffPropose {
                id: offer_id,
                counterparty,
                give,
                want,
                sig,
            } => {
                valid_bundle_ids(give)?;
                valid_bundle_ids(want)?;
                let terms = HandoffTerms {
                    id: offer_id.clone(),
                    proposer: pk.into(),
                    counterparty: counterparty.clone(),
                    give: give.clone(),
                    want: want.clone(),
                };
                let mut handoffs = self.handoffs.clone();
                handoffs.propose(terms, sig).map_err(domain_err)?;
                self.handoffs = handoffs;
                format!("proposed handoff {offer_id}")
            }
            Action::HandoffAccept { id: offer_id, sig } => {
                let mut handoffs = self.handoffs.clone();
                handoffs.accept(offer_id, sig).map_err(domain_err)?;
                self.handoffs = handoffs;
                format!("accepted handoff {offer_id}")
            }
            Action::HandoffCancel { id: offer_id, sig } => {
                let mut handoffs = self.handoffs.clone();
                handoffs
                    .cancel(offer_id, pk, sig)
                    .map_err(domain_err)?;
                self.handoffs = handoffs;
                format!("cancelled handoff {offer_id}")
            }
            Action::At(x, z) => {
                pos_for(canonical, *x, *z)?;
                p.at = Some((*x, *z));
                format!("now at {x}, {z}")
            }
            Action::Here(..) => return Err("Presence is separate"),
        };
        self.history
            .push((id.into(), pk.into(), world.into(), label));
        for (other_pk, other) in updated {
            if other_pk != pk {
                self.players.insert(other_pk, other);
            }
        }
        self.players.insert(pk.into(), p);
        Ok(())
    }
}
fn inv_grant_effect(p: &mut Player, effect_id: &str, item_id: &str, qty: u32) -> Check {
    p.inventory
        .grant(effect_id, item_id, qty)
        .map_err(inv_err)?;
    Ok(())
}
fn sync_bag(p: &mut Player) {
    p.bag = p.inventory.item_totals();
}
