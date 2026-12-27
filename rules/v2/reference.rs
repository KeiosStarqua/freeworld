//! Slow, normative v2 reference reducer. Open orders resolved records by
//! ascending (dependency depth, body ID). Author chains are consumed by the
//! first chain-valid contender in that canonical order, even when gameplay
//! rejects the action. Presence is never read here.
use super::codec::{
    canonical_value_string, decode_verified, sha256_hex, CodecError, Intent, Packet, V2Action,
};
use super::profile::Profile;
use crate::game::{Action as V1Action, Game};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, VecDeque};

pub type Id = String;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RejectCode {
    SeqConflict,
    BadPrev,
    UnknownDep,
    BadRealm,
    RuleDenied,
}

impl RejectCode {
    pub fn as_str(self) -> &'static str {
        match self {
            RejectCode::SeqConflict => "SEQ_CONFLICT",
            RejectCode::BadPrev => "BAD_PREV",
            RejectCode::UnknownDep => "UNKNOWN_DEP",
            RejectCode::BadRealm => "BAD_REALM",
            RejectCode::RuleDenied => "RULE_DENIED",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    Applied(Vec<Id>),
    Rejected(RejectCode),
    Pending(Vec<Id>),
}

impl Outcome {
    pub fn applied_effects(&self) -> &[Id] {
        match self {
            Outcome::Applied(effects) => effects,
            _ => &[],
        }
    }
    pub fn code(&self) -> Option<&'static str> {
        match self {
            Outcome::Rejected(code) => Some(code.as_str()),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReplayError {
    BadProfile,
    IntegrityConflict(Id),
    Serialization,
    StateMismatch,
    StalePlan,
    InvalidChange,
}

impl ReplayError {
    pub fn code(&self) -> &'static str {
        match self {
            ReplayError::BadProfile => "BAD_PROFILE",
            ReplayError::IntegrityConflict(_) => "INTEGRITY_CONFLICT",
            ReplayError::Serialization => "SERIALIZATION_ERROR",
            ReplayError::StateMismatch => "STATE_MISMATCH",
            ReplayError::StalePlan => "STALE_PLAN",
            ReplayError::InvalidChange => "INVALID_CHANGE",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AdmissionFailure {
    pub index: usize,
    pub code: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Roots {
    pub game_root: String,
    pub protocol_root: String,
}

#[derive(Clone)]
pub struct ProtocolState {
    pub profile: Profile,
    pub game: Game,
    pub intents: BTreeMap<Id, Intent>,
    pub packets: BTreeMap<Id, Packet>,
    pub records: BTreeMap<Id, Outcome>,
    pub order: Vec<Id>,
    pub heads: BTreeMap<String, (u64, Id)>,
}

impl ProtocolState {
    pub fn genesis(profile: &Profile) -> Result<Self, ReplayError> {
        profile.validate().map_err(|_| ReplayError::BadProfile)?;
        Ok(Self {
            profile: (*profile).clone(),
            game: Game::new(profile.v1_profile()),
            intents: BTreeMap::new(),
            packets: BTreeMap::new(),
            records: BTreeMap::new(),
            order: Vec::new(),
            heads: BTreeMap::new(),
        })
    }
}

#[derive(Clone)]
pub struct ReplayReport {
    pub state: ProtocolState,
    pub admission_errors: Vec<AdmissionFailure>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    OrderChanged {
        from: Vec<Id>,
        to: Vec<Id>,
    },
    OutcomeChanged {
        id: Id,
        from: Option<Outcome>,
        to: Option<Outcome>,
    },
    GameRootChanged {
        from: String,
        to: String,
    },
}

#[derive(Clone)]
pub struct Plan {
    pub base: Roots,
    pub next: ProtocolState,
    pub next_roots: Roots,
    pub admission_errors: Vec<AdmissionFailure>,
    pub changes: Vec<Change>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommitReport {
    pub roots: Roots,
    pub changes: Vec<Change>,
    pub admission_errors: Vec<AdmissionFailure>,
}

pub fn effect_id(intent_id: &str, action_tag: &str, ordinal: u32) -> Id {
    let body = format!(
        "[\"freeworld-effect\",2,\"{}\",\"{}\",{}]",
        intent_id, action_tag, ordinal
    );
    sha256_hex(body.as_bytes())
}

pub(crate) fn to_v1_action(action: &V2Action) -> V1Action {
    match action {
        V2Action::Name { text } => V1Action::Name(text.to_string()),
        V2Action::Gather { x, z } => V1Action::Gather(*x, *z),
        V2Action::Craft { item } => V1Action::Craft(item.to_string()),
        V2Action::Build { x, z, kind, label } => {
            V1Action::Build(*x, *z, kind.to_string(), label.to_string())
        }
        V2Action::Remove { x, z } => V1Action::Remove(*x, *z),
        V2Action::Tend { x, z } => V1Action::Tend(*x, *z),
        V2Action::Reap { x, z } => V1Action::Reap(*x, *z),
        V2Action::Home { x, z } => V1Action::Home(*x, *z),
        V2Action::Nation { name } => V1Action::Nation(name.to_string()),
        V2Action::Join { owner } => V1Action::Join(owner.to_string()),
        V2Action::Law { closed } => V1Action::Law(*closed),
        V2Action::Leave => V1Action::Leave,
        V2Action::Offer { give, n, want, count, title } => {
            V1Action::Offer(give.to_string(), *n, want.to_string(), *count, title.to_string())
        }
        V2Action::Buy { order } => V1Action::Buy(order.to_string()),
        V2Action::Cancel { order } => V1Action::Cancel(order.to_string()),
        V2Action::Realm { name, seed, yield_rate, grow, commons } => {
            V1Action::Realm(name.to_string(), *seed, *yield_rate, *grow, *commons)
        }
        V2Action::Travel { x, z } => V1Action::Travel(*x, *z),
        V2Action::Return => V1Action::Return,
        V2Action::Design { name, style, material, amount } => {
            V1Action::Design(name.to_string(), *style, material.to_string(), *amount)
        }
        V2Action::Note { x, z, text } => V1Action::Note(*x, *z, text.to_string()),
    }
}

// Literal machine codes only; the v1 strings are internal diagnostics and are
// never sent as localized UI copy.
pub(crate) fn map_rule_error(message: &str) -> RejectCode {
    match message {
        "Player is in a different realm" | "Unknown realm" => RejectCode::BadRealm,
        "Unknown recipe"
        | "Unknown building"
        | "Unknown nation"
        | "No building"
        | "No planting here"
        | "Listing already closed"
        | "No gateway here" => RejectCode::UnknownDep,
        _ => RejectCode::RuleDenied,
    }
}

pub(crate) fn outcome_json(outcome: &Outcome) -> Value {
    match outcome {
        Outcome::Applied(effects) => {
            let mut sorted = (*effects).clone();
            sorted.sort();
            json!(["applied", sorted])
        }
        Outcome::Rejected(code) => json!(["rejected", code.as_str()]),
        Outcome::Pending(missing) => {
            let mut sorted = (*missing).clone();
            sorted.sort();
            json!(["pending", sorted])
        }
    }
}

fn recompute(
    profile: &Profile,
    intents: &BTreeMap<Id, Intent>,
    packets: &BTreeMap<Id, Packet>,
) -> Result<ProtocolState, ReplayError> {
    let mut parents: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
    let mut reverse: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
    for (id, intent) in intents {
        let mut refs: Vec<Id> = Vec::new();
        if let Some(basis) = &intent.basis {
            refs.push(basis.to_string());
        }
        if let Some(prev) = &intent.prev_author {
            refs.push(prev.to_string());
        }
        refs.sort();
        refs.dedup();
        for parent in &refs {
            reverse.entry(parent.to_string()).or_default().push(id.to_string());
        }
        parents.insert(id.to_string(), refs);
    }

    // Missing dependencies propagate transitively to every descendant.
    let mut pending_missing: BTreeMap<Id, BTreeSet<Id>> = BTreeMap::new();
    let mut queue: VecDeque<Id> = VecDeque::new();
    for (id, refs) in &parents {
        let mut missing_here = false;
        for parent in refs {
            if !intents.contains_key(parent) {
                pending_missing
                    .entry(id.to_string())
                    .or_default()
                    .insert(parent.to_string());
                missing_here = true;
            }
        }
        if missing_here {
            queue.push_back(id.to_string());
        }
    }
    while let Some(node) = queue.pop_front() {
        let missing = match pending_missing.get(&node) {
            Some(set) => (*set).clone(),
            None => continue,
        };
        if let Some(children) = reverse.get(&node) {
            for child in children {
                if !intents.contains_key(child) {
                    continue;
                }
                let entry = pending_missing.entry(child.to_string()).or_default();
                let before = entry.len();
                entry.extend(missing.iter().cloned());
                if entry.len() != before {
                    queue.push_back(child.to_string());
                }
            }
        }
    }

    let remaining: BTreeSet<Id> = intents
        .keys()
        .filter(|id| !pending_missing.contains_key(*id))
        .cloned()
        .collect();
    let mut unresolved = remaining.clone();
    let mut parent_count: BTreeMap<Id, usize> = BTreeMap::new();
    let mut max_parent_depth: BTreeMap<Id, usize> = BTreeMap::new();
    let mut children: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
    let mut ready: BTreeSet<(usize, Id)> = BTreeSet::new();
    for id in &remaining {
        let refs = parents.get(id).cloned().unwrap_or_default();
        let mut count = 0usize;
        for parent in &refs {
            if remaining.contains(parent) {
                children
                    .entry(parent.to_string())
                    .or_default()
                    .push(id.to_string());
                count += 1;
            }
        }
        parent_count.insert(id.to_string(), count);
        max_parent_depth.insert(id.to_string(), 0);
        if count == 0 {
            ready.insert((1, id.to_string()));
        }
    }
    let mut order: Vec<Id> = Vec::new();
    while let Some((depth, id)) = ready.pop_first() {
        if !unresolved.remove(&id) {
            continue;
        }
        order.push(id.to_string());
        if let Some(kids) = children.get(&id) {
            for kid in kids {
                if !unresolved.contains(kid) {
                    continue;
                }
                if let Some(count) = parent_count.get_mut(kid) {
                    *count -= 1;
                }
                if let Some(max_depth) = max_parent_depth.get_mut(kid) {
                    if depth > *max_depth {
                        *max_depth = depth;
                    }
                }
                let ready_now = parent_count.get(kid).copied().unwrap_or(0) == 0;
                if ready_now {
                    let child_depth = max_parent_depth.get(kid).copied().unwrap_or(0) + 1;
                    ready.insert((child_depth, kid.to_string()));
                }
            }
        }
    }

    let mut records: BTreeMap<Id, Outcome> = BTreeMap::new();
    for (id, missing) in &pending_missing {
        records.insert(id.to_string(), Outcome::Pending(missing.iter().cloned().collect()));
    }
    for id in &unresolved {
        records.insert(id.to_string(), Outcome::Rejected(RejectCode::UnknownDep));
    }

    let mut game = Game::new(profile.v1_profile());
    let mut heads: BTreeMap<String, (u64, Id)> = BTreeMap::new();
    for id in &order {
        let intent = match intents.get(id) {
            Some(intent) => intent,
            None => continue,
        };
        let author = &intent.author;
        let head = heads.get(author).cloned();
        let mut chain_ok = false;
        match &head {
            None => {
                if intent.seq == 1 {
                    chain_ok = true;
                } else {
                    records.insert(id.to_string(), Outcome::Rejected(RejectCode::BadPrev));
                }
            }
            Some((head_seq, head_id)) => {
                if intent.seq <= *head_seq {
                    records.insert(id.to_string(), Outcome::Rejected(RejectCode::SeqConflict));
                } else if intent.seq != *head_seq + 1 {
                    records.insert(id.to_string(), Outcome::Rejected(RejectCode::BadPrev));
                } else if intent.prev_author.as_deref() != Some(head_id.as_str()) {
                    records.insert(id.to_string(), Outcome::Rejected(RejectCode::BadPrev));
                } else {
                    chain_ok = true;
                }
            }
        }
        if !chain_ok {
            continue;
        }
        // A chain-valid contender consumes the author slot even if gameplay
        // rejects it below.
        heads.insert(author.to_string(), (intent.seq, id.to_string()));
        let realm = intent.realm.as_str();
        let player_realm = game
            .players
            .get(author)
            .map(|p| p.realm.as_str())
            .unwrap_or("haven");
        if player_realm != realm || !game.realms.contains_key(realm) {
            records.insert(id.to_string(), Outcome::Rejected(RejectCode::BadRealm));
            continue;
        }
        let action = to_v1_action(&intent.action);
        let mut next_game = game.clone();
        match next_game.apply(id.as_str(), author.as_str(), realm, &action) {
            Ok(_) => {
                game = next_game;
                let effect = effect_id(id, intent.action.tag(), 0);
                records.insert(id.to_string(), Outcome::Applied(vec![effect]));
            }
            Err(message) => {
                records.insert(
                    id.to_string(),
                    Outcome::Rejected(map_rule_error(message)),
                );
            }
        }
    }

    Ok(ProtocolState {
        profile: (*profile).clone(),
        game,
        intents: (*intents).clone(),
        packets: (*packets).clone(),
        records,
        order,
        heads,
    })
}

fn absorb_packets(
    profile: &Profile,
    intents: &mut BTreeMap<Id, Intent>,
    packets: &mut BTreeMap<Id, Packet>,
    incoming: &[Packet],
    failures: &mut Vec<AdmissionFailure>,
) -> Result<(), ReplayError> {
    for (index, packet) in incoming.iter().enumerate() {
        match decode_verified(profile, packet) {
            Ok(verified) => {
                if let Some(existing) = intents.get(&verified.id) {
                    if existing != &verified.intent {
                        return Err(ReplayError::IntegrityConflict(verified.id));
                    }
                }
                let replace = packets
                    .get(&verified.id)
                    .map_or(true, |old| packet.s.as_str() < old.s.as_str());
                if replace {
                    packets.insert(verified.id.clone(), (*packet).clone());
                }
                intents.insert(verified.id, verified.intent);
            }
            Err(error) => failures.push(AdmissionFailure {
                index,
                code: error.code(),
            }),
        }
    }
    Ok(())
}

pub fn reference_replay(profile: &Profile, packets: &[Packet]) -> Result<ReplayReport, ReplayError> {
    profile.validate().map_err(|_| ReplayError::BadProfile)?;
    let mut intents: BTreeMap<Id, Intent> = BTreeMap::new();
    let mut selected: BTreeMap<Id, Packet> = BTreeMap::new();
    let mut admission_errors = Vec::new();
    absorb_packets(
        profile,
        &mut intents,
        &mut selected,
        packets,
        &mut admission_errors,
    )?;
    let state = recompute(profile, &intents, &selected)?;
    Ok(ReplayReport {
        state,
        admission_errors,
    })
}

pub fn state_roots(profile: &Profile, state: &ProtocolState) -> Result<Roots, ReplayError> {
    profile.validate().map_err(|_| ReplayError::BadProfile)?;
    if state.profile.profile_id() != profile.profile_id() {
        return Err(ReplayError::StateMismatch);
    }
    let game_value = serde_json::to_value(&state.game).map_err(|_| ReplayError::Serialization)?;
    let game_json = canonical_value_string(&game_value).map_err(|_| ReplayError::Serialization)?;
    let game_root = sha256_hex(game_json.as_bytes());
    let order_value: Vec<Value> = state.order.iter().map(|id| json!(id)).collect();
    let records_value: Vec<Value> = state
        .records
        .iter()
        .map(|(id, outcome)| json!([id, outcome_json(outcome)]))
        .collect();
    let heads_value: Vec<Value> = state
        .heads
        .iter()
        .map(|(author, (seq, id))| json!([author, seq.to_string(), id]))
        .collect();
    let snapshot = json!([
        "protocol-root",
        2,
        profile.profile_id(),
        game_root,
        order_value,
        records_value,
        heads_value
    ]);
    let protocol_json =
        canonical_value_string(&snapshot).map_err(|_| ReplayError::Serialization)?;
    let protocol_root = sha256_hex(protocol_json.as_bytes());
    Ok(Roots {
        game_root,
        protocol_root,
    })
}

pub fn plan(
    profile: &Profile,
    state: &ProtocolState,
    packets: &[Packet],
) -> Result<Plan, ReplayError> {
    profile.validate().map_err(|_| ReplayError::BadProfile)?;
    if state.profile.profile_id() != profile.profile_id() {
        return Err(ReplayError::StateMismatch);
    }
    let base = state_roots(profile, state)?;
    let mut intents = state.intents.clone();
    let mut selected = state.packets.clone();
    let mut admission_errors = Vec::new();
    absorb_packets(
        profile,
        &mut intents,
        &mut selected,
        packets,
        &mut admission_errors,
    )?;
    let next = recompute(profile, &intents, &selected)?;
    let next_roots = state_roots(profile, &next)?;
    let mut changes = Vec::new();
    if state.order != next.order {
        changes.push(Change::OrderChanged {
            from: state.order.clone(),
            to: next.order.clone(),
        });
    }
    let ids: BTreeSet<&Id> = state.records.keys().chain(next.records.keys()).collect();
    for id in ids {
        let from = state.records.get(id).cloned();
        let to = next.records.get(id).cloned();
        if from != to {
            changes.push(Change::OutcomeChanged {
                id: id.to_string(),
                from,
                to,
            });
        }
    }
    if base.game_root != next_roots.game_root {
        changes.push(Change::GameRootChanged {
            from: base.game_root.clone(),
            to: next_roots.game_root.clone(),
        });
    }
    Ok(Plan {
        base,
        next,
        next_roots,
        admission_errors,
        changes,
    })
}

pub fn commit(state: &mut ProtocolState, plan: Plan) -> Result<CommitReport, ReplayError> {
    let current = state_roots(&state.profile, state)?;
    if current != plan.base {
        return Err(ReplayError::StalePlan);
    }
    let expected = state_roots(&plan.next.profile, &plan.next)?;
    if expected != plan.next_roots {
        return Err(ReplayError::StateMismatch);
    }
    *state = plan.next;
    Ok(CommitReport {
        roots: plan.next_roots,
        changes: plan.changes,
        admission_errors: plan.admission_errors,
    })
}

pub fn decode_error_code(error: CodecError) -> &'static str {
    error.code()
}
