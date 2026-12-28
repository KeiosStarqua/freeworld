// Public types for the P10 encounter state machine, content registry and P13
// client view models. Type-only module: erased at runtime.
import type { MotionWorld } from '../../motion/src/index.ts'
import type { Action, ChoiceAction, MemberStatus, NativeAsset, Phase, RewardSource } from './constants.ts'

import type { ProjectedItem, ProjectionOptions as SafetyProjectionOptions } from '../../safety/src/index.ts'

export type { Action, ChoiceAction, MemberStatus, NativeAsset, Phase, RewardSource }

export type ProfileType = 'open' | 'stewarded'

/** Why an encounter left the active phases (`null` while running or on a win). */
export type ClosedReason =
  | 'withdrawn' | 'vote_declined' | 'abandoned' | 'surrender' | 'defeated' | 'turn_cap'

export interface Tile {
  x: number
  z: number
}

// ---------------------------------------------------------------- content

export interface ContentLine {
  code: string
  text: string
}

export type BiomeKind = 'grove' | 'shore' | 'ruin'
export type NpcRole = 'harbor_guide' | 'gardener' | 'cartographer'
export type OpponentKind = 'standard' | 'guardian'

export interface BiomeDef {
  id: string
  name: string
  realm: string
  kind: BiomeKind
  description: string
}

export interface NpcDef {
  id: string
  name: string
  role: NpcRole
  realm: string
  biome: string
  anchor: Tile
  teaches: string
  unlocks: string
  storyId: string
  tutorial: string[]
  lines: ContentLine[]
  pointsToEncounter?: string
}

export interface TelegraphDef {
  id: string
  code: string
  text: string
  damage: number
  icon: string
}

export interface StageDef {
  id: string
  name: string
  maxHp: number
  armor: number
  /** Telegraph ids, cycled by turn. */
  pattern: string[]
}

export interface OpponentDef {
  id: string
  name: string
  kind: OpponentKind
  biome: string
  stages: StageDef[]
  telegraphs: TelegraphDef[]
}

export interface DropDef {
  slot: string
  asset: NativeAsset
  amount: number
  source: RewardSource
}

export interface PeacefulDef {
  steps: string[]
  storyId: string
  lines: ContentLine[]
}

export interface EncounterDef {
  id: string
  name: string
  biome: string
  realm: string
  site: string
  siteTile: Tile
  opponent: string
  difficulty: number
  storyId: string
  dropTable: DropDef[]
  peaceful: PeacefulDef
  tutorial: string[]
}

export interface RegistryLimits {
  maxParty: number
  maxTurns: number
  maxRewardSlots: number
  maxStages: number
  maxTextChars: number
}

export interface EncounterRegistry {
  schema: string
  contentVersion: string
  limits: RegistryLimits
  biomes: Record<string, BiomeDef>
  npcs: Record<string, NpcDef>
  opponents: Record<string, OpponentDef>
  encounters: Record<string, EncounterDef>
}

// ------------------------------------------------------------ world / economy

/** The `packages/motion` world the NPC/entry helpers query (reach, routes, cells). */
export type EncounterWorld = MotionWorld

export interface NpcLocation {
  npcId: string
  anchor: Tile
  tile: Tile
  fallbackIndex: number
  blockedAnchor: boolean
}

export interface EntryPath {
  approach: Tile
  steps: unknown
  cost: unknown
}

export interface JournalEntry {
  id: string
  kind: 'npc' | 'encounter'
  storyId: string
  title: string
  text: string
}

export interface EncounterJournalEntry extends JournalEntry {
  kind: 'encounter'
  encounterId: string
  peaceful: boolean
  won: boolean
}

export interface NpcInteraction {
  npcId: string
  name: string
  role: NpcRole
  teaches: string
  unlocks: string
  storyId: string
  tutorial: string[]
  lines: ContentLine[]
  pointsToEncounter: string | null
  tile: Tile
  fallbackIndex: number
  blockedAnchor: boolean
  journal: JournalEntry & { kind: 'npc' }
}

/** Typed source receipt handed to the P08 economy adapter. */
export interface RewardReceipt {
  source: RewardSource
  receiptId: string
  group: string
  realm: string
  actor: string
  asset: NativeAsset
  amount: number
}

/** Injected P08 economy adapter (the engine never owns balances). */
export interface EncounterEconomy {
  verifyOperatorTick(tick: unknown): number
  realmGroup(realm: string): string | null | undefined
  grantSourceReward(receipt: RewardReceipt): unknown
}

// ------------------------------------------------------------------ state

export interface EncounterTelegraph {
  turn: number
  stage: number
  code: string
  text: string
  icon: string
  damage: number
  /** Actor currently drawing the highest threat, `null` with no active member. */
  target: string | null
}

export interface EncounterMember {
  actor: string
  hp: number
  maxHp: number
  attack: number
  threat: number
  status: MemberStatus
  chosen: ChoiceAction | null
  absent: boolean
  guarding: boolean
  deadlineGuard: boolean
  rewardedSlots: string[]
}

export interface ManifestStage {
  id: string
  name: string
  maxHp: number
  armor: number
  pattern: string[]
}

export interface ManifestParticipant {
  actor: string
  maxHp: number
  attack: number
  threat: number
}

export interface EncounterManifest {
  formatVersion: number
  encounterId: string
  profileId: string
  seed: number
  realm: string
  site: string
  generation: number
  contentVersion: string
  encounterDef: string
  name: string
  difficulty: number
  opponentId: string
  opponentName: string
  opponentKind: OpponentKind
  storyId: string
  stages: ManifestStage[]
  participants: ManifestParticipant[]
  dropTable: DropDef[]
  peaceful: { steps: string[]; storyId: string }
  tutorial: string[]
}

export interface StrikeResult {
  actor: string
  rawDamage: number
  dealt: number
  enemyHp: number
  stage: number
}

export interface MendResult {
  actor: string
  target: string
  healed: number
}

export interface EnemyAction {
  target: string | null
  telegraphCode: string
  rawDamage: number
  damage: number
  guarded: boolean
  /** Absent when the telegraph dealt no damage. */
  targetHp?: number
}

interface TurnOutcomeBase {
  turn: number
  stageAdvanced: boolean
  damageDealt: number
  strikes: StrikeResult[]
  mends: MendResult[]
  guarded: string[]
  assistBonus: number
  memberHp: Record<string, number>
  storyGranted: boolean
  choices: Record<string, ChoiceAction | null>
}

/** Final stage defeated: the run moves to `reward`. */
export interface VictoryOutcome extends TurnOutcomeBase {
  phase: 'reward'
  won: true
  enemyDefeated: true
  enemyAction: null
  nextTurn: null
  telegraph: null
}

/** Party wiped or turn cap hit: the run moves to `retreat`. */
export interface RetreatOutcome extends TurnOutcomeBase {
  phase: 'retreat'
  won: false
  enemyDefeated: false
  enemyAction: EnemyAction | null
  nextTurn: null
  telegraph: null
  closedReason: 'defeated' | 'turn_cap'
}

/** Fight goes on: the next turn's telegraph is announced. */
export interface ContinueOutcome extends TurnOutcomeBase {
  phase: 'telegraph'
  won: false
  enemyDefeated: false
  enemyAction: EnemyAction | null
  nextTurn: number
  telegraph: EncounterTelegraph
}

export type TurnOutcome = VictoryOutcome | RetreatOutcome | ContinueOutcome

/** Full mutable encounter state owned by one `EncounterBook` (or a test). */
export interface EncounterState {
  /** Absent on state revived by `restoreEncounter` from a snapshot. */
  formatVersion?: number
  id: string
  profileId: string
  profileType: ProfileType
  seed: number
  realm: string
  site: string
  generation: number
  contentVersion: string
  encounterDef: string
  manifest: EncounterManifest
  phase: Phase
  turn: number
  enemyStage: number
  enemyHp: number
  enemyArmor: number
  telegraph: EncounterTelegraph | null
  members: Record<string, EncounterMember>
  continueRequired: boolean
  continueVotes: Record<string, boolean>
  storyGranted: boolean
  won: boolean
  peaceful: boolean
  lastResolved: TurnOutcome | null
  closedReason: ClosedReason | null
  deadlineTick: number | null
  deadlineGuards: Record<string, boolean>
  peacefulSteps: string[]
}

/** Serializable snapshot (see `snapshotFields`); a deep copy of the state. */
export type EncounterSnapshot = Omit<EncounterState, 'formatVersion'>

export interface CreateEncounterOptions {
  profileId: string
  seed: number
  realm: string
  site: string
  generation: number
  encounterDef: string
  participants: readonly string[]
  profileType?: ProfileType
  deadlineTick?: number | null
}

// --------------------------------------------------------- action results

export interface ContinueCheck {
  continued: boolean
  phase: Phase
  pending?: true
}

export interface WithdrawResult extends ContinueCheck {
  continueRequired?: boolean
}

export interface SubmitChoiceResult {
  action: Action
  duplicate: boolean
  withdraw?: WithdrawResult
}

export interface DeadlineAnnouncement {
  deadlineTick: number
  announcedAt: number
}

export interface DeadlineGuardResult {
  tick: number
  assigned: string[]
}

export interface ExitResult extends Partial<ContinueCheck> {
  phase: Phase
  remaining: number
  closedReason?: ClosedReason
}

export interface PeacefulDuplicateResult {
  duplicate: true
  phase: 'reward'
  peaceful: true
  storyId: string
}

export interface PeacefulResult {
  duplicate: false
  phase: 'reward'
  peaceful: true
  storyId: string
  lines: ContentLine[]
}

export interface SurrenderResult {
  phase: Phase
  surrendered: boolean
  closedReason?: ClosedReason
}

export type CloseResult =
  | { phase: 'closed'; duplicate: true }
  | { phase: 'closed'; duplicate: false; won: boolean; peaceful: boolean }

export interface RejoinResult {
  encounterId: string
  absent: boolean
  turn: number
}

// ------------------------------------------------------- client view models

export type ControlDisabledReason =
  | 'NOT_COLLECTING' | 'CONTINUE_VOTE_REQUIRED' | 'NOT_MEMBER' | 'NOT_ACTIVE'
  | 'ABSENT' | 'ALREADY_CHOSEN_SAME' | 'ALREADY_CHOSEN_OTHER'

export interface ControlView {
  action: Action
  label: string
  keyHint: string
  disabled: boolean
  disabledReason: ControlDisabledReason | null
}

export interface MemberView {
  actor: string
  shortId: string
  hp: number
  maxHp: number
  status: MemberStatus
  threat: number
  chosen: ChoiceAction | null
  absent: boolean
  guarding: boolean
  deadlineGuard: boolean
  rewardedSlots: string[]
}

export interface TelegraphView extends EncounterTelegraph {
  /** Screen-reader label; telegraphs never rely on color alone. */
  ariaLabel: string
  textAlternative: string
}

export interface EnemyView {
  id: string
  name: string
  stage: number
  stages: number
  stageName: string
  hp: number
  maxHp: number
  armor: number
}

export interface ClaimableReward {
  actor: string
  slot: string
  asset: NativeAsset
  amount: number
  source: RewardSource
  rewardId: string
}

export interface EncounterView {
  id: string
  phase: Phase
  turn: number
  turnCap: number
  encounterName: string
  difficulty: number
  enemy: EnemyView
  telegraph: TelegraphView | null
  members: MemberView[]
  controls: ControlView[]
  keyboardFocusOrder: Action[]
  continueRequired: boolean
  continueVotes: Record<string, boolean>
  tutorial: string[]
  failRetry: { canRetry: boolean; reason: ClosedReason | null; hint: string | null }
  storyId: string | null
  journal: EncounterJournalEntry | null
  claimable: ClaimableReward[]
  phaseSequence: Phase[]
}

export interface ClaimRequest {
  encounterId: string
  actor: string
  slot: string
  receipt: RewardReceipt
}

/** P07 visibility-projection options (re-uses `packages/safety` types, no scope). */
export type EncounterProjectionOptions = Omit<SafetyProjectionOptions, 'scope'>

export type { ProjectedItem }
