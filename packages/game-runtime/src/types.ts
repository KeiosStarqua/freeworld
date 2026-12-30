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
  inventory?: Record<string, unknown>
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

export interface RuntimeBook {
  craft: Record<string, readonly [string, number][]>
  build: Record<string, readonly [string, number][]>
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
  view: RuntimeView | null
  realm: string
  rendererInfo: RendererInfo | null
  rendererStats: RenderStatsLike | null
  quality: RenderQuality | null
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
