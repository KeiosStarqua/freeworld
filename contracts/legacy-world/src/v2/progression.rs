//! P11 progression, seasons and community goals.
//!
//! Wired into rules/v2/mod.rs by P16, including the P08 `refund_community`
//! helper; uncompiled/unrun in this environment. The frozen
//! `docs/protocol-v2.md` fixture version 1 packet schema is unchanged. XP and
//! asset rewards only come from applied commands and P08 typed receipts; no
//! client clock, XP, level or ambient randomness is accepted. Rust tests are
//! embedded below but were not compiled or run in this environment.

use super::codec::{canonical_value_string, sha256_hex};
use super::economy::{
    Account, EconomyError, EconomyState, OperatorTick, RewardGrant, RewardSource, SourceReceipt,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, VecDeque};

pub const PROGRESSION_FORMAT_VERSION: u32 = 1;
pub const CONTENT_SCHEMA: &str = "freeworld.progression.content.v1";
pub const MAX_CONTENT_BYTES: usize = 65_536;
pub const MAX_LEVEL: u32 = 10;
pub const MAX_XP: i64 = 2_250;
pub const MAX_TEXT_CHARS: usize = 120;
pub const MAX_QUESTS: usize = 12;
pub const MAX_STEPS: usize = 5;

pub const EXTERNAL_EFFECT_TYPES: [&str; 7] = [
    "landmark_discover",
    "building_complete",
    "crop_cycle",
    "expedition_complete",
    "story_grant",
    "gather",
    "craft",
];
pub const INTERNAL_EFFECT_TYPES: [&str; 4] = [
    "project_stage",
    "quest_complete",
    "community_contribute",
    "season_objective",
];
pub const ALL_EFFECT_TYPES: [&str; 11] = [
    "landmark_discover",
    "building_complete",
    "crop_cycle",
    "expedition_complete",
    "story_grant",
    "gather",
    "craft",
    "project_stage",
    "quest_complete",
    "community_contribute",
    "season_objective",
];
pub const P08_ASSETS: [&str; 13] = [
    "wood", "fiber", "stone", "seed", "grain", "crystal", "water", "plank", "cloth",
    "lantern", "bread", "axe", "pick",
];
pub const P08_BUILDINGS: [&str; 11] = [
    "hut", "hall", "farm", "grove", "bridge", "portal", "beacon", "fence", "path", "mill", "tent",
];
pub const P08_RECIPES: [&str; 6] = ["axe", "plank", "cloth", "lantern", "bread", "pick"];
pub const STORY_IDS: [&str; 4] = [
    "story.thornmere",
    "story.tidewash",
    "story.emberkiln",
    "story.emberkiln.guardian",
];
pub const UNLOCK_KINDS: [&str; 3] = ["recipe", "decoration", "exploration"];
pub const QUEST_KINDS: [&str; 9] = [
    "first_session",
    "explorer",
    "builder",
    "cultivator",
    "coop",
    "peaceful",
    "restoration",
    "expedition",
    "community",
];
pub const REDUCERS: [&str; 2] = ["count", "distinct"];
pub const RECOVERIES: [&str; 3] = ["resume", "retry_safe", "rejoin"];
pub const REWARD_SOURCES: [&str; 4] = ["loot", "quest", "community", "season"];

pub const PROGRESSION_STATE_FIELDS: &[&str] = &[
    "version",
    "profile_id",
    "content_version",
    "mode",
    "season_index",
    "base_season_id",
    "season_id",
    "season_objectives",
    "archived_seasons",
    "players",
    "used_receipts",
    "crop_cycles",
    "projects",
    "contributions",
    "reward_claims",
    "epoch",
];

pub fn progression_snapshot_fields() -> Vec<&'static str> {
    PROGRESSION_STATE_FIELDS.to_vec()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProgressionError {
    BadContent,
    ContentTooLarge,
    QuestCycle,
    MissingQuestMigration(&'static str),
    BadProfile,
    BadLevel,
    BadXp,
    XpOverflow,
    BadEffect(&'static str),
    EffectNotApplied,
    ReceiptReused,
    BadActor,
    BadMode,
    BadTrigger(&'static str),
    ObjectivesIncomplete,
    StewardedUnsupported,
    StaleEpoch,
    UnknownProject,
    UnknownStage,
    StageCancelled,
    StageComplete,
    StageIncomplete,
    WrongGroup,
    UnknownTargetItem,
    BadContribution(&'static str),
    UnknownReward,
    RewardMismatch(&'static str),
    RewardAlreadyClaimed,
    BadReceipt(&'static str),
    BadSnapshot(&'static str),
    BadJournal(&'static str),
    NoStoryAccess,
    Economy(EconomyError),
}

impl ProgressionError {
    pub fn code(&self) -> &'static str {
        match self {
            ProgressionError::BadContent => "BAD_CONTENT",
            ProgressionError::ContentTooLarge => "BAD_CONTENT",
            ProgressionError::QuestCycle => "QUEST_CYCLE",
            ProgressionError::MissingQuestMigration(_) => "MISSING_QUEST_MIGRATION",
            ProgressionError::BadProfile => "BAD_PROFILE",
            ProgressionError::BadLevel => "BAD_LEVEL",
            ProgressionError::BadXp => "BAD_XP",
            ProgressionError::XpOverflow => "XP_OVERFLOW",
            ProgressionError::BadEffect(_) => "BAD_EFFECT",
            ProgressionError::EffectNotApplied => "EFFECT_NOT_APPLIED",
            ProgressionError::ReceiptReused => "RECEIPT_REUSED",
            ProgressionError::BadActor => "BAD_ACTOR",
            ProgressionError::BadMode => "BAD_MODE",
            ProgressionError::BadTrigger(_) => "BAD_TRIGGER",
            ProgressionError::ObjectivesIncomplete => "OBJECTIVES_INCOMPLETE",
            ProgressionError::StewardedUnsupported => "STEWARDED_UNSUPPORTED",
            ProgressionError::StaleEpoch => "STALE_EPOCH",
            ProgressionError::UnknownProject => "UNKNOWN_PROJECT",
            ProgressionError::UnknownStage => "UNKNOWN_STAGE",
            ProgressionError::StageCancelled => "STAGE_CANCELLED",
            ProgressionError::StageComplete => "STAGE_COMPLETE",
            ProgressionError::StageIncomplete => "STAGE_INCOMPLETE",
            ProgressionError::WrongGroup => "WRONG_GROUP",
            ProgressionError::UnknownTargetItem => "UNKNOWN_TARGET_ITEM",
            ProgressionError::BadContribution(_) => "BAD_CONTRIBUTION",
            ProgressionError::UnknownReward => "UNKNOWN_REWARD",
            ProgressionError::RewardMismatch(_) => "REWARD_MISMATCH",
            ProgressionError::RewardAlreadyClaimed => "REWARD_ALREADY_CLAIMED",
            ProgressionError::BadReceipt(_) => "BAD_RECEIPT",
            ProgressionError::BadSnapshot(_) => "BAD_SNAPSHOT",
            ProgressionError::BadJournal(_) => "BAD_JOURNAL",
            ProgressionError::NoStoryAccess => "NO_STORY_ACCESS",
            ProgressionError::Economy(err) => err.code(),
        }
    }
}

impl From<EconomyError> for ProgressionError {
    fn from(err: EconomyError) -> Self {
        ProgressionError::Economy(err)
    }
}

// ---- content model ------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct XpRule {
    pub id: String,
    pub event: String,
    pub amount: i64,
    pub cap_scope: String,
    pub cap: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Unlock {
    pub level: u32,
    pub kind: String,
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Target {
    pub kind: String,
    pub reference: String,
    pub count: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StartCondition {
    pub kind: String,
    pub quest: Option<String>,
    pub quests: Vec<String>,
    pub story: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StepDef {
    pub id: String,
    pub target: Target,
    pub progress_reducer: String,
    pub completion_receipt: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QuestDef {
    pub id: String,
    pub kind: String,
    pub optional: bool,
    pub ending: bool,
    pub prerequisites: Vec<String>,
    pub start: StartCondition,
    pub target: Target,
    pub progress_reducer: String,
    pub completion_receipt: String,
    pub title_key: String,
    pub summary_key: String,
    pub title: String,
    pub summary: String,
    pub recovery: String,
    pub reward_id: String,
    pub steps: Vec<StepDef>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StageDef {
    pub id: String,
    pub targets: Vec<(String, i64)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectDef {
    pub id: String,
    pub quest_id: String,
    pub title: String,
    pub summary: String,
    pub stages: Vec<StageDef>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RewardDef {
    pub id: String,
    pub source: RewardSource,
    pub asset: String,
    pub amount: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ObjectiveDef {
    pub id: String,
    pub event: String,
    pub detail: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SeasonDef {
    pub id: String,
    pub objectives_required: usize,
    pub objectives: Vec<ObjectiveDef>,
    pub open_transition: String,
    pub stewarded_transition: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Caps {
    pub landmarks: i64,
    pub building_types: i64,
    pub crop_projects: i64,
    pub crop_cycles_per_project: i64,
    pub coop_stages: i64,
    pub quests: i64,
    pub expedition_runs: i64,
    pub story_grants: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Migration {
    pub from: String,
    pub to: String,
}

#[derive(Clone, Debug)]
pub struct Content {
    pub content_version: String,
    pub xp_rules: Vec<XpRule>,
    pub rule_by_event: BTreeMap<String, XpRule>,
    pub unlocks: Vec<Unlock>,
    pub landmarks: BTreeSet<String>,
    pub expeditions: BTreeSet<String>,
    pub caps: Caps,
    pub season: SeasonDef,
    pub projects: Vec<ProjectDef>,
    pub rewards: BTreeMap<String, RewardDef>,
    pub quests: Vec<QuestDef>,
    pub migrations: Vec<Migration>,
}

fn is_obj(v: &Value) -> bool {
    v.is_object()
}

fn exact_keys(v: &Value, keys: &[&str], label: &str) -> Result<(), ProgressionError> {
    let obj = v.as_object().ok_or(ProgressionError::BadContent)?;
    if obj.len() != keys.len() {
        return Err(ProgressionError::BadContent);
    }
    for key in keys {
        if !obj.contains_key(*key) {
            return Err(ProgressionError::BadContent);
        }
    }
    let _ = label;
    Ok(())
}

fn as_str<'a>(v: &'a Value, _label: &str) -> Result<&'a str, ProgressionError> {
    v.as_str().ok_or(ProgressionError::BadContent)
}

fn as_int(v: &Value, min: i64, max: i64, _label: &str) -> Result<i64, ProgressionError> {
    let n = v.as_i64().ok_or(ProgressionError::BadContent)?;
    if n < min || n > max {
        return Err(ProgressionError::BadContent);
    }
    Ok(n)
}

fn as_bool(v: &Value, _label: &str) -> Result<bool, ProgressionError> {
    v.as_bool().ok_or(ProgressionError::BadContent)
}

fn as_array<'a>(v: &'a Value, min: usize, max: usize, _label: &str) -> Result<&'a Vec<Value>, ProgressionError> {
    let arr = v.as_array().ok_or(ProgressionError::BadContent)?;
    if arr.len() < min || arr.len() > max {
        return Err(ProgressionError::BadContent);
    }
    Ok(arr)
}

fn ascii_text(v: &Value, max: usize, _label: &str) -> Result<String, ProgressionError> {
    let s = as_str(v, "")?;
    if s.is_empty() || s.chars().count() > max || !s.chars().all(|c| (c as u32) >= 0x20 && (c as u32) <= 0x7e) {
        return Err(ProgressionError::BadContent);
    }
    Ok(s.to_string())
}

fn pattern(v: &Value, pred: fn(&str) -> bool, _label: &str) -> Result<String, ProgressionError> {
    let s = as_str(v, "")?;
    if !pred(s) {
        return Err(ProgressionError::BadContent);
    }
    Ok(s.to_string())
}

fn is_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 32 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn is_quest_id(s: &str) -> bool {
    s.starts_with("q_") && is_id(&s[2..])
}

fn is_project_id(s: &str) -> bool {
    s.starts_with("p_") && is_id(&s[2..])
}

fn is_reward_id(s: &str) -> bool {
    s.starts_with("reward.") && is_id(&s[7..])
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn find_effect_type(name: &str) -> bool {
    ALL_EFFECT_TYPES.contains(&name)
}

fn parse_target(raw: &Value, ctx: &Ctx) -> Result<Target, ProgressionError> {
    exact_keys(raw, &["kind", "ref", "count"], "target")?;
    if as_str(raw.get("kind").unwrap(), "kind")? != "event" {
        return Err(ProgressionError::BadContent);
    }
    let reference = as_str(raw.get("ref").unwrap(), "ref")?.to_string();
    let (event, detail) = reference
        .split_once(':')
        .ok_or(ProgressionError::BadContent)?;
    if !find_effect_type(event) || detail.is_empty() || detail.len() > 64 {
        return Err(ProgressionError::BadContent);
    }
    if detail != "*" {
        let ok = match event {
            "landmark_discover" => ctx.landmarks.contains(detail),
            "building_complete" => P08_BUILDINGS.contains(&detail),
            "gather" => P08_ASSETS.contains(&detail),
            "craft" => P08_RECIPES.contains(&detail),
            "story_grant" => STORY_IDS.contains(&detail),
            "expedition_complete" => ctx.expeditions.contains(detail),
            "crop_cycle" => is_id(detail),
            "project_stage" => ctx.project_stages.contains(detail),
            "community_contribute" => ctx.projects.contains(detail),
            "quest_complete" => ctx.quests.contains(detail),
            "season_objective" => ctx.objectives.contains(detail),
            _ => false,
        };
        if !ok {
            return Err(ProgressionError::BadContent);
        }
    }
    let count = as_int(raw.get("count").unwrap(), 1, 100, "count")? as u32;
    Ok(Target {
        kind: "event".into(),
        reference,
        count,
    })
}

struct Ctx {
    landmarks: BTreeSet<String>,
    expeditions: BTreeSet<String>,
    project_stages: BTreeSet<String>,
    projects: BTreeSet<String>,
    quests: BTreeSet<String>,
    objectives: BTreeSet<String>,
}

fn parse_start(raw: &Value, quest_ids: &BTreeSet<String>) -> Result<StartCondition, ProgressionError> {
    let kind = as_str(raw.get("kind").ok_or(ProgressionError::BadContent)?, "kind")?;
    match kind {
        "always" => {
            exact_keys(raw, &["kind"], "start")?;
            Ok(StartCondition {
                kind: "always".into(),
                quest: None,
                quests: Vec::new(),
                story: None,
            })
        }
        "quest_complete" => {
            exact_keys(raw, &["kind", "quest"], "start")?;
            let quest = as_str(raw.get("quest").unwrap(), "quest")?.to_string();
            if !quest_ids.contains(&quest) {
                return Err(ProgressionError::BadContent);
            }
            Ok(StartCondition {
                kind: "quest_complete".into(),
                quest: Some(quest),
                quests: Vec::new(),
                story: None,
            })
        }
        "any_quest" => {
            exact_keys(raw, &["kind", "quests"], "start")?;
            let arr = as_array(raw.get("quests").unwrap(), 1, 4, "quests")?;
            let mut quests = Vec::new();
            for item in arr {
                let q = as_str(item, "quest")?.to_string();
                if !quest_ids.contains(&q) || quests.contains(&q) {
                    return Err(ProgressionError::BadContent);
                }
                quests.push(q);
            }
            Ok(StartCondition {
                kind: "any_quest".into(),
                quest: None,
                quests,
                story: None,
            })
        }
        "story" => {
            exact_keys(raw, &["kind", "story"], "start")?;
            let story = as_str(raw.get("story").unwrap(), "story")?.to_string();
            if !STORY_IDS.contains(&story.as_str()) {
                return Err(ProgressionError::BadContent);
            }
            Ok(StartCondition {
                kind: "story".into(),
                quest: None,
                quests: Vec::new(),
                story: Some(story),
            })
        }
        _ => Err(ProgressionError::BadContent),
    }
}

fn kahn_check(quest_ids: &[String], prerequisites: &BTreeMap<String, Vec<String>>) -> Result<(), ProgressionError> {
    let mut indeg: BTreeMap<String, usize> = BTreeMap::new();
    let mut adj: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for q in quest_ids {
        indeg.insert(q.clone(), 0);
        adj.insert(q.clone(), Vec::new());
    }
    for q in quest_ids {
        let prereqs = prerequisites.get(q).ok_or(ProgressionError::BadContent)?;
        for p in prereqs {
            if !indeg.contains_key(p) {
                return Err(ProgressionError::BadContent);
            }
            if let Some(children) = adj.get_mut(p) {
                children.push(q.clone());
            }
            *indeg.get_mut(q).unwrap() += 1;
        }
    }
    let mut ready: VecDeque<String> = indeg
        .iter()
        .filter(|(_, d)| **d == 0)
        .map(|(id, _)| id.clone())
        .collect();
    let mut visited = 0usize;
    while let Some(id) = ready.pop_front() {
        visited += 1;
        let mut children = adj.get(&id).cloned().unwrap_or_default();
        children.sort();
        for next in children {
            let d = indeg.get_mut(&next).unwrap();
            *d -= 1;
            if *d == 0 {
                ready.push_back(next);
            }
        }
    }
    if visited != quest_ids.len() {
        return Err(ProgressionError::QuestCycle);
    }
    Ok(())
}

fn parse_content_value(raw: &Value) -> Result<Content, ProgressionError> {
    exact_keys(
        raw,
        &[
            "schema",
            "content_version",
            "limits",
            "xp_rules",
            "unlocks",
            "landmarks",
            "expeditions",
            "caps",
            "season",
            "projects",
            "rewards",
            "quests",
            "migrations",
        ],
        "registry",
    )?;
    let get = |k: &str| raw.get(k).unwrap();
    if as_str(get("schema"), "schema")? != CONTENT_SCHEMA {
        return Err(ProgressionError::BadContent);
    }
    let content_version = pattern(
        get("content_version"),
        |s| {
            !s.is_empty()
                && s.len() <= 48
                && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'_' || b == b'-')
        },
        "content_version",
    )?;

    let limits = get("limits");
    exact_keys(limits, &["max_level", "max_text_chars", "max_quests", "max_steps", "max_content_bytes"], "limits")?;
    if as_int(limits.get("max_level").unwrap(), 10, 10, "max_level")? != MAX_LEVEL as i64
        || as_int(limits.get("max_text_chars").unwrap(), MAX_TEXT_CHARS as i64, MAX_TEXT_CHARS as i64, "max_text")? != MAX_TEXT_CHARS as i64
        || as_int(limits.get("max_quests").unwrap(), MAX_QUESTS as i64, MAX_QUESTS as i64, "max_quests")? != MAX_QUESTS as i64
        || as_int(limits.get("max_steps").unwrap(), MAX_STEPS as i64, MAX_STEPS as i64, "max_steps")? != MAX_STEPS as i64
        || as_int(limits.get("max_content_bytes").unwrap(), MAX_CONTENT_BYTES as i64, MAX_CONTENT_BYTES as i64, "max_bytes")? != MAX_CONTENT_BYTES as i64
    {
        return Err(ProgressionError::BadContent);
    }

    let mut xp_rules: Vec<XpRule> = Vec::new();
    let mut rule_by_event: BTreeMap<String, XpRule> = BTreeMap::new();
    let mut rule_ids = BTreeSet::new();
    for item in as_array(get("xp_rules"), 1, 16, "xp_rules")? {
        exact_keys(item, &["id", "event", "amount", "cap_scope", "cap"], "xp_rule")?;
        let id = pattern(item.get("id").unwrap(), is_id, "id")?;
        let event = as_str(item.get("event").unwrap(), "event")?.to_string();
        if !find_effect_type(&event) || rule_by_event.contains_key(&event) || !rule_ids.insert(id.clone()) {
            return Err(ProgressionError::BadContent);
        }
        let amount = as_int(item.get("amount").unwrap(), 1, 100, "amount")?;
        let cap_scope = as_str(item.get("cap_scope").unwrap(), "cap_scope")?.to_string();
        if !["unique", "project", "season"].contains(&cap_scope.as_str()) {
            return Err(ProgressionError::BadContent);
        }
        let cap = as_int(item.get("cap").unwrap(), 0, 200, "cap")?;
        if (cap_scope == "unique" && cap != 0) || (cap_scope != "unique" && cap < 1) {
            return Err(ProgressionError::BadContent);
        }
        let rule = XpRule {
            id,
            event: event.clone(),
            amount,
            cap_scope,
            cap,
        };
        rule_by_event.insert(event, rule.clone());
        xp_rules.push(rule);
    }
    for required in ["landmark_discover", "building_complete", "crop_cycle", "project_stage"] {
        if !rule_by_event.contains_key(required) {
            return Err(ProgressionError::BadContent);
        }
    }
    if rule_by_event.get("crop_cycle").map(|r| r.cap_scope.as_str()) != Some("project") {
        return Err(ProgressionError::BadContent);
    }

    let mut unlocks: Vec<Unlock> = Vec::new();
    let mut unlock_ids = BTreeSet::new();
    let mut unlock_levels = BTreeSet::new();
    for item in as_array(get("unlocks"), MAX_LEVEL as usize, MAX_LEVEL as usize, "unlocks")? {
        exact_keys(item, &["level", "kind", "id"], "unlock")?;
        let level = as_int(item.get("level").unwrap(), 1, MAX_LEVEL as i64, "level")? as u32;
        let kind = as_str(item.get("kind").unwrap(), "kind")?.to_string();
        if !UNLOCK_KINDS.contains(&kind.as_str()) {
            return Err(ProgressionError::BadContent);
        }
        let id = pattern(item.get("id").unwrap(), is_id, "id")?;
        if !unlock_ids.insert(id.clone()) || !unlock_levels.insert(level) {
            return Err(ProgressionError::BadContent);
        }
        unlocks.push(Unlock { level, kind, id });
    }
    if unlock_levels.len() != MAX_LEVEL as usize {
        return Err(ProgressionError::BadContent);
    }

    let mut landmarks = BTreeSet::new();
    for item in as_array(get("landmarks"), 1, 100, "landmarks")? {
        exact_keys(item, &["id", "realm", "name_key", "name"], "landmark")?;
        let id = pattern(item.get("id").unwrap(), is_id, "id")?;
        if !landmarks.insert(id) {
            return Err(ProgressionError::BadContent);
        }
        let realm = as_str(item.get("realm").unwrap(), "realm")?;
        if !["haven", "ember"].contains(&realm) {
            return Err(ProgressionError::BadContent);
        }
        ascii_text(item.get("name_key").unwrap(), 64, "name_key")?;
        ascii_text(item.get("name").unwrap(), MAX_TEXT_CHARS, "name")?;
    }

    let mut expeditions = BTreeSet::new();
    for item in as_array(get("expeditions"), 1, 12, "expeditions")? {
        exact_keys(item, &["id", "realm", "site", "story_id", "repeatable"], "expedition")?;
        let id = pattern(item.get("id").unwrap(), is_id, "id")?;
        if !expeditions.insert(id) {
            return Err(ProgressionError::BadContent);
        }
        let realm = as_str(item.get("realm").unwrap(), "realm")?;
        if !["haven", "ember"].contains(&realm) {
            return Err(ProgressionError::BadContent);
        }
        pattern(item.get("site").unwrap(), is_id, "site")?;
        let story = as_str(item.get("story_id").unwrap(), "story_id")?;
        if !STORY_IDS.contains(&story) {
            return Err(ProgressionError::BadContent);
        }
        if !as_bool(item.get("repeatable").unwrap(), "repeatable")? {
            return Err(ProgressionError::BadContent);
        }
    }

    let caps_raw = get("caps");
    exact_keys(
        caps_raw,
        &[
            "landmarks",
            "building_types",
            "crop_projects",
            "crop_cycles_per_project",
            "coop_stages",
            "quests",
            "expedition_runs",
            "story_grants",
        ],
        "caps",
    )?;
    let caps = Caps {
        landmarks: as_int(caps_raw.get("landmarks").unwrap(), 1, 1000, "landmarks")?,
        building_types: as_int(caps_raw.get("building_types").unwrap(), 1, 1000, "building_types")?,
        crop_projects: as_int(caps_raw.get("crop_projects").unwrap(), 1, 1000, "crop_projects")?,
        crop_cycles_per_project: as_int(caps_raw.get("crop_cycles_per_project").unwrap(), 1, 1000, "cycles")?,
        coop_stages: as_int(caps_raw.get("coop_stages").unwrap(), 1, 1000, "coop_stages")?,
        quests: as_int(caps_raw.get("quests").unwrap(), 1, 1000, "quests")?,
        expedition_runs: as_int(caps_raw.get("expedition_runs").unwrap(), 1, 1000, "expedition_runs")?,
        story_grants: as_int(caps_raw.get("story_grants").unwrap(), 1, 1000, "story_grants")?,
    };
    if caps.landmarks != landmarks.len() as i64
        || caps.building_types != P08_BUILDINGS.len() as i64
        || caps.quests != MAX_QUESTS as i64
        || caps.story_grants > STORY_IDS.len() as i64
        || caps.crop_cycles_per_project > rule_by_event.get("crop_cycle").unwrap().cap
    {
        return Err(ProgressionError::BadContent);
    }

    let season_raw = get("season");
    exact_keys(
        season_raw,
        &["id", "objectives_required", "objectives", "open_transition", "stewarded_transition"],
        "season",
    )?;
    let season_id = pattern(season_raw.get("id").unwrap(), is_id, "season id")?;
    let objectives_required = as_int(season_raw.get("objectives_required").unwrap(), 1, 10, "objectives_required")? as usize;
    if as_str(season_raw.get("open_transition").unwrap(), "")? != "explicit_objective_count"
        || as_str(season_raw.get("stewarded_transition").unwrap(), "")? != "explicit_certified_epoch"
    {
        return Err(ProgressionError::BadContent);
    }
    let mut objectives = Vec::new();
    let mut objective_ids = BTreeSet::new();
    for item in as_array(season_raw.get("objectives").unwrap(), 1, 10, "objectives")? {
        exact_keys(item, &["id", "event", "detail"], "objective")?;
        let id = pattern(item.get("id").unwrap(), is_id, "id")?;
        if !objective_ids.insert(id.clone()) {
            return Err(ProgressionError::BadContent);
        }
        let event = as_str(item.get("event").unwrap(), "event")?.to_string();
        if !find_effect_type(&event) {
            return Err(ProgressionError::BadContent);
        }
        let detail = as_str(item.get("detail").unwrap(), "detail")?.to_string();
        if detail.is_empty() || detail.len() > 64 {
            return Err(ProgressionError::BadContent);
        }
        objectives.push(ObjectiveDef { id, event, detail });
    }
    if objectives_required > objectives.len() {
        return Err(ProgressionError::BadContent);
    }

    let mut rewards = BTreeMap::new();
    for item in as_array(get("rewards"), 1, 32, "rewards")? {
        exact_keys(item, &["id", "source", "asset", "amount"], "reward")?;
        let id = pattern(item.get("id").unwrap(), is_reward_id, "reward id")?;
        let source_str = as_str(item.get("source").unwrap(), "source")?;
        if !REWARD_SOURCES.contains(&source_str) {
            return Err(ProgressionError::BadContent);
        }
        let source = match source_str {
            "loot" => RewardSource::Loot,
            "quest" => RewardSource::Quest,
            "community" => RewardSource::Community,
            _ => RewardSource::Season,
        };
        let asset = as_str(item.get("asset").unwrap(), "asset")?.to_string();
        if !P08_ASSETS.contains(&asset.as_str()) {
            return Err(ProgressionError::BadContent);
        }
        let amount = as_int(item.get("amount").unwrap(), 1, 100, "amount")?;
        if rewards.contains_key(&id) {
            return Err(ProgressionError::BadContent);
        }
        rewards.insert(
            id.clone(),
            RewardDef {
                id,
                source,
                asset,
                amount,
            },
        );
    }

    let quests_raw = as_array(get("quests"), MAX_QUESTS, MAX_QUESTS, "quests")?;
    let mut quest_ids = BTreeSet::new();
    for item in quests_raw {
        exact_keys(
            item,
            &[
                "id", "kind", "optional", "ending", "prerequisites", "start", "target",
                "progress_reducer", "completion_receipt", "localized", "recovery", "reward_id",
                "steps",
            ],
            "quest",
        )?;
        let id = pattern(item.get("id").unwrap(), is_quest_id, "quest id")?;
        if !quest_ids.insert(id) {
            return Err(ProgressionError::BadContent);
        }
    }

    let projects_raw = as_array(get("projects"), 3, 3, "projects")?;
    let mut projects = Vec::new();
    let mut project_ids = BTreeSet::new();
    let mut project_stages = BTreeSet::new();
    let mut project_quest_ids = BTreeSet::new();
    let mut coop_stage_count: i64 = 0;
    for item in projects_raw {
        exact_keys(
            item,
            &["id", "quest_id", "title_key", "title", "summary_key", "summary", "stages"],
            "project",
        )?;
        let id = pattern(item.get("id").unwrap(), is_project_id, "project id")?;
        if !project_ids.insert(id.clone()) {
            return Err(ProgressionError::BadContent);
        }
        let quest_id = pattern(item.get("quest_id").unwrap(), is_quest_id, "quest_id")?;
        if !project_quest_ids.insert(quest_id.clone()) {
            return Err(ProgressionError::BadContent);
        }
        ascii_text(item.get("title_key").unwrap(), 64, "title_key")?;
        ascii_text(item.get("summary_key").unwrap(), 64, "summary_key")?;
        let title = ascii_text(item.get("title").unwrap(), MAX_TEXT_CHARS, "title")?;
        let summary = ascii_text(item.get("summary").unwrap(), MAX_TEXT_CHARS, "summary")?;
        let mut stages = Vec::new();
        let mut stage_ids = BTreeSet::new();
        for st in as_array(item.get("stages").unwrap(), 1, 4, "stages")? {
            exact_keys(st, &["id", "targets"], "stage")?;
            let sid = pattern(st.get("id").unwrap(), is_id, "stage id")?;
            if !stage_ids.insert(sid.clone()) {
                return Err(ProgressionError::BadContent);
            }
            project_stages.insert(format!("{}/{}", id, sid));
            let mut targets = Vec::new();
            let mut seen_assets = BTreeSet::new();
            for t in as_array(st.get("targets").unwrap(), 1, 4, "targets")? {
                exact_keys(t, &["asset", "amount"], "stage target")?;
                let asset = as_str(t.get("asset").unwrap(), "asset")?.to_string();
                if !P08_ASSETS.contains(&asset.as_str()) || !seen_assets.insert(asset.clone()) {
                    return Err(ProgressionError::BadContent);
                }
                let amount = as_int(t.get("amount").unwrap(), 1, 999, "amount")?;
                targets.push((asset, amount));
            }
            stages.push(StageDef { id: sid, targets });
            coop_stage_count += 1;
        }
        projects.push(ProjectDef {
            id,
            quest_id,
            title,
            summary,
            stages,
        });
    }
    if coop_stage_count != caps.coop_stages {
        return Err(ProgressionError::BadContent);
    }
    let first_targets: BTreeSet<(String, i64)> = projects
        .first()
        .ok_or(ProgressionError::BadContent)?
        .stages
        .first()
        .ok_or(ProgressionError::BadContent)?
        .targets
        .iter()
        .cloned()
        .collect();
    let expected_first: BTreeSet<(String, i64)> =
        [("wood".to_string(), 30i64), ("stone".to_string(), 15i64)].into_iter().collect();
    if first_targets != expected_first {
        return Err(ProgressionError::BadContent);
    }

    let ctx = Ctx {
        landmarks: landmarks.clone(),
        expeditions: expeditions.clone(),
        project_stages,
        projects: project_ids,
        quests: quest_ids.clone(),
        objectives: objective_ids,
    };

    let mut quests: Vec<QuestDef> = Vec::new();
    let mut prerequisites: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut first_session = 0usize;
    let mut coop_quests = 0usize;
    let mut endings = 0usize;
    let mut peaceful = 0usize;
    for item in quests_raw {
        let get = |k: &str| item.get(k).unwrap();
        let id = pattern(get("id"), is_quest_id, "quest id")?;
        let kind = as_str(get("kind"), "kind")?.to_string();
        if !QUEST_KINDS.contains(&kind.as_str()) {
            return Err(ProgressionError::BadContent);
        }
        let optional = as_bool(get("optional"), "optional")?;
        let ending = as_bool(get("ending"), "ending")?;
        let mut prereqs = Vec::new();
        for p in as_array(get("prerequisites"), 0, 6, "prerequisites")? {
            let pid = as_str(p, "prereq")?.to_string();
            if !quest_ids.contains(&pid) || pid == id || prereqs.contains(&pid) {
                return Err(ProgressionError::BadContent);
            }
            prereqs.push(pid);
        }
        prerequisites.insert(id.clone(), prereqs.clone());
        let start = parse_start(get("start"), &quest_ids)?;
        let target = parse_target(get("target"), &ctx)?;
        let progress_reducer = as_str(get("progress_reducer"), "reducer")?.to_string();
        if !REDUCERS.contains(&progress_reducer.as_str()) {
            return Err(ProgressionError::BadContent);
        }
        if as_str(get("completion_receipt"), "")? != "quest_complete" || !rule_by_event.contains_key("quest_complete") {
            return Err(ProgressionError::BadContent);
        }
        let localized = get("localized");
        exact_keys(localized, &["title_key", "summary_key", "title", "summary"], "localized")?;
        let title_key = as_str(localized.get("title_key").unwrap(), "title_key")?.to_string();
        let summary_key = as_str(localized.get("summary_key").unwrap(), "summary_key")?.to_string();
        if title_key != format!("quest.{}.title", id) || summary_key != format!("quest.{}.summary", id) {
            return Err(ProgressionError::BadContent);
        }
        let title = ascii_text(localized.get("title").unwrap(), MAX_TEXT_CHARS, "title")?;
        let summary = ascii_text(localized.get("summary").unwrap(), MAX_TEXT_CHARS, "summary")?;
        let recovery = as_str(get("recovery"), "recovery")?.to_string();
        if !RECOVERIES.contains(&recovery.as_str()) {
            return Err(ProgressionError::BadContent);
        }
        let reward_id = as_str(get("reward_id"), "reward_id")?.to_string();
        if !rewards.contains_key(&reward_id) {
            return Err(ProgressionError::BadContent);
        }
        let mut steps = Vec::new();
        let mut step_ids = BTreeSet::new();
        for st in as_array(get("steps"), 1, MAX_STEPS, "steps")? {
            exact_keys(st, &["id", "target", "progress_reducer", "completion_receipt"], "step")?;
            let sid = pattern(st.get("id").unwrap(), is_id, "step id")?;
            if !step_ids.insert(sid.clone()) {
                return Err(ProgressionError::BadContent);
            }
            let st_target = parse_target(st.get("target").unwrap(), &ctx)?;
            let st_reducer = as_str(st.get("progress_reducer").unwrap(), "reducer")?.to_string();
            if !REDUCERS.contains(&st_reducer.as_str()) {
                return Err(ProgressionError::BadContent);
            }
            let event = st_target.reference.split_once(':').unwrap().0;
            if as_str(st.get("completion_receipt").unwrap(), "receipt")? != event {
                return Err(ProgressionError::BadContent);
            }
            steps.push(StepDef {
                id: sid,
                target: st_target,
                progress_reducer: st_reducer,
                completion_receipt: event.to_string(),
            });
        }
        let last = steps.last().ok_or(ProgressionError::BadContent)?;
        if progress_reducer != last.progress_reducer
            || target.reference != last.target.reference
            || target.count != last.target.count
        {
            return Err(ProgressionError::BadContent);
        }
        if kind == "first_session" {
            first_session += 1;
            if steps.len() != MAX_STEPS {
                return Err(ProgressionError::BadContent);
            }
        }
        if kind == "coop" {
            coop_quests += 1;
            if !optional || !projects.iter().any(|p| p.quest_id == id) {
                return Err(ProgressionError::BadContent);
            }
        }
        if ending {
            endings += 1;
        }
        if kind == "peaceful" {
            peaceful += 1;
        }
        quests.push(QuestDef {
            id,
            kind,
            optional,
            ending,
            prerequisites: prereqs,
            start,
            target,
            progress_reducer,
            completion_receipt: "quest_complete".into(),
            title_key,
            summary_key,
            title,
            summary,
            recovery,
            reward_id,
            steps,
        });
    }
    if first_session != 1 || coop_quests != 3 || endings != 1 || peaceful < 1 {
        return Err(ProgressionError::BadContent);
    }
    for qid in &project_quest_ids {
        if !quest_ids.contains(qid) {
            return Err(ProgressionError::BadContent);
        }
    }
    let quest_order: Vec<String> = quests.iter().map(|q| q.id.clone()).collect();
    kahn_check(&quest_order, &prerequisites)?;

    // Reachability from always-start quests.
    let mut edges: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for q in &quests {
        edges.insert(q.id.clone(), BTreeSet::new());
    }
    for q in &quests {
        for p in &q.prerequisites {
            edges.get_mut(p).unwrap().insert(q.id.clone());
        }
        match q.start.kind.as_str() {
            "quest_complete" => {
                edges.get_mut(q.start.quest.as_ref().unwrap()).unwrap().insert(q.id.clone());
            }
            "any_quest" => {
                for p in &q.start.quests {
                    edges.get_mut(p).unwrap().insert(q.id.clone());
                }
            }
            _ => {}
        }
    }
    let mut reachable: BTreeSet<String> = quests
        .iter()
        .filter(|q| q.start.kind == "always")
        .map(|q| q.id.clone())
        .collect();
    let mut stack: Vec<String> = reachable.iter().cloned().collect();
    while let Some(id) = stack.pop() {
        if let Some(nexts) = edges.get(&id) {
            for next in nexts {
                if reachable.insert(next.clone()) {
                    stack.push(next.clone());
                }
            }
        }
    }
    if reachable.len() != quests.len() {
        return Err(ProgressionError::BadContent);
    }
    let ending_quest = quests.iter().find(|q| q.ending).unwrap();
    for p in &ending_quest.prerequisites {
        if quests.iter().any(|q| &q.id == p && q.kind == "coop") {
            return Err(ProgressionError::BadContent);
        }
    }
    let peaceful_quest = quests.iter().find(|q| q.kind == "peaceful").unwrap();
    for p in &peaceful_quest.prerequisites {
        if quests.iter().any(|q| &q.id == p && q.kind == "coop") {
            return Err(ProgressionError::BadContent);
        }
    }

    let mut migrations = Vec::new();
    let mut seen_from = BTreeSet::new();
    for item in as_array(get("migrations"), 0, 32, "migrations")? {
        exact_keys(item, &["from", "to"], "migration")?;
        let from = pattern(item.get("from").unwrap(), is_quest_id, "from")?;
        let to = pattern(item.get("to").unwrap(), is_quest_id, "to")?;
        if !seen_from.insert(from.clone()) || !quest_ids.contains(&to) {
            return Err(ProgressionError::BadContent);
        }
        migrations.push(Migration { from, to });
    }

    Ok(Content {
        content_version,
        xp_rules,
        rule_by_event,
        unlocks,
        landmarks,
        expeditions,
        caps,
        season: SeasonDef {
            id: season_id,
            objectives_required,
            objectives,
            open_transition: "explicit_objective_count".into(),
            stewarded_transition: "explicit_certified_epoch".into(),
        },
        projects,
        rewards,
        quests,
        migrations,
    })
}

pub fn validate_content(input: &str) -> Result<Content, ProgressionError> {
    if input.len() > MAX_CONTENT_BYTES {
        return Err(ProgressionError::ContentTooLarge);
    }
    let raw: Value = serde_json::from_str(input).map_err(|_| ProgressionError::BadContent)?;
    parse_content_value(&raw)
}

pub fn validate_content_update(prev: &Content, next: &Content) -> Result<(), ProgressionError> {
    let next_ids: BTreeSet<&str> = next.quests.iter().map(|q| q.id.as_str()).collect();
    let mig: BTreeMap<&str, &str> = next
        .migrations
        .iter()
        .map(|m| (m.from.as_str(), m.to.as_str()))
        .collect();
    for q in &prev.quests {
        if next_ids.contains(q.id.as_str()) {
            continue;
        }
        if let Some(to) = mig.get(q.id.as_str()) {
            if next_ids.contains(*to) {
                continue;
            }
        }
        return Err(ProgressionError::MissingQuestMigration("quest id missing without migration"));
    }
    Ok(())
}

// ---- XP and receipts ----------------------------------------------------

pub fn total_xp_for_level(level: u32) -> Result<i64, ProgressionError> {
    if level < 1 || level > MAX_LEVEL {
        return Err(ProgressionError::BadLevel);
    }
    let value = 25i64
        .checked_mul(level as i64)
        .and_then(|v| v.checked_mul((level as i64) - 1))
        .ok_or(ProgressionError::XpOverflow)?;
    if value > MAX_XP {
        return Err(ProgressionError::XpOverflow);
    }
    Ok(value)
}

pub fn level_for_xp(xp: i64) -> Result<u32, ProgressionError> {
    if !(0..=MAX_XP).contains(&xp) {
        return Err(ProgressionError::BadXp);
    }
    let mut level = 1u32;
    for l in (1..=MAX_LEVEL).rev() {
        if total_xp_for_level(l)? <= xp {
            level = l;
            break;
        }
    }
    Ok(level)
}

fn digest_array(value: &Value) -> Result<String, ProgressionError> {
    let canonical = canonical_value_string(value).map_err(|_| ProgressionError::BadContent)?;
    Ok(sha256_hex(canonical.as_bytes()))
}

pub fn milestone_receipt_id(
    profile: &str,
    season: &str,
    actor: &str,
    milestone: &str,
    source: &str,
) -> Result<String, ProgressionError> {
    digest_array(&json!([
        "freeworld-progression-receipt",
        1,
        profile,
        season,
        actor,
        milestone,
        source
    ]))
}

pub fn reward_receipt_id(profile: &str, reward_id: &str, actor: &str) -> Result<String, ProgressionError> {
    digest_array(&json!(["freeworld-progression-reward", 1, profile, reward_id, actor]))
}

pub fn contribution_receipt_id(
    profile: &str,
    season: &str,
    project: &str,
    stage: &str,
    actor: &str,
    asset: &str,
    seq: u64,
) -> Result<String, ProgressionError> {
    digest_array(&json!([
        "freeworld-community-contribution",
        1,
        profile,
        season,
        project,
        stage,
        actor,
        asset,
        seq
    ]))
}

pub fn stage_completion_receipt_id(
    profile: &str,
    season: &str,
    project: &str,
    stage: &str,
) -> Result<String, ProgressionError> {
    digest_array(&json!([
        "freeworld-community-stage",
        1,
        profile,
        season,
        project,
        stage
    ]))
}

// ---- state --------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProgressionMode {
    Open,
    Stewarded { p05_enabled: bool },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EffectOutcome {
    pub accepted: bool,
    pub duplicate: bool,
    pub receipt_id: String,
    pub direct_xp: i64,
    pub capped: bool,
    pub granted_xp: i64,
    pub level_before: u32,
    pub level: u32,
    pub level_up: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReceiptRecord {
    pub kind: String,
    pub actor: String,
    pub detail: String,
    pub source_id: String,
    pub season_id: String,
    pub xp: i64,
    pub capped: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct QuestStepProgress {
    pub progress: u32,
    pub details: BTreeSet<String>,
    pub done: bool,
    pub receipt_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct QuestProgress {
    pub active: bool,
    pub complete: bool,
    pub complete_season_id: Option<String>,
    pub receipt_id: Option<String>,
    pub steps: BTreeMap<String, QuestStepProgress>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct PlayerProgress {
    pub xp: i64,
    pub level: u32,
    pub stories: BTreeSet<String>,
    pub quests: BTreeMap<String, QuestProgress>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionReceipt {
    pub receipt_id: String,
    pub project_id: String,
    pub stage_id: String,
    pub actor: String,
    pub asset: String,
    pub requested: i64,
    pub accepted: i64,
    pub season_id: String,
    pub group: String,
    pub status: String,
    pub refunded: bool,
    pub seq: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct StageState {
    pub accepted: BTreeMap<String, i64>,
    pub receipts: Vec<ContributionReceipt>,
    pub completed: bool,
    pub cancelled: bool,
    pub completion_receipt_id: Option<String>,
    pub contributors: BTreeSet<String>,
    pub next_seq: u64,
    pub cancelled_season_id: Option<String>,
    pub group: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct ProjectState {
    pub stages: BTreeMap<String, StageState>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RewardClaim {
    pub receipt_id: String,
    pub reward_id: String,
    pub actor: String,
    pub season_id: String,
    pub group: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchivedSeason {
    pub season_id: String,
    pub season_index: u32,
    pub objectives: BTreeSet<String>,
    pub objective_count: usize,
    pub player_levels: BTreeMap<String, (i64, u32)>,
    pub contribution_count: usize,
    pub crop_cycle_count: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProgressionState {
    pub version: u32,
    pub profile_id: String,
    pub content_version: String,
    pub mode: ProgressionMode,
    pub season_index: u32,
    pub base_season_id: String,
    pub season_id: String,
    pub season_objectives: BTreeSet<String>,
    pub archived_seasons: Vec<ArchivedSeason>,
    pub players: BTreeMap<String, PlayerProgress>,
    pub used_receipts: BTreeMap<String, ReceiptRecord>,
    pub crop_cycles: BTreeMap<String, i64>,
    pub projects: BTreeMap<String, ProjectState>,
    pub contributions: Vec<ContributionReceipt>,
    pub reward_claims: BTreeMap<String, RewardClaim>,
    pub epoch: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProgressionEffect {
    pub kind: String,
    pub actor: String,
    pub detail: String,
    pub source_id: String,
    pub command_status: String,
}

impl ProgressionEffect {
    pub fn applied(kind: &str, actor: &str, detail: &str, source_id: &str) -> Self {
        Self {
            kind: kind.to_string(),
            actor: actor.to_string(),
            detail: detail.to_string(),
            source_id: source_id.to_string(),
            command_status: "applied".to_string(),
        }
    }
}

impl ProgressionState {
    pub fn new(content: &Content, profile_id: &str, mode: ProgressionMode) -> Result<Self, ProgressionError> {
        if !is_hex64(profile_id) {
            return Err(ProgressionError::BadProfile);
        }
        let projects: BTreeMap<String, ProjectState> = content
            .projects
            .iter()
            .map(|p| {
                let stages: BTreeMap<String, StageState> = p
                    .stages
                    .iter()
                    .map(|s| (s.id.clone(), StageState::default()))
                    .collect();
                (p.id.clone(), ProjectState { stages })
            })
            .collect();
        Ok(Self {
            version: PROGRESSION_FORMAT_VERSION,
            profile_id: profile_id.to_string(),
            content_version: content.content_version.clone(),
            mode,
            season_index: 0,
            base_season_id: content.season.id.clone(),
            season_id: content.season.id.clone(),
            season_objectives: BTreeSet::new(),
            archived_seasons: Vec::new(),
            players: BTreeMap::new(),
            used_receipts: BTreeMap::new(),
            crop_cycles: BTreeMap::new(),
            projects,
            contributions: Vec::new(),
            reward_claims: BTreeMap::new(),
            epoch: None,
        })
    }

    fn ensure_player(&mut self, content: &Content, actor: &str) {
        if self.players.contains_key(actor) {
            return;
        }
        let mut quests = BTreeMap::new();
        for q in &content.quests {
            let mut steps = BTreeMap::new();
            for st in &q.steps {
                steps.insert(st.id.clone(), QuestStepProgress::default());
            }
            quests.insert(
                q.id.clone(),
                QuestProgress {
                    active: false,
                    complete: false,
                    complete_season_id: None,
                    receipt_id: None,
                    steps,
                },
            );
        }
        self.players.insert(
            actor.to_string(),
            PlayerProgress {
                xp: 0,
                level: 1,
                stories: BTreeSet::new(),
                quests,
            },
        );
    }

    fn award_xp(&mut self, actor: &str, amount: i64) -> Result<(), ProgressionError> {
        if amount < 0 {
            return Err(ProgressionError::BadXp);
        }
        let player = self.players.get_mut(actor).ok_or(ProgressionError::BadActor)?;
        if !(0..=MAX_XP).contains(&player.xp) {
            return Err(ProgressionError::BadXp);
        }
        let sum = player.xp.checked_add(amount).ok_or(ProgressionError::XpOverflow)?;
        player.xp = sum.min(MAX_XP);
        player.level = level_for_xp(player.xp)?;
        Ok(())
    }

    fn receipt_descriptor(kind: &str, detail: &str, source_id: &str) -> (String, String) {
        match kind {
            "landmark_discover" | "building_complete" | "story_grant" | "project_stage"
            | "quest_complete" | "season_objective" => (kind.to_string(), detail.to_string()),
            "community_contribute" => (kind.to_string(), source_id.to_string()),
            "crop_cycle" => (format!("crop_cycle:{}", detail), source_id.to_string()),
            "expedition_complete" => (kind.to_string(), format!("{}:{}", detail, source_id)),
            _ => (kind.to_string(), format!("{}:{}", detail, source_id)),
        }
    }

    fn start_satisfied(player: &PlayerProgress, start: &StartCondition) -> bool {
        match start.kind.as_str() {
            "always" => true,
            "quest_complete" => start
                .quest
                .as_ref()
                .and_then(|q| player.quests.get(q))
                .map(|q| q.complete)
                .unwrap_or(false),
            "any_quest" => start
                .quests
                .iter()
                .any(|q| player.quests.get(q).map(|p| p.complete).unwrap_or(false)),
            "story" => start
                .story
                .as_ref()
                .map(|s| player.stories.contains(s))
                .unwrap_or(false),
            _ => false,
        }
    }

    fn matches_target(target: &Target, event: &str, detail: &str) -> bool {
        let (ref_event, ref_detail) = match target.reference.split_once(':') {
            Some(parts) => parts,
            None => return false,
        };
        ref_event == event && (ref_detail == "*" || ref_detail == detail)
    }

    fn advance_quests(
        &mut self,
        content: &Content,
        actor: &str,
        event: &str,
        detail: &str,
    ) -> Result<(), ProgressionError> {
        let mut completed: Vec<String> = Vec::new();
        {
            let player = self.players.get_mut(actor).ok_or(ProgressionError::BadActor)?;
            for q in &content.quests {
                let qs = player.quests.get_mut(&q.id).ok_or(ProgressionError::BadContent)?;
                if qs.complete || !Self::start_satisfied(player, &q.start) {
                    continue;
                }
                qs.active = true;
                for st in &q.steps {
                    let ss = qs.steps.get_mut(&st.id).ok_or(ProgressionError::BadContent)?;
                    if ss.done || !Self::matches_target(&st.target, event, detail) {
                        continue;
                    }
                    if st.progress_reducer == "distinct" {
                        ss.details.insert(detail.to_string());
                        ss.progress = ss.details.len() as u32;
                    } else {
                        ss.progress = (ss.progress + 1).min(st.target.count);
                    }
                    if ss.progress >= st.target.count {
                        ss.done = true;
                        let rid = milestone_receipt_id(
                            &self.profile_id,
                            &self.season_id,
                            actor,
                            &format!("quest_step:{}:{}", q.id, st.id),
                            &format!("step:{}:{}", q.id, st.id),
                        )?;
                        if !self.used_receipts.contains_key(&rid) {
                            self.used_receipts.insert(
                                rid.clone(),
                                ReceiptRecord {
                                    kind: "quest_step".into(),
                                    actor: actor.to_string(),
                                    detail: format!("{}:{}", q.id, st.id),
                                    source_id: format!("step:{}:{}", q.id, st.id),
                                    season_id: self.season_id.clone(),
                                    xp: 0,
                                    capped: false,
                                },
                            );
                        }
                        ss.receipt_id = Some(rid);
                    }
                }
                let all_done = q
                    .steps
                    .iter()
                    .all(|st| qs.steps.get(&st.id).map(|s| s.done).unwrap_or(false));
                if all_done {
                    qs.complete = true;
                    qs.complete_season_id = Some(self.season_id.clone());
                    qs.receipt_id = Some(milestone_receipt_id(
                        &self.profile_id,
                        &self.season_id,
                        actor,
                        &format!("quest_complete:{}", q.id),
                        &format!("quest:{}", q.id),
                    )?);
                    completed.push(q.id.clone());
                }
            }
        }
        for qid in completed {
            let effect = ProgressionEffect::applied(
                "quest_complete",
                actor,
                &qid,
                &format!("quest:{}", qid),
            );
            self.process_effect(content, &effect, true)?;
        }
        Ok(())
    }

    fn process_effect(
        &mut self,
        content: &Content,
        effect: &ProgressionEffect,
        internal: bool,
    ) -> Result<EffectOutcome, ProgressionError> {
        if !ALL_EFFECT_TYPES.contains(&effect.kind.as_str()) {
            return Err(ProgressionError::BadEffect("type"));
        }
        if !internal && !EXTERNAL_EFFECT_TYPES.contains(&effect.kind.as_str()) {
            return Err(ProgressionError::BadEffect("internal type"));
        }
        if !is_hex64(&effect.actor) {
            return Err(ProgressionError::BadActor);
        }
        if effect.detail.is_empty() || effect.detail.len() > 64 {
            return Err(ProgressionError::BadEffect("detail"));
        }
        if effect.source_id.is_empty() || effect.source_id.len() > 80 {
            return Err(ProgressionError::BadEffect("source_id"));
        }
        self.ensure_player(content, &effect.actor);
        if effect.command_status != "applied" {
            let level = self.players.get(&effect.actor).map(|p| p.level).unwrap_or(1);
            return Ok(EffectOutcome {
                accepted: false,
                duplicate: false,
                receipt_id: String::new(),
                direct_xp: 0,
                capped: false,
                granted_xp: 0,
                level_before: level,
                level,
                level_up: false,
            });
        }
        if !internal {
            let valid_detail = match effect.kind.as_str() {
                "landmark_discover" => content.landmarks.contains(&effect.detail),
                "building_complete" => P08_BUILDINGS.contains(&effect.detail.as_str()),
                "gather" => P08_ASSETS.contains(&effect.detail.as_str()),
                "craft" => P08_RECIPES.contains(&effect.detail.as_str()),
                "story_grant" => STORY_IDS.contains(&effect.detail.as_str()),
                "expedition_complete" => content.expeditions.contains(&effect.detail),
                "crop_cycle" => is_id(&effect.detail),
                _ => false,
            };
            if !valid_detail {
                return Err(ProgressionError::BadEffect("unknown detail"));
            }
        }
        let (milestone, receipt_source) =
            Self::receipt_descriptor(&effect.kind, &effect.detail, &effect.source_id);
        let receipt_id = milestone_receipt_id(
            &self.profile_id,
            &self.season_id,
            &effect.actor,
            &milestone,
            &receipt_source,
        )?;
        let (level_before, xp_before) = {
            let p = self.players.get(&effect.actor).ok_or(ProgressionError::BadActor)?;
            (p.level, p.xp)
        };
        if self.used_receipts.contains_key(&receipt_id) {
            return Ok(EffectOutcome {
                accepted: false,
                duplicate: true,
                receipt_id,
                direct_xp: 0,
                capped: false,
                granted_xp: 0,
                level_before,
                level: level_before,
                level_up: false,
            });
        }
        let mut direct_xp = 0i64;
        let mut capped = false;
        if let Some(rule) = content.rule_by_event.get(&effect.kind) {
            if rule.cap_scope == "project" {
                let key = format!("{}|{}|{}", self.season_id, effect.actor, effect.detail);
                let used = *self.crop_cycles.get(&key).unwrap_or(&0);
                if used >= rule.cap {
                    capped = true;
                } else {
                    self.crop_cycles.insert(key, used + 1);
                    direct_xp = rule.amount;
                }
            } else {
                direct_xp = rule.amount;
            }
        }
        self.used_receipts.insert(
            receipt_id.clone(),
            ReceiptRecord {
                kind: effect.kind.clone(),
                actor: effect.actor.clone(),
                detail: effect.detail.clone(),
                source_id: effect.source_id.clone(),
                season_id: self.season_id.clone(),
                xp: direct_xp,
                capped,
            },
        );
        if direct_xp > 0 {
            self.award_xp(&effect.actor, direct_xp)?;
        }
        if effect.kind == "story_grant" {
            if let Some(p) = self.players.get_mut(&effect.actor) {
                p.stories.insert(effect.detail.clone());
            }
        }
        let objectives = content.season.objectives.clone();
        for obj in objectives {
            if self.season_objectives.contains(&obj.id) {
                continue;
            }
            if obj.event != effect.kind {
                continue;
            }
            if obj.detail != "*" && obj.detail != effect.detail {
                continue;
            }
            self.season_objectives.insert(obj.id.clone());
            if let Some(rule) = content.rule_by_event.get("season_objective") {
                let rid = milestone_receipt_id(
                    &self.profile_id,
                    &self.season_id,
                    &effect.actor,
                    &format!("season_objective:{}", obj.id),
                    &obj.id,
                )?;
                if !self.used_receipts.contains_key(&rid) {
                    self.used_receipts.insert(
                        rid,
                        ReceiptRecord {
                            kind: "season_objective".into(),
                            actor: effect.actor.clone(),
                            detail: obj.id.clone(),
                            source_id: obj.id.clone(),
                            season_id: self.season_id.clone(),
                            xp: rule.amount,
                            capped: false,
                        },
                    );
                    self.award_xp(&effect.actor, rule.amount)?;
                }
            }
        }
        self.advance_quests(content, &effect.actor, &effect.kind, &effect.detail)?;
        let player = self.players.get(&effect.actor).ok_or(ProgressionError::BadActor)?;
        Ok(EffectOutcome {
            accepted: true,
            duplicate: false,
            receipt_id,
            direct_xp,
            capped,
            granted_xp: player.xp - xp_before,
            level_before,
            level: player.level,
            level_up: player.level > level_before,
        })
    }

    pub fn apply_effect(
        &mut self,
        content: &Content,
        effect: &ProgressionEffect,
    ) -> Result<EffectOutcome, ProgressionError> {
        self.process_effect(content, effect, false)
    }

    pub fn apply_encounter_outcome(
        &mut self,
        content: &Content,
        actor: &str,
        journal: &Value,
    ) -> Result<EffectOutcome, ProgressionError> {
        let story_id = journal
            .get("storyId")
            .and_then(Value::as_str)
            .ok_or(ProgressionError::BadJournal("storyId"))?;
        if !STORY_IDS.contains(&story_id) {
            return Err(ProgressionError::BadJournal("storyId"));
        }
        let peaceful = journal
            .get("peaceful")
            .and_then(Value::as_bool)
            .ok_or(ProgressionError::BadJournal("peaceful"))?;
        let won = journal
            .get("won")
            .and_then(Value::as_bool)
            .ok_or(ProgressionError::BadJournal("won"))?;
        self.ensure_player(content, actor);
        if !peaceful && !won {
            let level = self.players.get(actor).map(|p| p.level).unwrap_or(1);
            return Ok(EffectOutcome {
                accepted: false,
                duplicate: false,
                receipt_id: String::new(),
                direct_xp: 0,
                capped: false,
                granted_xp: 0,
                level_before: level,
                level,
                level_up: false,
            });
        }
        let source_id = journal
            .get("encounterId")
            .and_then(Value::as_str)
            .filter(|id| is_hex64(id))
            .unwrap_or(story_id);
        let effect = ProgressionEffect::applied("story_grant", actor, story_id, source_id);
        self.process_effect(content, &effect, false)
    }

    pub fn player(&self, actor: &str) -> Option<&PlayerProgress> {
        self.players.get(actor)
    }

    pub fn unlocked_for(&self, content: &Content, actor: &str) -> Vec<Unlock> {
        let level = self.players.get(actor).map(|p| p.level).unwrap_or(1);
        content
            .unlocks
            .iter()
            .filter(|u| u.level <= level)
            .cloned()
            .collect()
    }

    pub fn snapshot_json(&self) -> Result<Value, ProgressionError> {
        serde_json::to_value(self).map_err(|_| ProgressionError::BadSnapshot("serialize"))
    }

    pub fn restore_snapshot(snapshot: &Value) -> Result<Self, ProgressionError> {
        let state: ProgressionState =
            serde_json::from_value(snapshot.clone()).map_err(|_| ProgressionError::BadSnapshot("decode"))?;
        if state.version != PROGRESSION_FORMAT_VERSION {
            return Err(ProgressionError::BadSnapshot("version"));
        }
        for player in state.players.values() {
            if !(0..=MAX_XP).contains(&player.xp) || player.level != level_for_xp(player.xp)? {
                return Err(ProgressionError::BadSnapshot("player"));
            }
        }
        Ok(state)
    }
}

// ---- community projects -------------------------------------------------

pub const PROJECT_ACCOUNT_PREFIX: &str = "project:";

pub fn project_account(project_id: &str, stage_id: &str) -> String {
    format!("project:{}:{}", project_id, stage_id)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContributionOffer {
    pub actor: String,
    pub asset: String,
    pub requested: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AcceptedContribution {
    pub actor: String,
    pub asset: String,
    pub requested: i64,
    pub accepted: i64,
    pub receipt_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContributionResult {
    pub project_id: String,
    pub stage_id: String,
    pub accepted: Vec<AcceptedContribution>,
    pub debited: BTreeMap<String, i64>,
    pub stage_completed: bool,
    pub already_complete: bool,
    pub completion_receipt_id: Option<String>,
    pub contributors: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RefundRecord {
    pub receipt_id: String,
    pub actor: String,
    pub asset: String,
    pub amount: i64,
    pub season_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CancelResult {
    pub project_id: String,
    pub stage_id: String,
    pub duplicate: bool,
    pub cancelled: bool,
    pub refunded: Vec<RefundRecord>,
}

impl ProgressionState {
    fn project_def<'a>(
        content: &'a Content,
        project_id: &str,
        stage_id: &str,
    ) -> Result<(&'a ProjectDef, &'a StageDef), ProgressionError> {
        let project = content
            .projects
            .iter()
            .find(|p| p.id == project_id)
            .ok_or(ProgressionError::UnknownProject)?;
        let stage = project
            .stages
            .iter()
            .find(|s| s.id == stage_id)
            .ok_or(ProgressionError::UnknownStage)?;
        Ok((project, stage))
    }

    fn complete_project_stage(
        &mut self,
        content: &Content,
        economy: &mut EconomyState,
        project_id: &str,
        stage_id: &str,
        group: &str,
    ) -> Result<(), ProgressionError> {
        let (_, stage_def) = Self::project_def(content, project_id, stage_id)?;
        let account = project_account(project_id, stage_id);
        {
            let st = self
                .projects
                .get(project_id)
                .and_then(|p| p.stages.get(stage_id))
                .ok_or(ProgressionError::UnknownStage)?;
            if st.completed {
                return Ok(());
            }
            for (asset, amount) in &stage_def.targets {
                if st.accepted.get(asset).copied().unwrap_or(0) != *amount {
                    return Err(ProgressionError::StageIncomplete);
                }
                economy.burn_community(group, &account, asset, *amount)?;
            }
        }
        let completion_receipt = stage_completion_receipt_id(
            &self.profile_id,
            &self.season_id,
            project_id,
            stage_id,
        )?;
        let contributors: Vec<String> = {
            let st = self
                .projects
                .get_mut(project_id)
                .and_then(|p| p.stages.get_mut(stage_id))
                .ok_or(ProgressionError::UnknownStage)?;
            if st.completed {
                return Ok(());
            }
            st.completed = true;
            st.completion_receipt_id = Some(completion_receipt.clone());
            let set: BTreeSet<String> = st.receipts.iter().map(|r| r.actor.clone()).collect();
            st.contributors = set.clone();
            set.into_iter().collect()
        };
        for actor in contributors {
            let effect = ProgressionEffect::applied(
                "project_stage",
                &actor,
                &format!("{}/{}", project_id, stage_id),
                &completion_receipt,
            );
            self.process_effect(content, &effect, true)?;
        }
        Ok(())
    }

    pub fn contribute_project(
        &mut self,
        content: &Content,
        economy: &mut EconomyState,
        project_id: &str,
        stage_id: &str,
        offers: &[ContributionOffer],
        group_hint: Option<&str>,
    ) -> Result<ContributionResult, ProgressionError> {
        let (_, stage_def) = Self::project_def(content, project_id, stage_id)?;
        let targets: BTreeMap<String, i64> = stage_def.targets.iter().cloned().collect();
        {
            let st = self
                .projects
                .get(project_id)
                .and_then(|p| p.stages.get(stage_id))
                .ok_or(ProgressionError::UnknownStage)?;
            if st.cancelled {
                return Err(ProgressionError::StageCancelled);
            }
            if st.completed {
                return Ok(ContributionResult {
                    project_id: project_id.to_string(),
                    stage_id: stage_id.to_string(),
                    accepted: Vec::new(),
                    debited: BTreeMap::new(),
                    stage_completed: false,
                    already_complete: true,
                    completion_receipt_id: st.completion_receipt_id.clone(),
                    contributors: st.contributors.iter().cloned().collect(),
                });
            }
        }
        let mut ordered: Vec<&ContributionOffer> = offers.iter().collect();
        ordered.sort_by(|a, b| {
            (a.actor.as_str(), a.asset.as_str()).cmp(&(b.actor.as_str(), b.asset.as_str()))
        });
        let account = project_account(project_id, stage_id);
        let mut group: Option<String> = group_hint.map(|s| s.to_string());
        let mut accepted_out = Vec::new();
        let mut debited = BTreeMap::new();
        for offer in ordered {
            if !is_hex64(&offer.actor) {
                return Err(ProgressionError::BadActor);
            }
            if !P08_ASSETS.contains(&offer.asset.as_str()) || !targets.contains_key(&offer.asset) {
                return Err(ProgressionError::UnknownTargetItem);
            }
            if offer.requested <= 0 {
                return Err(ProgressionError::BadContribution("requested"));
            }
            let actor_group = economy.active_group(&offer.actor)?;
            if group.is_none() {
                group = Some(actor_group.clone());
            }
            let group_str = group.clone().unwrap();
            if actor_group != group_str {
                return Err(ProgressionError::WrongGroup);
            }
            {
                let st = self
                    .projects
                    .get_mut(project_id)
                    .and_then(|p| p.stages.get_mut(stage_id))
                    .ok_or(ProgressionError::UnknownStage)?;
                st.group = Some(group_str.clone());
            }
            let (remaining, already_accepted) = {
                let st = self
                    .projects
                    .get(project_id)
                    .and_then(|p| p.stages.get(stage_id))
                    .ok_or(ProgressionError::UnknownStage)?;
                let accepted = st.accepted.get(&offer.asset).copied().unwrap_or(0);
                let target = *targets.get(&offer.asset).unwrap();
                (target - accepted, accepted)
            };
            if remaining <= 0 {
                continue;
            }
            let available = economy.account_balance(
                &group_str,
                &Account::Player(offer.actor.clone()),
                &offer.asset,
            );
            let accepted = offer.requested.min(available).min(remaining);
            if accepted <= 0 {
                continue;
            }
            economy.contribute_community(&offer.actor, &account, &offer.asset, accepted)?;
            let (seq, receipt_id) = {
                let st = self
                    .projects
                    .get_mut(project_id)
                    .and_then(|p| p.stages.get_mut(stage_id))
                    .ok_or(ProgressionError::UnknownStage)?;
                st.accepted.insert(offer.asset.clone(), already_accepted + accepted);
                let seq = st.next_seq;
                st.next_seq += 1;
                let receipt_id = contribution_receipt_id(
                    &self.profile_id,
                    &self.season_id,
                    project_id,
                    stage_id,
                    &offer.actor,
                    &offer.asset,
                    seq,
                )?;
                let receipt = ContributionReceipt {
                    receipt_id: receipt_id.clone(),
                    project_id: project_id.to_string(),
                    stage_id: stage_id.to_string(),
                    actor: offer.actor.clone(),
                    asset: offer.asset.clone(),
                    requested: offer.requested,
                    accepted,
                    season_id: self.season_id.clone(),
                    group: group_str.clone(),
                    status: "active".into(),
                    refunded: false,
                    seq,
                };
                st.receipts.push(receipt.clone());
                self.contributions.push(receipt);
                (seq, receipt_id)
            };
            let _ = seq;
            *debited.entry(offer.asset.clone()).or_insert(0) += accepted;
            accepted_out.push(AcceptedContribution {
                actor: offer.actor.clone(),
                asset: offer.asset.clone(),
                requested: offer.requested,
                accepted,
                receipt_id: receipt_id.clone(),
            });
            let effect = ProgressionEffect::applied(
                "community_contribute",
                &offer.actor,
                project_id,
                &receipt_id,
            );
            self.process_effect(content, &effect, true)?;
            let ready = {
                let st = self
                    .projects
                    .get(project_id)
                    .and_then(|p| p.stages.get(stage_id))
                    .ok_or(ProgressionError::UnknownStage)?;
                stage_def
                    .targets
                    .iter()
                    .all(|(asset, amount)| st.accepted.get(asset).copied().unwrap_or(0) == *amount)
            };
            if ready {
                self.complete_project_stage(
                    content,
                    economy,
                    project_id,
                    stage_id,
                    &group_str,
                )?;
            }
        }
        // Restored states where all targets were already met complete once.
        let ready = {
            let st = self
                .projects
                .get(project_id)
                .and_then(|p| p.stages.get(stage_id))
                .ok_or(ProgressionError::UnknownStage)?;
            !st.completed
                && !st.cancelled
                && stage_def
                    .targets
                    .iter()
                    .all(|(asset, amount)| st.accepted.get(asset).copied().unwrap_or(0) == *amount)
        };
        if ready {
            let group_str = group
                .clone()
                .or_else(|| {
                    self.projects
                        .get(project_id)
                        .and_then(|p| p.stages.get(stage_id))
                        .and_then(|s| s.group.clone())
                })
                .ok_or(ProgressionError::WrongGroup)?;
            self.complete_project_stage(content, economy, project_id, stage_id, &group_str)?;
        }
        let st = self
            .projects
            .get(project_id)
            .and_then(|p| p.stages.get(stage_id))
            .ok_or(ProgressionError::UnknownStage)?;
        Ok(ContributionResult {
            project_id: project_id.to_string(),
            stage_id: stage_id.to_string(),
            accepted: accepted_out,
            debited,
            stage_completed: st.completed,
            already_complete: false,
            completion_receipt_id: st.completion_receipt_id.clone(),
            contributors: st.contributors.iter().cloned().collect(),
        })
    }

    pub fn cancel_project_stage(
        &mut self,
        content: &Content,
        economy: &mut EconomyState,
        project_id: &str,
        stage_id: &str,
    ) -> Result<CancelResult, ProgressionError> {
        let _ = Self::project_def(content, project_id, stage_id)?;
        let account = project_account(project_id, stage_id);
        let (completed, cancelled) = {
            let st = self
                .projects
                .get(project_id)
                .and_then(|p| p.stages.get(stage_id))
                .ok_or(ProgressionError::UnknownStage)?;
            (st.completed, st.cancelled)
        };
        if completed {
            return Err(ProgressionError::StageComplete);
        }
        if cancelled {
            return Ok(CancelResult {
                project_id: project_id.to_string(),
                stage_id: stage_id.to_string(),
                duplicate: true,
                cancelled: true,
                refunded: Vec::new(),
            });
        }
        let receipts: Vec<ContributionReceipt> = self
            .projects
            .get(project_id)
            .and_then(|p| p.stages.get(stage_id))
            .map(|s| s.receipts.clone())
            .unwrap_or_default();
        let mut refunded = Vec::new();
        for rec in &receipts {
            if rec.status != "active" {
                continue;
            }
            // Requires the additive P08 `refund_community` helper proposed in
            // reports/P11-integration.patch (project -> player, cancellation).
            economy.refund_community(
                &rec.group,
                &account,
                &rec.actor,
                &rec.asset,
                rec.accepted,
            )?;
            if let Some(mem) = self
                .contributions
                .iter_mut()
                .find(|r| r.receipt_id == rec.receipt_id)
            {
                mem.status = "refunded".into();
                mem.refunded = true;
            }
            if let Some(st) = self
                .projects
                .get_mut(project_id)
                .and_then(|p| p.stages.get_mut(stage_id))
            {
                if let Some(r) = st
                    .receipts
                    .iter_mut()
                    .find(|r| r.receipt_id == rec.receipt_id)
                {
                    r.status = "refunded".into();
                    r.refunded = true;
                }
            }
            refunded.push(RefundRecord {
                receipt_id: rec.receipt_id.clone(),
                actor: rec.actor.clone(),
                asset: rec.asset.clone(),
                amount: rec.accepted,
                season_id: rec.season_id.clone(),
            });
        }
        if let Some(st) = self
            .projects
            .get_mut(project_id)
            .and_then(|p| p.stages.get_mut(stage_id))
        {
            st.cancelled = true;
            st.cancelled_season_id = Some(self.season_id.clone());
        }
        Ok(CancelResult {
            project_id: project_id.to_string(),
            stage_id: stage_id.to_string(),
            duplicate: false,
            cancelled: true,
            refunded,
        })
    }

    pub fn contribution_memorial(&self, project_id: Option<&str>) -> Vec<ContributionReceipt> {
        let mut rows: Vec<ContributionReceipt> = self
            .contributions
            .iter()
            .filter(|r| project_id.map(|p| r.project_id == p).unwrap_or(true))
            .cloned()
            .collect();
        rows.sort_by(|a, b| {
            (&a.season_id, &a.project_id, &a.stage_id, a.seq).cmp(&(
                &b.season_id,
                &b.project_id,
                &b.stage_id,
                b.seq,
            ))
        });
        rows
    }
}

// ---- seasons and rewards ------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SeasonTrigger {
    Explicit,
    CertifiedEpoch(OperatorTick),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SeasonAdvance {
    pub previous_season_id: String,
    pub season_id: String,
    pub season_index: u32,
    pub archived: ArchivedSeason,
}

impl ProgressionState {
    pub fn advance_season(
        &mut self,
        content: &Content,
        trigger: &SeasonTrigger,
        economy: Option<&EconomyState>,
    ) -> Result<SeasonAdvance, ProgressionError> {
        match (&self.mode, trigger) {
            (ProgressionMode::Open, SeasonTrigger::Explicit) => {
                if self.season_objectives.len() < content.season.objectives_required {
                    return Err(ProgressionError::ObjectivesIncomplete);
                }
            }
            (ProgressionMode::Stewarded { p05_enabled: false }, _) => {
                return Err(ProgressionError::StewardedUnsupported);
            }
            (ProgressionMode::Stewarded { p05_enabled: true }, SeasonTrigger::CertifiedEpoch(tick)) => {
                let economy = economy.ok_or(ProgressionError::BadTrigger("economy required"))?;
                let index = economy.verify_operator_tick(tick)?;
                if let Some(previous) = self.epoch {
                    if index <= previous {
                        return Err(ProgressionError::StaleEpoch);
                    }
                }
                self.epoch = Some(index);
            }
            _ => return Err(ProgressionError::BadTrigger("transition")),
        }
        let player_levels: BTreeMap<String, (i64, u32)> = self
            .players
            .iter()
            .map(|(actor, p)| (actor.clone(), (p.xp, p.level)))
            .collect();
        let crop_cycle_count = self
            .crop_cycles
            .iter()
            .filter(|(k, _)| k.starts_with(&format!("{}|", self.season_id)))
            .map(|(_, v)| *v)
            .sum();
        let archived = ArchivedSeason {
            season_id: self.season_id.clone(),
            season_index: self.season_index,
            objectives: self.season_objectives.clone(),
            objective_count: self.season_objectives.len(),
            player_levels,
            contribution_count: self
                .contributions
                .iter()
                .filter(|c| c.season_id == self.season_id)
                .count(),
            crop_cycle_count,
        };
        self.archived_seasons.push(archived.clone());
        let previous_season_id = self.season_id.clone();
        self.season_index += 1;
        self.season_id = format!("{}.s{}", self.base_season_id, self.season_index);
        self.season_objectives.clear();
        self.crop_cycles.clear();
        Ok(SeasonAdvance {
            previous_season_id,
            season_id: self.season_id.clone(),
            season_index: self.season_index,
            archived,
        })
    }

    pub fn reward_receipt_for(
        &self,
        content: &Content,
        reward_id: &str,
        actor: &str,
        group: &str,
        realm: &str,
    ) -> Result<SourceReceipt, ProgressionError> {
        let reward = content
            .rewards
            .get(reward_id)
            .ok_or(ProgressionError::UnknownReward)?;
        if !is_hex64(actor) {
            return Err(ProgressionError::BadActor);
        }
        let receipt_id = reward_receipt_id(&self.profile_id, reward_id, actor)?;
        Ok(SourceReceipt {
            source: reward.source,
            receipt_id,
            group: group.to_string(),
            realm: realm.to_string(),
            actor: actor.to_string(),
            asset: reward.asset.clone(),
            amount: reward.amount as u64,
            issuer: String::new(),
            signature: String::new(),
        })
    }

    pub fn claim_reward(
        &mut self,
        content: &Content,
        economy: &mut EconomyState,
        reward_id: &str,
        receipt: &SourceReceipt,
    ) -> Result<RewardGrant, ProgressionError> {
        let reward = content
            .rewards
            .get(reward_id)
            .ok_or(ProgressionError::UnknownReward)?;
        if receipt.source != reward.source
            || receipt.asset != reward.asset
            || receipt.amount != reward.amount as u64
        {
            return Err(ProgressionError::RewardMismatch("fields"));
        }
        if !is_hex64(&receipt.actor) {
            return Err(ProgressionError::BadActor);
        }
        let expected_id = reward_receipt_id(&self.profile_id, reward_id, &receipt.actor)?;
        if receipt.receipt_id != expected_id {
            return Err(ProgressionError::RewardMismatch("receiptId"));
        }
        if receipt.issuer.is_empty() || receipt.signature.is_empty() {
            return Err(ProgressionError::BadReceipt("issuer/signature"));
        }
        let key = format!("{}|{}", reward_id, receipt.actor);
        if self.reward_claims.contains_key(&key) {
            return Err(ProgressionError::RewardAlreadyClaimed);
        }
        let grant = economy.grant_source_reward(receipt)?;
        self.reward_claims.insert(
            key,
            RewardClaim {
                receipt_id: receipt.receipt_id.clone(),
                reward_id: reward_id.to_string(),
                actor: receipt.actor.clone(),
                season_id: self.season_id.clone(),
                group: receipt.group.clone(),
            },
        );
        Ok(grant)
    }

    pub fn migrate_content(
        &mut self,
        prev: &Content,
        next: &Content,
    ) -> Result<(), ProgressionError> {
        validate_content_update(prev, next)?;
        let next_ids: BTreeSet<&str> = next.quests.iter().map(|q| q.id.as_str()).collect();
        let mig: BTreeMap<&str, &str> = next
            .migrations
            .iter()
            .map(|m| (m.from.as_str(), m.to.as_str()))
            .collect();
        for player in self.players.values_mut() {
            let mut quests: BTreeMap<String, QuestProgress> = BTreeMap::new();
            for (id, value) in &player.quests {
                if next_ids.contains(id.as_str()) {
                    quests.insert(id.clone(), value.clone());
                } else if let Some(to) = mig.get(id.as_str()) {
                    if next_ids.contains(*to) && (value.complete || value.active) {
                        quests.insert((*to).to_string(), value.clone());
                    }
                } else if value.complete || value.active {
                    return Err(ProgressionError::MissingQuestMigration("active quest"));
                }
            }
            for q in &next.quests {
                quests.entry(q.id.clone()).or_insert_with(|| {
                    let mut steps = BTreeMap::new();
                    for st in &q.steps {
                        steps.insert(st.id.clone(), QuestStepProgress::default());
                    }
                    QuestProgress {
                        active: false,
                        complete: false,
                        complete_season_id: None,
                        receipt_id: None,
                        steps,
                    }
                });
            }
            player.quests = quests;
        }
        self.content_version = next.content_version.clone();
        Ok(())
    }
}

// ---- balance simulation -------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PathSeason {
    pub season: u32,
    pub xp_gained: i64,
    pub xp: i64,
    pub level: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PathSimulation {
    pub path: String,
    pub xp_per_season: i64,
    pub seasons: Vec<PathSeason>,
    pub seasons_to_level10: Option<u32>,
    pub meets_all_thresholds: bool,
}

fn event_amount(content: &Content, event: &str) -> i64 {
    content.rule_by_event.get(event).map(|r| r.amount).unwrap_or(0)
}

pub fn simulate_balance(content: &Content) -> Vec<PathSimulation> {
    let caps = &content.caps;
    let objective_xp = event_amount(content, "season_objective") * content.season.objectives_required as i64;
    let one_time_quest_xp = content.quests.len() as i64 * event_amount(content, "quest_complete");
    let paths = [
        (
            "explorer",
            caps.landmarks * event_amount(content, "landmark_discover")
                + caps.expedition_runs * event_amount(content, "expedition_complete")
                + caps.story_grants * event_amount(content, "story_grant"),
        ),
        (
            "builder",
            caps.building_types * event_amount(content, "building_complete")
                + caps.coop_stages * event_amount(content, "project_stage"),
        ),
        (
            "cultivator",
            caps.crop_projects
                * caps.crop_cycles_per_project
                * event_amount(content, "crop_cycle"),
        ),
    ];
    let mut out = Vec::new();
    for (path, per_season) in paths {
        let mut xp = 0i64;
        let mut seasons = Vec::new();
        let mut first_level10 = None;
        for season in 1..=12u32 {
            let gain = per_season + objective_xp + if season == 1 { one_time_quest_xp } else { 0 };
            xp = (xp + gain).min(MAX_XP);
            let level = level_for_xp(xp).unwrap_or(1);
            seasons.push(PathSeason {
                season,
                xp_gained: gain,
                xp,
                level,
            });
            if level == MAX_LEVEL {
                first_level10 = Some(season);
                break;
            }
        }
        // Also verify thresholds directly with a monotonic walk across seasons.
        let mut walk_xp = 0i64;
        let mut walk_level = 1u32;
        let mut meets = false;
        for season in 1..=12u32 {
            let gain = per_season + objective_xp + if season == 1 { one_time_quest_xp } else { 0 };
            walk_xp = (walk_xp + gain).min(MAX_XP);
            walk_level = level_for_xp(walk_xp).unwrap_or(walk_level);
            if walk_level == MAX_LEVEL {
                meets = true;
                break;
            }
        }
        out.push(PathSimulation {
            path: path.to_string(),
            xp_per_season: per_season + objective_xp,
            seasons,
            seasons_to_level10: first_level10,
            meets_all_thresholds: meets && first_level10.is_some(),
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::v2::economy::EconomyState;
    use crate::v2::profile::{Profile, ProfileType};

    const REGISTRY: &str = include_str!("../../../../content/seasons/registry.json");
    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const C: &str = "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd";
    const PROFILE_ID: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

    fn content() -> Content {
        validate_content(REGISTRY).unwrap()
    }

    fn open_economy() -> (Profile, EconomyState) {
        let profile = Profile::open("p11-test", 7351, 1, 2, false).unwrap();
        let economy = EconomyState::new(&profile, true).unwrap();
        (profile, economy)
    }

    #[test]
    fn fw034_level_thresholds_and_checked_math() {
        assert_eq!(total_xp_for_level(2).unwrap(), 50);
        assert_eq!(total_xp_for_level(3).unwrap(), 150);
        assert_eq!(total_xp_for_level(10).unwrap(), 2250);
        for (xp, level) in [(49, 1), (50, 2), (149, 2), (150, 3), (2250, 10)] {
            assert_eq!(level_for_xp(xp).unwrap(), level);
        }
        assert!(level_for_xp(-1).is_err());
        assert!(level_for_xp(2251).is_err());
        assert!(total_xp_for_level(0).is_err());
        assert!(total_xp_for_level(11).is_err());
    }

    #[test]
    fn content_registry_valid_and_cycle_rejected() {
        let c = content();
        assert_eq!(c.quests.len(), 12);
        assert_eq!(c.projects.len(), 3);
        assert_eq!(c.unlocks.len(), 10);
        let first = c.quests.iter().find(|q| q.kind == "first_session").unwrap();
        assert_eq!(first.steps.len(), 5);
        let mut raw: Value = serde_json::from_str(REGISTRY).unwrap();
        raw["quests"][1]["prerequisites"] = json!(["q_builder_path"]);
        raw["quests"][2]["prerequisites"] = json!(["q_explorer_path"]);
        assert_eq!(
            parse_content_value(&raw).unwrap_err().code(),
            "QUEST_CYCLE"
        );
    }

    #[test]
    fn effects_are_idempotent_and_reject_client_xp() {
        let c = content();
        let mut state =
            ProgressionState::new(&c, PROFILE_ID, ProgressionMode::Open).unwrap();
        let rejected = state
            .apply_effect(&c, &ProgressionEffect {
                kind: "gather".into(),
                actor: A.into(),
                detail: "wood".into(),
                source_id: "g1".into(),
                command_status: "rejected".into(),
            })
            .unwrap();
        assert_eq!(rejected.granted_xp, 0);
        let e1 = state
            .apply_effect(&c, &ProgressionEffect::applied("landmark_discover", A, "harbor_light", "l1"))
            .unwrap();
        assert_eq!(e1.direct_xp, 10);
        let e2 = state
            .apply_effect(&c, &ProgressionEffect::applied("landmark_discover", A, "harbor_light", "l2"))
            .unwrap();
        assert!(e2.duplicate);
        assert_eq!(e2.direct_xp, 0);
        assert!(state
            .apply_effect(&c, &ProgressionEffect::applied("quest_complete", A, "q_first_landing", "q1"))
            .is_err());
    }

    #[test]
    fn fw035_exact_contribution_reserves_only_needed() {
        let c = content();
        let (_profile, mut economy) = open_economy();
        economy.ensure_player(C, "haven");
        economy.ensure_player(A, "haven");
        economy.ensure_player(B, "haven");
        economy.mint_genesis(C, "wood", 28).unwrap();
        economy.mint_genesis(C, "stone", 15).unwrap();
        economy.mint_genesis(A, "wood", 10).unwrap();
        economy.mint_genesis(B, "wood", 10).unwrap();
        let mut state =
            ProgressionState::new(&c, PROFILE_ID, ProgressionMode::Open).unwrap();
        let pre = state
            .contribute_project(
                &c,
                &mut economy,
                "p_harbor_beacon",
                "s1",
                &[
                    ContributionOffer { actor: C.into(), asset: "wood".into(), requested: 28 },
                    ContributionOffer { actor: C.into(), asset: "stone".into(), requested: 15 },
                ],
                None,
            )
            .unwrap();
        assert!(!pre.stage_completed);
        let result = state
            .contribute_project(
                &c,
                &mut economy,
                "p_harbor_beacon",
                "s1",
                &[
                    ContributionOffer { actor: A.into(), asset: "wood".into(), requested: 5 },
                    ContributionOffer { actor: B.into(), asset: "wood".into(), requested: 5 },
                ],
                None,
            )
            .unwrap();
        assert_eq!(result.accepted.len(), 1);
        assert_eq!(result.accepted[0].actor, A);
        assert_eq!(result.accepted[0].accepted, 2);
        assert_eq!(result.debited.get("wood"), Some(&2));
        assert!(result.stage_completed);
        assert_eq!(
            economy.account_balance("atlas-core", &Account::Player(A.into()), "wood"),
            8
        );
        assert_eq!(
            economy.account_balance("atlas-core", &Account::Player(B.into()), "wood"),
            10
        );
        let report = economy.balance_report().unwrap();
        assert_eq!(report.terminal_escrow_ok, true);
        let repeat = state
            .contribute_project(
                &c,
                &mut economy,
                "p_harbor_beacon",
                "s1",
                &[ContributionOffer { actor: B.into(), asset: "wood".into(), requested: 5 }],
                None,
            )
            .unwrap();
        assert!(repeat.already_complete);
        assert!(repeat.accepted.is_empty());
    }

    #[test]
    fn cancellation_refunds_once_and_memorial_remains() {
        let c = content();
        let (_profile, mut economy) = open_economy();
        economy.ensure_player(A, "haven");
        economy.ensure_player(B, "haven");
        economy.mint_genesis(A, "seed", 10).unwrap();
        economy.mint_genesis(B, "grain", 5).unwrap();
        let mut state =
            ProgressionState::new(&c, PROFILE_ID, ProgressionMode::Open).unwrap();
        state
            .contribute_project(
                &c,
                &mut economy,
                "p_grove_sanctuary",
                "s1",
                &[ContributionOffer { actor: A.into(), asset: "seed".into(), requested: 4 }],
                None,
            )
            .unwrap();
        state
            .contribute_project(
                &c,
                &mut economy,
                "p_grove_sanctuary",
                "s1",
                &[ContributionOffer { actor: A.into(), asset: "seed".into(), requested: 6 }],
                None,
            )
            .unwrap();
        state
            .contribute_project(
                &c,
                &mut economy,
                "p_grove_sanctuary",
                "s1",
                &[ContributionOffer { actor: B.into(), asset: "grain".into(), requested: 5 }],
                None,
            )
            .unwrap();
        let refund = state
            .cancel_project_stage(&c, &mut economy, "p_grove_sanctuary", "s1")
            .unwrap();
        assert_eq!(refund.refunded.len(), 3);
        let second = state
            .cancel_project_stage(&c, &mut economy, "p_grove_sanctuary", "s1")
            .unwrap();
        assert!(second.duplicate);
        assert!(second.refunded.is_empty());
        assert_eq!(
            economy.account_balance("atlas-core", &Account::Player(A.into()), "seed"),
            10
        );
        assert_eq!(state.contribution_memorial(Some("p_grove_sanctuary")).len(), 3);
    }

    #[test]
    fn fw036_builder_and_seasons_and_snapshot_roundtrip() {
        let c = content();
        let mut state =
            ProgressionState::new(&c, PROFILE_ID, ProgressionMode::Open).unwrap();
        let effects = [
            ("gather", "wood", "g1"), ("gather", "wood", "g2"),
            ("gather", "fiber", "f1"), ("gather", "fiber", "f2"),
            ("craft", "plank", "c1"), ("building_complete", "hut", "b1"),
            ("landmark_discover", "harbor_light", "l1"),
            ("building_complete", "farm", "bf"),
            ("building_complete", "mill", "bm"),
            ("building_complete", "bridge", "bb"),
            ("building_complete", "beacon", "bn"),
            ("building_complete", "portal", "bp"),
        ];
        for (kind, detail, src) in effects {
            state
                .apply_effect(&c, &ProgressionEffect::applied(kind, A, detail, src))
                .unwrap();
        }
        let player = state.player(A).unwrap();
        assert!(player.quests["q_restoration_ending"].complete);
        assert!(player.stories.is_empty());
        let snapshot = state.snapshot_json().unwrap();
        let restored = ProgressionState::restore_snapshot(&snapshot).unwrap();
        assert_eq!(state, restored);
        // Reach the required eight season objectives, then advance explicitly.
        for (kind, detail, src) in [
            ("crop_cycle", "farm_haven", "cy-1"),
            ("story_grant", "story.tidewash", "story.tidewash"),
            ("expedition_complete", "tidewash_loop", "run-1"),
        ] {
            state
                .apply_effect(&c, &ProgressionEffect::applied(kind, A, detail, src))
                .unwrap();
        }
        assert!(state.season_objectives.len() >= c.season.objectives_required);
        assert!(state
            .advance_season(&c, &SeasonTrigger::Explicit, None)
            .is_ok());
        assert_eq!(state.season_index, 1);
        assert!(state.season_objectives.is_empty());
        assert_eq!(state.player(A).unwrap().level, player.level);
    }

    #[test]
    fn balance_simulation_reaches_level_10_for_every_path() {
        let c = content();
        let sims = simulate_balance(&c);
        assert_eq!(sims.len(), 3);
        for sim in sims {
            assert!(sim.meets_all_thresholds, "{}", sim.path);
            assert!(sim.seasons_to_level10.is_some(), "{}", sim.path);
        }
    }
}
