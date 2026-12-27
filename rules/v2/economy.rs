//! P08 economy: explicit double-entry conservation ledger, economy groups,
//! atomic escrow trade, farming cycles with harvest receipts, bounded recipes,
//! typed signed reward receipts and P06 motion gating.
//!
//! Wired into rules/v2/mod.rs by P16; the frozen docs/protocol-v2.md fixture
//! version 1 packet schema is unchanged. Legacy v1 playback continues to use
//! rules/game.rs untouched. Rust native tests are embedded below but were not
//! compiled/run in this environment (no permitted Rust toolchain).
use super::codec::canonical_value_string;
use super::motion::{
    validate_spatial_intent, MotionProfile, MotionState, MotionWorld, PlayerMotion, SpatialAction,
    SpatialIntent, Tile, SPAWN_TILE,
};
use super::profile::{Profile, ProfileType};
use crate::game::Game;
use crate::terrain::{tile, R};
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};

pub type GroupId = String;
pub type AssetId = String;
pub type PlayerId = String;
pub type RealmId = String;
pub type OrderId = String;
pub type PlantId = String;

pub const MAX_BALANCE: i64 = 1_000_000_000_000;
pub const MAX_RECIPE_LINES: usize = 8;
pub const MAX_RECIPE_UNITS: i64 = 64;
pub const MAX_ORDER_QTY: u32 = 999;
pub const MAX_TITLE_CHARS: usize = 48;
pub const MAX_DESIGN_NAME_CHARS: usize = 22;
pub const MAX_DESIGN_AMOUNT: u8 = 24;
pub const FARM_BASE_YIELD: i64 = 3;
pub const FARM_MILL_BONUS: i64 = 2;
pub const FARM_SEED_YIELD: i64 = 1;
pub const MILL_RADIUS: i32 = 4;
pub const STEWARDED_FARM_COOLDOWN_TICKS: u64 = 1;
pub const OPEN_EFFORT_COST: i64 = 100;

pub const NATIVE_ASSETS: [&str; 7] = [
    "wood", "fiber", "stone", "seed", "grain", "crystal", "water",
];
const BUILTIN_ASSETS: [(&str, AssetClass); 13] = [
    ("wood", AssetClass::Native),
    ("fiber", AssetClass::Native),
    ("stone", AssetClass::Native),
    ("seed", AssetClass::Native),
    ("grain", AssetClass::Native),
    ("crystal", AssetClass::Native),
    ("water", AssetClass::Native),
    ("plank", AssetClass::Crafted),
    ("cloth", AssetClass::Crafted),
    ("lantern", AssetClass::Crafted),
    ("bread", AssetClass::Crafted),
    ("axe", AssetClass::Tool),
    ("pick", AssetClass::Tool),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum AssetClass {
    Native,
    Crafted,
    Tool,
    Design,
}

impl AssetClass {
    pub fn as_str(self) -> &'static str {
        match self {
            AssetClass::Native => "native",
            AssetClass::Crafted => "crafted",
            AssetClass::Tool => "tool",
            AssetClass::Design => "design",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum SourceKind {
    Genesis,
    Gather,
    FarmYield,
    MillBonus,
    CraftOutput,
    Loot,
    Reward,
}

impl SourceKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SourceKind::Genesis => "genesis",
            SourceKind::Gather => "gather",
            SourceKind::FarmYield => "farm_yield",
            SourceKind::MillBonus => "mill_bonus",
            SourceKind::CraftOutput => "craft_output",
            SourceKind::Loot => "loot",
            SourceKind::Reward => "reward",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum SinkKind {
    CraftInput,
    Construction,
    Community,
    FarmWater,
}

impl SinkKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SinkKind::CraftInput => "craft_input",
            SinkKind::Construction => "construction",
            SinkKind::Community => "community",
            SinkKind::FarmWater => "farm_water",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Category {
    Genesis,
    Gather,
    FarmYield,
    MillBonus,
    FarmInput,
    Craft,
    Loot,
    Construction,
    Community,
    Trade,
    Cancellation,
    Migration,
    Disconnect,
    Reward,
    Expiry,
}

impl Category {
    pub fn as_str(self) -> &'static str {
        match self {
            Category::Genesis => "genesis",
            Category::Gather => "gather",
            Category::FarmYield => "farm_yield",
            Category::MillBonus => "mill_bonus",
            Category::FarmInput => "farm_input",
            Category::Craft => "craft",
            Category::Loot => "loot",
            Category::Construction => "construction",
            Category::Community => "community",
            Category::Trade => "trade",
            Category::Cancellation => "cancellation",
            Category::Migration => "migration",
            Category::Disconnect => "disconnect",
            Category::Reward => "reward",
            Category::Expiry => "expiry",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Account {
    Player(PlayerId),
    Escrow(OrderId),
    Project(String),
    Source(SourceKind),
    Sink(SinkKind),
}

impl Account {
    pub fn is_internal(&self) -> bool {
        matches!(
            self,
            Account::Player(_) | Account::Escrow(_) | Account::Project(_)
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Posting {
    pub account: Account,
    pub asset: AssetId,
    pub delta: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Transaction {
    pub category: Category,
    pub postings: Vec<Posting>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Ledger {
    pub balances: BTreeMap<GroupId, BTreeMap<Account, BTreeMap<AssetId, i64>>>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Metrics {
    pub source: BTreeMap<(GroupId, AssetId, SourceKind), i64>,
    pub sink: BTreeMap<(GroupId, AssetId, SinkKind), i64>,
    pub category_mints: BTreeMap<(GroupId, AssetId, Category), i64>,
    pub category_burns: BTreeMap<(GroupId, AssetId, Category), i64>,
    pub category_internal: BTreeMap<(GroupId, AssetId, Category), i64>,
    pub category_ops: BTreeMap<(GroupId, Category), u64>,
    pub cancellation_refunds: BTreeMap<(GroupId, AssetId), i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EconomyMode {
    Open,
    Stewarded { p05_enabled: bool },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManifestRealm {
    pub group: GroupId,
    pub share_group_permitted: bool,
    pub name: String,
    pub seed: u32,
    pub yield_rate: u8,
    pub grow: u8,
    pub commons: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct EconomyManifest {
    pub authored_realms: BTreeMap<RealmId, ManifestRealm>,
}

impl EconomyManifest {
    pub fn default_atlas(profile: &Profile) -> Self {
        let mut authored_realms = BTreeMap::new();
        authored_realms.insert(
            "haven".to_string(),
            ManifestRealm {
                group: "atlas-core".to_string(),
                share_group_permitted: true,
                name: "Haven".to_string(),
                seed: profile.seed,
                yield_rate: profile.yield_rate,
                grow: profile.grow,
                commons: profile.commons,
            },
        );
        authored_realms.insert(
            "ember".to_string(),
            ManifestRealm {
                group: "atlas-core".to_string(),
                share_group_permitted: true,
                name: "Ember Reach".to_string(),
                seed: 81924,
                yield_rate: 2,
                grow: 3,
                commons: false,
            },
        );
        Self { authored_realms }
    }
}

pub fn validate_manifest(manifest: &EconomyManifest) -> Result<(), EconomyError> {
    let mut by_group: BTreeMap<&str, Vec<&ManifestRealm>> = BTreeMap::new();
    for entry in manifest.authored_realms.values() {
        if entry.group.is_empty() {
            return Err(EconomyError::BadManifest);
        }
        by_group.entry(entry.group.as_str()).or_default().push(entry);
    }
    for entries in by_group.values() {
        if entries.len() > 1 && !entries.iter().all(|e| e.share_group_permitted) {
            return Err(EconomyError::ShareNotPermitted);
        }
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Recipe {
    pub id: String,
    pub group: GroupId,
    pub bill: Vec<(AssetId, i64)>,
    pub output: AssetId,
    pub quantity: i64,
    pub class: AssetClass,
    pub builtin: bool,
    pub name: Option<String>,
    pub style: Option<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GroupState {
    pub assets: BTreeMap<AssetId, bool>,
    pub recipes: BTreeMap<String, Recipe>,
    pub projects: BTreeSet<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EconomyRealm {
    pub id: RealmId,
    pub name: String,
    pub group: GroupId,
    pub authored: bool,
    pub owner: PlayerId,
    pub seed: u32,
    pub yield_rate: u8,
    pub grow: u8,
    pub commons: bool,
    pub generation: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlayerState {
    pub realm: RealmId,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OrderKind {
    Offer,
    DeliveryQuest,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OrderStatus {
    Open,
    Filled,
    Canceled,
    Expired,
}

impl OrderStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            OrderStatus::Open => "open",
            OrderStatus::Filled => "filled",
            OrderStatus::Canceled => "canceled",
            OrderStatus::Expired => "expired",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Order {
    pub id: OrderId,
    pub group: GroupId,
    pub realm: RealmId,
    pub seller: PlayerId,
    pub give: AssetId,
    pub n: u32,
    pub want: AssetId,
    pub count: u32,
    pub title: String,
    pub kind: OrderKind,
    pub status: OrderStatus,
    pub hidden: bool,
    pub buyer: Option<PlayerId>,
    pub closed_by: Option<PlayerId>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TerminalOrder {
    pub id: OrderId,
    pub status: OrderStatus,
    pub closed_by: PlayerId,
    pub buyer: Option<PlayerId>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plant {
    pub id: PlantId,
    pub owner: PlayerId,
    pub realm: RealmId,
    pub group: GroupId,
    pub x: i32,
    pub z: i32,
    pub kind: String,
    pub need: u8,
    pub care_step: u8,
    pub care_steps: BTreeSet<u8>,
    pub cycle: u64,
    pub alive: bool,
    pub generation: u64,
    pub last_tick: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Structure {
    pub id: String,
    pub kind: String,
    pub owner: PlayerId,
    pub realm: RealmId,
    pub x: i32,
    pub z: i32,
    pub plant_id: Option<PlantId>,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct GatherId {
    pub realm: RealmId,
    pub x: i32,
    pub z: i32,
    pub generation: u64,
}

impl GatherId {
    pub fn encode(&self) -> String {
        format!("{}|{}|{}|{}", self.realm, self.x, self.z, self.generation)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarvestReceipt {
    pub plant_id: PlantId,
    pub cycle: u64,
    pub owner: PlayerId,
    pub realm: RealmId,
    pub group: GroupId,
    pub crop: AssetId,
    pub base: i64,
    pub seed: i64,
    pub mill_bonus: i64,
    pub tick: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OperatorTick {
    pub operator: String,
    pub index: u64,
    pub signature: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum RewardSource {
    Loot,
    Quest,
    Community,
    Season,
}

impl RewardSource {
    pub fn as_str(self) -> &'static str {
        match self {
            RewardSource::Loot => "loot",
            RewardSource::Quest => "quest",
            RewardSource::Community => "community",
            RewardSource::Season => "season",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SourceReceipt {
    pub source: RewardSource,
    pub receipt_id: String,
    pub group: GroupId,
    pub realm: RealmId,
    pub actor: PlayerId,
    pub asset: AssetId,
    pub amount: u64,
    pub issuer: String,
    pub signature: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ExpiryTrigger {
    GameTransition { event_id: String },
    SignedOperatorTick(OperatorTick),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GatherResult {
    pub gather_id: String,
    pub asset: AssetId,
    pub amount: i64,
    pub seed: i64,
    pub tool_bonus: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TravelView {
    pub from_realm: RealmId,
    pub to_realm: RealmId,
    pub from_group: GroupId,
    pub to_group: GroupId,
    pub cross_group: bool,
    pub active_bag: BTreeMap<AssetId, i64>,
    pub parked: BTreeMap<GroupId, BTreeMap<AssetId, i64>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CraftResult {
    pub recipe: String,
    pub output: AssetId,
    pub quantity: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CancelResult {
    pub order: OrderId,
    pub seller: PlayerId,
    pub item: AssetId,
    pub n: u32,
    pub status: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SettlementResult {
    pub order: OrderId,
    pub status: &'static str,
    pub buyer: PlayerId,
    pub seller: PlayerId,
    pub paid_asset: AssetId,
    pub paid_amount: u32,
    pub received_asset: AssetId,
    pub received_amount: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RewardGrant {
    pub receipt_id: String,
    pub source: RewardSource,
    pub group: GroupId,
    pub realm: RealmId,
    pub actor: PlayerId,
    pub asset: AssetId,
    pub amount: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CategorySummary {
    pub ops: u64,
    pub mints: i64,
    pub burns: i64,
    pub internal: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CategoryCell {
    pub mints: i64,
    pub burns: i64,
    pub internal: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GroupAssetBalance {
    pub group: GroupId,
    pub asset: AssetId,
    pub opening_internal: i64,
    pub closing_player: i64,
    pub closing_escrow: i64,
    pub closing_project: i64,
    pub closing_internal: i64,
    pub minted: i64,
    pub burned: i64,
    pub expected: i64,
    pub drift: i64,
    pub sources: BTreeMap<SourceKind, i64>,
    pub sinks: BTreeMap<SinkKind, i64>,
    pub categories: BTreeMap<Category, CategoryCell>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BalanceReport {
    pub rows: Vec<GroupAssetBalance>,
    pub categories: BTreeMap<Category, CategorySummary>,
    pub source_metrics: BTreeMap<(GroupId, AssetId, SourceKind), i64>,
    pub sink_metrics: BTreeMap<(GroupId, AssetId, SinkKind), i64>,
    pub terminal_escrow_ok: bool,
    pub terminal_orders: Vec<OrderId>,
    pub open_orders: Vec<OrderId>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AppliedEconomyMotion {
    pub movement_cost: i32,
    pub action_cost: i32,
    pub next_revision: u64,
    pub landing: Option<Tile>,
    pub realm: RealmId,
    pub anchor: Tile,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EconomyError {
    BadProfile,
    BadManifest,
    ShareNotPermitted,
    UnknownGroup,
    UnknownRealm,
    WrongRealm,
    WrongGroup,
    UnknownAsset,
    BadTransaction,
    EmptyTransaction,
    BadPosting,
    BadAccount,
    BadAmount,
    BadKey,
    ArithmeticOverflow,
    InsufficientBalance,
    UnbalancedTransaction,
    BadSourceSign,
    BadSinkSign,
    BadText,
    BadEventId,
    RealmExists,
    BadYield,
    BadGrow,
    BadSeed,
    AlreadyHome,
    OutsideMap,
    StaleGeneration,
    AlreadyGathered,
    TileOccupied,
    NoResource,
    BadPlant,
    EventIdExists,
    UnknownBuilding,
    BadRecipeId,
    RecipeExists,
    BadOutput,
    NativeOutputForbidden,
    DuplicateOutput,
    BadQuantity,
    UnknownRecipe,
    InvalidBill,
    BillTooLarge,
    BadStyle,
    BadMaterial,
    BadProject,
    OrderIdExists,
    UnknownOrder,
    OrderClosed,
    SameGoods,
    OnlySeller,
    SelfTrade,
    WrongOrderKind,
    EscrowMismatch,
    TerminalMarkerMissing,
    TerminalMarkerInvalid,
    BadTrigger,
    StewardedUnsupported,
    InvalidTick,
    BadTickSignature,
    Cooldown,
    AlreadyReady,
    NotReady,
    UnknownPlant,
    PlantDestroyed,
    NotOwner,
    AlreadyHarvested,
    StaleCycle,
    BadReceipt,
    BadReceiptType,
    BadReceiptId,
    ReceiptReused,
    RewardAuthorityRequired,
    BadReceiptIssuer,
    BadReceiptSignature,
    UnsupportedAction,
    MotionDenied(&'static str),
    ConservationDrift(String),
}

impl EconomyError {
    pub fn code(&self) -> &'static str {
        match self {
            EconomyError::BadProfile => "BAD_PROFILE",
            EconomyError::BadManifest => "BAD_MANIFEST",
            EconomyError::ShareNotPermitted => "SHARE_NOT_PERMITTED",
            EconomyError::UnknownGroup => "UNKNOWN_GROUP",
            EconomyError::UnknownRealm => "UNKNOWN_REALM",
            EconomyError::WrongRealm => "WRONG_REALM",
            EconomyError::WrongGroup => "WRONG_GROUP",
            EconomyError::UnknownAsset => "UNKNOWN_ASSET",
            EconomyError::BadTransaction => "BAD_TRANSACTION",
            EconomyError::EmptyTransaction => "EMPTY_TRANSACTION",
            EconomyError::BadPosting => "BAD_POSTING",
            EconomyError::BadAccount => "BAD_ACCOUNT",
            EconomyError::BadAmount => "BAD_AMOUNT",
            EconomyError::BadKey => "BAD_KEY",
            EconomyError::ArithmeticOverflow => "ARITHMETIC_OVERFLOW",
            EconomyError::InsufficientBalance => "INSUFFICIENT_BALANCE",
            EconomyError::UnbalancedTransaction => "UNBALANCED_TRANSACTION",
            EconomyError::BadSourceSign => "BAD_SOURCE_SIGN",
            EconomyError::BadSinkSign => "BAD_SINK_SIGN",
            EconomyError::BadText => "BAD_TEXT",
            EconomyError::BadEventId => "BAD_EVENT_ID",
            EconomyError::RealmExists => "REALM_EXISTS",
            EconomyError::BadYield => "BAD_YIELD",
            EconomyError::BadGrow => "BAD_GROW",
            EconomyError::BadSeed => "BAD_SEED",
            EconomyError::AlreadyHome => "ALREADY_HOME",
            EconomyError::OutsideMap => "OUTSIDE_MAP",
            EconomyError::StaleGeneration => "STALE_GENERATION",
            EconomyError::AlreadyGathered => "ALREADY_GATHERED",
            EconomyError::TileOccupied => "TILE_OCCUPIED",
            EconomyError::NoResource => "NO_RESOURCE",
            EconomyError::BadPlant => "BAD_PLANT",
            EconomyError::EventIdExists => "EVENT_ID_EXISTS",
            EconomyError::UnknownBuilding => "UNKNOWN_BUILDING",
            EconomyError::BadRecipeId => "BAD_RECIPE_ID",
            EconomyError::RecipeExists => "RECIPE_EXISTS",
            EconomyError::BadOutput => "BAD_OUTPUT",
            EconomyError::NativeOutputForbidden => "NATIVE_OUTPUT_FORBIDDEN",
            EconomyError::DuplicateOutput => "DUPLICATE_OUTPUT",
            EconomyError::BadQuantity => "BAD_QUANTITY",
            EconomyError::UnknownRecipe => "UNKNOWN_RECIPE",
            EconomyError::InvalidBill => "INVALID_BILL",
            EconomyError::BillTooLarge => "BILL_TOO_LARGE",
            EconomyError::BadStyle => "BAD_STYLE",
            EconomyError::BadMaterial => "BAD_MATERIAL",
            EconomyError::BadProject => "BAD_PROJECT",
            EconomyError::OrderIdExists => "ORDER_ID_EXISTS",
            EconomyError::UnknownOrder => "UNKNOWN_ORDER",
            EconomyError::OrderClosed => "ORDER_CLOSED",
            EconomyError::SameGoods => "SAME_GOODS",
            EconomyError::OnlySeller => "ONLY_SELLER",
            EconomyError::SelfTrade => "SELF_TRADE",
            EconomyError::WrongOrderKind => "WRONG_ORDER_KIND",
            EconomyError::EscrowMismatch => "ESCROW_MISMATCH",
            EconomyError::TerminalMarkerMissing => "TERMINAL_MARKER_MISSING",
            EconomyError::TerminalMarkerInvalid => "TERMINAL_MARKER_INVALID",
            EconomyError::BadTrigger => "BAD_TRIGGER",
            EconomyError::StewardedUnsupported => "STEWARDED_UNSUPPORTED",
            EconomyError::InvalidTick => "INVALID_TICK",
            EconomyError::BadTickSignature => "BAD_TICK_SIGNATURE",
            EconomyError::Cooldown => "COOLDOWN",
            EconomyError::AlreadyReady => "ALREADY_READY",
            EconomyError::NotReady => "NOT_READY",
            EconomyError::UnknownPlant => "UNKNOWN_PLANT",
            EconomyError::PlantDestroyed => "PLANT_DESTROYED",
            EconomyError::NotOwner => "NOT_OWNER",
            EconomyError::AlreadyHarvested => "ALREADY_HARVESTED",
            EconomyError::StaleCycle => "STALE_CYCLE",
            EconomyError::BadReceipt => "BAD_RECEIPT",
            EconomyError::BadReceiptType => "BAD_RECEIPT_TYPE",
            EconomyError::BadReceiptId => "BAD_RECEIPT_ID",
            EconomyError::ReceiptReused => "RECEIPT_REUSED",
            EconomyError::RewardAuthorityRequired => "REWARD_AUTHORITY_REQUIRED",
            EconomyError::BadReceiptIssuer => "BAD_RECEIPT_ISSUER",
            EconomyError::BadReceiptSignature => "BAD_RECEIPT_SIGNATURE",
            EconomyError::UnsupportedAction => "UNSUPPORTED_ACTION",
            EconomyError::MotionDenied(code) => code,
            EconomyError::ConservationDrift(_) => "CONSERVATION_DRIFT",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EconomyState {
    pub version: u32,
    pub mode: EconomyMode,
    pub manifest: EconomyManifest,
    pub operator_key: Option<String>,
    pub reward_authority: Option<String>,
    pub open_water_cost: i64,
    pub assets: BTreeMap<AssetId, AssetClass>,
    pub groups: BTreeMap<GroupId, GroupState>,
    pub realms: BTreeMap<RealmId, EconomyRealm>,
    pub players: BTreeMap<PlayerId, PlayerState>,
    pub ledger: Ledger,
    pub opening: BTreeMap<GroupId, BTreeMap<AssetId, i64>>,
    pub metrics: Metrics,
    pub orders: BTreeMap<OrderId, Order>,
    pub terminal_orders: BTreeMap<OrderId, TerminalOrder>,
    pub plants: BTreeMap<PlantId, Plant>,
    pub structures: BTreeMap<(RealmId, i32, i32), Structure>,
    pub gathered: BTreeSet<GatherId>,
    pub harvest_receipts: BTreeMap<(PlantId, u64), HarvestReceipt>,
    pub used_receipts: BTreeSet<String>,
    pub designs: BTreeMap<String, Recipe>,
}

fn is_hex64(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_hex128(value: &str) -> bool {
    value.len() == 128
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_valid_item_ref(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 64
        && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
        && bytes[0].is_ascii_alphanumeric()
        && bytes[bytes.len() - 1].is_ascii_alphanumeric()
}

fn is_native(asset: &str) -> bool {
    NATIVE_ASSETS.contains(&asset)
}

fn checked_positive_amount(value: i64) -> Result<i64, EconomyError> {
    if value <= 0 {
        return Err(EconomyError::InvalidBill);
    }
    if value > MAX_BALANCE {
        return Err(EconomyError::ArithmeticOverflow);
    }
    Ok(value)
}

fn checked_bound(value: i64) -> Result<i64, EconomyError> {
    if value > MAX_BALANCE || value < -MAX_BALANCE {
        Err(EconomyError::ArithmeticOverflow)
    } else {
        Ok(value)
    }
}

fn valid_text(value: &str, max: usize, optional: bool) -> Result<(), EconomyError> {
    if optional && value.is_empty() {
        return Ok(());
    }
    let ok = !value.trim().is_empty()
        && value.chars().count() <= max
        && value
            .chars()
            .all(|c| c.is_alphanumeric() || " ,.'!?-+&()".contains(c));
    if ok {
        Ok(())
    } else {
        Err(EconomyError::BadText)
    }
}

fn add_metric_i64<K: Ord>(
    map: &mut BTreeMap<K, i64>,
    key: K,
    delta: i64,
) -> Result<(), EconomyError> {
    let entry = map.entry(key).or_insert(0);
    *entry = entry
        .checked_add(delta)
        .ok_or(EconomyError::ArithmeticOverflow)?;
    Ok(())
}

fn add_metric_u64<K: Ord>(map: &mut BTreeMap<K, u64>, key: K) -> Result<(), EconomyError> {
    let entry = map.entry(key).or_insert(0);
    *entry = entry.checked_add(1).ok_or(EconomyError::ArithmeticOverflow)?;
    Ok(())
}

fn builtin_recipe_defs() -> Vec<Recipe> {
    vec![
        Recipe {
            id: "axe".into(),
            group: String::new(),
            bill: vec![("wood".into(), 2), ("stone".into(), 2)],
            output: "axe".into(),
            quantity: 1,
            class: AssetClass::Tool,
            builtin: true,
            name: None,
            style: None,
        },
        Recipe {
            id: "plank".into(),
            group: String::new(),
            bill: vec![("wood".into(), 2)],
            output: "plank".into(),
            quantity: 2,
            class: AssetClass::Crafted,
            builtin: true,
            name: None,
            style: None,
        },
        Recipe {
            id: "cloth".into(),
            group: String::new(),
            bill: vec![("fiber".into(), 2)],
            output: "cloth".into(),
            quantity: 1,
            class: AssetClass::Crafted,
            builtin: true,
            name: None,
            style: None,
        },
        Recipe {
            id: "lantern".into(),
            group: String::new(),
            bill: vec![("crystal".into(), 1), ("wood".into(), 1)],
            output: "lantern".into(),
            quantity: 1,
            class: AssetClass::Crafted,
            builtin: true,
            name: None,
            style: None,
        },
        Recipe {
            id: "bread".into(),
            group: String::new(),
            bill: vec![("grain".into(), 2)],
            output: "bread".into(),
            quantity: 1,
            class: AssetClass::Crafted,
            builtin: true,
            name: None,
            style: None,
        },
        Recipe {
            id: "pick".into(),
            group: String::new(),
            bill: vec![("stone".into(), 3), ("wood".into(), 1)],
            output: "pick".into(),
            quantity: 1,
            class: AssetClass::Tool,
            builtin: true,
            name: None,
            style: None,
        },
    ]
}

pub fn construction_cost(kind: &str) -> Option<Vec<(&'static str, i64)>> {
    Some(match kind {
        "hut" => vec![("plank", 2), ("stone", 2)],
        "hall" => vec![("plank", 3), ("stone", 3), ("cloth", 1)],
        "farm" => vec![("wood", 1), ("seed", 1)],
        "grove" => vec![("seed", 1)],
        "bridge" => vec![("wood", 2)],
        "portal" => vec![("stone", 2), ("crystal", 1)],
        "beacon" => vec![("lantern", 1)],
        "fence" => vec![("wood", 1)],
        "path" => vec![("stone", 1)],
        "mill" => vec![("plank", 2), ("cloth", 1)],
        "tent" => vec![("cloth", 1), ("wood", 1)],
        _ => return None,
    })
}

fn aggregate_iter<'a, I>(bill: I) -> Result<Vec<(AssetId, i64)>, EconomyError>
where
    I: IntoIterator<Item = (&'a str, i64)>,
{
    let mut totals: BTreeMap<AssetId, i64> = BTreeMap::new();
    for (asset, amount) in bill {
        if asset.is_empty() || amount <= 0 {
            return Err(EconomyError::InvalidBill);
        }
        let entry = totals.entry(asset.to_string()).or_insert(0);
        *entry = entry
            .checked_add(amount)
            .ok_or(EconomyError::ArithmeticOverflow)?;
    }
    if totals.is_empty() {
        return Err(EconomyError::InvalidBill);
    }
    if totals.len() > MAX_RECIPE_LINES {
        return Err(EconomyError::BillTooLarge);
    }
    let mut total_units: i64 = 0;
    for amount in totals.values() {
        if *amount > MAX_RECIPE_UNITS {
            return Err(EconomyError::BillTooLarge);
        }
        total_units = total_units
            .checked_add(*amount)
            .ok_or(EconomyError::ArithmeticOverflow)?;
        if total_units > MAX_RECIPE_UNITS {
            return Err(EconomyError::BillTooLarge);
        }
    }
    Ok(totals.into_iter().collect())
}

pub fn aggregate_bill(bill: &[(&str, i64)]) -> Result<Vec<(AssetId, i64)>, EconomyError> {
    aggregate_iter(bill.iter().map(|(a, n)| (*a, *n)))
}

pub fn construction_bill(kind: &str) -> Result<Vec<(AssetId, i64)>, EconomyError> {
    let cost = construction_cost(kind).ok_or(EconomyError::UnknownBuilding)?;
    aggregate_iter(cost.into_iter())
}

pub fn operator_tick_body(operator: &str, index: u64) -> String {
    canonical_value_string(&json!(["freeworld-operator-tick", 1, operator, index]))
        .unwrap_or_default()
}

pub fn source_receipt_body(receipt: &SourceReceipt) -> String {
    canonical_value_string(&json!([
        "freeworld-source-receipt",
        1,
        receipt.source.as_str(),
        receipt.receipt_id,
        receipt.group,
        receipt.realm,
        receipt.actor,
        receipt.asset,
        receipt.amount
    ]))
    .unwrap_or_default()
}

pub fn verify_ed25519(public_key_hex: &str, message: &str, signature_hex: &str) -> bool {
    if !is_hex64(public_key_hex) || !is_hex128(signature_hex) {
        return false;
    }
    let mut pk = [0u8; 32];
    if hex::decode_to_slice(public_key_hex, &mut pk).is_err() {
        return false;
    }
    let mut sig = [0u8; 64];
    if hex::decode_to_slice(signature_hex, &mut sig).is_err() {
        return false;
    }
    let key = match VerifyingKey::from_bytes(&pk) {
        Ok(key) => key,
        Err(_) => return false,
    };
    key.verify_strict(message.as_bytes(), &Signature::from_bytes(&sig))
        .is_ok()
}

pub fn verifying_key_hex(key: &SigningKey) -> String {
    hex::encode(key.verifying_key().to_bytes())
}

pub fn sign_operator_tick(key: &SigningKey, operator: &str, index: u64) -> OperatorTick {
    let body = operator_tick_body(operator, index);
    let signature = key.sign(body.as_bytes());
    OperatorTick {
        operator: operator.to_string(),
        index,
        signature: hex::encode(signature.to_bytes()),
    }
}

pub fn sign_source_receipt(key: &SigningKey, mut receipt: SourceReceipt) -> SourceReceipt {
    receipt.issuer = verifying_key_hex(key);
    let body = source_receipt_body(&receipt);
    let signature = key.sign(body.as_bytes());
    receipt.signature = hex::encode(signature.to_bytes());
    receipt
}

impl EconomyState {
    pub fn new(profile: &Profile, p05_enabled: bool) -> Result<Self, EconomyError> {
        let manifest = EconomyManifest::default_atlas(profile);
        Self::with_manifest(profile, p05_enabled, manifest)
    }

    pub fn with_manifest(
        profile: &Profile,
        p05_enabled: bool,
        manifest: EconomyManifest,
    ) -> Result<Self, EconomyError> {
        profile.validate().map_err(|_| EconomyError::BadProfile)?;
        validate_manifest(&manifest)?;
        let mode = match profile.profile_type {
            ProfileType::Open => EconomyMode::Open,
            ProfileType::Stewarded => EconomyMode::Stewarded { p05_enabled },
        };
        let mut assets = BTreeMap::new();
        for (id, class) in BUILTIN_ASSETS.iter() {
            assets.insert((*id).to_string(), *class);
        }
        let mut state = Self {
            version: 1,
            mode,
            manifest: manifest.clone(),
            operator_key: None,
            reward_authority: None,
            open_water_cost: 0,
            assets,
            groups: BTreeMap::new(),
            realms: BTreeMap::new(),
            players: BTreeMap::new(),
            ledger: Ledger::default(),
            opening: BTreeMap::new(),
            metrics: Metrics::default(),
            orders: BTreeMap::new(),
            terminal_orders: BTreeMap::new(),
            plants: BTreeMap::new(),
            structures: BTreeMap::new(),
            gathered: BTreeSet::new(),
            harvest_receipts: BTreeMap::new(),
            used_receipts: BTreeSet::new(),
            designs: BTreeMap::new(),
        };
        for (realm_id, entry) in &manifest.authored_realms {
            state.add_group(&entry.group);
            state.realms.insert(
                realm_id.clone(),
                EconomyRealm {
                    id: realm_id.clone(),
                    name: entry.name.clone(),
                    group: entry.group.clone(),
                    authored: true,
                    owner: String::new(),
                    seed: entry.seed,
                    yield_rate: entry.yield_rate,
                    grow: entry.grow,
                    commons: entry.commons,
                    generation: 0,
                },
            );
        }
        Ok(state)
    }

    pub fn set_operator_key(&mut self, key: &str) -> Result<(), EconomyError> {
        if !is_hex64(key) {
            return Err(EconomyError::BadKey);
        }
        self.operator_key = Some(key.to_string());
        Ok(())
    }

    pub fn set_reward_authority(&mut self, key: &str) -> Result<(), EconomyError> {
        if !is_hex64(key) {
            return Err(EconomyError::BadKey);
        }
        self.reward_authority = Some(key.to_string());
        Ok(())
    }

    fn add_group(&mut self, group: &str) {
        if self.groups.contains_key(group) {
            return;
        }
        let mut assets = BTreeMap::new();
        for (id, _) in BUILTIN_ASSETS.iter() {
            assets.insert((*id).to_string(), true);
        }
        let mut recipes = BTreeMap::new();
        for mut recipe in builtin_recipe_defs() {
            recipe.group = group.to_string();
            recipes.insert(recipe.id.clone(), recipe);
        }
        self.groups.insert(
            group.to_string(),
            GroupState {
                assets,
                recipes,
                projects: BTreeSet::new(),
            },
        );
        self.ledger.balances.entry(group.to_string()).or_default();
        self.opening.entry(group.to_string()).or_default();
    }

    pub fn ensure_player(&mut self, actor: &str, realm: &str) {
        self.players.entry(actor.to_string()).or_insert_with(|| PlayerState {
            realm: realm.to_string(),
        });
    }

    pub fn player_realm(&self, actor: &str) -> RealmId {
        self.players
            .get(actor)
            .map(|p| p.realm.clone())
            .unwrap_or_else(|| "haven".to_string())
    }

    pub fn active_group(&self, actor: &str) -> Result<GroupId, EconomyError> {
        let realm = self.player_realm(actor);
        self.realms
            .get(&realm)
            .map(|r| r.group.clone())
            .ok_or(EconomyError::UnknownRealm)
    }

    pub fn account_balance(&self, group: &str, account: &Account, asset: &str) -> i64 {
        self.ledger
            .balances
            .get(group)
            .and_then(|m| m.get(account))
            .and_then(|b| b.get(asset))
            .copied()
            .unwrap_or(0)
    }

    fn asset_known(&self, group: &str, asset: &str) -> bool {
        self.groups
            .get(group)
            .map(|g| g.assets.contains_key(asset))
            .unwrap_or(false)
    }

    fn active_realm_of(&self, actor: &str, realm_id: &str) -> Result<EconomyRealm, EconomyError> {
        let realm = self
            .realms
            .get(realm_id)
            .cloned()
            .ok_or(EconomyError::UnknownRealm)?;
        if self.player_realm(actor) != realm_id {
            return Err(EconomyError::WrongRealm);
        }
        Ok(realm)
    }

    fn post_batch(&mut self, group: &str, txs: &[Transaction]) -> Result<(), EconomyError> {
        if !self.groups.contains_key(group) {
            return Err(EconomyError::UnknownGroup);
        }
        if txs.is_empty() {
            return Err(EconomyError::EmptyTransaction);
        }
        let mut preview: BTreeMap<(Account, AssetId), i64> = BTreeMap::new();
        for tx in txs {
            let mut sums: BTreeMap<AssetId, i64> = BTreeMap::new();
            for posting in &tx.postings {
                if posting.delta == 0 {
                    return Err(EconomyError::BadAmount);
                }
                if matches!(posting.account, Account::Source(_)) && posting.delta > 0 {
                    return Err(EconomyError::BadSourceSign);
                }
                if matches!(posting.account, Account::Sink(_)) && posting.delta < 0 {
                    return Err(EconomyError::BadSinkSign);
                }
                if !self.asset_known(group, &posting.asset) {
                    return Err(EconomyError::UnknownAsset);
                }
                let sum = sums.get(&posting.asset).copied().unwrap_or(0);
                let next_sum = sum
                    .checked_add(posting.delta)
                    .ok_or(EconomyError::ArithmeticOverflow)?;
                sums.insert(posting.asset.clone(), next_sum);
                let key = (posting.account.clone(), posting.asset.clone());
                let base = preview.get(&key).copied().unwrap_or_else(|| {
                    self.account_balance(group, &posting.account, &posting.asset)
                });
                let next = base
                    .checked_add(posting.delta)
                    .ok_or(EconomyError::ArithmeticOverflow)?;
                let next = checked_bound(next)?;
                if posting.account.is_internal() && next < 0 {
                    return Err(EconomyError::InsufficientBalance);
                }
                preview.insert(key, next);
            }
            for sum in sums.values() {
                if *sum != 0 {
                    return Err(EconomyError::UnbalancedTransaction);
                }
            }
        }
        // Commit preview atomically.
        {
            let group_balances = self
                .ledger
                .balances
                .entry(group.to_string())
                .or_default();
            let mut empty_accounts = Vec::new();
            for ((account, asset), value) in preview {
                if value == 0 {
                    if let Some(bag) = group_balances.get_mut(&account) {
                        bag.remove(&asset);
                        if bag.is_empty() {
                            empty_accounts.push(account);
                        }
                    }
                } else {
                    group_balances
                        .entry(account)
                        .or_default()
                        .insert(asset, value);
                }
            }
            for account in empty_accounts {
                group_balances.remove(&account);
            }
        }
        // Update metrics from the committed transactions.
        for tx in txs {
            add_metric_u64(
                &mut self.metrics.category_ops,
                (group.to_string(), tx.category),
            )?;
            let mut internal_moved: BTreeMap<AssetId, i64> = BTreeMap::new();
            for posting in &tx.postings {
                match &posting.account {
                    Account::Source(kind) => {
                        let minted = posting
                            .delta
                            .checked_neg()
                            .ok_or(EconomyError::ArithmeticOverflow)?;
                        add_metric_i64(
                            &mut self.metrics.source,
                            (group.to_string(), posting.asset.clone(), *kind),
                            minted,
                        )?;
                        add_metric_i64(
                            &mut self.metrics.category_mints,
                            (group.to_string(), posting.asset.clone(), tx.category),
                            minted,
                        )?;
                    }
                    Account::Sink(kind) => {
                        add_metric_i64(
                            &mut self.metrics.sink,
                            (group.to_string(), posting.asset.clone(), *kind),
                            posting.delta,
                        )?;
                        add_metric_i64(
                            &mut self.metrics.category_burns,
                            (group.to_string(), posting.asset.clone(), tx.category),
                            posting.delta,
                        )?;
                    }
                    _ if posting.delta > 0 => {
                        let e = internal_moved.entry(posting.asset.clone()).or_insert(0);
                        *e = e
                            .checked_add(posting.delta)
                            .ok_or(EconomyError::ArithmeticOverflow)?;
                    }
                    _ => {}
                }
            }
            for (asset, moved) in internal_moved {
                add_metric_i64(
                    &mut self.metrics.category_internal,
                    (group.to_string(), asset.clone(), tx.category),
                    moved,
                )?;
                if tx.category == Category::Cancellation {
                    add_metric_i64(
                        &mut self.metrics.cancellation_refunds,
                        (group.to_string(), asset),
                        moved,
                    )?;
                }
            }
        }
        Ok(())
    }

    pub fn mint_genesis(
        &mut self,
        actor: &str,
        asset: &str,
        amount: i64,
    ) -> Result<(), EconomyError> {
        checked_positive_amount(amount)?;
        let group = self.active_group(actor)?;
        if !self.asset_known(&group, asset) {
            return Err(EconomyError::UnknownAsset);
        }
        self.post_batch(
            &group,
            &[Transaction {
                category: Category::Genesis,
                postings: vec![
                    Posting {
                        account: Account::Source(SourceKind::Genesis),
                        asset: asset.to_string(),
                        delta: -amount,
                    },
                    Posting {
                        account: Account::Player(actor.to_string()),
                        asset: asset.to_string(),
                        delta: amount,
                    },
                ],
            }],
        )
    }

    pub fn visible_inventory(&self, actor: &str) -> BTreeMap<AssetId, i64> {
        let mut out = BTreeMap::new();
        if let Ok(group) = self.active_group(actor) {
            if let Some(bag) = self
                .ledger
                .balances
                .get(&group)
                .and_then(|m| m.get(&Account::Player(actor.to_string())))
            {
                for (asset, amount) in bag {
                    if *amount > 0 {
                        out.insert(asset.clone(), *amount);
                    }
                }
            }
        }
        out
    }

    pub fn parked_inventory(&self, actor: &str) -> BTreeMap<GroupId, BTreeMap<AssetId, i64>> {
        let active = self.active_group(actor).unwrap_or_default();
        let mut out = BTreeMap::new();
        for group in self.groups.keys() {
            if *group == active {
                continue;
            }
            let mut bag = BTreeMap::new();
            if let Some(accounts) = self.ledger.balances.get(group) {
                if let Some(player) = accounts.get(&Account::Player(actor.to_string())) {
                    for (asset, amount) in player {
                        if *amount > 0 {
                            bag.insert(asset.clone(), *amount);
                        }
                    }
                }
            }
            if !bag.is_empty() {
                out.insert(group.clone(), bag);
            }
        }
        out
    }

    pub fn group_internal_supply(&self, group: &str) -> Result<BTreeMap<AssetId, i64>, EconomyError> {
        if !self.groups.contains_key(group) {
            return Err(EconomyError::UnknownGroup);
        }
        let mut out: BTreeMap<AssetId, i64> = BTreeMap::new();
        if let Some(accounts) = self.ledger.balances.get(group) {
            for (account, bag) in accounts {
                if !account.is_internal() {
                    continue;
                }
                for (asset, amount) in bag {
                    let e = out.entry(asset.clone()).or_insert(0);
                    *e = e
                        .checked_add(*amount)
                        .ok_or(EconomyError::ArithmeticOverflow)?;
                }
            }
        }
        Ok(out)
    }

    pub fn create_realm(
        &mut self,
        event_id: &str,
        owner: &str,
        name: &str,
        seed: u32,
        yield_rate: u8,
        grow: u8,
        commons: bool,
    ) -> Result<EconomyRealm, EconomyError> {
        if !is_hex64(event_id) {
            return Err(EconomyError::BadEventId);
        }
        if self.realms.contains_key(event_id) || self.manifest.authored_realms.contains_key(event_id)
        {
            return Err(EconomyError::RealmExists);
        }
        valid_text(name, 28, false)?;
        if !(1..=4).contains(&yield_rate) {
            return Err(EconomyError::BadYield);
        }
        if !(1..=6).contains(&grow) {
            return Err(EconomyError::BadGrow);
        }
        let group = format!("realm:{}", event_id);
        self.add_group(&group);
        let realm = EconomyRealm {
            id: event_id.to_string(),
            name: name.to_string(),
            group,
            authored: false,
            owner: owner.to_string(),
            seed,
            yield_rate,
            grow,
            commons,
            generation: 0,
        };
        self.realms.insert(event_id.to_string(), realm.clone());
        Ok(realm)
    }

    pub fn travel(&mut self, actor: &str, destination: &str) -> Result<TravelView, EconomyError> {
        let realm = self
            .realms
            .get(destination)
            .cloned()
            .ok_or(EconomyError::UnknownRealm)?;
        self.ensure_player(actor, "haven");
        let from_realm = self.player_realm(actor);
        let from_group = self
            .realms
            .get(&from_realm)
            .map(|r| r.group.clone())
            .ok_or(EconomyError::UnknownRealm)?;
        self.players
            .get_mut(actor)
            .ok_or(EconomyError::UnknownRealm)?
            .realm = destination.to_string();
        if from_group != realm.group {
            add_metric_u64(
                &mut self.metrics.category_ops,
                (from_group.clone(), Category::Migration),
            )?;
            add_metric_u64(
                &mut self.metrics.category_ops,
                (realm.group.clone(), Category::Migration),
            )?;
        }
        Ok(TravelView {
            from_realm,
            to_realm: destination.to_string(),
            from_group: from_group.clone(),
            to_group: realm.group.clone(),
            cross_group: from_group != realm.group,
            active_bag: self.visible_inventory(actor),
            parked: self.parked_inventory(actor),
        })
    }

    pub fn return_home(&mut self, actor: &str) -> Result<TravelView, EconomyError> {
        self.ensure_player(actor, "haven");
        if self.player_realm(actor) == "haven" {
            return Err(EconomyError::AlreadyHome);
        }
        self.travel(actor, "haven")
    }

    pub fn record_disconnect(
        &mut self,
        actor: &str,
    ) -> Result<BTreeMap<GroupId, BTreeMap<AssetId, i64>>, EconomyError> {
        let group = self.active_group(actor)?;
        add_metric_u64(
            &mut self.metrics.category_ops,
            (group, Category::Disconnect),
        )?;
        Ok(self.parked_inventory(actor))
    }

    pub fn gather(
        &mut self,
        actor: &str,
        realm_id: &str,
        x: i32,
        z: i32,
        expected_generation: u64,
    ) -> Result<GatherResult, EconomyError> {
        if x < -R || x > R || z < -R || z > R {
            return Err(EconomyError::OutsideMap);
        }
        let realm = self.active_realm_of(actor, realm_id)?;
        if expected_generation != realm.generation {
            return Err(EconomyError::StaleGeneration);
        }
        let gather_id = GatherId {
            realm: realm_id.to_string(),
            x,
            z,
            generation: realm.generation,
        };
        if self.gathered.contains(&gather_id) {
            return Err(EconomyError::AlreadyGathered);
        }
        if self
            .structures
            .contains_key(&(realm_id.to_string(), x, z))
        {
            return Err(EconomyError::TileOccupied);
        }
        let (_, res) = tile(realm.seed, x, z);
        let (asset, base, tool): (&str, i64, &str) = match res {
            1 | 5 => ("wood", 3, "axe"),
            2 => ("stone", 3, "pick"),
            3 => ("fiber", 2, ""),
            4 => ("crystal", 1, "pick"),
            _ => return Err(EconomyError::NoResource),
        };
        let group = realm.group.clone();
        let has_tool = !tool.is_empty()
            && self.account_balance(&group, &Account::Player(actor.to_string()), tool) > 0;
        let bonus = if has_tool { 2i64 } else { 0i64 };
        let base_amount = base
            .checked_add(bonus)
            .ok_or(EconomyError::ArithmeticOverflow)?;
        let amount = base_amount
            .checked_mul(realm.yield_rate as i64)
            .ok_or(EconomyError::ArithmeticOverflow)?;
        checked_bound(amount)?;
        let has_seed = matches!(res, 1 | 3 | 5);
        let mut postings = vec![
            Posting {
                account: Account::Source(SourceKind::Gather),
                asset: asset.to_string(),
                delta: -amount,
            },
            Posting {
                account: Account::Player(actor.to_string()),
                asset: asset.to_string(),
                delta: amount,
            },
        ];
        if has_seed {
            postings.push(Posting {
                account: Account::Source(SourceKind::Gather),
                asset: "seed".to_string(),
                delta: -FARM_SEED_YIELD,
            });
            postings.push(Posting {
                account: Account::Player(actor.to_string()),
                asset: "seed".to_string(),
                delta: FARM_SEED_YIELD,
            });
        }
        self.post_batch(
            &group,
            &[Transaction {
                category: Category::Gather,
                postings,
            }],
        )?;
        let encoded = gather_id.encode();
        self.gathered.insert(gather_id);
        Ok(GatherResult {
            gather_id: encoded,
            asset: asset.to_string(),
            amount,
            seed: if has_seed { FARM_SEED_YIELD } else { 0 },
            tool_bonus: bonus,
        })
    }

    fn construction_tx(
        &self,
        actor: &str,
        kind: &str,
    ) -> Result<(String, Transaction), EconomyError> {
        let group = self.active_group(actor)?;
        let bill = construction_bill(kind)?;
        let mut postings = Vec::new();
        for (asset, amount) in bill {
            if !self.asset_known(&group, &asset) {
                return Err(EconomyError::UnknownAsset);
            }
            postings.push(Posting {
                account: Account::Player(actor.to_string()),
                asset: asset.clone(),
                delta: -amount,
            });
            postings.push(Posting {
                account: Account::Sink(SinkKind::Construction),
                asset,
                delta: amount,
            });
        }
        Ok((
            group,
            Transaction {
                category: Category::Construction,
                postings,
            },
        ))
    }

    pub fn burn_construction(&mut self, actor: &str, kind: &str) -> Result<(), EconomyError> {
        let (group, tx) = self.construction_tx(actor, kind)?;
        self.post_batch(&group, &[tx])
    }

    fn building_id_in_use(&self, event_id: &str) -> bool {
        self.plants.contains_key(event_id)
            || self.structures.values().any(|s| s.id == event_id)
    }

    pub fn build_plant(
        &mut self,
        event_id: &str,
        actor: &str,
        realm_id: &str,
        x: i32,
        z: i32,
        kind: &str,
    ) -> Result<Plant, EconomyError> {
        if !is_hex64(event_id) {
            return Err(EconomyError::BadEventId);
        }
        if kind != "farm" && kind != "grove" {
            return Err(EconomyError::BadPlant);
        }
        if x < -R || x > R || z < -R || z > R {
            return Err(EconomyError::OutsideMap);
        }
        let realm = self.active_realm_of(actor, realm_id)?;
        if self.building_id_in_use(event_id) {
            return Err(EconomyError::EventIdExists);
        }
        let key = (realm_id.to_string(), x, z);
        if self.structures.contains_key(&key) {
            return Err(EconomyError::TileOccupied);
        }
        let (group, tx) = self.construction_tx(actor, kind)?;
        self.post_batch(&group, &[tx])?;
        let plant = Plant {
            id: event_id.to_string(),
            owner: actor.to_string(),
            realm: realm_id.to_string(),
            group: realm.group.clone(),
            x,
            z,
            kind: kind.to_string(),
            need: realm.grow,
            care_step: 0,
            care_steps: BTreeSet::new(),
            cycle: 1,
            alive: true,
            generation: realm.generation,
            last_tick: None,
        };
        self.plants.insert(event_id.to_string(), plant.clone());
        self.structures.insert(
            key,
            Structure {
                id: event_id.to_string(),
                kind: kind.to_string(),
                owner: actor.to_string(),
                realm: realm_id.to_string(),
                x,
                z,
                plant_id: Some(event_id.to_string()),
            },
        );
        Ok(plant)
    }

    pub fn build_mill(
        &mut self,
        event_id: &str,
        actor: &str,
        realm_id: &str,
        x: i32,
        z: i32,
    ) -> Result<Structure, EconomyError> {
        if !is_hex64(event_id) {
            return Err(EconomyError::BadEventId);
        }
        if x < -R || x > R || z < -R || z > R {
            return Err(EconomyError::OutsideMap);
        }
        let _realm = self.active_realm_of(actor, realm_id)?;
        if self.building_id_in_use(event_id) {
            return Err(EconomyError::EventIdExists);
        }
        let key = (realm_id.to_string(), x, z);
        if self.structures.contains_key(&key) {
            return Err(EconomyError::TileOccupied);
        }
        let (group, tx) = self.construction_tx(actor, "mill")?;
        self.post_batch(&group, &[tx])?;
        let structure = Structure {
            id: event_id.to_string(),
            kind: "mill".to_string(),
            owner: actor.to_string(),
            realm: realm_id.to_string(),
            x,
            z,
            plant_id: None,
        };
        self.structures.insert(key, structure.clone());
        Ok(structure)
    }

    pub fn remove_structure(
        &mut self,
        actor: &str,
        realm_id: &str,
        x: i32,
        z: i32,
    ) -> Result<Structure, EconomyError> {
        let _realm = self.active_realm_of(actor, realm_id)?;
        let key = (realm_id.to_string(), x, z);
        let structure = self
            .structures
            .get(&key)
            .cloned()
            .ok_or(EconomyError::UnknownBuilding)?;
        if structure.owner != actor {
            return Err(EconomyError::NotOwner);
        }
        if let Some(plant_id) = &structure.plant_id {
            if let Some(plant) = self.plants.get_mut(plant_id) {
                plant.alive = false;
            }
        }
        self.structures.remove(&key);
        Ok(structure)
    }

    pub fn advance_generation(&mut self, realm_id: &str) -> Result<u64, EconomyError> {
        let realm = self
            .realms
            .get_mut(realm_id)
            .ok_or(EconomyError::UnknownRealm)?;
        realm.generation = realm
            .generation
            .checked_add(1)
            .ok_or(EconomyError::ArithmeticOverflow)?;
        Ok(realm.generation)
    }

    pub fn plant_at(&self, realm_id: &str, x: i32, z: i32) -> Option<Plant> {
        let structure = self
            .structures
            .get(&(realm_id.to_string(), x, z))?;
        let plant_id = structure.plant_id.as_ref()?;
        let plant = self.plants.get(plant_id)?;
        if plant.alive {
            Some(plant.clone())
        } else {
            None
        }
    }

    pub fn verify_operator_tick(&self, tick: &OperatorTick) -> Result<u64, EconomyError> {
        match self.mode {
            EconomyMode::Open => return Err(EconomyError::StewardedUnsupported),
            EconomyMode::Stewarded { p05_enabled: false } => {
                return Err(EconomyError::StewardedUnsupported)
            }
            EconomyMode::Stewarded { p05_enabled: true } => {}
        }
        if !is_hex64(&tick.operator) {
            return Err(EconomyError::InvalidTick);
        }
        let key = self
            .operator_key
            .as_deref()
            .ok_or(EconomyError::InvalidTick)?;
        if tick.operator != key {
            return Err(EconomyError::InvalidTick);
        }
        if !verify_ed25519(
            &tick.operator,
            &operator_tick_body(&tick.operator, tick.index),
            &tick.signature,
        ) {
            return Err(EconomyError::BadTickSignature);
        }
        Ok(tick.index)
    }

    fn check_farm_tick(
        &self,
        plant: &Plant,
        tick: Option<&OperatorTick>,
    ) -> Result<Option<u64>, EconomyError> {
        match self.mode {
            EconomyMode::Open => Ok(None),
            EconomyMode::Stewarded { p05_enabled } => {
                if !p05_enabled {
                    return Err(EconomyError::StewardedUnsupported);
                }
                let tick = tick.ok_or(EconomyError::InvalidTick)?;
                let index = self.verify_operator_tick(tick)?;
                if let Some(last) = plant.last_tick {
                    let min_next = last
                        .checked_add(STEWARDED_FARM_COOLDOWN_TICKS)
                        .ok_or(EconomyError::ArithmeticOverflow)?;
                    if index < min_next {
                        return Err(EconomyError::Cooldown);
                    }
                }
                Ok(Some(index))
            }
        }
    }

    fn active_plant(
        &self,
        actor: &str,
        plant_id: &str,
    ) -> Result<(Plant, EconomyRealm), EconomyError> {
        let plant = self
            .plants
            .get(plant_id)
            .cloned()
            .ok_or(EconomyError::UnknownPlant)?;
        if !plant.alive {
            return Err(EconomyError::PlantDestroyed);
        }
        if plant.owner != actor {
            return Err(EconomyError::NotOwner);
        }
        let realm = self.active_realm_of(actor, &plant.realm)?;
        if plant.generation != realm.generation {
            return Err(EconomyError::StaleGeneration);
        }
        if plant.group != realm.group {
            return Err(EconomyError::WrongGroup);
        }
        Ok((plant, realm))
    }

    pub fn tend(
        &mut self,
        actor: &str,
        plant_id: &str,
        tick: Option<&OperatorTick>,
    ) -> Result<Plant, EconomyError> {
        let (plant, _realm) = self.active_plant(actor, plant_id)?;
        let tick_index = self.check_farm_tick(&plant, tick)?;
        if plant.care_step >= plant.need {
            return Err(EconomyError::AlreadyReady);
        }
        let mut txs = Vec::new();
        if matches!(self.mode, EconomyMode::Open) && self.open_water_cost > 0 {
            checked_positive_amount(self.open_water_cost)?;
            if !self.asset_known(&plant.group, "water") {
                return Err(EconomyError::UnknownAsset);
            }
            txs.push(Transaction {
                category: Category::FarmInput,
                postings: vec![
                    Posting {
                        account: Account::Player(actor.to_string()),
                        asset: "water".to_string(),
                        delta: -self.open_water_cost,
                    },
                    Posting {
                        account: Account::Sink(SinkKind::FarmWater),
                        asset: "water".to_string(),
                        delta: self.open_water_cost,
                    },
                ],
            });
        }
        if !txs.is_empty() {
            self.post_batch(&plant.group, &txs)?;
        }
        let plant_mut = self
            .plants
            .get_mut(plant_id)
            .ok_or(EconomyError::UnknownPlant)?;
        let next_step = plant_mut
            .care_step
            .checked_add(1)
            .ok_or(EconomyError::ArithmeticOverflow)?;
        plant_mut.care_step = next_step;
        plant_mut.care_steps.insert(next_step);
        if tick_index.is_some() {
            plant_mut.last_tick = tick_index;
        }
        Ok(plant_mut.clone())
    }

    pub fn reap(
        &mut self,
        actor: &str,
        plant_id: &str,
        expected_cycle: u64,
        tick: Option<&OperatorTick>,
    ) -> Result<HarvestReceipt, EconomyError> {
        let (plant, realm) = self.active_plant(actor, plant_id)?;
        let receipt_key = (plant_id.to_string(), expected_cycle);
        if self.harvest_receipts.contains_key(&receipt_key) {
            return Err(EconomyError::AlreadyHarvested);
        }
        if plant.cycle != expected_cycle {
            return Err(EconomyError::StaleCycle);
        }
        let tick_index = self.check_farm_tick(&plant, tick)?;
        if plant.care_step < plant.need {
            return Err(EconomyError::NotReady);
        }
        let crop = if plant.kind == "grove" { "wood" } else { "grain" };
        let base_yield = FARM_BASE_YIELD
            .checked_mul(realm.yield_rate as i64)
            .ok_or(EconomyError::ArithmeticOverflow)?;
        checked_bound(base_yield)?;
        let mut mill_bonus = 0i64;
        for structure in self.structures.values() {
            if structure.kind == "mill"
                && structure.realm == plant.realm
                && (structure.x - plant.x).abs() <= MILL_RADIUS
                && (structure.z - plant.z).abs() <= MILL_RADIUS
            {
                mill_bonus = FARM_MILL_BONUS;
                break;
            }
        }
        let mut txs = vec![Transaction {
            category: Category::FarmYield,
            postings: vec![
                Posting {
                    account: Account::Source(SourceKind::FarmYield),
                    asset: crop.to_string(),
                    delta: -base_yield,
                },
                Posting {
                    account: Account::Player(actor.to_string()),
                    asset: crop.to_string(),
                    delta: base_yield,
                },
                Posting {
                    account: Account::Source(SourceKind::FarmYield),
                    asset: "seed".to_string(),
                    delta: -FARM_SEED_YIELD,
                },
                Posting {
                    account: Account::Player(actor.to_string()),
                    asset: "seed".to_string(),
                    delta: FARM_SEED_YIELD,
                },
            ],
        }];
        if mill_bonus > 0 {
            txs.push(Transaction {
                category: Category::MillBonus,
                postings: vec![
                    Posting {
                        account: Account::Source(SourceKind::MillBonus),
                        asset: crop.to_string(),
                        delta: -mill_bonus,
                    },
                    Posting {
                        account: Account::Player(actor.to_string()),
                        asset: crop.to_string(),
                        delta: mill_bonus,
                    },
                ],
            });
        }
        self.post_batch(&plant.group, &txs)?;
        let receipt = HarvestReceipt {
            plant_id: plant_id.to_string(),
            cycle: expected_cycle,
            owner: actor.to_string(),
            realm: plant.realm.clone(),
            group: plant.group.clone(),
            crop: crop.to_string(),
            base: base_yield,
            seed: FARM_SEED_YIELD,
            mill_bonus,
            tick: tick_index,
        };
        self.harvest_receipts.insert(receipt_key, receipt.clone());
        let plant_mut = self
            .plants
            .get_mut(plant_id)
            .ok_or(EconomyError::UnknownPlant)?;
        plant_mut.cycle = plant_mut
            .cycle
            .checked_add(1)
            .ok_or(EconomyError::ArithmeticOverflow)?;
        plant_mut.care_step = 0;
        plant_mut.care_steps.clear();
        if tick_index.is_some() {
            plant_mut.last_tick = tick_index;
        }
        Ok(receipt)
    }

    pub fn register_recipe(
        &mut self,
        group: &str,
        recipe_id: &str,
        bill: &[(&str, i64)],
        output: &str,
        quantity: u32,
    ) -> Result<Recipe, EconomyError> {
        if !self.groups.contains_key(group) {
            return Err(EconomyError::UnknownGroup);
        }
        if !is_valid_item_ref(recipe_id) {
            return Err(EconomyError::BadRecipeId);
        }
        {
            let g = self.groups.get(group).ok_or(EconomyError::UnknownGroup)?;
            if g.recipes.contains_key(recipe_id) {
                return Err(EconomyError::RecipeExists);
            }
        }
        if !is_valid_item_ref(output) {
            return Err(EconomyError::BadOutput);
        }
        if is_native(output) {
            return Err(EconomyError::NativeOutputForbidden);
        }
        if self.assets.contains_key(output)
            || self
                .groups
                .get(group)
                .map(|g| g.recipes.contains_key(output))
                .unwrap_or(false)
        {
            return Err(EconomyError::DuplicateOutput);
        }
        let aggregated = aggregate_bill(bill)?;
        for (asset, _) in &aggregated {
            if !self.asset_known(group, asset) {
                return Err(EconomyError::UnknownAsset);
            }
        }
        if quantity == 0 || i64::from(quantity) > MAX_RECIPE_UNITS {
            return Err(EconomyError::BadQuantity);
        }
        self.assets.insert(output.to_string(), AssetClass::Crafted);
        let group_state = self
            .groups
            .get_mut(group)
            .ok_or(EconomyError::UnknownGroup)?;
        group_state.assets.insert(output.to_string(), true);
        let recipe = Recipe {
            id: recipe_id.to_string(),
            group: group.to_string(),
            bill: aggregated,
            output: output.to_string(),
            quantity: i64::from(quantity),
            class: AssetClass::Crafted,
            builtin: false,
            name: None,
            style: None,
        };
        group_state.recipes.insert(recipe_id.to_string(), recipe.clone());
        Ok(recipe)
    }

    pub fn register_design(
        &mut self,
        event_id: &str,
        actor: &str,
        name: &str,
        style: u8,
        material: &str,
        amount: u8,
    ) -> Result<Recipe, EconomyError> {
        if !is_hex64(event_id) {
            return Err(EconomyError::BadEventId);
        }
        if self.assets.contains_key(event_id) {
            return Err(EconomyError::DuplicateOutput);
        }
        let group = self.active_group(actor)?;
        if self
            .groups
            .get(&group)
            .map(|g| g.recipes.contains_key(event_id))
            .unwrap_or(false)
        {
            return Err(EconomyError::RecipeExists);
        }
        valid_text(name, MAX_DESIGN_NAME_CHARS, false)?;
        if style >= 6 {
            return Err(EconomyError::BadStyle);
        }
        let materials = [
            "wood", "stone", "crystal", "grain", "cloth", "bread", "plank", "fiber",
        ];
        if !materials.contains(&material) {
            return Err(EconomyError::BadMaterial);
        }
        if !self.asset_known(&group, material) {
            return Err(EconomyError::UnknownAsset);
        }
        if amount == 0 || amount > MAX_DESIGN_AMOUNT {
            return Err(EconomyError::BadAmount);
        }
        self.assets.insert(event_id.to_string(), AssetClass::Design);
        let group_state = self
            .groups
            .get_mut(&group)
            .ok_or(EconomyError::UnknownGroup)?;
        group_state.assets.insert(event_id.to_string(), true);
        let recipe = Recipe {
            id: event_id.to_string(),
            group: group.clone(),
            bill: vec![(material.to_string(), i64::from(amount))],
            output: event_id.to_string(),
            quantity: 1,
            class: AssetClass::Design,
            builtin: false,
            name: Some(name.to_string()),
            style: Some(style),
        };
        group_state.recipes.insert(event_id.to_string(), recipe.clone());
        self.designs.insert(event_id.to_string(), recipe.clone());
        Ok(recipe)
    }

    pub fn craft(&mut self, actor: &str, recipe_id: &str) -> Result<CraftResult, EconomyError> {
        let group = self.active_group(actor)?;
        let recipe = self
            .groups
            .get(&group)
            .and_then(|g| g.recipes.get(recipe_id))
            .cloned()
            .ok_or(EconomyError::UnknownRecipe)?;
        let bill = aggregate_iter(recipe.bill.iter().map(|(a, n)| (a.as_str(), *n)))?;
        let mut postings = Vec::new();
        for (asset, amount) in bill {
            if !self.asset_known(&group, &asset) {
                return Err(EconomyError::UnknownAsset);
            }
            postings.push(Posting {
                account: Account::Player(actor.to_string()),
                asset: asset.clone(),
                delta: -amount,
            });
            postings.push(Posting {
                account: Account::Sink(SinkKind::CraftInput),
                asset,
                delta: amount,
            });
        }
        if !self.asset_known(&group, &recipe.output) {
            return Err(EconomyError::UnknownAsset);
        }
        checked_positive_amount(recipe.quantity)?;
        postings.push(Posting {
            account: Account::Source(SourceKind::CraftOutput),
            asset: recipe.output.clone(),
            delta: -recipe.quantity,
        });
        postings.push(Posting {
            account: Account::Player(actor.to_string()),
            asset: recipe.output.clone(),
            delta: recipe.quantity,
        });
        self.post_batch(
            &group,
            &[Transaction {
                category: Category::Craft,
                postings,
            }],
        )?;
        Ok(CraftResult {
            recipe: recipe_id.to_string(),
            output: recipe.output,
            quantity: recipe.quantity,
        })
    }

    fn offer_with_kind(
        &mut self,
        event_id: &str,
        actor: &str,
        give: &str,
        n: u32,
        want: &str,
        count: u32,
        title: &str,
        kind: OrderKind,
    ) -> Result<Order, EconomyError> {
        if !is_hex64(event_id) {
            return Err(EconomyError::BadEventId);
        }
        if self.orders.contains_key(event_id) || self.terminal_orders.contains_key(event_id) {
            return Err(EconomyError::OrderIdExists);
        }
        let realm_id = self.player_realm(actor);
        let realm = self
            .realms
            .get(&realm_id)
            .cloned()
            .ok_or(EconomyError::UnknownRealm)?;
        let group = realm.group;
        if n == 0 || n > MAX_ORDER_QTY || count == 0 || count > MAX_ORDER_QTY {
            return Err(EconomyError::BadQuantity);
        }
        if give == want {
            return Err(EconomyError::SameGoods);
        }
        if !self.asset_known(&group, give) || !self.asset_known(&group, want) {
            return Err(EconomyError::UnknownAsset);
        }
        if !title.is_empty() {
            valid_text(title, MAX_TITLE_CHARS, true)?;
        }
        self.post_batch(
            &group,
            &[Transaction {
                category: Category::Trade,
                postings: vec![
                    Posting {
                        account: Account::Player(actor.to_string()),
                        asset: give.to_string(),
                        delta: -i64::from(n),
                    },
                    Posting {
                        account: Account::Escrow(event_id.to_string()),
                        asset: give.to_string(),
                        delta: i64::from(n),
                    },
                ],
            }],
        )?;
        let order = Order {
            id: event_id.to_string(),
            group,
            realm: realm_id,
            seller: actor.to_string(),
            give: give.to_string(),
            n,
            want: want.to_string(),
            count,
            title: title.to_string(),
            kind,
            status: OrderStatus::Open,
            hidden: false,
            buyer: None,
            closed_by: None,
        };
        self.orders.insert(event_id.to_string(), order.clone());
        Ok(order)
    }

    pub fn offer(
        &mut self,
        event_id: &str,
        actor: &str,
        give: &str,
        n: u32,
        want: &str,
        count: u32,
        title: &str,
    ) -> Result<Order, EconomyError> {
        self.offer_with_kind(event_id, actor, give, n, want, count, title, OrderKind::Offer)
    }

    pub fn offer_quest(
        &mut self,
        event_id: &str,
        actor: &str,
        give: &str,
        n: u32,
        want: &str,
        count: u32,
        title: &str,
    ) -> Result<Order, EconomyError> {
        self.offer_with_kind(
            event_id,
            actor,
            give,
            n,
            want,
            count,
            title,
            OrderKind::DeliveryQuest,
        )
    }

    pub fn set_order_hidden(
        &mut self,
        order_id: &str,
        hidden: bool,
    ) -> Result<Order, EconomyError> {
        let order = self
            .orders
            .get_mut(order_id)
            .ok_or(EconomyError::UnknownOrder)?;
        order.hidden = hidden;
        Ok(order.clone())
    }

    fn order_for_actor(&self, actor: &str, order_id: &str) -> Result<Order, EconomyError> {
        let order = self
            .orders
            .get(order_id)
            .cloned()
            .ok_or(EconomyError::UnknownOrder)?;
        if self.terminal_orders.contains_key(order_id) || order.status != OrderStatus::Open {
            return Err(EconomyError::OrderClosed);
        }
        let realm_id = self.player_realm(actor);
        if realm_id != order.realm {
            return Err(EconomyError::WrongRealm);
        }
        let realm = self
            .realms
            .get(&realm_id)
            .ok_or(EconomyError::UnknownRealm)?;
        if realm.group != order.group {
            return Err(EconomyError::WrongGroup);
        }
        Ok(order)
    }

    fn escrow_check(&self, order: &Order) -> Result<(), EconomyError> {
        let account = Account::Escrow(order.id.clone());
        let entries: Vec<(AssetId, i64)> = self
            .ledger
            .balances
            .get(&order.group)
            .and_then(|m| m.get(&account))
            .map(|bag| {
                bag.iter()
                    .filter(|(_, v)| **v != 0)
                    .map(|(a, v)| (a.clone(), *v))
                    .collect()
            })
            .unwrap_or_default();
        if entries.len() != 1
            || entries[0].0 != order.give
            || entries[0].1 != i64::from(order.n)
        {
            return Err(EconomyError::EscrowMismatch);
        }
        Ok(())
    }

    fn refund_order(
        &mut self,
        order: &Order,
        status: OrderStatus,
        category: Category,
    ) -> Result<CancelResult, EconomyError> {
        self.escrow_check(order)?;
        self.post_batch(
            &order.group,
            &[Transaction {
                category,
                postings: vec![
                    Posting {
                        account: Account::Escrow(order.id.clone()),
                        asset: order.give.clone(),
                        delta: -i64::from(order.n),
                    },
                    Posting {
                        account: Account::Player(order.seller.clone()),
                        asset: order.give.clone(),
                        delta: i64::from(order.n),
                    },
                ],
            }],
        )?;
        let order_mut = self
            .orders
            .get_mut(&order.id)
            .ok_or(EconomyError::UnknownOrder)?;
        order_mut.status = status;
        order_mut.closed_by = Some(order.seller.clone());
        self.terminal_orders.insert(
            order.id.clone(),
            TerminalOrder {
                id: order.id.clone(),
                status,
                closed_by: order.seller.clone(),
                buyer: None,
            },
        );
        Ok(CancelResult {
            order: order.id.clone(),
            seller: order.seller.clone(),
            item: order.give.clone(),
            n: order.n,
            status: status.as_str(),
        })
    }

    pub fn cancel(&mut self, actor: &str, order_id: &str) -> Result<CancelResult, EconomyError> {
        let order = self.order_for_actor(actor, order_id)?;
        if order.seller != actor {
            return Err(EconomyError::OnlySeller);
        }
        self.refund_order(&order, OrderStatus::Canceled, Category::Cancellation)
    }

    pub fn expire_order(
        &mut self,
        order_id: &str,
        trigger: ExpiryTrigger,
    ) -> Result<CancelResult, EconomyError> {
        let order = self
            .orders
            .get(order_id)
            .cloned()
            .ok_or(EconomyError::UnknownOrder)?;
        if self.terminal_orders.contains_key(order_id) || order.status != OrderStatus::Open {
            return Err(EconomyError::OrderClosed);
        }
        match trigger {
            ExpiryTrigger::GameTransition { event_id } => {
                if !is_hex64(&event_id) {
                    return Err(EconomyError::BadTrigger);
                }
            }
            ExpiryTrigger::SignedOperatorTick(tick) => {
                self.verify_operator_tick(&tick)?;
            }
        }
        self.refund_order(&order, OrderStatus::Expired, Category::Expiry)
    }

    fn settle_order(
        &mut self,
        actor: &str,
        order_id: &str,
        required_kind: OrderKind,
    ) -> Result<SettlementResult, EconomyError> {
        let order = self.order_for_actor(actor, order_id)?;
        if order.kind != required_kind {
            return Err(EconomyError::WrongOrderKind);
        }
        if order.seller == actor {
            return Err(EconomyError::SelfTrade);
        }
        self.escrow_check(&order)?;
        self.post_batch(
            &order.group,
            &[Transaction {
                category: Category::Trade,
                postings: vec![
                    Posting {
                        account: Account::Player(actor.to_string()),
                        asset: order.want.clone(),
                        delta: -i64::from(order.count),
                    },
                    Posting {
                        account: Account::Player(order.seller.clone()),
                        asset: order.want.clone(),
                        delta: i64::from(order.count),
                    },
                    Posting {
                        account: Account::Escrow(order.id.clone()),
                        asset: order.give.clone(),
                        delta: -i64::from(order.n),
                    },
                    Posting {
                        account: Account::Player(actor.to_string()),
                        asset: order.give.clone(),
                        delta: i64::from(order.n),
                    },
                ],
            }],
        )?;
        let order_mut = self
            .orders
            .get_mut(order_id)
            .ok_or(EconomyError::UnknownOrder)?;
        order_mut.status = OrderStatus::Filled;
        order_mut.buyer = Some(actor.to_string());
        order_mut.closed_by = Some(actor.to_string());
        self.terminal_orders.insert(
            order_id.to_string(),
            TerminalOrder {
                id: order_id.to_string(),
                status: OrderStatus::Filled,
                closed_by: actor.to_string(),
                buyer: Some(actor.to_string()),
            },
        );
        Ok(SettlementResult {
            order: order.id,
            status: OrderStatus::Filled.as_str(),
            buyer: actor.to_string(),
            seller: order.seller,
            paid_asset: order.want,
            paid_amount: order.count,
            received_asset: order.give,
            received_amount: order.n,
        })
    }

    pub fn buy(&mut self, actor: &str, order_id: &str) -> Result<SettlementResult, EconomyError> {
        self.settle_order(actor, order_id, OrderKind::Offer)
    }

    pub fn deliver_quest(
        &mut self,
        actor: &str,
        order_id: &str,
    ) -> Result<SettlementResult, EconomyError> {
        self.settle_order(actor, order_id, OrderKind::DeliveryQuest)
    }

    pub fn grant_source_reward(
        &mut self,
        receipt: &SourceReceipt,
    ) -> Result<RewardGrant, EconomyError> {
        if !is_hex64(&receipt.receipt_id) {
            return Err(EconomyError::BadReceiptId);
        }
        if self.used_receipts.contains(&receipt.receipt_id) {
            return Err(EconomyError::ReceiptReused);
        }
        let authority = self
            .reward_authority
            .clone()
            .ok_or(EconomyError::RewardAuthorityRequired)?;
        if receipt.issuer != authority {
            return Err(EconomyError::BadReceiptIssuer);
        }
        if !verify_ed25519(
            &receipt.issuer,
            &source_receipt_body(receipt),
            &receipt.signature,
        ) {
            return Err(EconomyError::BadReceiptSignature);
        }
        if receipt.amount == 0 || receipt.amount > MAX_BALANCE as u64 {
            return Err(EconomyError::BadAmount);
        }
        let amount = i64::try_from(receipt.amount).map_err(|_| EconomyError::BadAmount)?;
        let realm = self
            .realms
            .get(&receipt.realm)
            .cloned()
            .ok_or(EconomyError::UnknownRealm)?;
        if realm.group != receipt.group {
            return Err(EconomyError::WrongGroup);
        }
        self.ensure_player(&receipt.actor, "haven");
        if self.player_realm(&receipt.actor) != receipt.realm {
            return Err(EconomyError::WrongRealm);
        }
        if !self.asset_known(&receipt.group, &receipt.asset) {
            return Err(EconomyError::UnknownAsset);
        }
        let (source_kind, category) = match receipt.source {
            RewardSource::Loot => (SourceKind::Loot, Category::Loot),
            _ => (SourceKind::Reward, Category::Reward),
        };
        self.post_batch(
            &receipt.group,
            &[Transaction {
                category,
                postings: vec![
                    Posting {
                        account: Account::Source(source_kind),
                        asset: receipt.asset.clone(),
                        delta: -amount,
                    },
                    Posting {
                        account: Account::Player(receipt.actor.clone()),
                        asset: receipt.asset.clone(),
                        delta: amount,
                    },
                ],
            }],
        )?;
        self.used_receipts.insert(receipt.receipt_id.clone());
        Ok(RewardGrant {
            receipt_id: receipt.receipt_id.clone(),
            source: receipt.source,
            group: receipt.group.clone(),
            realm: receipt.realm.clone(),
            actor: receipt.actor.clone(),
            asset: receipt.asset.clone(),
            amount,
        })
    }

    pub fn contribute_community(
        &mut self,
        actor: &str,
        project: &str,
        asset: &str,
        amount: i64,
    ) -> Result<(), EconomyError> {
        checked_positive_amount(amount)?;
        let group = self.active_group(actor)?;
        if !self.asset_known(&group, asset) {
            return Err(EconomyError::UnknownAsset);
        }
        if project.is_empty() {
            return Err(EconomyError::BadProject);
        }
        self.post_batch(
            &group,
            &[Transaction {
                category: Category::Community,
                postings: vec![
                    Posting {
                        account: Account::Player(actor.to_string()),
                        asset: asset.to_string(),
                        delta: -amount,
                    },
                    Posting {
                        account: Account::Project(project.to_string()),
                        asset: asset.to_string(),
                        delta: amount,
                    },
                ],
            }],
        )?;
        if let Some(g) = self.groups.get_mut(&group) {
            g.projects.insert(project.to_string());
        }
        Ok(())
    }

    pub fn burn_community(
        &mut self,
        group: &str,
        project: &str,
        asset: &str,
        amount: i64,
    ) -> Result<(), EconomyError> {
        checked_positive_amount(amount)?;
        if !self.groups.contains_key(group) {
            return Err(EconomyError::UnknownGroup);
        }
        if !self.asset_known(group, asset) {
            return Err(EconomyError::UnknownAsset);
        }
        self.post_batch(
            group,
            &[Transaction {
                category: Category::Community,
                postings: vec![
                    Posting {
                        account: Account::Project(project.to_string()),
                        asset: asset.to_string(),
                        delta: -amount,
                    },
                    Posting {
                        account: Account::Sink(SinkKind::Community),
                        asset: asset.to_string(),
                        delta: amount,
                    },
                ],
            }],
        )
    }

    /// P11 additive helper: cancellation refund from a project account back to
    /// a contributor's player account (conservation-neutral, no mint/burn).
    pub fn refund_community(
        &mut self,
        group: &str,
        project: &str,
        actor: &str,
        asset: &str,
        amount: i64,
    ) -> Result<(), EconomyError> {
        checked_positive_amount(amount)?;
        if !self.groups.contains_key(group) {
            return Err(EconomyError::UnknownGroup);
        }
        if !self.asset_known(group, asset) {
            return Err(EconomyError::UnknownAsset);
        }
        self.post_batch(
            group,
            &[Transaction {
                category: Category::Cancellation,
                postings: vec![
                    Posting {
                        account: Account::Project(project.to_string()),
                        asset: asset.to_string(),
                        delta: -amount,
                    },
                    Posting {
                        account: Account::Player(actor.to_string()),
                        asset: asset.to_string(),
                        delta: amount,
                    },
                ],
            }],
        )
    }

    pub fn begin_audit(&mut self) -> Result<BTreeMap<GroupId, BTreeMap<AssetId, i64>>, EconomyError> {
        let mut opening = BTreeMap::new();
        let groups: Vec<GroupId> = self.groups.keys().cloned().collect();
        for group in groups {
            opening.insert(group.clone(), self.group_internal_supply(&group)?);
        }
        self.opening = opening.clone();
        self.metrics = Metrics::default();
        Ok(opening)
    }

    fn assert_terminal_escrow(&self) -> Result<(), EconomyError> {
        for order in self.orders.values() {
            let account = Account::Escrow(order.id.clone());
            let entries: Vec<(AssetId, i64)> = self
                .ledger
                .balances
                .get(&order.group)
                .and_then(|m| m.get(&account))
                .map(|bag| {
                    bag.iter()
                        .filter(|(_, v)| **v != 0)
                        .map(|(a, v)| (a.clone(), *v))
                        .collect()
                })
                .unwrap_or_default();
            if order.status == OrderStatus::Open {
                if entries.len() != 1
                    || entries[0].0 != order.give
                    || entries[0].1 != i64::from(order.n)
                {
                    return Err(EconomyError::EscrowMismatch);
                }
                if self.terminal_orders.contains_key(&order.id) {
                    return Err(EconomyError::TerminalMarkerInvalid);
                }
            } else {
                if !entries.is_empty() {
                    return Err(EconomyError::EscrowMismatch);
                }
                match self.terminal_orders.get(&order.id) {
                    Some(marker) if marker.status == order.status => {}
                    Some(_) => return Err(EconomyError::TerminalMarkerMissing),
                    None => return Err(EconomyError::TerminalMarkerMissing),
                }
            }
        }
        for id in self.terminal_orders.keys() {
            match self.orders.get(id) {
                Some(order) if order.status != OrderStatus::Open => {}
                _ => return Err(EconomyError::TerminalMarkerInvalid),
            }
        }
        Ok(())
    }

    pub fn balance_report(&self) -> Result<BalanceReport, EconomyError> {
        self.assert_terminal_escrow()?;
        let mut group_ids: BTreeSet<GroupId> = BTreeSet::new();
        group_ids.extend(self.groups.keys().cloned());
        group_ids.extend(self.opening.keys().cloned());
        group_ids.extend(self.ledger.balances.keys().cloned());
        let mut rows = Vec::new();
        for group in group_ids {
            let mut asset_set: BTreeSet<AssetId> = BTreeSet::new();
            if let Some(accounts) = self.ledger.balances.get(&group) {
                for bag in accounts.values() {
                    for (asset, amount) in bag {
                        if *amount != 0 {
                            asset_set.insert(asset.clone());
                        }
                    }
                }
            }
            if let Some(opening) = self.opening.get(&group) {
                for asset in opening.keys() {
                    asset_set.insert(asset.clone());
                }
            }
            for (g, asset, _) in self.metrics.source.keys() {
                if g == &group {
                    asset_set.insert(asset.clone());
                }
            }
            for (g, asset, _) in self.metrics.sink.keys() {
                if g == &group {
                    asset_set.insert(asset.clone());
                }
            }
            for asset in asset_set {
                let mut closing_player = 0i64;
                let mut closing_escrow = 0i64;
                let mut closing_project = 0i64;
                let mut ledger_mint = 0i64;
                let mut ledger_burn = 0i64;
                if let Some(accounts) = self.ledger.balances.get(&group) {
                    for (account, bag) in accounts {
                        let value = bag.get(&asset).copied().unwrap_or(0);
                        match account {
                            Account::Player(_) => closing_player += value,
                            Account::Escrow(_) => closing_escrow += value,
                            Account::Project(_) => closing_project += value,
                            Account::Source(_) => ledger_mint -= value,
                            Account::Sink(_) => ledger_burn += value,
                        }
                    }
                }
                let closing_internal = closing_player + closing_escrow + closing_project;
                let opening_internal = self
                    .opening
                    .get(&group)
                    .and_then(|m| m.get(&asset))
                    .copied()
                    .unwrap_or(0);
                let mut sources = BTreeMap::new();
                let mut metric_mint = 0i64;
                for ((g, a, kind), value) in &self.metrics.source {
                    if g == &group && a == &asset {
                        sources.insert(*kind, *value);
                        metric_mint += *value;
                    }
                }
                let mut sinks = BTreeMap::new();
                let mut metric_burn = 0i64;
                for ((g, a, kind), value) in &self.metrics.sink {
                    if g == &group && a == &asset {
                        sinks.insert(*kind, *value);
                        metric_burn += *value;
                    }
                }
                let mut categories: BTreeMap<Category, CategoryCell> = BTreeMap::new();
                let mut cat_mints = 0i64;
                let mut cat_burns = 0i64;
                for ((g, a, cat), value) in &self.metrics.category_mints {
                    if g == &group && a == &asset {
                        let e = categories.entry(*cat).or_insert(CategoryCell {
                            mints: 0,
                            burns: 0,
                            internal: 0,
                        });
                        e.mints = *value;
                        cat_mints += *value;
                    }
                }
                for ((g, a, cat), value) in &self.metrics.category_burns {
                    if g == &group && a == &asset {
                        let e = categories.entry(*cat).or_insert(CategoryCell {
                            mints: 0,
                            burns: 0,
                            internal: 0,
                        });
                        e.burns = *value;
                        cat_burns += *value;
                    }
                }
                for ((g, a, cat), value) in &self.metrics.category_internal {
                    if g == &group && a == &asset {
                        let e = categories.entry(*cat).or_insert(CategoryCell {
                            mints: 0,
                            burns: 0,
                            internal: 0,
                        });
                        e.internal = *value;
                    }
                }
                if metric_mint != ledger_mint {
                    return Err(EconomyError::ConservationDrift(format!(
                        "{}/{} source metric {} != ledger {}",
                        group, asset, metric_mint, ledger_mint
                    )));
                }
                if metric_burn != ledger_burn {
                    return Err(EconomyError::ConservationDrift(format!(
                        "{}/{} sink metric {} != ledger {}",
                        group, asset, metric_burn, ledger_burn
                    )));
                }
                if cat_mints != metric_mint || cat_burns != metric_burn {
                    return Err(EconomyError::ConservationDrift(format!(
                        "{}/{} category totals",
                        group, asset
                    )));
                }
                for cat in [Category::Migration, Category::Disconnect] {
                    if let Some(cell) = categories.get(&cat) {
                        if cell.mints != 0 || cell.burns != 0 || cell.internal != 0 {
                            return Err(EconomyError::ConservationDrift(format!(
                                "{}/{} {} must not move stock",
                                group,
                                asset,
                                cat.as_str()
                            )));
                        }
                    }
                }
                let cancel_internal = categories
                    .get(&Category::Cancellation)
                    .map(|c| c.internal)
                    .unwrap_or(0);
                let cancel_refunds = self
                    .metrics
                    .cancellation_refunds
                    .get(&(group.clone(), asset.clone()))
                    .copied()
                    .unwrap_or(0);
                if cancel_internal != cancel_refunds {
                    return Err(EconomyError::ConservationDrift(format!(
                        "{}/{} cancellation refund mismatch",
                        group, asset
                    )));
                }
                let expected = opening_internal + metric_mint - metric_burn;
                let drift = closing_internal - expected;
                if drift != 0 {
                    return Err(EconomyError::ConservationDrift(format!(
                        "{}/{} expected {} closing {} drift {}",
                        group, asset, expected, closing_internal, drift
                    )));
                }
                rows.push(GroupAssetBalance {
                    group: group.clone(),
                    asset,
                    opening_internal,
                    closing_player,
                    closing_escrow,
                    closing_project,
                    closing_internal,
                    minted: metric_mint,
                    burned: metric_burn,
                    expected,
                    drift,
                    sources,
                    sinks,
                    categories,
                });
            }
        }
        let mut category_summary: BTreeMap<Category, CategorySummary> = BTreeMap::new();
        for ((_g, cat), ops) in &self.metrics.category_ops {
            let e = category_summary.entry(*cat).or_insert(CategorySummary {
                ops: 0,
                mints: 0,
                burns: 0,
                internal: 0,
            });
            e.ops = e.ops.checked_add(*ops).ok_or(EconomyError::ArithmeticOverflow)?;
        }
        for row in &rows {
            for (cat, cell) in &row.categories {
                let e = category_summary.entry(*cat).or_insert(CategorySummary {
                    ops: 0,
                    mints: 0,
                    burns: 0,
                    internal: 0,
                });
                e.mints += cell.mints;
                e.burns += cell.burns;
                e.internal += cell.internal;
            }
        }
        let terminal_orders = self.terminal_orders.keys().cloned().collect();
        let open_orders = self
            .orders
            .values()
            .filter(|o| o.status == OrderStatus::Open)
            .map(|o| o.id.clone())
            .collect();
        Ok(BalanceReport {
            rows,
            categories: category_summary,
            source_metrics: self.metrics.source.clone(),
            sink_metrics: self.metrics.sink.clone(),
            terminal_escrow_ok: true,
            terminal_orders,
            open_orders,
        })
    }

    pub fn checkpoint_terminal_orders(&self) -> BTreeMap<OrderId, TerminalOrder> {
        self.terminal_orders.clone()
    }

    fn apply_economy_action(
        &mut self,
        author: &str,
        event_id: &str,
        action: &super::codec::V2Action,
    ) -> Result<(), EconomyError> {
        use super::codec::V2Action;
        match action {
            V2Action::Gather { x, z } => {
                let realm = self.player_realm(author);
                let generation = self
                    .realms
                    .get(&realm)
                    .map(|r| r.generation)
                    .ok_or(EconomyError::UnknownRealm)?;
                self.gather(author, &realm, *x, *z, generation)?;
            }
            V2Action::Build { x, z, kind, .. } => {
                let realm = self.player_realm(author);
                if kind == "farm" || kind == "grove" {
                    self.build_plant(event_id, author, &realm, *x, *z, kind)?;
                } else if kind == "mill" {
                    self.build_mill(event_id, author, &realm, *x, *z)?;
                } else {
                    self.burn_construction(author, kind)?;
                }
            }
            V2Action::Remove { x, z } => {
                let realm = self.player_realm(author);
                self.remove_structure(author, &realm, *x, *z)?;
            }
            V2Action::Tend { x, z } => {
                let realm = self.player_realm(author);
                let plant = self
                    .plant_at(&realm, *x, *z)
                    .ok_or(EconomyError::UnknownPlant)?;
                self.tend(author, &plant.id, None)?;
            }
            V2Action::Reap { x, z } => {
                let realm = self.player_realm(author);
                let plant = self
                    .plant_at(&realm, *x, *z)
                    .ok_or(EconomyError::UnknownPlant)?;
                self.reap(author, &plant.id, plant.cycle, None)?;
            }
            V2Action::Offer { give, n, want, count, title } => {
                self.offer(event_id, author, give, *n, want, *count, title)?;
            }
            V2Action::Buy { order } => {
                self.buy(author, order)?;
            }
            V2Action::Cancel { order } => {
                self.cancel(author, order)?;
            }
            V2Action::Realm { name, seed, yield_rate, grow, commons } => {
                self.create_realm(event_id, author, name, *seed, *yield_rate, *grow, *commons)?;
            }
            V2Action::Return => {
                self.return_home(author)?;
            }
            V2Action::Design { name, style, material, amount } => {
                self.register_design(event_id, author, name, *style, material, *amount)?;
            }
            V2Action::Craft { item } => {
                self.craft(author, item)?;
            }
            _ => return Err(EconomyError::UnsupportedAction),
        }
        Ok(())
    }
}

/// P06 motion gate: reach/route/action budget are validated on the current
/// state before any economy mutation; clones are committed only on success.
pub fn apply_spatial_economy_intent(
    motion_profile: MotionProfile,
    world: &MotionWorld,
    game: &Game,
    motion_state: &mut MotionState,
    economy: &mut EconomyState,
    author: &str,
    event_id: &str,
    intent: &SpatialIntent,
) -> Result<AppliedEconomyMotion, EconomyError> {
    let validated = validate_spatial_intent(motion_profile, world, game, motion_state, author, intent)
        .map_err(|e| EconomyError::MotionDenied(e.code()))?;
    let mut next_economy = economy.clone();
    let mut next_motion = motion_state.clone();
    if let SpatialAction::Act(action) = &intent.action {
        next_economy.apply_economy_action(author, event_id, action)?;
    }
    let mut player = next_motion
        .player(author)
        .cloned()
        .unwrap_or_else(|| PlayerMotion::new(&next_economy.player_realm(author)));
    player
        .budget
        .spend_movement(validated.movement_cost)
        .map_err(|e| EconomyError::MotionDenied(e.code()))?;
    player
        .budget
        .spend_action(validated.action_cost)
        .map_err(|e| EconomyError::MotionDenied(e.code()))?;
    match &intent.action {
        SpatialAction::Rest => {
            if matches!(motion_profile, MotionProfile::Open) {
                player.budget.rest_open();
            }
        }
        SpatialAction::Move => {
            player.anchor.tile = validated.end;
        }
        SpatialAction::Recall => {
            if let Some(tile) = validated.landing {
                player.anchor.tile = tile;
            }
        }
        SpatialAction::Surrender => {
            player.unresolved_encounter = None;
        }
        SpatialAction::Act(action) => {
            if matches!(action, super::codec::V2Action::Travel { .. } | super::codec::V2Action::Return)
            {
                player.realm = next_economy.player_realm(author);
                player.anchor.tile = validated.landing.unwrap_or(SPAWN_TILE);
            } else {
                player.anchor.tile = validated.end;
            }
        }
    }
    player.anchor.revision = validated.next_revision;
    next_motion.players.insert(author.to_string(), player.clone());
    *economy = next_economy;
    *motion_state = next_motion;
    Ok(AppliedEconomyMotion {
        movement_cost: validated.movement_cost,
        action_cost: validated.action_cost,
        next_revision: validated.next_revision,
        landing: validated.landing,
        realm: player.realm,
        anchor: player.anchor.tile,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const C: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

    fn id(n: u64) -> String {
        format!("{:064x}", n)
    }

    fn profile() -> Profile {
        Profile::open("p08-test", 7351, 1, 2, false).expect("profile")
    }

    fn open_state() -> EconomyState {
        let mut state = EconomyState::new(&profile(), false).expect("state");
        state.ensure_player(A, "haven");
        state.ensure_player(B, "haven");
        state.ensure_player(C, "haven");
        state
    }

    fn find_resource(seed: u32, wanted: impl Fn(u8) -> bool) -> (i32, i32, u8) {
        for z in -20..=20 {
            for x in -20..=20 {
                let (_, res) = tile(seed, x, z);
                if wanted(res) {
                    return (x, z, res);
                }
            }
        }
        panic!("no resource tile")
    }

    fn expect_code<T: std::fmt::Debug>(
        result: Result<T, EconomyError>,
        code: &str,
    ) {
        match result {
            Err(err) => assert_eq!(err.code(), code),
            Ok(value) => panic!("expected {} got {:?}", code, value),
        }
    }

    #[test]
    fn fw025_race_two_buys_and_cancel_one_close_totals_conserved() {
        let orders = ["buy-b", "buy-c", "cancel-a"];
        let perms: Vec<Vec<&str>> = vec![
            vec!["buy-b", "buy-c", "cancel-a"],
            vec!["buy-b", "cancel-a", "buy-c"],
            vec!["buy-c", "buy-b", "cancel-a"],
            vec!["buy-c", "cancel-a", "buy-b"],
            vec!["cancel-a", "buy-b", "buy-c"],
            vec!["cancel-a", "buy-c", "buy-b"],
        ];
        assert_eq!(orders.len(), 3);
        for perm in perms {
            let mut state = open_state();
            state.mint_genesis(A, "wood", 5).unwrap();
            state.mint_genesis(B, "stone", 2).unwrap();
            state.mint_genesis(C, "stone", 2).unwrap();
            state.offer(&id(1), A, "wood", 3, "stone", 2, "three for two").unwrap();
            assert_eq!(state.visible_inventory(A).get("wood").copied().unwrap_or(0), 2);
            assert_eq!(
                state.account_balance("atlas-core", &Account::Escrow(id(1)), "wood"),
                3
            );
            let mut closes = 0usize;
            for step in perm {
                let result = match step {
                    "buy-b" => state.buy(B, &id(1)).map(|_| ()),
                    "buy-c" => state.buy(C, &id(1)).map(|_| ()),
                    "cancel-a" => state.cancel(A, &id(1)).map(|_| ()),
                    _ => unreachable!(),
                };
                match result {
                    Ok(()) => closes += 1,
                    Err(err) => assert!(matches!(err, EconomyError::OrderClosed)),
                }
            }
            assert_eq!(closes, 1);
            let mut wood = 0i64;
            let mut stone = 0i64;
            for actor in [A, B, C] {
                let inv = state.visible_inventory(actor);
                wood += inv.get("wood").copied().unwrap_or(0);
                stone += inv.get("stone").copied().unwrap_or(0);
            }
            assert_eq!(wood, 5);
            assert_eq!(stone, 4);
            assert_eq!(
                state.account_balance("atlas-core", &Account::Escrow(id(1)), "wood"),
                0
            );
            assert_eq!(state.terminal_orders.len(), 1);
            let report = state.balance_report().unwrap();
            assert!(report.rows.iter().all(|r| r.drift == 0));
            // Duplicate replay must not change totals.
            let snapshot = state.visible_inventory(A);
            expect_code(state.buy(B, &id(1)), "ORDER_CLOSED");
            assert_eq!(state.visible_inventory(A).get("wood"), snapshot.get("wood"));
        }
    }

    #[test]
    fn fw026_fourfold_custom_realm_return_does_not_inflate_restricted_group() {
        let mut state = open_state();
        state.mint_genesis(A, "wood", 5).unwrap();
        state.mint_genesis(A, "stone", 3).unwrap();
        let before_atlas = state.group_internal_supply("atlas-core").unwrap();
        let haven_before = state.visible_inventory(A);
        let realm_event = id(200);
        let realm = state
            .create_realm(&realm_event, A, "Fourfold Grove", 4242, 4, 2, false)
            .unwrap();
        assert_eq!(realm.group, format!("realm:{}", realm_event));
        let out = state.travel(A, &realm_event).unwrap();
        assert!(out.cross_group);
        assert!(state.visible_inventory(A).is_empty());
        assert_eq!(out.parked.get("atlas-core").cloned().unwrap_or_default(), haven_before);
        let (x, z, _) = find_resource(4242, |r| r == 1 || r == 5);
        let gathered = state.gather(A, &realm_event, x, z, 0).unwrap();
        assert!(gathered.amount >= 8);
        let farm_id = id(201);
        let (fx, fz, _) = find_resource(4242, |r| r == 0);
        state
            .build_plant(&farm_id, A, &realm_event, fx, fz, "farm")
            .unwrap();
        state.tend(A, &farm_id, None).unwrap();
        state.tend(A, &farm_id, None).unwrap();
        let receipt = state.reap(A, &farm_id, 1, None).unwrap();
        assert_eq!(receipt.base, FARM_BASE_YIELD * 4);
        let custom_bag = state.visible_inventory(A);
        let custom_supply = state.group_internal_supply(&realm.group).unwrap();
        let back = state.return_home(A).unwrap();
        assert!(back.cross_group);
        let haven_after = state.visible_inventory(A);
        assert_eq!(haven_after, haven_before);
        assert!(!haven_after.contains_key(&receipt.crop));
        assert_eq!(state.group_internal_supply("atlas-core").unwrap(), before_atlas);
        assert_eq!(state.group_internal_supply(&realm.group).unwrap(), custom_supply);
        assert_eq!(state.parked_inventory(A).get(&realm.group).cloned().unwrap_or_default(), custom_bag);
        let report = state.balance_report().unwrap();
        assert!(report.categories.get(&Category::Migration).map(|c| c.ops).unwrap_or(0) >= 2);
        // Manifest sharing requires explicit permission for every entry.
        let mut manifest = EconomyManifest::default_atlas(&profile());
        if let Some(ember) = manifest.authored_realms.get_mut("ember") {
            ember.share_group_permitted = false;
        }
        expect_code(validate_manifest(&manifest), "SHARE_NOT_PERMITTED");
        expect_code(
            EconomyState::with_manifest(&profile(), false, manifest),
            "SHARE_NOT_PERMITTED",
        );
    }

    fn simple_trace(seed: u64) -> Result<(), EconomyError> {
        let mut state = EconomyState::new(&profile(), false)?;
        state.ensure_player(A, "haven");
        state.ensure_player(B, "haven");
        state.ensure_player(C, "haven");
        state.mint_genesis(A, "wood", 4 + (seed % 4) as i64)?;
        state.mint_genesis(B, "stone", 2 + (seed % 2) as i64)?;
        state.mint_genesis(C, "stone", 2)?;
        state.mint_genesis(A, "seed", 2)?;
        let (wx, wz, _) = find_resource(7351, |r| r == 1 || r == 5);
        let g1 = state.gather(A, "haven", wx, wz, 0);
        let _ = g1;
        let _ = state.gather(A, "haven", wx, wz, 0); // duplicate rejected
        let farm_id = id(10000 + seed);
        let fx = 40 + (seed % 20) as i32;
        let fz = 40 + ((seed * 7) % 20) as i32;
        let _ = state.build_plant(&farm_id, A, "haven", fx, fz, "farm");
        let _ = state.tend(A, &farm_id, None);
        let _ = state.tend(A, &farm_id, None);
        let _ = state.reap(A, &farm_id, 1, None);
        let _ = state.reap(A, &farm_id, 1, None); // duplicate crop rejected
        let listing = id(20000 + seed);
        let _ = state.offer(&listing, A, "wood", 2, "stone", 1, "trade");
        let _ = state.offer(&listing, A, "wood", 1, "stone", 1, ""); // duplicate rejected
        let _ = state.buy(B, &listing);
        let _ = state.buy(C, &listing);
        let _ = state.cancel(A, &listing); // race yields one close
        let _ = state.craft(A, "plank");
        if state.orders.get(&listing).map(|o| o.status) == Some(OrderStatus::Open) {
            state.expire_order(
                &listing,
                ExpiryTrigger::GameTransition { event_id: id(30000 + seed) },
            )?;
        }
        let report = state.balance_report()?;
        assert!(report.rows.iter().all(|r| r.drift == 0));
        assert!(report.open_orders.is_empty());
        Ok(())
    }

    #[test]
    fn fw027_10000_seeded_traces_conserve_inventory_and_escrow() {
        for seed in 0..10_000u64 {
            simple_trace(seed).unwrap_or_else(|e| panic!("seed {} failed {}", seed, e.code()));
        }
    }

    #[test]
    fn conservation_drift_one_unit_rejected_and_terminal_escrow_checked() {
        let mut state = open_state();
        state.mint_genesis(A, "wood", 5).unwrap();
        state.mint_genesis(A, "stone", 2).unwrap();
        state.contribute_community(A, "well", "stone", 2).unwrap();
        assert_eq!(
            state.account_balance(
                "atlas-core",
                &Account::Project("well".to_string()),
                "stone"
            ),
            2
        );
        state.burn_community("atlas-core", "well", "stone", 1).unwrap();
        let report = state.balance_report().unwrap();
        let row = report
            .rows
            .iter()
            .find(|r| r.group == "atlas-core" && r.asset == "stone")
            .unwrap();
        assert_eq!(row.closing_project, 1);
        assert_eq!(row.burned, 1);
        // Corrupt one unit: conservation must reject.
        let mut corrupted = state.clone();
        let bag = corrupted
            .ledger
            .balances
            .get_mut("atlas-core")
            .unwrap()
            .get_mut(&Account::Player(A.to_string()))
            .unwrap();
        *bag.get_mut("wood").unwrap() += 1;
        expect_code(corrupted.balance_report(), "CONSERVATION_DRIFT");
        // Escrow mismatch rejected.
        let mut escrow_state = open_state();
        escrow_state.mint_genesis(A, "wood", 3).unwrap();
        escrow_state.offer(&id(301), A, "wood", 2, "stone", 1, "").unwrap();
        let mut bad_escrow = escrow_state.clone();
        bad_escrow
            .ledger
            .balances
            .get_mut("atlas-core")
            .unwrap()
            .get_mut(&Account::Escrow(id(301)))
            .unwrap()
            .insert("wood".to_string(), 1);
        expect_code(bad_escrow.balance_report(), "ESCROW_MISMATCH");
        let _ = state.balance_report().unwrap();
    }

    #[test]
    fn atomic_debits_duplicate_bills_overflow_and_recipe_bounds() {
        let mut state = open_state();
        state.mint_genesis(A, "wood", 3).unwrap();
        let before = state.ledger.clone();
        expect_code(state.craft(A, "axe"), "INSUFFICIENT_BALANCE");
        assert_eq!(state.ledger, before);
        let recipe = state
            .register_recipe("atlas-core", "widget", &[("wood", 2), ("wood", 2)], "widget", 1)
            .unwrap();
        assert_eq!(recipe.bill, vec![("wood".to_string(), 4)]);
        expect_code(state.craft(A, "widget"), "INSUFFICIENT_BALANCE");
        state.mint_genesis(A, "wood", 1).unwrap();
        state.craft(A, "widget").unwrap();
        assert_eq!(state.visible_inventory(A).get("widget").copied().unwrap_or(0), 1);
        assert_eq!(state.visible_inventory(A).get("wood").copied().unwrap_or(0), 0);
        expect_code(aggregate_bill(&[("wood", 0)]), "INVALID_BILL");
        expect_code(aggregate_bill(&[("wood", -1)]), "INVALID_BILL");
        expect_code(aggregate_bill(&[("wood", 65)]), "BILL_TOO_LARGE");
        expect_code(
            state.register_recipe("atlas-core", "bad-native", &[("wood", 1)], "wood", 1),
            "NATIVE_OUTPUT_FORBIDDEN",
        );
        expect_code(
            state.register_recipe("atlas-core", "bad-dup", &[("wood", 1)], "plank", 1),
            "DUPLICATE_OUTPUT",
        );
        expect_code(
            state.register_recipe("atlas-core", "bad-qty", &[("wood", 1)], "new-thing", 0),
            "BAD_QUANTITY",
        );
        let forged = state
            .register_recipe("atlas-core", "forged-tool", &[("wood", 1)], "super-tool", 1)
            .unwrap();
        assert_eq!(forged.class, AssetClass::Crafted);
        assert_eq!(state.assets.get("super-tool"), Some(&AssetClass::Crafted));
        let mut big = open_state();
        big.mint_genesis(A, "wood", MAX_BALANCE).unwrap();
        let snap = big.ledger.clone();
        expect_code(big.mint_genesis(A, "wood", 1), "ARITHMETIC_OVERFLOW");
        assert_eq!(big.ledger, snap);
        expect_code(
            aggregate_bill(&[("wood", MAX_BALANCE), ("wood", 1)]),
            "ARITHMETIC_OVERFLOW",
        );
        state.balance_report().unwrap();
    }

    #[test]
    fn tool_bonus_only_active_group_bag() {
        let mut state = open_state();
        let custom = id(401);
        state.create_realm(&custom, A, "Custom", 4242, 4, 2, false).unwrap();
        state.travel(A, &custom).unwrap();
        state.mint_genesis(A, "axe", 1).unwrap();
        state.return_home(A).unwrap();
        assert!(!state.visible_inventory(A).contains_key("axe"));
        assert!(state.parked_inventory(A).get(&format!("realm:{}", custom)).unwrap().contains_key("axe"));
        let (x1, z1, res) = find_resource(7351, |r| r == 1 || r == 5);
        let without = state.gather(A, "haven", x1, z1, 0).unwrap();
        assert_eq!(without.tool_bonus, 0);
        state.mint_genesis(A, "axe", 1).unwrap();
        let (mut x2, mut z2, _) = find_resource(7351, |r| (r == 1 || r == 5) && r == res);
        if x2 == x1 && z2 == z1 {
            for z in -20..=20 {
                let mut found = false;
                for x in -20..=20 {
                    let (_, r) = tile(7351, x, z);
                    if (r == 1 || r == 5) && !(x == x1 && z == z1) {
                        x2 = x;
                        z2 = z;
                        found = true;
                        break;
                    }
                }
                if found {
                    break;
                }
            }
        }
        let with = state.gather(A, "haven", x2, z2, 0).unwrap();
        assert_eq!(with.tool_bonus, 2);
        assert_eq!(with.amount, 5);
        let (cx, cz, _) = find_resource(4242, |r| r == 1 || r == 5);
        state.travel(A, &custom).unwrap();
        let custom_gather = state.gather(A, &custom, cx, cz, 0).unwrap();
        assert_eq!(custom_gather.tool_bonus, 2);
        assert_eq!(custom_gather.amount, 20);
        state.balance_report().unwrap();
    }

    #[test]
    fn farming_care_cycle_mill_bonus_owner_access_and_stale_plant() {
        let mut state = open_state();
        state.mint_genesis(A, "wood", 5).unwrap();
        state.mint_genesis(A, "seed", 5).unwrap();
        state.mint_genesis(A, "plank", 4).unwrap();
        state.mint_genesis(A, "cloth", 2).unwrap();
        let farm = id(501);
        state.build_plant(&farm, A, "haven", 10, 10, "farm").unwrap();
        state.build_mill(&id(502), A, "haven", 12, 11).unwrap();
        expect_code(state.tend(B, &farm, None), "NOT_OWNER");
        expect_code(state.reap(B, &farm, 1, None), "NOT_OWNER");
        expect_code(state.reap(A, &farm, 1, None), "NOT_READY");
        state.tend(A, &farm, None).unwrap();
        expect_code(state.reap(A, &farm, 1, None), "NOT_READY");
        let tended = state.tend(A, &farm, None).unwrap();
        assert_eq!(tended.care_steps.len(), 2);
        expect_code(state.tend(A, &farm, None), "ALREADY_READY");
        let receipt = state.reap(A, &farm, 1, None).unwrap();
        assert_eq!(receipt.base, 3);
        assert_eq!(receipt.mill_bonus, FARM_MILL_BONUS);
        assert_eq!(state.plants.get(&farm).unwrap().cycle, 2);
        let before = state.group_internal_supply("atlas-core").unwrap();
        expect_code(state.reap(A, &farm, 1, None), "ALREADY_HARVESTED");
        assert_eq!(state.group_internal_supply("atlas-core").unwrap(), before);
        let report = state.balance_report().unwrap();
        assert_eq!(report.categories.get(&Category::FarmYield).unwrap().mints, 4);
        assert_eq!(report.categories.get(&Category::MillBonus).unwrap().mints, FARM_MILL_BONUS);
        // Next cycle exercises same receipt logic once more.
        state.tend(A, &farm, None).unwrap();
        state.tend(A, &farm, None).unwrap();
        let receipt2 = state.reap(A, &farm, 2, None).unwrap();
        assert_eq!(receipt2.mill_bonus, FARM_MILL_BONUS);
        expect_code(state.reap(A, &farm, 2, None), "ALREADY_HARVESTED");
        // Destroyed plant and stale generation reject.
        let grove = id(503);
        state.build_plant(&grove, A, "haven", 20, 20, "grove").unwrap();
        state.tend(A, &grove, None).unwrap();
        state.remove_structure(A, "haven", 20, 20).unwrap();
        expect_code(state.tend(A, &grove, None), "PLANT_DESTROYED");
        expect_code(state.reap(A, &grove, 1, None), "PLANT_DESTROYED");
        let stale = id(504);
        state.build_plant(&stale, A, "haven", 22, 22, "farm").unwrap();
        state.advance_generation("haven").unwrap();
        expect_code(state.tend(A, &stale, None), "STALE_GENERATION");
        expect_code(state.reap(A, &stale, 1, None), "STALE_GENERATION");
        let (wx, wz, _) = find_resource(7351, |r| r == 1 || r == 5);
        expect_code(state.gather(A, "haven", wx, wz, 0), "STALE_GENERATION");
        let fresh = state.gather(A, "haven", wx, wz, 1).unwrap();
        assert!(fresh.gather_id.ends_with("|1"));
    }

    #[test]
    fn steward_tick_cooldown_and_open_water_cost() {
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let operator = verifying_key_hex(&key);
        let stewarded_profile = Profile::new(
            "p08-test",
            ProfileType::Stewarded,
            7351,
            1,
            2,
            false,
        )
        .unwrap();
        let mut state = EconomyState::new(&stewarded_profile, true).unwrap();
        state.set_operator_key(&operator).unwrap();
        state.ensure_player(A, "haven");
        state.mint_genesis(A, "wood", 2).unwrap();
        state.mint_genesis(A, "seed", 2).unwrap();
        let farm = id(601);
        state.build_plant(&farm, A, "haven", 15, 15, "farm").unwrap();
        expect_code(state.tend(A, &farm, None), "INVALID_TICK");
        let bad = OperatorTick {
            operator: operator.clone(),
            index: 0,
            signature: "0".repeat(128),
        };
        expect_code(state.tend(A, &farm, Some(&bad)), "BAD_TICK_SIGNATURE");
        let t10 = sign_operator_tick(&key, &operator, 10);
        state.tend(A, &farm, Some(&t10)).unwrap();
        let t11 = sign_operator_tick(&key, &operator, 11);
        state.tend(A, &farm, Some(&t11)).unwrap();
        let farm2 = id(602);
        state.build_plant(&farm2, A, "haven", 16, 16, "farm").unwrap();
        state.tend(A, &farm2, Some(&t10)).unwrap();
        expect_code(state.tend(A, &farm2, Some(&t10)), "COOLDOWN");
        let t12 = sign_operator_tick(&key, &operator, 12);
        state.tend(A, &farm2, Some(&t12)).unwrap();
        let mut disabled = EconomyState::new(&stewarded_profile, false).unwrap();
        disabled.set_operator_key(&operator).unwrap();
        disabled.ensure_player(A, "haven");
        disabled.mint_genesis(A, "wood", 2).unwrap();
        disabled.mint_genesis(A, "seed", 2).unwrap();
        disabled.build_plant(&id(603), A, "haven", 18, 18, "farm").unwrap();
        expect_code(
            disabled.tend(A, &id(603), Some(&t10)),
            "STEWARDED_UNSUPPORTED",
        );
        // Open charges optional water per action; no tick cooldown.
        let mut open = open_state();
        open.open_water_cost = 1;
        open.mint_genesis(A, "wood", 2).unwrap();
        open.mint_genesis(A, "seed", 2).unwrap();
        open.mint_genesis(A, "water", 2).unwrap();
        let wfarm = id(605);
        open.build_plant(&wfarm, A, "haven", 30, 30, "farm").unwrap();
        open.tend(A, &wfarm, None).unwrap();
        assert_eq!(visible_amount(&open, A, "water"), 1);
        open.tend(A, &wfarm, None).unwrap();
        assert_eq!(visible_amount(&open, A, "water"), 0);
        let report = open.balance_report().unwrap();
        assert_eq!(report.categories.get(&Category::FarmInput).unwrap().burns, 2);
    }

    fn visible_amount(state: &EconomyState, actor: &str, asset: &str) -> i64 {
        state.visible_inventory(actor).get(asset).copied().unwrap_or(0)
    }

    #[test]
    fn escrow_replay_expiry_quest_and_hidden_cancel() {
        let mut state = open_state();
        state.mint_genesis(A, "wood", 4).unwrap();
        state.mint_genesis(B, "stone", 2).unwrap();
        state.offer(&id(701), A, "wood", 2, "stone", 3, "trade").unwrap();
        expect_code(
            state.offer(&id(701), A, "wood", 1, "stone", 1, ""),
            "ORDER_ID_EXISTS",
        );
        expect_code(state.buy(B, &id(701)), "INSUFFICIENT_BALANCE");
        state.mint_genesis(A, "stone", 1).unwrap();
        expect_code(state.buy(A, &id(701)), "SELF_TRADE");
        let refund = state
            .expire_order(&id(701), ExpiryTrigger::GameTransition { event_id: id(702) })
            .unwrap();
        assert_eq!(refund.n, 2);
        assert_eq!(visible_amount(&state, A, "wood"), 4);
        expect_code(state.cancel(A, &id(701)), "ORDER_CLOSED");
        expect_code(state.buy(B, &id(701)), "ORDER_CLOSED");
        let checkpoint = state.clone();
        let mut restored = checkpoint;
        expect_code(restored.buy(B, &id(701)), "ORDER_CLOSED");
        assert!(!restored.checkpoint_terminal_orders().is_empty());
        let mut open = open_state();
        open.mint_genesis(A, "wood", 2).unwrap();
        open.offer(&id(710), A, "wood", 1, "stone", 1, "").unwrap();
        let key = SigningKey::from_bytes(&[9u8; 32]);
        let operator = verifying_key_hex(&key);
        let tick = sign_operator_tick(&key, &operator, 1);
        expect_code(
            open.expire_order(&id(710), ExpiryTrigger::SignedOperatorTick(tick.clone())),
            "STEWARDED_UNSUPPORTED",
        );
        let mut stew = EconomyState::new(
            &Profile::new("p08-test", ProfileType::Stewarded, 7351, 1, 2, false).unwrap(),
            true,
        )
        .unwrap();
        stew.set_operator_key(&operator).unwrap();
        stew.ensure_player(A, "haven");
        stew.mint_genesis(A, "wood", 2).unwrap();
        stew.offer(&id(711), A, "wood", 1, "stone", 1, "").unwrap();
        let expired = stew
            .expire_order(&id(711), ExpiryTrigger::SignedOperatorTick(tick))
            .unwrap();
        assert_eq!(expired.status, "expired");
        expect_code(
            stew.expire_order(&id(711), ExpiryTrigger::GameTransition { event_id: id(712) }),
            "ORDER_CLOSED",
        );
        // Quest same settlement path.
        let mut quest = open_state();
        quest.mint_genesis(A, "wood", 3).unwrap();
        quest.mint_genesis(B, "stone", 2).unwrap();
        quest.offer_quest(&id(720), A, "wood", 3, "stone", 2, "deliver").unwrap();
        let settled = quest.deliver_quest(B, &id(720)).unwrap();
        assert_eq!(settled.received_amount, 3);
        expect_code(quest.deliver_quest(B, &id(720)), "ORDER_CLOSED");
        quest.balance_report().unwrap();
        // Hidden/title-independent cancel preserves exactly one refund.
        let mut hidden = open_state();
        hidden.mint_genesis(A, "wood", 6).unwrap();
        hidden.offer(&id(801), A, "wood", 2, "stone", 1, "title").unwrap();
        let before_hide = hidden.ledger.clone();
        let hidden_order = hidden.set_order_hidden(&id(801), true).unwrap();
        assert!(hidden_order.hidden);
        assert_eq!(hidden.ledger, before_hide);
        let refund1 = hidden.cancel(A, &id(801)).unwrap();
        assert_eq!(refund1.n, 2);
        expect_code(hidden.cancel(A, &id(801)), "ORDER_CLOSED");
        assert_eq!(visible_amount(&hidden, A, "wood"), 6);
    }

    #[test]
    fn typed_signed_source_reward_receipts_and_no_duplicate_mints() {
        let key = SigningKey::from_bytes(&[11u8; 32]);
        let authority = verifying_key_hex(&key);
        let mut state = open_state();
        state.set_reward_authority(&authority).unwrap();
        let base = SourceReceipt {
            source: RewardSource::Loot,
            receipt_id: id(901),
            group: "atlas-core".into(),
            realm: "haven".into(),
            actor: A.into(),
            asset: "wood".into(),
            amount: 3,
            issuer: String::new(),
            signature: String::new(),
        };
        let receipt = sign_source_receipt(&key, base.clone());
        let grant = state.grant_source_reward(&receipt).unwrap();
        assert_eq!(grant.amount, 3);
        assert_eq!(visible_amount(&state, A, "wood"), 3);
        expect_code(state.grant_source_reward(&receipt), "RECEIPT_REUSED");
        let mut forged = receipt.clone();
        forged.receipt_id = id(902);
        forged.signature = "f".repeat(128);
        expect_code(state.grant_source_reward(&forged), "BAD_RECEIPT_SIGNATURE");
        let mut unattended = state.clone();
        unattended.reward_authority = None;
        let mut other = base;
        other.receipt_id = id(903);
        let signed = sign_source_receipt(&key, other);
        expect_code(unattended.grant_source_reward(&signed), "REWARD_AUTHORITY_REQUIRED");
        let quest = sign_source_receipt(
            &key,
            SourceReceipt {
                source: RewardSource::Quest,
                receipt_id: id(905),
                group: "atlas-core".into(),
                realm: "haven".into(),
                actor: A.into(),
                asset: "stone".into(),
                amount: 2,
                issuer: String::new(),
                signature: String::new(),
            },
        );
        state.grant_source_reward(&quest).unwrap();
        let report = state.balance_report().unwrap();
        assert_eq!(report.categories.get(&Category::Loot).unwrap().mints, 3);
        assert_eq!(report.categories.get(&Category::Reward).unwrap().mints, 2);
    }

    #[test]
    fn motion_gate_checks_reach_and_action_cost_before_economy_commit() {
        let mut economy = open_state();
        economy.mint_genesis(A, "wood", 4).unwrap();
        economy.mint_genesis(A, "seed", 4).unwrap();
        let plant = id(1001);
        economy.build_plant(&plant, A, "haven", 1, 8, "farm").unwrap();
        let game = Game::default();
        let world = MotionWorld::new(7351);
        let mut motion_state = MotionState::default();
        let route = super::super::motion::Route::from_runs(vec![]).unwrap();
        let intent = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route,
            action: SpatialAction::Act(super::super::codec::V2Action::Tend { x: 1, z: 8 }),
        };
        let original = economy.clone();
        // Insufficient action budget rejects before any care/plant mutation.
        let mut low = motion_state.clone();
        low.players.insert(
            A.into(),
            PlayerMotion {
                realm: "haven".into(),
                anchor: super::super::motion::Anchor {
                    tile: super::super::motion::Tile { x: 0, z: 8 },
                    revision: 0,
                },
                budget: super::super::motion::Budget {
                    movement: super::super::motion::MAX_ACTION_POINTS,
                    action: 50,
                },
                unresolved_encounter: None,
                last_signed_tick: None,
            },
        );
        let err = apply_spatial_economy_intent(
            MotionProfile::Open,
            &world,
            &game,
            &mut low,
            &mut economy,
            A,
            &id(1002),
            &intent,
        )
        .unwrap_err();
        assert_eq!(err.code(), "INSUFFICIENT_ACTION");
        assert_eq!(economy, original);
        // Reachable with full budget commits care and spends action cost.
        let applied = apply_spatial_economy_intent(
            MotionProfile::Open,
            &world,
            &game,
            &mut motion_state,
            &mut economy,
            A,
            &id(1003),
            &intent,
        )
        .unwrap();
        assert_eq!(applied.action_cost, 100);
        assert_eq!(economy.plants.get(&plant).unwrap().care_step, 1);
        assert_eq!(
            motion_state.player(A).unwrap().budget.action,
            super::super::motion::MAX_ACTION_POINTS - OPEN_EFFORT_COST as i32
        );
        economy.balance_report().unwrap();
    }

    #[test]
    fn manifest_permission_and_player_realm_group() {
        let mut state = open_state();
        let realm_id = id(1101);
        let realm = state
            .create_realm(&realm_id, A, "Player Realm", 1234, 3, 3, false)
            .unwrap();
        assert_eq!(realm.group, format!("realm:{}", realm_id));
        assert!(!realm.authored);
        expect_code(
            state.create_realm(&realm_id, A, "Duplicate", 1234, 3, 3, false),
            "REALM_EXISTS",
        );
        let mut manifest = EconomyManifest::default_atlas(&profile());
        let haven = manifest.authored_realms.get_mut("haven").unwrap();
        haven.share_group_permitted = true;
        manifest.authored_realms.get_mut("ember").unwrap().share_group_permitted = true;
        let shared = EconomyState::with_manifest(&profile(), false, manifest).unwrap();
        assert_eq!(
            shared.realms.get("haven").unwrap().group,
            shared.realms.get("ember").unwrap().group
        );
    }
}
