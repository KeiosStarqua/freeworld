//! Deterministic, integer-only, serde-serializable cooperative PvE encounter reducer.
//!
//! This is the shared Rust authority for Phase 09. All ordering is explicit
//! (priority table then actor public key); all "randomness" is domain-separated
//! SHA-256 of the encounter id, enemy generation, turn and actor. No host clock,
//! RNG, floating point or unordered map iteration is used.
//!
//! Missing participants are handled without a wall clock: a participant marked
//! missing defaults to Guard for the turn (so they cannot block the party), and
//! is excluded as `Exited` after `MISSING_EXCLUDE_TURNS` consecutive missing
//! turns. If every active participant is missing the encounter auto-resolves
//! deterministically until it ends. Solo parties auto-resolve as soon as the
//! only active member submits a choice.
//!
//! Rewards are per-participant fixed bounded bundles keyed by
//! `encounter + enemy_generation + player_pk`. Claims are once-only; if the
//! caller's inventory cannot accept the whole bundle (capacity, weight, or an
//! item unknown to the legacy inventory registry) the bundle is atomically
//! retained as claimable escrow with no partial grant and no silent drop.

use crate::inventory::{Inventory, InventoryError};
use crate::survival::{Survival, SurvivalError, SurvivalStatus};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

pub const DEFAULT_MAX_PARTICIPANTS: u8 = 4;
pub const MAX_PARTICIPANTS: u8 = 8;
pub const INTERACT_REACH: i64 = 8;
pub const PLAYER_MAX_HP: u16 = 100;
pub const PLAYER_MAX_STAMINA: u16 = 100;
pub const ENEMY_TARGET_ID: &str = "enemy";
pub const LIGHT_DAMAGE_MIN: u16 = 6;
pub const LIGHT_DAMAGE_MAX: u16 = 12;
pub const HEAVY_DAMAGE_MIN: u16 = 12;
pub const HEAVY_DAMAGE_MAX: u16 = 18;
pub const LIGHT_STAMINA_COST: u16 = 4;
pub const HEAVY_STAMINA_COST: u16 = 10;
pub const GUARD_STAMINA_COST: u16 = 0;
pub const DODGE_STAMINA_COST: u16 = 6;
pub const SUPPORT_STAMINA_COST: u16 = 4;
pub const SUPPORT_STAMINA_RESTORE: u16 = 10;
pub const TURN_STAMINA_REGEN: u16 = 4;
pub const BANDAGE_HEAL: u16 = 15;
pub const MISSING_EXCLUDE_TURNS: u8 = 2;
pub const MAX_REWARD_QTY: u32 = 16;
pub const MAX_REWARD_ENTRIES: usize = 4;
pub const MAX_SNAPSHOT_ENTRIES: usize = 64;
pub const MAX_TURNS_BASIC: u32 = 12;
pub const MAX_TURNS_BOSS: u32 = 24;

// ---------------------------------------------------------------------------
// Hashing helpers (domain separated, length prefixed)
// ---------------------------------------------------------------------------

fn sha256_parts(parts: &[&str]) -> String {
    let mut h = Sha256::new();
    for part in parts {
        h.update((part.len() as u64).to_be_bytes());
        h.update(part.as_bytes());
    }
    hex::encode(h.finalize())
}

fn hash_u32(parts: &[&str]) -> u32 {
    let mut h = Sha256::new();
    for part in parts {
        h.update((part.len() as u64).to_be_bytes());
        h.update(part.as_bytes());
    }
    let out = h.finalize();
    u32::from_be_bytes([out[0], out[1], out[2], out[3]])
}

pub fn encounter_id(
    world: &str,
    realm: &str,
    site: &str,
    template: TemplateId,
    x: i32,
    z: i32,
    enemy_generation: u64,
) -> String {
    sha256_parts(&[
        "freeworld/encounter/v1/id",
        world,
        realm,
        site,
        template.as_str(),
        &x.to_string(),
        &z.to_string(),
        &enemy_generation.to_string(),
    ])
}

pub fn target_generation_key(
    world: &str,
    realm: &str,
    site: &str,
    enemy_generation: u64,
) -> String {
    sha256_parts(&[
        "freeworld/encounter/v1/target",
        world,
        realm,
        site,
        &enemy_generation.to_string(),
    ])
}

pub fn reward_id(encounter_id: &str, enemy_generation: u64, player_pk: &str) -> String {
    sha256_parts(&[
        "freeworld/encounter/v1/reward",
        encounter_id,
        &enemy_generation.to_string(),
        player_pk,
    ])
}

pub fn resolved_turn_id(encounter_id: &str, turn: u32) -> String {
    sha256_parts(&[
        "freeworld/encounter/v1/turn",
        encounter_id,
        &turn.to_string(),
    ])
}

pub fn deterministic_damage(
    encounter_id: &str,
    template: TemplateId,
    enemy_generation: u64,
    actor: &str,
    turn: u32,
    style: AttackStyle,
) -> u16 {
    let roll = hash_u32(&[
        "freeworld/encounter/v1/damage",
        encounter_id,
        template.as_str(),
        &enemy_generation.to_string(),
        actor,
        &turn.to_string(),
        style.tag(),
    ]) % 7;
    style.min_damage() + roll as u16
}

pub fn inventory_snapshot(inventory: &Inventory) -> BTreeMap<String, u32> {
    inventory.item_totals()
}

// ---------------------------------------------------------------------------
// Content tables
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TemplateId {
    SmallGame,
    BoarCharge,
    RuinGuardian,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct EnemyMoveDef {
    code: &'static str,
    damage: u16,
    stamina_cost: u16,
    stamina_gain: u16,
}

impl TemplateId {
    pub const ALL: [TemplateId; 3] = [
        TemplateId::SmallGame,
        TemplateId::BoarCharge,
        TemplateId::RuinGuardian,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            TemplateId::SmallGame => "small_game",
            TemplateId::BoarCharge => "boar_charge",
            TemplateId::RuinGuardian => "ruin_guardian",
        }
    }

    /// Accepts content ids and short aliases (`small`, `boar`, `guardian`).
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "small_game" | "small" => Some(TemplateId::SmallGame),
            "boar_charge" | "boar" => Some(TemplateId::BoarCharge),
            "ruin_guardian" | "guardian" => Some(TemplateId::RuinGuardian),
            _ => None,
        }
    }

    pub fn max_hp(self) -> u16 {
        match self {
            TemplateId::SmallGame => 20,
            TemplateId::BoarCharge => 45,
            TemplateId::RuinGuardian => 100,
        }
    }

    pub fn max_turns(self) -> u32 {
        match self {
            TemplateId::SmallGame => MAX_TURNS_BASIC,
            TemplateId::BoarCharge => MAX_TURNS_BASIC,
            TemplateId::RuinGuardian => MAX_TURNS_BOSS,
        }
    }

    pub fn max_stamina(self) -> u16 {
        match self {
            TemplateId::SmallGame => 60,
            TemplateId::BoarCharge => 80,
            TemplateId::RuinGuardian => 100,
        }
    }

    pub fn reward_item(self) -> &'static str {
        match self {
            TemplateId::SmallGame => "hide",
            TemplateId::BoarCharge => "hide",
            TemplateId::RuinGuardian => "crystal",
        }
    }

    pub fn base_reward_qty(self) -> u32 {
        match self {
            TemplateId::SmallGame => 1,
            TemplateId::BoarCharge => 2,
            TemplateId::RuinGuardian => 1,
        }
    }

    pub fn bonus_contribution(self) -> u32 {
        match self {
            TemplateId::SmallGame => 6,
            TemplateId::BoarCharge => 12,
            TemplateId::RuinGuardian => 24,
        }
    }

    /// Authoritative encounter difficulty from the enemy template (1..=5).
    pub fn difficulty(self) -> u8 {
        match self {
            TemplateId::SmallGame => 1,
            TemplateId::BoarCharge => 2,
            TemplateId::RuinGuardian => 3,
        }
    }

    /// Combat XP granted when a reward from this encounter is claimed.
    pub fn combat_xp(self) -> u32 {
        5 * self.difficulty() as u32
    }

    fn enemy_moves(self) -> [EnemyMoveDef; 4] {
        match self {
            TemplateId::SmallGame => [
                EnemyMoveDef {
                    code: "nip",
                    damage: 4,
                    stamina_cost: 4,
                    stamina_gain: 0,
                },
                EnemyMoveDef {
                    code: "scratch",
                    damage: 4,
                    stamina_cost: 4,
                    stamina_gain: 0,
                },
                EnemyMoveDef {
                    code: "scamper",
                    damage: 0,
                    stamina_cost: 0,
                    stamina_gain: 15,
                },
                EnemyMoveDef {
                    code: "bite",
                    damage: 6,
                    stamina_cost: 6,
                    stamina_gain: 0,
                },
            ],
            TemplateId::BoarCharge => [
                EnemyMoveDef {
                    code: "gore",
                    damage: 7,
                    stamina_cost: 8,
                    stamina_gain: 0,
                },
                EnemyMoveDef {
                    code: "headbutt",
                    damage: 7,
                    stamina_cost: 8,
                    stamina_gain: 0,
                },
                EnemyMoveDef {
                    code: "brace",
                    damage: 0,
                    stamina_cost: 0,
                    stamina_gain: 20,
                },
                EnemyMoveDef {
                    code: "charge",
                    damage: 10,
                    stamina_cost: 14,
                    stamina_gain: 0,
                },
            ],
            TemplateId::RuinGuardian => [
                EnemyMoveDef {
                    code: "slam",
                    damage: 9,
                    stamina_cost: 10,
                    stamina_gain: 0,
                },
                EnemyMoveDef {
                    code: "sweep",
                    damage: 10,
                    stamina_cost: 10,
                    stamina_gain: 0,
                },
                EnemyMoveDef {
                    code: "recharge",
                    damage: 0,
                    stamina_cost: 0,
                    stamina_gain: 25,
                },
                EnemyMoveDef {
                    code: "ruin",
                    damage: 14,
                    stamina_cost: 18,
                    stamina_gain: 0,
                },
            ],
        }
    }
}

/// HP restored by an allowed encounter consumable. All are self-heals; using
/// an item at full HP is rejected as invalid and consumes nothing.
pub fn encounter_item_effect(item_id: &str) -> Option<u16> {
    match item_id {
        "bandage" => Some(BANDAGE_HEAL),
        "berries" => Some(4),
        "bread" => Some(8),
        "stew" => Some(15),
        _ => None,
    }
}

/// Deterministic fixed bounded per-player reward bundle.
pub fn reward_bundle(template: TemplateId, difficulty: u8, contribution: u32) -> Vec<LootItem> {
    if contribution == 0 {
        return Vec::new();
    }
    let difficulty_bonus = difficulty.saturating_sub(1) as u32 / 2;
    let contribution_bonus = if contribution >= template.bonus_contribution() {
        1
    } else {
        0
    };
    let qty = (template.base_reward_qty() + difficulty_bonus + contribution_bonus)
        .min(MAX_REWARD_QTY);
    vec![LootItem {
        item_id: template.reward_item().to_string(),
        qty,
    }]
}

// ---------------------------------------------------------------------------
// Public state types
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Waiting,
    CollectChoices,
    Resolve,
    Victory,
    Defeat,
    Retreat,
    Settled,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClosedReason {
    Withdrawn,
    Defeated,
    TurnCap,
    Abandoned,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CombatantStatus {
    Active,
    Downed,
    Retreated,
    Exited,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AttackStyle {
    Light,
    Heavy,
}

impl AttackStyle {
    pub fn tag(self) -> &'static str {
        match self {
            AttackStyle::Light => "light",
            AttackStyle::Heavy => "heavy",
        }
    }
    pub fn min_damage(self) -> u16 {
        match self {
            AttackStyle::Light => LIGHT_DAMAGE_MIN,
            AttackStyle::Heavy => HEAVY_DAMAGE_MIN,
        }
    }
    pub fn max_damage(self) -> u16 {
        match self {
            AttackStyle::Light => LIGHT_DAMAGE_MAX,
            AttackStyle::Heavy => HEAVY_DAMAGE_MAX,
        }
    }
    pub fn stamina_cost(self) -> u16 {
        match self {
            AttackStyle::Light => LIGHT_STAMINA_COST,
            AttackStyle::Heavy => HEAVY_STAMINA_COST,
        }
    }
    pub fn threat_gain(self) -> u32 {
        match self {
            AttackStyle::Light => 2,
            AttackStyle::Heavy => 3,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Choice {
    Attack { target: String, style: AttackStyle },
    Guard,
    Dodge,
    UseItem { item_ref: String },
    Support { target: String },
    Retreat,
}

impl Choice {
    /// Resolution priority table. Ties break by actor public key ascending.
    pub fn priority(&self) -> u8 {
        match self {
            Choice::Guard => 0,
            Choice::Dodge => 1,
            Choice::Support { .. } => 2,
            Choice::UseItem { .. } => 3,
            Choice::Attack { .. } => 4,
            Choice::Retreat => 5,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TargetRef {
    pub world: String,
    pub realm: String,
    pub site: String,
    pub template: TemplateId,
    pub x: i32,
    pub z: i32,
    pub enemy_generation: u64,
}

impl TargetRef {
    pub fn new(
        world: &str,
        realm: &str,
        site: &str,
        template: TemplateId,
        x: i32,
        z: i32,
        enemy_generation: u64,
    ) -> Self {
        TargetRef {
            world: world.to_string(),
            realm: realm.to_string(),
            site: site.to_string(),
            template,
            x,
            z,
            enemy_generation,
        }
    }

    pub fn generation_key(&self) -> String {
        target_generation_key(
            &self.world,
            &self.realm,
            &self.site,
            self.enemy_generation,
        )
    }

    /// Stable target identity without the enemy generation: used to limit each
    /// traveler to one claimed reward per site/template so a client cannot
    /// farm a site by bumping the generation number.
    pub fn site_key(&self) -> String {
        format!(
            "{}:{}:{}:{}:{}:{}",
            self.world,
            self.realm,
            self.site,
            self.template.as_str(),
            self.x,
            self.z
        )
    }
}

/// Deterministic combat bonuses derived from equipped gear by the rules layer.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CombatModifiers {
    #[serde(default)]
    pub weapon_bonus: u16,
    #[serde(default)]
    pub armor: u16,
}

pub const MAX_WEAPON_BONUS: u16 = 4;
pub const MAX_ARMOR: u16 = 8;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LootItem {
    pub item_id: String,
    pub qty: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Combatant {
    pub pk: String,
    pub hp: u16,
    pub max_hp: u16,
    pub stamina: u16,
    pub max_stamina: u16,
    pub equipment_snapshot_ref: String,
    pub status: CombatantStatus,
    pub effects: BTreeSet<String>,
    pub threat: u32,
    pub contribution: u32,
    pub missing: bool,
    pub missing_turns: u8,
    #[serde(default)]
    pub weapon_bonus: u16,
    #[serde(default)]
    pub armor: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EnemyStatus {
    Alive,
    Defeated,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Telegraph {
    pub turn: u32,
    pub code: String,
    pub damage: u16,
    pub stamina_cost: u16,
    pub stamina_gain: u16,
    pub target: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnemyState {
    pub template: TemplateId,
    pub hp: u16,
    pub max_hp: u16,
    pub stamina: u16,
    pub max_stamina: u16,
    pub status: EnemyStatus,
    pub telegraph: Option<Telegraph>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RewardStatus {
    Pending,
    Escrowed,
    Claimed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RewardEntry {
    pub reward_id: String,
    pub player_pk: String,
    pub bundle: Vec<LootItem>,
    pub status: RewardStatus,
    pub escrow_bundle: Vec<LootItem>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RewardState {
    pub material_rewards_granted: bool,
    pub generation_consumed: bool,
    pub rewards: BTreeMap<String, RewardEntry>,
    pub claimed_reward_ids: BTreeSet<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedAction {
    pub actor: String,
    pub choice: Choice,
    pub auto_guarded: bool,
    pub raw_damage: Option<u16>,
    pub damage: Option<u16>,
    pub healed: Option<u16>,
    pub stamina_restored: Option<u16>,
    pub item_consumed: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnemyStrike {
    pub target: Option<String>,
    pub code: String,
    pub raw_damage: u16,
    pub damage: u16,
    pub guarded: bool,
    pub dodged: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TurnOutcome {
    pub turn: u32,
    pub phase: Phase,
    pub actions: Vec<ResolvedAction>,
    pub enemy_strike: Option<EnemyStrike>,
    pub damage_dealt: u16,
    pub enemy_hp: u16,
    pub enemy_stamina: u16,
    pub participant_hp: BTreeMap<String, u16>,
    pub auto_guarded: Vec<String>,
    pub closed_reason: Option<ClosedReason>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Encounter {
    pub id: String,
    pub template_id: TemplateId,
    pub difficulty: u8,
    pub target: TargetRef,
    pub phase: Phase,
    pub turn: u32,
    pub turn_cap: u32,
    pub max_participants: u8,
    pub enemy: EnemyState,
    pub participants: BTreeMap<String, Combatant>,
    pub choices: BTreeMap<String, Choice>,
    pub choice_history: BTreeMap<u32, BTreeMap<String, Choice>>,
    pub resolved_turn_ids: BTreeSet<String>,
    pub turn_outcomes: BTreeMap<u32, TurnOutcome>,
    pub reward_state: RewardState,
    pub story_granted: bool,
    pub peaceful: bool,
    pub peaceful_story_id: Option<String>,
    pub closed_reason: Option<ClosedReason>,
    pub inventory_snapshots: BTreeMap<String, BTreeMap<String, u32>>,
    pub consumed_items: BTreeMap<String, BTreeMap<String, u32>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StartRequest {
    pub target: TargetRef,
    pub anchor: crate::survival::SpawnAnchor,
    pub expected_generation: u64,
    #[serde(default)]
    pub in_safe_zone: bool,
    pub difficulty: u8,
    pub actor: String,
    pub participants: Vec<String>,
    #[serde(default)]
    pub equipment_snapshots: BTreeMap<String, String>,
    #[serde(default)]
    pub inventory_snapshots: BTreeMap<String, BTreeMap<String, u32>>,
    /// Starting combat HP/stamina taken from the traveler's shared survival state.
    #[serde(default)]
    pub survival_snapshots: BTreeMap<String, (u8, u8)>,
    /// Gear bonuses derived from each participant's equipped items.
    #[serde(default)]
    pub combat_modifiers: BTreeMap<String, CombatModifiers>,
}

impl StartRequest {
    pub fn new(
        target: TargetRef,
        anchor: crate::survival::SpawnAnchor,
        actor: &str,
        participants: &[&str],
    ) -> Self {
        let expected_generation = target.enemy_generation;
        StartRequest {
            target,
            anchor,
            expected_generation,
            in_safe_zone: false,
            difficulty: 1,
            actor: actor.to_string(),
            participants: participants.iter().map(|s| s.to_string()).collect(),
            equipment_snapshots: BTreeMap::new(),
            inventory_snapshots: BTreeMap::new(),
            survival_snapshots: BTreeMap::new(),
            combat_modifiers: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct JoinRequest {
    pub encounter_id: String,
    pub actor: String,
    pub anchor: crate::survival::SpawnAnchor,
    pub expected_generation: u64,
    #[serde(default)]
    pub in_safe_zone: bool,
    pub equipment_snapshot_ref: String,
    #[serde(default)]
    pub inventory_snapshot: BTreeMap<String, u32>,
    #[serde(default)]
    pub survival_snapshot: Option<(u8, u8)>,
    #[serde(default)]
    pub combat_modifiers: CombatModifiers,
}

impl JoinRequest {
    pub fn new(
        encounter_id: &str,
        actor: &str,
        anchor: crate::survival::SpawnAnchor,
        expected_generation: u64,
    ) -> Self {
        JoinRequest {
            encounter_id: encounter_id.to_string(),
            actor: actor.to_string(),
            anchor,
            expected_generation,
            in_safe_zone: false,
            equipment_snapshot_ref: format!("equip:{actor}"),
            inventory_snapshot: BTreeMap::new(),
            survival_snapshot: None,
            combat_modifiers: CombatModifiers::default(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChoiceSubmission {
    pub encounter_id: String,
    pub actor: String,
    pub turn: u32,
    pub choice: Choice,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChoiceReceipt {
    pub actor: String,
    pub turn: u32,
    pub duplicate: bool,
    pub resolved: bool,
    pub outcome: Option<TurnOutcome>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolveReceipt {
    pub duplicate: bool,
    pub outcome: TurnOutcome,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettleReceipt {
    pub duplicate: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PeacefulReceipt {
    pub duplicate: bool,
    pub story_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RewardClaimOutcome {
    pub reward_id: String,
    pub status: RewardStatus,
    pub delivered: Vec<LootItem>,
    pub escrowed: Vec<LootItem>,
    pub inventory_error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RespawnHookReceipt {
    pub encounter_id: String,
    pub player_pk: String,
    pub hp: u8,
    pub stamina: u8,
    pub downed: bool,
    pub respawned: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EncounterError {
    InvalidLabel,
    InvalidParticipant,
    DuplicateParticipant,
    BadParty,
    ActorNotInParty,
    InvalidDifficulty,
    InvalidStoryId,
    InvalidSnapshot,
    WrongRealm,
    OutOfReach,
    GenerationMismatch,
    SafeZone,
    ParallelEncounter,
    TargetBusy,
    GenerationConsumed,
    PlayerConsumed,
    DuplicateEncounter,
    UnknownEncounter,
    AlreadyJoined,
    PartyFull,
    JoinClosed,
    BadPhase,
    StaleTurn,
    NotParticipant,
    NotActive,
    Absent,
    ChoiceConflict,
    InvalidTarget,
    InvalidDodge,
    NotEnoughStamina { required: u16, available: u16 },
    UnknownItem(String),
    ItemUnavailable,
    InvalidItemUse,
    PendingChoices,
    NotDowned,
    NoReward,
    AlreadyClaimed,
    Survival(SurvivalError),
    Inventory(InventoryError),
    Invariant(&'static str),
}

impl fmt::Display for EncounterError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            EncounterError::InvalidLabel => write!(f, "invalid world, realm, site or template label"),
            EncounterError::InvalidParticipant => write!(f, "invalid participant public key"),
            EncounterError::DuplicateParticipant => write!(f, "duplicate participant"),
            EncounterError::BadParty => write!(f, "participant count outside the allowed party bound"),
            EncounterError::ActorNotInParty => write!(f, "starting actor is not in the party"),
            EncounterError::InvalidDifficulty => write!(f, "difficulty must be 1..=5"),
            EncounterError::InvalidStoryId => write!(f, "invalid story id"),
            EncounterError::InvalidSnapshot => write!(f, "invalid inventory snapshot"),
            EncounterError::WrongRealm => write!(f, "anchor is in a different realm"),
            EncounterError::OutOfReach => write!(f, "anchor is out of interaction reach"),
            EncounterError::GenerationMismatch => write!(f, "enemy generation does not match the target"),
            EncounterError::SafeZone => write!(f, "encounters cannot start or join inside a safe zone"),
            EncounterError::ParallelEncounter => write!(f, "participant already has an active encounter"),
            EncounterError::TargetBusy => write!(f, "another encounter is already active on this target"),
            EncounterError::GenerationConsumed => write!(f, "enemy generation was already consumed"),
            EncounterError::PlayerConsumed => write!(f, "you already claimed this target"),
            EncounterError::DuplicateEncounter => write!(f, "encounter id already exists"),
            EncounterError::UnknownEncounter => write!(f, "unknown encounter"),
            EncounterError::AlreadyJoined => write!(f, "participant already joined"),
            EncounterError::PartyFull => write!(f, "party is full"),
            EncounterError::JoinClosed => write!(f, "joining is only allowed before the permitted turn"),
            EncounterError::BadPhase => write!(f, "action is not allowed in this phase"),
            EncounterError::StaleTurn => write!(f, "choice is for a different turn"),
            EncounterError::NotParticipant => write!(f, "actor is not a participant"),
            EncounterError::NotActive => write!(f, "participant is not active"),
            EncounterError::Absent => write!(f, "participant is marked missing"),
            EncounterError::ChoiceConflict => write!(f, "participant already submitted a different choice"),
            EncounterError::InvalidTarget => write!(f, "invalid target (no friendly fire or PvP)"),
            EncounterError::InvalidDodge => write!(f, "dodge is only valid against a telegraphed attack on this actor"),
            EncounterError::NotEnoughStamina { required, available } => {
                write!(f, "needs {required} stamina, has {available}")
            }
            EncounterError::UnknownItem(item) => write!(f, "unknown encounter item: {item}"),
            EncounterError::ItemUnavailable => write!(f, "item is not available in the inventory snapshot"),
            EncounterError::InvalidItemUse => write!(f, "item use would have no effect"),
            EncounterError::PendingChoices => write!(f, "not all active participants submitted a choice"),
            EncounterError::NotDowned => write!(f, "participant or traveler is not downed"),
            EncounterError::NoReward => write!(f, "no claimable reward"),
            EncounterError::AlreadyClaimed => write!(f, "reward already claimed"),
            EncounterError::Survival(err) => write!(f, "survival hook failed: {err}"),
            EncounterError::Inventory(err) => write!(f, "inventory error: {err}"),
            EncounterError::Invariant(what) => write!(f, "encounter invariant violated: {what}"),
        }
    }
}

impl std::error::Error for EncounterError {}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

fn valid_label(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':' | b'/'))
}

fn valid_pk(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn valid_equipment_ref(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 128
}

fn validate_snapshot(snapshot: &BTreeMap<String, u32>) -> Result<(), EncounterError> {
    if snapshot.len() > MAX_SNAPSHOT_ENTRIES {
        return Err(EncounterError::InvalidSnapshot);
    }
    for item in snapshot.keys() {
        if !valid_label(item) {
            return Err(EncounterError::InvalidSnapshot);
        }
    }
    Ok(())
}

fn chebyshev(anchor: &crate::survival::SpawnAnchor, x: i32, z: i32) -> i64 {
    (anchor.x as i64 - x as i64)
        .abs()
        .max((anchor.z as i64 - z as i64).abs())
}

fn validate_start(req: &StartRequest, max_participants: u8) -> Result<(), EncounterError> {
    if !(1..=MAX_PARTICIPANTS).contains(&max_participants) {
        return Err(EncounterError::BadParty);
    }
    if !valid_label(&req.target.world)
        || !valid_label(&req.target.realm)
        || !valid_label(&req.target.site)
    {
        return Err(EncounterError::InvalidLabel);
    }
    if !(1..=5).contains(&req.difficulty) {
        return Err(EncounterError::InvalidDifficulty);
    }
    if !(1..=max_participants as usize).contains(&req.participants.len()) {
        return Err(EncounterError::BadParty);
    }
    if !valid_pk(&req.actor) || !req.participants.iter().any(|p| p == &req.actor) {
        return Err(EncounterError::ActorNotInParty);
    }
    let mut seen = BTreeSet::new();
    for pk in &req.participants {
        if !valid_pk(pk) {
            return Err(EncounterError::InvalidParticipant);
        }
        if !seen.insert(pk) {
            return Err(EncounterError::DuplicateParticipant);
        }
    }
    if req.anchor.realm != req.target.realm {
        return Err(EncounterError::WrongRealm);
    }
    if chebyshev(&req.anchor, req.target.x, req.target.z) > INTERACT_REACH {
        return Err(EncounterError::OutOfReach);
    }
    if req.in_safe_zone {
        return Err(EncounterError::SafeZone);
    }
    if req.expected_generation != req.target.enemy_generation {
        return Err(EncounterError::GenerationMismatch);
    }
    for (pk, snapshot) in &req.inventory_snapshots {
        if !seen.contains(pk) {
            return Err(EncounterError::InvalidParticipant);
        }
        validate_snapshot(snapshot)?;
    }
    for (pk, equipment) in &req.equipment_snapshots {
        if !seen.contains(pk) {
            return Err(EncounterError::InvalidParticipant);
        }
        if !valid_equipment_ref(equipment) {
            return Err(EncounterError::InvalidSnapshot);
        }
    }
    for (pk, snapshot) in &req.survival_snapshots {
        if !seen.contains(pk) {
            return Err(EncounterError::InvalidParticipant);
        }
        if snapshot.0 == 0 || snapshot.0 > PLAYER_MAX_HP as u8 || snapshot.1 > PLAYER_MAX_STAMINA as u8 {
            return Err(EncounterError::InvalidSnapshot);
        }
    }
    for (pk, modifiers) in &req.combat_modifiers {
        if !seen.contains(pk) {
            return Err(EncounterError::InvalidParticipant);
        }
        if modifiers.weapon_bonus > MAX_WEAPON_BONUS || modifiers.armor > MAX_ARMOR {
            return Err(EncounterError::InvalidSnapshot);
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Encounter implementation
// ---------------------------------------------------------------------------

impl Encounter {
    pub fn new(req: &StartRequest, max_participants: u8) -> Result<Self, EncounterError> {
        validate_start(req, max_participants)?;
        let template = req.target.template;
        let id = encounter_id(
            &req.target.world,
            &req.target.realm,
            &req.target.site,
            template,
            req.target.x,
            req.target.z,
            req.target.enemy_generation,
        );
        let mut participants = BTreeMap::new();
        let mut inventory_snapshots = BTreeMap::new();
        for pk in &req.participants {
            let equipment = req
                .equipment_snapshots
                .get(pk)
                .cloned()
                .unwrap_or_else(|| format!("equip:{pk}"));
            if !valid_equipment_ref(&equipment) {
                return Err(EncounterError::InvalidSnapshot);
            }
            let snapshot = req.inventory_snapshots.get(pk).cloned().unwrap_or_default();
            validate_snapshot(&snapshot)?;
            let (start_hp, start_stamina) = req
                .survival_snapshots
                .get(pk)
                .copied()
                .unwrap_or((PLAYER_MAX_HP as u8, PLAYER_MAX_STAMINA as u8));
            let modifiers = req.combat_modifiers.get(pk).copied().unwrap_or_default();
            participants.insert(
                pk.clone(),
                Combatant {
                    pk: pk.clone(),
                    hp: start_hp as u16,
                    max_hp: PLAYER_MAX_HP,
                    stamina: start_stamina as u16,
                    max_stamina: PLAYER_MAX_STAMINA,
                    equipment_snapshot_ref: equipment,
                    status: CombatantStatus::Active,
                    effects: BTreeSet::new(),
                    threat: 0,
                    contribution: 0,
                    missing: false,
                    missing_turns: 0,
                    weapon_bonus: modifiers.weapon_bonus,
                    armor: modifiers.armor,
                },
            );
            inventory_snapshots.insert(pk.clone(), snapshot);
        }
        let encounter = Encounter {
            id,
            template_id: template,
            difficulty: req.difficulty,
            target: req.target.clone(),
            phase: Phase::Waiting,
            turn: 0,
            turn_cap: template.max_turns(),
            max_participants,
            enemy: EnemyState {
                template,
                hp: template.max_hp(),
                max_hp: template.max_hp(),
                stamina: template.max_stamina(),
                max_stamina: template.max_stamina(),
                status: EnemyStatus::Alive,
                telegraph: None,
            },
            participants,
            choices: BTreeMap::new(),
            choice_history: BTreeMap::new(),
            resolved_turn_ids: BTreeSet::new(),
            turn_outcomes: BTreeMap::new(),
            reward_state: RewardState::default(),
            story_granted: false,
            peaceful: false,
            peaceful_story_id: None,
            closed_reason: None,
            inventory_snapshots,
            consumed_items: BTreeMap::new(),
        };
        encounter.validate()?;
        Ok(encounter)
    }

    pub fn enemy_id(&self) -> &'static str {
        ENEMY_TARGET_ID
    }

    pub fn state_root(&self) -> String {
        let bytes = serde_json::to_vec(self).expect("encounter serializes");
        hex::encode(Sha256::digest(&bytes))
    }

    pub fn last_outcome(&self) -> Option<&TurnOutcome> {
        self.turn_outcomes.values().next_back()
    }

    pub fn reward_for(&self, pk: &str) -> Option<&RewardEntry> {
        self.reward_state.rewards.get(pk)
    }

    pub fn downed_participants(&self) -> Vec<String> {
        self.participants
            .iter()
            .filter(|(_, c)| c.status == CombatantStatus::Downed || c.hp == 0)
            .map(|(pk, _)| pk.clone())
            .collect()
    }

    pub fn validate(&self) -> Result<(), EncounterError> {
        let inv = |what: &'static str| EncounterError::Invariant(what);
        if !valid_label(&self.target.world)
            || !valid_label(&self.target.realm)
            || !valid_label(&self.target.site)
            || self.id.len() != 64
        {
            return Err(inv("invalid identity"));
        }
        if !(1..=5).contains(&self.difficulty) {
            return Err(inv("difficulty out of range"));
        }
        if !(1..=MAX_PARTICIPANTS).contains(&self.max_participants) {
            return Err(inv("max participants out of range"));
        }
        if self.template_id != self.target.template || self.template_id != self.enemy.template {
            return Err(inv("template mismatch"));
        }
        if self.turn_cap != self.template_id.max_turns() {
            return Err(inv("turn cap mismatch"));
        }
        if self.enemy.max_hp != self.template_id.max_hp()
            || self.enemy.hp > self.enemy.max_hp
            || self.enemy.max_stamina != self.template_id.max_stamina()
            || self.enemy.stamina > self.enemy.max_stamina
        {
            return Err(inv("enemy stat out of range"));
        }
        if (self.enemy.hp == 0) != (self.enemy.status == EnemyStatus::Defeated) {
            return Err(inv("enemy status mismatch"));
        }
        if self.participants.is_empty() || self.participants.len() > self.max_participants as usize
        {
            return Err(inv("party size out of range"));
        }
        for (pk, c) in &self.participants {
            if pk != &c.pk || !valid_pk(pk) {
                return Err(inv("participant key mismatch"));
            }
            if c.max_hp == 0 || c.hp > c.max_hp || c.max_stamina == 0 || c.stamina > c.max_stamina
            {
                return Err(inv("combatant stat out of range"));
            }
            match c.status {
                CombatantStatus::Downed if c.hp != 0 => return Err(inv("downed with hp")),
                CombatantStatus::Active
                | CombatantStatus::Retreated
                | CombatantStatus::Exited
                    if c.hp == 0 =>
                {
                    return Err(inv("not downed with zero hp"));
                }
                _ => {}
            }
            if c.status != CombatantStatus::Active && c.missing {
                return Err(inv("missing non-active combatant"));
            }
            if c.weapon_bonus > MAX_WEAPON_BONUS || c.armor > MAX_ARMOR {
                return Err(inv("combat modifier out of range"));
            }
            if c.missing_turns > MISSING_EXCLUDE_TURNS {
                return Err(inv("missing turn counter out of range"));
            }
        }
        if self.inventory_snapshots.len() > self.participants.len()
            || self
                .inventory_snapshots
                .keys()
                .any(|pk| !self.participants.contains_key(pk))
        {
            return Err(inv("snapshot owner mismatch"));
        }
        for (pk, snapshot) in &self.inventory_snapshots {
            validate_snapshot(snapshot)?;
            if let Some(used) = self.consumed_items.get(pk) {
                for (item, count) in used {
                    let available = snapshot.get(item).copied().unwrap_or(0);
                    if *count > available {
                        return Err(inv("consumed above snapshot"));
                    }
                }
            }
        }
        if self
            .consumed_items
            .keys()
            .any(|pk| !self.participants.contains_key(pk))
        {
            return Err(inv("consumption owner mismatch"));
        }
        // Turn/phase invariants.
        match self.phase {
            Phase::Waiting => {
                if self.turn != 0
                    || self.enemy.telegraph.is_some()
                    || !self.choices.is_empty()
                    || !self.resolved_turn_ids.is_empty()
                    || !self.turn_outcomes.is_empty()
                {
                    return Err(inv("waiting state not clean"));
                }
            }
            Phase::CollectChoices | Phase::Resolve => {
                if self.turn == 0 || self.turn > self.turn_cap {
                    return Err(inv("collect turn out of range"));
                }
                match &self.enemy.telegraph {
                    Some(t) if t.turn == self.turn => {}
                    _ => return Err(inv("missing telegraph for current turn")),
                }
                if self.resolved_turn_ids.len() + 1 != self.turn as usize
                    || self.turn_outcomes.len() + 1 != self.turn as usize
                {
                    return Err(inv("turn counters out of sync"));
                }
                for pk in self.choices.keys() {
                    match self.participants.get(pk) {
                        Some(c) if c.status == CombatantStatus::Active => {}
                        _ => return Err(inv("choice for inactive participant")),
                    }
                }
            }
            Phase::Victory | Phase::Defeat | Phase::Retreat | Phase::Settled => {
                if self.enemy.telegraph.is_some() || !self.choices.is_empty() {
                    return Err(inv("terminal state has pending turn data"));
                }
                if self.peaceful {
                    if self.turn != 0
                        || !self.resolved_turn_ids.is_empty()
                        || !self.turn_outcomes.is_empty()
                        || !matches!(self.phase, Phase::Victory | Phase::Settled)
                    {
                        return Err(inv("peaceful terminal state mismatch"));
                    }
                } else if self.turn == 0
                    || self.resolved_turn_ids.len() != self.turn as usize
                    || self.turn_outcomes.len() != self.turn as usize
                {
                    return Err(inv("resolved turns out of sync"));
                }
            }
        }
        // Choice history only for resolved turns.
        for (turn, choices) in &self.choice_history {
            if !self.turn_outcomes.contains_key(turn) {
                return Err(inv("history for unresolved turn"));
            }
            for pk in choices.keys() {
                if !self.participants.contains_key(pk) {
                    return Err(inv("history for unknown participant"));
                }
            }
        }
        // Resolved turn id dedup mirrors outcomes exactly.
        let mut expected_ids = BTreeSet::new();
        for (index, (turn, outcome)) in self.turn_outcomes.iter().enumerate() {
            if *turn != index as u32 + 1 || outcome.turn != *turn {
                return Err(inv("non-contiguous turn outcomes"));
            }
            expected_ids.insert(resolved_turn_id(&self.id, *turn));
        }
        if expected_ids != self.resolved_turn_ids {
            return Err(inv("resolved turn id set mismatch"));
        }
        // Story, peaceful and reward invariants.
        if self.peaceful {
            if !self.story_granted
                || self.peaceful_story_id.is_none()
                || self.reward_state.material_rewards_granted
                || !self.reward_state.rewards.is_empty()
                || !self.reward_state.claimed_reward_ids.is_empty()
            {
                return Err(inv("peaceful path granted material rewards"));
            }
        } else if self.peaceful_story_id.is_some() {
            return Err(inv("peaceful story id on combat encounter"));
        }
        if self.story_granted
            && !matches!(
                self.phase,
                Phase::Victory | Phase::Settled
            )
        {
            return Err(inv("story granted outside victory"));
        }
        if self.reward_state.generation_consumed != (self.phase == Phase::Settled) {
            return Err(inv("generation consumption mismatch"));
        }
        let combat_victory = matches!(self.phase, Phase::Victory | Phase::Settled)
            && !self.peaceful
            && self.closed_reason.is_none();
        if combat_victory {
            if !self.story_granted || !self.reward_state.material_rewards_granted {
                return Err(inv("combat victory missing rewards"));
            }
            if self.reward_state.rewards.is_empty() {
                return Err(inv("combat victory has no reward entries"));
            }
        } else if self.reward_state.material_rewards_granted
            || !self.reward_state.rewards.is_empty()
            || !self.reward_state.claimed_reward_ids.is_empty()
        {
            return Err(inv("rewards outside combat victory"));
        }
        let mut claimed_ids = BTreeSet::new();
        for (pk, entry) in &self.reward_state.rewards {
            let expected_reward = reward_id(&self.id, self.target.enemy_generation, pk);
            if entry.player_pk != *pk || entry.reward_id != expected_reward {
                return Err(inv("reward identity mismatch"));
            }
            if entry.bundle.is_empty() || entry.bundle.len() > MAX_REWARD_ENTRIES {
                return Err(inv("reward bundle bounds"));
            }
            for item in &entry.bundle {
                if !valid_label(&item.item_id) || item.qty == 0 || item.qty > MAX_REWARD_QTY {
                    return Err(inv("reward item bounds"));
                }
            }
            match entry.status {
                RewardStatus::Pending => {
                    if !entry.escrow_bundle.is_empty() {
                        return Err(inv("pending reward has escrow"));
                    }
                }
                RewardStatus::Escrowed => {
                    if entry.escrow_bundle != entry.bundle {
                        return Err(inv("escrow bundle mismatch"));
                    }
                }
                RewardStatus::Claimed => {
                    if !entry.escrow_bundle.is_empty() || !claimed_ids.insert(entry.reward_id.clone())
                    {
                        return Err(inv("claimed reward inconsistency"));
                    }
                }
            }
        }
        if claimed_ids != self.reward_state.claimed_reward_ids {
            return Err(inv("claimed reward id set mismatch"));
        }
        Ok(())
    }

    pub fn join(&mut self, req: &JoinRequest) -> Result<(), EncounterError> {
        if self.phase != Phase::Waiting || self.turn != 0 {
            return Err(EncounterError::JoinClosed);
        }
        if !valid_pk(&req.actor) {
            return Err(EncounterError::InvalidParticipant);
        }
        if self.participants.contains_key(&req.actor) {
            return Err(EncounterError::AlreadyJoined);
        }
        if self.participants.len() >= self.max_participants as usize {
            return Err(EncounterError::PartyFull);
        }
        if req.anchor.realm != self.target.realm {
            return Err(EncounterError::WrongRealm);
        }
        if chebyshev(&req.anchor, self.target.x, self.target.z) > INTERACT_REACH {
            return Err(EncounterError::OutOfReach);
        }
        if req.in_safe_zone {
            return Err(EncounterError::SafeZone);
        }
        if req.expected_generation != self.target.enemy_generation {
            return Err(EncounterError::GenerationMismatch);
        }
        validate_snapshot(&req.inventory_snapshot)?;
        let equipment = if req.equipment_snapshot_ref.trim().is_empty() {
            format!("equip:{}", req.actor)
        } else {
            req.equipment_snapshot_ref.clone()
        };
        if !valid_equipment_ref(&equipment) {
            return Err(EncounterError::InvalidSnapshot);
        }
        if req.combat_modifiers.weapon_bonus > MAX_WEAPON_BONUS
            || req.combat_modifiers.armor > MAX_ARMOR
        {
            return Err(EncounterError::InvalidSnapshot);
        }
        let (start_hp, start_stamina) = match req.survival_snapshot {
            Some((hp, stamina)) => {
                if hp == 0 || hp > PLAYER_MAX_HP as u8 || stamina > PLAYER_MAX_STAMINA as u8 {
                    return Err(EncounterError::InvalidSnapshot);
                }
                (hp, stamina)
            }
            None => (PLAYER_MAX_HP as u8, PLAYER_MAX_STAMINA as u8),
        };
        let mut next = self.clone();
        next.participants.insert(
            req.actor.clone(),
            Combatant {
                pk: req.actor.clone(),
                hp: start_hp as u16,
                max_hp: PLAYER_MAX_HP,
                stamina: start_stamina as u16,
                max_stamina: PLAYER_MAX_STAMINA,
                equipment_snapshot_ref: equipment,
                status: CombatantStatus::Active,
                effects: BTreeSet::new(),
                threat: 0,
                contribution: 0,
                missing: false,
                missing_turns: 0,
                weapon_bonus: req.combat_modifiers.weapon_bonus,
                armor: req.combat_modifiers.armor,
            },
        );
        next.inventory_snapshots
            .insert(req.actor.clone(), req.inventory_snapshot.clone());
        next.validate()?;
        *self = next;
        Ok(())
    }

    pub fn begin(&mut self) -> Result<Telegraph, EncounterError> {
        if self.phase != Phase::Waiting {
            return Err(EncounterError::BadPhase);
        }
        let mut next = self.clone();
        next.turn = 1;
        next.phase = Phase::CollectChoices;
        let telegraph = next.compute_telegraph(1)?;
        next.enemy.telegraph = Some(telegraph.clone());
        next.auto_resolve_loop()?;
        next.validate()?;
        *self = next;
        Ok(telegraph)
    }

    fn compute_telegraph(&self, turn: u32) -> Result<Telegraph, EncounterError> {
        let cycle = self.template_id.enemy_moves();
        let base = cycle[((turn.saturating_sub(1)) as usize) % cycle.len()];
        let chosen = if base.stamina_cost > self.enemy.stamina {
            EnemyMoveDef {
                code: "exhausted",
                damage: 0,
                stamina_cost: 0,
                stamina_gain: 30,
            }
        } else {
            base
        };
        let target = self.pick_enemy_target(None);
        Ok(Telegraph {
            turn,
            code: chosen.code.to_string(),
            damage: chosen.damage,
            stamina_cost: chosen.stamina_cost,
            stamina_gain: chosen.stamina_gain,
            target,
        })
    }

    fn pick_enemy_target(&self, preferred: Option<&str>) -> Option<String> {
        if let Some(pk) = preferred {
            if self
                .participants
                .get(pk)
                .is_some_and(|c| c.status == CombatantStatus::Active)
            {
                return Some(pk.to_string());
            }
        }
        let mut best: Option<(u32, String)> = None;
        for (pk, c) in &self.participants {
            if c.status != CombatantStatus::Active {
                continue;
            }
            let better = match &best {
                None => true,
                Some((threat, id)) => {
                    c.threat > *threat || (c.threat == *threat && pk.as_str() < id.as_str())
                }
            };
            if better {
                best = Some((c.threat, pk.clone()));
            }
        }
        best.map(|(_, pk)| pk)
    }

    fn ready_to_resolve(&self) -> bool {
        if self.phase != Phase::CollectChoices {
            return false;
        }
        let mut active = 0usize;
        for (pk, c) in &self.participants {
            if c.status != CombatantStatus::Active {
                continue;
            }
            active += 1;
            if !self.choices.contains_key(pk) && !c.missing {
                return false;
            }
        }
        active > 0
    }

    fn auto_resolve_loop(&mut self) -> Result<(), EncounterError> {
        let mut guard = 0u32;
        while self.phase == Phase::CollectChoices && self.ready_to_resolve() {
            self.resolve_current()?;
            guard += 1;
            if guard > self.turn_cap + 2 {
                return Err(EncounterError::Invariant("auto resolution did not terminate"));
            }
        }
        Ok(())
    }

    fn validate_choice(&self, actor: &str, choice: &Choice) -> Result<(), EncounterError> {
        let member = self
            .participants
            .get(actor)
            .ok_or(EncounterError::NotParticipant)?;
        match choice {
            Choice::Attack { target, style } => {
                if target != ENEMY_TARGET_ID {
                    return Err(EncounterError::InvalidTarget);
                }
                if self.enemy.status != EnemyStatus::Alive || self.enemy.hp == 0 {
                    return Err(EncounterError::InvalidTarget);
                }
                let cost = style.stamina_cost();
                if member.stamina < cost {
                    return Err(EncounterError::NotEnoughStamina {
                        required: cost,
                        available: member.stamina,
                    });
                }
            }
            Choice::Guard => {
                if member.stamina < GUARD_STAMINA_COST {
                    return Err(EncounterError::NotEnoughStamina {
                        required: GUARD_STAMINA_COST,
                        available: member.stamina,
                    });
                }
            }
            Choice::Dodge => {
                let telegraph = self
                    .enemy
                    .telegraph
                    .as_ref()
                    .ok_or(EncounterError::InvalidDodge)?;
                if telegraph.damage == 0 || telegraph.target.as_deref() != Some(actor) {
                    return Err(EncounterError::InvalidDodge);
                }
                if member.stamina < DODGE_STAMINA_COST {
                    return Err(EncounterError::NotEnoughStamina {
                        required: DODGE_STAMINA_COST,
                        available: member.stamina,
                    });
                }
            }
            Choice::UseItem { item_ref } => {
                let heal = encounter_item_effect(item_ref)
                    .ok_or_else(|| EncounterError::UnknownItem(item_ref.clone()))?;
                if heal == 0 {
                    return Err(EncounterError::InvalidItemUse);
                }
                let available = self
                    .inventory_snapshots
                    .get(actor)
                    .and_then(|s| s.get(item_ref))
                    .copied()
                    .unwrap_or(0);
                let used = self
                    .consumed_items
                    .get(actor)
                    .and_then(|s| s.get(item_ref))
                    .copied()
                    .unwrap_or(0);
                if available <= used {
                    return Err(EncounterError::ItemUnavailable);
                }
                if member.hp >= member.max_hp {
                    return Err(EncounterError::InvalidItemUse);
                }
            }
            Choice::Support { target } => {
                if target == ENEMY_TARGET_ID {
                    return Err(EncounterError::InvalidTarget);
                }
                let ally = self
                    .participants
                    .get(target)
                    .ok_or(EncounterError::InvalidTarget)?;
                if ally.status != CombatantStatus::Active {
                    return Err(EncounterError::InvalidTarget);
                }
                if member.stamina < SUPPORT_STAMINA_COST {
                    return Err(EncounterError::NotEnoughStamina {
                        required: SUPPORT_STAMINA_COST,
                        available: member.stamina,
                    });
                }
            }
            Choice::Retreat => {}
        }
        Ok(())
    }

    pub fn submit_choice(
        &mut self,
        actor: &str,
        turn: u32,
        choice: &Choice,
    ) -> Result<ChoiceReceipt, EncounterError> {
        let rid = resolved_turn_id(&self.id, turn);
        if self.resolved_turn_ids.contains(&rid) {
            if self
                .choice_history
                .get(&turn)
                .and_then(|m| m.get(actor))
                == Some(choice)
            {
                let outcome = self.turn_outcomes.get(&turn).cloned();
                return Ok(ChoiceReceipt {
                    actor: actor.to_string(),
                    turn,
                    duplicate: true,
                    resolved: false,
                    outcome,
                });
            }
            return Err(EncounterError::StaleTurn);
        }
        if self.phase != Phase::CollectChoices {
            return Err(EncounterError::BadPhase);
        }
        if turn != self.turn {
            return Err(EncounterError::StaleTurn);
        }
        let member = self
            .participants
            .get(actor)
            .ok_or(EncounterError::NotParticipant)?;
        if member.status != CombatantStatus::Active {
            return Err(EncounterError::NotActive);
        }
        if member.missing {
            return Err(EncounterError::Absent);
        }
        self.validate_choice(actor, choice)?;
        if let Some(existing) = self.choices.get(actor) {
            if existing == choice {
                return Ok(ChoiceReceipt {
                    actor: actor.to_string(),
                    turn,
                    duplicate: true,
                    resolved: false,
                    outcome: None,
                });
            }
            return Err(EncounterError::ChoiceConflict);
        }
        let mut next = self.clone();
        next.choices.insert(actor.to_string(), choice.clone());
        next.auto_resolve_loop()?;
        let resolved = next
            .resolved_turn_ids
            .contains(&resolved_turn_id(&next.id, turn));
        let outcome = next.turn_outcomes.get(&turn).cloned();
        next.validate()?;
        *self = next;
        Ok(ChoiceReceipt {
            actor: actor.to_string(),
            turn,
            duplicate: false,
            resolved,
            outcome,
        })
    }

    pub fn resolve_turn(&mut self, turn: u32) -> Result<ResolveReceipt, EncounterError> {
        let rid = resolved_turn_id(&self.id, turn);
        if self.resolved_turn_ids.contains(&rid) {
            let outcome = self
                .turn_outcomes
                .get(&turn)
                .cloned()
                .ok_or(EncounterError::Invariant("missing outcome"))?;
            return Ok(ResolveReceipt {
                duplicate: true,
                outcome,
            });
        }
        if self.phase != Phase::CollectChoices {
            return Err(EncounterError::BadPhase);
        }
        if turn != self.turn {
            return Err(EncounterError::StaleTurn);
        }
        if !self.ready_to_resolve() {
            return Err(EncounterError::PendingChoices);
        }
        let mut next = self.clone();
        let outcome = next.resolve_current()?;
        next.validate()?;
        *self = next;
        Ok(ResolveReceipt {
            duplicate: false,
            outcome,
        })
    }

    fn grant_victory_rewards(&mut self) {
        if self.peaceful {
            return;
        }
        self.reward_state.material_rewards_granted = true;
        for (pk, combatant) in &self.participants {
            let bundle = reward_bundle(self.template_id, self.difficulty, combatant.contribution);
            if bundle.is_empty() {
                continue;
            }
            let rid = reward_id(&self.id, self.target.enemy_generation, pk);
            self.reward_state.rewards.insert(
                pk.clone(),
                RewardEntry {
                    reward_id: rid,
                    player_pk: pk.clone(),
                    bundle,
                    status: RewardStatus::Pending,
                    escrow_bundle: Vec::new(),
                },
            );
        }
    }

    fn resolve_current(&mut self) -> Result<TurnOutcome, EncounterError> {
        let turn = self.turn;
        self.phase = Phase::Resolve;
        let active_pks: Vec<String> = self
            .participants
            .iter()
            .filter(|(_, c)| c.status == CombatantStatus::Active)
            .map(|(pk, _)| pk.clone())
            .collect();
        if active_pks.is_empty() {
            self.phase = Phase::Retreat;
            self.closed_reason = Some(ClosedReason::Withdrawn);
            self.enemy.telegraph = None;
            self.choices.clear();
            let participant_hp = self
                .participants
                .iter()
                .map(|(pk, c)| (pk.clone(), c.hp))
                .collect();
            let outcome = TurnOutcome {
                turn,
                phase: self.phase,
                actions: Vec::new(),
                enemy_strike: None,
                damage_dealt: 0,
                enemy_hp: self.enemy.hp,
                enemy_stamina: self.enemy.stamina,
                participant_hp,
                auto_guarded: Vec::new(),
                closed_reason: self.closed_reason,
            };
            self.resolved_turn_ids.insert(resolved_turn_id(&self.id, turn));
            self.turn_outcomes.insert(turn, outcome.clone());
            return Ok(outcome);
        }
        let mut effective: BTreeMap<String, Choice> = BTreeMap::new();
        let mut auto_guarded = Vec::new();
        for pk in &active_pks {
            if let Some(choice) = self.choices.get(pk) {
                effective.insert(pk.clone(), choice.clone());
            } else if self
                .participants
                .get(pk)
                .is_some_and(|c| c.missing)
            {
                effective.insert(pk.clone(), Choice::Guard);
                auto_guarded.push(pk.clone());
            } else {
                return Err(EncounterError::PendingChoices);
            }
        }
        let auto_set: BTreeSet<String> = auto_guarded.iter().cloned().collect();
        let mut ordered: Vec<(u8, String, Choice)> = active_pks
            .iter()
            .map(|pk| {
                let choice = effective[pk].clone();
                (choice.priority(), pk.clone(), choice)
            })
            .collect();
        ordered.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));

        let mut guarding: BTreeSet<String> = BTreeSet::new();
        let mut dodging: BTreeSet<String> = BTreeSet::new();
        let mut actions_out: Vec<ResolvedAction> = Vec::new();
        let mut damage_dealt_total: u16 = 0;

        for (_, actor, choice) in ordered {
            let is_auto = auto_set.contains(&actor);
            if self
                .participants
                .get(&actor)
                .map(|c| c.status)
                != Some(CombatantStatus::Active)
            {
                continue;
            }
            match &choice {
                Choice::Guard => {
                    guarding.insert(actor.clone());
                    if let Some(c) = self.participants.get_mut(&actor) {
                        c.effects.insert("guard".to_string());
                        if !is_auto {
                            c.threat = c.threat.saturating_add(1);
                            c.contribution = c.contribution.saturating_add(1);
                        }
                    }
                    actions_out.push(ResolvedAction {
                        actor: actor.clone(),
                        choice: choice.clone(),
                        auto_guarded: is_auto,
                        raw_damage: None,
                        damage: None,
                        healed: None,
                        stamina_restored: None,
                        item_consumed: None,
                    });
                }
                Choice::Dodge => {
                    let (available, cost) = {
                        let c = self
                            .participants
                            .get(&actor)
                            .ok_or(EncounterError::Invariant("dodge actor"))?;
                        (c.stamina, DODGE_STAMINA_COST)
                    };
                    if available < cost {
                        return Err(EncounterError::NotEnoughStamina {
                            required: cost,
                            available,
                        });
                    }
                    if let Some(c) = self.participants.get_mut(&actor) {
                        c.stamina -= cost;
                        c.effects.insert("dodge".to_string());
                        c.threat = c.threat.saturating_add(1);
                        c.contribution = c.contribution.saturating_add(1);
                    }
                    dodging.insert(actor.clone());
                    actions_out.push(ResolvedAction {
                        actor: actor.clone(),
                        choice: choice.clone(),
                        auto_guarded: false,
                        raw_damage: None,
                        damage: None,
                        healed: None,
                        stamina_restored: None,
                        item_consumed: None,
                    });
                }
                Choice::Support { target } => {
                    let available = self
                        .participants
                        .get(&actor)
                        .map(|c| c.stamina)
                        .unwrap_or(0);
                    if available < SUPPORT_STAMINA_COST {
                        return Err(EncounterError::NotEnoughStamina {
                            required: SUPPORT_STAMINA_COST,
                            available,
                        });
                    }
                    let target_status = self.participants.get(target).map(|c| c.status);
                    if target_status != Some(CombatantStatus::Active) {
                        return Err(EncounterError::InvalidTarget);
                    }
                    let (before, max) = {
                        let ally = self
                            .participants
                            .get(target)
                            .ok_or(EncounterError::InvalidTarget)?;
                        (ally.stamina, ally.max_stamina)
                    };
                    let after = before
                        .saturating_add(SUPPORT_STAMINA_RESTORE)
                        .min(max);
                    if let Some(ally) = self.participants.get_mut(target) {
                        ally.stamina = after;
                    }
                    if let Some(c) = self.participants.get_mut(&actor) {
                        c.stamina -= SUPPORT_STAMINA_COST;
                        c.threat = c.threat.saturating_add(1);
                        c.contribution = c.contribution.saturating_add(2);
                    }
                    actions_out.push(ResolvedAction {
                        actor: actor.clone(),
                        choice: choice.clone(),
                        auto_guarded: false,
                        raw_damage: None,
                        damage: None,
                        healed: None,
                        stamina_restored: Some(after - before),
                        item_consumed: None,
                    });
                }
                Choice::UseItem { item_ref } => {
                    let heal = encounter_item_effect(item_ref)
                        .ok_or_else(|| EncounterError::UnknownItem(item_ref.clone()))?;
                    let available = self
                        .inventory_snapshots
                        .get(&actor)
                        .and_then(|s| s.get(item_ref))
                        .copied()
                        .unwrap_or(0);
                    let used = self
                        .consumed_items
                        .get(&actor)
                        .and_then(|s| s.get(item_ref))
                        .copied()
                        .unwrap_or(0);
                    if available <= used {
                        return Err(EncounterError::ItemUnavailable);
                    }
                    let (hp, max_hp) = {
                        let c = self
                            .participants
                            .get(&actor)
                            .ok_or(EncounterError::Invariant("item actor"))?;
                        (c.hp, c.max_hp)
                    };
                    if hp >= max_hp {
                        return Err(EncounterError::InvalidItemUse);
                    }
                    let next_hp = hp.saturating_add(heal).min(max_hp);
                    let entry = self
                        .consumed_items
                        .entry(actor.clone())
                        .or_default()
                        .entry(item_ref.clone())
                        .or_insert(0);
                    *entry = entry
                        .checked_add(1)
                        .ok_or(EncounterError::Invariant("item count overflow"))?;
                    if let Some(c) = self.participants.get_mut(&actor) {
                        c.hp = next_hp;
                        c.threat = c.threat.saturating_add(1);
                        c.contribution = c.contribution.saturating_add(1);
                    }
                    actions_out.push(ResolvedAction {
                        actor: actor.clone(),
                        choice: choice.clone(),
                        auto_guarded: false,
                        raw_damage: None,
                        damage: None,
                        healed: Some(next_hp - hp),
                        stamina_restored: None,
                        item_consumed: Some(item_ref.clone()),
                    });
                }
                Choice::Attack { target, style } => {
                    if target != ENEMY_TARGET_ID {
                        return Err(EncounterError::InvalidTarget);
                    }
                    let available = self
                        .participants
                        .get(&actor)
                        .map(|c| c.stamina)
                        .unwrap_or(0);
                    let cost = style.stamina_cost();
                    if available < cost {
                        return Err(EncounterError::NotEnoughStamina {
                            required: cost,
                            available,
                        });
                    }
                    if let Some(c) = self.participants.get_mut(&actor) {
                        c.stamina -= cost;
                        c.threat = c.threat.saturating_add(style.threat_gain());
                    }
                    let weapon_bonus = self
                        .participants
                        .get(&actor)
                        .map(|c| c.weapon_bonus)
                        .unwrap_or(0);
                    let raw = deterministic_damage(
                        &self.id,
                        self.template_id,
                        self.target.enemy_generation,
                        &actor,
                        turn,
                        *style,
                    )
                    .saturating_add(weapon_bonus);
                    let before = self.enemy.hp;
                    let after = before.saturating_sub(raw);
                    let dealt = before - after;
                    self.enemy.hp = after;
                    if after == 0 {
                        self.enemy.status = EnemyStatus::Defeated;
                    }
                    damage_dealt_total = damage_dealt_total.saturating_add(dealt);
                    if let Some(c) = self.participants.get_mut(&actor) {
                        c.contribution = c.contribution.saturating_add(dealt as u32);
                    }
                    actions_out.push(ResolvedAction {
                        actor: actor.clone(),
                        choice: choice.clone(),
                        auto_guarded: false,
                        raw_damage: Some(raw),
                        damage: Some(dealt),
                        healed: None,
                        stamina_restored: None,
                        item_consumed: None,
                    });
                }
                Choice::Retreat => {
                    if let Some(c) = self.participants.get_mut(&actor) {
                        c.status = CombatantStatus::Retreated;
                        c.effects.remove("guard");
                        c.effects.remove("dodge");
                    }
                    guarding.remove(&actor);
                    dodging.remove(&actor);
                    actions_out.push(ResolvedAction {
                        actor: actor.clone(),
                        choice: choice.clone(),
                        auto_guarded: false,
                        raw_damage: None,
                        damage: None,
                        healed: None,
                        stamina_restored: None,
                        item_consumed: None,
                    });
                }
            }
        }

        let mut enemy_strike = None;
        if self.enemy.hp == 0 {
            self.phase = Phase::Victory;
            self.closed_reason = None;
            self.story_granted = true;
            self.enemy.status = EnemyStatus::Defeated;
            self.enemy.telegraph = None;
            for c in self.participants.values_mut() {
                c.effects.remove("guard");
                c.effects.remove("dodge");
            }
            self.grant_victory_rewards();
        } else {
            if let Some(telegraph) = self.enemy.telegraph.clone() {
                self.enemy.stamina = self.enemy.stamina.saturating_sub(telegraph.stamina_cost);
                self.enemy.stamina = self
                    .enemy
                    .stamina
                    .saturating_add(telegraph.stamina_gain)
                    .min(self.enemy.max_stamina);
                if telegraph.damage > 0 {
                    let target = self.pick_enemy_target(telegraph.target.as_deref());
                    if let Some(target_pk) = target {
                        let dodged = dodging.contains(&target_pk);
                        let guarded = guarding.contains(&target_pk) && !dodged;
                        let raw = telegraph.damage;
                        let armor = self
                            .participants
                            .get(&target_pk)
                            .map(|c| c.armor)
                            .unwrap_or(0);
                        let damage = if dodged {
                            0
                        } else if guarded {
                            (raw / 2).saturating_sub(armor)
                        } else {
                            raw.saturating_sub(armor)
                        };
                        let (old_hp, old_status) = self
                            .participants
                            .get(&target_pk)
                            .map(|c| (c.hp, c.status))
                            .ok_or(EncounterError::Invariant("enemy target missing"))?;
                        let new_hp = old_hp.saturating_sub(damage);
                        if let Some(c) = self.participants.get_mut(&target_pk) {
                            c.hp = new_hp;
                            if new_hp == 0 && old_status == CombatantStatus::Active {
                                c.status = CombatantStatus::Downed;
                            }
                            c.effects.remove("guard");
                            c.effects.remove("dodge");
                        }
                        enemy_strike = Some(EnemyStrike {
                            target: Some(target_pk),
                            code: telegraph.code.clone(),
                            raw_damage: raw,
                            damage,
                            guarded,
                            dodged,
                        });
                    } else {
                        enemy_strike = Some(EnemyStrike {
                            target: None,
                            code: telegraph.code.clone(),
                            raw_damage: telegraph.damage,
                            damage: 0,
                            guarded: false,
                            dodged: false,
                        });
                    }
                } else {
                    enemy_strike = Some(EnemyStrike {
                        target: None,
                        code: telegraph.code.clone(),
                        raw_damage: 0,
                        damage: 0,
                        guarded: false,
                        dodged: false,
                    });
                }
            }
            for c in self.participants.values_mut() {
                c.effects.remove("guard");
                c.effects.remove("dodge");
            }
            // Missing participant policy: auto-guarded this turn, excluded after
            // MISSING_EXCLUDE_TURNS consecutive missing turns.
            for c in self.participants.values_mut() {
                if c.status != CombatantStatus::Active {
                    continue;
                }
                if c.missing {
                    c.missing_turns = c.missing_turns.saturating_add(1);
                    if c.missing_turns >= MISSING_EXCLUDE_TURNS {
                        c.status = CombatantStatus::Exited;
                        c.missing = false;
                    }
                } else {
                    c.missing_turns = 0;
                }
            }
            // Passive recovery for active participants.
            for c in self.participants.values_mut() {
                if c.status == CombatantStatus::Active {
                    c.stamina = c
                        .stamina
                        .saturating_add(TURN_STAMINA_REGEN)
                        .min(c.max_stamina);
                }
            }
            let active_left = self
                .participants
                .values()
                .filter(|c| c.status == CombatantStatus::Active)
                .count();
            if active_left == 0 {
                let all_downed = self
                    .participants
                    .values()
                    .all(|c| c.status == CombatantStatus::Downed);
                if all_downed {
                    self.phase = Phase::Defeat;
                    self.closed_reason = Some(ClosedReason::Defeated);
                } else {
                    self.phase = Phase::Retreat;
                    let any_exited = self
                        .participants
                        .values()
                        .any(|c| c.status == CombatantStatus::Exited);
                    self.closed_reason = Some(if any_exited {
                        ClosedReason::Abandoned
                    } else {
                        ClosedReason::Withdrawn
                    });
                }
                self.enemy.telegraph = None;
                self.story_granted = false;
            } else if turn >= self.turn_cap {
                self.phase = Phase::Retreat;
                self.closed_reason = Some(ClosedReason::TurnCap);
                self.enemy.telegraph = None;
                self.story_granted = false;
            } else {
                self.turn = turn + 1;
                self.phase = Phase::CollectChoices;
                let next_telegraph = self.compute_telegraph(self.turn)?;
                self.enemy.telegraph = Some(next_telegraph);
            }
        }

        self.choice_history.insert(turn, effective);
        self.choices.clear();
        let participant_hp = self
            .participants
            .iter()
            .map(|(pk, c)| (pk.clone(), c.hp))
            .collect();
        let outcome = TurnOutcome {
            turn,
            phase: self.phase,
            actions: actions_out,
            enemy_strike,
            damage_dealt: damage_dealt_total,
            enemy_hp: self.enemy.hp,
            enemy_stamina: self.enemy.stamina,
            participant_hp,
            auto_guarded,
            closed_reason: self.closed_reason,
        };
        self.resolved_turn_ids.insert(resolved_turn_id(&self.id, turn));
        self.turn_outcomes.insert(turn, outcome.clone());
        Ok(outcome)
    }

    pub fn mark_missing(&mut self, actor: &str) -> Result<(), EncounterError> {
        if !matches!(self.phase, Phase::Waiting | Phase::CollectChoices) {
            return Err(EncounterError::BadPhase);
        }
        let member = self
            .participants
            .get(actor)
            .ok_or(EncounterError::NotParticipant)?;
        if member.status != CombatantStatus::Active {
            return Err(EncounterError::NotActive);
        }
        let mut next = self.clone();
        if let Some(c) = next.participants.get_mut(actor) {
            c.missing = true;
        }
        if next.phase == Phase::CollectChoices {
            next.auto_resolve_loop()?;
        }
        next.validate()?;
        *self = next;
        Ok(())
    }

    pub fn mark_present(&mut self, actor: &str) -> Result<(), EncounterError> {
        if !matches!(self.phase, Phase::Waiting | Phase::CollectChoices) {
            return Err(EncounterError::BadPhase);
        }
        let member = self
            .participants
            .get(actor)
            .ok_or(EncounterError::NotParticipant)?;
        if member.status != CombatantStatus::Active {
            return Err(EncounterError::NotActive);
        }
        let mut next = self.clone();
        if let Some(c) = next.participants.get_mut(actor) {
            c.missing = false;
            c.missing_turns = 0;
        }
        if next.phase == Phase::CollectChoices {
            next.auto_resolve_loop()?;
        }
        next.validate()?;
        *self = next;
        Ok(())
    }

    pub fn resolve_peaceful(
        &mut self,
        actor: &str,
        story_id: &str,
    ) -> Result<PeacefulReceipt, EncounterError> {
        if !valid_label(story_id) {
            return Err(EncounterError::InvalidStoryId);
        }
        let member = self
            .participants
            .get(actor)
            .ok_or(EncounterError::NotParticipant)?;
        if member.status != CombatantStatus::Active {
            return Err(EncounterError::NotActive);
        }
        if self.peaceful
            && self.peaceful_story_id.as_deref() == Some(story_id)
            && matches!(self.phase, Phase::Victory | Phase::Settled)
        {
            return Ok(PeacefulReceipt {
                duplicate: true,
                story_id: story_id.to_string(),
            });
        }
        if self.phase != Phase::Waiting || member.missing {
            return Err(EncounterError::BadPhase);
        }
        let mut next = self.clone();
        next.peaceful = true;
        next.peaceful_story_id = Some(story_id.to_string());
        next.story_granted = true;
        next.phase = Phase::Victory;
        next.turn = 0;
        next.closed_reason = None;
        next.enemy.telegraph = None;
        next.choices.clear();
        next.reward_state = RewardState::default();
        next.validate()?;
        *self = next;
        Ok(PeacefulReceipt {
            duplicate: false,
            story_id: story_id.to_string(),
        })
    }

    pub fn settle(&mut self) -> Result<SettleReceipt, EncounterError> {
        if self.phase == Phase::Settled {
            return Ok(SettleReceipt { duplicate: true });
        }
        if !matches!(
            self.phase,
            Phase::Victory | Phase::Defeat | Phase::Retreat
        ) {
            return Err(EncounterError::BadPhase);
        }
        let mut next = self.clone();
        next.phase = Phase::Settled;
        next.reward_state.generation_consumed = true;
        next.validate()?;
        *self = next;
        Ok(SettleReceipt { duplicate: false })
    }

    /// Pure preview; never mutates state, never creates a reward entry.
    pub fn preview_reward(&self, pk: &str) -> Result<Vec<LootItem>, EncounterError> {
        let member = self
            .participants
            .get(pk)
            .ok_or(EncounterError::NotParticipant)?;
        if self.peaceful {
            return Ok(Vec::new());
        }
        Ok(reward_bundle(
            self.template_id,
            self.difficulty,
            member.contribution,
        ))
    }

    pub fn claim_reward(
        &mut self,
        player_pk: &str,
        inventory: &mut Inventory,
    ) -> Result<RewardClaimOutcome, EncounterError> {
        if self.peaceful {
            return Err(EncounterError::NoReward);
        }
        if !matches!(self.phase, Phase::Victory | Phase::Settled) {
            return Err(EncounterError::NoReward);
        }
        let entry = self
            .reward_state
            .rewards
            .get(player_pk)
            .ok_or(EncounterError::NoReward)?;
        if entry.status == RewardStatus::Claimed
            || self
                .reward_state
                .claimed_reward_ids
                .contains(&entry.reward_id)
        {
            return Err(EncounterError::AlreadyClaimed);
        }
        let reward_id = entry.reward_id.clone();
        let bundle = entry.bundle.clone();
        let mut candidate = inventory.clone();
        let mut inventory_error = None;
        for item in &bundle {
            let effect_id = format!("{reward_id}:{}", item.item_id);
            if let Err(err) = candidate.grant(&effect_id, &item.item_id, item.qty) {
                inventory_error = Some(err);
                break;
            }
        }
        let mut next = self.clone();
        if let Some(err) = inventory_error {
            let entry = next
                .reward_state
                .rewards
                .get_mut(player_pk)
                .ok_or(EncounterError::NoReward)?;
            entry.status = RewardStatus::Escrowed;
            entry.escrow_bundle = bundle.clone();
            next.validate()?;
            *self = next;
            Ok(RewardClaimOutcome {
                reward_id,
                status: RewardStatus::Escrowed,
                delivered: Vec::new(),
                escrowed: bundle,
                inventory_error: Some(err.to_string()),
            })
        } else {
            {
                let entry = next
                    .reward_state
                    .rewards
                    .get_mut(player_pk)
                    .ok_or(EncounterError::NoReward)?;
                entry.status = RewardStatus::Claimed;
                entry.escrow_bundle.clear();
            }
            next.reward_state.claimed_reward_ids.insert(reward_id.clone());
            next.validate()?;
            *self = next;
            *inventory = candidate;
            Ok(RewardClaimOutcome {
                reward_id,
                status: RewardStatus::Claimed,
                delivered: bundle,
                escrowed: Vec::new(),
                inventory_error: None,
            })
        }
    }

    /// Phase 05 hook: apply encounter down/death to a traveler's survival state.
    pub fn apply_defeat_to_survival(
        &self,
        pk: &str,
        survival: &mut Survival,
    ) -> Result<RespawnHookReceipt, EncounterError> {
        let combatant = self
            .participants
            .get(pk)
            .ok_or(EncounterError::NotParticipant)?;
        if combatant.status != CombatantStatus::Downed && combatant.hp != 0 {
            return Err(EncounterError::NotDowned);
        }
        if survival.status == SurvivalStatus::Alive {
            let amount = survival.hp.max(1);
            let mut candidate = survival.clone();
            candidate
                .damage(amount)
                .map_err(EncounterError::Survival)?;
            *survival = candidate;
        }
        Ok(RespawnHookReceipt {
            encounter_id: self.id.clone(),
            player_pk: pk.to_string(),
            hp: survival.hp,
            stamina: survival.stamina,
            downed: survival.status == SurvivalStatus::Downed,
            respawned: false,
        })
    }

    /// Phase 05 hook: respawn the downed traveler through the Survival rules.
    pub fn apply_respawn_to_survival(
        &self,
        pk: &str,
        survival: &mut Survival,
    ) -> Result<RespawnHookReceipt, EncounterError> {
        let combatant = self
            .participants
            .get(pk)
            .ok_or(EncounterError::NotParticipant)?;
        if combatant.status != CombatantStatus::Downed && combatant.hp != 0 {
            return Err(EncounterError::NotDowned);
        }
        let mut candidate = survival.clone();
        candidate.respawn().map_err(EncounterError::Survival)?;
        *survival = candidate;
        Ok(RespawnHookReceipt {
            encounter_id: self.id.clone(),
            player_pk: pk.to_string(),
            hp: survival.hp,
            stamina: survival.stamina,
            downed: survival.status == SurvivalStatus::Downed,
            respawned: true,
        })
    }
}

// ---------------------------------------------------------------------------
// Encounter book (world-level active/consumed tracking + replay API)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EncounterBook {
    pub encounters: BTreeMap<String, Encounter>,
    pub active_by_actor: BTreeMap<String, String>,
    pub active_by_target: BTreeMap<String, String>,
    pub consumed_generations: BTreeSet<String>,
    /// `pk:site_key` entries for travelers that already claimed a reward from a
    /// target. Caps reward farming regardless of the client enemy generation.
    #[serde(default)]
    pub claimed_targets: BTreeSet<String>,
    pub max_participants: u8,
}

impl Default for EncounterBook {
    fn default() -> Self {
        EncounterBook {
            encounters: BTreeMap::new(),
            active_by_actor: BTreeMap::new(),
            active_by_target: BTreeMap::new(),
            consumed_generations: BTreeSet::new(),
            claimed_targets: BTreeSet::new(),
            max_participants: DEFAULT_MAX_PARTICIPANTS,
        }
    }
}

impl EncounterBook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_max_participants(max_participants: u8) -> Result<Self, EncounterError> {
        if !(1..=MAX_PARTICIPANTS).contains(&max_participants) {
            return Err(EncounterError::BadParty);
        }
        Ok(EncounterBook {
            max_participants,
            ..Self::default()
        })
    }

    pub fn state_root(&self) -> String {
        let bytes = serde_json::to_vec(self).expect("book serializes");
        hex::encode(Sha256::digest(&bytes))
    }

    fn rebuild_active_maps(&self) -> Result<(BTreeMap<String, String>, BTreeMap<String, String>), EncounterError> {
        let mut actors = BTreeMap::new();
        let mut targets = BTreeMap::new();
        for (id, enc) in &self.encounters {
            if enc.phase == Phase::Settled {
                continue;
            }
            let key = enc.target.generation_key();
            if targets.insert(key, id.clone()).is_some() {
                return Err(EncounterError::Invariant("overlapping target encounters"));
            }
            for (pk, c) in &enc.participants {
                if c.status == CombatantStatus::Active
                    && actors.insert(pk.clone(), id.clone()).is_some()
                {
                    return Err(EncounterError::Invariant("overlapping actor encounters"));
                }
            }
        }
        Ok((actors, targets))
    }

    fn refresh_active(&mut self) -> Result<(), EncounterError> {
        let (actors, targets) = self.rebuild_active_maps()?;
        self.active_by_actor = actors;
        self.active_by_target = targets;
        Ok(())
    }

    pub fn validate(&self) -> Result<(), EncounterError> {
        if !(1..=MAX_PARTICIPANTS).contains(&self.max_participants) {
            return Err(EncounterError::Invariant("book max participants"));
        }
        for enc in self.encounters.values() {
            enc.validate()?;
            if enc.max_participants > self.max_participants {
                return Err(EncounterError::Invariant("encounter exceeds book party bound"));
            }
        }
        let (actors, targets) = self.rebuild_active_maps()?;
        if actors != self.active_by_actor || targets != self.active_by_target {
            return Err(EncounterError::Invariant("active maps out of sync"));
        }
        for key in &self.consumed_generations {
            if targets.contains_key(key) {
                return Err(EncounterError::Invariant("consumed target still active"));
            }
        }
        Ok(())
    }

    pub fn start(&mut self, req: &StartRequest) -> Result<String, EncounterError> {
        let encounter = Encounter::new(req, self.max_participants)?;
        let id = encounter.id.clone();
        let target_key = encounter.target.generation_key();
        if self.consumed_generations.contains(&target_key) {
            return Err(EncounterError::GenerationConsumed);
        }
        if self.active_by_target.contains_key(&target_key) {
            return Err(EncounterError::TargetBusy);
        }
        if self
            .claimed_targets
            .contains(&format!("{}:{}", req.actor, encounter.target.site_key()))
        {
            return Err(EncounterError::PlayerConsumed);
        }
        if self.encounters.contains_key(&id) {
            return Err(EncounterError::DuplicateEncounter);
        }
        for pk in encounter.participants.keys() {
            if self.active_by_actor.contains_key(pk) {
                return Err(EncounterError::ParallelEncounter);
            }
        }
        let mut next = self.clone();
        next.encounters.insert(id.clone(), encounter);
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(id)
    }

    pub fn join(&mut self, req: &JoinRequest) -> Result<(), EncounterError> {
        if !self.encounters.contains_key(&req.encounter_id) {
            return Err(EncounterError::UnknownEncounter);
        }
        if let Some(active) = self.active_by_actor.get(&req.actor) {
            if active != &req.encounter_id {
                return Err(EncounterError::ParallelEncounter);
            }
        }
        let mut next = self.clone();
        {
            let enc = next
                .encounters
                .get_mut(&req.encounter_id)
                .ok_or(EncounterError::UnknownEncounter)?;
            enc.join(req)?;
        }
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(())
    }

    pub fn begin(&mut self, encounter_id: &str) -> Result<Telegraph, EncounterError> {
        let mut next = self.clone();
        let telegraph = next
            .encounters
            .get_mut(encounter_id)
            .ok_or(EncounterError::UnknownEncounter)?
            .begin()?;
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(telegraph)
    }

    pub fn submit_choice(
        &mut self,
        submission: ChoiceSubmission,
    ) -> Result<ChoiceReceipt, EncounterError> {
        let mut next = self.clone();
        let receipt = next
            .encounters
            .get_mut(&submission.encounter_id)
            .ok_or(EncounterError::UnknownEncounter)?
            .submit_choice(&submission.actor, submission.turn, &submission.choice)?;
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(receipt)
    }

    pub fn submit(
        &mut self,
        encounter_id: &str,
        actor: &str,
        turn: u32,
        choice: Choice,
    ) -> Result<ChoiceReceipt, EncounterError> {
        self.submit_choice(ChoiceSubmission {
            encounter_id: encounter_id.to_string(),
            actor: actor.to_string(),
            turn,
            choice,
        })
    }

    pub fn replay_choices(
        &mut self,
        submissions: &[ChoiceSubmission],
    ) -> Result<Vec<ChoiceReceipt>, EncounterError> {
        let mut receipts = Vec::with_capacity(submissions.len());
        for submission in submissions {
            receipts.push(self.submit_choice(submission.clone())?);
        }
        Ok(receipts)
    }

    pub fn resolve(&mut self, encounter_id: &str, turn: u32) -> Result<ResolveReceipt, EncounterError> {
        let mut next = self.clone();
        let receipt = next
            .encounters
            .get_mut(encounter_id)
            .ok_or(EncounterError::UnknownEncounter)?
            .resolve_turn(turn)?;
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(receipt)
    }

    pub fn mark_missing(&mut self, encounter_id: &str, actor: &str) -> Result<(), EncounterError> {
        let mut next = self.clone();
        next.encounters
            .get_mut(encounter_id)
            .ok_or(EncounterError::UnknownEncounter)?
            .mark_missing(actor)?;
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(())
    }

    pub fn mark_present(&mut self, encounter_id: &str, actor: &str) -> Result<(), EncounterError> {
        let mut next = self.clone();
        next.encounters
            .get_mut(encounter_id)
            .ok_or(EncounterError::UnknownEncounter)?
            .mark_present(actor)?;
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(())
    }

    pub fn resolve_peaceful(
        &mut self,
        encounter_id: &str,
        actor: &str,
        story_id: &str,
    ) -> Result<PeacefulReceipt, EncounterError> {
        let mut next = self.clone();
        let receipt = next
            .encounters
            .get_mut(encounter_id)
            .ok_or(EncounterError::UnknownEncounter)?
            .resolve_peaceful(actor, story_id)?;
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(receipt)
    }

    pub fn settle(&mut self, encounter_id: &str) -> Result<SettleReceipt, EncounterError> {
        let mut next = self.clone();
        let (receipt, target_key) = {
            let enc = next
                .encounters
                .get_mut(encounter_id)
                .ok_or(EncounterError::UnknownEncounter)?;
            let receipt = enc.settle()?;
            (receipt, enc.target.generation_key())
        };
        next.consumed_generations.insert(target_key);
        next.refresh_active()?;
        next.validate()?;
        *self = next;
        Ok(receipt)
    }

    pub fn claim_reward(
        &mut self,
        encounter_id: &str,
        player_pk: &str,
        inventory: &mut Inventory,
    ) -> Result<RewardClaimOutcome, EncounterError> {
        let mut next_book = self.clone();
        let mut next_inventory = inventory.clone();
        let (outcome, site_key) = {
            let enc = next_book
                .encounters
                .get_mut(encounter_id)
                .ok_or(EncounterError::UnknownEncounter)?;
            let outcome = enc.claim_reward(player_pk, &mut next_inventory)?;
            (outcome, enc.target.site_key())
        };
        if outcome.status == RewardStatus::Claimed {
            next_book
                .claimed_targets
                .insert(format!("{player_pk}:{site_key}"));
        }
        next_book.refresh_active()?;
        next_book.validate()?;
        *self = next_book;
        *inventory = next_inventory;
        Ok(outcome)
    }

    pub fn apply_defeat_to_survival(
        &self,
        encounter_id: &str,
        pk: &str,
        survival: &mut Survival,
    ) -> Result<RespawnHookReceipt, EncounterError> {
        self.encounters
            .get(encounter_id)
            .ok_or(EncounterError::UnknownEncounter)?
            .apply_defeat_to_survival(pk, survival)
    }

    pub fn apply_respawn_to_survival(
        &self,
        encounter_id: &str,
        pk: &str,
        survival: &mut Survival,
    ) -> Result<RespawnHookReceipt, EncounterError> {
        self.encounters
            .get(encounter_id)
            .ok_or(EncounterError::UnknownEncounter)?
            .apply_respawn_to_survival(pk, survival)
    }
}
