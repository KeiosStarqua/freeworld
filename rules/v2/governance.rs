//! P07 identity, membership, permissions and moderation governance.
//!
//! Wired into rules/v2/mod.rs by P16 (uncompiled/unrun in this environment;
//! docs/protocol-v2.md fixture version 1 is unchanged and protocol-version
//! changes remain proposed in reports/P07.md). Moderator commands are signed in
//! the v2 `moderation` signing context and carry no free text; personal
//! mute/block preferences are local only and never enter this state or any root.
use super::codec::{canonical_value_string, sha256_hex};
use super::profile::{Profile, ProfileType, SigningContext};
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const GOVERNANCE_VERSION: u32 = 1;
pub const MAX_BODY_BYTES: usize = 2048;
pub const MAX_OPEN_OFFERS_PER_PLAYER: u32 = 8;
pub const MAX_INVITES_PER_NATION: usize = 32;
pub const MAX_LOCAL_FREE_TEXT_CHARS: usize = 280;
pub const MAX_REPORT_BYTES: usize = 16384;

const HEX64: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GovernanceError {
    BadProfile,
    BadRecord,
    BadBody,
    BadSignature,
    BadAuthor,
    BadRole,
    BadPermission,
    BadPublication,
    BadScope,
    BadReversal,
    BadReason,
    BadSubject,
    BadDecisionId,
    BadModerator,
    BadLandAccess,
    BadJoinPolicy,
    BadInviteId,
    BadTarget,
    BadGround,
    NonCanonical,
    TooLarge,
    OnlyFounder,
    NotAppointed,
    AppointmentRevoked,
    PolicyRevisionExpired,
    InviteRequired,
    InviteWrongTarget,
    InviteWrongNation,
    InviteExpired,
    InviteReused,
    UnknownInvite,
    InviteIdExists,
    OutstandingInviteExists,
    InviteLimit,
    AlreadyMember,
    NotMember,
    FounderCannotLeave,
    FounderImmutable,
    UnknownAppointment,
    AppointmentMismatch,
    AlreadyRevoked,
    DecisionIdExists,
    UnknownDecision,
    AlreadyReversed,
    AppealIdExists,
    DuplicateAppeal,
    UnknownListing,
    ListingAlreadyClosed,
    OnlySeller,
    IntegrityConflict,
    StaleRevision,
    UnknownDep,
    OverlappingClaim,
}

impl GovernanceError {
    pub fn code(self) -> &'static str {
        match self {
            GovernanceError::BadProfile => "BAD_PROFILE",
            GovernanceError::BadRecord => "BAD_RECORD",
            GovernanceError::BadBody => "BAD_BODY",
            GovernanceError::BadSignature => "BAD_SIGNATURE",
            GovernanceError::BadAuthor => "BAD_AUTHOR",
            GovernanceError::BadRole => "BAD_ROLE",
            GovernanceError::BadPermission => "BAD_PERMISSION",
            GovernanceError::BadPublication => "BAD_PUBLICATION",
            GovernanceError::BadScope => "BAD_SCOPE",
            GovernanceError::BadReversal => "BAD_REVERSAL",
            GovernanceError::BadReason => "BAD_REASON",
            GovernanceError::BadSubject => "BAD_SUBJECT",
            GovernanceError::BadDecisionId => "BAD_DECISION_ID",
            GovernanceError::BadModerator => "BAD_MODERATOR",
            GovernanceError::BadLandAccess => "BAD_LAND_ACCESS",
            GovernanceError::BadJoinPolicy => "BAD_JOIN_POLICY",
            GovernanceError::BadInviteId => "BAD_INVITE_ID",
            GovernanceError::BadTarget => "BAD_TARGET",
            GovernanceError::BadGround => "BAD_GROUND",
            GovernanceError::NonCanonical => "NON_CANONICAL",
            GovernanceError::TooLarge => "TOO_LARGE",
            GovernanceError::OnlyFounder => "ONLY_FOUNDER",
            GovernanceError::NotAppointed => "NOT_APPOINTED",
            GovernanceError::AppointmentRevoked => "APPOINTMENT_REVOKED",
            GovernanceError::PolicyRevisionExpired => "POLICY_REVISION_EXPIRED",
            GovernanceError::InviteRequired => "INVITE_REQUIRED",
            GovernanceError::InviteWrongTarget => "INVITE_WRONG_TARGET",
            GovernanceError::InviteWrongNation => "INVITE_WRONG_NATION",
            GovernanceError::InviteExpired => "INVITE_EXPIRED",
            GovernanceError::InviteReused => "INVITE_REUSED",
            GovernanceError::UnknownInvite => "UNKNOWN_INVITE",
            GovernanceError::InviteIdExists => "INVITE_ID_EXISTS",
            GovernanceError::OutstandingInviteExists => "OUTSTANDING_INVITE_EXISTS",
            GovernanceError::InviteLimit => "INVITE_LIMIT",
            GovernanceError::AlreadyMember => "ALREADY_MEMBER",
            GovernanceError::NotMember => "NOT_MEMBER",
            GovernanceError::FounderCannotLeave => "FOUNDER_CANNOT_LEAVE",
            GovernanceError::FounderImmutable => "FOUNDER_IMMUTABLE",
            GovernanceError::UnknownAppointment => "UNKNOWN_APPOINTMENT",
            GovernanceError::AppointmentMismatch => "APPOINTMENT_MISMATCH",
            GovernanceError::AlreadyRevoked => "ALREADY_REVOKED",
            GovernanceError::DecisionIdExists => "DECISION_ID_EXISTS",
            GovernanceError::UnknownDecision => "UNKNOWN_DECISION",
            GovernanceError::AlreadyReversed => "ALREADY_REVERSED",
            GovernanceError::AppealIdExists => "APPEAL_ID_EXISTS",
            GovernanceError::DuplicateAppeal => "DUPLICATE_APPEAL",
            GovernanceError::UnknownListing => "UNKNOWN_LISTING",
            GovernanceError::ListingAlreadyClosed => "LISTING_ALREADY_CLOSED",
            GovernanceError::OnlySeller => "ONLY_SELLER",
            GovernanceError::IntegrityConflict => "INTEGRITY_CONFLICT",
            GovernanceError::StaleRevision => "STALE_REVISION",
            GovernanceError::UnknownDep => "UNKNOWN_DEP",
            GovernanceError::OverlappingClaim => "OVERLAPPING_CLAIM",
        }
    }
}

// ---------------------------------------------------------------------------
// Permissions: four separate scopes.
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PermissionScope {
    PersonalPreferences,
    VillageBuildingAccess,
    AtlasDisplayPolicy,
    OperatorAdmission,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Visitor,
    Resident,
    Founder,
    AppointedModerator,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Permission {
    EditOwnPreferences,
    EnterOpenLand,
    EnterMembersLand,
    BuildOpenLand,
    BuildMembersLand,
    SetLandAccess,
    SetJoinPolicy,
    IssueInvite,
    RevokeInvite,
    RemoveMember,
    AppointModerator,
    RevokeModerator,
    HideContent,
    ReverseDecision,
    FileAppeal,
    TransferItems,
    RewriteHistory,
    SignAsPlayer,
    ConfiscateEscrow,
    EraseHistoryBytes,
}

pub fn permission_scope(permission: Permission) -> PermissionScope {
    use Permission::*;
    match permission {
        EditOwnPreferences | FileAppeal => PermissionScope::PersonalPreferences,
        EnterOpenLand | EnterMembersLand | BuildOpenLand | BuildMembersLand => {
            PermissionScope::VillageBuildingAccess
        }
        SetLandAccess | SetJoinPolicy | IssueInvite | RevokeInvite | RemoveMember
        | AppointModerator | RevokeModerator => PermissionScope::OperatorAdmission,
        HideContent | ReverseDecision | TransferItems | RewriteHistory | SignAsPlayer
        | ConfiscateEscrow | EraseHistoryBytes => PermissionScope::AtlasDisplayPolicy,
    }
}

pub fn allowed(role: Role, permission: Permission) -> bool {
    use Permission::*;
    match role {
        Role::Visitor => matches!(
            permission,
            EditOwnPreferences | EnterOpenLand | BuildOpenLand | FileAppeal
        ),
        Role::Resident => matches!(
            permission,
            EditOwnPreferences
                | EnterOpenLand
                | EnterMembersLand
                | BuildOpenLand
                | BuildMembersLand
                | FileAppeal
        ),
        Role::Founder => matches!(
            permission,
            EditOwnPreferences
                | EnterOpenLand
                | EnterMembersLand
                | BuildOpenLand
                | BuildMembersLand
                | SetLandAccess
                | SetJoinPolicy
                | IssueInvite
                | RevokeInvite
                | RemoveMember
                | AppointModerator
                | RevokeModerator
                | HideContent
                | ReverseDecision
                | FileAppeal
        ),
        Role::AppointedModerator => matches!(
            permission,
            EditOwnPreferences
                | EnterOpenLand
                | BuildOpenLand
                | HideContent
                | ReverseDecision
                | FileAppeal
        ),
    }
}

pub fn allowed_for_actor(membership: Role, moderator: bool, permission: Permission) -> bool {
    if allowed(membership, permission) {
        return true;
    }
    moderator && matches!(permission, Permission::HideContent | Permission::ReverseDecision)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PublicationKind {
    Name,
    Nation,
    Offer,
    Realm,
    Design,
    Note,
}

pub fn publication_cost(kind: PublicationKind) -> u32 {
    match kind {
        PublicationKind::Name => 1,
        PublicationKind::Nation => 4,
        PublicationKind::Offer => 2,
        PublicationKind::Realm => 6,
        PublicationKind::Design => 3,
        PublicationKind::Note => 1,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SybilHonesty {
    pub profile_type: ProfileType,
    pub pseudonyms_allowed: bool,
    pub multiple_keys_allowed: bool,
    pub device_fingerprint_used_as_proof: bool,
    pub local_filtering: bool,
    pub per_author_auth_rules: bool,
    pub one_outstanding_invite_per_target: bool,
    pub capped_open_offers: u32,
    pub publication_costs: bool,
    pub steward_invited_seat_quota: bool,
    pub human_uniqueness_promised: bool,
    pub self_transfers_count_for_reputation: bool,
    pub state_bearing_actions_limited: bool,
}

pub fn sybil_honesty(profile_type: ProfileType) -> SybilHonesty {
    SybilHonesty {
        profile_type,
        pseudonyms_allowed: true,
        multiple_keys_allowed: true,
        device_fingerprint_used_as_proof: false,
        local_filtering: true,
        per_author_auth_rules: true,
        one_outstanding_invite_per_target: true,
        capped_open_offers: MAX_OPEN_OFFERS_PER_PLAYER,
        publication_costs: true,
        steward_invited_seat_quota: profile_type == ProfileType::Stewarded,
        human_uniqueness_promised: false,
        self_transfers_count_for_reputation: false,
        state_bearing_actions_limited: true,
    }
}

// ---------------------------------------------------------------------------
// Land access, join policy, invites and membership.
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LandAccess {
    Open,
    Members,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JoinPolicy {
    Open,
    Invite,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NationPolicy {
    pub nation: String,
    pub land_access: LandAccess,
    pub join_policy: JoinPolicy,
    pub revision: u64,
}

impl NationPolicy {
    pub fn new(nation: &str) -> Self {
        Self {
            nation: nation.to_string(),
            land_access: LandAccess::Open,
            join_policy: JoinPolicy::Open,
            revision: 1,
        }
    }

    pub fn set_land_access(
        &mut self,
        is_founder: bool,
        value: LandAccess,
    ) -> Result<(), GovernanceError> {
        if !is_founder {
            return Err(GovernanceError::OnlyFounder);
        }
        if self.land_access != value {
            self.land_access = value;
            self.revision += 1;
        }
        Ok(())
    }

    pub fn set_join_policy(
        &mut self,
        is_founder: bool,
        value: JoinPolicy,
    ) -> Result<(), GovernanceError> {
        if !is_founder {
            return Err(GovernanceError::OnlyFounder);
        }
        if self.join_policy != value {
            self.join_policy = value;
            self.revision += 1;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invite {
    pub id: String,
    pub nation: String,
    pub target: String,
    pub policy_revision: u64,
    pub consumed: bool,
    pub consumed_by: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct InviteBook {
    pub invites: BTreeMap<String, Invite>,
}

impl InviteBook {
    pub fn issue(
        &mut self,
        id: &str,
        nation: &str,
        target: &str,
        policy_revision: u64,
        is_founder: bool,
    ) -> Result<Invite, GovernanceError> {
        if !is_founder {
            return Err(GovernanceError::OnlyFounder);
        }
        if !is_id_hex(id) {
            return Err(GovernanceError::BadInviteId);
        }
        if !is_id_hex(target) {
            return Err(GovernanceError::BadTarget);
        }
        if self.invites.contains_key(id) {
            return Err(GovernanceError::InviteIdExists);
        }
        if self.invites.len() >= MAX_INVITES_PER_NATION {
            return Err(GovernanceError::InviteLimit);
        }
        if self
            .invites
            .values()
            .any(|i| !i.consumed && i.nation == nation && i.target == target)
        {
            return Err(GovernanceError::OutstandingInviteExists);
        }
        let invite = Invite {
            id: id.to_string(),
            nation: nation.to_string(),
            target: target.to_string(),
            policy_revision,
            consumed: false,
            consumed_by: None,
        };
        self.invites.insert(invite.id.clone(), invite.clone());
        Ok(invite)
    }

    pub fn consume(
        &mut self,
        id: &str,
        nation: &str,
        actor: &str,
        current_revision: u64,
    ) -> Result<Invite, GovernanceError> {
        let invite = self
            .invites
            .get_mut(id)
            .ok_or(GovernanceError::UnknownInvite)?;
        if invite.consumed {
            return Err(GovernanceError::InviteReused);
        }
        if invite.nation != nation {
            return Err(GovernanceError::InviteWrongNation);
        }
        if invite.target != actor {
            return Err(GovernanceError::InviteWrongTarget);
        }
        if invite.policy_revision != current_revision {
            return Err(GovernanceError::InviteExpired);
        }
        invite.consumed = true;
        invite.consumed_by = Some(actor.to_string());
        Ok(invite.clone())
    }

    pub fn revoke(&mut self, id: &str, is_founder: bool) -> Result<(), GovernanceError> {
        if !is_founder {
            return Err(GovernanceError::OnlyFounder);
        }
        let invite = self
            .invites
            .get_mut(id)
            .ok_or(GovernanceError::UnknownInvite)?;
        invite.consumed = true;
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MemberStatus {
    Active,
    Left,
    Removed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    pub pk: String,
    pub status: MemberStatus,
}

#[derive(Clone, Debug)]
pub struct NationState {
    pub id: String,
    pub founder: String,
    pub policy: NationPolicy,
    pub invites: InviteBook,
    pub members: BTreeMap<String, Member>,
}

impl NationState {
    pub fn new(id: &str, founder: &str) -> Self {
        let mut members = BTreeMap::new();
        members.insert(
            founder.to_string(),
            Member {
                pk: founder.to_string(),
                status: MemberStatus::Active,
            },
        );
        Self {
            id: id.to_string(),
            founder: founder.to_string(),
            policy: NationPolicy::new(id),
            invites: InviteBook::default(),
            members,
        }
    }

    pub fn role_of(&self, pk: &str, active_moderator: bool) -> Role {
        if pk == self.founder {
            return Role::Founder;
        }
        if active_moderator {
            return Role::AppointedModerator;
        }
        if self
            .members
            .get(pk)
            .map_or(false, |m| m.status == MemberStatus::Active)
        {
            return Role::Resident;
        }
        Role::Visitor
    }

    pub fn is_active_member(&self, pk: &str) -> bool {
        pk == self.founder
            || self
                .members
                .get(pk)
                .map_or(false, |m| m.status == MemberStatus::Active)
    }

    pub fn can_enter_land(&self, pk: &str) -> bool {
        self.policy.land_access == LandAccess::Open || self.is_active_member(pk)
    }

    pub fn can_build_on_land(&self, pk: &str) -> bool {
        self.can_enter_land(pk)
    }

    pub fn join(&mut self, actor: &str, invite_id: Option<&str>) -> Result<(), GovernanceError> {
        if self.is_active_member(actor) {
            return Err(GovernanceError::AlreadyMember);
        }
        if self.policy.join_policy == JoinPolicy::Invite {
            let id = invite_id.ok_or(GovernanceError::InviteRequired)?;
            self.invites
                .consume(id, &self.id, actor, self.policy.revision)?;
        }
        self.members.insert(
            actor.to_string(),
            Member {
                pk: actor.to_string(),
                status: MemberStatus::Active,
            },
        );
        Ok(())
    }

    pub fn leave(&mut self, actor: &str) -> Result<(), GovernanceError> {
        if actor == self.founder {
            return Err(GovernanceError::FounderCannotLeave);
        }
        let member = self
            .members
            .get_mut(actor)
            .ok_or(GovernanceError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(GovernanceError::NotMember);
        }
        member.status = MemberStatus::Left;
        Ok(())
    }

    pub fn remove_member(&mut self, founder: &str, actor: &str) -> Result<(), GovernanceError> {
        if founder != self.founder {
            return Err(GovernanceError::OnlyFounder);
        }
        if actor == self.founder {
            return Err(GovernanceError::FounderImmutable);
        }
        let member = self
            .members
            .get_mut(actor)
            .ok_or(GovernanceError::NotMember)?;
        if member.status != MemberStatus::Active {
            return Err(GovernanceError::NotMember);
        }
        member.status = MemberStatus::Removed;
        Ok(())
    }
}


#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Claim {
    pub id: String,
    pub owner: String,
    pub key: String,
}

#[derive(Clone, Debug, Default)]
pub struct ClaimBook {
    pub claims: BTreeMap<String, Claim>,
}

impl ClaimBook {
    pub fn claim(&mut self, id: &str, owner: &str, key: &str) -> Result<Claim, GovernanceError> {
        if !is_id_hex(id) {
            return Err(GovernanceError::BadRecord);
        }
        if !is_id_hex(owner) {
            return Err(GovernanceError::BadAuthor);
        }
        if key.is_empty() || key.chars().count() > 128 || key.chars().any(|c| c.is_control()) {
            return Err(GovernanceError::BadSubject);
        }
        if let Some(existing) = self.claims.get(key) {
            if existing.id == id && existing.owner == owner {
                return Ok(existing.clone());
            }
            return Err(GovernanceError::OverlappingClaim);
        }
        let claim = Claim {
            id: id.to_string(),
            owner: owner.to_string(),
            key: key.to_string(),
        };
        self.claims.insert(key.to_string(), claim.clone());
        Ok(claim)
    }

    pub fn resolve_ordered(&mut self, claims: &[Claim]) -> BTreeMap<String, Result<Claim, GovernanceError>> {
        let mut sorted: Vec<&Claim> = claims.iter().collect();
        sorted.sort_by(|a, b| a.id.cmp(&b.id));
        let mut outcomes = BTreeMap::new();
        for claim in sorted {
            let result = self.claim(&claim.id, &claim.owner, &claim.key);
            outcomes.insert(claim.id.clone(), result);
        }
        outcomes
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AssetKind {
    Crop,
    Structure,
    Reservation,
    OpenOffer,
    ExistingDeal,
}

/// Leaving/removal revokes future access, but prior ownership remains
/// recoverable: crops can be tended/reaped, own structures dismantled (except
/// permanent halls), reservations released and open deals canceled/settled.
pub fn may_recover_own_asset(
    actor: &str,
    owner: &str,
    asset: AssetKind,
    is_hall: bool,
) -> bool {
    if actor != owner {
        return false;
    }
    !(asset == AssetKind::Structure && is_hall)
}

// ---------------------------------------------------------------------------
// Listings: hide is display-only; cancel refunds exactly once.
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ListingStatus {
    Open,
    Canceled,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Listing {
    pub id: String,
    pub seller: String,
    pub give: String,
    pub n: u32,
    pub status: ListingStatus,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refund {
    pub order: String,
    pub seller: String,
    pub item: String,
    pub n: u32,
}

#[derive(Clone, Debug, Default)]
pub struct TradeBook {
    pub listings: BTreeMap<String, Listing>,
    pub refunds: Vec<Refund>,
}

impl TradeBook {
    pub fn open(&mut self, id: &str, seller: &str, give: &str, n: u32) {
        self.listings.insert(
            id.to_string(),
            Listing {
                id: id.to_string(),
                seller: seller.to_string(),
                give: give.to_string(),
                n,
                status: ListingStatus::Open,
            },
        );
    }

    pub fn cancel(&mut self, id: &str, actor: &str) -> Result<Refund, GovernanceError> {
        let listing = self
            .listings
            .get_mut(id)
            .ok_or(GovernanceError::UnknownListing)?;
        if listing.status != ListingStatus::Open {
            return Err(GovernanceError::ListingAlreadyClosed);
        }
        if listing.seller != actor {
            return Err(GovernanceError::OnlySeller);
        }
        listing.status = ListingStatus::Canceled;
        let refund = Refund {
            order: listing.id.clone(),
            seller: listing.seller.clone(),
            item: listing.give.clone(),
            n: listing.n,
        };
        self.refunds.push(refund.clone());
        Ok(refund)
    }

    pub fn root(&self) -> String {
        let entries: Vec<Value> = self
            .listings
            .values()
            .map(|l| {
                json!([
                    l.id,
                    l.seller,
                    l.give,
                    l.n,
                    match l.status {
                        ListingStatus::Open => "open",
                        ListingStatus::Canceled => "canceled",
                    }
                ])
            })
            .collect();
        let body = canonical_value_string(&Value::Array(entries)).unwrap_or_default();
        sha256_hex(body.as_bytes())
    }
}

// ---------------------------------------------------------------------------
// Signed moderation governance records.
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum ModerationScope {
    Atlas,
    Nation(String),
}

impl ModerationScope {
    pub fn fields(&self) -> (&'static str, &str) {
        match self {
            ModerationScope::Atlas => ("atlas", ""),
            ModerationScope::Nation(id) => ("nation", id.as_str()),
        }
    }

    pub fn key(&self) -> String {
        match self {
            ModerationScope::Atlas => "atlas".to_string(),
            ModerationScope::Nation(id) => format!("nation:{}", id),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ModerationCategory {
    Harassment,
    Spam,
    Impersonation,
    Fraud,
    OffTopic,
    Other,
}

impl ModerationCategory {
    pub fn as_str(self) -> &'static str {
        match self {
            ModerationCategory::Harassment => "harassment",
            ModerationCategory::Spam => "spam",
            ModerationCategory::Impersonation => "impersonation",
            ModerationCategory::Fraud => "fraud",
            ModerationCategory::OffTopic => "off_topic",
            ModerationCategory::Other => "other",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "harassment" => Some(ModerationCategory::Harassment),
            "spam" => Some(ModerationCategory::Spam),
            "impersonation" => Some(ModerationCategory::Impersonation),
            "fraud" => Some(ModerationCategory::Fraud),
            "off_topic" => Some(ModerationCategory::OffTopic),
            "other" => Some(ModerationCategory::Other),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReasonCode {
    TargetedAbuse,
    Threats,
    SexualContent,
    Repetition,
    UnsolicitedAds,
    LinkFarming,
    NameImitation,
    KeyClaim,
    FakeTrade,
    ScamListing,
    WrongPlace,
    PolicyReview,
}

impl ReasonCode {
    pub fn as_str(self) -> &'static str {
        match self {
            ReasonCode::TargetedAbuse => "targeted_abuse",
            ReasonCode::Threats => "threats",
            ReasonCode::SexualContent => "sexual_content",
            ReasonCode::Repetition => "repetition",
            ReasonCode::UnsolicitedAds => "unsolicited_ads",
            ReasonCode::LinkFarming => "link_farming",
            ReasonCode::NameImitation => "name_imitation",
            ReasonCode::KeyClaim => "key_claim",
            ReasonCode::FakeTrade => "fake_trade",
            ReasonCode::ScamListing => "scam_listing",
            ReasonCode::WrongPlace => "wrong_place",
            ReasonCode::PolicyReview => "policy_review",
        }
    }

    pub fn parse(category: ModerationCategory, value: &str) -> Option<Self> {
        match (category, value) {
            (ModerationCategory::Harassment, "targeted_abuse") => Some(ReasonCode::TargetedAbuse),
            (ModerationCategory::Harassment, "threats") => Some(ReasonCode::Threats),
            (ModerationCategory::Harassment, "sexual_content") => Some(ReasonCode::SexualContent),
            (ModerationCategory::Spam, "repetition") => Some(ReasonCode::Repetition),
            (ModerationCategory::Spam, "unsolicited_ads") => Some(ReasonCode::UnsolicitedAds),
            (ModerationCategory::Spam, "link_farming") => Some(ReasonCode::LinkFarming),
            (ModerationCategory::Impersonation, "name_imitation") => {
                Some(ReasonCode::NameImitation)
            }
            (ModerationCategory::Impersonation, "key_claim") => Some(ReasonCode::KeyClaim),
            (ModerationCategory::Fraud, "fake_trade") => Some(ReasonCode::FakeTrade),
            (ModerationCategory::Fraud, "scam_listing") => Some(ReasonCode::ScamListing),
            (ModerationCategory::OffTopic, "wrong_place") => Some(ReasonCode::WrongPlace),
            (ModerationCategory::Other, "policy_review") => Some(ReasonCode::PolicyReview),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppealGround {
    MistakenIdentity,
    ContextMissing,
    AlreadyResolved,
    PolicyMisapplied,
}

impl AppealGround {
    pub fn as_str(self) -> &'static str {
        match self {
            AppealGround::MistakenIdentity => "mistaken_identity",
            AppealGround::ContextMissing => "context_missing",
            AppealGround::AlreadyResolved => "already_resolved",
            AppealGround::PolicyMisapplied => "policy_misapplied",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "mistaken_identity" => Some(AppealGround::MistakenIdentity),
            "context_missing" => Some(AppealGround::ContextMissing),
            "already_resolved" => Some(AppealGround::AlreadyResolved),
            "policy_misapplied" => Some(AppealGround::PolicyMisapplied),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GovernanceKind {
    Policy {
        land_access: Option<LandAccess>,
        join_policy: Option<JoinPolicy>,
        revision: u64,
    },
    Appoint {
        moderator: String,
        policy_revision: u64,
    },
    Revoke {
        appointment_id: String,
        moderator: String,
        policy_revision: u64,
    },
    Decision {
        subject_id: String,
        category: ModerationCategory,
        reason_code: ReasonCode,
        policy_revision: u64,
        reversal_of: Option<String>,
    },
    Appeal {
        decision_id: String,
        ground: AppealGround,
        policy_revision: u64,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GovernanceRecord {
    pub id: String,
    pub author: String,
    pub scope: ModerationScope,
    pub basis: Vec<String>,
    pub kind: GovernanceKind,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SignedGovernance {
    pub m: String,
    pub s: String,
}

fn is_lower_hex(s: &str) -> bool {
    s.bytes()
        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_id_hex(s: &str) -> bool {
    s.len() == HEX64 && is_lower_hex(s)
}

fn opt_str(value: &Option<String>) -> Value {
    match value {
        Some(s) => json!(s),
        None => Value::Null,
    }
}

fn land_json(value: Option<LandAccess>) -> Value {
    match value {
        Some(LandAccess::Open) => json!("open"),
        Some(LandAccess::Members) => json!("members"),
        None => Value::Null,
    }
}

fn join_json(value: Option<JoinPolicy>) -> Value {
    match value {
        Some(JoinPolicy::Open) => json!("open"),
        Some(JoinPolicy::Invite) => json!("invite"),
        None => Value::Null,
    }
}

pub fn record_body(
    profile: &Profile,
    record: &GovernanceRecord,
) -> Result<String, GovernanceError> {
    profile.validate().map_err(|_| GovernanceError::BadProfile)?;
    let domain = profile.domain(SigningContext::Moderation);
    let (scope_kind, scope_id) = record.scope.fields();
    let basis = Value::Array(record.basis.iter().map(|b| json!(b)).collect());
    let value = match &record.kind {
        GovernanceKind::Policy {
            land_access,
            join_policy,
            revision,
        } => json!([
            GOVERNANCE_VERSION,
            domain,
            "governance",
            "policy",
            record.id,
            record.author,
            scope_kind,
            scope_id,
            land_json(*land_access),
            join_json(*join_policy),
            revision,
            basis
        ]),
        GovernanceKind::Appoint {
            moderator,
            policy_revision,
        } => json!([
            GOVERNANCE_VERSION,
            domain,
            "governance",
            "appoint",
            record.id,
            record.author,
            scope_kind,
            scope_id,
            moderator,
            policy_revision,
            basis
        ]),
        GovernanceKind::Revoke {
            appointment_id,
            moderator,
            policy_revision,
        } => json!([
            GOVERNANCE_VERSION,
            domain,
            "governance",
            "revoke",
            record.id,
            record.author,
            appointment_id,
            moderator,
            scope_kind,
            scope_id,
            policy_revision,
            basis
        ]),
        GovernanceKind::Decision {
            subject_id,
            category,
            reason_code,
            policy_revision,
            reversal_of,
        } => json!([
            GOVERNANCE_VERSION,
            domain,
            "governance",
            "decision",
            record.id,
            record.author,
            scope_kind,
            scope_id,
            subject_id,
            category.as_str(),
            reason_code.as_str(),
            policy_revision,
            opt_str(reversal_of),
            basis
        ]),
        GovernanceKind::Appeal {
            decision_id,
            ground,
            policy_revision,
        } => json!([
            GOVERNANCE_VERSION,
            domain,
            "governance",
            "appeal",
            record.id,
            record.author,
            scope_kind,
            scope_id,
            decision_id,
            ground.as_str(),
            policy_revision,
            basis
        ]),
    };
    canonical_value_string(&value).map_err(|_| GovernanceError::BadRecord)
}

pub fn sign_record(
    profile: &Profile,
    key: &SigningKey,
    record: &GovernanceRecord,
) -> Result<SignedGovernance, GovernanceError> {
    if !is_id_hex(&record.id) || !is_id_hex(&record.author) {
        return Err(GovernanceError::BadRecord);
    }
    if hex::encode(key.verifying_key().to_bytes()) != record.author {
        return Err(GovernanceError::BadAuthor);
    }
    for parent in &record.basis {
        if !is_id_hex(parent) {
            return Err(GovernanceError::BadRecord);
        }
    }
    let body = record_body(profile, record)?;
    if body.len() > MAX_BODY_BYTES {
        return Err(GovernanceError::TooLarge);
    }
    let signature = key.sign(body.as_bytes());
    Ok(SignedGovernance {
        m: body,
        s: hex::encode(signature.to_bytes()),
    })
}

fn arr(value: &Value) -> Result<&Vec<Value>, GovernanceError> {
    value.as_array().ok_or(GovernanceError::BadBody)
}

fn req_str(value: &Value, index: usize) -> Result<String, GovernanceError> {
    arr(value)?
        .get(index)
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or(GovernanceError::BadBody)
}

fn req_u64(value: &Value, index: usize) -> Result<u64, GovernanceError> {
    arr(value)?
        .get(index)
        .and_then(Value::as_u64)
        .ok_or(GovernanceError::BadBody)
}

fn opt_str_field(value: &Value, index: usize) -> Result<Option<String>, GovernanceError> {
    match arr(value)?.get(index).ok_or(GovernanceError::BadBody)? {
        Value::Null => Ok(None),
        Value::String(s) => Ok(Some(s.clone())),
        _ => Err(GovernanceError::BadBody),
    }
}

fn parse_scope(kind: &Value, id: &Value) -> Result<ModerationScope, GovernanceError> {
    let kind = kind.as_str().ok_or(GovernanceError::BadScope)?;
    match kind {
        "atlas" => {
            let id = id.as_str().ok_or(GovernanceError::BadScope)?;
            if !id.is_empty() {
                return Err(GovernanceError::BadScope);
            }
            Ok(ModerationScope::Atlas)
        }
        "nation" => {
            let id = id.as_str().ok_or(GovernanceError::BadScope)?;
            if id.is_empty() || id.chars().count() > 64 || id.chars().any(|c| c.is_control()) {
                return Err(GovernanceError::BadScope);
            }
            Ok(ModerationScope::Nation(id.to_string()))
        }
        _ => Err(GovernanceError::BadScope),
    }
}

fn parse_basis(value: &Value, index: usize) -> Result<Vec<String>, GovernanceError> {
    let items = arr(value)?
        .get(index)
        .and_then(Value::as_array)
        .ok_or(GovernanceError::BadBody)?;
    let mut basis = Vec::with_capacity(items.len());
    for item in items {
        let id = item.as_str().ok_or(GovernanceError::BadBody)?;
        if !is_id_hex(id) {
            return Err(GovernanceError::BadBody);
        }
        basis.push(id.to_string());
    }
    Ok(basis)
}

fn parse_opt_land(value: &Value, index: usize) -> Result<Option<LandAccess>, GovernanceError> {
    match arr(value)?.get(index).ok_or(GovernanceError::BadBody)? {
        Value::Null => Ok(None),
        Value::String(s) if s.as_str() == "open" => Ok(Some(LandAccess::Open)),
        Value::String(s) if s.as_str() == "members" => Ok(Some(LandAccess::Members)),
        _ => Err(GovernanceError::BadLandAccess),
    }
}

fn parse_opt_join(value: &Value, index: usize) -> Result<Option<JoinPolicy>, GovernanceError> {
    match arr(value)?.get(index).ok_or(GovernanceError::BadBody)? {
        Value::Null => Ok(None),
        Value::String(s) if s.as_str() == "open" => Ok(Some(JoinPolicy::Open)),
        Value::String(s) if s.as_str() == "invite" => Ok(Some(JoinPolicy::Invite)),
        _ => Err(GovernanceError::BadJoinPolicy),
    }
}

pub fn decode_record(
    profile: &Profile,
    packet: &SignedGovernance,
) -> Result<GovernanceRecord, GovernanceError> {
    profile.validate().map_err(|_| GovernanceError::BadProfile)?;
    if packet.m.len() > MAX_BODY_BYTES
        || packet.s.len() != 128
        || !is_lower_hex(&packet.s)
    {
        return Err(GovernanceError::BadSignature);
    }
    let value: Value =
        serde_json::from_str(&packet.m).map_err(|_| GovernanceError::BadBody)?;
    let canonical =
        canonical_value_string(&value).map_err(|_| GovernanceError::BadBody)?;
    if canonical != packet.m {
        return Err(GovernanceError::NonCanonical);
    }
    let items = arr(&value)?;
    if items.len() < 11
        || items[0].as_u64() != Some(GOVERNANCE_VERSION as u64)
        || items[2].as_str() != Some("governance")
    {
        return Err(GovernanceError::BadRecord);
    }
    let domain = profile.domain(SigningContext::Moderation);
    if items[1].as_str() != Some(domain.as_str()) {
        return Err(GovernanceError::BadScope);
    }
    let kind = items[3].as_str().ok_or(GovernanceError::BadRecord)?;
    let (id, author, scope, basis, governor_kind) = match kind {
        "policy" => {
            if items.len() != 12 {
                return Err(GovernanceError::BadBody);
            }
            let id = req_str(&value, 4)?;
            let author = req_str(&value, 5)?;
            let scope = parse_scope(&items[6], &items[7])?;
            let land_access = parse_opt_land(&value, 8)?;
            let join_policy = parse_opt_join(&value, 9)?;
            let revision = req_u64(&value, 10)?;
            let basis = parse_basis(&value, 11)?;
            if !is_id_hex(&id) || !is_id_hex(&author) || revision == 0 {
                return Err(GovernanceError::BadRecord);
            }
            (
                id,
                author,
                scope,
                basis,
                GovernanceKind::Policy {
                    land_access,
                    join_policy,
                    revision,
                },
            )
        }
        "appoint" => {
            if items.len() != 11 {
                return Err(GovernanceError::BadBody);
            }
            let id = req_str(&value, 4)?;
            let author = req_str(&value, 5)?;
            let scope = parse_scope(&items[6], &items[7])?;
            let moderator = req_str(&value, 8)?;
            let policy_revision = req_u64(&value, 9)?;
            let basis = parse_basis(&value, 10)?;
            if !is_id_hex(&id) || !is_id_hex(&author) || !is_id_hex(&moderator)
                || policy_revision == 0
            {
                return Err(GovernanceError::BadModerator);
            }
            (
                id,
                author,
                scope,
                basis,
                GovernanceKind::Appoint {
                    moderator,
                    policy_revision,
                },
            )
        }
        "revoke" => {
            if items.len() != 12 {
                return Err(GovernanceError::BadBody);
            }
            let id = req_str(&value, 4)?;
            let author = req_str(&value, 5)?;
            let appointment_id = req_str(&value, 6)?;
            let moderator = req_str(&value, 7)?;
            let scope = parse_scope(&items[8], &items[9])?;
            let policy_revision = req_u64(&value, 10)?;
            let basis = parse_basis(&value, 11)?;
            if !is_id_hex(&id) || !is_id_hex(&author)
                || !is_id_hex(&appointment_id)
                || !is_id_hex(&moderator)
                || policy_revision == 0
            {
                return Err(GovernanceError::BadRecord);
            }
            (
                id,
                author,
                scope,
                basis,
                GovernanceKind::Revoke {
                    appointment_id,
                    moderator,
                    policy_revision,
                },
            )
        }
        "decision" => {
            if items.len() != 14 {
                return Err(GovernanceError::BadBody);
            }
            let id = req_str(&value, 4)?;
            let author = req_str(&value, 5)?;
            let scope = parse_scope(&items[6], &items[7])?;
            let subject_id = req_str(&value, 8)?;
            let category = req_str(&value, 9)
                .ok()
                .and_then(|s| ModerationCategory::parse(&s))
                .ok_or(GovernanceError::BadReason)?;
            let reason = req_str(&value, 10)?;
            let reason_code = ReasonCode::parse(category, &reason)
                .ok_or(GovernanceError::BadReason)?;
            let policy_revision = req_u64(&value, 11)?;
            let reversal_of = opt_str_field(&value, 12)?;
            let basis = parse_basis(&value, 13)?;
            if !is_id_hex(&id) || !is_id_hex(&author)
                || subject_id.is_empty()
                || subject_id.chars().count() > 128
                || subject_id.chars().any(|c| c.is_control())
                || policy_revision == 0
            {
                return Err(GovernanceError::BadSubject);
            }
            if let Some(target) = &reversal_of {
                if !is_id_hex(target) {
                    return Err(GovernanceError::BadReversal);
                }
            }
            (
                id,
                author,
                scope,
                basis,
                GovernanceKind::Decision {
                    subject_id,
                    category,
                    reason_code,
                    policy_revision,
                    reversal_of,
                },
            )
        }
        "appeal" => {
            if items.len() != 12 {
                return Err(GovernanceError::BadBody);
            }
            let id = req_str(&value, 4)?;
            let author = req_str(&value, 5)?;
            let scope = parse_scope(&items[6], &items[7])?;
            let decision_id = req_str(&value, 8)?;
            let ground = req_str(&value, 9)?;
            let ground = AppealGround::parse(&ground).ok_or(GovernanceError::BadGround)?;
            let policy_revision = req_u64(&value, 10)?;
            let basis = parse_basis(&value, 11)?;
            if !is_id_hex(&id) || !is_id_hex(&author) || !is_id_hex(&decision_id)
                || policy_revision == 0
            {
                return Err(GovernanceError::BadRecord);
            }
            (
                id,
                author,
                scope,
                basis,
                GovernanceKind::Appeal {
                    decision_id,
                    ground,
                    policy_revision,
                },
            )
        }
        _ => return Err(GovernanceError::BadRecord),
    };
    let mut pk = [0u8; 32];
    hex::decode_to_slice(author.as_bytes(), &mut pk).map_err(|_| GovernanceError::BadSignature)?;
    let key = VerifyingKey::from_bytes(&pk).map_err(|_| GovernanceError::BadSignature)?;
    let mut sig = [0u8; 64];
    hex::decode_to_slice(packet.s.as_bytes(), &mut sig).map_err(|_| GovernanceError::BadSignature)?;
    key.verify_strict(packet.m.as_bytes(), &Signature::from_bytes(&sig))
        .map_err(|_| GovernanceError::BadSignature)?;
    Ok(GovernanceRecord {
        id,
        author,
        scope,
        basis,
        kind: governor_kind,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Appointment {
    pub id: String,
    pub moderator: String,
    pub scope: ModerationScope,
    pub policy_revision: u64,
    pub revoked_by: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Decision {
    pub decision_id: String,
    pub moderator: String,
    pub scope: ModerationScope,
    pub subject_id: String,
    pub category: ModerationCategory,
    pub reason_code: ReasonCode,
    pub policy_revision: u64,
    pub reversal_of: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppealStatus {
    Open,
    Reversed,
}

impl AppealStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            AppealStatus::Open => "open",
            AppealStatus::Reversed => "reversed",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Appeal {
    pub appeal_id: String,
    pub decision_id: String,
    pub appellant: String,
    pub ground: AppealGround,
    pub policy_revision: u64,
    pub status: AppealStatus,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HistoryEntry {
    pub decision_id: String,
    pub subject_id: String,
    pub reversal_of: Option<String>,
    pub active: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GovernanceOutcome {
    Applied,
    Rejected(&'static str),
    Pending(Vec<String>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GovernanceFailure {
    pub index: usize,
    pub code: &'static str,
}

#[derive(Clone, Debug)]
pub struct GovernanceState {
    pub policy_revisions: BTreeMap<String, u64>,
    pub land_access: BTreeMap<String, LandAccess>,
    pub join_policy: BTreeMap<String, JoinPolicy>,
    pub appointments: BTreeMap<String, Appointment>,
    pub active_appointments: BTreeMap<(String, String), String>,
    pub decisions: BTreeMap<String, Decision>,
    pub reversal_child: BTreeMap<String, String>,
    pub appeals: BTreeMap<String, Appeal>,
    pub appeals_by_key: BTreeMap<(String, String), String>,
    pub outcomes: BTreeMap<String, GovernanceOutcome>,
    pub order: Vec<String>,
    pub hidden_subjects: BTreeSet<String>,
    pub history: Vec<HistoryEntry>,
    pub root: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GovernanceConfig {
    pub founders: BTreeMap<String, String>,
    pub operator: Option<String>,
}

impl GovernanceConfig {
    fn founder_for(&self, scope: &ModerationScope) -> Option<&str> {
        match scope {
            ModerationScope::Atlas => self.operator.as_deref(),
            ModerationScope::Nation(id) => self.founders.get(id).map(String::as_str),
        }
    }
}

#[derive(Clone, Debug)]
pub struct GovernanceReplay {
    pub state: GovernanceState,
    pub admission_errors: Vec<GovernanceFailure>,
}

fn ensure_policy(state: &mut GovernanceState, scope: &ModerationScope) {
    let key = scope.key();
    state.policy_revisions.entry(key.clone()).or_insert(1);
    state.land_access.entry(key.clone()).or_insert(LandAccess::Open);
    state.join_policy.entry(key).or_insert(JoinPolicy::Open);
}

fn active_decision(
    id: &str,
    child: &BTreeMap<String, String>,
    memo: &mut BTreeMap<String, bool>,
    visiting: &mut BTreeSet<String>,
) -> bool {
    if let Some(value) = memo.get(id) {
        return *value;
    }
    if !visiting.insert(id.to_string()) {
        return false;
    }
    let active = match child.get(id) {
        None => true,
        Some(next) => !active_decision(next, child, memo, visiting),
    };
    visiting.remove(id);
    memo.insert(id.to_string(), active);
    active
}

pub fn governance_root(
    profile: &Profile,
    state: &GovernanceState,
) -> Result<String, GovernanceError> {
    profile.validate().map_err(|_| GovernanceError::BadProfile)?;
    let policies: Vec<Value> = state
        .policy_revisions
        .iter()
        .map(|(k, v)| json!([k, v]))
        .collect();
    let land_access: Vec<Value> = state
        .land_access
        .iter()
        .map(|(k, v)| {
            json!([
                k,
                match v {
                    LandAccess::Open => "open",
                    LandAccess::Members => "members",
                }
            ])
        })
        .collect();
    let join_policy: Vec<Value> = state
        .join_policy
        .iter()
        .map(|(k, v)| {
            json!([
                k,
                match v {
                    JoinPolicy::Open => "open",
                    JoinPolicy::Invite => "invite",
                }
            ])
        })
        .collect();
    let appointments: Vec<Value> = state
        .appointments
        .values()
        .map(|a| json!([a.id, a.moderator, a.scope.key(), opt_str(&a.revoked_by)]))
        .collect();
    let decisions: Vec<Value> = state
        .decisions
        .values()
        .map(|d| {
            json!([
                d.decision_id,
                d.moderator,
                d.scope.key(),
                d.subject_id,
                opt_str(&d.reversal_of),
                state.hidden_subjects.contains(&d.subject_id)
            ])
        })
        .collect();
    let appeals: Vec<Value> = state
        .appeals
        .values()
        .map(|a| {
            json!([
                a.appeal_id,
                a.decision_id,
                a.appellant,
                a.ground.as_str(),
                a.status.as_str()
            ])
        })
        .collect();
    let outcomes: Vec<Value> = state
        .outcomes
        .iter()
        .map(|(id, outcome)| match outcome {
            GovernanceOutcome::Applied => json!([id, "applied", null, null]),
            GovernanceOutcome::Rejected(code) => json!([id, "rejected", code, null]),
            GovernanceOutcome::Pending(missing) => json!([id, "pending", null, missing]),
        })
        .collect();
    let summary = json!({
        "profile": profile.profile_id(),
        "policies": policies,
        "landAccess": land_access,
        "joinPolicy": join_policy,
        "appointments": appointments,
        "decisions": decisions,
        "appeals": appeals,
        "outcomes": outcomes,
    });
    let body =
        canonical_value_string(&summary).map_err(|_| GovernanceError::BadRecord)?;
    Ok(sha256_hex(body.as_bytes()))
}

pub fn replay_governance(
    profile: &Profile,
    packets: &[SignedGovernance],
    config: &GovernanceConfig,
) -> Result<GovernanceReplay, GovernanceError> {
    profile.validate().map_err(|_| GovernanceError::BadProfile)?;
    let mut records: BTreeMap<String, GovernanceRecord> = BTreeMap::new();
    let mut bodies: BTreeMap<String, String> = BTreeMap::new();
    let mut signatures: BTreeMap<String, String> = BTreeMap::new();
    let mut admission_errors = Vec::new();
    for (index, packet) in packets.iter().enumerate() {
        match decode_record(profile, packet) {
            Ok(record) => {
                let id = record.id.clone();
                if let Some(old_body) = bodies.get(&id) {
                    if old_body != &packet.m {
                        admission_errors.push(GovernanceFailure {
                            index,
                            code: "INTEGRITY_CONFLICT",
                        });
                        continue;
                    }
                }
                let replace = signatures
                    .get(&id)
                    .map_or(true, |old| packet.s.as_str() < old.as_str());
                if replace {
                    signatures.insert(id.clone(), packet.s.clone());
                    bodies.insert(id.clone(), packet.m.clone());
                    records.insert(id, record);
                }
            }
            Err(error) => admission_errors.push(GovernanceFailure {
                index,
                code: error.code(),
            }),
        }
    }
    let mut pending: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for (id, record) in &records {
        let missing: BTreeSet<String> = record
            .basis
            .iter()
            .filter(|b| !records.contains_key(*b))
            .cloned()
            .collect();
        if !missing.is_empty() {
            pending.insert(id.clone(), missing);
        }
    }
    loop {
        let mut changed = false;
        let snapshot: Vec<(String, Vec<String>)> = records
            .iter()
            .map(|(id, r)| (id.clone(), r.basis.clone()))
            .collect();
        for (id, basis) in snapshot {
            if pending.contains_key(&id) {
                continue;
            }
            let mut propagated = BTreeSet::new();
            for parent in &basis {
                if let Some(missing) = pending.get(parent) {
                    propagated.extend(missing.iter().cloned());
                }
            }
            if !propagated.is_empty() {
                pending.insert(id, propagated);
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    let remaining: BTreeSet<String> = records
        .keys()
        .filter(|id| !pending.contains_key(*id))
        .cloned()
        .collect();
    let mut parent_count: BTreeMap<String, usize> = BTreeMap::new();
    let mut max_depth: BTreeMap<String, usize> = BTreeMap::new();
    let mut children: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut ready: BTreeSet<(usize, String)> = BTreeSet::new();
    for id in &remaining {
        let mut parents: Vec<String> = records
            .get(id)
            .map(|r| {
                r.basis
                    .iter()
                    .filter(|p| remaining.contains(*p))
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        parents.sort();
        parents.dedup();
        let count = parents.len();
        for parent in parents {
            children.entry(parent).or_default().push(id.clone());
        }
        parent_count.insert(id.clone(), count);
        max_depth.insert(id.clone(), 0);
        if count == 0 {
            ready.insert((1, id.clone()));
        }
    }
    let mut unresolved = remaining.clone();
    let mut order: Vec<String> = Vec::new();
    while let Some((depth, id)) = ready.iter().next().cloned() {
        ready.remove(&(depth, id.clone()));
        if !unresolved.remove(&id) {
            continue;
        }
        order.push(id.clone());
        if let Some(kids) = children.get(&id).cloned() {
            for kid in kids {
                if !unresolved.contains(&kid) {
                    continue;
                }
                if let Some(count) = parent_count.get_mut(&kid) {
                    *count = count.saturating_sub(1);
                }
                if let Some(max) = max_depth.get_mut(&kid) {
                    if depth > *max {
                        *max = depth;
                    }
                }
                if parent_count.get(&kid).copied().unwrap_or(0) == 0 {
                    let child_depth = max_depth.get(&kid).copied().unwrap_or(0) + 1;
                    ready.insert((child_depth, kid));
                }
            }
        }
    }
    for id in unresolved {
        let mut missing = BTreeSet::new();
        missing.insert(id.clone());
        pending.entry(id).or_insert(missing);
    }
    let mut outcomes: BTreeMap<String, GovernanceOutcome> = BTreeMap::new();
    for (id, missing) in &pending {
        outcomes.insert(
            id.clone(),
            GovernanceOutcome::Pending(missing.iter().cloned().collect()),
        );
    }
    for (id, record) in &records {
        if pending.contains_key(id) {
            continue;
        }
        if !order.contains(id) {
            outcomes.insert(
                id.clone(),
                GovernanceOutcome::Rejected(GovernanceError::UnknownDep.code()),
            );
        }
    }
    let mut state = GovernanceState {
        policy_revisions: BTreeMap::new(),
        land_access: BTreeMap::new(),
        join_policy: BTreeMap::new(),
        appointments: BTreeMap::new(),
        active_appointments: BTreeMap::new(),
        decisions: BTreeMap::new(),
        reversal_child: BTreeMap::new(),
        appeals: BTreeMap::new(),
        appeals_by_key: BTreeMap::new(),
        outcomes,
        order: order.clone(),
        hidden_subjects: BTreeSet::new(),
        history: Vec::new(),
        root: String::new(),
    };
    for id in &order {
        let record = match records.get(id) {
            Some(record) => record.clone(),
            None => continue,
        };
        let scope_key = record.scope.key();
        ensure_policy(&mut state, &record.scope);
        let reject = |state: &mut GovernanceState, code: GovernanceError| {
            state
                .outcomes
                .insert(id.clone(), GovernanceOutcome::Rejected(code.code()));
        };
        match &record.kind {
            GovernanceKind::Policy {
                land_access,
                join_policy,
                revision,
            } => {
                let expected = config.founder_for(&record.scope);
                if expected != Some(record.author.as_str()) {
                    reject(&mut state, GovernanceError::OnlyFounder);
                    continue;
                }
                let current = state.policy_revisions.get(&scope_key).copied().unwrap_or(1);
                if *revision != current + 1 {
                    reject(&mut state, GovernanceError::StaleRevision);
                    continue;
                }
                state.policy_revisions.insert(scope_key.clone(), *revision);
                if let Some(value) = land_access {
                    state.land_access.insert(scope_key.clone(), *value);
                }
                if let Some(value) = join_policy {
                    state.join_policy.insert(scope_key.clone(), *value);
                }
                state
                    .outcomes
                    .insert(id.clone(), GovernanceOutcome::Applied);
            }
            GovernanceKind::Appoint {
                moderator,
                policy_revision,
            } => {
                let expected = config.founder_for(&record.scope);
                if expected != Some(record.author.as_str()) {
                    reject(&mut state, GovernanceError::OnlyFounder);
                    continue;
                }
                if !is_id_hex(moderator) {
                    reject(&mut state, GovernanceError::BadModerator);
                    continue;
                }
                let current = state.policy_revisions.get(&scope_key).copied().unwrap_or(1);
                if *policy_revision != current {
                    reject(&mut state, GovernanceError::PolicyRevisionExpired);
                    continue;
                }
                state.appointments.insert(
                    id.clone(),
                    Appointment {
                        id: id.clone(),
                        moderator: moderator.clone(),
                        scope: record.scope.clone(),
                        policy_revision: *policy_revision,
                        revoked_by: None,
                    },
                );
                state.active_appointments.insert(
                    (moderator.clone(), scope_key.clone()),
                    id.clone(),
                );
                state
                    .outcomes
                    .insert(id.clone(), GovernanceOutcome::Applied);
            }
            GovernanceKind::Revoke {
                appointment_id,
                moderator,
                policy_revision,
            } => {
                let expected = config.founder_for(&record.scope);
                if expected != Some(record.author.as_str()) {
                    reject(&mut state, GovernanceError::OnlyFounder);
                    continue;
                }
                let (appointment_moderator, appointment_scope, already_revoked) =
                    match state.appointments.get(appointment_id) {
                        Some(appointment) => (
                            appointment.moderator.clone(),
                            appointment.scope.key(),
                            appointment.revoked_by.is_some(),
                        ),
                        None => {
                            reject(&mut state, GovernanceError::UnknownAppointment);
                            continue;
                        }
                    };
                if appointment_moderator.as_str() != moderator.as_str()
                    || appointment_scope != scope_key
                {
                    reject(&mut state, GovernanceError::AppointmentMismatch);
                    continue;
                }
                if already_revoked {
                    reject(&mut state, GovernanceError::AlreadyRevoked);
                    continue;
                }
                let _ = policy_revision;
                if let Some(appointment) = state.appointments.get_mut(appointment_id) {
                    appointment.revoked_by = Some(id.clone());
                }
                let key = (moderator.clone(), scope_key.clone());
                if state
                    .active_appointments
                    .get(&key)
                    .map_or(false, |active| active == appointment_id)
                {
                    state.active_appointments.remove(&key);
                }
                state
                    .outcomes
                    .insert(id.clone(), GovernanceOutcome::Applied);
            }
            GovernanceKind::Decision {
                subject_id,
                category,
                reason_code,
                policy_revision,
                reversal_of,
            } => {
                if !is_id_hex(&record.author) {
                    reject(&mut state, GovernanceError::BadDecisionId);
                    continue;
                }
                let key = (record.author.clone(), scope_key.clone());
                let active = state
                    .active_appointments
                    .get(&key)
                    .and_then(|appointment_id| state.appointments.get(appointment_id))
                    .map_or(false, |appointment| appointment.moderator == record.author);
                if !active {
                    let was_revoked = state.appointments.values().any(|a| {
                        a.moderator == record.author
                            && a.scope.key() == scope_key
                            && a.revoked_by.is_some()
                    });
                    reject(
                        &mut state,
                        if was_revoked {
                            GovernanceError::AppointmentRevoked
                        } else {
                            GovernanceError::NotAppointed
                        },
                    );
                    continue;
                }
                let current = state.policy_revisions.get(&scope_key).copied().unwrap_or(1);
                if *policy_revision != current {
                    reject(&mut state, GovernanceError::PolicyRevisionExpired);
                    continue;
                }
                if state.decisions.contains_key(id) {
                    reject(&mut state, GovernanceError::DecisionIdExists);
                    continue;
                }
                if let Some(target_id) = reversal_of {
                    if !state.decisions.contains_key(target_id) {
                        reject(&mut state, GovernanceError::UnknownDecision);
                        continue;
                    }
                    let matches = state.decisions.get(target_id).map_or(false, |target| {
                        target.scope.key() == scope_key
                            && target.subject_id.as_str() == subject_id.as_str()
                    });
                    if !matches {
                        reject(&mut state, GovernanceError::UnknownDecision);
                        continue;
                    }
                    if state.reversal_child.contains_key(target_id) {
                        reject(&mut state, GovernanceError::AlreadyReversed);
                        continue;
                    }
                }
                state.decisions.insert(
                    id.clone(),
                    Decision {
                        decision_id: id.clone(),
                        moderator: record.author.clone(),
                        scope: record.scope.clone(),
                        subject_id: subject_id.clone(),
                        category: *category,
                        reason_code: *reason_code,
                        policy_revision: *policy_revision,
                        reversal_of: reversal_of.clone(),
                    },
                );
                if let Some(target_id) = reversal_of {
                    state.reversal_child.insert(target_id.clone(), id.clone());
                    for appeal in state.appeals.values_mut() {
                        if appeal.decision_id.as_str() == target_id.as_str() {
                            appeal.status = AppealStatus::Reversed;
                        }
                    }
                }
                state
                    .outcomes
                    .insert(id.clone(), GovernanceOutcome::Applied);
            }
            GovernanceKind::Appeal {
                decision_id,
                ground,
                policy_revision,
            } => {
                let target_ok = state
                    .decisions
                    .get(decision_id)
                    .map_or(false, |target| target.scope.key() == scope_key);
                if !target_ok {
                    reject(&mut state, GovernanceError::UnknownDecision);
                    continue;
                }
                let current = state.policy_revisions.get(&scope_key).copied().unwrap_or(1);
                if *policy_revision != current {
                    reject(&mut state, GovernanceError::PolicyRevisionExpired);
                    continue;
                }
                if state.appeals.contains_key(id) {
                    reject(&mut state, GovernanceError::AppealIdExists);
                    continue;
                }
                let key = (decision_id.clone(), record.author.clone());
                if state.appeals_by_key.contains_key(&key) {
                    reject(&mut state, GovernanceError::DuplicateAppeal);
                    continue;
                }
                let status = if state.reversal_child.contains_key(decision_id) {
                    AppealStatus::Reversed
                } else {
                    AppealStatus::Open
                };
                state.appeals.insert(
                    id.clone(),
                    Appeal {
                        appeal_id: id.clone(),
                        decision_id: decision_id.clone(),
                        appellant: record.author.clone(),
                        ground: *ground,
                        policy_revision: *policy_revision,
                        status,
                    },
                );
                state.appeals_by_key.insert(key, id.clone());
                state
                    .outcomes
                    .insert(id.clone(), GovernanceOutcome::Applied);
            }
        }
    }
    // Resolve reversal chains from their tails: reversing a reversal restores the hide.
    let mut memo: BTreeMap<String, bool> = BTreeMap::new();
    let mut visiting: BTreeSet<String> = BTreeSet::new();
    let mut history = Vec::new();
    for decision in state.decisions.values() {
        let active = active_decision(
            &decision.decision_id,
            &state.reversal_child,
            &mut memo,
            &mut visiting,
        );
        history.push(HistoryEntry {
            decision_id: decision.decision_id.clone(),
            subject_id: decision.subject_id.clone(),
            reversal_of: decision.reversal_of.clone(),
            active,
        });
        if decision.reversal_of.is_none() && active {
            state.hidden_subjects.insert(decision.subject_id.clone());
        }
    }
    state.history = history;
    state.root = governance_root(profile, &state)?;
    Ok(GovernanceReplay {
        state,
        admission_errors,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::v2::codec::sha256_hex as test_hash;

    fn id(label: &str) -> String {
        test_hash(label.as_bytes())
    }

    fn test_key(label: &str) -> SigningKey {
        let digest = test_hash(format!("freeworld/p07/test-only/{}", label).as_bytes());
        let mut bytes = [0u8; 32];
        hex::decode_to_slice(digest.as_bytes(), &mut bytes).unwrap();
        SigningKey::from_bytes(&bytes)
    }

    fn pk(key: &SigningKey) -> String {
        hex::encode(key.verifying_key().to_bytes())
    }

    fn profile() -> Profile {
        Profile::new("p07-governance", ProfileType::Open, 7351, 1, 2, false).unwrap()
    }

    fn nation_scope() -> ModerationScope {
        ModerationScope::Nation("wanderers".to_string())
    }

    fn cfg(alice: &str) -> GovernanceConfig {
        let mut founders = BTreeMap::new();
        founders.insert("wanderers".to_string(), alice.to_string());
        GovernanceConfig {
            founders,
            operator: None,
        }
    }

    fn policy(id_: &str, author: &str, rev: u64, land: Option<LandAccess>, join: Option<JoinPolicy>, basis: Vec<String>) -> GovernanceRecord {
        GovernanceRecord {
            id: id_.to_string(),
            author: author.to_string(),
            scope: nation_scope(),
            basis,
            kind: GovernanceKind::Policy { land_access: land, join_policy: join, revision: rev },
        }
    }

    fn appoint(id_: &str, author: &str, moderator: &str, rev: u64, basis: Vec<String>) -> GovernanceRecord {
        GovernanceRecord {
            id: id_.to_string(),
            author: author.to_string(),
            scope: nation_scope(),
            basis,
            kind: GovernanceKind::Appoint { moderator: moderator.to_string(), policy_revision: rev },
        }
    }

    fn revoke(id_: &str, author: &str, appointment_id: &str, moderator: &str, rev: u64, basis: Vec<String>) -> GovernanceRecord {
        GovernanceRecord {
            id: id_.to_string(),
            author: author.to_string(),
            scope: nation_scope(),
            basis,
            kind: GovernanceKind::Revoke { appointment_id: appointment_id.to_string(), moderator: moderator.to_string(), policy_revision: rev },
        }
    }

    fn decision(id_: &str, author: &str, subject: &str, rev: u64, reversal_of: Option<String>, basis: Vec<String>) -> GovernanceRecord {
        GovernanceRecord {
            id: id_.to_string(),
            author: author.to_string(),
            scope: nation_scope(),
            basis,
            kind: GovernanceKind::Decision {
                subject_id: subject.to_string(),
                category: ModerationCategory::Spam,
                reason_code: ReasonCode::Repetition,
                policy_revision: rev,
                reversal_of,
            },
        }
    }

    fn appeal(id_: &str, author: &str, decision_id: &str, rev: u64, basis: Vec<String>) -> GovernanceRecord {
        GovernanceRecord {
            id: id_.to_string(),
            author: author.to_string(),
            scope: nation_scope(),
            basis,
            kind: GovernanceKind::Appeal { decision_id: decision_id.to_string(), ground: AppealGround::ContextMissing, policy_revision: rev },
        }
    }

    #[test]
    fn permission_matrix_separates_scopes_and_forbids_overreach() {
        assert_eq!(permission_scope(Permission::HideContent), PermissionScope::AtlasDisplayPolicy);
        assert_eq!(permission_scope(Permission::BuildMembersLand), PermissionScope::VillageBuildingAccess);
        assert_eq!(permission_scope(Permission::SetJoinPolicy), PermissionScope::OperatorAdmission);
        assert_eq!(permission_scope(Permission::EditOwnPreferences), PermissionScope::PersonalPreferences);
        for role in [Role::Visitor, Role::Resident, Role::Founder, Role::AppointedModerator] {
            assert!(!allowed(role, Permission::TransferItems));
            assert!(!allowed(role, Permission::RewriteHistory));
            assert!(!allowed(role, Permission::SignAsPlayer));
            assert!(!allowed(role, Permission::ConfiscateEscrow));
            assert!(!allowed(role, Permission::EraseHistoryBytes));
        }
        assert!(allowed(Role::Visitor, Permission::BuildOpenLand));
        assert!(!allowed(Role::Visitor, Permission::BuildMembersLand));
        assert!(allowed(Role::Resident, Permission::BuildMembersLand));
        assert!(!allowed(Role::Resident, Permission::SetJoinPolicy));
        assert!(allowed(Role::Founder, Permission::AppointModerator));
        assert!(allowed(Role::AppointedModerator, Permission::HideContent));
        assert!(!allowed(Role::AppointedModerator, Permission::SetJoinPolicy));
        assert!(allowed_for_actor(Role::Resident, true, Permission::HideContent));
        assert!(sybil_honesty(ProfileType::Open).one_outstanding_invite_per_target);
        assert!(!sybil_honesty(ProfileType::Open).device_fingerprint_used_as_proof);
        assert!(sybil_honesty(ProfileType::Stewarded).steward_invited_seat_quota);
        assert_eq!(publication_cost(PublicationKind::Offer), 2);
        assert!(!sybil_honesty(ProfileType::Open).self_transfers_count_for_reputation);
        assert!(sybil_honesty(ProfileType::Open).state_bearing_actions_limited);
    }

    #[test]
    fn fw022_invites_roles_and_recovery() {
        let alice = test_key("alice");
        let bob = test_key("bob");
        let cara = test_key("cara");
        let dave = test_key("dave");
        let alice_pk = pk(&alice);
        let bob_pk = pk(&bob);
        let cara_pk = pk(&cara);
        let dave_pk = pk(&dave);

        let mut nation = NationState::new("wanderers", &alice_pk);
        nation.policy.set_land_access(true, LandAccess::Members).unwrap();
        assert_eq!(nation.policy.revision, 2);
        assert_eq!(nation.policy.join_policy, JoinPolicy::Open);
        nation.policy.set_join_policy(true, JoinPolicy::Invite).unwrap();
        assert_eq!(nation.policy.revision, 3);
        assert_eq!(nation.policy.land_access, LandAccess::Members);
        assert_eq!(nation.policy.set_join_policy(false, JoinPolicy::Open), Err(GovernanceError::OnlyFounder));

        let invite = nation.invites.issue(&id("invite1"), "wanderers", &bob_pk, nation.policy.revision, true).unwrap();
        assert_eq!(
            nation.invites.issue(&id("invite2"), "wanderers", &bob_pk, nation.policy.revision, true),
            Err(GovernanceError::OutstandingInviteExists)
        );
        assert_eq!(nation.join(&cara_pk, Some(&invite.id)), Err(GovernanceError::InviteWrongTarget));
        assert!(nation.join(&bob_pk, Some(&invite.id)).is_ok());
        assert_eq!(nation.invites.consume(&invite.id, "wanderers", &bob_pk, nation.policy.revision), Err(GovernanceError::InviteReused));
        assert!(nation.is_active_member(&bob_pk));
        assert!(nation.can_build_on_land(&bob_pk));
        assert!(!nation.can_build_on_land(&cara_pk));
        assert_eq!(nation.role_of(&cara_pk, false), Role::Visitor);
        assert!(!allowed(nation.role_of(&cara_pk, false), Permission::BuildMembersLand));

        let invite2 = nation.invites.issue(&id("invite3"), "wanderers", &cara_pk, nation.policy.revision, true).unwrap();
        nation.policy.set_land_access(true, LandAccess::Open).unwrap();
        assert_eq!(nation.invites.consume(&invite2.id, "wanderers", &cara_pk, nation.policy.revision), Err(GovernanceError::InviteExpired));
        assert!(!nation.is_active_member(&cara_pk));

        nation.policy.set_land_access(true, LandAccess::Members).unwrap();
        assert!(nation.can_enter_land(&bob_pk));
        nation.leave(&bob_pk).unwrap();
        assert!(!nation.can_enter_land(&bob_pk));
        assert_eq!(nation.role_of(&bob_pk, false), Role::Visitor);
        for asset in [AssetKind::Crop, AssetKind::Structure, AssetKind::Reservation, AssetKind::OpenOffer, AssetKind::ExistingDeal] {
            assert!(may_recover_own_asset(&bob_pk, &bob_pk, asset, false));
            assert!(!may_recover_own_asset(&cara_pk, &bob_pk, asset, false));
        }
        assert!(!may_recover_own_asset(&bob_pk, &bob_pk, AssetKind::Structure, true));
        let mut trades = TradeBook::default();
        trades.open(&id("listing"), &bob_pk, "wood", 3);
        let refund = trades.cancel(&id("listing"), &bob_pk).unwrap();
        assert_eq!(refund.n, 3);

        nation.members.insert(cara_pk.clone(), Member { pk: cara_pk.clone(), status: MemberStatus::Active });
        nation.remove_member(&alice_pk, &cara_pk).unwrap();
        assert!(!nation.can_enter_land(&cara_pk));
        assert_eq!(nation.remove_member(&bob_pk, &alice_pk), Err(GovernanceError::OnlyFounder));

        let claim_a = Claim { id: "0".repeat(64), owner: bob_pk.clone(), key: "tile:1,2".to_string() };
        let claim_b = Claim { id: "f".repeat(64), owner: cara_pk.clone(), key: "tile:1,2".to_string() };
        let mut conflicts = ClaimBook::default();
        let resolved = conflicts.resolve_ordered(&[claim_b.clone(), claim_a.clone()]);
        assert_eq!(resolved.get(&claim_a.id), Some(&Ok(claim_a.clone())));
        assert_eq!(resolved.get(&claim_b.id), Some(&Err(GovernanceError::OverlappingClaim)));
        assert_eq!(conflicts.claims.get("tile:1,2").map(|c| c.owner.as_str()), Some(bob_pk.as_str()));

        let p = profile();
        let appoint_rec = appoint(&"f".repeat(64), &alice_pk, &dave_pk, 1, vec![]);
        let hide_before = decision(&"0".repeat(64), &dave_pk, &id("s1"), 1, None, vec![]);
        let mut packets = vec![
            sign_record(&p, &alice, &appoint_rec).unwrap(),
            sign_record(&p, &alice, &hide_before).unwrap(),
        ];
        // Make hide_before sort before appointment by using a controlled basis-less order:
        // replay orders depth ties by record ID, so only accept if hide_before id < appointment id.
        let replay = replay_governance(&p, &packets, &cfg(&alice_pk)).unwrap();
        assert!(matches!(
            replay.state.outcomes.get(&hide_before.id),
            Some(GovernanceOutcome::Rejected("NOT_APPOINTED"))
        ));

        let hide = decision(&id("hide-after"), &dave_pk, &id("s2"), 1, None, vec![appoint_rec.id.clone()]);
        let rev = revoke(&id("revoke-dave"), &alice_pk, &appoint_rec.id, &dave_pk, 1, vec![appoint_rec.id.clone(), hide.id.clone()]);
        let hide_after = decision(&id("hide-after-revoke"), &dave_pk, &id("s3"), 1, None, vec![rev.id.clone()]);
        packets = vec![
            sign_record(&p, &alice, &appoint_rec).unwrap(),
            sign_record(&p, &alice, &hide).unwrap(),
            sign_record(&p, &alice, &rev).unwrap(),
            sign_record(&p, &alice, &hide_after).unwrap(),
        ];
        let replay = replay_governance(&p, &packets, &cfg(&alice_pk)).unwrap();
        assert_eq!(replay.state.outcomes.get(&hide.id), Some(&GovernanceOutcome::Applied));
        assert_eq!(replay.state.outcomes.get(&rev.id), Some(&GovernanceOutcome::Applied));
        assert_eq!(
            replay.state.outcomes.get(&hide_after.id),
            Some(&GovernanceOutcome::Rejected("APPOINTMENT_REVOKED"))
        );
        assert!(replay.state.hidden_subjects.contains(&id("s2")));
        assert!(!replay.state.hidden_subjects.contains(&id("s3")));

        let policy2 = policy(&id("policy-2"), &alice_pk, 2, Some(LandAccess::Members), None, vec![appoint_rec.id.clone()]);
        let stale = decision(&id("stale-hide"), &dave_pk, &id("s4"), 1, None, vec![policy2.id.clone()]);
        let stale_packets = vec![
            sign_record(&p, &alice, &appoint_rec).unwrap(),
            sign_record(&p, &alice, &policy2).unwrap(),
            sign_record(&p, &alice, &stale).unwrap(),
        ];
        let stale_replay = replay_governance(&p, &stale_packets, &cfg(&alice_pk)).unwrap();
        assert_eq!(
            stale_replay.state.outcomes.get(&stale.id),
            Some(&GovernanceOutcome::Rejected("POLICY_REVISION_EXPIRED"))
        );
    }

    #[test]
    fn fw023_hide_and_cancel_refund_once() {
        let alice = test_key("fw023-alice");
        let dave = test_key("fw023-dave");
        let alice_pk = pk(&alice);
        let dave_pk = pk(&dave);
        let listing = id("listing/fw-023");
        let mut trades = TradeBook::default();
        trades.open(&listing, &alice_pk, "wood", 4);
        let root_before = trades.root();
        let appoint_rec = appoint(&id("appoint-fw023"), &alice_pk, &dave_pk, 1, vec![]);
        let hide = decision(&id("hide-fw023"), &dave_pk, &listing, 1, None, vec![appoint_rec.id.clone()]);
        let p = profile();
        let packets = vec![
            sign_record(&p, &alice, &appoint_rec).unwrap(),
            sign_record(&p, &alice, &hide).unwrap(),
        ];
        let replay = replay_governance(&p, &packets, &cfg(&alice_pk)).unwrap();
        assert!(replay.state.hidden_subjects.contains(&listing));
        assert_eq!(trades.root(), root_before);
        let refund = trades.cancel(&listing, &alice_pk).unwrap();
        assert_eq!(refund.n, 4);
        assert_eq!(trades.refunds.len(), 1);
        assert_eq!(trades.cancel(&listing, &alice_pk), Err(GovernanceError::ListingAlreadyClosed));
        assert_eq!(trades.refunds.len(), 1);
    }

    #[test]
    fn reversal_appeal_and_offline_merge() {
        let alice = test_key("merge-alice");
        let bob = test_key("merge-bob");
        let dave = test_key("merge-dave");
        let alice_pk = pk(&alice);
        let bob_pk = pk(&bob);
        let dave_pk = pk(&dave);
        let p = profile();
        let policy2 = policy(&id("policy-merge-2"), &alice_pk, 2, None, Some(JoinPolicy::Invite), vec![]);
        let appoint_rec = appoint(&id("appoint-merge"), &alice_pk, &dave_pk, 2, vec![policy2.id.clone()]);
        let hide_a = decision(&id("hide-a"), &dave_pk, &id("merge/a"), 2, None, vec![appoint_rec.id.clone()]);
        let hide_b = decision(&id("hide-b"), &dave_pk, &id("merge/b"), 2, None, vec![appoint_rec.id.clone()]);
        let appeal_rec = appeal(&id("appeal-a"), &bob_pk, &hide_a.id, 2, vec![hide_a.id.clone()]);
        let reversal = decision(&id("reverse-a"), &dave_pk, &id("merge/a"), 2, Some(hide_a.id.clone()), vec![appeal_rec.id.clone()]);
        let records = vec![policy2.clone(), appoint_rec.clone(), hide_a.clone(), hide_b.clone(), appeal_rec.clone(), reversal.clone()];
        let packets: Vec<SignedGovernance> = records
            .iter()
            .map(|r| {
                let key = if r.author == alice_pk {
                    &alice
                } else if r.author == bob_pk {
                    &bob
                } else {
                    &dave
                };
                sign_record(&p, key, r).unwrap()
            })
            .collect();
        let baseline = replay_governance(&p, &packets, &cfg(&alice_pk)).unwrap();
        assert!(!baseline.state.hidden_subjects.contains(&id("merge/a")));
        assert!(baseline.state.hidden_subjects.contains(&id("merge/b")));
        assert_eq!(baseline.state.appeals.get(&appeal_rec.id).map(|a| a.status), Some(AppealStatus::Reversed));
        for order_idx in [
            vec![5usize, 4, 3, 2, 1, 0],
            vec![2, 0, 5, 1, 4, 3],
            vec![3, 1, 4, 0, 2, 5],
            vec![0, 1, 2, 3, 4, 5, 0, 1],
        ] {
            let permuted: Vec<SignedGovernance> = order_idx.iter().map(|i| packets[*i].clone()).collect();
            let merged = replay_governance(&p, &permuted, &cfg(&alice_pk)).unwrap();
            assert_eq!(merged.state.root, baseline.state.root);
            assert_eq!(merged.state.history, baseline.state.history);
        }
        let orphan = sign_record(
            &p,
            &dave,
            &decision(&id("orphan"), &dave_pk, &id("merge/c"), 2, None, vec![id("missing-dep")]),
        )
        .unwrap();
        let pending = replay_governance(&p, &[orphan], &cfg(&alice_pk)).unwrap();
        assert_eq!(
            pending.state.outcomes.get(&id("orphan")),
            Some(&GovernanceOutcome::Pending(vec![id("missing-dep")]))
        );
        let mut tampered = packets[1].clone();
        tampered.s = "0".repeat(128);
        let tampered_replay = replay_governance(&p, &[tampered, packets[1].clone()], &cfg(&alice_pk)).unwrap();
        assert_eq!(tampered_replay.admission_errors.len(), 1);
        assert_eq!(tampered_replay.admission_errors[0].code, "BAD_SIGNATURE");
    }
}
