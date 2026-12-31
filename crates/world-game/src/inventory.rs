//! Deterministic inventory, equipment, drop and container rules.
//!
//! All quantities and weights are integers (weight is in hundredths of a unit).
//! Every state change is planned on a clone, validated, and committed with a
//! revision check so a failed or stale action never mutates an inventory.
use serde::{Deserialize, Serialize, Serializer};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

pub const DEFAULT_CAPACITY_SLOTS: u16 = 24;
/// 40.00 weight units, stored in hundredths.
pub const DEFAULT_WEIGHT_LIMIT_100: u32 = 4000;
pub const REPAIR_DURABILITY_PER_UNIT: u16 = 20;

pub type SlotId = u16;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum ItemCategory {
    Material,
    Food,
    Seed,
    Tool,
    Equipment,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Rarity {
    Common,
    Uncommon,
    Rare,
    Epic,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum ToolType {
    Axe,
    Pick,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum EquipmentSlot {
    MainHand,
    OffHand,
    Head,
    Body,
    Legs,
    Feet,
    Accessory,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum UseEffect {
    Food { hunger: u8 },
    Drink { hunger: u8 },
    Heal { hp: u8 },
}

/// Static content definition for an item id.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemDef {
    pub id: String,
    pub category: ItemCategory,
    pub max_stack: u32,
    pub weight_100: u32,
    pub rarity: Rarity,
    pub tags: Vec<String>,
    pub durability_max: Option<u16>,
    pub equipment_slot: Option<EquipmentSlot>,
    pub tool_type: Option<ToolType>,
    pub tool_tier: Option<u8>,
    pub use_effect: Option<UseEffect>,
    pub content_version: u16,
    pub repair_material: Option<String>,
    pub salvage: Vec<(String, u32)>,
}

impl ItemDef {
    /// Durable single-instance item: tools and equipment.
    pub fn unique(&self) -> bool {
        self.max_stack == 1 && self.durability_max.is_some()
    }
}

pub const ITEM_IDS: &[&str] = &[
    "wood",
    "stone",
    "fiber",
    "grain",
    "seed",
    "crystal",
    "plank",
    "cloth",
    "lantern",
    "copper_ore",
    "iron_ore",
    "copper_ingot",
    "iron_ingot",
    "clay",
    "fuel",
    "water",
    "hide",
    "berries",
    "bread",
    "stew",
    "bandage",
    "axe",
    "pick",
    "copper_axe",
    "copper_pick",
    "iron_axe",
    "iron_pick",
    "crystal_axe",
    "crystal_pick",
    "cloth_hood",
    "rough_tunic",
    "traveler_boots",
    "chest",
];

fn base(
    id: &str,
    category: ItemCategory,
    max_stack: u32,
    weight_100: u32,
    rarity: Rarity,
) -> ItemDef {
    ItemDef {
        id: id.to_string(),
        category,
        max_stack,
        weight_100,
        rarity,
        tags: Vec::new(),
        durability_max: None,
        equipment_slot: None,
        tool_type: None,
        tool_tier: None,
        use_effect: None,
        content_version: 1,
        repair_material: None,
        salvage: Vec::new(),
    }
}

fn material(id: &str, max_stack: u32, weight_100: u32) -> ItemDef {
    base(id, ItemCategory::Material, max_stack, weight_100, Rarity::Common)
}

fn food(id: &str, weight_100: u32, hunger: u8) -> ItemDef {
    let mut def = base(id, ItemCategory::Food, 32, weight_100, Rarity::Common);
    def.tags = vec!["food".to_string()];
    def.use_effect = Some(UseEffect::Food { hunger });
    def
}

fn tool(
    id: &str,
    tool_type: ToolType,
    tier: u8,
    durability_max: u16,
    weight_100: u32,
    repair_material: &str,
    salvage: &[(&str, u32)],
) -> ItemDef {
    let rarity = match tier {
        1 => Rarity::Common,
        2 => Rarity::Uncommon,
        3 => Rarity::Rare,
        _ => Rarity::Epic,
    };
    let mut def = base(id, ItemCategory::Tool, 1, weight_100, rarity);
    def.tags = vec!["tool".to_string()];
    def.durability_max = Some(durability_max);
    def.equipment_slot = Some(EquipmentSlot::MainHand);
    def.tool_type = Some(tool_type);
    def.tool_tier = Some(tier);
    def.repair_material = Some(repair_material.to_string());
    def.salvage = salvage
        .iter()
        .map(|(item, qty)| (item.to_string(), *qty))
        .collect();
    def
}

fn gear(
    id: &str,
    slot: EquipmentSlot,
    durability_max: u16,
    weight_100: u32,
    repair_material: &str,
    salvage: &[(&str, u32)],
) -> ItemDef {
    let mut def = base(id, ItemCategory::Equipment, 1, weight_100, Rarity::Uncommon);
    def.tags = vec!["equipment".to_string()];
    def.durability_max = Some(durability_max);
    def.equipment_slot = Some(slot);
    def.repair_material = Some(repair_material.to_string());
    def.salvage = salvage
        .iter()
        .map(|(item, qty)| (item.to_string(), *qty))
        .collect();
    def
}

/// Deterministic content registry. Returns a fresh definition for a known id.
pub fn item_def(id: &str) -> Option<ItemDef> {
    Some(match id {
        "wood" => material("wood", 64, 50),
        "stone" => material("stone", 64, 60),
        "fiber" => material("fiber", 32, 15),
        "grain" => material("grain", 32, 10),
        "seed" => {
            let mut def = base("seed", ItemCategory::Seed, 64, 2, Rarity::Common);
            def.tags = vec!["seed".to_string()];
            def
        }
        "crystal" => material("crystal", 32, 25),
        "plank" => material("plank", 64, 40),
        "cloth" => material("cloth", 32, 10),
        "lantern" => material("lantern", 16, 30),
        "copper_ore" => material("copper_ore", 64, 80),
        "iron_ore" => material("iron_ore", 64, 90),
        "copper_ingot" => material("copper_ingot", 32, 100),
        "iron_ingot" => material("iron_ingot", 32, 100),
        "clay" => material("clay", 64, 60),
        "fuel" => material("fuel", 64, 40),
        "water" => {
            let mut def = base("water", ItemCategory::Food, 32, 20, Rarity::Common);
            def.tags = vec!["water".to_string(), "drink".to_string()];
            def.use_effect = Some(UseEffect::Drink { hunger: 5 });
            def
        }
        "hide" => material("hide", 32, 30),
        "berries" => food("berries", 5, 8),
        "bread" => food("bread", 10, 20),
        "stew" => food("stew", 20, 35),
        "bandage" => {
            let mut def = base("bandage", ItemCategory::Food, 32, 5, Rarity::Common);
            def.tags = vec!["medical".to_string(), "cloth".to_string()];
            def.use_effect = Some(UseEffect::Heal { hp: 15 });
            def
        }
        "axe" => tool(
            "axe",
            ToolType::Axe,
            1,
            100,
            150,
            "stone",
            &[("stone", 1), ("wood", 1)],
        ),
        "pick" => tool(
            "pick",
            ToolType::Pick,
            1,
            100,
            150,
            "stone",
            &[("stone", 2), ("wood", 1)],
        ),
        "copper_axe" => tool(
            "copper_axe",
            ToolType::Axe,
            2,
            180,
            170,
            "copper_ingot",
            &[("copper_ingot", 1), ("wood", 1)],
        ),
        "copper_pick" => tool(
            "copper_pick",
            ToolType::Pick,
            2,
            180,
            170,
            "copper_ingot",
            &[("copper_ingot", 1), ("wood", 1)],
        ),
        "iron_axe" => tool(
            "iron_axe",
            ToolType::Axe,
            3,
            300,
            190,
            "iron_ingot",
            &[("iron_ingot", 1), ("wood", 1)],
        ),
        "iron_pick" => tool(
            "iron_pick",
            ToolType::Pick,
            3,
            300,
            190,
            "iron_ingot",
            &[("iron_ingot", 1), ("wood", 1)],
        ),
        "crystal_axe" => tool(
            "crystal_axe",
            ToolType::Axe,
            4,
            500,
            220,
            "crystal",
            &[("crystal", 1), ("iron_ingot", 1)],
        ),
        "crystal_pick" => tool(
            "crystal_pick",
            ToolType::Pick,
            4,
            500,
            220,
            "crystal",
            &[("crystal", 1), ("iron_ingot", 1)],
        ),
        "cloth_hood" => gear(
            "cloth_hood",
            EquipmentSlot::Head,
            60,
            100,
            "cloth",
            &[("cloth", 1)],
        ),
        "rough_tunic" => gear(
            "rough_tunic",
            EquipmentSlot::Body,
            100,
            180,
            "fiber",
            &[("fiber", 1)],
        ),
        "traveler_boots" => gear(
            "traveler_boots",
            EquipmentSlot::Feet,
            80,
            120,
            "cloth",
            &[("cloth", 1)],
        ),
        "chest" => material("chest", 8, 200),
        // Legacy community designs use a 32-char lowercase hex packet id as
        // their item id; keep them as stackable items instead of losing them.
        _ if id.len() == 32
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) =>
        {
            let mut def = base(id, ItemCategory::Material, 16, 10, Rarity::Common);
            def.tags = vec!["design".to_string()];
            def
        }
        _ => return None,
    })
}

/// All registry definitions in canonical id order.
pub fn item_defs() -> Vec<ItemDef> {
    ITEM_IDS
        .iter()
        .filter_map(|id| item_def(id))
        .collect()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stack {
    pub slot_id: SlotId,
    pub item_id: String,
    pub qty: u32,
    pub quality: u8,
    /// Set when this stack represents one durable unique item.
    #[serde(default)]
    pub instance_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct UniqueItem {
    pub instance_id: String,
    pub item_id: String,
    pub durability: u16,
    pub quality: u8,
    pub binding: Option<String>,
    pub metadata_hash: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Inventory {
    pub owner: String,
    pub capacity_slots: u16,
    pub weight_limit_100: u32,
    pub slots: BTreeMap<SlotId, Stack>,
    pub unique_items: BTreeMap<String, UniqueItem>,
    pub equipment: BTreeMap<EquipmentSlot, String>,
    pub revision: u64,
}

impl Default for Inventory {
    fn default() -> Self {
        Inventory::with_limits("", DEFAULT_CAPACITY_SLOTS, DEFAULT_WEIGHT_LIMIT_100)
    }
}

impl Serialize for Inventory {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct InventoryOut<'a> {
            owner: &'a str,
            capacity_slots: u16,
            weight_limit_100: u32,
            weight_100: u32,
            slots: &'a BTreeMap<SlotId, Stack>,
            unique_items: &'a BTreeMap<String, UniqueItem>,
            equipment: &'a BTreeMap<EquipmentSlot, String>,
            revision: u64,
        }
        InventoryOut {
            owner: &self.owner,
            capacity_slots: self.capacity_slots,
            weight_limit_100: self.weight_limit_100,
            weight_100: self.total_weight_100().unwrap_or(0),
            slots: &self.slots,
            unique_items: &self.unique_items,
            equipment: &self.equipment,
            revision: self.revision,
        }
        .serialize(serializer)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ToolSource {
    Slot(SlotId),
    Equipped(EquipmentSlot),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DroppedItem {
    pub drop_id: String,
    pub owner: String,
    pub item_id: String,
    pub qty: u32,
    pub quality: u8,
    pub unique: Option<UniqueItem>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum InventoryAction {
    Grant {
        effect_id: String,
        item_id: String,
        qty: u32,
    },
    MoveStack {
        from: SlotId,
        to: SlotId,
        count: u32,
    },
    SplitStack {
        from: SlotId,
        to: SlotId,
        count: u32,
    },
    MergeStack {
        from: SlotId,
        to: SlotId,
    },
    Equip {
        slot_id: SlotId,
        target: EquipmentSlot,
    },
    Unequip {
        from: EquipmentSlot,
        to: SlotId,
    },
    UseItem {
        slot_id: SlotId,
    },
    UseTool {
        source: ToolSource,
        tool_type: ToolType,
        min_tier: u8,
        durability_cost: u16,
    },
    Drop {
        slot_id: SlotId,
        count: u32,
    },
    Pickup {
        item: DroppedItem,
        to: Option<SlotId>,
    },
    Repair {
        slot_id: SlotId,
        units: u32,
    },
    Salvage {
        slot_id: SlotId,
    },
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct InventoryReceipt {
    pub revision: u64,
    pub item_id: Option<String>,
    pub qty: u32,
    pub equipment_slot: Option<EquipmentSlot>,
    pub use_effect: Option<UseEffect>,
    pub durability_after: Option<u16>,
    pub dropped: Option<DroppedItem>,
    pub salvage_yield: Vec<(String, u32)>,
    pub materials_consumed: Vec<(String, u32)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum InventoryError {
    UnknownItem(String),
    InvalidSlot(SlotId),
    EmptySlot(SlotId),
    SlotOccupied(SlotId),
    SameSlot,
    InvalidQuantity,
    InvalidAmount,
    InvalidEffectId,
    InvalidInstanceId,
    InvalidDrop,
    StackLimit { max: u32 },
    NotStackable,
    IncompatibleStack,
    NotUnique,
    DuplicateInstance(String),
    NotEquippable,
    WrongEquipmentSlot {
        expected: EquipmentSlot,
        got: EquipmentSlot,
    },
    EquipmentOccupied(EquipmentSlot),
    NotEquipped(EquipmentSlot),
    NotTool,
    WrongToolType,
    TierTooLow { required: u8, actual: u8 },
    InsufficientDurability { needed: u16, available: u16 },
    NotConsumable,
    CapacityFull,
    WeightExceeded { limit_100: u32, required_100: u32 },
    InsufficientItem {
        item_id: String,
        needed: u32,
        available: u32,
    },
    NotRepairable,
    RepairFull,
    TooManyRepairUnits,
    NotSalvageable,
    Overflow,
    RevisionMismatch { expected: u64, actual: u64 },
    InvalidPlan,
    Invariant(&'static str),
}

impl fmt::Display for InventoryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            InventoryError::UnknownItem(id) => write!(f, "unknown item: {id}"),
            InventoryError::InvalidSlot(slot) => write!(f, "invalid slot: {slot}"),
            InventoryError::EmptySlot(slot) => write!(f, "empty slot: {slot}"),
            InventoryError::SlotOccupied(slot) => write!(f, "slot occupied: {slot}"),
            InventoryError::SameSlot => write!(f, "source and target are the same slot"),
            InventoryError::InvalidQuantity => write!(f, "invalid quantity"),
            InventoryError::InvalidAmount => write!(f, "invalid amount"),
            InventoryError::InvalidEffectId => write!(f, "effect id is required"),
            InventoryError::InvalidInstanceId => write!(f, "instance id is required"),
            InventoryError::InvalidDrop => write!(f, "invalid dropped item"),
            InventoryError::StackLimit { max } => write!(f, "stack limit is {max}"),
            InventoryError::NotStackable => write!(f, "item is not stackable"),
            InventoryError::IncompatibleStack => write!(f, "incompatible stack"),
            InventoryError::NotUnique => write!(f, "item is not a unique item"),
            InventoryError::DuplicateInstance(id) => write!(f, "duplicate instance: {id}"),
            InventoryError::NotEquippable => write!(f, "item cannot be equipped"),
            InventoryError::WrongEquipmentSlot { expected, got } => {
                write!(f, "equipment slot mismatch: expected {expected:?}, got {got:?}")
            }
            InventoryError::EquipmentOccupied(slot) => {
                write!(f, "equipment slot occupied: {slot:?}")
            }
            InventoryError::NotEquipped(slot) => {
                write!(f, "equipment slot empty: {slot:?}")
            }
            InventoryError::NotTool => write!(f, "item is not a tool"),
            InventoryError::WrongToolType => write!(f, "wrong tool type"),
            InventoryError::TierTooLow { required, actual } => {
                write!(f, "tool tier {actual} is below required tier {required}")
            }
            InventoryError::InsufficientDurability { needed, available } => {
                write!(f, "needs {needed} durability, has {available}")
            }
            InventoryError::NotConsumable => write!(f, "item is not usable"),
            InventoryError::CapacityFull => write!(f, "inventory has no free slot"),
            InventoryError::WeightExceeded {
                limit_100,
                required_100,
            } => write!(
                f,
                "weight exceeds limit: {required_100} > {limit_100} hundredths"
            ),
            InventoryError::InsufficientItem {
                item_id,
                needed,
                available,
            } => write!(f, "need {needed} {item_id}, have {available}"),
            InventoryError::NotRepairable => write!(f, "item cannot be repaired"),
            InventoryError::RepairFull => write!(f, "item is already at full durability"),
            InventoryError::TooManyRepairUnits => write!(f, "too many repair units"),
            InventoryError::NotSalvageable => write!(f, "item cannot be salvaged"),
            InventoryError::Overflow => write!(f, "integer overflow"),
            InventoryError::RevisionMismatch { expected, actual } => {
                write!(f, "revision mismatch: expected {expected}, got {actual}")
            }
            InventoryError::InvalidPlan => write!(f, "invalid inventory plan"),
            InventoryError::Invariant(what) => write!(f, "inventory invariant violated: {what}"),
        }
    }
}

impl std::error::Error for InventoryError {}

/// Validated, uncommitted inventory transition.
#[derive(Clone, Debug)]
pub struct InventoryPlan {
    base_revision: u64,
    next: Inventory,
    receipt: InventoryReceipt,
}

impl InventoryPlan {
    pub fn base_revision(&self) -> u64 {
        self.base_revision
    }
    pub fn next(&self) -> &Inventory {
        &self.next
    }
    pub fn receipt(&self) -> &InventoryReceipt {
        &self.receipt
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferReceipt {
    pub item_id: String,
    pub qty: u32,
    pub from_revision: u64,
    pub to_revision: u64,
}

#[derive(Clone, Debug)]
pub struct TransferPlan {
    base_from: u64,
    base_to: u64,
    next_from: Inventory,
    next_to: Inventory,
    receipt: TransferReceipt,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum MigrationError {
    UnknownItem(String),
    Inventory(InventoryError),
}

impl fmt::Display for MigrationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MigrationError::UnknownItem(id) => write!(f, "unknown legacy item: {id}"),
            MigrationError::Inventory(err) => write!(f, "migration failed: {err}"),
        }
    }
}

impl std::error::Error for MigrationError {}

impl From<InventoryError> for MigrationError {
    fn from(value: InventoryError) -> Self {
        MigrationError::Inventory(value)
    }
}

impl Inventory {
    pub fn new(owner: impl Into<String>) -> Self {
        Self::with_limits(
            owner,
            DEFAULT_CAPACITY_SLOTS,
            DEFAULT_WEIGHT_LIMIT_100,
        )
    }

    pub fn with_limits(
        owner: impl Into<String>,
        capacity_slots: u16,
        weight_limit_100: u32,
    ) -> Self {
        Inventory {
            owner: owner.into(),
            capacity_slots,
            weight_limit_100,
            slots: BTreeMap::new(),
            unique_items: BTreeMap::new(),
            equipment: BTreeMap::new(),
            revision: 0,
        }
    }

    pub fn item_totals(&self) -> BTreeMap<String, u32> {
        let mut totals = BTreeMap::new();
        for stack in self.slots.values() {
            let entry = totals.entry(stack.item_id.clone()).or_insert(0u32);
            *entry = entry.saturating_add(stack.qty);
        }
        for instance_id in self.equipment.values() {
            if let Some(unique) = self.unique_items.get(instance_id) {
                let entry = totals.entry(unique.item_id.clone()).or_insert(0u32);
                *entry = entry.saturating_add(1);
            }
        }
        totals
    }

    pub fn count_of(&self, item_id: &str) -> u32 {
        self.item_totals().get(item_id).copied().unwrap_or(0)
    }

    pub fn find_slot(&self, item_id: &str) -> Option<SlotId> {
        self.slots
            .values()
            .find(|stack| stack.item_id == item_id)
            .map(|stack| stack.slot_id)
    }

    pub fn first_free_slot(&self) -> Option<SlotId> {
        (0..self.capacity_slots).find(|slot| !self.slots.contains_key(slot))
    }

    pub fn total_weight_100(&self) -> Result<u32, InventoryError> {
        let mut total = 0u32;
        for stack in self.slots.values() {
            let def = item_def(&stack.item_id)
                .ok_or_else(|| InventoryError::UnknownItem(stack.item_id.clone()))?;
            let weight = def.weight_100.checked_mul(stack.qty).ok_or(InventoryError::Overflow)?;
            total = total.checked_add(weight).ok_or(InventoryError::Overflow)?;
        }
        for instance_id in self.equipment.values() {
            let unique = self
                .unique_items
                .get(instance_id)
                .ok_or(InventoryError::Invariant("equipped instance missing"))?;
            let def = item_def(&unique.item_id)
                .ok_or_else(|| InventoryError::UnknownItem(unique.item_id.clone()))?;
            total = total.checked_add(def.weight_100).ok_or(InventoryError::Overflow)?;
        }
        Ok(total)
    }

    pub fn validate(&self) -> Result<(), InventoryError> {
        let mut used: BTreeSet<String> = BTreeSet::new();
        for (slot_id, stack) in &self.slots {
            if *slot_id >= self.capacity_slots {
                return Err(InventoryError::Invariant("slot out of capacity"));
            }
            if stack.slot_id != *slot_id {
                return Err(InventoryError::Invariant("slot id mismatch"));
            }
            if stack.qty == 0 {
                return Err(InventoryError::Invariant("zero quantity stack"));
            }
            let def = item_def(&stack.item_id)
                .ok_or_else(|| InventoryError::UnknownItem(stack.item_id.clone()))?;
            if def.unique() {
                if stack.qty != 1 {
                    return Err(InventoryError::Invariant("unique stack quantity"));
                }
                let instance_id = stack
                    .instance_id
                    .as_ref()
                    .ok_or(InventoryError::Invariant("unique stack missing instance"))?;
                let unique = self
                    .unique_items
                    .get(instance_id)
                    .ok_or(InventoryError::Invariant("unique instance missing"))?;
                if unique.instance_id != *instance_id
                    || unique.item_id != stack.item_id
                    || unique.quality != stack.quality
                {
                    return Err(InventoryError::Invariant("unique instance mismatch"));
                }
                let max = def.durability_max.ok_or(InventoryError::Invariant("unique max"))?;
                if unique.durability > max {
                    return Err(InventoryError::Invariant("durability above max"));
                }
                if !used.insert(instance_id.clone()) {
                    return Err(InventoryError::Invariant("duplicate unique reference"));
                }
            } else {
                if stack.instance_id.is_some() {
                    return Err(InventoryError::Invariant("stackable has instance"));
                }
                if stack.qty > def.max_stack {
                    return Err(InventoryError::StackLimit { max: def.max_stack });
                }
            }
        }
        for (slot, instance_id) in &self.equipment {
            let unique = self
                .unique_items
                .get(instance_id)
                .ok_or(InventoryError::Invariant("equipped instance missing"))?;
            let def = item_def(&unique.item_id)
                .ok_or_else(|| InventoryError::UnknownItem(unique.item_id.clone()))?;
            if !def.unique() {
                return Err(InventoryError::Invariant("non-unique equipped"));
            }
            if def.equipment_slot != Some(*slot) {
                return Err(InventoryError::Invariant("equipment slot mismatch"));
            }
            let max = def.durability_max.ok_or(InventoryError::Invariant("unique max"))?;
            if unique.durability > max {
                return Err(InventoryError::Invariant("durability above max"));
            }
            if !used.insert(instance_id.clone()) {
                return Err(InventoryError::Invariant("duplicate unique reference"));
            }
        }
        for (instance_id, unique) in &self.unique_items {
            if unique.instance_id != *instance_id {
                return Err(InventoryError::Invariant("unique key mismatch"));
            }
            let def = item_def(&unique.item_id)
                .ok_or_else(|| InventoryError::UnknownItem(unique.item_id.clone()))?;
            if !def.unique() {
                return Err(InventoryError::Invariant("unique item has non-unique def"));
            }
            let max = def.durability_max.ok_or(InventoryError::Invariant("unique max"))?;
            if unique.durability > max {
                return Err(InventoryError::Invariant("durability above max"));
            }
            if !used.contains(instance_id) {
                return Err(InventoryError::Invariant("orphan unique item"));
            }
        }
        let weight = self.total_weight_100()?;
        if weight > self.weight_limit_100 {
            return Err(InventoryError::WeightExceeded {
                limit_100: self.weight_limit_100,
                required_100: weight,
            });
        }
        Ok(())
    }

    fn require_slot_id(&self, slot_id: SlotId) -> Result<(), InventoryError> {
        if slot_id >= self.capacity_slots {
            Err(InventoryError::InvalidSlot(slot_id))
        } else {
            Ok(())
        }
    }

    fn add_stack(
        &mut self,
        item_id: &str,
        qty: u32,
        quality: u8,
        target: Option<SlotId>,
    ) -> Result<u32, InventoryError> {
        if qty == 0 {
            return Err(InventoryError::InvalidQuantity);
        }
        let def = item_def(item_id)
            .ok_or_else(|| InventoryError::UnknownItem(item_id.to_string()))?;
        if def.unique() {
            return Err(InventoryError::NotStackable);
        }
        if let Some(slot_id) = target {
            self.require_slot_id(slot_id)?;
            if let Some(existing) = self.slots.get_mut(&slot_id) {
                if existing.item_id != item_id || existing.quality != quality {
                    return Err(InventoryError::IncompatibleStack);
                }
                let combined = existing
                    .qty
                    .checked_add(qty)
                    .ok_or(InventoryError::Overflow)?;
                if combined > def.max_stack {
                    return Err(InventoryError::StackLimit { max: def.max_stack });
                }
                existing.qty = combined;
            } else {
                if qty > def.max_stack {
                    return Err(InventoryError::StackLimit { max: def.max_stack });
                }
                self.slots.insert(
                    slot_id,
                    Stack {
                        slot_id,
                        item_id: item_id.to_string(),
                        qty,
                        quality,
                        instance_id: None,
                    },
                );
            }
            return Ok(qty);
        }
        let mut remaining = qty;
        let keys: Vec<SlotId> = self.slots.keys().copied().collect();
        for key in keys {
            if remaining == 0 {
                break;
            }
            let stack = self.slots.get_mut(&key).unwrap();
            if stack.item_id == item_id
                && stack.quality == quality
                && stack.instance_id.is_none()
            {
                let room = def.max_stack - stack.qty;
                if room > 0 {
                    let add = room.min(remaining);
                    stack.qty += add;
                    remaining -= add;
                }
            }
        }
        while remaining > 0 {
            let slot_id = self.first_free_slot().ok_or(InventoryError::CapacityFull)?;
            let add = remaining.min(def.max_stack);
            self.slots.insert(
                slot_id,
                Stack {
                    slot_id,
                    item_id: item_id.to_string(),
                    qty: add,
                    quality,
                    instance_id: None,
                },
            );
            remaining -= add;
        }
        Ok(qty)
    }

    fn add_unique(
        &mut self,
        item_id: &str,
        instance_id: String,
        quality: u8,
        durability: Option<u16>,
        target: Option<SlotId>,
        metadata_hash: String,
        binding: Option<String>,
    ) -> Result<(), InventoryError> {
        let def = item_def(item_id)
            .ok_or_else(|| InventoryError::UnknownItem(item_id.to_string()))?;
        if !def.unique() {
            return Err(InventoryError::NotUnique);
        }
        if instance_id.trim().is_empty() {
            return Err(InventoryError::InvalidInstanceId);
        }
        if self.unique_items.contains_key(&instance_id) {
            return Err(InventoryError::DuplicateInstance(instance_id));
        }
        let max = def.durability_max.ok_or(InventoryError::Invariant("unique max"))?;
        let durability = durability.unwrap_or(max);
        if durability > max {
            return Err(InventoryError::Invariant("durability above max"));
        }
        let slot_id = match target {
            Some(slot_id) => {
                self.require_slot_id(slot_id)?;
                if self.slots.contains_key(&slot_id) {
                    return Err(InventoryError::SlotOccupied(slot_id));
                }
                slot_id
            }
            None => self.first_free_slot().ok_or(InventoryError::CapacityFull)?,
        };
        self.unique_items.insert(
            instance_id.clone(),
            UniqueItem {
                instance_id: instance_id.clone(),
                item_id: item_id.to_string(),
                durability,
                quality,
                binding,
                metadata_hash,
            },
        );
        self.slots.insert(
            slot_id,
            Stack {
                slot_id,
                item_id: item_id.to_string(),
                qty: 1,
                quality,
                instance_id: Some(instance_id),
            },
        );
        Ok(())
    }

    fn consume_stack_item(&mut self, item_id: &str, qty: u32) -> Result<(), InventoryError> {
        if qty == 0 {
            return Err(InventoryError::InvalidQuantity);
        }
        let available: u32 = self
            .slots
            .values()
            .filter(|stack| stack.item_id == item_id && stack.instance_id.is_none())
            .map(|stack| stack.qty)
            .fold(0u32, u32::saturating_add);
        if available < qty {
            return Err(InventoryError::InsufficientItem {
                item_id: item_id.to_string(),
                needed: qty,
                available,
            });
        }
        let mut remaining = qty;
        let keys: Vec<SlotId> = self.slots.keys().copied().collect();
        for key in keys {
            if remaining == 0 {
                break;
            }
            let mut remove = false;
            {
                let stack = self.slots.get_mut(&key).unwrap();
                if stack.item_id == item_id && stack.instance_id.is_none() {
                    let take = stack.qty.min(remaining);
                    stack.qty -= take;
                    remaining -= take;
                    remove = stack.qty == 0;
                }
            }
            if remove {
                self.slots.remove(&key);
            }
        }
        Ok(())
    }

    fn apply_inner(
        &mut self,
        action: &InventoryAction,
        receipt: &mut InventoryReceipt,
    ) -> Result<(), InventoryError> {
        match action {
            InventoryAction::Grant {
                effect_id,
                item_id,
                qty,
            } => {
                if effect_id.trim().is_empty() {
                    return Err(InventoryError::InvalidEffectId);
                }
                if *qty == 0 {
                    return Err(InventoryError::InvalidQuantity);
                }
                let def = item_def(item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(item_id.clone()))?;
                if def.unique() {
                    if *qty != 1 {
                        return Err(InventoryError::InvalidQuantity);
                    }
                    let instance_id = format!("ui:{effect_id}:{item_id}");
                    self.add_unique(
                        item_id,
                        instance_id,
                        0,
                        None,
                        None,
                        format!("effect:{effect_id}"),
                        None,
                    )?;
                } else {
                    self.add_stack(item_id, *qty, 0, None)?;
                }
                receipt.item_id = Some(item_id.clone());
                receipt.qty = *qty;
            }
            InventoryAction::MoveStack { from, to, count } => {
                if from == to {
                    return Err(InventoryError::SameSlot);
                }
                if *count == 0 {
                    return Err(InventoryError::InvalidQuantity);
                }
                self.require_slot_id(*to)?;
                let source = self
                    .slots
                    .get(from)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*from))?;
                if *count > source.qty {
                    return Err(InventoryError::InvalidQuantity);
                }
                let def = item_def(&source.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(source.item_id.clone()))?;
                let item_id = source.item_id.clone();
                if let Some(target) = self.slots.get(to).cloned() {
                    if target.item_id != source.item_id
                        || target.quality != source.quality
                        || target.instance_id.is_some()
                        || source.instance_id.is_some()
                    {
                        return Err(InventoryError::IncompatibleStack);
                    }
                    let combined = target
                        .qty
                        .checked_add(*count)
                        .ok_or(InventoryError::Overflow)?;
                    if combined > def.max_stack {
                        return Err(InventoryError::StackLimit { max: def.max_stack });
                    }
                    self.slots.get_mut(to).unwrap().qty = combined;
                    let left = source.qty - *count;
                    if left == 0 {
                        self.slots.remove(from);
                    } else {
                        self.slots.get_mut(from).unwrap().qty = left;
                    }
                } else if def.unique() {
                    if *count != 1 || source.qty != 1 {
                        return Err(InventoryError::InvalidQuantity);
                    }
                    self.slots.remove(from);
                    let mut moved = source;
                    moved.slot_id = *to;
                    self.slots.insert(*to, moved);
                } else {
                    let left = source.qty - *count;
                    if left == 0 {
                        self.slots.remove(from);
                        let mut moved = source;
                        moved.slot_id = *to;
                        self.slots.insert(*to, moved);
                    } else {
                        self.slots.get_mut(from).unwrap().qty = left;
                        self.slots.insert(
                            *to,
                            Stack {
                                slot_id: *to,
                                item_id: item_id.clone(),
                                qty: *count,
                                quality: source.quality,
                                instance_id: None,
                            },
                        );
                    }
                }
                receipt.item_id = Some(item_id);
                receipt.qty = *count;
            }
            InventoryAction::SplitStack { from, to, count } => {
                if from == to {
                    return Err(InventoryError::SameSlot);
                }
                if *count == 0 {
                    return Err(InventoryError::InvalidQuantity);
                }
                self.require_slot_id(*to)?;
                if self.slots.contains_key(to) {
                    return Err(InventoryError::SlotOccupied(*to));
                }
                let source = self
                    .slots
                    .get(from)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*from))?;
                let def = item_def(&source.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(source.item_id.clone()))?;
                if def.unique() || source.instance_id.is_some() {
                    return Err(InventoryError::NotStackable);
                }
                if *count >= source.qty {
                    return Err(InventoryError::InvalidQuantity);
                }
                self.slots.get_mut(from).unwrap().qty = source.qty - *count;
                self.slots.insert(
                    *to,
                    Stack {
                        slot_id: *to,
                        item_id: source.item_id.clone(),
                        qty: *count,
                        quality: source.quality,
                        instance_id: None,
                    },
                );
                receipt.item_id = Some(source.item_id);
                receipt.qty = *count;
            }
            InventoryAction::MergeStack { from, to } => {
                if from == to {
                    return Err(InventoryError::SameSlot);
                }
                let source = self
                    .slots
                    .get(from)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*from))?;
                let target = self
                    .slots
                    .get(to)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*to))?;
                let def = item_def(&source.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(source.item_id.clone()))?;
                if def.unique() || source.instance_id.is_some() || target.instance_id.is_some() {
                    return Err(InventoryError::NotStackable);
                }
                if target.item_id != source.item_id || target.quality != source.quality {
                    return Err(InventoryError::IncompatibleStack);
                }
                let combined = target
                    .qty
                    .checked_add(source.qty)
                    .ok_or(InventoryError::Overflow)?;
                if combined > def.max_stack {
                    return Err(InventoryError::StackLimit { max: def.max_stack });
                }
                self.slots.get_mut(to).unwrap().qty = combined;
                self.slots.remove(from);
                receipt.item_id = Some(source.item_id);
                receipt.qty = source.qty;
            }
            InventoryAction::Equip { slot_id, target } => {
                self.require_slot_id(*slot_id)?;
                let stack = self
                    .slots
                    .get(slot_id)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*slot_id))?;
                let instance_id = stack.instance_id.clone().ok_or(InventoryError::NotUnique)?;
                let def = item_def(&stack.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(stack.item_id.clone()))?;
                let allowed = def.equipment_slot.ok_or(InventoryError::NotEquippable)?;
                if allowed != *target {
                    return Err(InventoryError::WrongEquipmentSlot {
                        expected: allowed,
                        got: *target,
                    });
                }
                if self.equipment.contains_key(target) {
                    return Err(InventoryError::EquipmentOccupied(*target));
                }
                let durability = self
                    .unique_items
                    .get(&instance_id)
                    .ok_or(InventoryError::Invariant("unique missing"))?
                    .durability;
                if stack.qty != 1 {
                    return Err(InventoryError::Invariant("unique stack quantity"));
                }
                self.slots.remove(slot_id);
                self.equipment.insert(*target, instance_id);
                receipt.item_id = Some(stack.item_id);
                receipt.qty = 1;
                receipt.equipment_slot = Some(*target);
                receipt.durability_after = Some(durability);
            }
            InventoryAction::Unequip { from, to } => {
                self.require_slot_id(*to)?;
                if self.slots.contains_key(to) {
                    return Err(InventoryError::SlotOccupied(*to));
                }
                let instance_id = self
                    .equipment
                    .get(from)
                    .cloned()
                    .ok_or(InventoryError::NotEquipped(*from))?;
                let unique = self
                    .unique_items
                    .get(&instance_id)
                    .cloned()
                    .ok_or(InventoryError::Invariant("equipped instance missing"))?;
                let def = item_def(&unique.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(unique.item_id.clone()))?;
                if def.equipment_slot != Some(*from) {
                    return Err(InventoryError::Invariant("equipment slot mismatch"));
                }
                self.equipment.remove(from);
                self.slots.insert(
                    *to,
                    Stack {
                        slot_id: *to,
                        item_id: unique.item_id.clone(),
                        qty: 1,
                        quality: unique.quality,
                        instance_id: Some(instance_id),
                    },
                );
                receipt.item_id = Some(unique.item_id);
                receipt.qty = 1;
                receipt.equipment_slot = Some(*from);
                receipt.durability_after = Some(unique.durability);
            }
            InventoryAction::UseItem { slot_id } => {
                self.require_slot_id(*slot_id)?;
                let stack = self
                    .slots
                    .get(slot_id)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*slot_id))?;
                let def = item_def(&stack.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(stack.item_id.clone()))?;
                let effect = def.use_effect.ok_or(InventoryError::NotConsumable)?;
                if stack.instance_id.is_some() {
                    return Err(InventoryError::NotConsumable);
                }
                if stack.qty == 0 {
                    return Err(InventoryError::InvalidQuantity);
                }
                if stack.qty == 1 {
                    self.slots.remove(slot_id);
                } else {
                    self.slots.get_mut(slot_id).unwrap().qty -= 1;
                }
                receipt.item_id = Some(stack.item_id);
                receipt.qty = 1;
                receipt.use_effect = Some(effect);
            }
            InventoryAction::UseTool {
                source,
                tool_type,
                min_tier,
                durability_cost,
            } => {
                if *durability_cost == 0 {
                    return Err(InventoryError::InvalidAmount);
                }
                let instance_id = match source {
                    ToolSource::Slot(slot_id) => {
                        self.require_slot_id(*slot_id)?;
                        let stack = self
                            .slots
                            .get(slot_id)
                            .cloned()
                            .ok_or(InventoryError::EmptySlot(*slot_id))?;
                        if stack.qty != 1 {
                            return Err(InventoryError::InvalidQuantity);
                        }
                        stack.instance_id.ok_or(InventoryError::NotTool)?
                    }
                    ToolSource::Equipped(slot) => self
                        .equipment
                        .get(slot)
                        .cloned()
                        .ok_or(InventoryError::NotEquipped(*slot))?,
                };
                let unique = self
                    .unique_items
                    .get(&instance_id)
                    .cloned()
                    .ok_or(InventoryError::Invariant("unique missing"))?;
                let def = item_def(&unique.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(unique.item_id.clone()))?;
                let actual_type = def.tool_type.ok_or(InventoryError::NotTool)?;
                if actual_type != *tool_type {
                    return Err(InventoryError::WrongToolType);
                }
                let tier = def.tool_tier.ok_or(InventoryError::NotTool)?;
                if tier < *min_tier {
                    return Err(InventoryError::TierTooLow {
                        required: *min_tier,
                        actual: tier,
                    });
                }
                if unique.durability < *durability_cost {
                    return Err(InventoryError::InsufficientDurability {
                        needed: *durability_cost,
                        available: unique.durability,
                    });
                }
                let after = unique.durability - *durability_cost;
                self.unique_items.get_mut(&instance_id).unwrap().durability = after;
                receipt.item_id = Some(unique.item_id);
                receipt.qty = 1;
                receipt.durability_after = Some(after);
                receipt.equipment_slot = match source {
                    ToolSource::Equipped(slot) => Some(*slot),
                    ToolSource::Slot(_) => None,
                };
            }
            InventoryAction::Drop { slot_id, count } => {
                self.require_slot_id(*slot_id)?;
                if *count == 0 {
                    return Err(InventoryError::InvalidQuantity);
                }
                let stack = self
                    .slots
                    .get(slot_id)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*slot_id))?;
                if *count > stack.qty {
                    return Err(InventoryError::InvalidQuantity);
                }
                let def = item_def(&stack.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(stack.item_id.clone()))?;
                let drop_id = format!("drop:{}:{}:{}", self.owner, self.revision, slot_id);
                let unique = if def.unique() {
                    if *count != 1 || stack.qty != 1 {
                        return Err(InventoryError::InvalidQuantity);
                    }
                    let instance_id = stack
                        .instance_id
                        .clone()
                        .ok_or(InventoryError::Invariant("unique missing instance"))?;
                    let unique = self
                        .unique_items
                        .remove(&instance_id)
                        .ok_or(InventoryError::Invariant("unique missing"))?;
                    self.slots.remove(slot_id);
                    Some(unique)
                } else {
                    if stack.instance_id.is_some() {
                        return Err(InventoryError::Invariant("stackable instance"));
                    }
                    let left = stack.qty - *count;
                    if left == 0 {
                        self.slots.remove(slot_id);
                    } else {
                        self.slots.get_mut(slot_id).unwrap().qty = left;
                    }
                    None
                };
                let dropped = DroppedItem {
                    drop_id,
                    owner: self.owner.clone(),
                    item_id: stack.item_id.clone(),
                    qty: *count,
                    quality: stack.quality,
                    unique,
                };
                receipt.item_id = Some(stack.item_id);
                receipt.qty = *count;
                receipt.dropped = Some(dropped);
            }
            InventoryAction::Pickup { item, to } => {
                if item.qty == 0 {
                    return Err(InventoryError::InvalidQuantity);
                }
                if item.drop_id.trim().is_empty() {
                    return Err(InventoryError::InvalidDrop);
                }
                let def = item_def(&item.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(item.item_id.clone()))?;
                if def.unique() {
                    let unique = item.unique.as_ref().ok_or(InventoryError::InvalidDrop)?;
                    if item.qty != 1
                        || unique.item_id != item.item_id
                        || unique.quality != item.quality
                    {
                        return Err(InventoryError::InvalidDrop);
                    }
                    if let Some(max) = def.durability_max {
                        if unique.durability > max {
                            return Err(InventoryError::InvalidDrop);
                        }
                    }
                    self.add_unique(
                        &item.item_id,
                        unique.instance_id.clone(),
                        item.quality,
                        Some(unique.durability),
                        *to,
                        unique.metadata_hash.clone(),
                        unique.binding.clone(),
                    )?;
                } else {
                    if item.unique.is_some() {
                        return Err(InventoryError::InvalidDrop);
                    }
                    self.add_stack(&item.item_id, item.qty, item.quality, *to)?;
                }
                receipt.item_id = Some(item.item_id.clone());
                receipt.qty = item.qty;
            }
            InventoryAction::Repair { slot_id, units } => {
                self.require_slot_id(*slot_id)?;
                if *units == 0 {
                    return Err(InventoryError::InvalidQuantity);
                }
                let stack = self
                    .slots
                    .get(slot_id)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*slot_id))?;
                let instance_id = stack
                    .instance_id
                    .clone()
                    .ok_or(InventoryError::NotRepairable)?;
                let def = item_def(&stack.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(stack.item_id.clone()))?;
                if !def.unique() {
                    return Err(InventoryError::NotRepairable);
                }
                let max = def.durability_max.ok_or(InventoryError::NotRepairable)?;
                let material = def
                    .repair_material
                    .clone()
                    .ok_or(InventoryError::NotRepairable)?;
                let unique = self
                    .unique_items
                    .get(&instance_id)
                    .cloned()
                    .ok_or(InventoryError::Invariant("unique missing"))?;
                if unique.durability >= max {
                    return Err(InventoryError::RepairFull);
                }
                let missing = max - unique.durability;
                let per_unit = REPAIR_DURABILITY_PER_UNIT as u32;
                let max_units = ((missing as u32) + per_unit - 1) / per_unit;
                if *units > max_units {
                    return Err(InventoryError::TooManyRepairUnits);
                }
                let restore = ((*units).saturating_mul(per_unit)).min(missing as u32) as u16;
                self.consume_stack_item(&material, *units)?;
                let after = unique
                    .durability
                    .checked_add(restore)
                    .ok_or(InventoryError::Overflow)?;
                self.unique_items
                    .get_mut(&instance_id)
                    .unwrap()
                    .durability = after;
                receipt.item_id = Some(unique.item_id);
                receipt.qty = *units;
                receipt.durability_after = Some(after);
                receipt.materials_consumed.push((material, *units));
            }
            InventoryAction::Salvage { slot_id } => {
                self.require_slot_id(*slot_id)?;
                let stack = self
                    .slots
                    .get(slot_id)
                    .cloned()
                    .ok_or(InventoryError::EmptySlot(*slot_id))?;
                let instance_id = stack
                    .instance_id
                    .clone()
                    .ok_or(InventoryError::NotSalvageable)?;
                let def = item_def(&stack.item_id)
                    .ok_or_else(|| InventoryError::UnknownItem(stack.item_id.clone()))?;
                if def.salvage.is_empty() {
                    return Err(InventoryError::NotSalvageable);
                }
                self.slots.remove(slot_id);
                self.unique_items
                    .remove(&instance_id)
                    .ok_or(InventoryError::Invariant("unique missing"))?;
                let mut salvage = def.salvage.clone();
                salvage.sort_by(|a, b| a.0.cmp(&b.0));
                let mut yielded = Vec::new();
                for (material, qty) in salvage {
                    if qty == 0 {
                        continue;
                    }
                    self.add_stack(&material, qty, 0, None)?;
                    yielded.push((material, qty));
                }
                receipt.item_id = Some(stack.item_id);
                receipt.qty = 1;
                receipt.salvage_yield = yielded;
            }
        }
        Ok(())
    }

    /// Validate an action against a clone without mutating this inventory.
    pub fn plan(&self, action: &InventoryAction) -> Result<InventoryPlan, InventoryError> {
        let mut next = self.clone();
        let mut receipt = InventoryReceipt::default();
        next.apply_inner(action, &mut receipt)?;
        next.revision = self.revision.checked_add(1).ok_or(InventoryError::Overflow)?;
        next.validate()?;
        receipt.revision = next.revision;
        Ok(InventoryPlan {
            base_revision: self.revision,
            next,
            receipt,
        })
    }

    /// Commit a previously validated plan if it is still based on this revision.
    pub fn commit(&mut self, plan: InventoryPlan) -> Result<InventoryReceipt, InventoryError> {
        if plan.base_revision != self.revision {
            return Err(InventoryError::RevisionMismatch {
                expected: plan.base_revision,
                actual: self.revision,
            });
        }
        let expected_next = plan
            .base_revision
            .checked_add(1)
            .ok_or(InventoryError::Overflow)?;
        if plan.next.owner != self.owner || plan.next.revision != expected_next {
            return Err(InventoryError::InvalidPlan);
        }
        *self = plan.next;
        Ok(plan.receipt)
    }

    /// Plan, validate and atomically commit one action.
    pub fn apply(&mut self, action: &InventoryAction) -> Result<InventoryReceipt, InventoryError> {
        let plan = self.plan(action)?;
        self.commit(plan)
    }

    pub fn grant(
        &mut self,
        effect_id: &str,
        item_id: &str,
        qty: u32,
    ) -> Result<InventoryReceipt, InventoryError> {
        self.apply(&InventoryAction::Grant {
            effect_id: effect_id.to_string(),
            item_id: item_id.to_string(),
            qty,
        })
    }

    fn remove_to(
        &mut self,
        dest: &mut Inventory,
        slot_id: SlotId,
        count: u32,
        target: Option<SlotId>,
    ) -> Result<(String, u32), InventoryError> {
        self.require_slot_id(slot_id)?;
        if count == 0 {
            return Err(InventoryError::InvalidQuantity);
        }
        let stack = self
            .slots
            .get(&slot_id)
            .cloned()
            .ok_or(InventoryError::EmptySlot(slot_id))?;
        if count > stack.qty {
            return Err(InventoryError::InvalidQuantity);
        }
        let def = item_def(&stack.item_id)
            .ok_or_else(|| InventoryError::UnknownItem(stack.item_id.clone()))?;
        if def.unique() {
            if count != 1 || stack.qty != 1 {
                return Err(InventoryError::InvalidQuantity);
            }
            let instance_id = stack
                .instance_id
                .clone()
                .ok_or(InventoryError::Invariant("unique missing instance"))?;
            if dest.unique_items.contains_key(&instance_id) {
                return Err(InventoryError::DuplicateInstance(instance_id));
            }
            let unique = self
                .unique_items
                .remove(&instance_id)
                .ok_or(InventoryError::Invariant("unique missing"))?;
            self.slots.remove(&slot_id);
            dest.add_unique(
                &unique.item_id,
                instance_id,
                unique.quality,
                Some(unique.durability),
                target,
                unique.metadata_hash.clone(),
                unique.binding.clone(),
            )?;
        } else {
            if stack.instance_id.is_some() {
                return Err(InventoryError::Invariant("stackable instance"));
            }
            let left = stack.qty - count;
            if left == 0 {
                self.slots.remove(&slot_id);
            } else {
                self.slots.get_mut(&slot_id).unwrap().qty = left;
            }
            dest.add_stack(&stack.item_id, count, stack.quality, target)?;
        }
        Ok((stack.item_id, count))
    }

    /// Plan an atomic move between two inventories (player -> chest or reverse).
    pub fn plan_transfer(
        source: &Inventory,
        dest: &Inventory,
        slot_id: SlotId,
        count: u32,
        target: Option<SlotId>,
    ) -> Result<TransferPlan, InventoryError> {
        source.validate()?;
        dest.validate()?;
        let mut next_from = source.clone();
        let mut next_to = dest.clone();
        let (item_id, qty) = next_from.remove_to(&mut next_to, slot_id, count, target)?;
        next_from.revision = source.revision.checked_add(1).ok_or(InventoryError::Overflow)?;
        next_to.revision = dest.revision.checked_add(1).ok_or(InventoryError::Overflow)?;
        next_from.validate()?;
        next_to.validate()?;
        let from_revision = next_from.revision;
        let to_revision = next_to.revision;
        Ok(TransferPlan {
            base_from: source.revision,
            base_to: dest.revision,
            next_from,
            next_to,
            receipt: TransferReceipt {
                item_id,
                qty,
                from_revision,
                to_revision,
            },
        })
    }

    pub fn commit_transfer(
        source: &mut Inventory,
        dest: &mut Inventory,
        plan: TransferPlan,
    ) -> Result<TransferReceipt, InventoryError> {
        if plan.base_from != source.revision {
            return Err(InventoryError::RevisionMismatch {
                expected: plan.base_from,
                actual: source.revision,
            });
        }
        if plan.base_to != dest.revision {
            return Err(InventoryError::RevisionMismatch {
                expected: plan.base_to,
                actual: dest.revision,
            });
        }
        let expected_from = plan
            .base_from
            .checked_add(1)
            .ok_or(InventoryError::Overflow)?;
        let expected_to = plan
            .base_to
            .checked_add(1)
            .ok_or(InventoryError::Overflow)?;
        if plan.next_from.owner != source.owner
            || plan.next_to.owner != dest.owner
            || plan.next_from.revision != expected_from
            || plan.next_to.revision != expected_to
        {
            return Err(InventoryError::InvalidPlan);
        }
        *source = plan.next_from;
        *dest = plan.next_to;
        Ok(plan.receipt)
    }

    pub fn deposit(
        &mut self,
        container: &mut Inventory,
        slot_id: SlotId,
        count: u32,
        target: Option<SlotId>,
    ) -> Result<TransferReceipt, InventoryError> {
        let plan = Self::plan_transfer(self, container, slot_id, count, target)?;
        Self::commit_transfer(self, container, plan)
    }

    pub fn withdraw(
        &mut self,
        container: &mut Inventory,
        slot_id: SlotId,
        count: u32,
        target: Option<SlotId>,
    ) -> Result<TransferReceipt, InventoryError> {
        let plan = Self::plan_transfer(container, self, slot_id, count, target)?;
        Self::commit_transfer(container, self, plan)
    }
}

/// Deterministically migrate the legacy `Map<String, u32>` bag into stacks and
/// unique instances. Unknown items and capacity/weight overflow return an
/// explicit error; counts are never truncated.
pub fn migrate_legacy_bag(
    owner: &str,
    bag: &BTreeMap<String, u32>,
) -> Result<Inventory, MigrationError> {
    let mut inventory = Inventory::new(owner.to_string());
    for (item_id, qty) in bag {
        if *qty == 0 {
            continue;
        }
        let def = item_def(item_id)
            .ok_or_else(|| MigrationError::UnknownItem(item_id.clone()))?;
        if def.unique() {
            let max = def.durability_max.unwrap_or(0);
            for index in 0..*qty {
                let instance_id = format!("mig:{owner}:{item_id}:{index}");
                inventory
                    .add_unique(
                        item_id,
                        instance_id,
                        0,
                        Some(max),
                        None,
                        format!("legacy-bag:{item_id}:{index}"),
                        None,
                    )
                    .map_err(MigrationError::Inventory)?;
            }
        } else {
            inventory
                .add_stack(item_id, *qty, 0, None)
                .map_err(MigrationError::Inventory)?;
        }
    }
    inventory.validate().map_err(MigrationError::Inventory)?;
    Ok(inventory)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bag(pairs: &[(&str, u32)]) -> BTreeMap<String, u32> {
        pairs
            .iter()
            .map(|(id, qty)| (id.to_string(), *qty))
            .collect()
    }

    fn empty() -> Inventory {
        Inventory::new("player")
    }

    #[test]
    fn registry_invariants_and_legacy_keys_exist() {
        for def in item_defs() {
            assert_eq!(item_def(&def.id), Some(def.clone()));
            assert!(def.max_stack > 0);
            assert!(def.weight_100 > 0);
            if def.unique() {
                assert_eq!(def.max_stack, 1);
                assert!(def.durability_max.unwrap() > 0);
                assert!(def.equipment_slot.is_some());
            } else {
                assert!(!def.unique());
                assert!(def.max_stack > 1);
            }
        }
        for legacy in [
            "wood", "stone", "fiber", "crystal", "grain", "seed", "plank", "cloth", "lantern",
            "axe", "pick", "bread",
        ] {
            assert!(item_def(legacy).is_some(), "missing legacy item {legacy}");
        }
    }

    #[test]
    fn default_capacity_and_weight_limits() {
        let inv = empty();
        assert_eq!(inv.capacity_slots, 24);
        assert_eq!(inv.weight_limit_100, 4000);
        assert_eq!(inv.validate(), Ok(()));
        assert_eq!(inv.first_free_slot(), Some(0));
    }

    #[test]
    fn move_split_merge_conserve_items() {
        let mut inv = empty();
        inv.grant("e1", "wood", 70).unwrap();
        let before = inv.item_totals();
        assert_eq!(inv.count_of("wood"), 70);
        assert_eq!(inv.slots.len(), 2);
        let first = inv.find_slot("wood").unwrap();
        let second = inv.slots.keys().nth(1).copied().unwrap();

        inv.apply(&InventoryAction::MoveStack {
            from: first,
            to: 10,
            count: 30,
        })
        .unwrap();
        assert_eq!(inv.count_of("wood"), 70);
        assert_eq!(inv.item_totals(), before);

        inv.apply(&InventoryAction::SplitStack {
            from: 10,
            to: 11,
            count: 10,
        })
        .unwrap();
        assert_eq!(inv.count_of("wood"), 70);

        inv.apply(&InventoryAction::MergeStack { from: 11, to: 10 })
            .unwrap();
        assert_eq!(inv.count_of("wood"), 70);
        assert_eq!(inv.slots.get(&10).unwrap().qty, 30);
        assert!(!inv.slots.contains_key(&11));

        // Merge the moved stack back into slot 0 (34 + 30 = 64, the stack cap).
        inv.apply(&InventoryAction::MergeStack {
            from: 10,
            to: first,
        })
        .unwrap();
        assert_eq!(inv.count_of("wood"), 70);
        assert_eq!(inv.slots.get(&first).unwrap().qty, 64);
        assert_eq!(inv.slots.get(&second).unwrap().qty, 6);
        assert_eq!(inv.validate(), Ok(()));
        assert_eq!(inv.total_weight_100().unwrap(), 70 * 50);
    }

    #[test]
    fn stack_limits_and_invalid_moves_do_not_mutate() {
        let mut inv = empty();
        inv.grant("e1", "wood", 70).unwrap();
        // slot 0 has 64, slot 1 has 6.
        inv.apply(&InventoryAction::MoveStack {
            from: 0,
            to: 1,
            count: 10,
        })
        .unwrap();
        // slot 0 now 54, slot 1 16; moving 16 back would exceed 64.
        let snapshot = inv.clone();
        let err = inv
            .apply(&InventoryAction::MoveStack {
                from: 1,
                to: 0,
                count: 16,
            })
            .unwrap_err();
        assert_eq!(err, InventoryError::StackLimit { max: 64 });
        assert_eq!(inv, snapshot);

        assert!(inv
            .apply(&InventoryAction::SplitStack {
                from: 0,
                to: 1,
                count: 10
            })
            .is_err());
        assert!(inv
            .apply(&InventoryAction::MoveStack {
                from: 0,
                to: 0,
                count: 1
            })
            .is_err());
        assert!(inv
            .apply(&InventoryAction::MoveStack {
                from: 0,
                to: 2,
                count: 0
            })
            .is_err());
        assert!(inv
            .apply(&InventoryAction::MoveStack {
                from: 0,
                to: 2,
                count: 100
            })
            .is_err());
        assert_eq!(inv, snapshot);
    }

    #[test]
    fn capacity_and_weight_are_enforced_atomically() {
        let mut inv = empty();
        // 25 slots of a 1-weight item would overflow slots; seed weight 2.
        inv.grant("e1", "wood", 64).unwrap(); // 32.00 weight
        inv.grant("e2", "stone", 10).unwrap(); // +6.00 = 38.00
        let before = inv.clone();
        let err = inv.grant("e3", "fiber", 20).unwrap_err();
        assert_eq!(
            err,
            InventoryError::WeightExceeded {
                limit_100: 4000,
                required_100: 4100
            }
        );
        assert_eq!(inv, before);

        let mut slot_inv = Inventory::with_limits("chest", 2, 100_000);
        slot_inv.grant("e1", "seed", 64).unwrap();
        slot_inv.grant("e2", "seed", 64).unwrap();
        let err = slot_inv.grant("e3", "seed", 1).unwrap_err();
        assert_eq!(err, InventoryError::CapacityFull);
        assert_eq!(slot_inv.slots.len(), 2);
    }

    #[test]
    fn unique_equipment_moves_between_bag_and_slots() {
        let mut inv = empty();
        inv.grant("eff-grant-axe", "axe", 1).unwrap();
        let stack = inv.slots.get(&0).unwrap().clone();
        assert_eq!(stack.qty, 1);
        let instance_id = stack.instance_id.clone().unwrap();
        assert_eq!(instance_id, "ui:eff-grant-axe:axe");
        let unique = inv.unique_items.get(&instance_id).unwrap().clone();
        assert_eq!(unique.durability, 100);

        inv.apply(&InventoryAction::Equip {
            slot_id: 0,
            target: EquipmentSlot::MainHand,
        })
        .unwrap();
        assert!(inv.slots.is_empty());
        assert_eq!(
            inv.equipment.get(&EquipmentSlot::MainHand),
            Some(&instance_id)
        );
        assert_eq!(inv.count_of("axe"), 1);
        assert_eq!(inv.total_weight_100().unwrap(), 150);

        let snapshot = inv.clone();
        // Double equip / occupied slot rejected without mutation.
        inv.grant("eff-second-axe", "axe", 1).unwrap();
        let slot2 = 0;
        let err = inv
            .apply(&InventoryAction::Equip {
                slot_id: slot2,
                target: EquipmentSlot::MainHand,
            })
            .unwrap_err();
        assert_eq!(err, InventoryError::EquipmentOccupied(EquipmentSlot::MainHand));
        assert_eq!(inv.slots.len(), 1);
        assert_eq!(inv.equipment.len(), 1);
        let _ = snapshot;

        inv.apply(&InventoryAction::Unequip {
            from: EquipmentSlot::MainHand,
            to: 5,
        })
        .unwrap();
        assert!(inv.equipment.is_empty());
        assert_eq!(
            inv.slots.get(&5).unwrap().instance_id.as_deref(),
            Some(instance_id.as_str())
        );
        assert_eq!(inv.validate(), Ok(()));
    }

    #[test]
    fn equipment_slot_must_match_definition() {
        let mut inv = empty();
        inv.grant("eff1", "cloth_hood", 1).unwrap();
        let err = inv
            .apply(&InventoryAction::Equip {
                slot_id: 0,
                target: EquipmentSlot::Head,
            })
            .unwrap();
        // Head is correct for cloth_hood, so this succeeds; verify wrong slot fails.
        assert!(err.equipment_slot.is_some());
        let mut inv2 = empty();
        inv2.grant("eff1", "cloth_hood", 1).unwrap();
        let err = inv2
            .apply(&InventoryAction::Equip {
                slot_id: 0,
                target: EquipmentSlot::Feet,
            })
            .unwrap_err();
        assert_eq!(
            err,
            InventoryError::WrongEquipmentSlot {
                expected: EquipmentSlot::Head,
                got: EquipmentSlot::Feet
            }
        );
        assert_eq!(inv2.slots.len(), 1);
    }

    #[test]
    fn tool_use_checks_type_tier_and_consumes_durability_only_on_success() {
        let mut inv = empty();
        inv.grant("eff-iron-pick", "iron_pick", 1).unwrap();
        let instance_id = inv.slots.get(&0).unwrap().instance_id.clone().unwrap();

        // Wrong type / tier too low fail without durability loss.
        let err = inv
            .apply(&InventoryAction::UseTool {
                source: ToolSource::Slot(0),
                tool_type: ToolType::Axe,
                min_tier: 1,
                durability_cost: 10,
            })
            .unwrap_err();
        assert_eq!(err, InventoryError::WrongToolType);
        let err = inv
            .apply(&InventoryAction::UseTool {
                source: ToolSource::Slot(0),
                tool_type: ToolType::Pick,
                min_tier: 4,
                durability_cost: 10,
            })
            .unwrap_err();
        assert_eq!(
            err,
            InventoryError::TierTooLow {
                required: 4,
                actual: 3
            }
        );
        assert_eq!(inv.unique_items[&instance_id].durability, 300);

        let receipt = inv
            .apply(&InventoryAction::UseTool {
                source: ToolSource::Slot(0),
                tool_type: ToolType::Pick,
                min_tier: 3,
                durability_cost: 10,
            })
            .unwrap();
        assert_eq!(receipt.durability_after, Some(290));
        assert_eq!(inv.unique_items[&instance_id].durability, 290);

        // Equipped tools work too.
        inv.apply(&InventoryAction::Equip {
            slot_id: 0,
            target: EquipmentSlot::MainHand,
        })
        .unwrap();
        inv.apply(&InventoryAction::UseTool {
            source: ToolSource::Equipped(EquipmentSlot::MainHand),
            tool_type: ToolType::Pick,
            min_tier: 1,
            durability_cost: 290,
        })
        .unwrap();
        assert_eq!(inv.unique_items[&instance_id].durability, 0);
        let snapshot = inv.clone();
        let err = inv
            .apply(&InventoryAction::UseTool {
                source: ToolSource::Equipped(EquipmentSlot::MainHand),
                tool_type: ToolType::Pick,
                min_tier: 1,
                durability_cost: 1,
            })
            .unwrap_err();
        assert_eq!(
            err,
            InventoryError::InsufficientDurability {
                needed: 1,
                available: 0
            }
        );
        assert_eq!(inv, snapshot);
    }

    #[test]
    fn consumables_are_spent_once_and_return_effects() {
        let mut inv = empty();
        inv.grant("e-stew", "stew", 2).unwrap();
        let receipt = inv
            .apply(&InventoryAction::UseItem { slot_id: 0 })
            .unwrap();
        assert_eq!(receipt.use_effect, Some(UseEffect::Food { hunger: 35 }));
        assert_eq!(inv.count_of("stew"), 1);
        inv.apply(&InventoryAction::UseItem { slot_id: 0 }).unwrap();
        assert!(inv.slots.is_empty());
        let snapshot = inv.clone();
        assert_eq!(
            inv.apply(&InventoryAction::UseItem { slot_id: 0 }).unwrap_err(),
            InventoryError::EmptySlot(0)
        );
        assert_eq!(inv, snapshot);
        // Non-consumables reject use without mutation.
        inv.grant("e-wood", "wood", 2).unwrap();
        let snap2 = inv.clone();
        assert_eq!(
            inv.apply(&InventoryAction::UseItem { slot_id: 0 }).unwrap_err(),
            InventoryError::NotConsumable
        );
        assert_eq!(inv, snap2);
    }

    #[test]
    fn drop_and_pickup_move_exactly_once_with_provenance() {
        let mut inv = empty();
        inv.grant("e1", "wood", 10).unwrap();
        let receipt = inv
            .apply(&InventoryAction::Drop {
                slot_id: 0,
                count: 4,
            })
            .unwrap();
        let dropped = receipt.dropped.clone().unwrap();
        assert_eq!(dropped.qty, 4);
        assert_eq!(dropped.owner, "player");
        assert_eq!(inv.count_of("wood"), 6);

        let mut picker = Inventory::new("picker");
        picker.grant("e0", "stone", 1).unwrap();
        picker
            .apply(&InventoryAction::Pickup {
                item: dropped,
                to: None,
            })
            .unwrap();
        assert_eq!(picker.count_of("wood"), 4);
        assert_eq!(picker.count_of("stone"), 1);

        // Dropping a unique tool consumes the unique instance; picking it up restores it.
        inv.grant("e2", "pick", 1).unwrap();
        let tool_slot = inv.find_slot("pick").unwrap();
        let drop_receipt = inv
            .apply(&InventoryAction::Drop {
                slot_id: tool_slot,
                count: 1,
            })
            .unwrap();
        let unique = drop_receipt.dropped.unwrap().unique.unwrap();
        assert!(inv.unique_items.is_empty());
        inv.apply(&InventoryAction::Pickup {
            item: DroppedItem {
                drop_id: "drop:test".into(),
                owner: "player".into(),
                item_id: "pick".into(),
                qty: 1,
                quality: 0,
                unique: Some(unique.clone()),
            },
            to: None,
        })
        .unwrap();
        assert!(inv.unique_items.contains_key(&unique.instance_id));
        assert_eq!(inv.count_of("pick"), 1);
        assert_eq!(inv.validate(), Ok(()));
    }

    #[test]
    fn repair_consumes_materials_and_respects_bounds() {
        let mut inv = empty();
        inv.grant("e-tool", "axe", 1).unwrap();
        inv.grant("e-mat", "stone", 5).unwrap();
        let tool_slot = inv.find_slot("axe").unwrap();
        let mat_slot = inv.find_slot("stone").unwrap();
        let instance_id = inv.slots.get(&tool_slot).unwrap().instance_id.clone().unwrap();

        inv.apply(&InventoryAction::UseTool {
            source: ToolSource::Slot(tool_slot),
            tool_type: ToolType::Axe,
            min_tier: 1,
            durability_cost: 25,
        })
        .unwrap();
        assert_eq!(inv.unique_items[&instance_id].durability, 75);
        assert_eq!(
            inv.apply(&InventoryAction::Repair {
                slot_id: tool_slot,
                units: 0
            })
            .unwrap_err(),
            InventoryError::InvalidQuantity
        );
        assert_eq!(
            inv.apply(&InventoryAction::Repair {
                slot_id: tool_slot,
                units: 3
            })
            .unwrap_err(),
            InventoryError::TooManyRepairUnits
        );
        let receipt = inv
            .apply(&InventoryAction::Repair {
                slot_id: tool_slot,
                units: 1,
            })
            .unwrap();
        assert_eq!(receipt.durability_after, Some(95));
        assert_eq!(receipt.materials_consumed, vec![("stone".to_string(), 1)]);
        assert_eq!(inv.count_of("stone"), 4);
        assert_eq!(inv.count_of("axe"), 1);
        assert!(inv.slots.contains_key(&mat_slot));

        inv.apply(&InventoryAction::Repair {
            slot_id: tool_slot,
            units: 1,
        })
        .unwrap();
        assert_eq!(inv.unique_items[&instance_id].durability, 100);
        let snapshot = inv.clone();
        assert_eq!(
            inv.apply(&InventoryAction::Repair {
                slot_id: tool_slot,
                units: 1
            })
            .unwrap_err(),
            InventoryError::RepairFull
        );
        assert_eq!(inv, snapshot);

        // Missing material is an explicit error and does not repair.
        let mut poor = empty();
        poor.grant("e", "pick", 1).unwrap();
        let slot = poor.find_slot("pick").unwrap();
        poor.apply(&InventoryAction::UseTool {
            source: ToolSource::Slot(slot),
            tool_type: ToolType::Pick,
            min_tier: 1,
            durability_cost: 10,
        })
        .unwrap();
        let snap = poor.clone();
        let err = poor
            .apply(&InventoryAction::Repair {
                slot_id: slot,
                units: 1,
            })
            .unwrap_err();
        assert_eq!(
            err,
            InventoryError::InsufficientItem {
                item_id: "stone".into(),
                needed: 1,
                available: 0
            }
        );
        assert_eq!(poor, snap);
    }

    #[test]
    fn salvage_never_exceeds_recipe_and_is_atomic() {
        let recipes: BTreeMap<&str, BTreeMap<&str, u32>> = BTreeMap::from([
            ("axe", BTreeMap::from([("wood", 2), ("stone", 2)])),
            ("pick", BTreeMap::from([("stone", 3), ("wood", 1)])),
            (
                "copper_pick",
                BTreeMap::from([("copper_ingot", 2), ("wood", 2)]),
            ),
            (
                "iron_pick",
                BTreeMap::from([("iron_ingot", 3), ("wood", 2)]),
            ),
        ]);
        for (tool_id, recipe) in &recipes {
            let def = item_def(tool_id).unwrap();
            let mut inv = empty();
            let effect = format!("effect-{tool_id}");
            inv.grant(&effect, tool_id, 1).unwrap();
            let slot = inv.find_slot(tool_id).unwrap();
            let receipt = inv
                .apply(&InventoryAction::Salvage { slot_id: slot })
                .unwrap();
            assert!(inv.unique_items.is_empty());
            let mut totals: BTreeMap<String, u32> = BTreeMap::new();
            for (mat, qty) in &receipt.salvage_yield {
                assert_eq!(inv.count_of(mat), *qty);
                totals.insert(mat.clone(), *qty);
                assert!(*qty <= recipe.get(mat.as_str()).copied().unwrap_or(0));
            }
            // Salvage outputs are a subset of recipe inputs, never more.
            for (mat, qty) in recipe {
                let mat: &str = *mat;
                assert!(totals.get(mat).copied().unwrap_or(0) <= *qty);
                assert_eq!(
                    def.salvage.iter().any(|(id, _)| id.as_str() == mat),
                    totals.contains_key(mat)
                );
            }
        }
        // Salvage in a full container fails atomically and keeps the tool.
        let mut full = Inventory::with_limits("chest", 1, 100_000);
        full.grant("t", "axe", 1).unwrap();
        let snap = full.clone();
        let err = full
            .apply(&InventoryAction::Salvage { slot_id: 0 })
            .unwrap_err();
        assert_eq!(err, InventoryError::CapacityFull);
        assert_eq!(full, snap);
        assert_eq!(full.count_of("axe"), 1);
    }

    #[test]
    fn deposit_withdraw_and_transfer_are_atomic() {
        let mut player = empty();
        let mut chest = Inventory::with_limits("chest", 4, 3000);
        player.grant("e1", "wood", 20).unwrap();
        chest.grant("e0", "stone", 5).unwrap();

        let plan = Inventory::plan_transfer(&player, &chest, 0, 7, None).unwrap();
        let receipt = Inventory::commit_transfer(&mut player, &mut chest, plan).unwrap();
        assert_eq!(receipt.qty, 7);
        assert_eq!(player.count_of("wood"), 13);
        assert_eq!(chest.count_of("wood"), 7);

        let snapshot_p = player.clone();
        let snapshot_c = chest.clone();
        // Chest capacity full: deposit fails without mutating either side.
        let mut tiny = Inventory::with_limits("tiny", 1, 3000);
        tiny.grant("e-tiny", "stone", 1).unwrap();
        let err = player
            .deposit(&mut tiny, 0, 4, None)
            .unwrap_err();
        assert_eq!(err, InventoryError::CapacityFull);
        assert_eq!(player, snapshot_p);
        assert_eq!(tiny.count_of("stone"), 1);

        let chest_stone = chest.find_slot("stone").unwrap();
        player.withdraw(&mut chest, chest_stone, 2, None).unwrap();
        assert_eq!(player.count_of("stone"), 2);
        assert_eq!(chest.count_of("stone"), 3);

        let player_stone = player.find_slot("stone").unwrap();
        let unique_tool_plan =
            Inventory::plan_transfer(&player, &chest, player_stone, 2, None).unwrap();
        Inventory::commit_transfer(&mut player, &mut chest, unique_tool_plan).unwrap();
        assert_eq!(player.count_of("stone"), 0);
        assert_eq!(chest.count_of("stone"), 5);
        assert_eq!(player.validate(), Ok(()));
        assert_eq!(chest.validate(), Ok(()));
        let _ = snapshot_c;
    }

    #[test]
    fn stale_plan_is_rejected_at_commit_and_plan_is_side_effect_free() {
        let mut inv = empty();
        inv.grant("e1", "wood", 10).unwrap();
        let before = inv.clone();
        let plan_a = inv
            .plan(&InventoryAction::MoveStack {
                from: 0,
                to: 1,
                count: 4,
            })
            .unwrap();
        assert_eq!(inv, before);
        let plan_b = inv
            .plan(&InventoryAction::MoveStack {
                from: 0,
                to: 2,
                count: 3,
            })
            .unwrap();
        let receipt_a = inv.commit(plan_a).unwrap();
        assert_eq!(receipt_a.revision, 2);
        let snapshot = inv.clone();
        let err = inv.commit(plan_b).unwrap_err();
        assert_eq!(
            err,
            InventoryError::RevisionMismatch {
                expected: 1,
                actual: 2
            }
        );
        assert_eq!(inv, snapshot);
    }

    #[test]
    fn legacy_bag_migration_is_deterministic_and_explicit_on_overflow() {
        let old = bag(&[
            ("wood", 70),
            ("stone", 2),
            ("bread", 2),
            ("axe", 1),
            ("pick", 1),
        ]);
        let migrated = migrate_legacy_bag("player", &old).unwrap();
        let again = migrate_legacy_bag("player", &old).unwrap();
        assert_eq!(migrated, again);
        assert_eq!(migrated.count_of("wood"), 70);
        assert_eq!(migrated.count_of("stone"), 2);
        assert_eq!(migrated.count_of("bread"), 2);
        assert_eq!(migrated.count_of("axe"), 1);
        assert_eq!(migrated.count_of("pick"), 1);
        // 70 wood -> one full stack 64 and a remainder stack 6 in ascending slots.
        let wood_slots: Vec<u32> = migrated
            .slots
            .values()
            .filter(|s| s.item_id == "wood")
            .map(|s| s.qty)
            .collect();
        assert_eq!(wood_slots, vec![64, 6]);
        // Unique instances deterministic from owner/item/ordinal.
        assert!(migrated
            .unique_items
            .contains_key("mig:player:axe:0"));
        assert!(migrated
            .unique_items
            .contains_key("mig:player:pick:0"));
        assert_eq!(migrated.unique_items["mig:player:axe:0"].durability, 100);
        assert_eq!(migrated.validate(), Ok(()));

        // Unknown item is explicit and never silently dropped.
        let unknown = bag(&[("wood", 1), ("mystery", 2)]);
        assert_eq!(
            migrate_legacy_bag("player", &unknown).unwrap_err(),
            MigrationError::UnknownItem("mystery".into())
        );

        // Weight overflow (not truncation) returns explicit error.
        let heavy = bag(&[("wood", 200)]);
        assert!(matches!(
            migrate_legacy_bag("player", &heavy).unwrap_err(),
            MigrationError::Inventory(InventoryError::WeightExceeded { .. })
        ));

        // Slot overflow explicit.
        let many_seeds = bag(&[("seed", 24 * 64 + 1)]);
        assert_eq!(
            migrate_legacy_bag("player", &many_seeds).unwrap_err(),
            MigrationError::Inventory(InventoryError::CapacityFull)
        );

        // Zero entries are ignored, roundtrip totals equal all non-zero input.
        let zero = bag(&[("wood", 0), ("stone", 3)]);
        let inv = migrate_legacy_bag("player", &zero).unwrap();
        assert_eq!(inv.item_totals(), BTreeMap::from([("stone".to_string(), 3)]));
    }

    #[test]
    fn serialization_roundtrip_preserves_state() {
        let mut inv = empty();
        inv.grant("e1", "iron_pick", 1).unwrap();
        inv.grant("e2", "stew", 3).unwrap();
        let slot = inv.find_slot("iron_pick").unwrap();
        inv.apply(&InventoryAction::Equip {
            slot_id: slot,
            target: EquipmentSlot::MainHand,
        })
        .unwrap();
        let text = serde_json::to_string(&inv).unwrap();
        let back: Inventory = serde_json::from_str(&text).unwrap();
        assert_eq!(inv, back);
        assert_eq!(back.validate(), Ok(()));
    }
}
