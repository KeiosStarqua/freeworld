// Public types for the framework-agnostic FreeWorld game runtime.
// No DOM, React, Three.js or app imports live here: the renderer and every
// browser capability arrive through injected ports (see ports.ts).
import type { Correction } from '@freeworld/ui'
import type {
  GoalState,
  IdentityGate,
  JourneyState,
  Locale,
  SelectionToken,
} from '@freeworld/ui'
import type {
  LocalReport,
} from '@freeworld/safety'
import type {
  PreferencesSnapshot,
} from '@freeworld/safety'
import type {
  OutboxRecord,
  SignedPacket,
  StagedRestore,
  MapImportPreview,
} from '@freeworld/world-client'

export type { Locale }

/** Engine callable exposed by the durable store (`store.engine`). */
export type EngineFn = (op: string, params?: Record<string, unknown>) => unknown

/** JSON Action union handled by the current rules engine (wire: docs/architecture/gameplay-wire.md). */
export interface RuntimeActionMap {
  Name: string
  Gather: [number, number]
  Craft: string
  Build: [number, number, string, string]
  Remove: [number, number]
  Tend: [number, number]
  Reap: [number, number]
  Home: [number, number]
  Nation: string
  Join: string
  Law: boolean
  Leave: null
  Offer: [string, number, string, number, string]
  Buy: string
  Cancel: string
  Realm: [string, number, number, number, boolean]
  Travel: [number, number]
  Return: null
  Design: [string, number, string, number]
  Note: [number, number, string]
  Here: [number, number, number]
  Eat: string
  Rest: [number, number]
  Respawn: null
  QuestAccept: string
  QuestClaim: string
  Inventory: RuntimeInventoryAction
  ChestStore: { x: number; z: number; item_id: string; qty: number }
  ChestTake: { x: number; z: number; item_id: string; qty: number }
  Drop: { x: number; z: number; item_id: string; qty: number }
  Pickup: { x: number; z: number; item_id: string; qty: number }
  EncounterStart: { template: string; site: string; x: number; z: number; generation: number }
  EncounterJoin: string
  EncounterBegin: string
  EncounterChoice: { encounter: string; turn: number; choice: unknown }
  EncounterResolve: { encounter: string; turn: number }
  EncounterRetreat: string
  EncounterPeaceful: { encounter: string; story_id: string }
  EncounterSettle: string
  EncounterClaim: string
  EncounterMissing: string
  EncounterRespawn: string
  VillageFound: { id: string; name: string; x: number; z: number; w: number; h: number }
  VillageExpand: { village: string; x: number; z: number; w: number; h: number }
  VillageJoin: { village: string }
  VillageRequest: { village: string }
  VillageApprove: { village: string; target: string; role: string }
  VillageReject: { village: string; target: string }
  VillageInvite: { village: string; target: string }
  VillageSetRole: { village: string; target: string; role: string }
  VillageKick: { village: string; target: string }
  VillageLeave: { village: string }
  VillageSetPolicy: { village: string; policy: RuntimeVillagePolicy }
  VillageProposeOwner: { village: string; target: string }
  VillageAcceptOwner: { village: string }
  VillageCancelOwner: { village: string }
  VillageRecover: { village: string }
  VillageDeposit: { village: string; items: Record<string, number> }
  VillageWithdraw: { village: string; items: Record<string, number>; approver: string | null }
  VillageProjectCreate: {
    village: string
    id: string
    definition: string
    x: number
    z: number
    required: Record<string, number>
  }
  VillageProjectContribute: { village: string; id: string; items: Record<string, number> }
  VillageProjectBlock: { village: string; id: string; reason: string }
  VillageProjectCancel: { village: string; id: string }
  VillageProjectComplete: { village: string; id: string }
  PartyCreate: { id: string; capacity: number }
  PartyInvite: { party: string; target: string }
  PartyAccept: { party: string }
  PartyKick: { target: string }
  PartyLeave: null
  MarketDeposit: { market: string; items: Record<string, number> }
  MarketWithdraw: { market: string; items: Record<string, number> }
  MarketOrder: {
    market: string
    id: string
    give: Record<string, number>
    want: Record<string, number>
    qty: number
    visibility: string
    expires: number | null
  }
  MarketFill: { market: string; id: string; qty: number }
  MarketCancel: { market: string; id: string }
  MarketExpire: { market: string; id: string }
  HandoffOpen: { capacity: number }
  HandoffDeposit: { items: Record<string, number> }
  HandoffWithdraw: { items: Record<string, number> }
  HandoffPropose: {
    id: string
    counterparty: string
    give: Record<string, number>
    want: Record<string, number>
    sig: string
  }
  HandoffAccept: { id: string; sig: string }
  HandoffCancel: { id: string; sig: string }
}

export interface RuntimeInventoryAction {
  MoveStack?: { from: number; to: number; count: number }
  SplitStack?: { from: number; to: number; count: number }
  MergeStack?: { from: number; to: number }
  Equip?: { slot_id: number; target: string }
  Unequip?: { from: string; to: number }
  UseItem?: { slot_id: number }
  UseTool?: {
    source: { Slot?: number; Equipped?: string }
    tool_type: string
    min_tier: number
    durability_cost: number
  }
  Repair?: { slot_id: number; units: number }
  Salvage?: { slot_id: number }
}

export interface RuntimeVillagePolicy {
  admission_open: boolean
  visitor_harvest: boolean
  visitor_build: boolean
  visitor_storage: boolean
  visitor_door: boolean
  steward_recovery_ticks: number
}

/** Inventory slot projection (Player.inventory). */
export interface RuntimeInventorySlot {
  slot_id?: number
  item_id?: string
  qty?: number
  quality?: number
  instance_id?: string | null
  durability?: number
  [key: string]: unknown
}

export interface RuntimeUniqueItem {
  instance_id?: string
  item_id?: string
  durability?: number
  quality?: number
  binding?: string | null
  metadata_hash?: string
  [key: string]: unknown
}

export interface RuntimeInventory {
  owner?: string
  capacity_slots?: number
  weight_limit_100?: number
  weight_100?: number
  slots?: Record<string, RuntimeInventorySlot> | RuntimeInventorySlot[]
  unique_items?: Record<string, RuntimeUniqueItem>
  equipment?: Record<string, unknown>
  revision?: number
  [key: string]: unknown
}

export interface RuntimeDrop {
  drop_id?: string
  owner?: string
  item_id?: string
  qty?: number
  quality?: number
  unique?: unknown
  [key: string]: unknown
}

export interface RuntimeSiteDescriptor {
  id: string
  template?: number
  template_id?: string
  name?: string
  x: number
  y?: number
  z: number
  safe_zone?: boolean
  discovery_radius?: number
  encounter_template_id?: string | null
  [key: string]: unknown
}

export interface RuntimeWildlifeDescriptor {
  id: string
  template?: number
  wildlife_id?: string
  species?: string
  behavior?: string
  x: number
  y?: number
  z: number
  chunk_x?: number
  chunk_z?: number
  hp?: number
  encounter_template_id?: string | null
  [key: string]: unknown
}

export interface RuntimeRewardEntry {
  reward_id?: string
  player_pk?: string
  bundle?: { item_id?: string; qty?: number }[] | Record<string, number>
  status?: string
  escrow_bundle?: { item_id?: string; qty?: number }[] | Record<string, number>
  [key: string]: unknown
}

export interface RuntimeCombatant {
  pk?: string
  hp?: number
  max_hp?: number
  stamina?: number
  max_stamina?: number
  status?: string
  missing?: boolean
  missing_turns?: number
  contribution?: number
  threat?: number
  [key: string]: unknown
}

export interface RuntimeEncounter {
  id: string
  template_id?: string
  difficulty?: number
  target?: {
    world?: string
    realm?: string
    site?: string
    template?: string
    x?: number
    z?: number
    enemy_generation?: number
  }
  phase?: string
  turn?: number
  turn_cap?: number
  max_participants?: number
  enemy?: {
    template?: string
    hp?: number
    max_hp?: number
    stamina?: number
    max_stamina?: number
    status?: string
    telegraph?: {
      turn?: number
      code?: string
      damage?: number
      stamina_cost?: number
      stamina_gain?: number
      target?: string | null
    } | null
  }
  participants?: Record<string, RuntimeCombatant>
  choices?: Record<string, unknown>
  reward_state?: {
    material_rewards_granted?: boolean
    generation_consumed?: boolean
    rewards?: Record<string, RuntimeRewardEntry>
    claimed_reward_ids?: string[]
  }
  story_granted?: boolean
  peaceful?: boolean
  peaceful_story_id?: string | null
  closed_reason?: string | null
  [key: string]: unknown
}

export interface RuntimeEncounters {
  encounters?: Record<string, RuntimeEncounter>
  active_by_actor?: Record<string, string>
  active_by_target?: Record<string, string>
  consumed_generations?: string[]
  max_participants?: number
  [key: string]: unknown
}

export interface RuntimeProject {
  id: string
  definition_id?: string
  target?: [number, number]
  required?: Record<string, number>
  funded?: Record<string, number>
  contributors?: Record<string, Record<string, number>>
  status?: string
  blocked_reason?: string | null
  completion_effect?: string | null
  [key: string]: unknown
}

export interface RuntimeVillage {
  id: string
  founder_pk?: string
  name?: string
  claim?: [number, number][]
  policy_version?: number
  policy?: RuntimeVillagePolicy
  roles?: Record<string, string>
  membership_requests?: string[]
  treasury?: Record<string, number>
  projects?: Record<string, RuntimeProject>
  pending_owner?: unknown
  last_active_tick?: number
  revision?: number
  [key: string]: unknown
}

export interface RuntimeVillages {
  land?: { roads?: unknown; spawns?: unknown }
  villages?: Record<string, RuntimeVillage>
  revision?: number
  [key: string]: unknown
}

export interface RuntimeParty {
  id: string
  leader?: string
  members?: string[]
  invited?: string[]
  capacity?: number
  version?: number
  [key: string]: unknown
}

export interface RuntimeParties {
  parties?: Record<string, RuntimeParty>
  membership?: Record<string, string>
  revision?: number
  [key: string]: unknown
}

export interface RuntimeOrder {
  id: string
  market_id?: string
  seller_pk?: string
  escrow_bundle?: Record<string, number>
  want_bundle?: Record<string, number>
  escrow_remaining?: Record<string, number>
  quantity?: number
  filled?: number
  status?: string
  created_tick?: number
  expires_at_tick?: number | null
  version?: number
  visibility?: string
  [key: string]: unknown
}

export interface RuntimeMarket {
  id: string
  orders?: Record<string, RuntimeOrder>
  accounts?: Record<string, Record<string, number>>
  revision?: number
  [key: string]: unknown
}

export interface RuntimeHandoffOffer {
  terms?: {
    id?: string
    proposer?: string
    counterparty?: string
    give?: Record<string, number>
    want?: Record<string, number>
  }
  proposer_sig?: string
  counterparty_sig?: string | null
  status?: string
  version?: number
  [key: string]: unknown
}

export interface RuntimeHandoffs {
  accounts?: Record<string, { items?: Record<string, number>; capacity?: number }>
  offers?: Record<string, RuntimeHandoffOffer>
  revision?: number
  [key: string]: unknown
}

/** Optional additive survival projection from newer rules engines. */
export interface RuntimeSurvival {
  hp?: number
  hunger?: number
  stamina?: number
  status?: string
  effort_counter?: number
  spawn_anchor?: { realm?: string; x?: number; z?: number } | unknown
  [key: string]: unknown
}

export interface RuntimeSkillProgress {
  skill_id?: string
  xp?: number
  unlocked_milestones?: readonly string[] | unknown
  [key: string]: unknown
}

export interface RuntimeQuestProgress {
  quest_id?: string
  version?: number
  objective_counters?: Record<string, number>
  objective_requirements?: Record<string, number>
  completed?: boolean
  claimed?: boolean
  claim_effect_id?: string | null
  [key: string]: unknown
}

/** Optional additive progression projection from newer rules engines. */
export interface RuntimeProgress {
  skills?: Record<string, RuntimeSkillProgress | undefined>
  active_quests?: Record<string, RuntimeQuestProgress | undefined>
  completed_quests?: readonly string[] | Record<string, unknown>
  unlocked?: readonly string[] | Record<string, unknown>
  [key: string]: unknown
}

/** Runtime view shapes (loose where the WASM engine projection is dynamic). */
export interface RuntimePlayer {
  name?: string
  realm?: string
  bag?: Record<string, number>
  parked?: Record<string, number>
  homes?: Record<string, readonly [number, number] | number[]>
  memberships?: Record<string, string>
  economyGroup?: string
  activeGroup?: string
  homeGroup?: string
  survival?: RuntimeSurvival
  progress?: RuntimeProgress
  equipment?: Record<string, unknown>
  inventory?: RuntimeInventory
  unique_items?: Record<string, unknown>
  durability?: Record<string, unknown>
  [key: string]: unknown
}

export interface RuntimeBuilding {
  kind: string
  by: string
  label?: string
  growth?: number
  x: number
  z: number
  [key: string]: unknown
}

export interface RuntimeTrade {
  by: string
  give: string
  n: number
  want: string
  count: number
  title: string
}

export interface RuntimeNation {
  name: string
  closed?: boolean
}

export interface RuntimeRealm {
  name: string
  seed: number | string
  grow: number
  yield_rate: number
  commons?: boolean
  buildings: Record<string, RuntimeBuilding>
  notes: Record<string, unknown>
  cleared?: Iterable<string> | Record<string, unknown>
  trades?: Record<string, RuntimeTrade>
  nations?: Record<string, RuntimeNation>
  containers?: Record<string, RuntimeInventory>
  drops?: Record<string, RuntimeDrop[]>
  [key: string]: unknown
}

export interface RuntimeDesign {
  name?: string
  by: string
  style: number
  material: string
  amount: number
}

export interface RuntimeGame {
  players: Record<string, RuntimePlayer | undefined>
  realms: Record<string, RuntimeRealm | undefined>
  designs?: Record<string, RuntimeDesign>
  history: HistoryEntry[]
  encounters?: RuntimeEncounters
  villages?: RuntimeVillages
  parties?: RuntimeParties
  markets?: Record<string, RuntimeMarket>
  handoffs?: RuntimeHandoffs
  [key: string]: unknown
}

/** One accepted history row `[actionId, by, realm, label]`. */
export type HistoryEntry = readonly [id: string, by: string, world: unknown, label: string]

export type RuntimeVisitor = readonly [number, string, number, number, number]

export interface RuntimeView {
  game: RuntimeGame
  rejected: Record<string, string | undefined>
  tip?: string
  visitors: Record<string, RuntimeVisitor | unknown>
  [key: string]: unknown
}

export interface RuntimeBookQuestObjective {
  event?: string
  id?: string
  required?: number
  [key: string]: unknown
}

export interface RuntimeBookQuest {
  id: string
  version?: number
  prerequisites?: string[]
  objectives?: RuntimeBookQuestObjective[]
  rewards?: unknown
  scope?: string
  repeat_policy?: string
  source?: string
  [key: string]: unknown
}

export interface RuntimeBookSkillMilestone {
  id?: string
  skill?: string
  level?: number
  perk?: unknown
  [key: string]: unknown
}

export interface RuntimeBookSkills {
  maxLevel?: number
  xpThresholds?: number[]
  ids?: string[]
  milestones?: RuntimeBookSkillMilestone[]
  [key: string]: unknown
}

export interface RuntimeBook {
  craft: Record<string, readonly [string, number][]>
  build: Record<string, readonly [string, number][]>
  quests?: RuntimeBookQuest[]
  skills?: RuntimeBookSkills
  [key: string]: unknown
}

/** Renderer info subset the runtime derives HUD/commands from. */
export interface RendererInfo {
  target: [number, number]
  resource: number
  height: number
  /** Canonical resource code at an arbitrary tile (0 when unloaded/blocked). */
  resourceAt?: (x: number, z: number) => number
  pos: [number, number]
  dir: number
  yaw: number
  peers: string[]
  travelers: [string, number, number][]
  distance: number
}

export interface RenderQuality {
  level: number
  name: string
  manual: boolean
}

export type LightPreset='Day'|'Dawn'|'Dusk'|'Night'
export interface RenderStatsLike {
  lighting?:LightPreset
  style?: 'original' | 'strata'
  context?: {active:boolean}
  counters?: Record<string,number>
  frame?: { p95?: number }
  quality?: { name?: string; level?: number; manual?: boolean; config?: unknown }
  chunks?: { chunks?: number; meshCount?: number; pending?:number; provisional?:number }
  reducedMotion?: boolean
  [key: string]: unknown
}

/**
 * Structural renderer port. The app injects the Three.js implementation
 * (`@freeworld/renderer-three`); the runtime never imports that package.
 */
export interface GameRenderer {
  setLighting?(value:LightPreset):void
  setStyle?(style: 'original' | 'strata'): void
  set(view: unknown, realm: string, me: string, where?: readonly number[] | null): void
  start(): void
  moveKey(e: { code: string; repeat?: boolean }): void
  stop(): void
  stick: { x: number; z: number }
  drawMap(canvas: unknown, big?: boolean): void
  info(): RendererInfo
  goToPeer(key: string): boolean
  go(x: number, z: number): void
  zoom(step: number): void
  goHome(): boolean
  stats(): RenderStatsLike
  getQuality(): RenderQuality
  setQuality(value: string | number | null): unknown
  setKeymap(next: unknown): unknown
  setReducedMotion(value: boolean): boolean
  dispose?(): void
}

export interface StreamChunkDataLike {
  cx: number
  cz: number
  size: number
  halo: number
  heights: ArrayLike<number>
  biomes: ArrayLike<number>
  materials: ArrayLike<number>
  water: ArrayLike<number>
  entities: readonly {
    id: string
    template: number
    x: number
    y: number
    z: number
    rot: number
    scale: number
  }[]
}

export interface ChunkSource {
  loadChunk(cx:number,cz:number):Promise<StreamChunkDataLike>
  subscribe?(receive:(chunk:StreamChunkDataLike)=>void):()=>void
}
export interface RendererFactoryOptions {
  container: unknown
  runtime: { engine: EngineFn }
  onChange: () => void
  /** Present for World Storage v1 streamed worlds; absent for legacy fixed-grid worlds. */
  stream?: ChunkSource
}

export interface RuntimeWorldInfo {
  kind: 'ws1' | 'v1'
  worldId: string
  epoch: number
  seed: string
  key: string
  domain: string
  terrainProfile?: 'fw-geography-1' | 'strata-terrace-1'
}

export interface RuntimeWorldEditStatus {
  available: boolean
  authorized: boolean
  reason?: string | null
  pendingTerrain?: number
  pendingEntities?: number
  lastEdit?: string | null
  lastError?: string | null
}

/** Chat snapshot shown by the UI. */
export interface ChatMessageEntry {
  id: string
  author: string
  name?: string
  text: string
  own: boolean
  history?: boolean
}

export interface ChatTabSnapshot {
  id: 'world' | 'device'
  available: boolean
  status: string
  canSend: boolean
  statusKey: string
  noticeKey: string | null
  error: string | null
}

export interface ChatSnapshot {
  open: boolean
  tab: 'world' | 'device'
  unread: { world: number; device: number }
  active: ChatTabSnapshot
  world: ChatTabSnapshot
  device: ChatTabSnapshot
  messages: ChatMessageEntry[]
}

export interface PendingImportSnapshot {
  text: string
  preview: MapImportPreview
  shared: boolean
}

export interface AdapterStateSnapshot {
  selectedListingId: string | null
  pendingImport: PendingImportSnapshot | null
  stagedRestore: StagedRestore | null
  selectedTarget: { kind: string; value: unknown; token: SelectionToken } | null
  lastActionId: string | null
}

export interface SessionSummary {
  active: boolean
  pk: string
  key: string
  domain: string
  shared: boolean
  temporary: boolean
  mode: string
  presenceEnabled: boolean
  presenceAvailable: boolean
  presenceDisclosure: string
  storageAvailable: boolean
  stats: Record<string, unknown> | null
}

export interface NoticeState {
  message: string
  hold: boolean
  seq: number
}

export interface AnnouncementState {
  message: string
  alarm: boolean
  seq: number
}

export interface HarvestState {
  target: [number, number]
  resource: number
  progress: number
}

export interface CorrectionWithMessage extends Correction {
  message: string
}

export interface EncounterSnapshot {
  activeId: string | null
  view: Record<string, unknown> | null
  journal: Record<string, unknown> | null
}

/** Complete serializable presentation state held by the runtime store. */
export interface RuntimeState {
  status: 'idle' | 'starting' | 'ready' | 'error'
  error: string | null
  locale: Locale
  profileKind: string
  startOpen: boolean
  activePanel: string
  sound: boolean
  reducedMotion: boolean
  rebinding: string
  keymap: { bindings: Record<string, string[]> }
  journey: JourneyState
  gate: IdentityGate
  session: SessionSummary
  worldInfo: RuntimeWorldInfo | null
  worldEdit: RuntimeWorldEditStatus
  view: RuntimeView | null
  realm: string
  rendererInfo: RendererInfo | null
  rendererStats: RenderStatsLike | null
  quality: RenderQuality | null
  harvest: HarvestState | null
  encounterRegistry: unknown | null
  goal: unknown | null
  goalState: GoalState
  taskDismissed: boolean
  book: RuntimeBook | null
  confirmedBag: Record<string, number> | null
  outboxRecords: OutboxRecord[]
  pendingCount: number
  failures: unknown[]
  prefs: PreferencesSnapshot
  notice: NoticeState | null
  announcement: AnnouncementState | null
  corrections: CorrectionWithMessage[]
  correctionDismissed: string[]
  reportDraft: LocalReport | null
  pendingRestorePk: string | null
  adapter: AdapterStateSnapshot
  encounter: EncounterSnapshot
  chat: ChatSnapshot
  renderEpoch: number
  preventUnload: boolean
}

export interface StoredSession {
  closed?: () => void
  close(): void
  engine: EngineFn
  readonly pk: string
  readonly temporary: boolean
  readonly stats: Record<string, unknown>
  readonly outbox: {
    outstanding(): OutboxRecord[]
  }
  readonly presence: {
    enabled: boolean
    disclosure: string
    resumed: boolean
    optIn(): void
    optOut(): void
    resume(): Promise<unknown>
  } | null
  readonly chat: ChatChannelLike | null
  readonly worldChat: ChatChannelLike | null
  readonly failures: unknown[]
  readonly storage: { available?: boolean } | null
  readonly state: { view: RuntimeView; [key: string]: unknown }
  readonly shared: boolean
  readonly key: string
  readonly domain: string
  readonly mode: string
  act(action: unknown): Promise<unknown>
  heartbeat(pos: readonly number[], dir: number, extra?: Record<string, unknown>): Promise<unknown>
  presenceUpdate?(pos: readonly number[], dir: number): Promise<unknown>
  reconcile(trigger?: string, opts?: Record<string, unknown>): Promise<unknown>
  export(): string
  previewImport(text: string, opts?: Record<string, unknown>): Promise<{ preview: MapImportPreview; commit?: () => Promise<unknown> }>
  import(text: string, opts?: Record<string, unknown>): Promise<unknown>
  backup(password: string): Promise<string>
  stageRestore(text: string, password: string, opts?: Record<string, unknown>): Promise<StagedRestore>
  commitRestore(staged: StagedRestore, opts?: { confirmed?: boolean }): Promise<unknown>
  cancelRestore(staged: StagedRestore): unknown
}

export interface ChatChannelLike {
  readonly status: string
  messages(): ChatMessageEntry[]
  history: { items: ChatMessageEntry[] }
  setPreferences(prefs: unknown): void
  onMessage(listener: (entry: ChatMessageEntry) => void): () => void
  onStatus(listener: () => void): () => void
  send(text: string, opts?: { name?: string }): Promise<unknown>
}

export type {
  IdentityGate,
  JourneyState,
  SelectionToken,
  StagedRestore,
  LocalReport,
  PreferencesSnapshot,
  GoalState,
  OutboxRecord,
  SignedPacket,
  MapImportPreview,
}
