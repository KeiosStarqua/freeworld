//! P10 NPCs and cooperative encounters: deterministic turn-based PvE,
//! content validation, reproducible NPC placement, P06 reach/route gating,
//! P07 visibility hooks, P08 typed reward receipts and P09 state hooks.
//!
//! Wired into rules/v2/mod.rs by P16; the frozen docs/protocol-v2.md fixture
//! version 1 packet schema is unchanged. Balance defaults are proposed and
//! pinned by `tests/encounters/golden-vectors.json`. Rust tests are embedded
//! below but were not compiled/run in this environment.

use super::codec::{canonical_value_string, sha256_hex};
use super::economy::{
    EconomyError, EconomyState, OperatorTick, RewardGrant, RewardSource, SourceReceipt,
};
use super::motion::{
    check_interaction, find_route, tile_center, InteractionKind, MotionError, MotionWorld, Tile,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const ENCOUNTER_FORMAT_VERSION: u32 = 1;
pub const CONTENT_SCHEMA: &str = "freeworld.encounters.content.v1";
pub const MAX_CONTENT_BYTES: usize = 65_536;
pub const MAX_PARTY: usize = 4;
pub const PLAYER_MAX_HP: i32 = 12;
pub const PLAYER_ATTACK: i32 = 5;
pub const ENEMY_ARMOR: i32 = 2;
pub const ENEMY_DAMAGE: i32 = 5;
pub const ASSIST_BONUS: i32 = 2;
pub const MEND_HEAL: i32 = 3;
pub const MAX_TURNS: u32 = 20;
pub const MAX_STAGES: usize = 4;
pub const MAX_REWARD_SLOTS: usize = 4;
pub const MAX_TEXT_CHARS: usize = 160;
pub const MAX_TUTORIAL_STEPS: usize = 8;
pub const MAX_PEACEFUL_STEPS: usize = 6;
pub const NPC_FALLBACK_RADIUS: i32 = 6;

pub const ENCOUNTER_STATE_FIELDS: &[&str] = &[
    "id",
    "profile_id",
    "seed",
    "realm",
    "site",
    "generation",
    "content_version",
    "encounter_def",
    "phase",
    "turn",
    "enemy_stage",
    "enemy_hp",
    "enemy_armor",
    "telegraph",
    "members",
    "continue_required",
    "continue_votes",
    "story_granted",
    "won",
    "peaceful",
    "last_resolved",
    "closed_reason",
    "deadline_tick",
    "deadline_guards",
    "peaceful_steps",
    "manifest",
];

pub fn encounter_snapshot_fields() -> Vec<&'static str> {
    ENCOUNTER_STATE_FIELDS.to_vec()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EncounterError {
    BadContent,
    ContentTooLarge,
    UnknownContent,
    UnknownNpc,
    BadParty,
    DuplicateParticipant,
    BadParticipant,
    BadProfile,
    BadRealm,
    BadSite,
    WrongRealm,
    BadPhase,
    BadAction,
    StaleTurn,
    NotMember,
    NotActive,
    ChoiceConflict,
    Absent,
    PendingChoices,
    AbsentBlocks,
    VoteRequired,
    VoteConflict,
    VoteNotRequired,
    BadPeacefulSteps,
    NoDeadline,
    BadDeadline,
    TickBeforeDeadline,
    NoReward,
    AlreadyRewarded,
    UnknownSlot,
    RewardMismatch(&'static str),
    HiddenContent,
    Unreachable,
    ParallelRun,
    DuplicateRun,
    UnknownEncounter,
    Motion(&'static str),
    Economy(EconomyError),
}

impl EncounterError {
    pub fn code(&self) -> &'static str {
        match self {
            EncounterError::BadContent => "BAD_CONTENT",
            EncounterError::ContentTooLarge => "BAD_CONTENT",
            EncounterError::UnknownContent => "UNKNOWN_CONTENT",
            EncounterError::UnknownNpc => "UNKNOWN_NPC",
            EncounterError::BadParty => "BAD_PARTY",
            EncounterError::DuplicateParticipant => "DUPLICATE_PARTICIPANT",
            EncounterError::BadParticipant => "BAD_PARTICIPANT",
            EncounterError::BadProfile => "BAD_PROFILE",
            EncounterError::BadRealm => "BAD_REALM",
            EncounterError::BadSite => "BAD_SITE",
            EncounterError::WrongRealm => "WRONG_REALM",
            EncounterError::BadPhase => "BAD_PHASE",
            EncounterError::BadAction => "BAD_ACTION",
            EncounterError::StaleTurn => "STALE_TURN",
            EncounterError::NotMember => "NOT_MEMBER",
            EncounterError::NotActive => "NOT_ACTIVE",
            EncounterError::ChoiceConflict => "CHOICE_CONFLICT",
            EncounterError::Absent => "ABSENT",
            EncounterError::PendingChoices => "PENDING_CHOICES",
            EncounterError::AbsentBlocks => "ABSENT_BLOCKS",
            EncounterError::VoteRequired => "VOTE_REQUIRED",
            EncounterError::VoteConflict => "VOTE_CONFLICT",
            EncounterError::VoteNotRequired => "VOTE_NOT_REQUIRED",
            EncounterError::BadPeacefulSteps => "BAD_PEACEFUL_STEPS",
            EncounterError::NoDeadline => "NO_DEADLINE",
            EncounterError::BadDeadline => "BAD_DEADLINE",
            EncounterError::TickBeforeDeadline => "TICK_BEFORE_DEADLINE",
            EncounterError::NoReward => "NO_REWARD",
            EncounterError::AlreadyRewarded => "ALREADY_REWARDED",
            EncounterError::UnknownSlot => "UNKNOWN_SLOT",
            EncounterError::RewardMismatch(_) => "REWARD_MISMATCH",
            EncounterError::HiddenContent => "HIDDEN_CONTENT",
            EncounterError::Unreachable => "UNREACHABLE",
            EncounterError::ParallelRun => "PARALLEL_RUN",
            EncounterError::DuplicateRun => "DUPLICATE_RUN",
            EncounterError::UnknownEncounter => "UNKNOWN_ENCOUNTER",
            EncounterError::Motion(code) => code,
            EncounterError::Economy(err) => err.code(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EncounterPhase {
    Dormant,
    Telegraph,
    Collect,
    Resolve,
    Reward,
    Retreat,
    Closed,
}

impl EncounterPhase {
    pub fn as_str(self) -> &'static str {
        match self {
            EncounterPhase::Dormant => "dormant",
            EncounterPhase::Telegraph => "telegraph",
            EncounterPhase::Collect => "collect",
            EncounterPhase::Resolve => "resolve",
            EncounterPhase::Reward => "reward",
            EncounterPhase::Retreat => "retreat",
            EncounterPhase::Closed => "closed",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum EncounterAction {
    Strike,
    Guard,
    Mend,
    Assist,
    Retreat,
}

impl EncounterAction {
    pub fn as_str(self) -> &'static str {
        match self {
            EncounterAction::Strike => "strike",
            EncounterAction::Guard => "guard",
            EncounterAction::Mend => "mend",
            EncounterAction::Assist => "assist",
            EncounterAction::Retreat => "retreat",
        }
    }
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "strike" => Some(EncounterAction::Strike),
            "guard" => Some(EncounterAction::Guard),
            "mend" => Some(EncounterAction::Mend),
            "assist" => Some(EncounterAction::Assist),
            "retreat" => Some(EncounterAction::Retreat),
            _ => None,
        }
    }
    pub fn threat_gain(self) -> i32 {
        match self {
            EncounterAction::Strike => 3,
            EncounterAction::Guard => 1,
            EncounterAction::Mend => 1,
            EncounterAction::Assist => 1,
            EncounterAction::Retreat => 0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MemberStatus {
    Active,
    Retreated,
    Exited,
}

impl MemberStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            MemberStatus::Active => "active",
            MemberStatus::Retreated => "retreated",
            MemberStatus::Exited => "exited",
        }
    }
}

// ---------------------------------------------------------------------------
// Content registry
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Limits {
    pub max_party: usize,
    pub max_turns: u32,
    pub max_reward_slots: usize,
    pub max_stages: usize,
    pub max_text_chars: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BiomeDef {
    pub id: String,
    pub name: String,
    pub realm: String,
    pub kind: String,
    pub description: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContentLine {
    pub code: String,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NpcDef {
    pub id: String,
    pub name: String,
    pub role: String,
    pub realm: String,
    pub biome: String,
    pub anchor: Tile,
    pub teaches: String,
    pub unlocks: String,
    pub story_id: String,
    pub tutorial: Vec<String>,
    pub lines: Vec<ContentLine>,
    pub points_to_encounter: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TelegraphDef {
    pub id: String,
    pub code: String,
    pub text: String,
    pub damage: i32,
    pub icon: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StageDef {
    pub id: String,
    pub name: String,
    pub max_hp: i32,
    pub armor: i32,
    pub pattern: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpponentDef {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub biome: String,
    pub stages: Vec<StageDef>,
    pub telegraphs: Vec<TelegraphDef>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DropDef {
    pub slot: String,
    pub asset: String,
    pub amount: i32,
    pub source: RewardSource,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PeacefulDef {
    pub steps: Vec<String>,
    pub story_id: String,
    pub lines: Vec<ContentLine>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EncounterDef {
    pub id: String,
    pub name: String,
    pub biome: String,
    pub realm: String,
    pub site: String,
    pub site_tile: Tile,
    pub opponent: String,
    pub difficulty: i32,
    pub story_id: String,
    pub drop_table: Vec<DropDef>,
    pub peaceful: PeacefulDef,
    pub tutorial: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Registry {
    pub schema: String,
    pub content_version: String,
    pub limits: Limits,
    pub biomes: BTreeMap<String, BiomeDef>,
    pub npcs: BTreeMap<String, NpcDef>,
    pub opponents: BTreeMap<String, OpponentDef>,
    pub encounters: BTreeMap<String, EncounterDef>,
}

fn is_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 32
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
}

fn is_story_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 48
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'.')
}

fn is_hex64(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn expect_obj<'a>(value: &'a Value, label: &str) -> Result<&'a Map<String, Value>, EncounterError> {
    value.as_object().ok_or(EncounterError::BadContent).map(|_| {
        let _ = label;
        value.as_object().unwrap()
    })
}

fn check_keys(
    obj: &Map<String, Value>,
    required: &[&str],
    optional: &[&str],
) -> Result<(), EncounterError> {
    for key in obj.keys() {
        if !required.contains(&key.as_str()) && !optional.contains(&key.as_str()) {
            return Err(EncounterError::BadContent);
        }
    }
    for key in required {
        if !obj.contains_key(*key) {
            return Err(EncounterError::BadContent);
        }
    }
    Ok(())
}

fn content_text(value: &Value, max: usize) -> Result<String, EncounterError> {
    let s = value.as_str().ok_or(EncounterError::BadContent)?;
    if s.is_empty() || s.chars().count() > max {
        return Err(EncounterError::BadContent);
    }
    if !s.bytes().all(|b| (0x20..=0x7e).contains(&b)) {
        return Err(EncounterError::BadContent);
    }
    Ok(s.to_string())
}

fn content_id(value: &Value) -> Result<String, EncounterError> {
    let s = value.as_str().ok_or(EncounterError::BadContent)?;
    if !is_id(s) {
        return Err(EncounterError::BadContent);
    }
    Ok(s.to_string())
}

fn content_int(value: &Value, min: i64, max: i64) -> Result<i64, EncounterError> {
    let n = value.as_i64().ok_or(EncounterError::BadContent)?;
    if n < min || n > max {
        return Err(EncounterError::BadContent);
    }
    Ok(n)
}

fn content_array<'a>(
    value: &'a Value,
    min: usize,
    max: usize,
) -> Result<&'a Vec<Value>, EncounterError> {
    let arr = value.as_array().ok_or(EncounterError::BadContent)?;
    if arr.len() < min || arr.len() > max {
        return Err(EncounterError::BadContent);
    }
    Ok(arr)
}

fn parse_lines(value: &Value) -> Result<Vec<ContentLine>, EncounterError> {
    let mut out = Vec::new();
    for line in content_array(value, 1, 4)? {
        let obj = expect_obj(line, "line")?;
        check_keys(obj, &["code", "text"], &[])?;
        let code = obj
            .get("code")
            .and_then(|v| v.as_str())
            .ok_or(EncounterError::BadContent)?;
        if code.is_empty()
            || code.len() > 48
            || !code
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
        {
            return Err(EncounterError::BadContent);
        }
        out.push(ContentLine {
            code: code.to_string(),
            text: content_text(obj.get("text").ok_or(EncounterError::BadContent)?, MAX_TEXT_CHARS)?,
        });
    }
    Ok(out)
}

fn parse_tile(value: &Value) -> Result<Tile, EncounterError> {
    let obj = expect_obj(value, "tile")?;
    check_keys(obj, &["x", "z"], &[])?;
    let x = content_int(obj.get("x").ok_or(EncounterError::BadContent)?, -72, 72)?;
    let z = content_int(obj.get("z").ok_or(EncounterError::BadContent)?, -72, 72)?;
    Ok(Tile {
        x: x as i32,
        z: z as i32,
    })
}

impl Registry {
    pub fn embedded() -> Result<Self, EncounterError> {
        Self::from_json(include_str!("../../../../content/encounters/registry.json"))
    }

    pub fn from_json(input: &str) -> Result<Self, EncounterError> {
        if input.len() > MAX_CONTENT_BYTES {
            return Err(EncounterError::ContentTooLarge);
        }
        let raw: Value = serde_json::from_str(input).map_err(|_| EncounterError::BadContent)?;
        let root = expect_obj(&raw, "registry")?;
        check_keys(
            root,
            &[
                "schema",
                "content_version",
                "limits",
                "biomes",
                "npcs",
                "opponents",
                "encounters",
            ],
            &[],
        )?;
        let schema = root
            .get("schema")
            .and_then(|v| v.as_str())
            .ok_or(EncounterError::BadContent)?
            .to_string();
        if schema != CONTENT_SCHEMA {
            return Err(EncounterError::BadContent);
        }
        let content_version = root
            .get("content_version")
            .map(|v| content_text(v, 48))
            .transpose()?
            .ok_or(EncounterError::BadContent)?;
        if !content_version
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'_' || b == b'-')
        {
            return Err(EncounterError::BadContent);
        }
        let limits_obj = expect_obj(
            root.get("limits").ok_or(EncounterError::BadContent)?,
            "limits",
        )?;
        check_keys(
            limits_obj,
            &[
                "max_party",
                "max_turns",
                "max_reward_slots",
                "max_stages",
                "max_text_chars",
            ],
            &[],
        )?;
        let limits = Limits {
            max_party: content_int(
                limits_obj.get("max_party").ok_or(EncounterError::BadContent)?,
                1,
                MAX_PARTY as i64,
            )? as usize,
            max_turns: content_int(
                limits_obj.get("max_turns").ok_or(EncounterError::BadContent)?,
                1,
                MAX_TURNS as i64,
            )? as u32,
            max_reward_slots: content_int(
                limits_obj
                    .get("max_reward_slots")
                    .ok_or(EncounterError::BadContent)?,
                0,
                MAX_REWARD_SLOTS as i64,
            )? as usize,
            max_stages: content_int(
                limits_obj.get("max_stages").ok_or(EncounterError::BadContent)?,
                1,
                MAX_STAGES as i64,
            )? as usize,
            max_text_chars: content_int(
                limits_obj
                    .get("max_text_chars")
                    .ok_or(EncounterError::BadContent)?,
                16,
                MAX_TEXT_CHARS as i64,
            )? as usize,
        };
        if limits.max_party != MAX_PARTY
            || limits.max_turns != MAX_TURNS
            || limits.max_reward_slots != MAX_REWARD_SLOTS
            || limits.max_stages != MAX_STAGES
            || limits.max_text_chars != MAX_TEXT_CHARS
        {
            return Err(EncounterError::BadContent);
        }

        let mut biomes = BTreeMap::new();
        for item in content_array(
            root.get("biomes").ok_or(EncounterError::BadContent)?,
            1,
            8,
        )? {
            let obj = expect_obj(item, "biome")?;
            check_keys(obj, &["id", "name", "realm", "kind", "description"], &[])?;
            let id = content_id(obj.get("id").ok_or(EncounterError::BadContent)?)?;
            if biomes.contains_key(&id) {
                return Err(EncounterError::BadContent);
            }
            let kind = obj
                .get("kind")
                .and_then(|v| v.as_str())
                .ok_or(EncounterError::BadContent)?;
            if !matches!(kind, "grove" | "shore" | "ruin") {
                return Err(EncounterError::BadContent);
            }
            let def = BiomeDef {
                id: id.clone(),
                name: content_text(obj.get("name").ok_or(EncounterError::BadContent)?, 48)?,
                realm: content_id(obj.get("realm").ok_or(EncounterError::BadContent)?)?,
                kind: kind.to_string(),
                description: content_text(
                    obj.get("description").ok_or(EncounterError::BadContent)?,
                    160,
                )?,
            };
            biomes.insert(id, def);
        }

        let mut npcs = BTreeMap::new();
        for item in content_array(root.get("npcs").ok_or(EncounterError::BadContent)?, 3, 3)? {
            let obj = expect_obj(item, "npc")?;
            check_keys(
                obj,
                &[
                    "id",
                    "name",
                    "role",
                    "realm",
                    "biome",
                    "anchor",
                    "teaches",
                    "unlocks",
                    "story_id",
                    "tutorial",
                    "lines",
                ],
                &["points_to_encounter"],
            )?;
            let id = content_id(obj.get("id").ok_or(EncounterError::BadContent)?)?;
            if npcs.contains_key(&id) {
                return Err(EncounterError::BadContent);
            }
            let role = obj
                .get("role")
                .and_then(|v| v.as_str())
                .ok_or(EncounterError::BadContent)?;
            if !matches!(role, "harbor_guide" | "gardener" | "cartographer") {
                return Err(EncounterError::BadContent);
            }
            let realm = content_id(obj.get("realm").ok_or(EncounterError::BadContent)?)?;
            let biome = content_id(obj.get("biome").ok_or(EncounterError::BadContent)?)?;
            let biome_def = biomes.get(&biome).ok_or(EncounterError::BadContent)?;
            if biome_def.realm != realm {
                return Err(EncounterError::BadContent);
            }
            let story_raw = obj
                .get("story_id")
                .and_then(|v| v.as_str())
                .ok_or(EncounterError::BadContent)?;
            if !is_story_id(story_raw) {
                return Err(EncounterError::BadContent);
            }
            let mut tutorial = Vec::new();
            for step in content_array(
                obj.get("tutorial").ok_or(EncounterError::BadContent)?,
                1,
                MAX_TUTORIAL_STEPS,
            )? {
                tutorial.push(content_text(step, MAX_TEXT_CHARS)?);
            }
            let points_to_encounter = match obj.get("points_to_encounter") {
                Some(v) => Some(content_id(v)?),
                None => None,
            };
            let def = NpcDef {
                id: id.clone(),
                name: content_text(obj.get("name").ok_or(EncounterError::BadContent)?, 48)?,
                role: role.to_string(),
                realm,
                biome,
                anchor: parse_tile(obj.get("anchor").ok_or(EncounterError::BadContent)?)?,
                teaches: content_id(obj.get("teaches").ok_or(EncounterError::BadContent)?)?,
                unlocks: content_id(obj.get("unlocks").ok_or(EncounterError::BadContent)?)?,
                story_id: story_raw.to_string(),
                tutorial,
                lines: parse_lines(obj.get("lines").ok_or(EncounterError::BadContent)?)?,
                points_to_encounter,
            };
            npcs.insert(id, def);
        }

        let mut opponents = BTreeMap::new();
        for item in content_array(
            root.get("opponents").ok_or(EncounterError::BadContent)?,
            4,
            4,
        )? {
            let obj = expect_obj(item, "opponent")?;
            check_keys(
                obj,
                &["id", "name", "kind", "biome", "stages", "telegraphs"],
                &[],
            )?;
            let id = content_id(obj.get("id").ok_or(EncounterError::BadContent)?)?;
            if opponents.contains_key(&id) {
                return Err(EncounterError::BadContent);
            }
            let kind = obj
                .get("kind")
                .and_then(|v| v.as_str())
                .ok_or(EncounterError::BadContent)?;
            if !matches!(kind, "standard" | "guardian") {
                return Err(EncounterError::BadContent);
            }
            let biome = content_id(obj.get("biome").ok_or(EncounterError::BadContent)?)?;
            if !biomes.contains_key(&biome) {
                return Err(EncounterError::BadContent);
            }
            let mut telegraphs = Vec::new();
            let mut tele_ids = BTreeSet::new();
            for t in content_array(
                obj.get("telegraphs").ok_or(EncounterError::BadContent)?,
                1,
                8,
            )? {
                let tobj = expect_obj(t, "telegraph")?;
                check_keys(tobj, &["id", "code", "text", "damage", "icon"], &[])?;
                let tid = content_id(tobj.get("id").ok_or(EncounterError::BadContent)?)?;
                if !tele_ids.insert(tid.clone()) {
                    return Err(EncounterError::BadContent);
                }
                let code = tobj
                    .get("code")
                    .and_then(|v| v.as_str())
                    .ok_or(EncounterError::BadContent)?;
                if code.is_empty()
                    || code.len() > 48
                    || !code
                        .bytes()
                        .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
                {
                    return Err(EncounterError::BadContent);
                }
                telegraphs.push(TelegraphDef {
                    id: tid,
                    code: code.to_string(),
                    text: content_text(
                        tobj.get("text").ok_or(EncounterError::BadContent)?,
                        MAX_TEXT_CHARS,
                    )?,
                    damage: content_int(
                        tobj.get("damage").ok_or(EncounterError::BadContent)?,
                        0,
                        ENEMY_DAMAGE as i64,
                    )? as i32,
                    icon: content_id(tobj.get("icon").ok_or(EncounterError::BadContent)?)?,
                });
            }
            let mut stages = Vec::new();
            for s in content_array(obj.get("stages").ok_or(EncounterError::BadContent)?, 1, MAX_STAGES)? {
                let sobj = expect_obj(s, "stage")?;
                check_keys(sobj, &["id", "name", "max_hp", "armor", "pattern"], &[])?;
                let mut pattern = Vec::new();
                for pid in content_array(sobj.get("pattern").ok_or(EncounterError::BadContent)?, 1, 8)? {
                    let p = content_id(pid)?;
                    if !tele_ids.contains(&p) {
                        return Err(EncounterError::BadContent);
                    }
                    pattern.push(p);
                }
                stages.push(StageDef {
                    id: content_id(sobj.get("id").ok_or(EncounterError::BadContent)?)?,
                    name: content_text(sobj.get("name").ok_or(EncounterError::BadContent)?, 48)?,
                    max_hp: content_int(
                        sobj.get("max_hp").ok_or(EncounterError::BadContent)?,
                        1,
                        999,
                    )? as i32,
                    armor: content_int(
                        sobj.get("armor").ok_or(EncounterError::BadContent)?,
                        0,
                        20,
                    )? as i32,
                    pattern,
                });
            }
            if kind == "standard" && stages.len() != 1 {
                return Err(EncounterError::BadContent);
            }
            if kind == "guardian" && (stages.len() < 2 || stages.len() > MAX_STAGES) {
                return Err(EncounterError::BadContent);
            }
            let def = OpponentDef {
                id: id.clone(),
                name: content_text(obj.get("name").ok_or(EncounterError::BadContent)?, 48)?,
                kind: kind.to_string(),
                biome,
                stages,
                telegraphs,
            };
            opponents.insert(id, def);
        }

        let mut encounters = BTreeMap::new();
        for item in content_array(
            root.get("encounters").ok_or(EncounterError::BadContent)?,
            4,
            12,
        )? {
            let obj = expect_obj(item, "encounter")?;
            check_keys(
                obj,
                &[
                    "id",
                    "name",
                    "biome",
                    "realm",
                    "site",
                    "site_tile",
                    "opponent",
                    "difficulty",
                    "story_id",
                    "drop_table",
                    "peaceful",
                    "tutorial",
                ],
                &[],
            )?;
            let id = content_id(obj.get("id").ok_or(EncounterError::BadContent)?)?;
            if encounters.contains_key(&id) {
                return Err(EncounterError::BadContent);
            }
            let biome = content_id(obj.get("biome").ok_or(EncounterError::BadContent)?)?;
            let biome_def = biomes.get(&biome).ok_or(EncounterError::BadContent)?;
            let realm = content_id(obj.get("realm").ok_or(EncounterError::BadContent)?)?;
            if biome_def.realm != realm {
                return Err(EncounterError::BadContent);
            }
            let opponent_id = content_id(obj.get("opponent").ok_or(EncounterError::BadContent)?)?;
            let opponent_def = opponents.get(&opponent_id).ok_or(EncounterError::BadContent)?;
            if opponent_def.biome != biome {
                return Err(EncounterError::BadContent);
            }
            let story_raw = obj
                .get("story_id")
                .and_then(|v| v.as_str())
                .ok_or(EncounterError::BadContent)?;
            if !is_story_id(story_raw) {
                return Err(EncounterError::BadContent);
            }
            let mut drop_table = Vec::new();
            let mut slots = BTreeSet::new();
            for d in content_array(
                obj.get("drop_table").ok_or(EncounterError::BadContent)?,
                0,
                MAX_REWARD_SLOTS,
            )? {
                let dobj = expect_obj(d, "drop")?;
                check_keys(dobj, &["slot", "asset", "amount", "source"], &[])?;
                let slot = content_id(dobj.get("slot").ok_or(EncounterError::BadContent)?)?;
                if !slots.insert(slot.clone()) {
                    return Err(EncounterError::BadContent);
                }
                let asset = dobj
                    .get("asset")
                    .and_then(|v| v.as_str())
                    .ok_or(EncounterError::BadContent)?;
                if !super::economy::NATIVE_ASSETS.contains(&asset) {
                    return Err(EncounterError::BadContent);
                }
                let source = match dobj.get("source").and_then(|v| v.as_str()) {
                    Some("loot") => RewardSource::Loot,
                    Some("quest") => RewardSource::Quest,
                    _ => return Err(EncounterError::BadContent),
                };
                drop_table.push(DropDef {
                    slot,
                    asset: asset.to_string(),
                    amount: content_int(
                        dobj.get("amount").ok_or(EncounterError::BadContent)?,
                        1,
                        999,
                    )? as i32,
                    source,
                });
            }
            let pobj = expect_obj(obj.get("peaceful").ok_or(EncounterError::BadContent)?, "peaceful")?;
            check_keys(pobj, &["steps", "story_id", "lines"], &[])?;
            let mut steps = Vec::new();
            for step in content_array(pobj.get("steps").ok_or(EncounterError::BadContent)?, 1, MAX_PEACEFUL_STEPS)? {
                steps.push(content_id(step)?);
            }
            let peaceful_story = pobj
                .get("story_id")
                .and_then(|v| v.as_str())
                .ok_or(EncounterError::BadContent)?;
            if !is_story_id(peaceful_story) || peaceful_story != story_raw {
                return Err(EncounterError::BadContent);
            }
            let peaceful = PeacefulDef {
                steps,
                story_id: peaceful_story.to_string(),
                lines: parse_lines(pobj.get("lines").ok_or(EncounterError::BadContent)?)?,
            };
            let mut tutorial = Vec::new();
            for step in content_array(
                obj.get("tutorial").ok_or(EncounterError::BadContent)?,
                1,
                MAX_TUTORIAL_STEPS,
            )? {
                tutorial.push(content_text(step, MAX_TEXT_CHARS)?);
            }
            let def = EncounterDef {
                id: id.clone(),
                name: content_text(obj.get("name").ok_or(EncounterError::BadContent)?, 48)?,
                biome,
                realm,
                site: content_id(obj.get("site").ok_or(EncounterError::BadContent)?)?,
                site_tile: parse_tile(obj.get("site_tile").ok_or(EncounterError::BadContent)?)?,
                opponent: opponent_id,
                difficulty: content_int(
                    obj.get("difficulty").ok_or(EncounterError::BadContent)?,
                    1,
                    5,
                )? as i32,
                story_id: story_raw.to_string(),
                drop_table,
                peaceful,
                tutorial,
            };
            encounters.insert(id, def);
        }
        for npc in npcs.values() {
            if let Some(target) = &npc.points_to_encounter {
                if !encounters.contains_key(target) {
                    return Err(EncounterError::BadContent);
                }
            }
        }
        Ok(Registry {
            schema,
            content_version,
            limits,
            biomes,
            npcs,
            opponents,
            encounters,
        })
    }
}

// ---------------------------------------------------------------------------
// Deterministic IDs, selection and formulas
// ---------------------------------------------------------------------------

pub fn encounter_id(profile_id: &str, realm: &str, site: &str, generation: u64) -> String {
    let body = canonical_value_string(&json!([
        "freeworld-encounter",
        ENCOUNTER_FORMAT_VERSION,
        profile_id,
        realm,
        site,
        generation
    ]))
    .unwrap_or_default();
    sha256_hex(body.as_bytes())
}

pub fn reward_id(encounter_id_value: &str, participant: &str, slot: &str) -> String {
    let body = canonical_value_string(&json!([
        "freeworld-encounter-reward",
        ENCOUNTER_FORMAT_VERSION,
        encounter_id_value,
        participant,
        slot
    ]))
    .unwrap_or_default();
    sha256_hex(body.as_bytes())
}

pub fn pick_hash32(seed: u32, identity: &str, turn: u32, purpose: &str) -> u32 {
    let body = canonical_value_string(&json!([
        "freeworld-encounter-pick",
        ENCOUNTER_FORMAT_VERSION,
        seed,
        identity,
        turn,
        purpose
    ]))
    .unwrap_or_default();
    let hash = sha256_hex(body.as_bytes());
    u32::from_str_radix(&hash[..8], 16).unwrap_or(0)
}

pub fn deterministic_pick(
    seed: u32,
    identity: &str,
    turn: u32,
    purpose: &str,
    modulo: u32,
) -> Option<u32> {
    if modulo == 0 {
        return None;
    }
    Some(pick_hash32(seed, identity, turn, purpose) % modulo)
}

pub fn strike_damage(attack: i32, assist: i32, armor: i32) -> i32 {
    (attack + assist - armor).max(1)
}

pub fn guard_damage(incoming: i32) -> i32 {
    if incoming <= 0 {
        0
    } else {
        (incoming + 1) / 2
    }
}

// ---------------------------------------------------------------------------
// P06 entry/NPC hooks and P07 visibility
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NpcLocation {
    pub npc_id: String,
    pub anchor: Tile,
    pub tile: Tile,
    pub fallback_index: usize,
    pub blocked_anchor: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NpcInteraction {
    pub npc_id: String,
    pub name: String,
    pub role: String,
    pub teaches: String,
    pub unlocks: String,
    pub story_id: String,
    pub tutorial: Vec<String>,
    pub lines: Vec<ContentLine>,
    pub points_to_encounter: Option<String>,
    pub tile: Tile,
    pub fallback_index: usize,
    pub blocked_anchor: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EntryPath {
    pub approach: Tile,
    pub steps: usize,
    pub cost: i32,
}

fn center(tile: Tile) -> Result<super::motion::PosHundredths, EncounterError> {
    tile_center(tile).map_err(|err| EncounterError::Motion(err.code()))
}

pub fn npc_location(
    world: &MotionWorld,
    registry: &Registry,
    seed: u32,
    npc_id: &str,
    realm: &str,
    from: Tile,
) -> Result<NpcLocation, EncounterError> {
    let npc = registry.npcs.get(npc_id).ok_or(EncounterError::UnknownNpc)?;
    if npc.realm != realm {
        return Err(EncounterError::WrongRealm);
    }
    if !world.is_passable_cell(from) {
        return Err(EncounterError::Motion("BLOCKED_TILE"));
    }
    let anchor = npc.anchor;
    let mut blocked_anchor = world.is_blocked_cell(anchor) || !world.is_passable_cell(anchor);
    if !blocked_anchor {
        if find_route(world, from, anchor).is_ok() {
            return Ok(NpcLocation {
                npc_id: npc_id.to_string(),
                anchor,
                tile: anchor,
                fallback_index: 0,
                blocked_anchor: false,
            });
        }
        blocked_anchor = false;
    }
    let mut candidates: Vec<(u32, i32, i32, Tile)> = Vec::new();
    for dz in -NPC_FALLBACK_RADIUS..=NPC_FALLBACK_RADIUS {
        for dx in -NPC_FALLBACK_RADIUS..=NPC_FALLBACK_RADIUS {
            if dx == 0 && dz == 0 {
                continue;
            }
            let tile = Tile {
                x: anchor.x + dx,
                z: anchor.z + dz,
            };
            if !world.is_passable_cell(tile) {
                continue;
            }
            let rank = pick_hash32(
                seed,
                &registry.content_version,
                0,
                &format!("npc:{}:{}:{}", npc_id, dx, dz),
            );
            candidates.push((rank, tile.z, tile.x, tile));
        }
    }
    candidates.sort_by_key(|(rank, z, x, _)| (*rank, *z, *x));
    for (index, (_, _, _, tile)) in candidates.into_iter().enumerate() {
        if find_route(world, from, tile).is_ok() {
            return Ok(NpcLocation {
                npc_id: npc_id.to_string(),
                anchor,
                tile,
                fallback_index: index + 1,
                blocked_anchor,
            });
        }
    }
    Err(EncounterError::Unreachable)
}

pub fn validate_entry_path(
    world: &MotionWorld,
    start: Tile,
    site: Tile,
) -> Result<EntryPath, EncounterError> {
    if !site.in_bounds() {
        return Err(EncounterError::BadSite);
    }
    if !world.is_passable_cell(start) {
        return Err(EncounterError::Motion("BLOCKED_TILE"));
    }
    let mut candidates: Vec<(i64, i32, i32, Tile)> = Vec::new();
    for dz in -1..=1 {
        for dx in -1..=1 {
            if dx == 0 && dz == 0 {
                continue;
            }
            let tile = Tile {
                x: site.x + dx,
                z: site.z + dz,
            };
            if !tile.in_bounds() || !world.is_passable_cell(tile) {
                continue;
            }
            let ddx = (tile.x - start.x) as i64;
            let ddz = (tile.z - start.z) as i64;
            candidates.push((ddx * ddx + ddz * ddz, tile.z, tile.x, tile));
        }
    }
    candidates.sort_by_key(|(d2, z, x, _)| (*d2, *z, *x));
    for (_, _, _, tile) in candidates {
        let route = match find_route(world, start, tile) {
            Ok(route) => route,
            Err(_) => continue,
        };
        let pos = center(tile)?;
        if check_interaction(world, pos, site, InteractionKind::Npc).is_err() {
            continue;
        }
        return Ok(EntryPath {
            approach: tile,
            steps: route.steps,
            cost: route.cost,
        });
    }
    Err(EncounterError::Unreachable)
}

pub fn validate_npc_interaction(
    world: &MotionWorld,
    registry: &Registry,
    seed: u32,
    npc_id: &str,
    realm: &str,
    from: Tile,
    hidden: bool,
) -> Result<NpcInteraction, EncounterError> {
    if hidden {
        return Err(EncounterError::HiddenContent);
    }
    let npc = registry.npcs.get(npc_id).ok_or(EncounterError::UnknownNpc)?;
    let loc = npc_location(world, registry, seed, npc_id, realm, from)?;
    let pos = center(from)?;
    check_interaction(world, pos, loc.tile, InteractionKind::Npc)
        .map_err(|err: MotionError| EncounterError::Motion(err.code()))?;
    Ok(NpcInteraction {
        npc_id: npc.id.clone(),
        name: npc.name.clone(),
        role: npc.role.clone(),
        teaches: npc.teaches.clone(),
        unlocks: npc.unlocks.clone(),
        story_id: npc.story_id.clone(),
        tutorial: npc.tutorial.clone(),
        lines: npc.lines.clone(),
        points_to_encounter: npc.points_to_encounter.clone(),
        tile: loc.tile,
        fallback_index: loc.fallback_index,
        blocked_anchor: loc.blocked_anchor,
    })
}

pub fn visible_for(hidden: bool) -> bool {
    !hidden
}

// ---------------------------------------------------------------------------
// Encounter state machine
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    pub actor: String,
    pub hp: i32,
    pub max_hp: i32,
    pub attack: i32,
    pub threat: i32,
    pub status: MemberStatus,
    pub chosen: Option<EncounterAction>,
    pub absent: bool,
    pub guarding: bool,
    pub deadline_guard: bool,
    pub rewarded_slots: BTreeSet<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Telegraph {
    pub turn: u32,
    pub stage: usize,
    pub code: String,
    pub text: String,
    pub icon: String,
    pub damage: i32,
    pub target: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManifestParticipant {
    pub actor: String,
    pub max_hp: i32,
    pub attack: i32,
    pub threat: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManifestStage {
    pub id: String,
    pub name: String,
    pub max_hp: i32,
    pub armor: i32,
    pub pattern: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManifestPeaceful {
    pub steps: Vec<String>,
    pub story_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EncounterManifest {
    pub format_version: u32,
    pub encounter_id: String,
    pub profile_id: String,
    pub seed: u32,
    pub realm: String,
    pub site: String,
    pub generation: u64,
    pub content_version: String,
    pub encounter_def: String,
    pub name: String,
    pub difficulty: i32,
    pub opponent_id: String,
    pub opponent_name: String,
    pub opponent_kind: String,
    pub story_id: String,
    pub stages: Vec<ManifestStage>,
    pub participants: Vec<ManifestParticipant>,
    pub drop_table: Vec<DropDef>,
    pub peaceful: ManifestPeaceful,
    pub tutorial: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StrikeRecord {
    pub actor: String,
    pub raw_damage: i32,
    pub dealt: i32,
    pub enemy_hp: i32,
    pub stage: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MendRecord {
    pub actor: String,
    pub target: String,
    pub healed: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EnemyAction {
    pub target: Option<String>,
    pub telegraph_code: String,
    pub raw_damage: i32,
    pub damage: i32,
    pub guarded: bool,
    pub target_hp: Option<i32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnOutcome {
    pub turn: u32,
    pub phase: EncounterPhase,
    pub won: bool,
    pub enemy_defeated: bool,
    pub stage_advanced: bool,
    pub damage_dealt: i32,
    pub strikes: Vec<StrikeRecord>,
    pub mends: Vec<MendRecord>,
    pub guarded: Vec<String>,
    pub assist_bonus: i32,
    pub enemy_action: Option<EnemyAction>,
    pub next_turn: Option<u32>,
    pub telegraph: Option<Telegraph>,
    pub member_hp: BTreeMap<String, i32>,
    pub story_granted: bool,
    pub choices: BTreeMap<String, EncounterAction>,
    pub closed_reason: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WithdrawResult {
    pub continued: bool,
    pub pending: bool,
    pub phase: EncounterPhase,
    pub continue_required: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VoteResult {
    pub continued: bool,
    pub pending: bool,
    pub phase: EncounterPhase,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExitResult {
    pub phase: EncounterPhase,
    pub remaining: usize,
    pub closed_reason: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SurrenderResult {
    pub phase: EncounterPhase,
    pub surrendered: bool,
    pub closed_reason: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeadlineResult {
    pub deadline_tick: u64,
    pub announced_at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeadlineGuardResult {
    pub tick: u64,
    pub assigned: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PeacefulResult {
    pub duplicate: bool,
    pub phase: EncounterPhase,
    pub peaceful: bool,
    pub story_id: String,
    pub lines: Vec<ContentLine>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExpectedReward {
    pub source: RewardSource,
    pub receipt_id: String,
    pub group: String,
    pub realm: String,
    pub actor: String,
    pub asset: String,
    pub amount: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JournalEntry {
    pub id: String,
    pub kind: String,
    pub encounter_id: String,
    pub story_id: String,
    pub title: String,
    pub text: String,
    pub peaceful: bool,
    pub won: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Encounter {
    pub format_version: u32,
    pub id: String,
    pub profile_id: String,
    pub profile_type: String,
    pub seed: u32,
    pub realm: String,
    pub site: String,
    pub generation: u64,
    pub content_version: String,
    pub encounter_def: String,
    pub manifest: EncounterManifest,
    pub phase: EncounterPhase,
    pub turn: u32,
    pub enemy_stage: usize,
    pub enemy_hp: i32,
    pub enemy_armor: i32,
    pub telegraph: Option<Telegraph>,
    pub members: BTreeMap<String, Member>,
    pub continue_required: bool,
    pub continue_votes: BTreeMap<String, bool>,
    pub story_granted: bool,
    pub won: bool,
    pub peaceful: bool,
    pub last_resolved: Option<TurnOutcome>,
    pub closed_reason: Option<String>,
    pub deadline_tick: Option<u64>,
    pub deadline_guards: BTreeSet<String>,
    pub peaceful_steps: Vec<String>,
}

impl Encounter {
    pub fn new(
        registry: &Registry,
        profile_id: &str,
        profile_type: &str,
        seed: u32,
        realm: &str,
        site: &str,
        generation: u64,
        encounter_def: &str,
        participants: &[String],
    ) -> Result<Self, EncounterError> {
        if profile_id.is_empty() || profile_id.len() > 128 {
            return Err(EncounterError::BadProfile);
        }
        if !matches!(profile_type, "open" | "stewarded") {
            return Err(EncounterError::BadProfile);
        }
        let def = registry
            .encounters
            .get(encounter_def)
            .ok_or(EncounterError::UnknownContent)?;
        if def.realm != realm {
            return Err(EncounterError::WrongRealm);
        }
        if def.site != site {
            return Err(EncounterError::BadSite);
        }
        if participants.is_empty() || participants.len() > MAX_PARTY {
            return Err(EncounterError::BadParty);
        }
        let mut ordered: Vec<String> = participants.to_vec();
        ordered.sort();
        for actor in &ordered {
            if !is_hex64(actor) {
                return Err(EncounterError::BadParticipant);
            }
        }
        for pair in ordered.windows(2) {
            if pair[0] == pair[1] {
                return Err(EncounterError::DuplicateParticipant);
            }
        }
        let opponent = registry
            .opponents
            .get(&def.opponent)
            .ok_or(EncounterError::UnknownContent)?;
        let id = encounter_id(profile_id, realm, site, generation);
        let manifest = EncounterManifest {
            format_version: ENCOUNTER_FORMAT_VERSION,
            encounter_id: id.clone(),
            profile_id: profile_id.to_string(),
            seed,
            realm: realm.to_string(),
            site: site.to_string(),
            generation,
            content_version: registry.content_version.clone(),
            encounter_def: encounter_def.to_string(),
            name: def.name.clone(),
            difficulty: def.difficulty,
            opponent_id: def.opponent.clone(),
            opponent_name: opponent.name.clone(),
            opponent_kind: opponent.kind.clone(),
            story_id: def.story_id.clone(),
            stages: opponent
                .stages
                .iter()
                .map(|stage| ManifestStage {
                    id: stage.id.clone(),
                    name: stage.name.clone(),
                    max_hp: stage.max_hp,
                    armor: stage.armor,
                    pattern: stage.pattern.clone(),
                })
                .collect(),
            participants: ordered
                .iter()
                .map(|actor| ManifestParticipant {
                    actor: actor.clone(),
                    max_hp: PLAYER_MAX_HP,
                    attack: PLAYER_ATTACK,
                    threat: 0,
                })
                .collect(),
            drop_table: def.drop_table.clone(),
            peaceful: ManifestPeaceful {
                steps: def.peaceful.steps.clone(),
                story_id: def.peaceful.story_id.clone(),
            },
            tutorial: def.tutorial.clone(),
        };
        let mut members = BTreeMap::new();
        for actor in &ordered {
            members.insert(
                actor.clone(),
                Member {
                    actor: actor.clone(),
                    hp: PLAYER_MAX_HP,
                    max_hp: PLAYER_MAX_HP,
                    attack: PLAYER_ATTACK,
                    threat: 0,
                    status: MemberStatus::Active,
                    chosen: None,
                    absent: false,
                    guarding: false,
                    deadline_guard: false,
                    rewarded_slots: BTreeSet::new(),
                },
            );
        }
        let first_stage = opponent
            .stages
            .first()
            .ok_or(EncounterError::BadContent)?;
        Ok(Self {
            format_version: ENCOUNTER_FORMAT_VERSION,
            id,
            profile_id: profile_id.to_string(),
            profile_type: profile_type.to_string(),
            seed,
            realm: realm.to_string(),
            site: site.to_string(),
            generation,
            content_version: registry.content_version.clone(),
            encounter_def: encounter_def.to_string(),
            manifest,
            phase: EncounterPhase::Dormant,
            turn: 0,
            enemy_stage: 0,
            enemy_hp: first_stage.max_hp,
            enemy_armor: first_stage.armor,
            telegraph: None,
            members,
            continue_required: false,
            continue_votes: BTreeMap::new(),
            story_granted: false,
            won: false,
            peaceful: false,
            last_resolved: None,
            closed_reason: None,
            deadline_tick: None,
            deadline_guards: BTreeSet::new(),
            peaceful_steps: Vec::new(),
        })
    }

    pub fn manifest(&self) -> EncounterManifest {
        self.manifest.clone()
    }

    fn active_actors(&self) -> Vec<String> {
        self.members
            .iter()
            .filter(|(_, m)| m.status == MemberStatus::Active)
            .map(|(actor, _)| actor.clone())
            .collect()
    }

    fn compute_telegraph(&self, registry: &Registry) -> Result<Telegraph, EncounterError> {
        let opponent = registry
            .opponents
            .get(&self.manifest.opponent_id)
            .ok_or(EncounterError::UnknownContent)?;
        let stage = opponent
            .stages
            .get(self.enemy_stage)
            .ok_or(EncounterError::BadContent)?;
        let pattern_len = stage.pattern.len();
        if pattern_len == 0 {
            return Err(EncounterError::BadContent);
        }
        let move_id = &stage.pattern[((self.turn.saturating_sub(1)) as usize) % pattern_len];
        let tele = opponent
            .telegraphs
            .iter()
            .find(|t| &t.id == move_id)
            .ok_or(EncounterError::BadContent)?;
        let mut best: Option<(i32, String)> = None;
        for (actor, member) in &self.members {
            if member.status != MemberStatus::Active {
                continue;
            }
            let better = match &best {
                None => true,
                Some((threat, best_actor)) => {
                    member.threat > *threat
                        || (member.threat == *threat && actor.as_str() < best_actor.as_str())
                }
            };
            if better {
                best = Some((member.threat, actor.clone()));
            }
        }
        Ok(Telegraph {
            turn: self.turn,
            stage: self.enemy_stage,
            code: tele.code.clone(),
            text: tele.text.clone(),
            icon: tele.icon.clone(),
            damage: tele.damage,
            target: best.map(|(_, actor)| actor),
        })
    }

    pub fn enter(&mut self, registry: &Registry) -> Result<Telegraph, EncounterError> {
        if self.phase != EncounterPhase::Dormant {
            return Err(EncounterError::BadPhase);
        }
        self.turn = 1;
        self.phase = EncounterPhase::Telegraph;
        let tele = self.compute_telegraph(registry)?;
        self.telegraph = Some(tele.clone());
        Ok(tele)
    }

    pub fn begin_collect(&mut self) -> Result<EncounterPhase, EncounterError> {
        if self.phase != EncounterPhase::Telegraph {
            return Err(EncounterError::BadPhase);
        }
        self.phase = EncounterPhase::Collect;
        Ok(self.phase)
    }

    pub fn submit_choice(
        &mut self,
        actor: &str,
        turn: u32,
        action: EncounterAction,
    ) -> Result<bool, EncounterError> {
        if self.phase != EncounterPhase::Collect {
            return Err(EncounterError::BadPhase);
        }
        if turn != self.turn {
            return Err(EncounterError::StaleTurn);
        }
        if self.continue_required {
            return Err(EncounterError::VoteRequired);
        }
        let (status, absent, existing) = {
            let member = self.members.get(actor).ok_or(EncounterError::NotMember)?;
            (member.status, member.absent, member.chosen)
        };
        if status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        if absent {
            return Err(EncounterError::Absent);
        }
        if action == EncounterAction::Retreat {
            self.withdraw(actor)?;
            return Ok(false);
        }
        if existing == Some(action) {
            return Ok(true);
        }
        if existing.is_some() {
            return Err(EncounterError::ChoiceConflict);
        }
        if let Some(m) = self.members.get_mut(actor) {
            m.chosen = Some(action);
        }
        Ok(false)
    }

    pub fn mark_absent(&mut self, actor: &str) -> Result<(), EncounterError> {
        if matches!(
            self.phase,
            EncounterPhase::Closed
                | EncounterPhase::Reward
                | EncounterPhase::Retreat
                | EncounterPhase::Dormant
        ) {
            return Err(EncounterError::BadPhase);
        }
        let member = self.members.get_mut(actor).ok_or(EncounterError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        member.absent = true;
        Ok(())
    }

    pub fn mark_present(&mut self, actor: &str) -> Result<(), EncounterError> {
        if matches!(
            self.phase,
            EncounterPhase::Closed | EncounterPhase::Retreat | EncounterPhase::Dormant
        ) {
            return Err(EncounterError::BadPhase);
        }
        let member = self.members.get_mut(actor).ok_or(EncounterError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        member.absent = false;
        if member.deadline_guard {
            member.deadline_guard = false;
            member.chosen = None;
            self.deadline_guards.remove(actor);
        }
        Ok(())
    }

    pub fn announce_deadline(
        &mut self,
        economy: &EconomyState,
        tick: &OperatorTick,
        deadline_tick: u64,
    ) -> Result<DeadlineResult, EncounterError> {
        let announced_at = economy
            .verify_operator_tick(tick)
            .map_err(EncounterError::Economy)?;
        if deadline_tick <= announced_at {
            return Err(EncounterError::BadDeadline);
        }
        self.deadline_tick = Some(deadline_tick);
        Ok(DeadlineResult {
            deadline_tick,
            announced_at,
        })
    }

    pub fn apply_deadline_guard(
        &mut self,
        economy: &EconomyState,
        tick: &OperatorTick,
    ) -> Result<DeadlineGuardResult, EncounterError> {
        let deadline = self.deadline_tick.ok_or(EncounterError::NoDeadline)?;
        let tick_index = economy
            .verify_operator_tick(tick)
            .map_err(EncounterError::Economy)?;
        if tick_index < deadline {
            return Err(EncounterError::TickBeforeDeadline);
        }
        if self.phase != EncounterPhase::Collect {
            return Err(EncounterError::BadPhase);
        }
        let mut assigned = Vec::new();
        let actors: Vec<String> = self.members.keys().cloned().collect();
        for actor in actors {
            let needs = match self.members.get(&actor) {
                Some(m) => m.status == MemberStatus::Active && m.absent && m.chosen.is_none(),
                None => false,
            };
            if needs {
                if let Some(m) = self.members.get_mut(&actor) {
                    m.chosen = Some(EncounterAction::Guard);
                    m.deadline_guard = true;
                }
                self.deadline_guards.insert(actor.clone());
                assigned.push(actor);
            }
        }
        Ok(DeadlineGuardResult {
            tick: tick_index,
            assigned,
        })
    }

    fn check_continue_votes(&mut self) -> VoteResult {
        let actives = self.active_actors();
        if actives.is_empty() {
            self.continue_required = false;
            self.phase = EncounterPhase::Retreat;
            self.closed_reason = Some("withdrawn".to_string());
            self.telegraph = None;
            return VoteResult {
                continued: false,
                pending: false,
                phase: self.phase,
            };
        }
        let mut present = 0usize;
        let mut votes_true = 0usize;
        let mut missing = 0usize;
        let mut declined = false;
        for actor in &actives {
            let member = match self.members.get(actor) {
                Some(m) => m,
                None => continue,
            };
            if member.absent {
                continue;
            }
            present += 1;
            match self.continue_votes.get(actor) {
                Some(true) => votes_true += 1,
                Some(false) => declined = true,
                None => missing += 1,
            }
        }
        if present != actives.len() || missing > 0 {
            return VoteResult {
                continued: false,
                pending: true,
                phase: self.phase,
            };
        }
        if !declined && votes_true == present {
            self.continue_required = false;
            self.continue_votes.clear();
            return VoteResult {
                continued: true,
                pending: false,
                phase: self.phase,
            };
        }
        self.continue_required = false;
        self.continue_votes.clear();
        self.phase = EncounterPhase::Retreat;
        self.closed_reason = Some("vote_declined".to_string());
        self.won = false;
        self.telegraph = None;
        VoteResult {
            continued: false,
            pending: false,
            phase: self.phase,
        }
    }

    pub fn vote_continue(&mut self, actor: &str, yes: bool) -> Result<VoteResult, EncounterError> {
        if !self.continue_required {
            return Err(EncounterError::VoteNotRequired);
        }
        let member = self.members.get(actor).ok_or(EncounterError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        if member.absent {
            return Err(EncounterError::Absent);
        }
        if let Some(existing) = self.continue_votes.get(actor) {
            if *existing != yes {
                return Err(EncounterError::VoteConflict);
            }
        }
        self.continue_votes.insert(actor.to_string(), yes);
        Ok(self.check_continue_votes())
    }

    pub fn withdraw(&mut self, actor: &str) -> Result<WithdrawResult, EncounterError> {
        if !matches!(self.phase, EncounterPhase::Telegraph | EncounterPhase::Collect) {
            return Err(EncounterError::BadPhase);
        }
        let member = self.members.get_mut(actor).ok_or(EncounterError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        member.status = MemberStatus::Retreated;
        member.chosen = None;
        member.guarding = false;
        member.deadline_guard = false;
        self.deadline_guards.remove(actor);
        self.continue_votes.remove(actor);
        let actives = self.active_actors();
        if actives.is_empty() {
            self.continue_required = false;
            self.phase = EncounterPhase::Retreat;
            self.closed_reason = Some("withdrawn".to_string());
            self.telegraph = None;
            return Ok(WithdrawResult {
                continued: false,
                pending: false,
                phase: self.phase,
                continue_required: false,
            });
        }
        if self.profile_type == "open" {
            self.continue_required = true;
            self.continue_votes.clear();
            return Ok(WithdrawResult {
                continued: false,
                pending: true,
                phase: self.phase,
                continue_required: true,
            });
        }
        Ok(WithdrawResult {
            continued: true,
            pending: false,
            phase: self.phase,
            continue_required: false,
        })
    }

    pub fn exit(&mut self, actor: &str) -> Result<ExitResult, EncounterError> {
        if !matches!(
            self.phase,
            EncounterPhase::Telegraph | EncounterPhase::Collect | EncounterPhase::Resolve
        ) {
            return Err(EncounterError::BadPhase);
        }
        let member = self.members.get_mut(actor).ok_or(EncounterError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        member.status = MemberStatus::Exited;
        member.chosen = None;
        member.guarding = false;
        member.absent = false;
        member.deadline_guard = false;
        self.deadline_guards.remove(actor);
        self.continue_votes.remove(actor);
        let actives = self.active_actors();
        if actives.is_empty() {
            self.continue_required = false;
            self.continue_votes.clear();
            self.phase = EncounterPhase::Retreat;
            self.closed_reason = Some("abandoned".to_string());
            self.won = false;
            self.telegraph = None;
            return Ok(ExitResult {
                phase: self.phase,
                remaining: 0,
                closed_reason: self.closed_reason.clone(),
            });
        }
        if self.continue_required {
            let outcome = self.check_continue_votes();
            return Ok(ExitResult {
                phase: outcome.phase,
                remaining: self.active_actors().len(),
                closed_reason: self.closed_reason.clone(),
            });
        }
        Ok(ExitResult {
            phase: self.phase,
            remaining: actives.len(),
            closed_reason: self.closed_reason.clone(),
        })
    }

    pub fn resolve_turn(
        &mut self,
        turn: u32,
        registry: &Registry,
    ) -> Result<TurnOutcome, EncounterError> {
        if let Some(last) = &self.last_resolved {
            if last.turn == turn {
                return Ok(last.clone());
            }
        }
        if self.phase != EncounterPhase::Collect {
            return Err(EncounterError::BadPhase);
        }
        if turn != self.turn {
            return Err(EncounterError::StaleTurn);
        }
        if self.continue_required {
            return Err(EncounterError::VoteRequired);
        }
        let actives = self.active_actors();
        if actives.is_empty() {
            return Err(EncounterError::BadPhase);
        }
        for actor in &actives {
            let member = self.members.get(actor).ok_or(EncounterError::NotMember)?;
            if member.absent && !member.deadline_guard {
                return Err(EncounterError::AbsentBlocks);
            }
        }
        for actor in &actives {
            let member = self.members.get(actor).ok_or(EncounterError::NotMember)?;
            if member.chosen.is_none() {
                return Err(EncounterError::PendingChoices);
            }
        }
        self.phase = EncounterPhase::Resolve;

        let mut guarded: Vec<String> = Vec::new();
        for actor in &actives {
            let is_guard = self
                .members
                .get(actor)
                .map(|m| m.chosen == Some(EncounterAction::Guard))
                .unwrap_or(false);
            if is_guard {
                if let Some(m) = self.members.get_mut(actor) {
                    m.guarding = true;
                    m.threat += EncounterAction::Guard.threat_gain();
                }
                guarded.push(actor.clone());
            }
        }

        let mut mends: Vec<MendRecord> = Vec::new();
        for actor in &actives {
            let is_mend = self
                .members
                .get(actor)
                .map(|m| m.chosen == Some(EncounterAction::Mend))
                .unwrap_or(false);
            if !is_mend {
                continue;
            }
            let target = {
                let mut best: Option<(i32, String)> = None;
                for id in self.active_actors() {
                    let hp = self.members.get(&id).map(|m| m.hp).unwrap_or(0);
                    let better = match &best {
                        None => true,
                        Some((best_hp, best_id)) => {
                            hp < *best_hp || (hp == *best_hp && id.as_str() < best_id.as_str())
                        }
                    };
                    if better {
                        best = Some((hp, id));
                    }
                }
                best.map(|(_, id)| id)
            };
            if let Some(target_id) = target {
                let before = self.members.get(&target_id).map(|m| m.hp).unwrap_or(0);
                let max_hp = self.members.get(&target_id).map(|m| m.max_hp).unwrap_or(0);
                let after = (before + MEND_HEAL).min(max_hp);
                if let Some(t) = self.members.get_mut(&target_id) {
                    t.hp = after;
                }
                mends.push(MendRecord {
                    actor: actor.clone(),
                    target: target_id,
                    healed: after - before,
                });
                if let Some(m) = self.members.get_mut(actor) {
                    m.threat += EncounterAction::Mend.threat_gain();
                }
            }
        }

        let mut assist_members: Vec<String> = Vec::new();
        for actor in &actives {
            let is_assist = self
                .members
                .get(actor)
                .map(|m| m.chosen == Some(EncounterAction::Assist))
                .unwrap_or(false);
            if is_assist {
                assist_members.push(actor.clone());
            }
        }
        let assist_bonus = if assist_members.is_empty() {
            0
        } else {
            ASSIST_BONUS
        };
        for actor in &assist_members {
            if let Some(m) = self.members.get_mut(actor) {
                m.threat += EncounterAction::Assist.threat_gain();
            }
        }

        let opponent = registry
            .opponents
            .get(&self.manifest.opponent_id)
            .ok_or(EncounterError::UnknownContent)?
            .clone();
        let mut strikes: Vec<StrikeRecord> = Vec::new();
        let mut damage_dealt = 0i32;
        let mut stage_advanced = false;
        let mut enemy_defeated = false;
        for actor in &actives {
            let (is_strike, attack) = match self.members.get(actor) {
                Some(m) => (m.chosen == Some(EncounterAction::Strike), m.attack),
                None => (false, 0),
            };
            if !is_strike || enemy_defeated {
                continue;
            }
            if let Some(m) = self.members.get_mut(actor) {
                m.threat += EncounterAction::Strike.threat_gain();
            }
            let armor = opponent
                .stages
                .get(self.enemy_stage)
                .map(|s| s.armor)
                .ok_or(EncounterError::BadContent)?;
            let dmg = strike_damage(attack, assist_bonus, armor);
            let before = self.enemy_hp;
            self.enemy_hp = (self.enemy_hp - dmg).max(0);
            let dealt = before - self.enemy_hp;
            damage_dealt += dealt;
            strikes.push(StrikeRecord {
                actor: actor.clone(),
                raw_damage: dmg,
                dealt,
                enemy_hp: self.enemy_hp,
                stage: self.enemy_stage,
            });
            if self.enemy_hp == 0 {
                if self.enemy_stage + 1 < opponent.stages.len() {
                    self.enemy_stage += 1;
                    let stage = &opponent.stages[self.enemy_stage];
                    self.enemy_hp = stage.max_hp;
                    self.enemy_armor = stage.armor;
                    stage_advanced = true;
                } else {
                    enemy_defeated = true;
                    self.won = true;
                    self.story_granted = true;
                    self.phase = EncounterPhase::Reward;
                    self.closed_reason = None;
                    self.telegraph = None;
                }
            }
        }

        let mut choices: BTreeMap<String, EncounterAction> = BTreeMap::new();
        for actor in &actives {
            if let Some(chosen) = self.members.get(actor).and_then(|m| m.chosen) {
                choices.insert(actor.clone(), chosen);
            }
        }
        let mut member_hp: BTreeMap<String, i32> = BTreeMap::new();
        if enemy_defeated {
            for (actor, member) in &self.members {
                member_hp.insert(actor.clone(), member.hp);
            }
            for actor in &actives {
                if let Some(m) = self.members.get_mut(actor) {
                    m.guarding = false;
                    m.chosen = None;
                }
            }
            self.deadline_guards.clear();
            for member in self.members.values_mut() {
                member.deadline_guard = false;
            }
            let outcome = TurnOutcome {
                turn,
                phase: EncounterPhase::Reward,
                won: true,
                enemy_defeated: true,
                stage_advanced,
                damage_dealt,
                strikes,
                mends,
                guarded,
                assist_bonus,
                enemy_action: None,
                next_turn: None,
                telegraph: None,
                member_hp,
                story_granted: true,
                choices,
                closed_reason: None,
            };
            self.last_resolved = Some(outcome.clone());
            return Ok(outcome);
        }

        let mut enemy_action: Option<EnemyAction> = None;
        if let Some(tele) = self.telegraph.clone() {
            if tele.damage > 0 {
                let mut target_id = tele.target.clone();
                let target_active = target_id
                    .as_ref()
                    .and_then(|id| self.members.get(id))
                    .map(|m| m.status == MemberStatus::Active)
                    .unwrap_or(false);
                if !target_active {
                    let mut best: Option<(i32, String)> = None;
                    for id in self.active_actors() {
                        let threat = self.members.get(&id).map(|m| m.threat).unwrap_or(0);
                        let better = match &best {
                            None => true,
                            Some((best_threat, best_id)) => {
                                threat > *best_threat
                                    || (threat == *best_threat && id.as_str() < best_id.as_str())
                            }
                        };
                        if better {
                            best = Some((threat, id));
                        }
                    }
                    target_id = best.map(|(_, id)| id);
                }
                if let Some(target_actor) = target_id {
                    if let Some(target) = self.members.get_mut(&target_actor) {
                        let raw = tele.damage;
                        let guarded_flag = target.guarding;
                        let dmg = if guarded_flag { guard_damage(raw) } else { raw };
                        target.hp = (target.hp - dmg).max(0);
                        enemy_action = Some(EnemyAction {
                            target: Some(target_actor),
                            telegraph_code: tele.code.clone(),
                            raw_damage: raw,
                            damage: dmg,
                            guarded: guarded_flag,
                            target_hp: Some(target.hp),
                        });
                    }
                }
            } else {
                enemy_action = Some(EnemyAction {
                    target: None,
                    telegraph_code: tele.code.clone(),
                    raw_damage: 0,
                    damage: 0,
                    guarded: false,
                    target_hp: None,
                });
            }
        }
        for (actor, member) in &self.members {
            member_hp.insert(actor.clone(), member.hp);
        }
        for actor in &actives {
            if let Some(m) = self.members.get_mut(actor) {
                m.guarding = false;
                m.chosen = None;
            }
        }
        self.deadline_guards.clear();
        for member in self.members.values_mut() {
            member.deadline_guard = false;
        }

        let all_down = self
            .active_actors()
            .iter()
            .all(|actor| self.members.get(actor).map(|m| m.hp == 0).unwrap_or(false));
        let outcome = if all_down {
            self.phase = EncounterPhase::Retreat;
            self.closed_reason = Some("defeated".to_string());
            self.won = false;
            self.telegraph = None;
            TurnOutcome {
                turn,
                phase: EncounterPhase::Retreat,
                won: false,
                enemy_defeated: false,
                stage_advanced,
                damage_dealt,
                strikes,
                mends,
                guarded,
                assist_bonus,
                enemy_action,
                next_turn: None,
                telegraph: None,
                member_hp,
                story_granted: self.story_granted,
                choices,
                closed_reason: Some("defeated".to_string()),
            }
        } else if self.turn >= MAX_TURNS {
            self.phase = EncounterPhase::Retreat;
            self.closed_reason = Some("turn_cap".to_string());
            self.won = false;
            self.telegraph = None;
            TurnOutcome {
                turn,
                phase: EncounterPhase::Retreat,
                won: false,
                enemy_defeated: false,
                stage_advanced,
                damage_dealt,
                strikes,
                mends,
                guarded,
                assist_bonus,
                enemy_action,
                next_turn: None,
                telegraph: None,
                member_hp,
                story_granted: self.story_granted,
                choices,
                closed_reason: Some("turn_cap".to_string()),
            }
        } else {
            self.turn += 1;
            self.phase = EncounterPhase::Telegraph;
            let tele = self.compute_telegraph(registry)?;
            self.telegraph = Some(tele.clone());
            TurnOutcome {
                turn,
                phase: EncounterPhase::Telegraph,
                won: false,
                enemy_defeated: false,
                stage_advanced,
                damage_dealt,
                strikes,
                mends,
                guarded,
                assist_bonus,
                enemy_action,
                next_turn: Some(self.turn),
                telegraph: Some(tele),
                member_hp,
                story_granted: self.story_granted,
                choices,
                closed_reason: None,
            }
        };
        self.last_resolved = Some(outcome.clone());
        Ok(outcome)
    }

    pub fn resolve_peaceful(
        &mut self,
        registry: &Registry,
        actor: &str,
        steps: &[String],
    ) -> Result<PeacefulResult, EncounterError> {
        let def = registry
            .encounters
            .get(&self.encounter_def)
            .ok_or(EncounterError::UnknownContent)?;
        let matches = steps.len() == def.peaceful.steps.len()
            && steps
                .iter()
                .zip(def.peaceful.steps.iter())
                .all(|(a, b)| a == b);
        if !matches {
            return Err(EncounterError::BadPeacefulSteps);
        }
        if self.peaceful && self.won && self.phase == EncounterPhase::Reward {
            return Ok(PeacefulResult {
                duplicate: true,
                phase: EncounterPhase::Reward,
                peaceful: true,
                story_id: def.peaceful.story_id.clone(),
                lines: def.peaceful.lines.clone(),
            });
        }
        if self.phase != EncounterPhase::Dormant {
            return Err(EncounterError::BadPhase);
        }
        let member = self.members.get(actor).ok_or(EncounterError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        if member.absent {
            return Err(EncounterError::Absent);
        }
        self.peaceful = true;
        self.won = true;
        self.story_granted = true;
        self.phase = EncounterPhase::Reward;
        self.turn = 0;
        self.closed_reason = None;
        self.telegraph = None;
        self.peaceful_steps = steps.to_vec();
        Ok(PeacefulResult {
            duplicate: false,
            phase: EncounterPhase::Reward,
            peaceful: true,
            story_id: def.peaceful.story_id.clone(),
            lines: def.peaceful.lines.clone(),
        })
    }

    pub fn surrender_actor(&mut self, actor: &str) -> Result<SurrenderResult, EncounterError> {
        if self.phase == EncounterPhase::Closed {
            return Ok(SurrenderResult {
                phase: EncounterPhase::Closed,
                surrendered: false,
                closed_reason: self.closed_reason.clone(),
            });
        }
        let member = self.members.get_mut(actor).ok_or(EncounterError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        member.status = MemberStatus::Exited;
        member.chosen = None;
        member.guarding = false;
        member.absent = false;
        member.deadline_guard = false;
        self.deadline_guards.remove(actor);
        self.continue_votes.remove(actor);
        if self.active_actors().is_empty() {
            self.phase = EncounterPhase::Retreat;
            self.closed_reason = Some("surrender".to_string());
            self.won = false;
            self.telegraph = None;
            self.continue_required = false;
            return Ok(SurrenderResult {
                phase: self.phase,
                surrendered: true,
                closed_reason: self.closed_reason.clone(),
            });
        }
        Ok(SurrenderResult {
            phase: self.phase,
            surrendered: true,
            closed_reason: self.closed_reason.clone(),
        })
    }

    pub fn close(&mut self) -> Result<bool, EncounterError> {
        if self.phase == EncounterPhase::Closed {
            return Ok(true);
        }
        if !matches!(self.phase, EncounterPhase::Reward | EncounterPhase::Retreat) {
            return Err(EncounterError::BadPhase);
        }
        self.phase = EncounterPhase::Closed;
        self.telegraph = None;
        self.continue_required = false;
        Ok(false)
    }

    pub fn expected_reward(
        &self,
        actor: &str,
        slot: &str,
        economy: &EconomyState,
    ) -> Result<ExpectedReward, EncounterError> {
        if !self.won || self.peaceful || self.phase != EncounterPhase::Reward {
            return Err(EncounterError::NoReward);
        }
        let member = self.members.get(actor).ok_or(EncounterError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(EncounterError::NotActive);
        }
        let drop = self
            .manifest
            .drop_table
            .iter()
            .find(|d| d.slot == slot)
            .ok_or(EncounterError::UnknownSlot)?;
        if member.rewarded_slots.contains(slot) {
            return Err(EncounterError::AlreadyRewarded);
        }
        let realm = economy
            .realms
            .get(&self.realm)
            .ok_or(EncounterError::Economy(EconomyError::UnknownRealm))?;
        Ok(ExpectedReward {
            source: drop.source,
            receipt_id: reward_id(&self.id, actor, slot),
            group: realm.group.clone(),
            realm: self.realm.clone(),
            actor: actor.to_string(),
            asset: drop.asset.clone(),
            amount: drop.amount,
        })
    }

    pub fn claim_reward(
        &mut self,
        actor: &str,
        slot: &str,
        receipt: &SourceReceipt,
        economy: &mut EconomyState,
    ) -> Result<RewardGrant, EncounterError> {
        let expected = self.expected_reward(actor, slot, economy)?;
        if receipt.source != expected.source
            || receipt.receipt_id != expected.receipt_id
            || receipt.group != expected.group
            || receipt.realm != expected.realm
            || receipt.actor != expected.actor
            || receipt.asset != expected.asset
            || receipt.amount != expected.amount as u64
        {
            return Err(EncounterError::RewardMismatch("reward"));
        }
        let grant = economy
            .grant_source_reward(receipt)
            .map_err(EncounterError::Economy)?;
        if let Some(member) = self.members.get_mut(actor) {
            member.rewarded_slots.insert(slot.to_string());
        }
        Ok(grant)
    }

    pub fn journal_entry(&self, registry: &Registry) -> Option<JournalEntry> {
        if !self.story_granted {
            return None;
        }
        let def = registry.encounters.get(&self.encounter_def)?;
        let text = if self.peaceful {
            def.peaceful.lines.first()?.text.clone()
        } else {
            format!("Completed {} with a cooperative party.", def.name)
        };
        Some(JournalEntry {
            id: format!("encounter:{}", self.id),
            kind: "encounter".to_string(),
            encounter_id: self.id.clone(),
            story_id: self.manifest.story_id.clone(),
            title: def.name.clone(),
            text,
            peaceful: self.peaceful,
            won: self.won,
        })
    }
}

// ---------------------------------------------------------------------------
// Encounter book: party locking, parallel-run rejection, travel surrender
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RejoinResult {
    pub encounter_id: String,
    pub absent: bool,
    pub turn: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EncounterBook {
    pub encounters: BTreeMap<String, Encounter>,
    pub active_by_actor: BTreeMap<String, String>,
}

impl EncounterBook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn start(
        &mut self,
        registry: &Registry,
        profile_id: &str,
        profile_type: &str,
        seed: u32,
        realm: &str,
        site: &str,
        generation: u64,
        encounter_def: &str,
        participants: &[String],
    ) -> Result<String, EncounterError> {
        let encounter = Encounter::new(
            registry,
            profile_id,
            profile_type,
            seed,
            realm,
            site,
            generation,
            encounter_def,
            participants,
        )?;
        for actor in encounter.members.keys() {
            if self.active_by_actor.contains_key(actor) {
                return Err(EncounterError::ParallelRun);
            }
        }
        if self.encounters.contains_key(&encounter.id) {
            return Err(EncounterError::DuplicateRun);
        }
        let id = encounter.id.clone();
        for actor in encounter.members.keys() {
            self.active_by_actor.insert(actor.clone(), id.clone());
        }
        self.encounters.insert(id.clone(), encounter);
        Ok(id)
    }

    pub fn encounter(&self, id: &str) -> Result<&Encounter, EncounterError> {
        self.encounters.get(id).ok_or(EncounterError::UnknownEncounter)
    }

    pub fn encounter_mut(&mut self, id: &str) -> Result<&mut Encounter, EncounterError> {
        self.encounters
            .get_mut(id)
            .ok_or(EncounterError::UnknownEncounter)
    }

    pub fn active_for(&self, actor: &str) -> Option<&String> {
        self.active_by_actor.get(actor)
    }

    fn cleanup(&mut self, id: &str) {
        let (terminal, inactive): (bool, Vec<String>) = match self.encounters.get(id) {
            Some(enc) => (
                matches!(enc.phase, EncounterPhase::Retreat | EncounterPhase::Closed),
                enc.members
                    .iter()
                    .filter(|(_, m)| m.status != MemberStatus::Active)
                    .map(|(actor, _)| actor.clone())
                    .collect(),
            ),
            None => return,
        };
        if terminal {
            let keys: Vec<String> = self
                .active_by_actor
                .iter()
                .filter(|(_, value)| value.as_str() == id)
                .map(|(actor, _)| actor.clone())
                .collect();
            for actor in keys {
                self.active_by_actor.remove(&actor);
            }
        } else {
            for actor in inactive {
                if self.active_by_actor.get(&actor).map(|v| v.as_str()) == Some(id) {
                    self.active_by_actor.remove(&actor);
                }
            }
        }
    }

    pub fn enter(&mut self, id: &str, registry: &Registry) -> Result<Telegraph, EncounterError> {
        self.encounter_mut(id)?.enter(registry)
    }

    pub fn begin_collect(&mut self, id: &str) -> Result<EncounterPhase, EncounterError> {
        self.encounter_mut(id)?.begin_collect()
    }

    pub fn submit_choice(
        &mut self,
        id: &str,
        actor: &str,
        turn: u32,
        action: EncounterAction,
    ) -> Result<bool, EncounterError> {
        let out = self.encounter_mut(id)?.submit_choice(actor, turn, action)?;
        self.cleanup(id);
        Ok(out)
    }

    pub fn mark_absent(&mut self, id: &str, actor: &str) -> Result<(), EncounterError> {
        self.encounter_mut(id)?.mark_absent(actor)
    }

    pub fn mark_present(&mut self, id: &str, actor: &str) -> Result<(), EncounterError> {
        self.encounter_mut(id)?.mark_present(actor)
    }

    pub fn rejoin(&mut self, actor: &str, id: &str) -> Result<RejoinResult, EncounterError> {
        if self.active_by_actor.get(actor).map(|v| v.as_str()) != Some(id) {
            return Err(EncounterError::NotActive);
        }
        self.mark_present(id, actor)?;
        let enc = self.encounter(id)?;
        let member = enc.members.get(actor).ok_or(EncounterError::NotMember)?;
        Ok(RejoinResult {
            encounter_id: id.to_string(),
            absent: member.absent,
            turn: enc.turn,
        })
    }

    pub fn announce_deadline(
        &mut self,
        id: &str,
        economy: &EconomyState,
        tick: &OperatorTick,
        deadline_tick: u64,
    ) -> Result<DeadlineResult, EncounterError> {
        self.encounter_mut(id)?
            .announce_deadline(economy, tick, deadline_tick)
    }

    pub fn apply_deadline_guard(
        &mut self,
        id: &str,
        economy: &EconomyState,
        tick: &OperatorTick,
    ) -> Result<DeadlineGuardResult, EncounterError> {
        self.encounter_mut(id)?
            .apply_deadline_guard(economy, tick)
    }

    pub fn vote_continue(
        &mut self,
        id: &str,
        actor: &str,
        yes: bool,
    ) -> Result<VoteResult, EncounterError> {
        let out = self.encounter_mut(id)?.vote_continue(actor, yes)?;
        self.cleanup(id);
        Ok(out)
    }

    pub fn withdraw(&mut self, id: &str, actor: &str) -> Result<WithdrawResult, EncounterError> {
        let out = self.encounter_mut(id)?.withdraw(actor)?;
        self.cleanup(id);
        Ok(out)
    }

    pub fn exit(&mut self, id: &str, actor: &str) -> Result<ExitResult, EncounterError> {
        let out = self.encounter_mut(id)?.exit(actor)?;
        self.cleanup(id);
        Ok(out)
    }

    pub fn resolve_turn(
        &mut self,
        id: &str,
        turn: u32,
        registry: &Registry,
    ) -> Result<TurnOutcome, EncounterError> {
        let out = self.encounter_mut(id)?.resolve_turn(turn, registry)?;
        self.cleanup(id);
        Ok(out)
    }

    pub fn resolve_peaceful(
        &mut self,
        id: &str,
        registry: &Registry,
        actor: &str,
        steps: &[String],
    ) -> Result<PeacefulResult, EncounterError> {
        self.encounter_mut(id)?.resolve_peaceful(registry, actor, steps)
    }

    pub fn claim_reward(
        &mut self,
        id: &str,
        actor: &str,
        slot: &str,
        receipt: &SourceReceipt,
        economy: &mut EconomyState,
    ) -> Result<RewardGrant, EncounterError> {
        self.encounter_mut(id)?
            .claim_reward(actor, slot, receipt, economy)
    }

    pub fn surrender_actor(
        &mut self,
        id: &str,
        actor: &str,
    ) -> Result<SurrenderResult, EncounterError> {
        let out = self.encounter_mut(id)?.surrender_actor(actor)?;
        self.cleanup(id);
        Ok(out)
    }

    pub fn travel_surrender(
        &mut self,
        actor: &str,
        dest_realm: &str,
    ) -> Result<Option<String>, EncounterError> {
        let id = match self.active_by_actor.get(actor).cloned() {
            Some(id) => id,
            None => return Ok(None),
        };
        let realm = self
            .encounter(&id)?
            .realm
            .clone();
        if realm == dest_realm {
            return Ok(None);
        }
        self.surrender_actor(&id, actor)?;
        Ok(Some(id))
    }

    pub fn close(&mut self, id: &str) -> Result<bool, EncounterError> {
        let out = self.encounter_mut(id)?.close()?;
        self.cleanup(id);
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::v2::economy::{sign_operator_tick, sign_source_receipt};
    use ed25519_dalek::SigningKey;

    fn actor(n: u8) -> String {
        format!("{}{}", (b'a' + (n % 26)) as char, "0".repeat(63)).chars().take(64).collect()
    }
    fn registry() -> Registry {
        Registry::embedded().unwrap()
    }
    fn economy(profile_type: &str) -> (EconomyState, SigningKey) {
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let mut state = EconomyState::new(
            &super::super::profile::Profile {
                rules_version: "freeworld-rules/v2".to_string(),
                atlas_namespace: "test".to_string(),
                terrain_version: 1,
                profile_type: if profile_type == "stewarded" {
                    super::super::profile::ProfileType::Stewarded
                } else {
                    super::super::profile::ProfileType::Open
                },
                seed: 7351,
                yield_rate: 1,
                grow: 2,
                commons: false,
            },
            true,
        )
        .unwrap();
        state.set_reward_authority(&hex::encode(key.verifying_key().to_bytes())).unwrap();
        state.ensure_player(&actor(1), "haven");
        (state, key)
    }
    fn setup_party(book: &mut EncounterBook, profile_type: &str) -> String {
        let reg = registry();
        book.start(
            &reg,
            "b".repeat(64).as_str(),
            profile_type,
            7351,
            "haven",
            "thornmere_grove",
            0,
            "thornmere_bramble",
            &[actor(1), actor(2)],
        )
        .unwrap()
    }

    #[test]
    fn formulas_match_golden_vectors() {
        assert_eq!(strike_damage(5, 0, 2), 3);
        assert_eq!(strike_damage(5, 2, 2), 5);
        assert_eq!(strike_damage(1, 0, 5), 1);
        assert_eq!(guard_damage(5), 3);
        assert_eq!(guard_damage(0), 0);
        assert_eq!(guard_damage(1), 1);
        assert_eq!(encounter_id(&"a".repeat(64), "haven", "thornmere_grove", 0),
            "3379e1011b9d0a35150b5d453608de3c31f616a5f52cfba77839378817011076");
        assert_eq!(reward_id("3379e1011b9d0a35150b5d453608de3c31f616a5f52cfba77839378817011076",
            &"a".repeat(64), "core"),
            "149498eba4304feb36d8b0d4673e5a95503217d7bcfa52ad61024630e4928274");
    }

    #[test]
    fn fw032_guard_and_duplicate_winning_turn_one_reward() {
        let reg = registry();
        let mut book = EncounterBook::new();
        let id = setup_party(&mut book, "open");
        book.enter(&id, &reg).unwrap();
        book.begin_collect(&id).unwrap();
        // Turn 1: both Guard; 5 incoming becomes 3 on actor 1 (lowest actor ID).
        book.submit_choice(&id, &actor(1), 1, EncounterAction::Guard).unwrap();
        book.submit_choice(&id, &actor(2), 1, EncounterAction::Guard).unwrap();
        let out = book.resolve_turn(&id, 1, &reg).unwrap();
        let action = out.enemy_action.unwrap();
        assert_eq!(action.target.as_deref(), Some(actor(1).as_str()));
        assert_eq!(action.raw_damage, 5);
        assert_eq!(action.damage, 3);
        assert_eq!(action.guarded, true);
        assert_eq!(out.member_hp.get(&actor(1)), Some(&9));
        // Turn 2: two Strikes deal 3 each (5 - armor 2); duplicate Strike once.
        book.begin_collect(&id).unwrap();
        book.submit_choice(&id, &actor(1), 2, EncounterAction::Strike).unwrap();
        book.submit_choice(&id, &actor(2), 2, EncounterAction::Strike).unwrap();
        assert!(book.submit_choice(&id, &actor(2), 2, EncounterAction::Strike).unwrap());
        let out2 = book.resolve_turn(&id, 2, &reg).unwrap();
        assert_eq!(out2.damage_dealt, 6);
        // Turn 3: winning turn, then duplicate winning turn returns cached outcome.
        book.begin_collect(&id).unwrap();
        book.submit_choice(&id, &actor(1), 3, EncounterAction::Strike).unwrap();
        book.submit_choice(&id, &actor(2), 3, EncounterAction::Strike).unwrap();
        let win = book.resolve_turn(&id, 3, &reg).unwrap();
        assert!(win.won);
        assert_eq!(win.damage_dealt, 3);
        assert_eq!(win.phase, EncounterPhase::Reward);
        let dup = book.resolve_turn(&id, 3, &reg).unwrap();
        assert_eq!(dup, win);
        let (mut econ, key) = economy("open");
        let expected = book.encounter(&id).unwrap().expected_reward(&actor(1), "core", &econ).unwrap();
        assert_eq!(expected.receipt_id, reward_id(&id, &actor(1), "core"));
        let receipt = sign_source_receipt(
            &key,
            SourceReceipt {
                source: expected.source,
                receipt_id: expected.receipt_id,
                group: expected.group,
                realm: expected.realm,
                actor: expected.actor,
                asset: expected.asset,
                amount: expected.amount as u64,
                issuer: String::new(),
                signature: String::new(),
            },
        );
        let grant = book.claim_reward(&id, &actor(1), "core", &receipt, &mut econ).unwrap();
        assert_eq!(grant.amount, 2);
        let again = book.claim_reward(&id, &actor(1), "core", &receipt, &mut econ);
        assert_eq!(again.err().unwrap().code(), "ALREADY_REWARDED");
        assert_eq!(econ.used_receipts.len(), 1);
    }

    #[test]
    fn fw033_absent_member_rejoin_and_abandoned_party() {
        let reg = registry();
        let mut book = EncounterBook::new();
        let id = setup_party(&mut book, "open");
        book.enter(&id, &reg).unwrap();
        book.begin_collect(&id).unwrap();
        book.submit_choice(&id, &actor(1), 1, EncounterAction::Guard).unwrap();
        book.mark_absent(&id, &actor(2)).unwrap();
        assert_eq!(
            book.resolve_turn(&id, 1, &reg).unwrap_err().code(),
            "ABSENT_BLOCKS"
        );
        let rejoin = book.rejoin(&actor(2), &id).unwrap();
        assert_eq!(rejoin.turn, 1);
        assert!(!rejoin.absent);
        book.submit_choice(&id, &actor(2), 1, EncounterAction::Strike).unwrap();
        let out = book.resolve_turn(&id, 1, &reg).unwrap();
        assert_eq!(out.phase, EncounterPhase::Telegraph);
        book.begin_collect(&id).unwrap();
        book.mark_absent(&id, &actor(2)).unwrap();
        book.exit(&id, &actor(1)).unwrap();
        let out = book.exit(&id, &actor(2)).unwrap();
        assert_eq!(out.phase, EncounterPhase::Retreat);
        assert_eq!(out.closed_reason.as_deref(), Some("abandoned"));
        let enc = book.encounter(&id).unwrap();
        assert_eq!(enc.expected_reward(&actor(1), "core", &economy("open").0).err().unwrap().code(), "NO_REWARD");
        let new_id = book.start(
            &reg, &"b".repeat(64), "open", 7351, "haven", "thornmere_grove", 1,
            "thornmere_bramble", &[actor(1)],
        ).unwrap();
        assert_ne!(new_id, id);
    }

    #[test]
    fn open_continue_vote_and_stewarded_deadline_guard() {
        let reg = registry();
        let mut book = EncounterBook::new();
        let id = setup_party(&mut book, "open");
        book.enter(&id, &reg).unwrap();
        book.begin_collect(&id).unwrap();
        let w = book.withdraw(&id, &actor(1)).unwrap();
        assert!(w.continue_required);
        book.vote_continue(&id, &actor(2), false).unwrap();
        assert_eq!(book.encounter(&id).unwrap().phase, EncounterPhase::Retreat);

        let mut book2 = EncounterBook::new();
        let sid = setup_party(&mut book2, "stewarded");
        book2.enter(&sid, &reg).unwrap();
        book2.begin_collect(&sid).unwrap();
        let operator = SigningKey::from_bytes(&[9u8; 32]);
        let mut stew = economy("stewarded").0;
        stew.set_operator_key(&hex::encode(operator.verifying_key().to_bytes())).unwrap();
        let tick1 = sign_operator_tick(&operator, &hex::encode(operator.verifying_key().to_bytes()), 1);
        book2.announce_deadline(&sid, &stew, &tick1, 5).unwrap();
        book2.mark_absent(&sid, &actor(2)).unwrap();
        let early = sign_operator_tick(&operator, &hex::encode(operator.verifying_key().to_bytes()), 4);
        assert_eq!(book2.apply_deadline_guard(&sid, &stew, &early).unwrap_err().code(), "TICK_BEFORE_DEADLINE");
        let due = sign_operator_tick(&operator, &hex::encode(operator.verifying_key().to_bytes()), 5);
        let assigned = book2.apply_deadline_guard(&sid, &stew, &due).unwrap();
        assert_eq!(assigned.assigned, vec![actor(2)]);
        assert_eq!(book2.encounter(&sid).unwrap().members.get(&actor(2)).unwrap().chosen, Some(EncounterAction::Guard));
    }

    #[test]
    fn peaceful_alternative_and_guardian_no_partial_reward() {
        let reg = registry();
        let mut book = EncounterBook::new();
        let id = setup_party(&mut book, "open");
        let steps = vec!["observe_growth".to_string(), "offer_seed".to_string(), "listen".to_string()];
        let out = book.resolve_peaceful(&id, &reg, &actor(1), &steps).unwrap();
        assert!(out.peaceful);
        assert_eq!(out.story_id, "story.thornmere");
        assert!(book.encounter(&id).unwrap().journal_entry(&reg).unwrap().story_id == "story.thornmere");
        assert_eq!(book.encounter(&id).unwrap().expected_reward(&actor(1), "core", &economy("open").0).err().unwrap().code(), "NO_REWARD");
    }
}
