//! Versioned v2 protocol, profile identity, slow normative reference reducer
//! and P03 incremental replay/summaries/deltas.
//! v1 modules remain untouched in path/semantics; v2 never reinterprets v1 packets.
pub mod cache;
pub mod codec;
pub mod economy;
pub mod encounter;
pub mod governance;
pub mod index;
pub mod motion;
mod nfc;
mod nfc_data;
pub mod profile;
pub mod progression;
pub mod reference;
pub mod snapshot;
pub mod sync;

pub use cache::{Checkpoint, CheckpointCache, SignatureCache, SignatureLookup};
pub use codec::{
    canonical_action, content_id, decode_packet, decode_verified, encode_intent, sha256_hex,
    sign_intent, CodecError, EncodedIntent, Intent, Packet, V2Action, VerifiedIntent,
    ACTION_TAGS, MAX_BODY_BYTES, MAX_PACKET_BYTES, MAX_ROUTE_STEPS, MAX_SEQ,
};
pub use economy::{
    apply_spatial_economy_intent, aggregate_bill, construction_bill, operator_tick_body,
    sign_operator_tick, sign_source_receipt, source_receipt_body, validate_manifest,
    verify_ed25519, verifying_key_hex, Account, AppliedEconomyMotion, AssetClass, BalanceReport,
    CancelResult, Category, CategoryCell, CategorySummary, CraftResult, EconomyError,
    EconomyManifest, EconomyMode, EconomyRealm, EconomyState, ExpiryTrigger, GatherId,
    GatherResult, GroupAssetBalance, GroupId, GroupState, HarvestReceipt, Ledger, ManifestRealm,
    Metrics, OperatorTick, Order, OrderKind, OrderStatus, Plant, PlayerState, Posting,
    Recipe, RewardGrant, RewardSource, SettlementResult, SinkKind, SourceKind, SourceReceipt,
    Structure, TerminalOrder, Transaction, TravelView, FARM_BASE_YIELD, FARM_MILL_BONUS,
    FARM_SEED_YIELD, MAX_BALANCE, MAX_DESIGN_AMOUNT, MAX_ORDER_QTY, MAX_RECIPE_LINES,
    MAX_RECIPE_UNITS, MAX_TITLE_CHARS, OPEN_EFFORT_COST, STEWARDED_FARM_COOLDOWN_TICKS,
};
pub use encounter::{
    deterministic_pick, encounter_id, encounter_snapshot_fields, guard_damage, npc_location,
    reward_id, strike_damage, validate_entry_path, validate_npc_interaction, Encounter,
    EncounterAction, EncounterBook, EncounterError, EncounterManifest, EncounterPhase, MemberStatus,
    MendRecord, Registry, StrikeRecord, Telegraph, TurnOutcome, ENCOUNTER_STATE_FIELDS,
};
pub use index::{
    DependencyIndex, IndexConfig, ReplayCounters, ReplayIndex, UpdateReport,
    DEFAULT_CHECKPOINT_INTERVAL, DEFAULT_MAX_CHECKPOINTS, DEFAULT_SIGNATURE_CACHE_ENTRIES,
};
pub use profile::{Profile, ProfileType, SigningContext};
pub use progression::{
    contribution_receipt_id, level_for_xp, milestone_receipt_id, progression_snapshot_fields,
    project_account, reward_receipt_id, simulate_balance, stage_completion_receipt_id,
    total_xp_for_level, validate_content, validate_content_update, AcceptedContribution,
    ArchivedSeason, Caps, Content, ContributionOffer, ContributionReceipt,
    ContributionResult, EffectOutcome, Migration, ObjectiveDef, PathSeason, PathSimulation,
    PlayerProgress, ProjectDef, ProjectState, ProgressionEffect, ProgressionError,
    ProgressionMode, ProgressionState, QuestDef, QuestProgress, QuestStepProgress, ReceiptRecord,
    RefundRecord, RewardClaim, RewardDef, SeasonAdvance, SeasonDef, SeasonTrigger, StageDef,
    StageState, StartCondition, StepDef, Target, Unlock, XpRule,
    PROGRESSION_FORMAT_VERSION, PROGRESSION_STATE_FIELDS, CONTENT_SCHEMA, EXTERNAL_EFFECT_TYPES,
    INTERNAL_EFFECT_TYPES, MAX_CONTENT_BYTES, MAX_LEVEL, MAX_QUESTS, MAX_STEPS, MAX_TEXT_CHARS,
    MAX_XP,
    // CancelResult is already re-exported from economy; use progression::CancelResult for P11.
};
pub use reference::{
    commit, decode_error_code, effect_id, plan, reference_replay, state_roots, AdmissionFailure,
    Change, CommitReport, Id, Outcome, Plan, ProtocolState, RejectCode, ReplayError, ReplayReport,
    Roots,
};
pub use snapshot::{
    build_snapshot, can_delete_covered_hot_segments, compute_bundle_id, create_covered_ledger,
    create_successor_atlas, decode_archive, decode_archive_with, deliver_covered_records,
    encode_archive, encode_archive_with, make_stewarded_bundle, merge_successor_writes,
    open_checkpoint_decision, parse_archive_stream, parse_snapshot, read_archive_stream,
    resolve_stewarded_mode, rotate_stewarded_bundles, select_max_verified_bundle,
    should_snapshot_stewarded, sign_anchor_with_key, steward_anchor_body, suffix_record_digest,
    validate_extension_payload, validate_p10_extension, validate_p11_extension,
    verify_archive_copies, verify_snapshot_basic, verify_snapshot_expected, verify_steward_anchor,
    verify_stewarded_bundle, ArchiveCompression, ArchiveCopy, BundleRotation, Coverage,
    CoverageDelivery, CoveredLedger, CoveredRecord, DeletionDecision, SectionEntry, SequenceFence,
    SnapshotError, SnapshotInput, SnapshotLimits, SnapshotSections, SnapshotV2, StewardedBundle,
    StewardedMode, SuffixRecord, CORE_SECTION_IDS, OPEN_UNLIMITED_HISTORY_SUPPORTED,
    P10_ENCOUNTER_STATE_FIELDS, P10_EXTENSION_SCHEMA, P10_EXTENSION_SECTION,
    P11_PROGRESSION_STATE_FIELDS, P11_EXTENSION_SCHEMA, P11_EXTENSION_SECTION, SNAPSHOT_SCHEMA,
};
pub use sync::{
    apply_sync_update, bucket_of_id, compute_delta, contract_apply_update,
    contract_get_state_delta, contract_summarize_state, decode_contract_state, decode_delta,
    decode_summary, delta_packets, durable_root, encode_contract_state, encode_delta,
    encode_summary, merge_packet_sets, normalize_packets, packet_digest, packet_digest_hex,
    BucketCommitment, Delta, DeltaMode, Summary, SummaryBody, SyncError, SyncUpdate, BUCKET_COUNT,
    DELTA_MODE_BUCKET, DELTA_MODE_FINGERPRINT, DELTA_MODE_FULL, FINGERPRINT_BYTES,
    MAX_DELTA_BYTES, MAX_DELTA_PACKETS, MAX_SUMMARY_BYTES, STATE_FORMAT_VERSION,
    SUMMARY_MODE_BUCKET, SUMMARY_MODE_FINGERPRINT, SYNC_FORMAT_VERSION,
};

#[cfg(test)]
mod convergence_tests;
#[cfg(test)]
mod tests;
