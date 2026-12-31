//! Deterministic skills, milestones, quests and effect-idempotent progression.
//!
//! XP is only ever awarded through an applied effect id. Re-applying the same
//! effect id is an idempotent no-op. Quest progression and reward claims are
//! validated on a clone and committed atomically.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

pub const MAX_LEVEL: u8 = 10;

/// Cumulative XP required for levels 2 through 10.
pub const XP_THRESHOLDS: [u32; 9] = [30, 80, 160, 280, 450, 700, 1000, 1400, 1900];

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum SkillId {
    Woodcutting,
    Mining,
    Farming,
    Construction,
    Smithing,
    Crafting,
    Cooking,
    Exploration,
    Combat,
}

pub const SKILL_IDS: [SkillId; 9] = [
    SkillId::Woodcutting,
    SkillId::Mining,
    SkillId::Farming,
    SkillId::Construction,
    SkillId::Smithing,
    SkillId::Crafting,
    SkillId::Cooking,
    SkillId::Exploration,
    SkillId::Combat,
];

impl SkillId {
    pub const fn id(self) -> &'static str {
        match self {
            SkillId::Woodcutting => "woodcutting",
            SkillId::Mining => "mining",
            SkillId::Farming => "farming",
            SkillId::Construction => "construction",
            SkillId::Smithing => "smithing",
            SkillId::Crafting => "crafting",
            SkillId::Cooking => "cooking",
            SkillId::Exploration => "exploration",
            SkillId::Combat => "combat",
        }
    }
}

/// Level for an accumulated XP total, starting at level 1 and capped at 10.
pub fn level_for_xp(xp: u32) -> u8 {
    let mut level = 1u8;
    for threshold in XP_THRESHOLDS {
        if xp >= threshold {
            level += 1;
        } else {
            break;
        }
    }
    level
}

/// Cumulative XP needed to reach `level`, or None outside 1..=10.
pub fn xp_for_level(level: u8) -> Option<u32> {
    match level {
        0 => None,
        1 => Some(0),
        2..=MAX_LEVEL => Some(XP_THRESHOLDS[(level - 2) as usize]),
        _ => None,
    }
}

/// XP remaining to the next level, or None at the level cap.
pub fn xp_to_next_level(xp: u32) -> Option<u32> {
    let level = level_for_xp(xp);
    if level >= MAX_LEVEL {
        None
    } else {
        Some(XP_THRESHOLDS[(level - 1) as usize] - xp)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Perk {
    YieldBonus { item: String, amount: u32 },
    EffortReduction { action: String, amount: u8 },
    RecipeUnlock { recipe_id: String },
    Unlock { unlock_id: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MilestoneDef {
    pub id: String,
    pub skill: SkillId,
    pub level: u8,
    pub perk: Perk,
}

fn milestone(skill: SkillId, level: u8, perk: Perk) -> MilestoneDef {
    MilestoneDef {
        id: format!("{}:{}", skill.id(), level),
        skill,
        level,
        perk,
    }
}

/// Fixed milestone/perk registry in canonical skill order.
pub fn milestone_registry() -> Vec<MilestoneDef> {
    use Perk::*;
    vec![
        milestone(
            SkillId::Woodcutting,
            2,
            YieldBonus {
                item: "wood".into(),
                amount: 1,
            },
        ),
        milestone(
            SkillId::Woodcutting,
            5,
            EffortReduction {
                action: "gather".into(),
                amount: 1,
            },
        ),
        milestone(
            SkillId::Mining,
            2,
            YieldBonus {
                item: "stone".into(),
                amount: 1,
            },
        ),
        milestone(
            SkillId::Mining,
            5,
            EffortReduction {
                action: "mining".into(),
                amount: 1,
            },
        ),
        milestone(
            SkillId::Farming,
            2,
            YieldBonus {
                item: "grain".into(),
                amount: 1,
            },
        ),
        milestone(
            SkillId::Farming,
            5,
            EffortReduction {
                action: "tend".into(),
                amount: 1,
            },
        ),
        milestone(
            SkillId::Construction,
            2,
            EffortReduction {
                action: "build".into(),
                amount: 1,
            },
        ),
        milestone(
            SkillId::Construction,
            5,
            RecipeUnlock {
                recipe_id: "workbench".into(),
            },
        ),
        milestone(
            SkillId::Smithing,
            2,
            Unlock {
                unlock_id: "furnace".into(),
            },
        ),
        milestone(
            SkillId::Smithing,
            5,
            Unlock {
                unlock_id: "iron_processing".into(),
            },
        ),
        milestone(
            SkillId::Crafting,
            2,
            EffortReduction {
                action: "craft".into(),
                amount: 1,
            },
        ),
        milestone(
            SkillId::Crafting,
            5,
            RecipeUnlock {
                recipe_id: "chest".into(),
            },
        ),
        milestone(
            SkillId::Cooking,
            2,
            RecipeUnlock {
                recipe_id: "bread".into(),
            },
        ),
        milestone(
            SkillId::Cooking,
            5,
            RecipeUnlock {
                recipe_id: "stew".into(),
            },
        ),
        milestone(
            SkillId::Exploration,
            2,
            Unlock {
                unlock_id: "map_markers".into(),
            },
        ),
        milestone(
            SkillId::Exploration,
            5,
            Unlock {
                unlock_id: "far_travel".into(),
            },
        ),
        milestone(
            SkillId::Combat,
            2,
            Unlock {
                unlock_id: "shield".into(),
            },
        ),
        milestone(
            SkillId::Combat,
            5,
            Unlock {
                unlock_id: "counterattack".into(),
            },
        ),
    ]
}

pub fn milestones_for(skill: SkillId) -> Vec<MilestoneDef> {
    milestone_registry()
        .into_iter()
        .filter(|m| m.skill == skill)
        .collect()
}

pub fn milestone_def(id: &str) -> Option<MilestoneDef> {
    milestone_registry().into_iter().find(|m| m.id == id)
}

fn expected_milestones(skill: SkillId, level: u8) -> BTreeSet<String> {
    milestones_for(skill)
        .into_iter()
        .filter(|m| m.level <= level)
        .map(|m| m.id)
        .collect()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SkillProgress {
    pub skill_id: SkillId,
    pub xp: u32,
    pub unlocked_milestones: BTreeSet<String>,
}

impl SkillProgress {
    pub fn new(skill_id: SkillId) -> Self {
        SkillProgress {
            skill_id,
            xp: 0,
            unlocked_milestones: BTreeSet::new(),
        }
    }

    pub fn level(&self) -> u8 {
        level_for_xp(self.xp)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum QuestScope {
    Player,
    Party,
    Settlement,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum RepeatPolicy {
    Once,
    Repeatable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ObjectiveDef {
    /// Authoritative event key observed by the quest system.
    pub event: String,
    pub id: String,
    pub required: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Reward {
    Xp { skill: SkillId, amount: u32 },
    Item { item_id: String, qty: u32 },
    Unlock { unlock_id: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuestDef {
    pub id: String,
    pub version: u16,
    pub prerequisites: Vec<String>,
    pub objectives: Vec<ObjectiveDef>,
    pub rewards: Vec<Reward>,
    pub scope: QuestScope,
    pub repeat_policy: RepeatPolicy,
    pub source: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuestProgress {
    pub quest_id: String,
    pub version: u16,
    pub accepted_at_revision: u64,
    pub objective_counters: BTreeMap<String, u32>,
    #[serde(default)]
    pub objective_requirements: BTreeMap<String, u32>,
    pub completed: bool,
    pub claimed: bool,
    pub claim_effect_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct XpGrant {
    pub skill: SkillId,
    pub xp: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuestEventGrant {
    pub quest_id: String,
    pub objective_id: String,
    pub amount: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EffectApplication {
    pub effect_id: String,
    #[serde(default)]
    pub xp: Vec<XpGrant>,
    #[serde(default)]
    pub quest_events: Vec<QuestEventGrant>,
}

impl EffectApplication {
    pub fn new(effect_id: impl Into<String>) -> Self {
        EffectApplication {
            effect_id: effect_id.into(),
            xp: Vec::new(),
            quest_events: Vec::new(),
        }
    }

    pub fn with_xp(mut self, skill: SkillId, xp: u32) -> Self {
        self.xp.push(XpGrant { skill, xp });
        self
    }

    pub fn with_quest_event(
        mut self,
        quest_id: impl Into<String>,
        objective_id: impl Into<String>,
        amount: u32,
    ) -> Self {
        self.quest_events.push(QuestEventGrant {
            quest_id: quest_id.into(),
            objective_id: objective_id.into(),
            amount,
        });
        self
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct EffectReceipt {
    pub effect_id: String,
    pub applied: bool,
    pub xp_granted: BTreeMap<SkillId, u32>,
    pub levels_after: BTreeMap<SkillId, u8>,
    pub milestones_unlocked: Vec<String>,
    pub objectives_progressed: BTreeMap<String, u32>,
    pub quests_completed: Vec<String>,
    pub revision: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuestClaim {
    pub quest_id: String,
    pub claim_effect_id: String,
    pub rewards: Vec<Reward>,
    pub levels_after: BTreeMap<SkillId, u8>,
    pub milestones_unlocked: Vec<String>,
    pub revision: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CharacterProgress {
    pub skills: BTreeMap<SkillId, SkillProgress>,
    pub active_quests: BTreeMap<String, QuestProgress>,
    pub completed_quests: BTreeSet<String>,
    pub applied_effects: BTreeSet<String>,
    pub unlocked: BTreeSet<String>,
    pub revision: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProgressError {
    InvalidEffectId,
    EmptyEffect,
    InvalidXp,
    InvalidAmount,
    Overflow,
    InvalidQuestDef(&'static str),
    PrerequisiteMissing(String),
    QuestAlreadyActive(String),
    QuestAlreadyCompleted(String),
    QuestNotActive(String),
    QuestAlreadyClaimed(String),
    QuestVersionMismatch,
    UnknownObjective(String),
    QuestIncomplete(String),
    UnsupportedRepeatPolicy,
    InvalidProgress(&'static str),
}

impl fmt::Display for ProgressError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ProgressError::InvalidEffectId => write!(f, "effect id is required"),
            ProgressError::EmptyEffect => write!(f, "effect must grant xp or quest progress"),
            ProgressError::InvalidXp => write!(f, "xp amount must be positive"),
            ProgressError::InvalidAmount => write!(f, "amount must be positive"),
            ProgressError::Overflow => write!(f, "integer overflow"),
            ProgressError::InvalidQuestDef(why) => write!(f, "invalid quest definition: {why}"),
            ProgressError::PrerequisiteMissing(id) => {
                write!(f, "quest prerequisite not completed: {id}")
            }
            ProgressError::QuestAlreadyActive(id) => write!(f, "quest already active: {id}"),
            ProgressError::QuestAlreadyCompleted(id) => {
                write!(f, "quest already completed: {id}")
            }
            ProgressError::QuestNotActive(id) => write!(f, "quest is not active: {id}"),
            ProgressError::QuestAlreadyClaimed(id) => write!(f, "quest already claimed: {id}"),
            ProgressError::QuestVersionMismatch => write!(f, "quest definition version mismatch"),
            ProgressError::UnknownObjective(id) => write!(f, "unknown quest objective: {id}"),
            ProgressError::QuestIncomplete(id) => write!(f, "quest objectives incomplete: {id}"),
            ProgressError::UnsupportedRepeatPolicy => {
                write!(f, "repeatable quests require explicit cycle ids and are unsupported")
            }
            ProgressError::InvalidProgress(why) => write!(f, "invalid progress: {why}"),
        }
    }
}

impl std::error::Error for ProgressError {}

fn validate_quest_def(def: &QuestDef) -> Result<(), ProgressError> {
    if def.id.trim().is_empty() || def.version == 0 {
        return Err(ProgressError::InvalidQuestDef(
            "id and version must be non-zero",
        ));
    }
    if def.objectives.is_empty() {
        return Err(ProgressError::InvalidQuestDef(
            "at least one objective is required",
        ));
    }
    let mut objective_ids = BTreeSet::new();
    for objective in &def.objectives {
        if objective.id.trim().is_empty()
            || objective.event.trim().is_empty()
            || objective.required == 0
        {
            return Err(ProgressError::InvalidQuestDef(
                "objective id, event and required count must be valid",
            ));
        }
        if !objective_ids.insert(objective.id.clone()) {
            return Err(ProgressError::InvalidQuestDef("duplicate objective id"));
        }
    }
    let mut prereqs = BTreeSet::new();
    for prereq in &def.prerequisites {
        if prereq.trim().is_empty() {
            return Err(ProgressError::InvalidQuestDef("empty prerequisite"));
        }
        if !prereqs.insert(prereq) {
            return Err(ProgressError::InvalidQuestDef("duplicate prerequisite"));
        }
    }
    for reward in &def.rewards {
        match reward {
            Reward::Xp { amount, .. } if *amount == 0 => {
                return Err(ProgressError::InvalidQuestDef("xp reward must be positive"));
            }
            Reward::Item { item_id, qty } if item_id.trim().is_empty() || *qty == 0 => {
                return Err(ProgressError::InvalidQuestDef(
                    "item reward id and quantity must be valid",
                ));
            }
            Reward::Unlock { unlock_id } if unlock_id.trim().is_empty() => {
                return Err(ProgressError::InvalidQuestDef("unlock id is required"));
            }
            _ => {}
        }
    }
    Ok(())
}

fn objective(event: &str, id: &str, required: u32) -> ObjectiveDef {
    ObjectiveDef {
        event: event.into(),
        id: id.into(),
        required,
    }
}

fn starter_quests() -> Vec<QuestDef> {
    use RepeatPolicy::Once;
    use QuestScope::Player;
    use Reward::*;
    vec![
        QuestDef {
            id: "welcome_to_the_frontier".into(),
            version: 1,
            prerequisites: vec![],
            objectives: vec![objective("move:resource", "reach_resource", 1)],
            rewards: vec![
                Unlock {
                    unlock_id: "guide:resource".into(),
                },
                Xp {
                    skill: SkillId::Exploration,
                    amount: 5,
                },
            ],
            scope: Player,
            repeat_policy: Once,
            source: "guide".into(),
        },
        QuestDef {
            id: "first_tools".into(),
            version: 1,
            prerequisites: vec!["welcome_to_the_frontier".into()],
            objectives: vec![
                objective("gather:wood", "wood", 3),
                objective("gather:stone", "stone", 3),
                objective("craft:tool", "stone_tool", 1),
            ],
            rewards: vec![
                Item {
                    item_id: "bread".into(),
                    qty: 1,
                },
                Xp {
                    skill: SkillId::Crafting,
                    amount: 3,
                },
            ],
            scope: Player,
            repeat_policy: Once,
            source: "guide".into(),
        },
        QuestDef {
            id: "a_place_to_rest".into(),
            version: 1,
            prerequisites: vec!["first_tools".into()],
            objectives: vec![
                objective("build:campfire", "campfire", 1),
                objective("build:hut", "shelter", 1),
            ],
            rewards: vec![
                Unlock {
                    unlock_id: "guide:rest".into(),
                },
                Xp {
                    skill: SkillId::Construction,
                    amount: 8,
                },
            ],
            scope: Player,
            repeat_policy: Once,
            source: "guide".into(),
        },
        QuestDef {
            id: "food_for_tomorrow".into(),
            version: 1,
            prerequisites: vec!["a_place_to_rest".into()],
            objectives: vec![
                objective("plant:seed", "plant", 1),
                objective("tend:crop", "tend", 1),
                objective("harvest:crop", "harvest", 1),
                objective("cook:bread", "bread", 1),
            ],
            rewards: vec![
                Item {
                    item_id: "bread".into(),
                    qty: 2,
                },
                Xp {
                    skill: SkillId::Cooking,
                    amount: 8,
                },
                Xp {
                    skill: SkillId::Farming,
                    amount: 5,
                },
            ],
            scope: Player,
            repeat_policy: Once,
            source: "guide".into(),
        },
        QuestDef {
            id: "a_workshop".into(),
            version: 1,
            prerequisites: vec!["food_for_tomorrow".into()],
            objectives: vec![
                objective("build:workbench", "workbench", 1),
                objective("craft:chest", "chest", 1),
                objective("repair:tool", "repair", 1),
            ],
            rewards: vec![
                Unlock {
                    unlock_id: "metal_processing".into(),
                },
                Xp {
                    skill: SkillId::Crafting,
                    amount: 10,
                },
            ],
            scope: Player,
            repeat_policy: Once,
            source: "guide".into(),
        },
        QuestDef {
            id: "beyond_the_shore".into(),
            version: 1,
            prerequisites: vec!["welcome_to_the_frontier".into()],
            objectives: vec![objective("travel", "discover", 1)],
            rewards: vec![
                Xp {
                    skill: SkillId::Exploration,
                    amount: 5,
                },
                Unlock {
                    unlock_id: "exploration:milestone".into(),
                },
            ],
            scope: Player,
            repeat_policy: Once,
            source: "guide".into(),
        },
        QuestDef {
            id: "neighbor_in_need".into(),
            version: 1,
            prerequisites: vec!["welcome_to_the_frontier".into()],
            objectives: vec![
                objective("offer", "post_listing", 1),
                objective("buy", "complete_trade", 1),
            ],
            rewards: vec![
                Unlock {
                    unlock_id: "trade:tutorial".into(),
                },
                Unlock {
                    unlock_id: "reputation:settlement".into(),
                },
            ],
            scope: Player,
            repeat_policy: Once,
            source: "board".into(),
        },
    ]
}

/// Canonical starter quest chain definitions.
pub fn quest_registry() -> Vec<QuestDef> {
    starter_quests()
}

pub fn quest_def(id: &str) -> Option<QuestDef> {
    quest_registry().into_iter().find(|q| q.id == id)
}

fn add_xp_internal(
    skills: &mut BTreeMap<SkillId, SkillProgress>,
    skill: SkillId,
    xp: u32,
    milestones_unlocked: &mut BTreeSet<String>,
) -> Result<(), ProgressError> {
    if xp == 0 {
        return Err(ProgressError::InvalidXp);
    }
    let progress = skills
        .get_mut(&skill)
        .ok_or(ProgressError::InvalidProgress("missing skill"))?;
    let new_xp = progress.xp.checked_add(xp).ok_or(ProgressError::Overflow)?;
    progress.xp = new_xp;
    let level = level_for_xp(new_xp);
    let expected = expected_milestones(skill, level);
    for id in expected.difference(&progress.unlocked_milestones) {
        milestones_unlocked.insert(id.clone());
    }
    progress.unlocked_milestones = expected;
    Ok(())
}

impl CharacterProgress {
    pub fn new() -> Self {
        let mut skills = BTreeMap::new();
        for skill in SKILL_IDS {
            skills.insert(skill, SkillProgress::new(skill));
        }
        CharacterProgress {
            skills,
            active_quests: BTreeMap::new(),
            completed_quests: BTreeSet::new(),
            applied_effects: BTreeSet::new(),
            unlocked: BTreeSet::new(),
            revision: 0,
        }
    }

    pub fn skill_level(&self, skill: SkillId) -> u8 {
        self.skills
            .get(&skill)
            .map(SkillProgress::level)
            .unwrap_or(1)
    }

    pub fn skill_xp(&self, skill: SkillId) -> u32 {
        self.skills.get(&skill).map(|s| s.xp).unwrap_or(0)
    }

    pub fn validate(&self) -> Result<(), ProgressError> {
        for skill in SKILL_IDS {
            let progress = self
                .skills
                .get(&skill)
                .ok_or(ProgressError::InvalidProgress("missing skill"))?;
            if progress.skill_id != skill {
                return Err(ProgressError::InvalidProgress("skill id mismatch"));
            }
            let expected = expected_milestones(skill, progress.level());
            if progress.unlocked_milestones != expected {
                return Err(ProgressError::InvalidProgress("milestone set mismatch"));
            }
        }
        if self.skills.len() != SKILL_IDS.len() {
            return Err(ProgressError::InvalidProgress("unexpected skill entry"));
        }
        for (quest_id, progress) in &self.active_quests {
            if progress.quest_id != *quest_id {
                return Err(ProgressError::InvalidProgress("quest key mismatch"));
            }
            if progress.claimed {
                return Err(ProgressError::InvalidProgress("claimed quest still active"));
            }
            if progress.completed
                != progress
                    .objective_requirements
                    .iter()
                    .all(|(id, required)| {
                        progress.objective_counters.get(id).copied().unwrap_or(0) >= *required
                    })
            {
                return Err(ProgressError::InvalidProgress(
                    "quest completion flag mismatch",
                ));
            }
            if progress.objective_counters.len() != progress.objective_requirements.len() {
                return Err(ProgressError::InvalidProgress("objective counter mismatch"));
            }
            if progress.objective_counters.iter().any(|(id, count)| {
                progress
                    .objective_requirements
                    .get(id)
                    .is_none_or(|required| count > required)
            }) {
                return Err(ProgressError::InvalidProgress(
                    "objective counter above requirement",
                ));
            }
            if progress.accepted_at_revision > self.revision {
                return Err(ProgressError::InvalidProgress("accept revision in future"));
            }
            if self.completed_quests.contains(quest_id) {
                return Err(ProgressError::InvalidProgress(
                    "quest both active and completed",
                ));
            }
        }
        if self
            .completed_quests
            .iter()
            .any(|id| id.trim().is_empty())
        {
            return Err(ProgressError::InvalidProgress("empty completed quest id"));
        }
        if self.applied_effects.iter().any(|id| id.trim().is_empty()) {
            return Err(ProgressError::InvalidProgress("empty applied effect id"));
        }
        Ok(())
    }

    fn build_effect_receipt(
        effect_id: &str,
        applied: bool,
        revision: u64,
        xp_granted: BTreeMap<SkillId, u32>,
        skills: &BTreeMap<SkillId, SkillProgress>,
        changed_skills: &BTreeSet<SkillId>,
        milestones_unlocked: BTreeSet<String>,
        objectives_progressed: BTreeMap<String, u32>,
        quests_completed: BTreeSet<String>,
    ) -> EffectReceipt {
        let levels_after = changed_skills
            .iter()
            .filter_map(|skill| {
                skills
                    .get(skill)
                    .map(|progress| (*skill, progress.level()))
            })
            .collect();
        EffectReceipt {
            effect_id: effect_id.to_string(),
            applied,
            xp_granted,
            levels_after,
            milestones_unlocked: milestones_unlocked.into_iter().collect(),
            objectives_progressed,
            quests_completed: quests_completed.into_iter().collect(),
            revision,
        }
    }

    /// Apply an authoritative effect exactly once. Duplicate effect ids are
    /// idempotent no-ops; invalid payloads roll back without mutating state.
    pub fn apply_effect(
        &mut self,
        effect: &EffectApplication,
    ) -> Result<EffectReceipt, ProgressError> {
        if effect.effect_id.trim().is_empty() {
            return Err(ProgressError::InvalidEffectId);
        }
        if self.applied_effects.contains(&effect.effect_id) {
            return Ok(EffectReceipt {
                effect_id: effect.effect_id.clone(),
                applied: false,
                revision: self.revision,
                ..Default::default()
            });
        }
        if effect.xp.is_empty() && effect.quest_events.is_empty() {
            return Err(ProgressError::EmptyEffect);
        }

        let mut aggregated_xp: BTreeMap<SkillId, u32> = BTreeMap::new();
        for grant in &effect.xp {
            if grant.xp == 0 {
                return Err(ProgressError::InvalidXp);
            }
            let entry = aggregated_xp.entry(grant.skill).or_insert(0);
            *entry = entry.checked_add(grant.xp).ok_or(ProgressError::Overflow)?;
        }
        let mut aggregated_events: BTreeMap<(String, String), u32> = BTreeMap::new();
        for grant in &effect.quest_events {
            if grant.amount == 0 {
                return Err(ProgressError::InvalidAmount);
            }
            if grant.objective_id.trim().is_empty() {
                return Err(ProgressError::UnknownObjective(grant.objective_id.clone()));
            }
            let key = (grant.quest_id.clone(), grant.objective_id.clone());
            let entry = aggregated_events.entry(key).or_insert(0);
            *entry = entry.checked_add(grant.amount).ok_or(ProgressError::Overflow)?;
        }

        let mut next = self.clone();
        let mut milestones_unlocked = BTreeSet::new();
        let mut changed_skills = BTreeSet::new();
        let mut xp_granted = BTreeMap::new();
        for (skill, xp) in &aggregated_xp {
            add_xp_internal(
                &mut next.skills,
                *skill,
                *xp,
                &mut milestones_unlocked,
            )?;
            changed_skills.insert(*skill);
            xp_granted.insert(*skill, *xp);
        }

        let mut objectives_progressed = BTreeMap::new();
        let mut quests_completed = BTreeSet::new();
        for ((quest_id, objective_id), amount) in &aggregated_events {
            let progress = next
                .active_quests
                .get_mut(quest_id)
                .ok_or_else(|| ProgressError::QuestNotActive(quest_id.clone()))?;
            if progress.claimed {
                return Err(ProgressError::QuestAlreadyClaimed(quest_id.clone()));
            }
            let required = progress
                .objective_requirements
                .get(objective_id)
                .copied()
                .ok_or_else(|| ProgressError::UnknownObjective(objective_id.clone()))?;
            let old = progress
                .objective_counters
                .get(objective_id)
                .copied()
                .unwrap_or(0);
            let new = old
                .checked_add(*amount)
                .ok_or(ProgressError::Overflow)?
                .min(required);
            progress.objective_counters.insert(objective_id.clone(), new);
            objectives_progressed.insert(format!("{quest_id}:{objective_id}"), new);
            let was_completed = progress.completed;
            let now_completed = progress
                .objective_requirements
                .iter()
                .all(|(id, req)| progress.objective_counters.get(id).copied().unwrap_or(0) >= *req);
            progress.completed = now_completed;
            if now_completed && !was_completed {
                quests_completed.insert(quest_id.clone());
            }
        }

        next.applied_effects.insert(effect.effect_id.clone());
        next.revision = self.revision.checked_add(1).ok_or(ProgressError::Overflow)?;
        next.validate()?;
        let revision = next.revision;
        *self = next;
        Ok(Self::build_effect_receipt(
            &effect.effect_id,
            true,
            revision,
            xp_granted,
            &self.skills,
            &changed_skills,
            milestones_unlocked,
            objectives_progressed,
            quests_completed,
        ))
    }

    /// Convenience wrapper awarding XP through an effect id.
    pub fn award_xp(
        &mut self,
        effect_id: &str,
        skill: SkillId,
        xp: u32,
    ) -> Result<EffectReceipt, ProgressError> {
        self.apply_effect(&EffectApplication::new(effect_id).with_xp(skill, xp))
    }

    /// Convenience wrapper advancing one quest objective through an effect id.
    pub fn advance_quest(
        &mut self,
        effect_id: &str,
        quest_id: &str,
        objective_id: &str,
        amount: u32,
    ) -> Result<EffectReceipt, ProgressError> {
        self.apply_effect(
            &EffectApplication::new(effect_id)
                .with_quest_event(quest_id, objective_id, amount),
        )
    }

    pub fn accept_quest(&mut self, def: &QuestDef) -> Result<(), ProgressError> {
        validate_quest_def(def)?;
        if def.repeat_policy == RepeatPolicy::Repeatable {
            return Err(ProgressError::UnsupportedRepeatPolicy);
        }
        if self.active_quests.contains_key(&def.id) {
            return Err(ProgressError::QuestAlreadyActive(def.id.clone()));
        }
        if self.completed_quests.contains(&def.id) {
            return Err(ProgressError::QuestAlreadyCompleted(def.id.clone()));
        }
        for prereq in &def.prerequisites {
            if !self.completed_quests.contains(prereq) {
                return Err(ProgressError::PrerequisiteMissing(prereq.clone()));
            }
        }
        let mut next = self.clone();
        let revision = self.revision.checked_add(1).ok_or(ProgressError::Overflow)?;
        let mut objective_counters = BTreeMap::new();
        let mut objective_requirements = BTreeMap::new();
        for objective in &def.objectives {
            objective_counters.insert(objective.id.clone(), 0);
            objective_requirements.insert(objective.id.clone(), objective.required);
        }
        next.active_quests.insert(
            def.id.clone(),
            QuestProgress {
                quest_id: def.id.clone(),
                version: def.version,
                accepted_at_revision: revision,
                objective_counters,
                objective_requirements,
                completed: false,
                claimed: false,
                claim_effect_id: None,
            },
        );
        next.revision = revision;
        next.validate()?;
        *self = next;
        Ok(())
    }

    pub fn claim_quest(&mut self, def: &QuestDef) -> Result<QuestClaim, ProgressError> {
        validate_quest_def(def)?;
        let progress = self
            .active_quests
            .get(&def.id)
            .ok_or_else(|| {
                if self.completed_quests.contains(&def.id) {
                    ProgressError::QuestAlreadyClaimed(def.id.clone())
                } else {
                    ProgressError::QuestNotActive(def.id.clone())
                }
            })?;
        if progress.claimed {
            return Err(ProgressError::QuestAlreadyClaimed(def.id.clone()));
        }
        if progress.version != def.version {
            return Err(ProgressError::QuestVersionMismatch);
        }
        let def_requirements: BTreeMap<String, u32> = def
            .objectives
            .iter()
            .map(|o| (o.id.clone(), o.required))
            .collect();
        if def_requirements != progress.objective_requirements {
            return Err(ProgressError::QuestVersionMismatch);
        }
        for (id, required) in &def_requirements {
            let current = progress
                .objective_counters
                .get(id)
                .copied()
                .unwrap_or(0);
            if current < *required {
                return Err(ProgressError::QuestIncomplete(def.id.clone()));
            }
        }

        let mut next = self.clone();
        let claim_effect_id = format!("quest:{}:v{}:claim", def.id, def.version);
        let mut milestones_unlocked = BTreeSet::new();
        let mut changed_skills = BTreeSet::new();
        let mut levels_after = BTreeMap::new();
        for reward in &def.rewards {
            match reward {
                Reward::Xp { skill, amount } => {
                    add_xp_internal(
                        &mut next.skills,
                        *skill,
                        *amount,
                        &mut milestones_unlocked,
                    )?;
                    changed_skills.insert(*skill);
                }
                Reward::Item { .. } => {}
                Reward::Unlock { unlock_id } => {
                    next.unlocked.insert(unlock_id.clone());
                }
            }
        }
        for skill in &changed_skills {
            if let Some(progress) = next.skills.get(skill) {
                levels_after.insert(*skill, progress.level());
            }
        }
        let _ = next
            .active_quests
            .remove(&def.id)
            .ok_or_else(|| ProgressError::QuestNotActive(def.id.clone()))?;
        next.completed_quests.insert(def.id.clone());
        next.applied_effects.insert(claim_effect_id.clone());
        next.revision = self.revision.checked_add(1).ok_or(ProgressError::Overflow)?;
        next.validate()?;
        let revision = next.revision;
        *self = next;
        Ok(QuestClaim {
            quest_id: def.id.clone(),
            claim_effect_id,
            rewards: def.rewards.clone(),
            levels_after,
            milestones_unlocked: milestones_unlocked.into_iter().collect(),
            revision,
        })
    }

    /// Milestones currently unlocked across all skills, in registry order.
    pub fn unlocked_milestones(&self) -> Vec<MilestoneDef> {
        milestone_registry()
            .into_iter()
            .filter(|milestone| {
                self.skills
                    .get(&milestone.skill)
                    .map(|progress| progress.level() >= milestone.level)
                    .unwrap_or(false)
            })
            .collect()
    }

    /// Deterministic unlock check: quest unlocks plus milestone recipe/unlock
    /// perks at the current skill level.
    pub fn has_unlock(&self, unlock_id: &str) -> bool {
        if self.unlocked.contains(unlock_id) {
            return true;
        }
        self.unlocked_milestones().iter().any(|milestone| {
            match &milestone.perk {
                Perk::RecipeUnlock { recipe_id } => recipe_id == unlock_id,
                Perk::Unlock { unlock_id: id } => id == unlock_id,
                Perk::YieldBonus { .. } => false,
                Perk::EffortReduction { .. } => false,
            }
        })
    }

    pub fn recipe_unlocked(&self, recipe_id: &str) -> bool {
        if self.unlocked.contains(recipe_id) {
            return true;
        }
        self.unlocked_milestones().iter().any(|milestone| {
            matches!(
                &milestone.perk,
                Perk::RecipeUnlock { recipe_id: id } if id == recipe_id
            )
        })
    }

    /// Sum of unlocked YieldBonus milestone perks for one item id.
    pub fn yield_bonus(&self, item: &str) -> u32 {
        let mut bonus = 0u32;
        for milestone in self.unlocked_milestones() {
            if let Perk::YieldBonus {
                item: perk_item,
                amount,
            } = &milestone.perk
            {
                if perk_item == item {
                    bonus = bonus.saturating_add(*amount);
                }
            }
        }
        bonus
    }

    /// Effort cost after unlocked milestone reductions, never below 1.
    pub fn effective_effort_cost(&self, base_cost: u8, action: &str) -> u8 {
        let mut reduction = 0u8;
        for milestone in self.unlocked_milestones() {
            if let Perk::EffortReduction {
                action: perk_action,
                amount,
            } = milestone.perk
            {
                if perk_action == action {
                    reduction = reduction.saturating_add(amount);
                }
            }
        }
        base_cost.saturating_sub(reduction).max(1)
    }
}

impl Default for CharacterProgress {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn demo_quest() -> QuestDef {
        QuestDef {
            id: "demo".into(),
            version: 1,
            prerequisites: vec![],
            objectives: vec![
                ObjectiveDef {
                    event: "gather:wood".into(),
                    id: "wood".into(),
                    required: 2,
                },
                ObjectiveDef {
                    event: "craft:plank".into(),
                    id: "plank".into(),
                    required: 1,
                },
            ],
            rewards: vec![
                Reward::Xp {
                    skill: SkillId::Mining,
                    amount: 30,
                },
                Reward::Item {
                    item_id: "bread".into(),
                    qty: 1,
                },
                Reward::Unlock {
                    unlock_id: "demo_unlock".into(),
                },
            ],
            scope: QuestScope::Player,
            repeat_policy: RepeatPolicy::Once,
            source: "test".into(),
        }
    }

    #[test]
    fn level_threshold_boundaries() {
        assert_eq!(level_for_xp(0), 1);
        assert_eq!(level_for_xp(29), 1);
        assert_eq!(level_for_xp(30), 2);
        assert_eq!(level_for_xp(79), 2);
        assert_eq!(level_for_xp(80), 3);
        assert_eq!(level_for_xp(160), 4);
        assert_eq!(level_for_xp(280), 5);
        assert_eq!(level_for_xp(450), 6);
        assert_eq!(level_for_xp(700), 7);
        assert_eq!(level_for_xp(1000), 8);
        assert_eq!(level_for_xp(1400), 9);
        assert_eq!(level_for_xp(1899), 9);
        assert_eq!(level_for_xp(1900), 10);
        assert_eq!(level_for_xp(u32::MAX), 10);

        assert_eq!(xp_for_level(0), None);
        assert_eq!(xp_for_level(1), Some(0));
        assert_eq!(xp_for_level(2), Some(30));
        assert_eq!(xp_for_level(10), Some(1900));
        assert_eq!(xp_for_level(11), None);

        assert_eq!(xp_to_next_level(0), Some(30));
        assert_eq!(xp_to_next_level(29), Some(1));
        assert_eq!(xp_to_next_level(30), Some(50));
        assert_eq!(xp_to_next_level(1899), Some(1));
        assert_eq!(xp_to_next_level(1900), None);
    }

    #[test]
    fn milestone_registry_is_fixed_and_deterministic() {
        let registry = milestone_registry();
        assert_eq!(registry, milestone_registry());
        assert!(!registry.is_empty());
        let mut ids = BTreeSet::new();
        for skill in SKILL_IDS {
            let list = milestones_for(skill);
            assert!(!list.is_empty(), "no milestones for {skill:?}");
            for milestone in list {
                assert_eq!(milestone.skill, skill);
                assert!(milestone.level >= 2 && milestone.level <= MAX_LEVEL);
                assert!(ids.insert(milestone.id.clone()));
                assert_eq!(milestone_def(&milestone.id), Some(milestone));
            }
        }
        assert_eq!(ids.len(), registry.len());
    }

    #[test]
    fn new_character_has_all_skills_at_level_one() {
        let progress = CharacterProgress::new();
        assert_eq!(progress.validate(), Ok(()));
        for skill in SKILL_IDS {
            assert_eq!(progress.skill_level(skill), 1);
            assert_eq!(progress.skill_xp(skill), 0);
            assert!(progress.skills[&skill].unlocked_milestones.is_empty());
        }
        assert!(progress.unlocked_milestones().is_empty());
        assert_eq!(progress.effective_effort_cost(4, "gather"), 4);
    }

    #[test]
    fn xp_is_awarded_only_from_effect_ids_and_is_idempotent() {
        let mut progress = CharacterProgress::new();
        let receipt = progress
            .award_xp("effect-1", SkillId::Woodcutting, 30)
            .unwrap();
        assert!(receipt.applied);
        assert_eq!(receipt.revision, 1);
        assert_eq!(progress.skill_xp(SkillId::Woodcutting), 30);
        assert_eq!(progress.skill_level(SkillId::Woodcutting), 2);
        assert_eq!(receipt.levels_after.get(&SkillId::Woodcutting), Some(&2));
        assert_eq!(
            progress.skills[&SkillId::Woodcutting].unlocked_milestones,
            BTreeSet::from(["woodcutting:2".to_string()])
        );
        assert_eq!(receipt.milestones_unlocked, vec!["woodcutting:2".to_string()]);

        let snapshot = progress.clone();
        let duplicate = progress
            .award_xp("effect-1", SkillId::Woodcutting, 30)
            .unwrap();
        assert!(!duplicate.applied);
        assert_eq!(duplicate.revision, snapshot.revision);
        assert!(duplicate.xp_granted.is_empty());
        assert_eq!(progress, snapshot);

        // Empty effect id and zero XP are rejected without mutation.
        assert_eq!(
            progress
                .award_xp("   ", SkillId::Mining, 10)
                .unwrap_err(),
            ProgressError::InvalidEffectId
        );
        assert_eq!(
            progress
                .award_xp("effect-2", SkillId::Mining, 0)
                .unwrap_err(),
            ProgressError::InvalidXp
        );
        assert_eq!(
            progress
                .apply_effect(&EffectApplication::new("effect-empty"))
                .unwrap_err(),
            ProgressError::EmptyEffect
        );
        assert_eq!(progress, snapshot);

        // Overflow in XP addition or aggregation rolls back.
        progress.skills.get_mut(&SkillId::Mining).unwrap().xp = u32::MAX - 1;
        let snap2 = progress.clone();
        assert_eq!(
            progress
                .apply_effect(
                    &EffectApplication::new("effect-overflow")
                        .with_xp(SkillId::Mining, 1)
                        .with_xp(SkillId::Mining, 1)
                )
                .unwrap_err(),
            ProgressError::Overflow
        );
        assert_eq!(progress, snap2);
    }

    #[test]
    fn combined_effect_is_atomic_and_rolls_back_on_invalid_quest_event() {
        let mut progress = CharacterProgress::new();
        let snapshot = progress.clone();
        let err = progress
            .apply_effect(
                &EffectApplication::new("effect-bad")
                    .with_xp(SkillId::Mining, 30)
                    .with_quest_event("missing-quest", "wood", 1),
            )
            .unwrap_err();
        assert_eq!(err, ProgressError::QuestNotActive("missing-quest".into()));
        assert_eq!(progress, snapshot);
        assert!(!progress.applied_effects.contains("effect-bad"));
        assert_eq!(progress.skill_xp(SkillId::Mining), 0);

        // A failed event must not consume the effect id; retry after accepting works.
        progress.accept_quest(&demo_quest()).unwrap();
        let receipt = progress
            .apply_effect(
                &EffectApplication::new("effect-bad")
                    .with_xp(SkillId::Mining, 30)
                    .with_quest_event("demo", "wood", 1),
            )
            .unwrap();
        assert!(receipt.applied);
        assert_eq!(progress.skill_xp(SkillId::Mining), 30);
    }

    #[test]
    fn perks_and_unlocks_are_deterministic() {
        let mut progress = CharacterProgress::new();
        // Yield bonus flips on exactly at level 2.
        assert!(progress
            .unlocked_milestones()
            .iter()
            .all(|m| m.skill != SkillId::Woodcutting || m.level > 2));
        progress
            .award_xp("wc-30", SkillId::Woodcutting, 30)
            .unwrap();
        assert!(progress
            .unlocked_milestones()
            .iter()
            .any(|m| m.id == "woodcutting:2"));
        assert_eq!(progress.effective_effort_cost(4, "gather"), 4);

        // Level 5 unlocks effort reduction; cost floor is 1.
        progress
            .award_xp("wc-250", SkillId::Woodcutting, 250)
            .unwrap();
        assert_eq!(progress.skill_level(SkillId::Woodcutting), 5);
        assert_eq!(progress.effective_effort_cost(4, "gather"), 3);
        assert_eq!(progress.effective_effort_cost(1, "gather"), 1);
        assert_eq!(progress.effective_effort_cost(4, "mining"), 4);

        // Construction level 5 unlocks the workbench recipe.
        let mut p2 = CharacterProgress::new();
        assert!(!p2.recipe_unlocked("workbench"));
        p2.award_xp("build-1", SkillId::Construction, 30).unwrap();
        assert_eq!(p2.effective_effort_cost(8, "build"), 7);
        assert!(!p2.recipe_unlocked("workbench"));
        p2.award_xp("build-2", SkillId::Construction, 250).unwrap();
        assert_eq!(p2.skill_level(SkillId::Construction), 5);
        assert!(p2.recipe_unlocked("workbench"));
        assert!(p2.has_unlock("workbench"));
        assert!(p2.has_unlock("furnace") == false);
    }

    #[test]
    fn quest_accept_advance_claim_is_atomic_and_once() {
        let def = demo_quest();
        let mut progress = CharacterProgress::new();

        // Claim before accept fails unchanged.
        let snapshot = progress.clone();
        assert_eq!(
            progress.claim_quest(&def).unwrap_err(),
            ProgressError::QuestNotActive("demo".into())
        );
        assert_eq!(progress, snapshot);

        progress.accept_quest(&def).unwrap();
        assert!(progress.active_quests.contains_key("demo"));
        let snap = progress.clone();
        assert_eq!(
            progress.accept_quest(&def).unwrap_err(),
            ProgressError::QuestAlreadyActive("demo".into())
        );
        assert_eq!(progress, snap);
        assert_eq!(
            progress.claim_quest(&def).unwrap_err(),
            ProgressError::QuestIncomplete("demo".into())
        );
        assert_eq!(progress, snap);

        // Counter clamps to the required amount and effect id dedups.
        let r1 = progress
            .advance_quest("ev-wood", "demo", "wood", 5)
            .unwrap();
        assert_eq!(
            r1.objectives_progressed.get("demo:wood"),
            Some(&2)
        );
        assert_eq!(progress.active_quests["demo"].objective_counters["wood"], 2);
        assert!(!progress.active_quests["demo"].completed);
        let snap = progress.clone();
        let dup = progress
            .advance_quest("ev-wood", "demo", "wood", 5)
            .unwrap();
        assert!(!dup.applied);
        assert_eq!(progress, snap);

        assert_eq!(
            progress
                .advance_quest("ev-bad", "demo", "missing", 1)
                .unwrap_err(),
            ProgressError::UnknownObjective("missing".into())
        );
        assert_eq!(progress, snap);

        let r2 = progress
            .advance_quest("ev-plank", "demo", "plank", 1)
            .unwrap();
        assert_eq!(r2.quests_completed, vec!["demo".to_string()]);
        assert!(progress.active_quests["demo"].completed);

        let before_claim = progress.revision;
        let claim = progress.claim_quest(&def).unwrap();
        assert_eq!(claim.quest_id, "demo");
        assert_eq!(claim.claim_effect_id, "quest:demo:v1:claim");
        assert_eq!(claim.rewards, def.rewards);
        assert_eq!(claim.revision, before_claim + 1);
        assert!(progress.completed_quests.contains("demo"));
        assert!(!progress.active_quests.contains_key("demo"));
        assert!(progress.applied_effects.contains("quest:demo:v1:claim"));
        assert_eq!(progress.skill_xp(SkillId::Mining), 30);
        assert_eq!(progress.skill_level(SkillId::Mining), 2);
        assert_eq!(claim.levels_after.get(&SkillId::Mining), Some(&2));
        assert!(progress.has_unlock("demo_unlock"));
        assert_eq!(progress.validate(), Ok(()));

        // Claiming again is rejected and changes nothing.
        let snapshot = progress.clone();
        assert_eq!(
            progress.claim_quest(&def).unwrap_err(),
            ProgressError::QuestAlreadyClaimed("demo".into())
        );
        assert_eq!(progress, snapshot);
        assert_eq!(
            progress.accept_quest(&def).unwrap_err(),
            ProgressError::QuestAlreadyCompleted("demo".into())
        );
        assert_eq!(progress, snapshot);
    }

    #[test]
    fn prerequisites_and_repeat_policy_are_enforced() {
        let mut progress = CharacterProgress::new();
        let mut def = demo_quest();
        def.prerequisites = vec!["other".into()];
        let snapshot = progress.clone();
        assert_eq!(
            progress.accept_quest(&def).unwrap_err(),
            ProgressError::PrerequisiteMissing("other".into())
        );
        assert_eq!(progress, snapshot);

        let mut repeat = demo_quest();
        repeat.id = "repeatable".into();
        repeat.repeat_policy = RepeatPolicy::Repeatable;
        assert_eq!(
            progress.accept_quest(&repeat).unwrap_err(),
            ProgressError::UnsupportedRepeatPolicy
        );
        assert_eq!(progress, snapshot);

        // Invalid definitions are rejected before touching state.
        let mut bad = demo_quest();
        bad.objectives.clear();
        assert!(matches!(
            progress.accept_quest(&bad).unwrap_err(),
            ProgressError::InvalidQuestDef(_)
        ));
        assert_eq!(progress, snapshot);

        // A completed prerequisite allows acceptance.
        progress.accept_quest(&demo_quest()).unwrap();
        progress
            .advance_quest("e1", "demo", "wood", 2)
            .unwrap();
        progress
            .advance_quest("e2", "demo", "plank", 1)
            .unwrap();
        progress.claim_quest(&demo_quest()).unwrap();
        let dependent = QuestDef {
            id: "next".into(),
            version: 1,
            prerequisites: vec!["demo".into()],
            objectives: vec![ObjectiveDef {
                event: "step".into(),
                id: "step".into(),
                required: 1,
            }],
            rewards: vec![],
            scope: QuestScope::Player,
            repeat_policy: RepeatPolicy::Once,
            source: "test".into(),
        };
        progress.accept_quest(&dependent).unwrap();
        assert!(progress.active_quests.contains_key("next"));
    }

    #[test]
    fn starter_quest_registry_is_valid_and_connected() {
        let registry = quest_registry();
        assert_eq!(registry, quest_registry());
        assert_eq!(registry.len(), 7);
        let mut ids = BTreeSet::new();
        for def in &registry {
            assert!(validate_quest_def(def).is_ok(), "invalid quest {}", def.id);
            assert!(ids.insert(def.id.clone()));
            assert_eq!(quest_def(&def.id), Some(def.clone()));
        }
        for def in &registry {
            for prereq in &def.prerequisites {
                assert!(ids.contains(prereq), "dangling prerequisite {prereq}");
            }
            for objective in &def.objectives {
                assert!(!objective.event.is_empty());
                assert!(objective.required > 0);
            }
        }
    }

    #[test]
    fn validation_catches_tampered_milestones_and_serialization_roundtrips() {
        let mut progress = CharacterProgress::new();
        progress
            .award_xp("e1", SkillId::Cooking, 30)
            .unwrap();
        let json = serde_json::to_string(&progress).unwrap();
        let back: CharacterProgress = serde_json::from_str(&json).unwrap();
        assert_eq!(progress, back);
        assert_eq!(back.validate(), Ok(()));

        let mut bad = progress.clone();
        bad.skills
            .get_mut(&SkillId::Cooking)
            .unwrap()
            .unlocked_milestones
            .clear();
        assert!(bad.validate().is_err());
    }
}
