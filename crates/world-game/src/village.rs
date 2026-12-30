//! Deterministic, integer-only, serde-serializable village/territory governance,
//! party, treasury/project, market/order and two-signature handoff domains.
//!
//! No wall clock, RNG, floating point or unordered iteration is consulted. Every
//! time step is an explicit caller-supplied tick. Mutations are validated fully
//! before state changes, so rejected actions leave the state unchanged. Role and
//! policy changes never touch private inventories; only escrow held by these
//! authorities moves, and totals are conserved across every accepted action.
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

pub type Bundle = BTreeMap<String, u32>;
pub type Tile = (i32, i32);

pub const MAX_BUNDLE_ENTRIES: usize = 16;
pub const MAX_BUNDLE_QTY: u32 = 1_000_000;
pub const MAX_CLAIM_TILES: usize = 4096;
pub const MAX_COORD_ABS: i32 = 1_000_000;
pub const MAX_VILLAGE_MEMBERS: usize = 64;
pub const MAX_MEMBERSHIP_REQUESTS: usize = 64;
pub const MAX_PROJECTS: usize = 32;
pub const MAX_PROJECT_CONTRIBUTORS: usize = 64;
pub const MAX_EFFECT_IDS: usize = 4096;
pub const MAX_PROJECT_EFFECTS: usize = 128;
pub const MAX_NAME_LEN: usize = 32;
pub const MAX_ID_LEN: usize = 64;
pub const MAX_RECOVERY_TICKS: u64 = 10_000_000;
pub const MAX_PARTY_CAPACITY: u8 = 8;
pub const MIN_PARTY_CAPACITY: u8 = 4;
pub const MAX_ACCOUNT_ENTRIES: usize = 64;
pub const MAX_ORDERS: usize = 256;
pub const MAX_ORDER_QTY: u32 = 100_000;
pub const MAX_HANDOFF_OFFERS: usize = 128;
pub const MAX_HANDOFF_CAPACITY: u32 = 1_000_000;
pub const MAX_OFFER_QTY: u32 = 100_000;
pub const PROJECT_DEFINITIONS: [&str; 6] = [
    "bridge",
    "well",
    "mill",
    "communal_workshop",
    "watchtower",
    "community_hall",
];

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum DomainError {
    InvalidId,
    InvalidName,
    InvalidPublicKey,
    InvalidSignature,
    InvalidItemId,
    InvalidAmount,
    InvalidBundle,
    InvalidCoordinate,
    InvalidRoleChange,
    BundleTooLarge,
    Overflow,
    NotFound,
    AlreadyExists,
    Unauthorized,
    InvalidTransition,
    AdmissionClosed,
    CapacityFull,
    InsufficientItems,
    InsufficientFunds,
    InsufficientCapacity,
    DuplicateEffect,
    DuplicateMember,
    AlreadyInParty,
    NotMember,
    ExpiredOrder,
    ClaimTooLarge,
    ClaimEmpty,
    ClaimOverlap,
    ProtectedLand,
    PendingTransfer,
    NoPendingTransfer,
    NotExpired,
    NoExpiryPolicy,
    OverContribution,
    ProjectNotComplete,
    LimitReached,
    MustTransferOwnership,
    Invariant(&'static str),
}

impl fmt::Display for DomainError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for DomainError {}

// ---------------------------------------------------------------------------
// Shared validation and checked bundle helpers
// ---------------------------------------------------------------------------

fn check_pk(pk: &str) -> Result<(), DomainError> {
    if pk.len() == 64
        && pk
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        Ok(())
    } else {
        Err(DomainError::InvalidPublicKey)
    }
}

fn check_id(id: &str) -> Result<(), DomainError> {
    if id.is_empty()
        || id.len() > MAX_ID_LEN
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.:".contains(&b))
    {
        return Err(DomainError::InvalidId);
    }
    Ok(())
}

fn check_name(name: &str) -> Result<(), DomainError> {
    let count = name.chars().count();
    if count == 0
        || count > MAX_NAME_LEN
        || name.trim() != name
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || " ._'-,+&()".contains(c))
    {
        return Err(DomainError::InvalidName);
    }
    Ok(())
}

fn check_item_id(id: &str) -> Result<(), DomainError> {
    if id.is_empty()
        || id.len() > 32
        || !id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
    {
        return Err(DomainError::InvalidItemId);
    }
    Ok(())
}

fn check_coord(v: i32) -> Result<(), DomainError> {
    if v == i32::MIN || v.abs() > MAX_COORD_ABS {
        return Err(DomainError::InvalidCoordinate);
    }
    Ok(())
}

/// Validate a non-empty bounded item bundle. Zero quantities are rejected.
pub fn bundle_validate(bundle: &Bundle) -> Result<(), DomainError> {
    if bundle.len() > MAX_BUNDLE_ENTRIES {
        return Err(DomainError::BundleTooLarge);
    }
    for (item, qty) in bundle {
        check_item_id(item)?;
        if *qty == 0 || *qty > MAX_BUNDLE_QTY {
            return Err(DomainError::InvalidAmount);
        }
    }
    Ok(())
}

pub fn bundle_validate_nonempty(bundle: &Bundle) -> Result<(), DomainError> {
    bundle_validate(bundle)?;
    if bundle.is_empty() {
        return Err(DomainError::InvalidAmount);
    }
    Ok(())
}

/// Checked component-wise sum, preserving deterministic ordering.
pub fn bundle_add(a: &Bundle, b: &Bundle) -> Result<Bundle, DomainError> {
    bundle_validate(a)?;
    bundle_validate(b)?;
    let mut out = a.clone();
    for (item, qty) in b {
        let entry = out.entry(item.clone()).or_insert(0);
        let next = entry
            .checked_add(*qty)
            .ok_or(DomainError::Overflow)?;
        if next > MAX_BUNDLE_QTY {
            return Err(DomainError::InvalidAmount);
        }
        *entry = next;
    }
    if out.len() > MAX_BUNDLE_ENTRIES {
        return Err(DomainError::BundleTooLarge);
    }
    bundle_validate(&out)?;
    Ok(out)
}

/// Checked component-wise subtraction; requires `a` to cover `b`.
pub fn bundle_sub(a: &Bundle, b: &Bundle) -> Result<Bundle, DomainError> {
    bundle_validate(a)?;
    bundle_validate(b)?;
    if !bundle_covers(a, b) {
        return Err(DomainError::InsufficientItems);
    }
    let mut out = a.clone();
    for (item, qty) in b {
        let entry = out.get_mut(item).ok_or(DomainError::InsufficientItems)?;
        *entry -= *qty;
        if *entry == 0 {
            out.remove(item);
        }
    }
    bundle_validate(&out)?;
    Ok(out)
}

pub fn bundle_mul(bundle: &Bundle, factor: u32) -> Result<Bundle, DomainError> {
    bundle_validate(bundle)?;
    if factor == 0 {
        return Err(DomainError::InvalidAmount);
    }
    let mut out = Bundle::new();
    for (item, qty) in bundle {
        let next = qty.checked_mul(factor).ok_or(DomainError::Overflow)?;
        if next == 0 || next > MAX_BUNDLE_QTY {
            return Err(DomainError::InvalidAmount);
        }
        out.insert(item.clone(), next);
    }
    Ok(out)
}

pub fn bundle_covers(a: &Bundle, need: &Bundle) -> bool {
    need.iter()
        .all(|(item, qty)| a.get(item).copied().unwrap_or(0) >= *qty)
}

pub fn bundle_total(bundle: &Bundle) -> Result<u64, DomainError> {
    let mut total = 0u64;
    for qty in bundle.values() {
        total = total.checked_add(*qty as u64).ok_or(DomainError::Overflow)?;
    }
    Ok(total)
}

fn add_into(dst: &mut Bundle, add: &Bundle) -> Result<(), DomainError> {
    *dst = bundle_add(dst, add)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Village, territory and governance
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Role {
    Owner,
    Steward,
    Builder,
    Member,
    Visitor,
}

impl Role {
    pub const ALL: [Role; 5] = [
        Role::Owner,
        Role::Steward,
        Role::Builder,
        Role::Member,
        Role::Visitor,
    ];

    /// Strict ordering used for delegation checks: never promote to or above
    /// the actor's own rank, and never modify a peer or superior.
    pub const fn rank(self) -> u8 {
        match self {
            Role::Owner => 4,
            Role::Steward => 3,
            Role::Builder => 2,
            Role::Member => 1,
            Role::Visitor => 0,
        }
    }

    pub const fn allows(self, permission: Permission) -> bool {
        match self {
            Role::Owner => true,
            Role::Steward => !matches!(permission, Permission::Transfer),
            Role::Builder => matches!(
                permission,
                Permission::Harvest
                    | Permission::Build
                    | Permission::Storage
                    | Permission::Door
                    | Permission::ProjectContribute
            ),
            Role::Member => matches!(
                permission,
                Permission::Harvest
                    | Permission::Storage
                    | Permission::Door
                    | Permission::ProjectContribute
            ),
            Role::Visitor => false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Permission {
    Harvest,
    Build,
    Storage,
    Door,
    Membership,
    Invite,
    Kick,
    Transfer,
    TreasuryWithdraw,
    ProjectCreate,
    ProjectContribute,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct VillagePolicy {
    pub admission_open: bool,
    pub visitor_harvest: bool,
    pub visitor_build: bool,
    pub visitor_storage: bool,
    pub visitor_door: bool,
    /// Pre-agreed days in ticks after which a Steward may recover a village
    /// whose Owner stopped touching it. Never zero; explicit tick only.
    pub steward_recovery_ticks: u64,
}

impl Default for VillagePolicy {
    fn default() -> Self {
        Self {
            admission_open: true,
            visitor_harvest: false,
            visitor_build: false,
            visitor_storage: false,
            visitor_door: false,
            steward_recovery_ticks: 1000,
        }
    }
}

impl VillagePolicy {
    fn validate(&self) -> Result<(), DomainError> {
        if self.steward_recovery_ticks == 0 || self.steward_recovery_ticks > MAX_RECOVERY_TICKS {
            return Err(DomainError::InvalidAmount);
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ProjectStatus {
    Open,
    Funded,
    Completed,
    Blocked,
    Cancelled,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub definition_id: String,
    pub target: Tile,
    pub required: Bundle,
    pub funded: Bundle,
    pub contributors: BTreeMap<String, Bundle>,
    pub effect_ids: BTreeSet<String>,
    pub stage: u8,
    pub status: ProjectStatus,
    pub completion_effect: Option<String>,
    pub blocked_reason: Option<String>,
}

impl Project {
    fn validate(&self) -> Result<(), DomainError> {
        check_id(&self.id)?;
        if !PROJECT_DEFINITIONS.contains(&self.definition_id.as_str()) {
            return Err(DomainError::InvalidId);
        }
        check_coord(self.target.0)?;
        check_coord(self.target.1)?;
        bundle_validate_nonempty(&self.required)?;
        bundle_validate(&self.funded)?;
        if self.contributors.len() > MAX_PROJECT_CONTRIBUTORS
            || self.effect_ids.len() > MAX_PROJECT_EFFECTS
        {
            return Err(DomainError::LimitReached);
        }
        if self.stage > 3 {
            return Err(DomainError::Invariant("project stage out of range"));
        }
        let mut sum = Bundle::new();
        for (pk, contributed) in &self.contributors {
            check_pk(pk)?;
            bundle_validate_nonempty(contributed)?;
            sum = bundle_add(&sum, contributed)
                .map_err(|_| DomainError::Invariant("contributor bundle overflow"))?;
        }
        if !bundle_covers(&self.required, &sum) {
            return Err(DomainError::Invariant("contributions exceed required"));
        }
        for effect_id in &self.effect_ids {
            check_id(effect_id)?;
        }
        if let Some(effect) = &self.completion_effect {
            check_id(effect)?;
            if !self.effect_ids.contains(effect) {
                return Err(DomainError::Invariant("completion effect missing"));
            }
        }
        if let Some(reason) = &self.blocked_reason {
            check_name(reason)?;
        }
        match self.status {
            ProjectStatus::Open => {
                if self.stage != 0
                    || self.funded != sum
                    || self.funded == self.required
                    || self.completion_effect.is_some()
                {
                    return Err(DomainError::Invariant("open project state mismatch"));
                }
            }
            ProjectStatus::Funded => {
                if self.stage != 1
                    || self.funded != sum
                    || self.funded != self.required
                    || self.completion_effect.is_some()
                {
                    return Err(DomainError::Invariant("funded project state mismatch"));
                }
            }
            ProjectStatus::Blocked => {
                let expected_stage = if self.funded == self.required { 1 } else { 0 };
                if self.funded != sum
                    || !bundle_covers(&self.required, &self.funded)
                    || self.stage != expected_stage
                    || self.completion_effect.is_some()
                    || self.blocked_reason.is_none()
                {
                    return Err(DomainError::Invariant("blocked project state mismatch"));
                }
            }
            ProjectStatus::Completed => {
                if self.stage != 2
                    || !self.funded.is_empty()
                    || sum != self.required
                    || self.completion_effect.is_none()
                {
                    return Err(DomainError::Invariant("completed project state mismatch"));
                }
            }
            ProjectStatus::Cancelled => {
                if self.stage != 3
                    || !self.funded.is_empty()
                    || self.completion_effect.is_some()
                {
                    return Err(DomainError::Invariant("cancelled project state mismatch"));
                }
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OwnerTransfer {
    pub from: String,
    pub to: String,
    pub proposed_tick: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Village {
    pub id: String,
    /// Original founder, kept for audit. Current owner is the single Owner role.
    pub founder_pk: String,
    pub name: String,
    pub claim: BTreeSet<Tile>,
    pub policy_version: u32,
    pub policy: VillagePolicy,
    pub roles: BTreeMap<String, Role>,
    pub membership_requests: BTreeSet<String>,
    pub treasury: Bundle,
    pub projects: BTreeMap<String, Project>,
    pub pending_owner: Option<OwnerTransfer>,
    pub last_active_tick: u64,
    pub revision: u64,
}

impl Village {
    pub fn owner(&self) -> Option<&str> {
        self.roles
            .iter()
            .find(|(_, role)| **role == Role::Owner)
            .map(|(pk, _)| pk.as_str())
    }

    pub fn role_of(&self, pk: &str) -> Role {
        self.roles.get(pk).copied().unwrap_or(Role::Visitor)
    }

    pub fn is_member(&self, pk: &str) -> bool {
        self.roles.contains_key(pk)
    }

    /// Effective permission check: role permissions plus policy gates for
    /// Visitors and non-members. Only Owner/Steward can ever withdraw or manage.
    pub fn can(&self, pk: &str, permission: Permission) -> bool {
        let role = self.role_of(pk);
        if role.allows(permission) {
            return true;
        }
        if role == Role::Visitor {
            return match permission {
                Permission::Harvest => self.policy.visitor_harvest,
                Permission::Build => self.policy.visitor_build,
                Permission::Storage => self.policy.visitor_storage,
                Permission::Door => self.policy.visitor_door,
                _ => false,
            };
        }
        false
    }

    fn touch(&mut self, tick: u64) {
        if tick > self.last_active_tick {
            self.last_active_tick = tick;
        }
    }

    fn bump_revision(&mut self) -> Result<(), DomainError> {
        self.revision = self
            .revision
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        Ok(())
    }

    pub fn validate(&self) -> Result<(), DomainError> {
        check_id(&self.id)?;
        check_name(&self.name)?;
        check_pk(&self.founder_pk)?;
        if self.claim.is_empty() {
            return Err(DomainError::ClaimEmpty);
        }
        if self.claim.len() > MAX_CLAIM_TILES {
            return Err(DomainError::ClaimTooLarge);
        }
        for (x, z) in &self.claim {
            check_coord(*x)?;
            check_coord(*z)?;
        }
        if self.roles.is_empty() || self.roles.len() > MAX_VILLAGE_MEMBERS {
            return Err(DomainError::Invariant("village role count out of bounds"));
        }
        let mut owners = 0usize;
        for (pk, role) in &self.roles {
            check_pk(pk)?;
            if *role == Role::Owner {
                owners += 1;
            }
        }
        if owners != 1 {
            return Err(DomainError::Invariant("village must have exactly one owner"));
        }
        if self.membership_requests.len() > MAX_MEMBERSHIP_REQUESTS {
            return Err(DomainError::LimitReached);
        }
        for pk in &self.membership_requests {
            check_pk(pk)?;
            if self.roles.contains_key(pk) {
                return Err(DomainError::Invariant("member still in requests"));
            }
        }
        if self.policy_version == 0 {
            return Err(DomainError::Invariant("policy version starts at one"));
        }
        self.policy.validate()?;
        bundle_validate(&self.treasury)?;
        if self.projects.len() > MAX_PROJECTS {
            return Err(DomainError::LimitReached);
        }
        for (id, project) in &self.projects {
            if id != &project.id {
                return Err(DomainError::Invariant("project id mismatch"));
            }
            project.validate()?;
        }
        if let Some(pending) = &self.pending_owner {
            check_pk(&pending.from)?;
            check_pk(&pending.to)?;
            if pending.from == pending.to
                || self.roles.get(&pending.from) != Some(&Role::Owner)
                || !self.roles.contains_key(&pending.to)
            {
                return Err(DomainError::Invariant("invalid pending owner transfer"));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct LandRules {
    pub roads: BTreeSet<Tile>,
    pub spawns: BTreeSet<Tile>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct VillageBook {
    pub land: LandRules,
    pub villages: BTreeMap<String, Village>,
    pub revision: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionReceipt {
    pub project_id: String,
    pub actor: String,
    pub amount: Bundle,
    pub effect_id: String,
    pub funded_after: Bundle,
    pub status: ProjectStatus,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompletionReceipt {
    pub project_id: String,
    pub actor: String,
    pub effect_id: String,
    pub completed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectCancelReceipt {
    pub project_id: String,
    pub actor: String,
    pub effect_id: String,
    pub refunds: BTreeMap<String, Bundle>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OwnerTransferReceipt {
    pub village_id: String,
    pub from: String,
    pub to: String,
    pub policy_version: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TreasuryReceipt {
    pub village_id: String,
    pub actor: String,
    pub approver: Option<String>,
    pub deposited: Bundle,
    pub withdrawn: Bundle,
    pub treasury_after: Bundle,
}

/// Founding cost paid into the new village's treasury by the founder.
pub fn founding_cost() -> Bundle {
    Bundle::from([
        ("wood".to_string(), 10),
        ("stone".to_string(), 10),
    ])
}

fn validate_claim(claim: &BTreeSet<Tile>) -> Result<(), DomainError> {
    if claim.is_empty() {
        return Err(DomainError::ClaimEmpty);
    }
    if claim.len() > MAX_CLAIM_TILES {
        return Err(DomainError::ClaimTooLarge);
    }
    for (x, z) in claim {
        check_coord(*x)?;
        check_coord(*z)?;
    }
    Ok(())
}

/// Build a bounded claim footprint from a rectangle. Zero or oversize
/// rectangles are rejected before allocating cells.
pub fn claim_rect(x: i32, z: i32, w: u32, h: u32) -> Result<BTreeSet<Tile>, DomainError> {
    if w == 0 || h == 0 {
        return Err(DomainError::ClaimEmpty);
    }
    let area = (w as u64)
        .checked_mul(h as u64)
        .ok_or(DomainError::Overflow)?;
    if area > MAX_CLAIM_TILES as u64 {
        return Err(DomainError::ClaimTooLarge);
    }
    let mut cells = BTreeSet::new();
    for dx in 0..w {
        for dz in 0..h {
            let cx = (x as i64) + dx as i64;
            let cz = (z as i64) + dz as i64;
            if cx < -(MAX_COORD_ABS as i64)
                || cx > MAX_COORD_ABS as i64
                || cz < -(MAX_COORD_ABS as i64)
                || cz > MAX_COORD_ABS as i64
            {
                return Err(DomainError::InvalidCoordinate);
            }
            cells.insert((cx as i32, cz as i32));
        }
    }
    Ok(cells)
}

impl VillageBook {
    pub fn new(land: LandRules) -> Self {
        Self {
            land,
            villages: BTreeMap::new(),
            revision: 0,
        }
    }

    fn bump_revision(&mut self) -> Result<(), DomainError> {
        self.revision = self
            .revision
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        Ok(())
    }

    fn with_village<T>(
        &mut self,
        id: &str,
        f: impl FnOnce(&mut Village) -> Result<T, DomainError>,
    ) -> Result<T, DomainError> {
        let mut village = self
            .villages
            .get(id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        let out = f(&mut village)?;
        self.bump_revision()?;
        self.villages.insert(id.to_string(), village);
        Ok(out)
    }

    fn check_claim_free(
        &self,
        claim: &BTreeSet<Tile>,
        ignore_village: Option<&str>,
    ) -> Result<(), DomainError> {
        for tile in claim {
            if self.land.roads.contains(tile) || self.land.spawns.contains(tile) {
                return Err(DomainError::ProtectedLand);
            }
        }
        for (vid, other) in &self.villages {
            if ignore_village == Some(vid.as_str()) {
                continue;
            }
            if claim.iter().any(|tile| other.claim.contains(tile)) {
                return Err(DomainError::ClaimOverlap);
            }
        }
        Ok(())
    }

    pub fn found(
        &mut self,
        id: &str,
        founder_pk: &str,
        name: &str,
        claim: BTreeSet<Tile>,
        contribution: Bundle,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_id(id)?;
        check_pk(founder_pk)?;
        check_name(name)?;
        validate_claim(&claim)?;
        if self.villages.contains_key(id) {
            return Err(DomainError::AlreadyExists);
        }
        bundle_validate_nonempty(&contribution)?;
        if !bundle_covers(&contribution, &founding_cost()) {
            return Err(DomainError::InsufficientFunds);
        }
        self.check_claim_free(&claim, None)?;
        let roles = BTreeMap::from([(founder_pk.to_string(), Role::Owner)]);
        let village = Village {
            id: id.to_string(),
            founder_pk: founder_pk.to_string(),
            name: name.to_string(),
            claim,
            policy_version: 1,
            policy: VillagePolicy::default(),
            roles,
            membership_requests: BTreeSet::new(),
            treasury: contribution,
            projects: BTreeMap::new(),
            pending_owner: None,
            last_active_tick: tick,
            revision: 1,
        };
        village.validate()?;
        self.bump_revision()?;
        self.villages.insert(id.to_string(), village);
        Ok(())
    }

    fn require_owner_or_steward(village: &Village, actor: &str) -> Result<(), DomainError> {
        match village.role_of(actor) {
            Role::Owner | Role::Steward => Ok(()),
            _ => Err(DomainError::Unauthorized),
        }
    }

    pub fn expand_claim(
        &mut self,
        actor: &str,
        village_id: &str,
        additional: BTreeSet<Tile>,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        validate_claim(&additional)?;
        let current = self
            .villages
            .get(village_id)
            .ok_or(DomainError::NotFound)?
            .claim
            .clone();
        Self::require_owner_or_steward(
            self.villages.get(village_id).ok_or(DomainError::NotFound)?,
            actor,
        )?;
        let mut merged = current.clone();
        merged.extend(additional.iter().copied());
        validate_claim(&merged)?;
        let new_cells: BTreeSet<Tile> = additional
            .difference(&current)
            .copied()
            .collect();
        if new_cells.is_empty() {
            return Err(DomainError::AlreadyExists);
        }
        self.check_claim_free(&new_cells, Some(village_id))?;
        self.with_village(village_id, |v| {
            v.claim = merged;
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn set_policy(
        &mut self,
        village_id: &str,
        actor: &str,
        policy: VillagePolicy,
        tick: u64,
    ) -> Result<u32, DomainError> {
        check_pk(actor)?;
        policy.validate()?;
        self.with_village(village_id, |v| {
            if v.role_of(actor) != Role::Owner {
                return Err(DomainError::Unauthorized);
            }
            if v.policy != policy {
                v.policy_version = v
                    .policy_version
                    .checked_add(1)
                    .ok_or(DomainError::Overflow)?;
                v.policy = policy;
            }
            v.touch(tick);
            v.bump_revision()?;
            Ok(v.policy_version)
        })
    }

    pub fn join(
        &mut self,
        village_id: &str,
        pk: &str,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(pk)?;
        self.with_village(village_id, |v| {
            if v.roles.contains_key(pk) {
                return Err(DomainError::DuplicateMember);
            }
            if !v.policy.admission_open {
                return Err(DomainError::AdmissionClosed);
            }
            if v.roles.len() >= MAX_VILLAGE_MEMBERS {
                return Err(DomainError::CapacityFull);
            }
            v.roles.insert(pk.to_string(), Role::Member);
            v.membership_requests.remove(pk);
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn request_join(
        &mut self,
        village_id: &str,
        pk: &str,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(pk)?;
        self.with_village(village_id, |v| {
            if v.roles.contains_key(pk) {
                return Err(DomainError::DuplicateMember);
            }
            if v.membership_requests.len() >= MAX_MEMBERSHIP_REQUESTS
                && !v.membership_requests.contains(pk)
            {
                return Err(DomainError::LimitReached);
            }
            v.membership_requests.insert(pk.to_string());
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn approve_join(
        &mut self,
        actor: &str,
        village_id: &str,
        pk: &str,
        role: Role,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_pk(pk)?;
        if role == Role::Owner {
            return Err(DomainError::InvalidRoleChange);
        }
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::Membership) {
                return Err(DomainError::Unauthorized);
            }
            let actor_role = v.role_of(actor);
            if actor_role.rank() <= role.rank() || actor == pk {
                return Err(DomainError::InvalidRoleChange);
            }
            if !v.membership_requests.contains(pk) {
                return Err(DomainError::NotFound);
            }
            if v.roles.contains_key(pk) {
                return Err(DomainError::AlreadyExists);
            }
            if v.roles.len() >= MAX_VILLAGE_MEMBERS {
                return Err(DomainError::CapacityFull);
            }
            match actor_role {
                Role::Owner | Role::Steward => {}
                _ => return Err(DomainError::Unauthorized),
            }
            v.membership_requests.remove(pk);
            v.roles.insert(pk.to_string(), role);
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn reject_join(
        &mut self,
        actor: &str,
        village_id: &str,
        pk: &str,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::Membership) {
                return Err(DomainError::Unauthorized);
            }
            if !v.membership_requests.remove(pk) {
                return Err(DomainError::NotFound);
            }
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn invite(
        &mut self,
        actor: &str,
        village_id: &str,
        target: &str,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_pk(target)?;
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::Invite) {
                return Err(DomainError::Unauthorized);
            }
            if target == actor || v.roles.contains_key(target) {
                return Err(DomainError::DuplicateMember);
            }
            if v.roles.len() >= MAX_VILLAGE_MEMBERS {
                return Err(DomainError::CapacityFull);
            }
            v.membership_requests.remove(target);
            v.roles.insert(target.to_string(), Role::Member);
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn set_role(
        &mut self,
        actor: &str,
        village_id: &str,
        target: &str,
        role: Role,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_pk(target)?;
        if actor == target || role == Role::Owner {
            return Err(DomainError::InvalidRoleChange);
        }
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::Membership) {
                return Err(DomainError::Unauthorized);
            }
            let actor_role = v.role_of(actor);
            let target_role = *v.roles.get(target).ok_or(DomainError::NotFound)?;
            if target_role == Role::Owner
                || actor_role.rank() <= target_role.rank()
                || actor_role.rank() <= role.rank()
            {
                return Err(DomainError::InvalidRoleChange);
            }
            v.roles.insert(target.to_string(), role);
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn kick(
        &mut self,
        actor: &str,
        village_id: &str,
        target: &str,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_pk(target)?;
        if actor == target {
            return Err(DomainError::InvalidRoleChange);
        }
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::Kick) {
                return Err(DomainError::Unauthorized);
            }
            let actor_role = v.role_of(actor);
            let target_role = *v.roles.get(target).ok_or(DomainError::NotFound)?;
            if target_role == Role::Owner || actor_role.rank() <= target_role.rank() {
                return Err(DomainError::InvalidRoleChange);
            }
            v.roles.remove(target);
            if let Some(pending) = &v.pending_owner {
                if pending.to == target {
                    v.pending_owner = None;
                }
            }
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    /// Leave a village. A non-owner simply leaves. An owner must transfer
    /// ownership first unless they are the last member, in which case the
    /// village dissolves and releases its claim.
    pub fn leave(
        &mut self,
        village_id: &str,
        pk: &str,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(pk)?;
        let mut village = self
            .villages
            .get(village_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        let role = *village.roles.get(pk).ok_or(DomainError::NotMember)?;
        if role == Role::Owner && village.roles.len() > 1 {
            return Err(DomainError::MustTransferOwnership);
        }
        if role == Role::Owner {
            if let Some(pending) = &village.pending_owner {
                if pending.to != pk {
                    return Err(DomainError::PendingTransfer);
                }
            }
            self.bump_revision()?;
            self.villages.remove(village_id);
            return Ok(());
        }
        village.roles.remove(pk);
        if let Some(pending) = &village.pending_owner {
            if pending.from == pk || pending.to == pk {
                village.pending_owner = None;
            }
        }
        village.touch(tick);
        village.bump_revision()?;
        village.validate()?;
        self.bump_revision()?;
        self.villages.insert(village_id.to_string(), village);
        Ok(())
    }

    pub fn propose_owner(
        &mut self,
        village_id: &str,
        actor: &str,
        successor: &str,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_pk(successor)?;
        if actor == successor {
            return Err(DomainError::InvalidRoleChange);
        }
        self.with_village(village_id, |v| {
            if v.role_of(actor) != Role::Owner {
                return Err(DomainError::Unauthorized);
            }
            if v.pending_owner.is_some() {
                return Err(DomainError::PendingTransfer);
            }
            if !v.roles.contains_key(successor) {
                return Err(DomainError::NotMember);
            }
            v.pending_owner = Some(OwnerTransfer {
                from: actor.to_string(),
                to: successor.to_string(),
                proposed_tick: tick,
            });
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn cancel_owner_transfer(
        &mut self,
        village_id: &str,
        actor: &str,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        self.with_village(village_id, |v| {
            if v.role_of(actor) != Role::Owner {
                return Err(DomainError::Unauthorized);
            }
            if v.pending_owner.take().is_none() {
                return Err(DomainError::NoPendingTransfer);
            }
            v.bump_revision()?;
            Ok(())
        })
    }

    /// Step two of ownership transfer: only the named successor can accept.
    pub fn accept_owner(
        &mut self,
        village_id: &str,
        actor: &str,
        tick: u64,
    ) -> Result<OwnerTransferReceipt, DomainError> {
        check_pk(actor)?;
        let receipt = self.with_village(village_id, |v| {
            let pending = v
                .pending_owner
                .clone()
                .ok_or(DomainError::NoPendingTransfer)?;
            if pending.to != actor {
                return Err(DomainError::Unauthorized);
            }
            if v.roles.get(&pending.from) != Some(&Role::Owner)
                || !v.roles.contains_key(&pending.to)
            {
                return Err(DomainError::Invariant("pending transfer target changed"));
            }
            v.roles.insert(pending.from.clone(), Role::Steward);
            v.roles.insert(pending.to.clone(), Role::Owner);
            v.pending_owner = None;
            v.touch(tick);
            v.bump_revision()?;
            Ok(OwnerTransferReceipt {
                village_id: v.id.clone(),
                from: pending.from,
                to: pending.to,
                policy_version: v.policy_version,
            })
        })?;
        Ok(receipt)
    }

    /// Pre-agreed Steward recovery after an explicit number of inactive ticks.
    pub fn recover_abandoned(
        &mut self,
        village_id: &str,
        actor: &str,
        tick: u64,
    ) -> Result<OwnerTransferReceipt, DomainError> {
        check_pk(actor)?;
        self.with_village(village_id, |v| {
            if v.role_of(actor) != Role::Steward {
                return Err(DomainError::Unauthorized);
            }
            if v.pending_owner.is_some() {
                return Err(DomainError::PendingTransfer);
            }
            let threshold = v
                .last_active_tick
                .checked_add(v.policy.steward_recovery_ticks)
                .ok_or(DomainError::Overflow)?;
            if tick < threshold {
                return Err(DomainError::NotExpired);
            }
            let current = v
                .owner()
                .ok_or(DomainError::Invariant("village has no owner"))?
                .to_string();
            v.roles.insert(current.clone(), Role::Member);
            v.roles.insert(actor.to_string(), Role::Owner);
            v.pending_owner = None;
            v.touch(tick);
            v.bump_revision()?;
            Ok(OwnerTransferReceipt {
                village_id: v.id.clone(),
                from: current,
                to: actor.to_string(),
                policy_version: v.policy_version,
            })
        })
    }

    pub fn deposit(
        &mut self,
        actor: &str,
        village_id: &str,
        amount: Bundle,
        tick: u64,
    ) -> Result<TreasuryReceipt, DomainError> {
        check_pk(actor)?;
        bundle_validate_nonempty(&amount)?;
        self.with_village(village_id, |v| {
            if !v.roles.contains_key(actor) {
                return Err(DomainError::Unauthorized);
            }
            add_into(&mut v.treasury, &amount)?;
            v.touch(tick);
            v.bump_revision()?;
            Ok(TreasuryReceipt {
                village_id: v.id.clone(),
                actor: actor.to_string(),
                approver: None,
                deposited: amount,
                withdrawn: Bundle::new(),
                treasury_after: v.treasury.clone(),
            })
        })
    }

    /// Owner may withdraw directly. A Steward withdrawal requires explicit
    /// Owner co-approval; both must be the current Owner. No other role can
    /// withdraw, and no role can mint.
    pub fn withdraw(
        &mut self,
        actor: &str,
        village_id: &str,
        approver: Option<&str>,
        amount: Bundle,
        tick: u64,
    ) -> Result<TreasuryReceipt, DomainError> {
        check_pk(actor)?;
        bundle_validate_nonempty(&amount)?;
        self.with_village(village_id, |v| {
            let role = *v.roles.get(actor).ok_or(DomainError::Unauthorized)?;
            if !role.allows(Permission::TreasuryWithdraw) {
                return Err(DomainError::Unauthorized);
            }
            let owner = v
                .owner()
                .ok_or(DomainError::Invariant("village has no owner"))?
                .to_string();
            let approved_by = match role {
                Role::Owner => {
                    if let Some(a) = approver {
                        if a != actor {
                            return Err(DomainError::Unauthorized);
                        }
                    }
                    approver.map(|a| a.to_string())
                }
                Role::Steward => {
                    if approver != Some(owner.as_str()) {
                        return Err(DomainError::Unauthorized);
                    }
                    Some(owner)
                }
                _ => return Err(DomainError::Unauthorized),
            };
            if !bundle_covers(&v.treasury, &amount) {
                return Err(DomainError::InsufficientFunds);
            }
            v.treasury = bundle_sub(&v.treasury, &amount)?;
            v.touch(tick);
            v.bump_revision()?;
            Ok(TreasuryReceipt {
                village_id: v.id.clone(),
                actor: actor.to_string(),
                approver: approved_by,
                deposited: Bundle::new(),
                withdrawn: amount,
                treasury_after: v.treasury.clone(),
            })
        })
    }

    pub fn create_project(
        &mut self,
        actor: &str,
        village_id: &str,
        project_id: &str,
        definition_id: &str,
        target: Tile,
        required: Bundle,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_id(project_id)?;
        if !PROJECT_DEFINITIONS.contains(&definition_id) {
            return Err(DomainError::InvalidId);
        }
        check_coord(target.0)?;
        check_coord(target.1)?;
        bundle_validate_nonempty(&required)?;
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::ProjectCreate) {
                return Err(DomainError::Unauthorized);
            }
            if v.projects.contains_key(project_id) {
                return Err(DomainError::AlreadyExists);
            }
            if v.projects.len() >= MAX_PROJECTS {
                return Err(DomainError::LimitReached);
            }
            v.projects.insert(
                project_id.to_string(),
                Project {
                    id: project_id.to_string(),
                    definition_id: definition_id.to_string(),
                    target,
                    required,
                    funded: Bundle::new(),
                    contributors: BTreeMap::new(),
                    effect_ids: BTreeSet::new(),
                    stage: 0,
                    status: ProjectStatus::Open,
                    completion_effect: None,
                    blocked_reason: None,
                },
            );
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    pub fn contribute_project(
        &mut self,
        actor: &str,
        village_id: &str,
        project_id: &str,
        amount: Bundle,
        effect_id: &str,
        tick: u64,
    ) -> Result<ContributionReceipt, DomainError> {
        check_pk(actor)?;
        check_id(effect_id)?;
        bundle_validate_nonempty(&amount)?;
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::ProjectContribute) {
                return Err(DomainError::Unauthorized);
            }
            let mut project = v
                .projects
                .get(project_id)
                .cloned()
                .ok_or(DomainError::NotFound)?;
            if project.status != ProjectStatus::Open {
                return Err(DomainError::InvalidTransition);
            }
            if project.effect_ids.contains(effect_id) {
                return Err(DomainError::DuplicateEffect);
            }
            if project.effect_ids.len() >= MAX_PROJECT_EFFECTS {
                return Err(DomainError::LimitReached);
            }
            for item in amount.keys() {
                if !project.required.contains_key(item) {
                    return Err(DomainError::InvalidBundle);
                }
            }
            let next_funded = bundle_add(&project.funded, &amount)?;
            for (item, qty) in &next_funded {
                let required = project
                    .required
                    .get(item)
                    .copied()
                    .ok_or(DomainError::InvalidBundle)?;
                if *qty > required {
                    return Err(DomainError::OverContribution);
                }
            }
            let existing = project.contributors.get(actor).cloned();
            if existing.is_none() && project.contributors.len() >= MAX_PROJECT_CONTRIBUTORS {
                return Err(DomainError::LimitReached);
            }
            let contributor_total = match existing {
                Some(bundle) => bundle_add(&bundle, &amount)?,
                None => amount.clone(),
            };
            project.funded = next_funded;
            project.contributors.insert(actor.to_string(), contributor_total);
            project.effect_ids.insert(effect_id.to_string());
            if project.funded == project.required {
                project.status = ProjectStatus::Funded;
                project.stage = 1;
            }
            let receipt = ContributionReceipt {
                project_id: project.id.clone(),
                actor: actor.to_string(),
                amount,
                effect_id: effect_id.to_string(),
                funded_after: project.funded.clone(),
                status: project.status,
            };
            project.validate()?;
            v.projects.insert(project_id.to_string(), project);
            v.touch(tick);
            v.bump_revision()?;
            Ok(receipt)
        })
    }

    pub fn complete_project(
        &mut self,
        actor: &str,
        village_id: &str,
        project_id: &str,
        effect_id: &str,
        tick: u64,
    ) -> Result<CompletionReceipt, DomainError> {
        check_pk(actor)?;
        check_id(effect_id)?;
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::ProjectCreate) {
                return Err(DomainError::Unauthorized);
            }
            let mut project = v
                .projects
                .get(project_id)
                .cloned()
                .ok_or(DomainError::NotFound)?;
            if project.status != ProjectStatus::Funded {
                return Err(match project.status {
                    ProjectStatus::Open => DomainError::ProjectNotComplete,
                    _ => DomainError::InvalidTransition,
                });
            }
            if project.effect_ids.contains(effect_id) {
                return Err(DomainError::DuplicateEffect);
            }
            if project.effect_ids.len() >= MAX_PROJECT_EFFECTS {
                return Err(DomainError::LimitReached);
            }
            project.effect_ids.insert(effect_id.to_string());
            project.completion_effect = Some(effect_id.to_string());
            project.funded = Bundle::new();
            project.status = ProjectStatus::Completed;
            project.stage = 2;
            let receipt = CompletionReceipt {
                project_id: project.id.clone(),
                actor: actor.to_string(),
                effect_id: effect_id.to_string(),
                completed: true,
            };
            project.validate()?;
            v.projects.insert(project_id.to_string(), project);
            v.touch(tick);
            v.bump_revision()?;
            Ok(receipt)
        })
    }

    pub fn block_project(
        &mut self,
        actor: &str,
        village_id: &str,
        project_id: &str,
        reason: &str,
        tick: u64,
    ) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_name(reason)?;
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::ProjectCreate) {
                return Err(DomainError::Unauthorized);
            }
            let mut project = v
                .projects
                .get(project_id)
                .cloned()
                .ok_or(DomainError::NotFound)?;
            if !matches!(project.status, ProjectStatus::Open | ProjectStatus::Funded) {
                return Err(DomainError::InvalidTransition);
            }
            project.status = ProjectStatus::Blocked;
            project.blocked_reason = Some(reason.to_string());
            project.validate()?;
            v.projects.insert(project_id.to_string(), project);
            v.touch(tick);
            v.bump_revision()?;
            Ok(())
        })
    }

    /// Cancel an open/funded/blocked project and return the exact per-contributor
    /// refunds once. Completed or already-cancelled projects cannot be refunded.
    pub fn cancel_project(
        &mut self,
        actor: &str,
        village_id: &str,
        project_id: &str,
        effect_id: &str,
        tick: u64,
    ) -> Result<ProjectCancelReceipt, DomainError> {
        check_pk(actor)?;
        check_id(effect_id)?;
        self.with_village(village_id, |v| {
            if !v.can(actor, Permission::ProjectCreate) {
                return Err(DomainError::Unauthorized);
            }
            let mut project = v
                .projects
                .get(project_id)
                .cloned()
                .ok_or(DomainError::NotFound)?;
            if !matches!(
                project.status,
                ProjectStatus::Open | ProjectStatus::Funded | ProjectStatus::Blocked
            ) {
                return Err(DomainError::InvalidTransition);
            }
            if project.effect_ids.contains(effect_id) {
                return Err(DomainError::DuplicateEffect);
            }
            if project.effect_ids.len() >= MAX_PROJECT_EFFECTS {
                return Err(DomainError::LimitReached);
            }
            let refunds = project.contributors.clone();
            let mut refund_total = Bundle::new();
            for bundle in refunds.values() {
                refund_total = bundle_add(&refund_total, bundle)?;
            }
            if refund_total != project.funded {
                return Err(DomainError::Invariant("refund does not match funded escrow"));
            }
            project.effect_ids.insert(effect_id.to_string());
            project.funded = Bundle::new();
            project.status = ProjectStatus::Cancelled;
            project.stage = 3;
            project.completion_effect = None;
            let receipt = ProjectCancelReceipt {
                project_id: project.id.clone(),
                actor: actor.to_string(),
                effect_id: effect_id.to_string(),
                refunds,
            };
            project.validate()?;
            v.projects.insert(project_id.to_string(), project);
            v.touch(tick);
            v.bump_revision()?;
            Ok(receipt)
        })
    }

    pub fn validate(&self) -> Result<(), DomainError> {
        for tile in self.land.roads.iter().chain(self.land.spawns.iter()) {
            check_coord(tile.0)?;
            check_coord(tile.1)?;
        }
        let mut claimed: BTreeSet<Tile> = BTreeSet::new();
        for (id, village) in &self.villages {
            if id != &village.id {
                return Err(DomainError::Invariant("village id mismatch"));
            }
            village.validate()?;
            for tile in &village.claim {
                if self.land.roads.contains(tile) || self.land.spawns.contains(tile) {
                    return Err(DomainError::ProtectedLand);
                }
                if !claimed.insert(*tile) {
                    return Err(DomainError::ClaimOverlap);
                }
            }
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Party
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Party {
    pub id: String,
    pub leader: String,
    pub members: BTreeSet<String>,
    pub invited: BTreeSet<String>,
    pub capacity: u8,
    pub version: u32,
}

impl Party {
    pub fn validate(&self) -> Result<(), DomainError> {
        check_id(&self.id)?;
        check_pk(&self.leader)?;
        if !(MIN_PARTY_CAPACITY..=MAX_PARTY_CAPACITY).contains(&self.capacity) {
            return Err(DomainError::InvalidAmount);
        }
        if self.members.is_empty() || self.members.len() > self.capacity as usize {
            return Err(DomainError::Invariant("party member count out of bounds"));
        }
        if !self.members.contains(&self.leader) {
            return Err(DomainError::Invariant("party leader not a member"));
        }
        if self.invited.len() > self.capacity as usize {
            return Err(DomainError::LimitReached);
        }
        for pk in &self.members {
            check_pk(pk)?;
        }
        for pk in &self.invited {
            check_pk(pk)?;
            if self.members.contains(pk) {
                return Err(DomainError::Invariant("invited member also in party"));
            }
        }
        if self.version == 0 {
            return Err(DomainError::Invariant("party version starts at one"));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct PartyBook {
    pub parties: BTreeMap<String, Party>,
    pub membership: BTreeMap<String, String>,
    pub revision: u64,
}

impl PartyBook {
    fn bump_revision(&mut self) -> Result<(), DomainError> {
        self.revision = self
            .revision
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        Ok(())
    }

    pub fn create(&mut self, leader: &str, id: &str, capacity: u8) -> Result<(), DomainError> {
        check_pk(leader)?;
        check_id(id)?;
        if !(MIN_PARTY_CAPACITY..=MAX_PARTY_CAPACITY).contains(&capacity) {
            return Err(DomainError::InvalidAmount);
        }
        if self.parties.contains_key(id) {
            return Err(DomainError::AlreadyExists);
        }
        if self.membership.contains_key(leader) {
            return Err(DomainError::AlreadyInParty);
        }
        let party = Party {
            id: id.to_string(),
            leader: leader.to_string(),
            members: BTreeSet::from([leader.to_string()]),
            invited: BTreeSet::new(),
            capacity,
            version: 1,
        };
        party.validate()?;
        self.bump_revision()?;
        self.parties.insert(id.to_string(), party);
        self.membership.insert(leader.to_string(), id.to_string());
        Ok(())
    }

    pub fn invite(&mut self, actor: &str, party_id: &str, target: &str) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_pk(target)?;
        if actor == target {
            return Err(DomainError::InvalidRoleChange);
        }
        let mut party = self
            .parties
            .get(party_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if party.leader != actor {
            return Err(DomainError::Unauthorized);
        }
        if party.members.contains(target) || party.invited.contains(target) {
            return Err(DomainError::AlreadyExists);
        }
        if party.members.len() >= party.capacity as usize {
            return Err(DomainError::CapacityFull);
        }
        if party.invited.len() >= party.capacity as usize {
            return Err(DomainError::LimitReached);
        }
        if self.membership.contains_key(target) {
            return Err(DomainError::AlreadyInParty);
        }
        party.invited.insert(target.to_string());
        party.version = party.version.checked_add(1).ok_or(DomainError::Overflow)?;
        self.bump_revision()?;
        self.parties.insert(party_id.to_string(), party);
        Ok(())
    }

    pub fn accept(&mut self, actor: &str, party_id: &str) -> Result<(), DomainError> {
        check_pk(actor)?;
        if self.membership.contains_key(actor) {
            return Err(DomainError::AlreadyInParty);
        }
        let mut party = self
            .parties
            .get(party_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if !party.invited.contains(actor) {
            return Err(DomainError::NotFound);
        }
        if party.members.len() >= party.capacity as usize {
            return Err(DomainError::CapacityFull);
        }
        party.invited.remove(actor);
        party.members.insert(actor.to_string());
        party.version = party.version.checked_add(1).ok_or(DomainError::Overflow)?;
        party.validate()?;
        self.bump_revision()?;
        self.parties.insert(party_id.to_string(), party);
        self.membership.insert(actor.to_string(), party_id.to_string());
        Ok(())
    }

    pub fn kick(&mut self, actor: &str, target: &str) -> Result<(), DomainError> {
        check_pk(actor)?;
        check_pk(target)?;
        if actor == target {
            return Err(DomainError::InvalidRoleChange);
        }
        let party_id = self
            .membership
            .get(actor)
            .cloned()
            .ok_or(DomainError::NotMember)?;
        let mut party = self
            .parties
            .get(&party_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if party.leader != actor {
            return Err(DomainError::Unauthorized);
        }
        if !party.members.contains(target) {
            return Err(DomainError::NotMember);
        }
        party.members.remove(target);
        party.invited.remove(target);
        party.version = party.version.checked_add(1).ok_or(DomainError::Overflow)?;
        self.bump_revision()?;
        self.parties.insert(party_id.clone(), party);
        self.membership.remove(target);
        Ok(())
    }

    /// Leave a party. If the leader leaves, the lexicographically smallest
    /// remaining public key becomes leader deterministically; the last member
    /// leaving dissolves the party.
    pub fn leave(&mut self, actor: &str) -> Result<(), DomainError> {
        check_pk(actor)?;
        let party_id = self
            .membership
            .get(actor)
            .cloned()
            .ok_or(DomainError::NotMember)?;
        let mut party = self
            .parties
            .get(&party_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if !party.members.remove(actor) {
            return Err(DomainError::NotMember);
        }
        party.invited.remove(actor);
        if party.members.is_empty() {
            self.membership.remove(actor);
            self.bump_revision()?;
            self.parties.remove(&party_id);
            return Ok(());
        }
        if party.leader == actor {
            party.leader = party
                .members
                .iter()
                .next()
                .cloned()
                .ok_or(DomainError::Invariant("empty party after leave"))?;
        }
        party.version = party.version.checked_add(1).ok_or(DomainError::Overflow)?;
        party.validate()?;
        self.bump_revision()?;
        self.parties.insert(party_id, party);
        self.membership.remove(actor);
        Ok(())
    }

    pub fn party_of(&self, pk: &str) -> Option<&str> {
        self.membership.get(pk).map(String::as_str)
    }

    pub fn validate(&self) -> Result<(), DomainError> {
        let mut members_seen: BTreeMap<String, String> = BTreeMap::new();
        for (id, party) in &self.parties {
            if id != &party.id {
                return Err(DomainError::Invariant("party id mismatch"));
            }
            party.validate()?;
            for member in &party.members {
                if let Some(other) = members_seen.insert(member.clone(), id.clone()) {
                    return Err(DomainError::Invariant(match other == *id {
                        true => "duplicate party membership",
                        false => "member in two parties",
                    }));
                }
            }
        }
        if members_seen != self.membership {
            return Err(DomainError::Invariant("party membership index mismatch"));
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Market and escrow orders
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum VisibilityPolicy {
    Public,
    PartyScoped,
    VillageScoped,
    Private,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum OrderStatus {
    Open,
    PartiallyFilled,
    Filled,
    Cancelled,
    Expired,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Order {
    pub id: String,
    pub market_id: String,
    pub seller_pk: String,
    /// Per-unit bundle escrowed by the seller for each remaining unit.
    pub escrow_bundle: Bundle,
    /// Per-unit bundle the buyer must pay.
    pub want_bundle: Bundle,
    /// Total remaining escrow still locked for unfilled units.
    pub escrow_remaining: Bundle,
    pub quantity: u32,
    pub filled: u32,
    pub status: OrderStatus,
    pub created_tick: u64,
    pub expires_at_tick: Option<u64>,
    pub version: u32,
    pub visibility: VisibilityPolicy,
    pub create_effect: String,
}

impl Order {
    pub fn remaining(&self) -> u32 {
        self.quantity.saturating_sub(self.filled)
    }

    pub fn validate(&self) -> Result<(), DomainError> {
        check_id(&self.id)?;
        check_id(&self.market_id)?;
        check_pk(&self.seller_pk)?;
        bundle_validate_nonempty(&self.escrow_bundle)?;
        bundle_validate_nonempty(&self.want_bundle)?;
        bundle_validate(&self.escrow_remaining)?;
        if self.quantity == 0
            || self.quantity > MAX_ORDER_QTY
            || self.filled > self.quantity
            || self.version == 0
        {
            return Err(DomainError::Invariant("order bounds invalid"));
        }
        if let Some(expires) = self.expires_at_tick {
            if expires < self.created_tick {
                return Err(DomainError::Invariant("order expires before creation"));
            }
        }
        let expected = match self.status {
            OrderStatus::Open | OrderStatus::PartiallyFilled => {
                bundle_mul(&self.escrow_bundle, self.quantity - self.filled)?
            }
            OrderStatus::Filled => {
                if self.filled != self.quantity {
                    return Err(DomainError::Invariant("filled order has remaining quantity"));
                }
                Bundle::new()
            }
            OrderStatus::Cancelled | OrderStatus::Expired => {
                if self.filled > self.quantity {
                    return Err(DomainError::Invariant("order filled overflow"));
                }
                if !self.escrow_remaining.is_empty() {
                    return Err(DomainError::Invariant("closed order retains escrow"));
                }
                return Ok(());
            }
        };
        if self.status == OrderStatus::Open && self.filled != 0 {
            return Err(DomainError::Invariant("open order already filled"));
        }
        if self.status == OrderStatus::PartiallyFilled
            && (self.filled == 0 || self.filled >= self.quantity)
        {
            return Err(DomainError::Invariant("partial fill status mismatch"));
        }
        if self.escrow_remaining != expected {
            return Err(DomainError::Invariant("order escrow mismatch"));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderReceipt {
    pub order_id: String,
    pub seller_pk: String,
    pub escrow_locked: Bundle,
    pub quantity: u32,
    pub version: u32,
    pub status: OrderStatus,
    pub effect_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeReceipt {
    pub order_id: String,
    pub buyer_pk: String,
    pub seller_pk: String,
    pub qty: u32,
    pub consumed_escrow: Bundle,
    pub payment_bundle: Bundle,
    pub filled_after: u32,
    pub status_after: OrderStatus,
    pub effect_id: String,
    pub tick: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RefundReceipt {
    pub order_id: String,
    pub seller_pk: String,
    pub refunded: Bundle,
    pub filled: u32,
    pub status: OrderStatus,
    pub effect_id: Option<String>,
    pub tick: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Market {
    pub id: String,
    pub orders: BTreeMap<String, Order>,
    /// Custodial spendable balances for this market authority only. External
    /// movement enters through explicit `deposit`; the market never mints.
    pub accounts: BTreeMap<String, Bundle>,
    pub applied_effects: BTreeSet<String>,
    pub revision: u64,
}

impl Market {
    pub fn new(id: &str) -> Result<Self, DomainError> {
        check_id(id)?;
        Ok(Self {
            id: id.to_string(),
            orders: BTreeMap::new(),
            accounts: BTreeMap::new(),
            applied_effects: BTreeSet::new(),
            revision: 0,
        })
    }

    fn bump_revision(&mut self) -> Result<(), DomainError> {
        self.revision = self
            .revision
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        Ok(())
    }

    fn check_account_bundle(bundle: &Bundle) -> Result<(), DomainError> {
        bundle_validate(bundle)?;
        if bundle.len() > MAX_ACCOUNT_ENTRIES {
            return Err(DomainError::BundleTooLarge);
        }
        Ok(())
    }

    fn account(&self, pk: &str) -> Result<Bundle, DomainError> {
        check_pk(pk)?;
        Ok(self.accounts.get(pk).cloned().unwrap_or_default())
    }

    fn check_effect(&self, effect_id: &str) -> Result<(), DomainError> {
        check_id(effect_id)?;
        if self.applied_effects.contains(effect_id) {
            return Err(DomainError::DuplicateEffect);
        }
        if self.applied_effects.len() >= MAX_EFFECT_IDS {
            return Err(DomainError::LimitReached);
        }
        Ok(())
    }

    /// External custody deposit into a market account (caller moves items out
    /// of a player inventory; this is not a mint).
    pub fn deposit(&mut self, pk: &str, bundle: Bundle) -> Result<Bundle, DomainError> {
        check_pk(pk)?;
        bundle_validate_nonempty(&bundle)?;
        let current = self.account(pk)?;
        let next = bundle_add(&current, &bundle)?;
        Self::check_account_bundle(&next)?;
        self.bump_revision()?;
        self.accounts.insert(pk.to_string(), next.clone());
        Ok(next)
    }

    /// Withdraw items from a player's market account back to their inventory
    /// (caller moves them into the player inventory atomically). Returns the
    /// remaining account balance.
    pub fn withdraw(&mut self, pk: &str, bundle: Bundle) -> Result<Bundle, DomainError> {
        check_pk(pk)?;
        bundle_validate_nonempty(&bundle)?;
        let current = self.account(pk)?;
        if !bundle_covers(&current, &bundle) {
            return Err(DomainError::InsufficientItems);
        }
        let next = bundle_sub(&current, &bundle)?;
        self.bump_revision()?;
        if next.is_empty() {
            self.accounts.remove(pk);
        } else {
            self.accounts.insert(pk.to_string(), next.clone());
        }
        Ok(next)
    }

    pub fn create_order(
        &mut self,
        seller_pk: &str,
        order_id: &str,
        escrow_per_unit: Bundle,
        want_per_unit: Bundle,
        quantity: u32,
        visibility: VisibilityPolicy,
        expires_at_tick: Option<u64>,
        tick: u64,
        effect_id: &str,
    ) -> Result<OrderReceipt, DomainError> {
        check_pk(seller_pk)?;
        check_id(order_id)?;
        bundle_validate_nonempty(&escrow_per_unit)?;
        bundle_validate_nonempty(&want_per_unit)?;
        if quantity == 0 || quantity > MAX_ORDER_QTY {
            return Err(DomainError::InvalidAmount);
        }
        if self.orders.contains_key(order_id) {
            return Err(DomainError::AlreadyExists);
        }
        if self.orders.len() >= MAX_ORDERS {
            return Err(DomainError::LimitReached);
        }
        if let Some(expires) = expires_at_tick {
            if expires < tick {
                return Err(DomainError::InvalidAmount);
            }
        }
        self.check_effect(effect_id)?;
        let locked = bundle_mul(&escrow_per_unit, quantity)?;
        let seller_before = self.account(seller_pk)?;
        if !bundle_covers(&seller_before, &locked) {
            return Err(DomainError::InsufficientItems);
        }
        let seller_after = bundle_sub(&seller_before, &locked)?;
        Self::check_account_bundle(&seller_after)?;
        let order = Order {
            id: order_id.to_string(),
            market_id: self.id.clone(),
            seller_pk: seller_pk.to_string(),
            escrow_bundle: escrow_per_unit,
            want_bundle: want_per_unit,
            escrow_remaining: locked.clone(),
            quantity,
            filled: 0,
            status: OrderStatus::Open,
            created_tick: tick,
            expires_at_tick,
            version: 1,
            visibility,
            create_effect: effect_id.to_string(),
        };
        order.validate()?;
        self.accounts.insert(seller_pk.to_string(), seller_after);
        self.orders.insert(order_id.to_string(), order);
        self.applied_effects.insert(effect_id.to_string());
        self.bump_revision()?;
        Ok(OrderReceipt {
            order_id: order_id.to_string(),
            seller_pk: seller_pk.to_string(),
            escrow_locked: locked,
            quantity,
            version: 1,
            status: OrderStatus::Open,
            effect_id: effect_id.to_string(),
        })
    }

    /// Atomic partial/full fill. The first eligible buyer in canonical ordering
    /// consumes the remaining quantity; later fills beyond remaining reject with
    /// no state change. Expired orders must be expired explicitly first so
    /// escrow is refunded deterministically.
    pub fn fill_order(
        &mut self,
        buyer_pk: &str,
        order_id: &str,
        qty: u32,
        effect_id: &str,
        tick: u64,
    ) -> Result<TradeReceipt, DomainError> {
        check_pk(buyer_pk)?;
        check_id(effect_id)?;
        let order = self
            .orders
            .get(order_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if buyer_pk == order.seller_pk {
            return Err(DomainError::Unauthorized);
        }
        if !matches!(
            order.status,
            OrderStatus::Open | OrderStatus::PartiallyFilled
        ) {
            return Err(DomainError::InvalidTransition);
        }
        if let Some(expires) = order.expires_at_tick {
            if tick >= expires {
                return Err(DomainError::ExpiredOrder);
            }
        }
        if qty == 0 {
            return Err(DomainError::InvalidAmount);
        }
        let remaining = order.remaining();
        if qty > remaining {
            return Err(DomainError::InsufficientItems);
        }
        self.check_effect(effect_id)?;
        let payment = bundle_mul(&order.want_bundle, qty)?;
        let delivery = bundle_mul(&order.escrow_bundle, qty)?;
        if !bundle_covers(&order.escrow_remaining, &delivery) {
            return Err(DomainError::Invariant("order escrow underfunded"));
        }
        let buyer_before = self.account(buyer_pk)?;
        if !bundle_covers(&buyer_before, &payment) {
            return Err(DomainError::InsufficientFunds);
        }
        let seller_before = self.account(&order.seller_pk)?;
        let buyer_after = {
            let after_pay = bundle_sub(&buyer_before, &payment)?;
            bundle_add(&after_pay, &delivery)?
        };
        let seller_after = bundle_add(&seller_before, &payment)?;
        Self::check_account_bundle(&buyer_after)?;
        Self::check_account_bundle(&seller_after)?;
        let new_remaining_escrow = bundle_sub(&order.escrow_remaining, &delivery)?;
        let new_filled = order
            .filled
            .checked_add(qty)
            .ok_or(DomainError::Overflow)?;
        let new_status = if new_filled == order.quantity {
            OrderStatus::Filled
        } else {
            OrderStatus::PartiallyFilled
        };
        let mut next_order = order.clone();
        next_order.escrow_remaining = new_remaining_escrow;
        next_order.filled = new_filled;
        next_order.status = new_status;
        next_order.version = next_order
            .version
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        next_order.validate()?;

        self.accounts.insert(buyer_pk.to_string(), buyer_after);
        self.accounts
            .insert(next_order.seller_pk.clone(), seller_after);
        self.orders.insert(order_id.to_string(), next_order.clone());
        self.applied_effects.insert(effect_id.to_string());
        self.bump_revision()?;
        Ok(TradeReceipt {
            order_id: order_id.to_string(),
            buyer_pk: buyer_pk.to_string(),
            seller_pk: next_order.seller_pk.clone(),
            qty,
            consumed_escrow: delivery,
            payment_bundle: payment,
            filled_after: new_filled,
            status_after: new_status,
            effect_id: effect_id.to_string(),
            tick,
        })
    }

    /// Seller-only cancellation of the remaining unfilled escrow.
    pub fn cancel_order(
        &mut self,
        seller_pk: &str,
        order_id: &str,
        effect_id: &str,
    ) -> Result<RefundReceipt, DomainError> {
        check_pk(seller_pk)?;
        check_id(effect_id)?;
        let order = self
            .orders
            .get(order_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if order.seller_pk != seller_pk {
            return Err(DomainError::Unauthorized);
        }
        if !matches!(
            order.status,
            OrderStatus::Open | OrderStatus::PartiallyFilled
        ) {
            return Err(DomainError::InvalidTransition);
        }
        self.check_effect(effect_id)?;
        let refund = order.escrow_remaining.clone();
        let seller_before = self.account(seller_pk)?;
        let seller_after = bundle_add(&seller_before, &refund)?;
        Self::check_account_bundle(&seller_after)?;
        let mut next_order = order.clone();
        next_order.escrow_remaining = Bundle::new();
        next_order.status = OrderStatus::Cancelled;
        next_order.version = next_order
            .version
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        next_order.validate()?;

        self.accounts.insert(seller_pk.to_string(), seller_after);
        self.orders.insert(order_id.to_string(), next_order);
        self.applied_effects.insert(effect_id.to_string());
        self.bump_revision()?;
        Ok(RefundReceipt {
            order_id: order_id.to_string(),
            seller_pk: seller_pk.to_string(),
            refunded: refund,
            filled: order.filled,
            status: OrderStatus::Cancelled,
            effect_id: Some(effect_id.to_string()),
            tick: None,
        })
    }

    /// Explicit deterministic expiry step evaluated at a caller-supplied tick.
    /// Refunds remaining escrow once; a second expiry is rejected.
    pub fn expire_order(&mut self, order_id: &str, tick: u64) -> Result<RefundReceipt, DomainError> {
        let order = self
            .orders
            .get(order_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if !matches!(
            order.status,
            OrderStatus::Open | OrderStatus::PartiallyFilled
        ) {
            return Err(DomainError::InvalidTransition);
        }
        let expires = order.expires_at_tick.ok_or(DomainError::NoExpiryPolicy)?;
        if tick < expires {
            return Err(DomainError::NotExpired);
        }
        let refund = order.escrow_remaining.clone();
        let seller_before = self.account(&order.seller_pk)?;
        let seller_after = bundle_add(&seller_before, &refund)?;
        Self::check_account_bundle(&seller_after)?;
        let mut next_order = order.clone();
        next_order.escrow_remaining = Bundle::new();
        next_order.status = OrderStatus::Expired;
        next_order.version = next_order
            .version
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        next_order.validate()?;

        self.accounts
            .insert(order.seller_pk.clone(), seller_after);
        self.orders.insert(order_id.to_string(), next_order);
        self.bump_revision()?;
        Ok(RefundReceipt {
            order_id: order_id.to_string(),
            seller_pk: order.seller_pk.clone(),
            refunded: refund,
            filled: order.filled,
            status: OrderStatus::Expired,
            effect_id: None,
            tick: Some(tick),
        })
    }

    /// Sum of all market accounts plus locked escrow, used for conservation
    /// checks. Deposits are the only external inflow; fills/cancels/expiry are
    /// strictly conserving transfers.
    pub fn total_items(&self) -> Result<Bundle, DomainError> {
        let mut total = Bundle::new();
        for bundle in self.accounts.values() {
            bundle_validate(bundle)?;
            for (item, qty) in bundle {
                let entry = total.entry(item.clone()).or_insert(0);
                *entry = entry.checked_add(*qty).ok_or(DomainError::Overflow)?;
            }
        }
        for order in self.orders.values() {
            bundle_validate(&order.escrow_remaining)?;
            for (item, qty) in &order.escrow_remaining {
                let entry = total.entry(item.clone()).or_insert(0);
                *entry = entry.checked_add(*qty).ok_or(DomainError::Overflow)?;
            }
        }
        Ok(total)
    }

    pub fn validate(&self) -> Result<(), DomainError> {
        check_id(&self.id)?;
        if self.orders.len() > MAX_ORDERS
            || self.applied_effects.len() > MAX_EFFECT_IDS
            || self.accounts.len() > 4096
        {
            return Err(DomainError::LimitReached);
        }
        for (pk, bundle) in &self.accounts {
            check_pk(pk)?;
            Self::check_account_bundle(bundle)?;
        }
        for effect in &self.applied_effects {
            check_id(effect)?;
        }
        for (id, order) in &self.orders {
            if id != &order.id || order.market_id != self.id {
                return Err(DomainError::Invariant("order id/market mismatch"));
            }
            order.validate()?;
            if !self.applied_effects.contains(&order.create_effect) {
                return Err(DomainError::Invariant("order create effect missing"));
            }
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Two-signature handoff / gift trades with capacity validation
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandoffTerms {
    pub id: String,
    pub proposer: String,
    pub counterparty: String,
    /// Items the proposer gives to the counterparty.
    pub give: Bundle,
    /// Items the counterparty gives to the proposer. Empty for a gift.
    pub want: Bundle,
}

impl HandoffTerms {
    pub fn validate(&self) -> Result<(), DomainError> {
        check_id(&self.id)?;
        check_pk(&self.proposer)?;
        check_pk(&self.counterparty)?;
        if self.proposer == self.counterparty {
            return Err(DomainError::InvalidRoleChange);
        }
        bundle_validate_nonempty(&self.give)?;
        bundle_validate(&self.want)?;
        for qty in self.give.values().chain(self.want.values()) {
            if *qty > MAX_OFFER_QTY {
                return Err(DomainError::InvalidAmount);
            }
        }
        Ok(())
    }

    /// Canonical bytes both parties sign. BTreeMap ordering makes this
    /// deterministic across hosts.
    pub fn signing_bytes(&self) -> Result<Vec<u8>, DomainError> {
        self.validate()?;
        serde_json::to_vec(self).map_err(|_| DomainError::Invariant("serialize handoff"))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum HandoffStatus {
    Pending,
    Accepted,
    Cancelled,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandoffOffer {
    pub terms: HandoffTerms,
    pub proposer_sig: String,
    pub counterparty_sig: Option<String>,
    pub status: HandoffStatus,
    pub version: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandoffAccount {
    pub items: Bundle,
    pub capacity: u32,
}

impl HandoffAccount {
    fn validate(&self) -> Result<(), DomainError> {
        bundle_validate(&self.items)?;
        if self.items.len() > MAX_ACCOUNT_ENTRIES {
            return Err(DomainError::BundleTooLarge);
        }
        if self.capacity == 0 || self.capacity > MAX_HANDOFF_CAPACITY {
            return Err(DomainError::InvalidAmount);
        }
        let total = bundle_total(&self.items)?;
        if total > self.capacity as u64 {
            return Err(DomainError::InsufficientCapacity);
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandoffReceipt {
    pub offer_id: String,
    pub proposer: String,
    pub counterparty: String,
    pub delivered: Bundle,
    pub received: Bundle,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct HandoffBook {
    pub accounts: BTreeMap<String, HandoffAccount>,
    pub offers: BTreeMap<String, HandoffOffer>,
    pub revision: u64,
}

fn check_sig_hex(sig: &str) -> Result<(), DomainError> {
    if sig.len() == 128
        && sig
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        Ok(())
    } else {
        Err(DomainError::InvalidSignature)
    }
}

/// Verify an Ed25519 signature over `message` for a 64-char lowercase hex key.
pub fn verify_signature(pk: &str, message: &[u8], sig: &str) -> Result<(), DomainError> {
    check_pk(pk)?;
    check_sig_hex(sig)?;
    let mut key_bytes = [0u8; 32];
    hex::decode_to_slice(pk, &mut key_bytes).map_err(|_| DomainError::InvalidPublicKey)?;
    let mut sig_bytes = [0u8; 64];
    hex::decode_to_slice(sig, &mut sig_bytes).map_err(|_| DomainError::InvalidSignature)?;
    let key = VerifyingKey::from_bytes(&key_bytes).map_err(|_| DomainError::InvalidPublicKey)?;
    let signature = Signature::from_bytes(&sig_bytes);
    key.verify_strict(message, &signature)
        .map_err(|_| DomainError::InvalidSignature)
}

impl HandoffBook {
    fn bump_revision(&mut self) -> Result<(), DomainError> {
        self.revision = self
            .revision
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        Ok(())
    }

    pub fn open_account(&mut self, pk: &str, capacity: u32) -> Result<(), DomainError> {
        check_pk(pk)?;
        if capacity == 0 || capacity > MAX_HANDOFF_CAPACITY {
            return Err(DomainError::InvalidAmount);
        }
        if self.accounts.contains_key(pk) {
            return Err(DomainError::AlreadyExists);
        }
        self.bump_revision()?;
        self.accounts.insert(
            pk.to_string(),
            HandoffAccount {
                items: Bundle::new(),
                capacity,
            },
        );
        Ok(())
    }

    /// External deposit into a handoff account (not a mint).
    pub fn deposit(&mut self, pk: &str, bundle: Bundle) -> Result<(), DomainError> {
        check_pk(pk)?;
        bundle_validate_nonempty(&bundle)?;
        let account = self
            .accounts
            .get(pk)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        let next = bundle_add(&account.items, &bundle)?;
        if next.len() > MAX_ACCOUNT_ENTRIES {
            return Err(DomainError::BundleTooLarge);
        }
        if bundle_total(&next)? > account.capacity as u64 {
            return Err(DomainError::InsufficientCapacity);
        }
        self.bump_revision()?;
        self.accounts.insert(
            pk.to_string(),
            HandoffAccount {
                items: next,
                capacity: account.capacity,
            },
        );
        Ok(())
    }

    /// Withdraw items from an escrowed handoff account. Returns the remaining
    /// balance; the caller moves the bundle into the player inventory.
    pub fn withdraw(&mut self, pk: &str, bundle: Bundle) -> Result<Bundle, DomainError> {
        check_pk(pk)?;
        bundle_validate_nonempty(&bundle)?;
        let account = self
            .accounts
            .get(pk)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if !bundle_covers(&account.items, &bundle) {
            return Err(DomainError::InsufficientItems);
        }
        let items = bundle_sub(&account.items, &bundle)?;
        self.bump_revision()?;
        self.accounts.insert(
            pk.to_string(),
            HandoffAccount {
                items: items.clone(),
                capacity: account.capacity,
            },
        );
        Ok(items)
    }

    pub fn propose(&mut self, terms: HandoffTerms, proposer_sig: &str) -> Result<(), DomainError> {
        terms.validate()?;
        if self.offers.len() >= MAX_HANDOFF_OFFERS {
            return Err(DomainError::LimitReached);
        }
        if self.offers.contains_key(&terms.id) {
            return Err(DomainError::AlreadyExists);
        }
        let bytes = terms.signing_bytes()?;
        verify_signature(&terms.proposer, &bytes, proposer_sig)?;
        self.bump_revision()?;
        self.offers.insert(
            terms.id.clone(),
            HandoffOffer {
                terms,
                proposer_sig: proposer_sig.to_string(),
                counterparty_sig: None,
                status: HandoffStatus::Pending,
                version: 1,
            },
        );
        Ok(())
    }

    /// Accept a pending offer with the counterparty's signature over the same
    /// terms. Both sides' balances and capacity are checked before any move;
    /// a gift that would overflow the recipient is rejected unchanged.
    pub fn accept(
        &mut self,
        offer_id: &str,
        counterparty_sig: &str,
    ) -> Result<HandoffReceipt, DomainError> {
        let offer = self
            .offers
            .get(offer_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if offer.status != HandoffStatus::Pending {
            return Err(DomainError::InvalidTransition);
        }
        let bytes = offer.terms.signing_bytes()?;
        verify_signature(&offer.terms.counterparty, &bytes, counterparty_sig)?;
        let proposer_account = self
            .accounts
            .get(&offer.terms.proposer)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        let counterparty_account = self
            .accounts
            .get(&offer.terms.counterparty)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if !bundle_covers(&proposer_account.items, &offer.terms.give) {
            return Err(DomainError::InsufficientItems);
        }
        if !bundle_covers(&counterparty_account.items, &offer.terms.want) {
            return Err(DomainError::InsufficientItems);
        }
        let proposer_items = {
            let after_give = bundle_sub(&proposer_account.items, &offer.terms.give)?;
            bundle_add(&after_give, &offer.terms.want)?
        };
        let counterparty_items = {
            let after_give = bundle_sub(&counterparty_account.items, &offer.terms.want)?;
            bundle_add(&after_give, &offer.terms.give)?
        };
        if proposer_items.len() > MAX_ACCOUNT_ENTRIES
            || counterparty_items.len() > MAX_ACCOUNT_ENTRIES
        {
            return Err(DomainError::BundleTooLarge);
        }
        if bundle_total(&proposer_items)? > proposer_account.capacity as u64
            || bundle_total(&counterparty_items)? > counterparty_account.capacity as u64
        {
            return Err(DomainError::InsufficientCapacity);
        }
        let mut next_offer = offer.clone();
        next_offer.counterparty_sig = Some(counterparty_sig.to_string());
        next_offer.status = HandoffStatus::Accepted;
        next_offer.version = next_offer
            .version
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        self.accounts.insert(
            offer.terms.proposer.clone(),
            HandoffAccount {
                items: proposer_items,
                capacity: proposer_account.capacity,
            },
        );
        self.accounts.insert(
            offer.terms.counterparty.clone(),
            HandoffAccount {
                items: counterparty_items,
                capacity: counterparty_account.capacity,
            },
        );
        self.offers.insert(offer_id.to_string(), next_offer);
        self.bump_revision()?;
        Ok(HandoffReceipt {
            offer_id: offer_id.to_string(),
            proposer: offer.terms.proposer,
            counterparty: offer.terms.counterparty,
            delivered: offer.terms.give,
            received: offer.terms.want,
        })
    }

    /// Proposer cancels a pending offer; requires the proposer's signature over
    /// the same terms. No assets moved, so cancellation is side-effect free.
    pub fn cancel(
        &mut self,
        offer_id: &str,
        proposer: &str,
        proposer_sig: &str,
    ) -> Result<(), DomainError> {
        let offer = self
            .offers
            .get(offer_id)
            .cloned()
            .ok_or(DomainError::NotFound)?;
        if offer.status != HandoffStatus::Pending {
            return Err(DomainError::InvalidTransition);
        }
        if offer.terms.proposer != proposer {
            return Err(DomainError::Unauthorized);
        }
        let bytes = offer.terms.signing_bytes()?;
        verify_signature(proposer, &bytes, proposer_sig)?;
        let mut next_offer = offer;
        next_offer.status = HandoffStatus::Cancelled;
        next_offer.version = next_offer
            .version
            .checked_add(1)
            .ok_or(DomainError::Overflow)?;
        self.offers.insert(offer_id.to_string(), next_offer);
        self.bump_revision()?;
        Ok(())
    }

    pub fn validate(&self) -> Result<(), DomainError> {
        if self.offers.len() > MAX_HANDOFF_OFFERS || self.accounts.len() > 4096 {
            return Err(DomainError::LimitReached);
        }
        for (pk, account) in &self.accounts {
            check_pk(pk)?;
            account.validate()?;
        }
        for (id, offer) in &self.offers {
            offer.terms.validate()?;
            if id != &offer.terms.id {
                return Err(DomainError::Invariant("offer id mismatch"));
            }
            let bytes = offer.terms.signing_bytes()?;
            verify_signature(&offer.terms.proposer, &bytes, &offer.proposer_sig)?;
            match offer.status {
                HandoffStatus::Pending => {
                    if offer.version != 1 || offer.counterparty_sig.is_some() {
                        return Err(DomainError::Invariant("pending offer state mismatch"));
                    }
                }
                HandoffStatus::Accepted => {
                    if offer.version != 2 {
                        return Err(DomainError::Invariant("accepted offer version mismatch"));
                    }
                    let sig = offer
                        .counterparty_sig
                        .as_deref()
                        .ok_or(DomainError::Invariant("accepted offer missing signature"))?;
                    verify_signature(&offer.terms.counterparty, &bytes, sig)?;
                }
                HandoffStatus::Cancelled => {
                    if offer.version != 2 || offer.counterparty_sig.is_some() {
                        return Err(DomainError::Invariant("cancelled offer state mismatch"));
                    }
                }
            }
        }
        Ok(())
    }
}


