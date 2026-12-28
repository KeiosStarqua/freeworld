//! Incremental v2 replay with verified-packet indexes and cached prefix
//! projections. The slow reference reducer remains the correctness oracle;
//! replay here reuses a validated checkpoint at/before the common prefix and
//! re-evaluates only the changed suffix. No cache has authority over the open
//! packet log, and no secret is stored in any cache entry.
use super::cache::{
    make_checkpoint, prefix_digest, validate_checkpoint, Checkpoint, CheckpointCache,
    SignatureCache, SignatureLookup,
};
use super::codec::{
    decode_verified, CodecError, Intent, Packet, V2Action, VerifiedIntent,
};
use super::profile::Profile;
use super::reference::{
    effect_id, map_rule_error, state_roots, to_v1_action, AdmissionFailure, Change, Id, Outcome,
    ProtocolState, RejectCode, ReplayError, Roots,
};
use crate::game::Game;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

pub const DEFAULT_CHECKPOINT_INTERVAL: usize = 128;
pub const DEFAULT_MAX_CHECKPOINTS: usize = 8;
pub const DEFAULT_SIGNATURE_CACHE_ENTRIES: usize = 4096;

#[derive(Clone, Debug)]
pub struct IndexConfig {
    pub checkpoint_interval: usize,
    pub max_checkpoints: usize,
    pub signature_cache_entries: usize,
}

impl Default for IndexConfig {
    fn default() -> Self {
        Self {
            checkpoint_interval: DEFAULT_CHECKPOINT_INTERVAL,
            max_checkpoints: DEFAULT_MAX_CHECKPOINTS,
            signature_cache_entries: DEFAULT_SIGNATURE_CACHE_ENTRIES,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ReplayCounters {
    pub cache_hits: u64,
    pub cache_misses: u64,
    pub cache_invalidations: u64,
    pub cache_evictions: u64,
    pub checkpoints_created: u64,
    pub signature_cache_hits: u64,
    pub signature_cache_misses: u64,
    pub signature_cache_corrupt: u64,
    pub full_reducer_calls: u64,
    pub incremental_updates: u64,
    pub suffix_records_replayed: u64,
    pub common_prefix: u64,
    pub last_replayed_from: u64,
}

#[derive(Clone, Debug)]
pub struct UpdateReport {
    pub roots: Roots,
    pub changes: Vec<Change>,
    pub admission_errors: Vec<AdmissionFailure>,
    pub counters: ReplayCounters,
    pub common_prefix: usize,
    pub used_checkpoint_length: usize,
    pub replayed_records: usize,
    pub cache_hit: bool,
}

/// Materialized dependency/protocol index maintained alongside the log.
#[derive(Clone, Default)]
pub struct DependencyIndex {
    pub verified: BTreeMap<Id, Intent>,
    pub children: BTreeMap<Id, Vec<Id>>,
    pub missing: BTreeMap<Id, BTreeSet<Id>>,
    pub ordered: Vec<(usize, Id)>,
    pub order_index: BTreeMap<Id, usize>,
    pub actor_heads: BTreeMap<String, (u64, Id)>,
    pub outcomes: BTreeMap<Id, Outcome>,
    pub prefix_commitments: BTreeMap<usize, String>,
    pub by_author: BTreeMap<String, BTreeSet<Id>>,
    pub by_tile: BTreeMap<(i32, i32), BTreeSet<Id>>,
}

struct GraphMeta {
    children: BTreeMap<Id, Vec<Id>>,
    pending_missing: BTreeMap<Id, BTreeSet<Id>>,
    ordered: Vec<(usize, Id)>,
    unresolved: BTreeSet<Id>,
}

fn action_tile(action: &V2Action) -> Option<(i32, i32)> {
    match action {
        V2Action::Gather { x, z }
        | V2Action::Remove { x, z }
        | V2Action::Tend { x, z }
        | V2Action::Reap { x, z }
        | V2Action::Home { x, z }
        | V2Action::Travel { x, z }
        | V2Action::Build { x, z, .. }
        | V2Action::Note { x, z, .. } => Some((*x, *z)),
        _ => None,
    }
}

fn build_graph(verified: &BTreeMap<Id, Intent>) -> GraphMeta {
    let mut parents: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
    let mut children: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
    for (id, intent) in verified {
        let mut refs: Vec<Id> = Vec::new();
        if let Some(basis) = &intent.basis {
            refs.push(basis.clone());
        }
        if let Some(prev) = &intent.prev_author {
            refs.push(prev.clone());
        }
        refs.sort();
        refs.dedup();
        for parent in &refs {
            children
                .entry(parent.clone())
                .or_default()
                .push(id.clone());
        }
        parents.insert(id.clone(), refs);
    }

    let mut pending_missing: BTreeMap<Id, BTreeSet<Id>> = BTreeMap::new();
    let mut queue: VecDeque<Id> = VecDeque::new();
    for (id, refs) in &parents {
        let mut missing_here = false;
        for parent in refs {
            if !verified.contains_key(parent) {
                pending_missing
                    .entry(id.clone())
                    .or_default()
                    .insert(parent.clone());
                missing_here = true;
            }
        }
        if missing_here {
            queue.push_back(id.clone());
        }
    }
    while let Some(node) = queue.pop_front() {
        let missing = match pending_missing.get(&node) {
            Some(set) => set.clone(),
            None => continue,
        };
        if let Some(dependents) = children.get(&node) {
            for child in dependents {
                if !verified.contains_key(child) {
                    continue;
                }
                let entry = pending_missing.entry(child.clone()).or_default();
                let before = entry.len();
                entry.extend(missing.iter().cloned());
                if entry.len() != before {
                    queue.push_back(child.clone());
                }
            }
        }
    }

    let remaining: BTreeSet<Id> = verified
        .keys()
        .filter(|id| !pending_missing.contains_key(*id))
        .cloned()
        .collect();
    let mut unresolved = remaining.clone();
    let mut parent_count: BTreeMap<Id, usize> = BTreeMap::new();
    let mut max_parent_depth: BTreeMap<Id, usize> = BTreeMap::new();
    let mut topo_children: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
    let mut ready: BTreeSet<(usize, Id)> = BTreeSet::new();
    for id in &remaining {
        let refs = parents.get(id).cloned().unwrap_or_default();
        let mut count = 0usize;
        for parent in &refs {
            if remaining.contains(parent) {
                topo_children
                    .entry(parent.clone())
                    .or_default()
                    .push(id.clone());
                count += 1;
            }
        }
        parent_count.insert(id.clone(), count);
        max_parent_depth.insert(id.clone(), 0);
        if count == 0 {
            ready.insert((1, id.clone()));
        }
    }
    let mut ordered: Vec<(usize, Id)> = Vec::new();
    while let Some((depth, id)) = ready.pop_first() {
        if !unresolved.remove(&id) {
            continue;
        }
        ordered.push((depth, id.clone()));
        if let Some(kids) = topo_children.get(&id) {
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
                    ready.insert((child_depth, kid.clone()));
                }
            }
        }
    }
    GraphMeta {
        children,
        pending_missing,
        ordered,
        unresolved,
    }
}

struct ReplayBase {
    game: Game,
    heads: BTreeMap<String, (u64, Id)>,
    records: BTreeMap<Id, Outcome>,
}

fn apply_ordered_record(
    profile: &Profile,
    verified: &BTreeMap<Id, Intent>,
    id: &str,
    ctx: &mut ReplayBase,
) {
    let intent = match verified.get(id) {
        Some(intent) => intent,
        None => return,
    };
    let author = &intent.author;
    let head = ctx.heads.get(author).cloned();
    let mut chain_ok = false;
    match &head {
        None => {
            if intent.seq == 1 {
                chain_ok = true;
            } else {
                ctx.records
                    .insert(id.to_string(), Outcome::Rejected(RejectCode::BadPrev));
            }
        }
        Some((head_seq, head_id)) => {
            if intent.seq <= *head_seq {
                ctx.records.insert(
                    id.to_string(),
                    Outcome::Rejected(RejectCode::SeqConflict),
                );
            } else if intent.seq != *head_seq + 1 {
                ctx.records
                    .insert(id.to_string(), Outcome::Rejected(RejectCode::BadPrev));
            } else if intent.prev_author.as_deref() != Some(head_id.as_str()) {
                ctx.records
                    .insert(id.to_string(), Outcome::Rejected(RejectCode::BadPrev));
            } else {
                chain_ok = true;
            }
        }
    }
    if !chain_ok {
        return;
    }
    ctx.heads
        .insert(author.clone(), (intent.seq, id.to_string()));
    let realm = intent.realm.as_str();
    let player_realm = ctx
        .game
        .players
        .get(author)
        .map(|player| player.realm.as_str())
        .unwrap_or("haven");
    if player_realm != realm || !ctx.game.realms.contains_key(realm) {
        ctx.records
            .insert(id.to_string(), Outcome::Rejected(RejectCode::BadRealm));
        return;
    }
    let action = to_v1_action(&intent.action);
    let mut next_game = ctx.game.clone();
    match next_game.apply(id, author.as_str(), realm, &action) {
        Ok(_) => {
            ctx.game = next_game;
            let effect = effect_id(id, intent.action.tag(), 0);
            ctx.records
                .insert(id.to_string(), Outcome::Applied(vec![effect]));
        }
        Err(message) => {
            ctx.records.insert(
                id.to_string(),
                Outcome::Rejected(map_rule_error(message)),
            );
        }
    }
}

pub struct ReplayIndex {
    pub profile: Profile,
    pub state: ProtocolState,
    pub index: DependencyIndex,
    pub cache: CheckpointCache,
    pub sig_cache: SignatureCache,
    pub counters: ReplayCounters,
    pub config: IndexConfig,
}

impl ReplayIndex {
    pub fn new(profile: &Profile, config: IndexConfig) -> Result<Self, ReplayError> {
        profile.validate().map_err(|_| ReplayError::BadProfile)?;
        let state = ProtocolState::genesis(profile)?;
        Ok(Self {
            profile: profile.clone(),
            state,
            index: DependencyIndex::default(),
            cache: CheckpointCache::new(config.max_checkpoints),
            sig_cache: SignatureCache::new(config.signature_cache_entries),
            counters: ReplayCounters::default(),
            config,
        })
    }

    pub fn from_packets(
        profile: &Profile,
        packets: &[Packet],
        config: IndexConfig,
    ) -> Result<(Self, UpdateReport), ReplayError> {
        let mut index = Self::new(profile, config)?;
        let report = index.ingest(packets)?;
        Ok((index, report))
    }

    pub fn state(&self) -> &ProtocolState {
        &self.state
    }

    pub fn into_state(self) -> ProtocolState {
        self.state
    }

    pub fn roots(&self) -> Result<Roots, ReplayError> {
        state_roots(&self.profile, &self.state)
    }

    pub fn counters(&self) -> &ReplayCounters {
        &self.counters
    }

    pub fn checkpoint_lengths(&self) -> Vec<usize> {
        self.cache.entries().iter().map(|cp| cp.length).collect()
    }

    pub fn ids_by_author(&self, author: &str) -> Vec<Id> {
        self.index
            .by_author
            .get(author)
            .map(|ids| ids.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn ids_by_tile(&self, x: i32, z: i32) -> Vec<Id> {
        self.index
            .by_tile
            .get(&(x, z))
            .map(|ids| ids.iter().cloned().collect())
            .unwrap_or_default()
    }

    fn verify_packet(&mut self, packet: &Packet) -> Result<VerifiedIntent, CodecError> {
        match self.sig_cache.lookup(&self.profile, packet) {
            SignatureLookup::Hit(verified) => {
                self.counters.signature_cache_hits += 1;
                Ok(verified)
            }
            SignatureLookup::Corrupt => {
                self.counters.signature_cache_corrupt += 1;
                self.counters.signature_cache_misses += 1;
                let verified = decode_verified(&self.profile, packet)?;
                self.sig_cache.insert(&self.profile, packet, verified.clone());
                Ok(verified)
            }
            SignatureLookup::Miss => {
                self.counters.signature_cache_misses += 1;
                let verified = decode_verified(&self.profile, packet)?;
                self.sig_cache.insert(&self.profile, packet, verified.clone());
                Ok(verified)
            }
        }
    }

    pub fn ingest(&mut self, packets: &[Packet]) -> Result<UpdateReport, ReplayError> {
        let old_roots = state_roots(&self.profile, &self.state)?;
        let old_order = self.state.order.clone();
        let old_records = self.state.records.clone();
        let mut admission_errors: Vec<AdmissionFailure> = Vec::new();

        for (position, packet) in packets.iter().enumerate() {
            match self.verify_packet(packet) {
                Ok(verified) => {
                    if let Some(existing) = self.index.verified.get(&verified.id) {
                        if existing != &verified.intent {
                            return Err(ReplayError::IntegrityConflict(verified.id));
                        }
                    }
                    let replace = self
                        .state
                        .packets
                        .get(&verified.id)
                        .map_or(true, |old| packet.s.as_str() < old.s.as_str());
                    if replace {
                        self.state
                            .packets
                            .insert(verified.id.clone(), packet.clone());
                    }
                    if !self.index.verified.contains_key(&verified.id) {
                        let author = verified.intent.author.clone();
                        let tile = action_tile(&verified.intent.action);
                        let id = verified.id.clone();
                        self.index.verified.insert(id.clone(), verified.intent);
                        self.index
                            .by_author
                            .entry(author)
                            .or_default()
                            .insert(id.clone());
                        if let Some((x, z)) = tile {
                            self.index
                                .by_tile
                                .entry((x, z))
                                .or_default()
                                .insert(id);
                        }
                    }
                }
                Err(error) => admission_errors.push(AdmissionFailure {
                    index: position,
                    code: error.code(),
                }),
            }
        }

        let graph = build_graph(&self.index.verified);
        let ordered = graph.ordered;
        let unresolved = graph.unresolved;
        self.index.children = graph.children;
        self.index.missing = graph.pending_missing;
        self.index.ordered = ordered.clone();
        let order_index: BTreeMap<Id, usize> = ordered
            .iter()
            .enumerate()
            .map(|(position, (_, id))| (id.clone(), position))
            .collect();
        self.index.order_index = order_index;
        let next_order: Vec<Id> = ordered.iter().map(|(_, id)| id.clone()).collect();

        let mut common = 0usize;
        while common < old_order.len()
            && common < next_order.len()
            && old_order[common] == next_order[common]
        {
            common += 1;
        }

        let invalidated = self.cache.retain_at_most(common);
        self.counters.cache_invalidations += invalidated as u64;
        let mut base_cp: Option<Checkpoint> = None;
        loop {
            let length = match self.cache.latest_length_at_most(common) {
                Some(length) => length,
                None => break,
            };
            let cp = match self.cache.get_exact(length) {
                Some(cp) => cp.clone(),
                None => break,
            };
            if validate_checkpoint(&self.profile, &cp, &next_order[..length]) {
                base_cp = Some(cp);
                break;
            }
            if self.cache.remove_length(length) {
                self.counters.cache_invalidations += 1;
            } else {
                break;
            }
        }

        let base_len: usize;
        let mut ctx: ReplayBase;
        if let Some(cp) = base_cp {
            self.counters.cache_hits += 1;
            base_len = cp.length;
            ctx = ReplayBase {
                game: cp.game.clone(),
                heads: cp.heads.clone(),
                records: cp.records.clone(),
            };
        } else {
            self.counters.cache_misses += 1;
            base_len = 0;
            ctx = ReplayBase {
                game: Game::new(self.profile.v1_profile()),
                heads: BTreeMap::new(),
                records: BTreeMap::new(),
            };
        }
        if base_len == 0 {
            self.counters.full_reducer_calls += 1;
        }

        let profile_id = self.profile.profile_id();
        let interval = self.config.checkpoint_interval;
        let max_checkpoints = self.config.max_checkpoints;
        for position in base_len..ordered.len() {
            let id = ordered[position].1.clone();
            apply_ordered_record(&self.profile, &self.index.verified, &id, &mut ctx);
            let length = position + 1;
            if interval > 0
                && max_checkpoints > 0
                && length % interval == 0
                && !self.cache.contains_length(length)
            {
                let order_prefix = next_order[..length].to_vec();
                let digest = prefix_digest(&profile_id, &order_prefix);
                let ordered_prefix = ordered[..length].to_vec();
                let cp = make_checkpoint(
                    &self.profile,
                    length,
                    digest.clone(),
                    order_prefix,
                    ordered_prefix,
                    ctx.game.clone(),
                    ctx.heads.clone(),
                    ctx.records.clone(),
                )?;
                let evicted = self.cache.insert(cp);
                self.counters.cache_evictions += evicted as u64;
                self.counters.checkpoints_created += 1;
                self.index.prefix_commitments.insert(length, digest);
            }
        }

        for (id, missing) in &self.index.missing {
            ctx.records.insert(
                id.clone(),
                Outcome::Pending(missing.iter().cloned().collect()),
            );
        }
        for id in &unresolved {
            ctx.records
                .insert(id.clone(), Outcome::Rejected(RejectCode::UnknownDep));
        }

        let next_state = ProtocolState {
            profile: self.profile.clone(),
            game: ctx.game,
            intents: self.index.verified.clone(),
            packets: self.state.packets.clone(),
            records: ctx.records,
            order: next_order.clone(),
            heads: ctx.heads,
        };
        let next_roots = state_roots(&self.profile, &next_state)?;
        let mut changes: Vec<Change> = Vec::new();
        if old_order != next_order {
            changes.push(Change::OrderChanged {
                from: old_order,
                to: next_order.clone(),
            });
        }
        let mut ids: BTreeSet<Id> = BTreeSet::new();
        for id in old_records.keys() {
            ids.insert(id.clone());
        }
        for id in next_state.records.keys() {
            ids.insert(id.clone());
        }
        for id in ids {
            let from = old_records.get(&id).cloned();
            let to = next_state.records.get(&id).cloned();
            if from != to {
                changes.push(Change::OutcomeChanged { id, from, to });
            }
        }
        if old_roots.game_root != next_roots.game_root {
            changes.push(Change::GameRootChanged {
                from: old_roots.game_root.clone(),
                to: next_roots.game_root.clone(),
            });
        }

        let replayed = ordered.len().saturating_sub(base_len);
        self.index.actor_heads = next_state.heads.clone();
        self.index.outcomes = next_state.records.clone();
        self.state = next_state;
        self.counters.incremental_updates += 1;
        self.counters.common_prefix = common as u64;
        self.counters.last_replayed_from = base_len as u64;
        self.counters.suffix_records_replayed += replayed as u64;
        Ok(UpdateReport {
            roots: next_roots,
            changes,
            admission_errors,
            counters: self.counters.clone(),
            common_prefix: common,
            used_checkpoint_length: base_len,
            replayed_records: replayed,
            cache_hit: base_len > 0,
        })
    }
}
