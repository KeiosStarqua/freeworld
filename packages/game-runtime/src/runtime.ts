// FreeWorld game runtime: session lifecycle, commands, chat/presence wiring,
// corrections, safety, economy/encounter projections and the zustand vanilla
// presentation store. Framework-agnostic: no DOM, React, Three.js or app code.
import { createStore } from 'zustand/vanilla'
import type { StoreApi } from 'zustand/vanilla'
import {
  ChatError,
  EncounterPreview,
  SelectionGuard,
  chatReportInput,
  chooseNextGoal,
  confirmIdentity,
  createActionAdapter,
  createDraftStore,
  createGoalState,
  createIdentityGate,
  createJourneyState,
  createLocalReport,
  createPreferences,
  detectCorrections,
  dismissGoal,
  exportReport,
  journeyReduce,
  loadEncounterRegistry,
  newIdentity,
  normalizeLocale,
  resetProfileScopedUi,
  session,
  starterGoalModel,
  translateError,
  travelerLabel,
  t,
  validateMapImport,
  gridLookup,
  signMessage,
} from './ui.ts'
import { loadKeymap, prefersReducedMotion, saveKeymap } from './input.ts'
import encountersRaw from '../../../content/encounters/registry.json' with { type: 'json' }
import reedRaw from '../../../examples/Reed-Landing.json' with { type: 'json' }
import type { RuntimePorts, StoragePort, Ws1PatchStatus } from './ports.ts'
import type {
  AdapterStateSnapshot,
  AnnouncementState,
  ChatChannelLike,
  ChatMessageEntry,
  ChatSnapshot,
  ChatTabSnapshot,
  CorrectionWithMessage,
  EncounterSnapshot,
  EngineFn,
  GameRenderer,
  GoalState,
  HarvestState,
  IdentityGate,
  JourneyState,
  LocalReport,
  MapImportPreview,
  NoticeState,
  OutboxRecord,
  PreferencesSnapshot,
  RendererInfo,
  RenderQuality,
  RenderStatsLike,
  RuntimeBook,
  RuntimeRealm,
  RuntimeSiteDescriptor,
  RuntimeState,
  RuntimeView,
  RuntimeWildlifeDescriptor,
  RuntimeVillagePolicy,
  SelectionToken,
  SessionSummary,
  StagedRestore,
  StoredSession,
} from './types.ts'
import type { StringKey } from '@freeworld/ui'
import { openDurableStorage, type Identity } from '@freeworld/world-client'
import {
  WorldGenerator,
  WorldStorageNode,
  WorldStreamer,
  codeHash,
  contractKeyBase58,
  openBrowserWorldStorage,
  PresenceContractTransport,
  resolveWorld,
  encodeParams,
  gameDomain,
  terraceGameDomain,
  gameParams,
  openWorldCache,
  resolveChunk,
  toHex,
  fromHex,
  bytesEqual,
  defaultWorld,
  canWrite as canWriteWorld,
  createWorldEditController,
  type BrowserWorldStorage,
  type PatchReader,
  type WorldEditController,
  type WorldStorageNodeLike,
} from '@freeworld/world-storage'
import type {
  RuntimeWorldEditStatus,
  RuntimeWorldInfo,
  StreamChunkDataLike,ChunkSource,LightPreset,
} from './types.ts'
import * as selectors from './selectors.ts'

const TAB_ORDER = ['Pack', 'Craft', 'Build', 'Village', 'Market', 'Map', 'Worlds', 'Journal']
const QUALITY_NAMES = ['high', 'shadow-512', 'shadow-256', 'dpr-1.25', 'dpr-1.0', 'foliage-low']
const TREE_RESOURCES = new Set([1, 5])
const TREE_HARVEST_MS = 2000
const HARVEST_TICK_MS = 50

const coded = (code: string, message?: string): Error => {
  const err = Error(message || code) as Error & { code?: string }
  err.code = code
  return err
}

interface LocalPreferencesLike {
  snapshot(): PreferencesSnapshot
  mute(pk: unknown): unknown
  unmute(pk: unknown): unknown
  block(pk: unknown): unknown
  unblock(pk: unknown): unknown
  filterReason(opts?: { author?: unknown; category?: unknown }): string | null
  isMuted(pk: unknown): boolean
  isBlocked(pk: unknown): boolean
}

interface ActionOut {
  ok: boolean
  code?: string
  message?: string
  id?: string | null
  label?: string
  action?: unknown
  committed?: boolean
  error?: unknown
}

interface ActionAdapterLocal {
  state: {
    selectedListingId: string | null
    pendingImport: { text: string; preview: MapImportPreview; shared: boolean } | null
    stagedRestore: StagedRestore | null
    lastActionId: string | null
    lastCorrection: unknown
    selectedTarget: { kind: string; value: unknown; token: SelectionToken } | null
  }
  act(action: unknown, options?: Record<string, unknown>): Promise<ActionOut>
  buy(listingId: string): Promise<ActionOut>
  cancelListing(listingId: string): Promise<ActionOut>
  selectListing(id: string | null): string | null
  selectTarget(value: unknown, kind?: string): SelectionToken
  teleport(fn?: () => unknown): { epoch: number; result: unknown }
  retry(correction: unknown, opts?: { consent?: boolean }): Promise<ActionOut>
  stageRestore(text: string, password: string): Promise<ActionOut & { staged?: StagedRestore }>
  confirmRestore(opts?: { confirmed?: boolean; confirmFn?: ((message: string) => boolean) | null }): Promise<ActionOut>
  cancelRestore(): ActionOut
  backupTraveler(password: string): Promise<{ ok: boolean; file?: string; message?: string; code?: string }>
  exportMap(): { ok: boolean; text?: string; message?: string }
  stageImport(text: string): Promise<{ ok: boolean; preview?: MapImportPreview }>
  confirmImport(opts?: { confirmed?: boolean; confirmFn?: ((message: string) => boolean) | null }): Promise<ActionOut>
  local(fn: () => unknown, opts?: { renderNow?: boolean }): { ok: boolean; result?: unknown }
  guardSpend(): string | null
  getActionsById(): Map<string, unknown>
  resetProfileScoped(): void
}

interface EncounterPreviewLike {
  id: string | null
  start(id: string, opts?: { peaceful?: boolean }): string
  choose(action: string): unknown
  resolve(): unknown
  close(): unknown
  retry(): string | null
  view(): Record<string, unknown> | null
  journal(options: unknown): Record<string, unknown> | null
}

export interface CreateGameRuntimeOptions {
  ports?: RuntimePorts
}

export interface RuntimeCommands {
  // lifecycle & session
  start(): Promise<void>
  startSession(options?: { profileKind?: string; reed?: boolean; sharedOverride?: boolean | null }): Promise<void>
  chooseStart(action: 'solo' | 'shared' | 'restore' | 'reed' | 'legacy'): Promise<void>
  useWorldStorage(): Promise<void>
  useTerraceTestWorld(): Promise<void>
  leaveTerraceTestWorld(): Promise<void>
  openStart(): void
  closeStart(): void
  openPanel(name: string): void
  closePanel(): void
  togglePanel(name: string): void
  refreshPanel(): void
  setLocale(next: string): void
  confirmConsent(): void
  setDraft(key: string, value: string): void
  selectionToken(value: unknown, kind?: string): SelectionToken
  // gameplay
  act(action: unknown, options?: Record<string, unknown>): Promise<ActionOut>
  doAction(action: unknown, exit?: boolean, options?: Record<string, unknown>): Promise<ActionOut>
  checkReach(): void
  interact(): Promise<ActionOut | null>
  gather(target: [number, number], opts?: { check?: boolean; selectionToken?: SelectionToken; timed?: boolean }): Promise<ActionOut>
  harvest(target: [number, number]): Promise<ActionOut>
  water(target: [number, number]): Promise<ActionOut>
  travel(target: [number, number]): Promise<ActionOut>
  craft(recipe: string): Promise<ActionOut>
  eat(item: string): Promise<ActionOut>
  rest(): Promise<ActionOut>
  respawn(): Promise<ActionOut>
  acceptQuest(id: string): Promise<ActionOut>
  claimQuest(id: string): Promise<ActionOut>
  // inventory, equipment, drops and chests
  moveStack(from: number, to: number, count: number): Promise<ActionOut>
  splitStack(from: number, to: number, count: number): Promise<ActionOut>
  mergeStack(from: number, to: number): Promise<ActionOut>
  equip(slotId: number, target: string): Promise<ActionOut>
  unequip(from: string, to: number): Promise<ActionOut>
  useItem(slotId: number): Promise<ActionOut>
  repair(slotId: number, units: number): Promise<ActionOut>
  salvage(slotId: number): Promise<ActionOut>
  dropItem(item: string, qty: number): Promise<ActionOut>
  pickupItem(item: string, qty: number): Promise<ActionOut>
  chestStore(x: number, z: number, item: string, qty: number): Promise<ActionOut>
  chestTake(x: number, z: number, item: string, qty: number): Promise<ActionOut>
  build(tile: [number, number], kind: string, arg?: string, opts?: { selectionToken?: SelectionToken }): Promise<ActionOut>
  placeDesign(tile: [number, number], design: string, opts?: { selectionToken?: SelectionToken }): Promise<ActionOut>
  remove(tile: [number, number], opts?: { selectionToken?: SelectionToken }): Promise<ActionOut | null>
  postNote(tile: [number, number], text: string, opts?: { selectionToken?: SelectionToken }): Promise<ActionOut>
  setName(name: string): Promise<ActionOut>
  markHome(): Promise<ActionOut>
  recallHome(): void
  setLaw(closed: boolean): Promise<ActionOut>
  joinNation(founder: string): Promise<ActionOut>
  leaveNation(): Promise<ActionOut>
  foundNation(name: string): Promise<ActionOut>
  postListing(input: { give: string; n: number; want: string; count: number; title: string }): Promise<ActionOut>
  buyListing(id: string): Promise<ActionOut>
  cancelListing(id: string): Promise<ActionOut>
  selectListing(id: string | null): void
  createRealm(input: { name: string; seed: number; yieldRate: number; grow: number; open: boolean }): Promise<ActionOut>
  publishDesign(input: { name: string; shape: number; ingredient: string; cost: number }): Promise<ActionOut>
  // traveler / map import-export
  backupTraveler(password: string): Promise<{ ok: boolean; file?: string; message?: string; code?: string }>
  stageRestore(text: string, password: string): Promise<ActionOut & { staged?: StagedRestore }>
  confirmRestore(): Promise<ActionOut>
  cancelRestore(): void
  restoreFromFile(text: string, password: string): Promise<ActionOut>
  exportMap(): { ok: boolean; text?: string; message?: string }
  exportArchive(): { ok: boolean; text?: string; message?: string }
  stageImport(text: string): Promise<{ ok: boolean; preview?: MapImportPreview }>
  confirmImport(): Promise<ActionOut>
  cancelImport(): void
  reconcile(): Promise<void>
  togglePresence(): void
  // safety
  mute(pk: string): void
  unmute(pk: string): void
  block(pk: string): void
  unblock(pk: string): void
  createReport(input: { category?: string; reasonCode?: string; subjectId: string; details?: string }): void
  exportReport(): void
  reportFromChat(action: 'mute' | 'block' | 'report', entryId: string): void
  // corrections & goals
  dismissCorrection(): void
  chooseGoal(code: string): void
  toggleTaskDismissed(): void
  hideTip(): void
  // local P10 preview (sandbox/debug only; authoritative encounters below)
  startEncounter(id: string, opts?: { peaceful?: boolean }): void
  chooseEncounter(action: string): void
  resolveEncounter(): void
  retryEncounter(): void
  closeEncounter(): void
  // authoritative encounters
  startWorldEncounter(input?: { template?: string; site?: string; x?: number; z?: number; generation?: number }): Promise<ActionOut>
  joinEncounter(id: string): Promise<ActionOut>
  beginEncounter(id: string): Promise<ActionOut>
  encounterChoice(id: string, turn: number, choice: unknown): Promise<ActionOut>
  resolveEncounterAction(id: string, turn: number): Promise<ActionOut>
  retreatEncounter(id: string): Promise<ActionOut>
  peacefulEncounter(id: string, storyId: string): Promise<ActionOut>
  settleEncounter(id: string): Promise<ActionOut>
  claimEncounter(id: string): Promise<ActionOut>
  missingEncounter(id: string): Promise<ActionOut>
  respawnEncounter(id: string): Promise<ActionOut>
  // bounded terrain/entity edits (when the world's writers allowlist includes this traveler)
  editWorldTerrain(input: { layer: number; value: number; tile?: [number, number] }): Promise<{
    ok: true
    layer: number
    value: number
    tile: [number, number]
  }>
  editWorldEntity(input: {
    template: number
    state: 0 | 1
    slot?: number
    page?: number
    rot?: number
    scale?: number
    entityId?: string
    tile?: [number, number]
  }): Promise<{ ok: true; slot: number; page: number; state: 0 | 1; tile: [number, number] }>
  retryWorldEdits(tile?: [number, number]): Promise<{ ok: true; terrain: number; entities: number }>
  // villages, projects and governance
  foundVillage(input: { id?: string; name?: string; x?: number; z?: number; w?: number; h?: number }): Promise<ActionOut>
  expandVillage(village: string, x: number, z: number, w: number, h: number): Promise<ActionOut>
  joinVillage(village: string): Promise<ActionOut>
  requestVillage(village: string): Promise<ActionOut>
  approveVillage(village: string, target: string, role?: string): Promise<ActionOut>
  rejectVillage(village: string, target: string): Promise<ActionOut>
  inviteVillage(village: string, target: string): Promise<ActionOut>
  setVillageRole(village: string, target: string, role: string): Promise<ActionOut>
  kickVillage(village: string, target: string): Promise<ActionOut>
  leaveVillage(village: string): Promise<ActionOut>
  setVillagePolicy(village: string, policy: RuntimeVillagePolicy): Promise<ActionOut>
  proposeVillageOwner(village: string, target: string): Promise<ActionOut>
  acceptVillageOwner(village: string): Promise<ActionOut>
  cancelVillageOwner(village: string): Promise<ActionOut>
  recoverVillage(village: string): Promise<ActionOut>
  depositVillage(village: string, items: Record<string, number>): Promise<ActionOut>
  withdrawVillage(village: string, items: Record<string, number>, approver?: string | null): Promise<ActionOut>
  createVillageProject(
    village: string,
    input: { id: string; definition: string; x: number; z: number; required: Record<string, number> },
  ): Promise<ActionOut>
  contributeVillageProject(village: string, id: string, items: Record<string, number>): Promise<ActionOut>
  blockVillageProject(village: string, id: string, reason: string): Promise<ActionOut>
  cancelVillageProject(village: string, id: string): Promise<ActionOut>
  completeVillageProject(village: string, id: string): Promise<ActionOut>
  // parties
  createParty(id: string, capacity?: number): Promise<ActionOut>
  inviteParty(party: string, target: string): Promise<ActionOut>
  acceptParty(party: string): Promise<ActionOut>
  kickParty(target: string): Promise<ActionOut>
  leaveParty(): Promise<ActionOut>
  // markets
  depositMarket(market: string, items: Record<string, number>): Promise<ActionOut>
  withdrawMarket(market: string, items: Record<string, number>): Promise<ActionOut>
  createMarketOrder(
    market: string,
    input: {
      id: string
      give: Record<string, number>
      want: Record<string, number>
      qty: number
      visibility?: string
      expires?: number | null
    },
  ): Promise<ActionOut>
  fillMarketOrder(market: string, id: string, qty: number): Promise<ActionOut>
  cancelMarketOrder(market: string, id: string): Promise<ActionOut>
  expireMarketOrder(market: string, id: string): Promise<ActionOut>
  // signed handoffs
  openHandoff(capacity?: number): Promise<ActionOut>
  depositHandoff(items: Record<string, number>): Promise<ActionOut>
  withdrawHandoff(items: Record<string, number>): Promise<ActionOut>
  proposeHandoff(input: {
    id: string
    counterparty: string
    give: Record<string, number>
    want: Record<string, number>
  }): Promise<ActionOut>
  acceptHandoff(id: string): Promise<ActionOut>
  cancelHandoff(id: string): Promise<ActionOut>
  // chat
  setChatOpen(open: boolean): void
  setChatTab(tab: 'world' | 'device'): void
  sendChat(text: string): Promise<{ ok: boolean; clearInput: boolean }>
  // settings / motion / input
  toggleSound(): void
  setReducedMotion(value: boolean): void
  toggleReducedMotion(): void
  cycleQuality(): void
  setGraphics(style:'original'|'strata',quality?:string,lighting?:LightPreset):void
  beginRebind(action: string): void
  resetKeymap(): void
  handleKeyDown(ev: KeyInput): KeyHandleResult
  moveKey(ev: { code: string; repeat?: boolean }): void
  stopMovement(): void
  setStick(x: number, z: number): void
  zoom(step: number): void
  walkTo(x: number, z: number): void
  walkToPeer(pk: string): void
  drawMap(canvas: unknown, big?: boolean): void
}

export interface KeyInput {
  key: string
  code: string
  repeat?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  metaKey?: boolean
  defaultPrevented?: boolean
  editable?: boolean
  onCanvas?: boolean
}

export interface KeyHandleResult {
  preventDefault: boolean
  focusChat: boolean
  handled: boolean
}

export interface GameRuntime {
  store: StoreApi<RuntimeState>
  commands: RuntimeCommands
  selectors: typeof selectors
  readonly session: StoredSession | null
  start(): Promise<void>
  dispose(): void
  attachRenderer(container: unknown): void
  getRenderer(): GameRenderer | null
  getActionsAdapter(): ActionAdapterLocal | null
  getWs1PatchStatus(): Ws1PatchStatus
  tr(key: string, params?: Record<string, unknown>): string
  errText(error: unknown, params?: Record<string, unknown>): string
  notice(message: string, hold?: boolean): void
  getDraft(key: string): string
  draftSnapshot(): Record<string, string>
  who(pk: string): string
  labels(): { resources: readonly string[]; descriptions: Readonly<Record<string, string>> }
  sitesNear(x: number, z: number, radius?: number): RuntimeSiteDescriptor[]
  wildlifeInChunk(cx: number, cz: number): RuntimeWildlifeDescriptor[]
}

export interface RuntimeHandoffTerms {
  id: string
  proposer: string
  counterparty: string
  give: Record<string, number>
  want: Record<string, number>
}

const canonicalBundle = (items: Record<string, number>): string => {
  const sorted = Object.keys(items)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${Math.max(0, Math.floor(Number(items[key]) || 0))}`)
  return `{${sorted.join(',')}}`
}

/** Canonical `serde_json::to_vec(&HandoffTerms)` bytes (field order + BTreeMap keys). */
export function canonicalHandoffBytes(terms: RuntimeHandoffTerms): Uint8Array {
  const text =
    `{"id":${JSON.stringify(terms.id)},` +
    `"proposer":${JSON.stringify(terms.proposer)},` +
    `"counterparty":${JSON.stringify(terms.counterparty)},` +
    `"give":${canonicalBundle(terms.give)},` +
    `"want":${canonicalBundle(terms.want)}}`
  return new TextEncoder().encode(text)
}

function emptySession(): SessionSummary {
  return {
    active: false,
    pk: '',
    key: '',
    domain: '',
    shared: false,
    temporary: false,
    mode: '',
    presenceEnabled: true,
    presenceAvailable: false,
    presenceDisclosure: '',
    storageAvailable: false,
    stats: null,
  }
}

function emptyAdapterState(): AdapterStateSnapshot {
  return {
    selectedListingId: null,
    pendingImport: null,
    stagedRestore: null,
    selectedTarget: null,
    lastActionId: null,
  }
}

function emptyChat(): ChatSnapshot {
  const tab = (id: 'world' | 'device', statusKey: string, noticeKey: string | null): ChatTabSnapshot => ({
    id,
    available: false,
    status: '',
    canSend: false,
    statusKey,
    noticeKey,
    error: null,
  })
  return {
    open: false,
    tab: 'device',
    unread: { world: 0, device: 0 },
    world: tab('world', 'chat.soloStatus', 'chat.soloNotice'),
    device: tab('device', 'chat.soloStatus', 'chat.soloNotice'),
    active: tab('device', 'chat.soloStatus', 'chat.soloNotice'),
    messages: [],
  }
}

function emptyEncounter(): EncounterSnapshot {
  return { activeId: null, view: null, journal: null }
}

export function createGameRuntime(options: CreateGameRuntimeOptions = {}): GameRuntime {
  const ports: RuntimePorts = options.ports || {}
  const location = ports.location
  const query = new URLSearchParams(location?.search || '')
  const FW_TEST = query.has('fwtest')
  const DENY_STORAGE = query.get('denyStorage') === '1'

  const storage: StoragePort | null = ports.storage ?? null
  const clock = ports.clock || {}
  const now = clock.now || (() => Date.now())
  const setIntervalFn =
    clock.setInterval || ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms))
  const clearIntervalFn =
    clock.clearInterval || ((id: unknown) => globalThis.clearInterval(id as ReturnType<typeof setInterval>))
  const readStored = (key: string, fallback: string | null = null): string | null => {
    try {
      const v = storage?.getItem(key)
      return v === null || v === undefined ? fallback : v
    } catch {
      return fallback
    }
  }
  const writeStored = (key: string, value: string): boolean => {
    try {
      storage?.setItem(key, value)
      return true
    } catch {
      return false
    }
  }
  const presenceEnabled = (): boolean => readStored('fw-presence', 'on') !== 'off'

  let style: 'original'|'strata'=readStored('fw-style')==='strata'?'strata':'original'
  let locale = normalizeLocale(query.get('lang') || readStored('fw-locale', 'en') || 'en')
  const trFn = (key: string, params: Record<string, unknown> = {}): string =>
    t(locale, key as StringKey, params)
  const errTextFn = (error: unknown, params: Record<string, unknown> = {}): string =>
    translateError(locale, error, params)

  let keymap = loadKeymap(storage as never)
  let prefs = createPreferences({ storage: storage as never }) as unknown as LocalPreferencesLike
  let journey: JourneyState = createJourneyState({ locale }) as JourneyState
  let gate: IdentityGate = createIdentityGate('local') as IdentityGate
  const selection = new SelectionGuard()
  const drafts = createDraftStore()
  let goalState = createGoalState() as GoalState
  let corrections: CorrectionWithMessage[] = []
  let correctionDismissed = new Set<string>()
  let reportDraft: LocalReport | null = null
  let profileKind = 'solo'
  let startOpen = false
  let encounterPreview: EncounterPreviewLike | null = null
  let previousView: RuntimeView | null = null
  let pendingRestorePk: string | null = null
  let reducedMotion =
    readStored('fw-reduced-motion') === 'on' || prefersReducedMotion(ports.matchMedia as never)
  let encounterRegistry: unknown = null
  try {
    encounterRegistry = loadEncounterRegistry(encountersRaw)
  } catch (error) {
    // Content unavailable: keep the game playable without encounters.
    console.warn('Encounter content unavailable', error)
  }
  const gridCache = new Map<string, (x: number, z: number) => number>()
  let lastLiveMessage = ''
  let lastOutboxPending = 0
  let confirmedBagCache: Record<string, number> | null = null
  let currentSession: StoredSession | null = null
  let worldMode: 'ws1' | 'v1' = ports.worldMode ?? (ports.ws1 ? 'ws1' : 'v1')
  let experimentalTerrace = false
  let ws1Info: RuntimeWorldInfo | null = null
  let ws1Identity: Identity | null = null
  let signingIdentity: Identity | null = ports.session?.identity ?? null
  let ws1Stream: ChunkSource | null = null
  let ws1Storage: BrowserWorldStorage | null = null
  let ws1Streamer: WorldStreamer | null = null
  let ws1Editor: WorldEditController | null = null
  let ws1Writers: Uint8Array[] = []
  let ws1PresenceTransport: PresenceContractTransport | null = null
  let ws1PresenceNode: WorldStorageNodeLike | null = null
  let ws1PresenceNodeOwned = false
  let ws1Status: Ws1PatchStatus = { mode: 'disabled', terrain: 'unknown', entities: 'unknown' }
  let ws1StatusNoticeShown = false
  let rendererHasStream: boolean | null = null
  let renderer: GameRenderer | null = null
  let rendererContainer: unknown = null
  let actionsAdapter: ActionAdapterLocal | null = null
  let sound = false
  let activePanel = ''
  let rebinding = ''
  let noticeSeq = 0
  let announcementSeq = 0
  let renderEpoch = 0
  let started = false
  let disposed = false
  let heartbeatTimer: unknown = null
  let presenceTimer: unknown = null
  let harvestTimer: unknown = null
  let harvestResolve: ((result: ActionOut) => void) | null = null

  // Chat state (ephemeral; memory only).
  let chatOpen = false
  let chatTab: 'world' | 'device' = 'world'
  let chatUnread = { world: 0, device: 0 }
  let chatErrors: { world: string | null; device: string | null } = { world: null, device: null }
  let chatOffs: (() => void)[] = []

  const initialJourney = journey
  const store = createStore<RuntimeState>(() => ({
    status: 'idle',
    error: null,
    locale,
    profileKind,
    startOpen,
    activePanel,
    sound,
    reducedMotion,
    rebinding,
    keymap: keymap.toJSON(),
    journey: initialJourney,
    gate,
    session: emptySession(),
    worldInfo: null,
    worldEdit: { available: false, authorized: false, reason: null },
    view: null,
    realm: '',
    rendererInfo: null,
    rendererStats: null,
    quality: null,
    harvest: null,
    encounterRegistry,
    goal: null,
    goalState,
    taskDismissed: false,
    book: null,
    confirmedBag: null,
    outboxRecords: [],
    pendingCount: 0,
    failures: [],
    prefs: prefs.snapshot(),
    notice: null,
    announcement: null,
    corrections: [],
    correctionDismissed: [],
    reportDraft: null,
    pendingRestorePk: null,
    adapter: emptyAdapterState(),
    encounter: emptyEncounter(),
    chat: emptyChat(),
    renderEpoch: 0,
    preventUnload: false,
  }))

  const get = () => store.getState()
  const set = (patch: Partial<RuntimeState>) => store.setState(patch)

  const tr = (key: string, params: Record<string, unknown> = {}): string => t(locale, key as StringKey, params)
  const errText = (error: unknown, params: Record<string, unknown> = {}): string =>
    translateError(locale, error, params)

  // ---- notices / accessibility announcements --------------------------------
  function announce(msg: string, alarm = false): void {
    if (!msg || msg === lastLiveMessage) return
    lastLiveMessage = msg
    announcementSeq += 1
    const announcement: AnnouncementState = { message: msg, alarm, seq: announcementSeq }
    set({ announcement })
  }
  function notice(msg: string, hold = false): void {
    noticeSeq += 1
    const payload: NoticeState = { message: msg, hold, seq: noticeSeq }
    set({ notice: payload })
    announce(msg)
    ports.onNotice?.(payload)
  }
  function chime(): void {
    if (!sound) return
    ports.sound?.([523, 784, 1046])
  }

  // ---- session helpers ------------------------------------------------------
  function outboxRecords(): OutboxRecord[] {
    try {
      return currentSession?.outbox?.outstanding?.() || []
    } catch {
      return []
    }
  }
  function pendingCount(): number {
    return outboxRecords().filter((r) => r.state !== 'ObservedInState').length
  }
  function failuresList(): unknown[] {
    try {
      return currentSession?.failures || []
    } catch {
      return []
    }
  }
  function sessionSummary(): SessionSummary {
    if (!currentSession) return emptySession()
    const presence = currentSession.presence
    return {
      active: true,
      pk: currentSession.pk,
      key: currentSession.key,
      domain: currentSession.domain,
      shared: !!currentSession.shared,
      temporary: !!currentSession.temporary,
      mode: currentSession.mode,
      presenceEnabled: presence ? !!presence.enabled : false,
      presenceAvailable: !!presence,
      presenceDisclosure: presence?.disclosure || '',
      storageAvailable: !!currentSession.storage?.available,
      stats: { ...(currentSession.stats || {}) },
    }
  }
  function syncSessionPatch(): Partial<RuntimeState> {
    const session = sessionSummary()
    const pending = pendingCount()
    return {
      session,
      outboxRecords: outboxRecords(),
      pendingCount: pending,
      failures: failuresList(),
    }
  }
  function syncAdapterPatch(): Partial<RuntimeState> {
    if (!actionsAdapter) return { adapter: emptyAdapterState() }
    const s = actionsAdapter.state
    return {
      adapter: {
        selectedListingId: s.selectedListingId ?? null,
        pendingImport: s.pendingImport ? { ...s.pendingImport } : null,
        stagedRestore: s.stagedRestore ? { ...s.stagedRestore } : null,
        selectedTarget: s.selectedTarget ? { ...s.selectedTarget } : null,
        lastActionId: s.lastActionId ?? null,
      },
    }
  }
  function bumpRender(): void {
    renderEpoch += 1
    set({ renderEpoch })
  }
  function updatePrefs(): void {
    set({ prefs: prefs.snapshot() })
  }

  function syncChrome(): void {
    // DOM passport/start chrome derives directly from store state.
    set({ keymap: keymap.toJSON() })
  }

  // ---- renderer -------------------------------------------------------------
  function syncRendererInto(nextInfo?: RendererInfo | null, extra?: Partial<RuntimeState>): void {
    let info: RendererInfo | null = nextInfo ?? null
    let stats: RenderStatsLike | null = null
    let quality: RenderQuality | null = null
    if (renderer) {
      try {
        info = info || (renderer.info() as RendererInfo)
      } catch {}
      try {
        stats = renderer.stats() as RenderStatsLike
      } catch {}
      try {
        quality = renderer.getQuality() as RenderQuality
      } catch {}
    }
    const patch: Partial<RuntimeState> = {
      ...(extra || {}),
    }
    if (renderer) {
      patch.rendererInfo = info
      patch.rendererStats = stats
      patch.quality = quality
    }
    const state = get()
    const world = state.view?.game?.realms?.[state.realm]
    const pk = currentSession?.pk || ''
    if (state.view?.game && world && pk) {
      try {
        const resourceAt = info?.resourceAt ?? gridForRealm(pk, world)
        patch.goal = starterGoalModel({
          bag: state.view.game.players[pk]?.bag || {},
          realm: state.realm,
          homes: state.view.game.players[pk]?.homes || {},
          buildings: world.buildings || {},
          history: state.view.game.history || [],
          pk,
          position: { x: Math.round(info?.pos?.[0] ?? 0), z: Math.round(info?.pos?.[1] ?? 8) },
          resourceAt,
          cleared: Array.isArray(world.cleared)
            ? world.cleared
            : Object.keys(world.cleared || {}),
        })
      } catch {
        patch.goal = null
      }
    }
    set(patch)
  }

  function gridForRealm(pk: string, world: RuntimeRealm): ((x: number, z: number) => number) | null {
    if (!currentSession || !world) return null
    const seed = String(world.seed)
    if (gridCache.has(seed)) return gridCache.get(seed) || null
    try {
      const raw = currentSession.engine('grid', { seed: world.seed })
      const lookup = gridLookup(raw) as (x: number, z: number) => number
      gridCache.set(seed, lookup)
      return lookup
    } catch {
      return null
    }
  }

  function syncRendererDerived(): void {
    if (!renderer) return
    syncRendererInto()
  }

  function handleRendererChange(): void {
    if (disposed) return
    syncRendererDerived()
  }

  function createRendererIfReady(): void {
    if (renderer || !currentSession || rendererContainer === null || !ports.createRenderer) return
    const engine: EngineFn = (op, params) =>
      (currentSession as StoredSession).engine(op, params)
    try {
      renderer = ports.createRenderer({
        container: rendererContainer,
        runtime: { engine },
        onChange: handleRendererChange,
        ...(ws1Stream ? { stream: ws1Stream } : {}),
      })
      rendererHasStream = !!ws1Stream
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
      throw error
    }
    if (renderer) {
      keymap = loadKeymap(storage as never)
      renderer.setKeymap(keymap.toJSON())
      renderer.setReducedMotion(reducedMotion)
      renderer.setStyle?.(style)
      if (FW_TEST) {
        const g = globalThis as unknown as Record<string, unknown>
        g.__fwScene = renderer
        g.__fwUi = {
          adapter: () => actionsAdapter,
          journey: () => journey,
          gate: () => gate,
          selection,
          corrections: () => corrections,
        }
      }
    }
  }

  // ---- chat snapshots -------------------------------------------------------
  function chatChannel(id: 'world' | 'device'): ChatChannelLike | null {
    if (!currentSession) return null
    return (id === 'world' ? currentSession.worldChat : currentSession.chat) || null
  }
  function chatTabState(id: 'world' | 'device'): { channel: ChatChannelLike | null; tab: ChatTabSnapshot } {
    const channel = chatChannel(id)
    if (id === 'device') {
      const solo = !currentSession?.shared
      const statusKey = solo ? 'chat.soloStatus' : 'chat.tabsStatus'
      const noticeKey = solo ? 'chat.soloNotice' : 'chat.tabsNotice'
      return {
        channel,
        tab: { id, available: !!channel, status: channel?.status || '', canSend: !solo, statusKey, noticeKey, error: chatErrors[id] },
      }
    }
    if (!channel) {
      return {
        channel: null,
        tab: {
          id,
          available: false,
          status: '',
          canSend: false,
          statusKey: 'chat.soloStatus',
          noticeKey: currentSession?.shared ? 'chat.worldUnavailable' : 'chat.soloNotice',
          error: chatErrors[id],
        },
      }
    }
    const live = channel.status === 'connected'
    return {
      channel,
      tab: {
        id,
        available: true,
        status: channel.status,
        canSend: live,
        statusKey: live ? 'chat.liveStatus' : channel.status === 'offline' ? 'chat.worldOffline' : 'chat.worldConnecting',
        noticeKey: live ? null : 'chat.worldOfflineNotice',
        error: chatErrors[id],
      },
    }
  }
  function makeChatSnapshot(): ChatSnapshot {
    const world = chatTabState('world')
    const device = chatTabState('device')
    const active = chatTab === 'world' ? world : device
    let messages: ChatMessageEntry[] = []
    try {
      messages = active.channel ? active.channel.messages().map((m) => ({ ...m })) : []
    } catch {
      messages = []
    }
    return {
      open: chatOpen,
      tab: chatTab,
      unread: { ...chatUnread },
      world: world.tab,
      device: device.tab,
      active: active.tab,
      messages,
    }
  }
  function syncChat(): void {
    set({ chat: makeChatSnapshot() })
  }
  function chatLabel(entry: ChatMessageEntry): string {
    if (entry.own) return tr('chat.you')
    try {
      return travelerLabel({ pk: entry.author, name: entry.name }).label
    } catch {
      return 'Scout ' + String(entry.author).slice(0, 5)
    }
  }
  function bindChat(): void {
    for (const off of chatOffs) {
      try {
        off()
      } catch {}
    }
    chatOffs = []
    chatUnread = { world: 0, device: 0 }
    chatErrors = { world: null, device: null }
    chatTab = currentSession?.worldChat ? 'world' : 'device'
    for (const id of ['world', 'device'] as const) {
      const channel = chatChannel(id)
      if (!channel) continue
      channel.setPreferences(prefs)
      chatOffs.push(
        channel.onMessage((entry) => {
          const counts =
            !entry.own && !entry.history && !prefs.filterReason({ author: entry.author })
          if (counts && !(chatOpen && chatTab === id)) chatUnread[id]++
          syncChat()
        }),
        channel.onStatus(() => syncChat()),
      )
    }
    syncChat()
  }

  // ---- adapter --------------------------------------------------------------
  function adapterActionsById(): Map<string, unknown> {
    return actionsAdapter?.getActionsById?.() || new Map()
  }
  function localAdapterAction(fn: () => unknown): { ok: boolean; result?: unknown } {
    if (!actionsAdapter) return { ok: false }
    return actionsAdapter.local(() => {
      const result = fn()
      syncEncounterSnapshot()
      return result
    })
  }

  function refreshCorrectionsState(): void {
    set({
      corrections: corrections.map((c) => ({ ...c })),
      correctionDismissed: [...correctionDismissed],
    })
  }

  function dismissCorrection(): void {
    for (const c of corrections) correctionDismissed.add(c.id)
    refreshCorrectionsState()
  }

  const createAdapter = createActionAdapter as unknown as (options: unknown) => ActionAdapterLocal
  const adapter = createAdapter({
    store: {
      get state() {
        return currentSession?.state
      },
      get domain() {
        return currentSession?.domain
      },
      get pk() {
        return currentSession?.pk
      },
      act: (a: unknown) => (currentSession as StoredSession).act(a),
      backup: (pw: string) => (currentSession as StoredSession).backup(pw),
      stageRestore: (text: string, pw: string) => (currentSession as StoredSession).stageRestore(text, pw),
      commitRestore: (staged: StagedRestore, opts: { confirmed?: boolean }) =>
        (currentSession as StoredSession).commitRestore(staged, opts),
      cancelRestore: (staged: StagedRestore) => (currentSession as StoredSession).cancelRestore(staged),
      export: () => (currentSession as StoredSession).export(),
      previewImport: (text: string, opts: Record<string, unknown>) =>
        (currentSession as StoredSession).previewImport(text, opts),
      import: (text: string, opts: Record<string, unknown>) =>
        (currentSession as StoredSession).import(text, opts),
    },
    ports: {
      getContext: () => {
        const state = get()
        const view = state.view
        const game = view?.game || null
        const world = game?.realms?.[state.realm] || null
        return {
          journey,
          gate,
          selection,
          drafts,
          locale,
          view,
          game,
          world,
          realm: state.realm,
          pk: currentSession?.pk,
          shared: !!currentSession?.shared,
          pendingCount: pendingCount(),
          onProfileSwitch: (kind: string) => {
            const nextPk = currentSession?.pk
            profileResetState()
            gate = createIdentityGate(currentSession?.key || '') as IdentityGate
            profileKind = kind || 'restored'
            pendingRestorePk = nextPk || null
            try {
              renderer?.stop()
              renderer?.go(0, 8)
            } catch {}
            set({ gate, profileKind, pendingRestorePk })
            if (!activePanel) refreshCorrectionsState()
          },
        }
      },
      notice: (msg: string) => notice(msg),
      announce: (msg: string, alarm = false) => announce(msg, alarm),
      render: () => {
        set({ ...syncAdapterPatch(), ...syncSessionPatch() })
        if (activePanel) bumpRender()
        refreshCorrectionsState()
      },
      openTab: (name: string) => openPanel(name),
      closeTab: () => {
        set(syncAdapterPatch())
        closePanel()
      },
      confirm: (msg: string) => ports.confirm?.(msg) ?? false,
    },
  })
  actionsAdapter = adapter

  // ---- profile reset --------------------------------------------------------
  function profileResetState(): void {
    cancelTreeHarvest()
    resetProfileScopedUi({ selection, drafts } as never)
    actionsAdapter?.resetProfileScoped?.()
    corrections = []
    correctionDismissed = new Set()
    goalState = createGoalState() as GoalState
    reportDraft = null
    encounterPreview = null
    confirmedBagCache = null
    previousView = null
    lastOutboxPending = 0
    pendingRestorePk = null
    selection.teleport()
    gridCache.clear()
    set({
      corrections: [],
      correctionDismissed: [],
      goalState,
      reportDraft: null,
      pendingRestorePk: null,
      encounter: emptyEncounter(),
      adapter: emptyAdapterState(),
      ...syncSessionPatch(),
    })
  }

  function syncEncounterSnapshot(): void {
    let view: Record<string, unknown> | null = null
    let journal: Record<string, unknown> | null = null
    let activeId: string | null = null
    if (encounterPreview?.id) {
      activeId = encounterPreview.id
      try {
        view = encounterPreview.view()
      } catch {}
      try {
        journal = encounterPreview.journal({ surface: 'journal', preferences: prefs })
      } catch {}
    }
    set({ encounter: { activeId, view, journal } })
  }

  // ---- view update / corrections -------------------------------------------
  function readSpawn(pk: string, realm: string): number[] | undefined {
    try {
      const raw = readStored('fw-pos-' + pk + '-' + realm)
      return raw ? (JSON.parse(raw) as number[]) : undefined
    } catch {
      return undefined
    }
  }

  function updateView(nextView: RuntimeView): void {
    if (!currentSession) return
    const state = get()
    const previousRendererView = state.view
    const before = state.realm || null
    const oldTip = previousRendererView?.tip
    const oldCount = previousRendererView?.game?.history?.length
    const oldPeers = lastPeers
    previousView = nextView
    const pk = currentSession.pk
    const game = nextView.game
    const me = (game.players[pk] as never) || {
      realm: 'haven',
      bag: {},
      homes: {},
      memberships: {},
    }
    const realm = ((me as { realm?: string }).realm || 'haven') as string
    const world = game.realms[realm] as RuntimeRealm | undefined
    set({
      view: nextView,
      realm,
      ...syncSessionPatch(),
    })
    if (renderer) {
      let spawn: number[] | undefined
      if (!before) spawn = readSpawn(pk, realm)
      try {
        renderer.set(nextView, realm, pk, spawn)
      } catch {}
    }
    const peers = Object.keys(nextView.visitors || {})
      .filter((k) => {
        if (k === pk) return false
        const sample = (nextView.visitors || {})[k] as unknown
        return Array.isArray(sample) ? sample[1] === realm : true
      })
      .sort()
      .join(',')
    lastPeers = peers
    if (before && before !== realm) {
      selection.teleport()
      encounterPreview = null
      set({ encounter: emptyEncounter() })
      closePanel()
      notice('Welcome to ' + (world?.name || ''))
    }
    // Corrections compare old/new outcomes by stable action IDs.
    if (previousRendererView?.game && game && actionsAdapter) {
      try {
        const found = detectCorrections(previousRendererView as never, nextView as never, {
          pk,
          realm,
          actionsById: adapterActionsById(),
          prevListings: ((previousRendererView.game.realms?.[realm] as RuntimeRealm | undefined)?.trades || null) as never,
        }) as unknown as { id: string; messageKey: string; params?: Record<string, unknown> }[]
        for (const c of found) {
          if (corrections.some((x) => x.id === c.id)) continue
          corrections.push({
            ...(c as unknown as CorrectionWithMessage),
            message: tr(c.messageKey, c.params || {}),
          })
          correctionDismissed.delete(c.id)
        }
        if (found.length && !activePanel) {
          announce(found.map((c) => tr(c.messageKey, c.params || {})).join(' '), true)
        }
      } catch {}
      refreshCorrectionsState()
    }
    // Confirmed bag snapshot advances only when no local action waits for sync.
    const pending = pendingCount()
    if (!currentSession.shared || pending === 0) {
      confirmedBagCache = { ...(((me as { bag?: Record<string, number> }).bag) || {}) }
    } else if (!confirmedBagCache) {
      confirmedBagCache = { ...(((me as { bag?: Record<string, number> }).bag) || {}) }
    }
    if (currentSession.shared && pending !== lastOutboxPending) {
      if (pending > 0) announce(tr('sync.unsent', { n: pending }))
      else announce(tr('sync.synced'))
    }
    lastOutboxPending = pending
    set({
      confirmedBag: confirmedBagCache,
      ...syncSessionPatch(),
      ...syncAdapterPatch(),
    })
    syncRendererInto()
    const current = get()
    if (
      activePanel &&
      (oldTip !== nextView.tip ||
        oldCount !== game.history?.length ||
        (oldPeers !== lastPeers && ['Map', 'Pack'].includes(activePanel)))
    ) {
      bumpRender()
    }
    void current
  }

  let lastPeers = ''

  // ---- panels ---------------------------------------------------------------
  function openPanel(name: string): void {
    cancelTreeHarvest()
    activePanel = name
    try {
      renderer?.stop()
    } catch {}
    renderEpoch += 1
    set({ activePanel, renderEpoch })
  }
  function closePanel(): void {
    if (!activePanel) return
    activePanel = ''
    set({ activePanel })
  }
  function togglePanel(name: string): void {
    if (activePanel === name) closePanel()
    else openPanel(name)
  }
  function refreshPanel(): void {
    bumpRender()
  }

  // ---- settings -------------------------------------------------------------
  function setLocale(next: string): void {
    locale = normalizeLocale(next)
    writeStored('fw-locale', locale)
    journey = journeyReduce(journey, { type: 'LOCALE', locale }) as JourneyState
    set({ locale, journey })
    if (activePanel) bumpRender()
  }
  function confirmConsent(): void {
    gate = confirmIdentity(gate, {
      pk: currentSession?.pk,
      profileId: gate.profileId,
    }) as IdentityGate
    pendingRestorePk = null
    notice(tr('safety.consentConfirmed'))
    set({ gate, pendingRestorePk: null })
    syncChrome()
    bumpRender()
  }
  function setDraft(key: string, value: string): void {
    drafts.set(key, value)
  }
  function selectionToken(value: unknown, kind = 'tile'): SelectionToken {
    return selection.token(kind, value) as SelectionToken
  }
  const keymapStorage = () => storage as never

  function toggleSound(): void {
    sound = !sound
    const wantsSound = sound
    set({ sound })
    if (wantsSound) chime()
  }
  function setReducedMotionValue(value: boolean): void {
    reducedMotion = !!value
    writeStored('fw-reduced-motion', reducedMotion ? 'on' : 'off')
    renderer?.setReducedMotion(reducedMotion)
    set({ reducedMotion })
  }
  function cycleQuality(): void {
    if (!renderer) return
    const current = renderer.getQuality()
    const next = current.manual ? null : QUALITY_NAMES[Math.min(QUALITY_NAMES.length - 1, (current.level + 1) % QUALITY_NAMES.length)]
    renderer.setQuality(next)
    try {
      set({ quality: renderer.getQuality(), rendererStats: renderer.stats() as RenderStatsLike })
    } catch {}
    bumpRender()
  }
  function beginRebind(action: string): void {
    rebinding = action
    set({ rebinding })
    notice('Press a key for ' + action + ' (Esc cancels)')
  }
  function resetKeymap(): void {
    keymap = loadKeymap(null as never)
    keymap.reset()
    saveKeymap(keymapStorage(), keymap)
    renderer?.setKeymap(keymap.toJSON())
    set({ keymap: keymap.toJSON() })
    bumpRender()
  }

  // ---- adapter action wrappers ---------------------------------------------
  async function act(action: unknown, options: Record<string, unknown> = {}): Promise<ActionOut> {
    const res = await (actionsAdapter as ActionAdapterLocal).act(action, options)
    set({ ...syncAdapterPatch(), ...syncSessionPatch() })
    return res
  }
  // Spatial actions carry a target tile; WSv1 also records the traveler's
  // signed position (Action::At) so the Rust rules can validate reach. The
  // position is sent only when it is missing or the traveler moved more than
  // one tile since the last signed sample, never on every action.
  function spatialTile(action: unknown): [number, number] | null {
    if (!action || typeof action !== 'object') return null
    const record = action as Record<string, unknown>
    for (const key of ['Gather', 'Build', 'Remove', 'Tend', 'Reap', 'Rest', 'Drop', 'Pickup', 'Travel', 'Note']) {
      const value = record[key]
      if (Array.isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'number') {
        return [Math.round(value[0]), Math.round(value[1])]
      }
    }
    for (const key of ['ChestStore', 'ChestTake', 'Drop', 'Pickup', 'EncounterStart']) {
      const value = record[key] as { x?: unknown; z?: unknown } | undefined
      if (value && typeof value.x === 'number' && typeof value.z === 'number') {
        return [Math.round(value.x), Math.round(value.z)]
      }
    }
    return null
  }
  async function ensureSignedPosition(): Promise<void> {
    if (worldMode !== 'ws1') return
    const info = renderer?.info() || get().rendererInfo
    const pos = info?.pos
    if (!Array.isArray(pos)) return
    const x = Math.round(pos[0])
    const z = Math.round(pos[1])
    const state = get()
    const pk = state.session.pk || currentSession?.pk || ''
    const player = state.view?.game?.players?.[pk] as { at?: [number, number] } | undefined
    const at = Array.isArray(player?.at) ? player.at : null
    if (at && Math.max(Math.abs(Math.round(at[0]) - x), Math.abs(Math.round(at[1]) - z)) <= 1) return
    try {
      await act({ At: [x, z] })
    } catch {}
  }
  async function doAction(action: unknown, exit = false, options: Record<string, unknown> = {}): Promise<ActionOut> {
    if (spatialTile(action)) await ensureSignedPosition()
    const res = await act(action, { ...options, exit })
    if (res.ok) chime()
    return res
  }
  function checkReach(): void {
    if (!renderer) return
    const info = renderer.info()
    if (info.distance > 2.22) throw coded('MOVE_CLOSER', 'Move closer to this tile first')
  }
  function clearHarvestTimer(): void {
    if (harvestTimer !== null) {
      try {
        clearIntervalFn(harvestTimer)
      } catch {}
      harvestTimer = null
    }
  }
  function cancelTreeHarvest(): void {
    const resolve = harvestResolve
    harvestResolve = null
    clearHarvestTimer()
    if (get().harvest) set({ harvest: null })
    resolve?.({ ok: false, code: 'HARVEST_CANCELLED', message: 'Harvest interrupted' })
  }
  function harvestTree(
    target: [number, number],
    resource: number,
    options: Record<string, unknown> = {},
  ): Promise<ActionOut> {
    cancelTreeHarvest()
    const startedAt = now()
    return new Promise<ActionOut>((resolve) => {
      harvestResolve = resolve
      const stop = (result: ActionOut): void => {
        if (harvestResolve === resolve) harvestResolve = null
        clearHarvestTimer()
        if (get().harvest) set({ harvest: null })
        resolve(result)
      }
      const tick = (): void => {
        const current = get().harvest
        if (!current) return
        const info = renderer?.info() ?? get().rendererInfo
        const valid =
          !!info &&
          info.target[0] === target[0] &&
          info.target[1] === target[1] &&
          info.distance <= 2.22 &&
          info.resource === resource
        if (!valid) {
          stop({ ok: false, code: 'HARVEST_CANCELLED', message: 'Harvest interrupted' })
          return
        }
        const progress = Math.min(1, Math.max(0, (now() - startedAt) / TREE_HARVEST_MS))
        if (progress >= 1) {
          clearHarvestTimer()
          if (harvestResolve === resolve) harvestResolve = null
          if (get().harvest) set({ harvest: null })
          void doAction({ Gather: target }, false, options).then(resolve, (error: unknown) => {
            resolve({ ok: false, code: 'HARVEST_FAILED', message: String(error), error })
          })
          return
        }
        const next: HarvestState = { target, resource, progress }
        set({ harvest: next })
      }
      set({ harvest: { target, resource, progress: 0 } })
      harvestTimer = setIntervalFn(tick, HARVEST_TICK_MS)
    })
  }
  async function interact(): Promise<ActionOut | null> {
    if (get().harvest) return null
    const prompt = selectors.selectPrompt(get())
    if (prompt.kind === 'walk') {
      if (prompt.target && renderer) renderer.go(prompt.target[0], prompt.target[1])
      return null
    }
    if (prompt.kind === 'inspect' || prompt.kind === 'build') {
      openPanel('Build')
      return null
    }
    const info = renderer?.info() ?? get().rendererInfo
    const action = prompt.action as { Gather?: [number, number] } | null | undefined
    if (prompt.kind === 'gather' && info && TREE_RESOURCES.has(info.resource) && action?.Gather) {
      return harvestTree(action.Gather, info.resource)
    }
    if (prompt.action !== null && prompt.action !== undefined) return doAction(prompt.action)
    return null
  }
  async function gather(
    target: [number, number],
    opts: { check?: boolean; selectionToken?: SelectionToken; timed?: boolean } = {},
  ): Promise<ActionOut> {
    if (opts.check) checkReach()
    const info = renderer?.info() ?? get().rendererInfo
    if (
      opts.timed &&
      info &&
      TREE_RESOURCES.has(info.resource) &&
      info.target[0] === target[0] &&
      info.target[1] === target[1]
    ) {
      return harvestTree(target, info.resource, { selectionToken: opts.selectionToken })
    }
    return doAction({ Gather: target }, false, { selectionToken: opts.selectionToken })
  }
  async function harvest(target: [number, number]): Promise<ActionOut> {
    return doAction({ Reap: target })
  }
  async function water(target: [number, number]): Promise<ActionOut> {
    return doAction({ Tend: target })
  }
  async function travel(target: [number, number]): Promise<ActionOut> {
    return doAction({ Travel: target })
  }
  async function craft(recipe: string): Promise<ActionOut> {
    return doAction({ Craft: recipe })
  }
  const REST_KINDS = new Set(['campfire', 'tent', 'hut', 'hall', 'community_hall'])
  async function eat(item: string): Promise<ActionOut> {
    const id = typeof item === 'string' ? item.trim() : ''
    if (!id) throw coded('FOOD_REQUIRED', 'Choose a food item first')
    return doAction({ Eat: id })
  }
  async function rest(): Promise<ActionOut> {
    const info = renderer?.info() || get().rendererInfo
    const world = selectors.selectWorld(get())
    const target = info?.target
    const building = target ? world?.buildings?.[String(target)] : null
    if (target && building && REST_KINDS.has(building.kind)) {
      checkReach()
      return doAction({ Rest: [Math.round(target[0]), Math.round(target[1])] })
    }
    const pos = info?.pos || [0, 8]
    return doAction({ Rest: [Math.round(pos[0]), Math.round(pos[1])] })
  }
  async function respawn(): Promise<ActionOut> {
    return doAction('Respawn')
  }
  async function acceptQuest(id: string): Promise<ActionOut> {
    const quest = typeof id === 'string' ? id.trim() : ''
    if (!quest) throw coded('QUEST_REQUIRED', 'Choose a quest first')
    return doAction({ QuestAccept: quest })
  }
  async function claimQuest(id: string): Promise<ActionOut> {
    const quest = typeof id === 'string' ? id.trim() : ''
    if (!quest) throw coded('QUEST_REQUIRED', 'Choose a quest first')
    return doAction({ QuestClaim: quest })
  }
  async function build(
    tile: [number, number],
    kind: string,
    arg = '',
    opts: { selectionToken?: SelectionToken } = {},
  ): Promise<ActionOut> {
    checkReach()
    return doAction({ Build: [...tile, kind, arg] }, true, { selectionToken: opts.selectionToken })
  }
  async function placeDesign(
    tile: [number, number],
    design: string,
    opts: { selectionToken?: SelectionToken } = {},
  ): Promise<ActionOut> {
    checkReach()
    return doAction({ Build: [...tile, design, ''] }, true, { selectionToken: opts.selectionToken })
  }
  async function remove(
    tile: [number, number],
    opts: { selectionToken?: SelectionToken } = {},
  ): Promise<ActionOut | null> {
    checkReach()
    const ok = ports.confirm ? ports.confirm('Remove this structure permanently?') : false
    if (!ok) return null
    return doAction({ Remove: tile }, false, { selectionToken: opts.selectionToken })
  }
  async function postNote(
    tile: [number, number],
    text: string,
    opts: { selectionToken?: SelectionToken } = {},
  ): Promise<ActionOut> {
    checkReach()
    return doAction({ Note: [...tile, text] }, true, { selectionToken: opts.selectionToken })
  }
  async function setName(name: string): Promise<ActionOut> {
    if (!name || !name.trim()) throw coded('NAME_EMPTY', 'Enter a name first')
    return doAction({ Name: name.trim() })
  }
  async function markHome(): Promise<ActionOut> {
    const pos = get().rendererInfo?.pos || [0, 8]
    return doAction({ Home: pos.map(Math.round) })
  }
  function recallHome(): void {
    cancelTreeHarvest()
    actionsAdapter?.teleport(() => renderer?.goHome())
    closePanel()
  }
  async function setLaw(closed: boolean): Promise<ActionOut> {
    return doAction({ Law: !closed })
  }
  async function joinNation(founder: string): Promise<ActionOut> {
    return doAction({ Join: founder })
  }
  async function leaveNation(): Promise<ActionOut> {
    return doAction('Leave')
  }
  async function foundNation(name: string): Promise<ActionOut> {
    return doAction({ Nation: name })
  }
  async function postListing(input: { give: string; n: number; want: string; count: number; title: string }): Promise<ActionOut> {
    return doAction({ Offer: [input.give, input.n, input.want, input.count, input.title] })
  }
  async function buyListing(id: string): Promise<ActionOut> {
    const res = await (actionsAdapter as ActionAdapterLocal).buy(id)
    set({ ...syncAdapterPatch(), ...syncSessionPatch() })
    return res
  }
  async function cancelListing(id: string): Promise<ActionOut> {
    const res = await (actionsAdapter as ActionAdapterLocal).cancelListing(id)
    set({ ...syncAdapterPatch(), ...syncSessionPatch() })
    return res
  }
  function selectListing(id: string | null): void {
    actionsAdapter?.selectListing(id)
    set(syncAdapterPatch())
    bumpRender()
  }
  async function createRealm(input: { name: string; seed: number; yieldRate: number; grow: number; open: boolean }): Promise<ActionOut> {
    return doAction({ Realm: [input.name, input.seed, input.yieldRate, input.grow, input.open] })
  }
  async function publishDesign(input: { name: string; shape: number; ingredient: string; cost: number }): Promise<ActionOut> {
    return doAction({ Design: [input.name, input.shape, input.ingredient, input.cost] })
  }

  // ---- authoritative inventory / encounter / social commands ----------------
  function intArg(value: unknown, label: string, min = 0): number {
    const n = Number(value)
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < min)
      throw coded('NUMBER_RANGE', `${label} must be a whole number of at least ${min}`)
    return n
  }
  function qtyArg(value: unknown): number {
    const n = Number(value)
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1)
      throw coded('NUMBER_RANGE', 'Enter a quantity of at least 1')
    return n
  }
  function textArg(value: unknown, label: string): string {
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text) throw coded('INVALID_INPUT', `${label} is required`)
    return text
  }
  function itemArg(value: unknown): string {
    const item = typeof value === 'string' ? value.trim() : ''
    if (!item) throw coded('ITEM_REQUIRED', 'Choose an item first')
    return item
  }
  function bundleArg(items: Record<string, number> | undefined, allowEmpty = false): Record<string, number> {
    const out: Record<string, number> = {}
    for (const [rawKey, rawQty] of Object.entries(items || {})) {
      const key = itemArg(rawKey)
      const qty = Number(rawQty)
      if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 1)
        throw coded('NUMBER_RANGE', 'Enter positive item quantities')
      out[key] = qty
    }
    if (!allowEmpty && !Object.keys(out).length) throw coded('ITEM_REQUIRED', 'Choose an item first')
    return out
  }
  function reachTile(x: number, z: number): void {
    const info = renderer?.info() || get().rendererInfo
    if (!info) return
    if (
      Array.isArray(info.target) &&
      Math.round(info.target[0]) === x &&
      Math.round(info.target[1]) === z
    ) {
      if (renderer && info.distance > 2.22) throw coded('MOVE_CLOSER', 'Move closer to this tile first')
      return
    }
    const pos = info.pos || [0, 8]
    if (Math.hypot(pos[0] - x, pos[1] - z) > 2.22)
      throw coded('MOVE_CLOSER', 'Move closer to this tile first')
  }
  function targetTile(requireReach = true): [number, number] {
    const info = renderer?.info() || get().rendererInfo
    if (Array.isArray(info?.target)) {
      const tile: [number, number] = [Math.round(info.target[0]), Math.round(info.target[1])]
      if (requireReach) reachTile(tile[0], tile[1])
      return tile
    }
    const pos = info?.pos || [0, 8]
    return [Math.round(pos[0]), Math.round(pos[1])]
  }
  function engineJson<T>(op: string, params: Record<string, unknown>): T | null {
    if (!currentSession) return null
    try {
      return currentSession.engine(op, params) as T
    } catch {
      return null
    }
  }
  function sitesNear(x: number, z: number, radius = 64): RuntimeSiteDescriptor[] {
    const raw = engineJson<{ sites?: RuntimeSiteDescriptor[] }>('sites', {
      x: Math.round(x),
      z: Math.round(z),
      r: Math.max(0, Math.min(1024, Math.round(radius))),
    })
    return Array.isArray(raw?.sites) ? raw.sites : []
  }
  function wildlifeInChunk(cx: number, cz: number): RuntimeWildlifeDescriptor[] {
    const raw = engineJson<{ wildlife?: RuntimeWildlifeDescriptor[] }>('wildlife', {
      cx: Math.round(cx),
      cz: Math.round(cz),
    })
    return Array.isArray(raw?.wildlife) ? raw.wildlife : []
  }

  async function moveStack(from: number, to: number, count: number): Promise<ActionOut> {
    return doAction({
      Inventory: {
        MoveStack: { from: intArg(from, 'From slot', 0), to: intArg(to, 'To slot', 0), count: qtyArg(count) },
      },
    })
  }
  async function splitStack(from: number, to: number, count: number): Promise<ActionOut> {
    return doAction({
      Inventory: {
        SplitStack: { from: intArg(from, 'From slot', 0), to: intArg(to, 'To slot', 0), count: qtyArg(count) },
      },
    })
  }
  async function mergeStack(from: number, to: number): Promise<ActionOut> {
    return doAction({
      Inventory: { MergeStack: { from: intArg(from, 'From slot', 0), to: intArg(to, 'To slot', 0) } },
    })
  }
  async function equip(slotId: number, target: string): Promise<ActionOut> {
    return doAction({
      Inventory: {
        Equip: { slot_id: intArg(slotId, 'Slot', 0), target: textArg(target, 'Equipment slot') },
      },
    })
  }
  async function unequip(from: string, to: number): Promise<ActionOut> {
    return doAction({
      Inventory: { Unequip: { from: textArg(from, 'Equipment slot'), to: intArg(to, 'To slot', 0) } },
    })
  }
  async function useItem(slotId: number): Promise<ActionOut> {
    return doAction({ Inventory: { UseItem: { slot_id: intArg(slotId, 'Slot', 0) } } })
  }
  async function repair(slotId: number, units: number): Promise<ActionOut> {
    return doAction({
      Inventory: { Repair: { slot_id: intArg(slotId, 'Slot', 0), units: qtyArg(units) } },
    })
  }
  async function salvage(slotId: number): Promise<ActionOut> {
    return doAction({ Inventory: { Salvage: { slot_id: intArg(slotId, 'Slot', 0) } } })
  }
  async function dropItem(item: string, qty: number): Promise<ActionOut> {
    const [x, z] = targetTile(true)
    return doAction({ Drop: { x, z, item_id: itemArg(item), qty: qtyArg(qty) } })
  }
  async function pickupItem(item: string, qty: number): Promise<ActionOut> {
    const [x, z] = targetTile(true)
    return doAction({ Pickup: { x, z, item_id: itemArg(item), qty: qtyArg(qty) } })
  }
  async function chestStore(x: number, z: number, item: string, qty: number): Promise<ActionOut> {
    reachTile(Math.round(x), Math.round(z))
    return doAction({
      ChestStore: { x: Math.round(x), z: Math.round(z), item_id: itemArg(item), qty: qtyArg(qty) },
    })
  }
  async function chestTake(x: number, z: number, item: string, qty: number): Promise<ActionOut> {
    reachTile(Math.round(x), Math.round(z))
    return doAction({
      ChestTake: { x: Math.round(x), z: Math.round(z), item_id: itemArg(item), qty: qtyArg(qty) },
    })
  }

  // Authoritative encounters: pick the matching site/wildlife descriptor near the
  // target tile through engine `sites`/`wildlife`; Rust validates the rest.
  async function startWorldEncounter(
    input: { template?: string; site?: string; x?: number; z?: number; generation?: number } = {},
  ): Promise<ActionOut> {
    let x: number
    let z: number
    if (typeof input.x === 'number' && typeof input.z === 'number') {
      x = Math.round(input.x)
      z = Math.round(input.z)
      reachTile(x, z)
    } else {
      const [tx, tz] = targetTile(true)
      x = tx
      z = tz
    }
    const sites = sitesNear(x, z, 16)
    const wildlife: RuntimeWildlifeDescriptor[] = []
    const seenWildlife = new Set<string>()
    const cx0 = Math.floor((x - 8) / 32)
    const cx1 = Math.floor((x + 8) / 32)
    const cz0 = Math.floor((z - 8) / 32)
    const cz1 = Math.floor((z + 8) / 32)
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (const w of wildlifeInChunk(cx, cz)) {
          if (seenWildlife.has(w.id)) continue
          seenWildlife.add(w.id)
          if (Math.max(Math.abs(w.x - x), Math.abs(w.z - z)) <= 8) wildlife.push(w)
        }
      }
    }
    const wantedSite = input.site ? input.site.trim() : ''
    type Candidate = {
      id: string
      x: number
      z: number
      template: string
      dist: number
    }
    const candidates: Candidate[] = []
    for (const s of sites) {
      const alias = typeof s.template_id === 'string' ? s.template_id : ''
      if (wantedSite && s.id !== wantedSite && alias !== wantedSite) continue
      if (typeof s.encounter_template_id !== 'string' || !s.encounter_template_id) continue
      candidates.push({
        id: s.id,
        x: s.x,
        z: s.z,
        template: s.encounter_template_id,
        dist: Math.max(Math.abs(s.x - x), Math.abs(s.z - z)),
      })
    }
    for (const w of wildlife) {
      const alias = typeof w.wildlife_id === 'string' ? w.wildlife_id : ''
      if (wantedSite && w.id !== wantedSite && alias !== wantedSite) continue
      if (typeof w.encounter_template_id !== 'string' || !w.encounter_template_id) continue
      candidates.push({
        id: w.id,
        x: w.x,
        z: w.z,
        template: w.encounter_template_id,
        dist: Math.max(Math.abs(w.x - x), Math.abs(w.z - z)),
      })
    }
    let pool = candidates
    const wantedTemplate = input.template ? input.template.trim() : ''
    if (wantedTemplate) pool = pool.filter((c) => c.template === wantedTemplate)
    pool.sort((a, b) => a.dist - b.dist || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const chosen = pool[0]
    if (!chosen)
      throw coded('NO_ENCOUNTER_TARGET', 'No encounter site or wildlife is close to this tile')
    const template = wantedTemplate || chosen.template
    const genInput = Number(input.generation)
    let generation: number
    if (Number.isFinite(genInput) && genInput > 0) {
      generation = Math.floor(genInput)
    } else {
      const encounters = get().view?.game?.encounters?.encounters || {}
      const related = Object.values(encounters).filter((e) => {
        const target = e?.target
        if (!target) return false
        return (
          target.site === chosen.id ||
          (target.x === x && target.z === z && target.template === template)
        )
      })
      const active = related.find((e) => e?.phase !== 'settled')
      const activeGen = Number(active?.target?.enemy_generation)
      if (active && Number.isFinite(activeGen)) generation = activeGen
      else
        generation =
          related.reduce((max, e) => Math.max(max, Number(e?.target?.enemy_generation) || 0), 0) + 1
    }
    return doAction({
      EncounterStart: { template, site: chosen.id, x, z, generation },
    })
  }
  async function joinEncounter(id: string): Promise<ActionOut> {
    return doAction({ EncounterJoin: textArg(id, 'Encounter') })
  }
  async function beginEncounter(id: string): Promise<ActionOut> {
    return doAction({ EncounterBegin: textArg(id, 'Encounter') })
  }
  async function encounterChoice(id: string, turn: number, choice: unknown): Promise<ActionOut> {
    return doAction({
      EncounterChoice: { encounter: textArg(id, 'Encounter'), turn: intArg(turn, 'Turn', 1), choice },
    })
  }
  async function resolveEncounterAction(id: string, turn: number): Promise<ActionOut> {
    return doAction({
      EncounterResolve: { encounter: textArg(id, 'Encounter'), turn: intArg(turn, 'Turn', 1) },
    })
  }
  async function retreatEncounter(id: string): Promise<ActionOut> {
    return doAction({ EncounterRetreat: textArg(id, 'Encounter') })
  }
  async function peacefulEncounter(id: string, storyId: string): Promise<ActionOut> {
    return doAction({
      EncounterPeaceful: { encounter: textArg(id, 'Encounter'), story_id: textArg(storyId, 'Story') },
    })
  }
  async function settleEncounter(id: string): Promise<ActionOut> {
    return doAction({ EncounterSettle: textArg(id, 'Encounter') })
  }
  async function claimEncounter(id: string): Promise<ActionOut> {
    return doAction({ EncounterClaim: textArg(id, 'Encounter') })
  }
  async function missingEncounter(id: string): Promise<ActionOut> {
    return doAction({ EncounterMissing: textArg(id, 'Encounter') })
  }
  async function respawnEncounter(id: string): Promise<ActionOut> {
    return doAction({ EncounterRespawn: textArg(id, 'Encounter') })
  }

  function requireWorldEditor(): WorldEditController {
    if (!ws1Editor) {
      const status = get().worldEdit
      throw coded(
        status.reason === 'NOT_A_WRITER' ? 'WORLD_READ_ONLY' : 'WORLD_EDIT_UNAVAILABLE',
        status.reason === 'NOT_A_WRITER'
          ? 'This world is read-only for your traveler'
          : 'World editing requires verified shared world storage',
      )
    }
    return ws1Editor
  }
  function worldTile(tile?: [number, number]): [number, number] {
    const [x, z] = Array.isArray(tile)
      ? [Math.round(Number(tile[0])), Math.round(Number(tile[1]))]
      : targetTile(false)
    if (!Number.isFinite(x) || !Number.isFinite(z))
      throw coded('NO_TARGET', 'Select a tile first')
    reachTile(x, z)
    return [x, z]
  }
  function chunkLocal(x: number, z: number): { cx: number; cz: number; lx: number; lz: number } {
    const cx = Math.floor(x / 32)
    const cz = Math.floor(z / 32)
    return {
      cx,
      cz,
      lx: ((x % 32) + 32) % 32,
      lz: ((z % 32) + 32) % 32,
    }
  }
  function updateWorldEditAfter(
    cx: number,
    cz: number,
    patch: Partial<RuntimeWorldEditStatus>,
  ): void {
    const prev = get().worldEdit
    let pendingTerrain = prev.pendingTerrain ?? 0
    let pendingEntities = prev.pendingEntities ?? 0
    try {
      if (ws1Editor) {
        const pending = ws1Editor.pendingStatus(cx, cz)
        pendingTerrain = pending.pendingTerrain
        pendingEntities = pending.pendingEntities
      }
    } catch {}
    set({ worldEdit: { ...prev, pendingTerrain, pendingEntities, ...patch } })
  }
  async function editWorldTerrain(input: {
    layer: number
    value: number
    tile?: [number, number]
  }): Promise<{ ok: true; layer: number; value: number; tile: [number, number] }> {
    const editor = requireWorldEditor()
    const [x, z] = worldTile(input?.tile)
    const layer = intArg(input?.layer, 'Layer', 0)
    const value = Number(input?.value)
    if (!Number.isFinite(value) || !Number.isInteger(value))
      throw coded('NUMBER_RANGE', 'Terrain value must be a whole number')
    const { cx, cz, lx, lz } = chunkLocal(x, z)
    try {
      await editor.editable(cx, cz, layer, { lx, lz }, value)
      updateWorldEditAfter(cx, cz, {
        lastEdit: `terrain ${layer}:${value} at ${x},${z}`,
        lastError: null,
      })
      return { ok: true, layer, value, tile: [x, z] }
    } catch (error) {
      updateWorldEditAfter(cx, cz, {
        lastError: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }
  async function editWorldEntity(input: {
    template: number
    state: 0 | 1
    slot?: number
    page?: number
    rot?: number
    scale?: number
    entityId?: string
    tile?: [number, number]
  }): Promise<{ ok: true; slot: number; page: number; state: 0 | 1; tile: [number, number] }> {
    const editor = requireWorldEditor()
    const [x, z] = worldTile(input?.tile)
    const { cx, cz } = chunkLocal(x, z)
    const page = input?.page === undefined ? 0 : intArg(input.page, 'Page', 0)
    const state: 0 | 1 = Number(input?.state) === 1 ? 1 : 0
    const chunk = ws1Streamer?.chunk(cx, cz)
    let slot: number
    if (input?.slot !== undefined) {
      slot = intArg(input.slot, 'Slot', 0)
    } else {
      const used = new Set<number>()
      for (const r of chunk?.entityRecords ?? []) if (r.page === page) used.add(r.slot)
      slot = -1
      for (let i = 0; i < 64; i++) {
        if (!used.has(i)) {
          slot = i
          break
        }
      }
      if (slot < 0) throw coded('WORLD_SLOT_FULL', 'Entity page is full')
    }
    let entityId: Uint8Array
    const rawId = typeof input?.entityId === 'string' ? input.entityId.trim() : ''
    if (rawId) {
      try {
        entityId = fromHex(rawId)
      } catch {
        throw coded('INVALID_INPUT', 'Entity id must be 32 hex characters')
      }
      if (entityId.length !== 16)
        throw coded('INVALID_INPUT', 'Entity id must be 32 hex characters')
    } else {
      entityId = codeHash(
        new TextEncoder().encode(
          `world-edit:${ws1Info?.worldId ?? ''}:${cx},${cz}:${page}:${slot}`,
        ),
      ).slice(0, 16)
    }
    const info = renderer?.info() || get().rendererInfo
    const y = Math.round(Number(info?.height ?? 0) * 8)
    try {
      await editor.editEntity({
        cx,
        cz,
        page,
        slot,
        template: intArg(input?.template, 'Template', 1),
        entityId,
        x: x * 8,
        y,
        z: z * 8,
        rot: input?.rot === undefined ? 0 : intArg(input.rot, 'Rotation', 0),
        scale: input?.scale === undefined ? 1024 : intArg(input.scale, 'Scale', 1),
        state,
      })
      updateWorldEditAfter(cx, cz, {
        lastEdit: `entity template ${input.template} ${state ? 'removed' : 'placed'} at ${x},${z}`,
        lastError: null,
      })
      return { ok: true, slot, page, state, tile: [x, z] }
    } catch (error) {
      updateWorldEditAfter(cx, cz, {
        lastError: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }
  async function retryWorldEdits(
    tile?: [number, number],
  ): Promise<{ ok: true; terrain: number; entities: number }> {
    const editor = requireWorldEditor()
    const [x, z] = worldTile(tile)
    const { cx, cz } = chunkLocal(x, z)
    try {
      const result = await editor.retryPending(cx, cz)
      updateWorldEditAfter(cx, cz, { lastError: null })
      return { ok: true, terrain: result.terrain.length, entities: result.entities.length }
    } catch (error) {
      updateWorldEditAfter(cx, cz, {
        lastError: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }

  async function foundVillage(input: {
    id?: string
    name?: string
    x?: number
    z?: number
    w?: number
    h?: number
  }): Promise<ActionOut> {
    const [tx, tz] = typeof input.x === 'number' && typeof input.z === 'number'
      ? [Math.round(input.x), Math.round(input.z)]
      : targetTile(false)
    const x = tx
    const z = tz
    const id = (input.id || '').trim() || `v${x}_${z}`.replace(/-/g, 'm')
    const name = (input.name || '').trim() || 'Village'
    return doAction({
      VillageFound: {
        id,
        name,
        x,
        z,
        w: intArg(input.w ?? 3, 'Width', 1),
        h: intArg(input.h ?? 3, 'Height', 1),
      },
    })
  }
  async function expandVillage(village: string, x: number, z: number, w: number, h: number): Promise<ActionOut> {
    return doAction({
      VillageExpand: {
        village: textArg(village, 'Village'),
        x: intArg(x, 'X'),
        z: intArg(z, 'Z'),
        w: intArg(w, 'Width', 1),
        h: intArg(h, 'Height', 1),
      },
    })
  }
  async function joinVillage(village: string): Promise<ActionOut> {
    return doAction({ VillageJoin: { village: textArg(village, 'Village') } })
  }
  async function requestVillage(village: string): Promise<ActionOut> {
    return doAction({ VillageRequest: { village: textArg(village, 'Village') } })
  }
  async function approveVillage(village: string, target: string, role = 'Member'): Promise<ActionOut> {
    return doAction({
      VillageApprove: {
        village: textArg(village, 'Village'),
        target: textArg(target, 'Traveler'),
        role: textArg(role, 'Role'),
      },
    })
  }
  async function rejectVillage(village: string, target: string): Promise<ActionOut> {
    return doAction({
      VillageReject: { village: textArg(village, 'Village'), target: textArg(target, 'Traveler') },
    })
  }
  async function inviteVillage(village: string, target: string): Promise<ActionOut> {
    return doAction({
      VillageInvite: { village: textArg(village, 'Village'), target: textArg(target, 'Traveler') },
    })
  }
  async function setVillageRole(village: string, target: string, role: string): Promise<ActionOut> {
    return doAction({
      VillageSetRole: {
        village: textArg(village, 'Village'),
        target: textArg(target, 'Traveler'),
        role: textArg(role, 'Role'),
      },
    })
  }
  async function kickVillage(village: string, target: string): Promise<ActionOut> {
    return doAction({
      VillageKick: { village: textArg(village, 'Village'), target: textArg(target, 'Traveler') },
    })
  }
  async function leaveVillage(village: string): Promise<ActionOut> {
    return doAction({ VillageLeave: { village: textArg(village, 'Village') } })
  }
  async function setVillagePolicy(village: string, policy: RuntimeVillagePolicy): Promise<ActionOut> {
    return doAction({
      VillageSetPolicy: {
        village: textArg(village, 'Village'),
        policy: {
          admission_open: policy.admission_open !== false,
          visitor_harvest: policy.visitor_harvest === true,
          visitor_build: policy.visitor_build === true,
          visitor_storage: policy.visitor_storage === true,
          visitor_door: policy.visitor_door === true,
          steward_recovery_ticks: intArg(policy.steward_recovery_ticks ?? 1000, 'Recovery ticks', 1),
        },
      },
    })
  }
  async function proposeVillageOwner(village: string, target: string): Promise<ActionOut> {
    return doAction({
      VillageProposeOwner: {
        village: textArg(village, 'Village'),
        target: textArg(target, 'Traveler'),
      },
    })
  }
  async function acceptVillageOwner(village: string): Promise<ActionOut> {
    return doAction({ VillageAcceptOwner: { village: textArg(village, 'Village') } })
  }
  async function cancelVillageOwner(village: string): Promise<ActionOut> {
    return doAction({ VillageCancelOwner: { village: textArg(village, 'Village') } })
  }
  async function recoverVillage(village: string): Promise<ActionOut> {
    return doAction({ VillageRecover: { village: textArg(village, 'Village') } })
  }
  async function depositVillage(village: string, items: Record<string, number>): Promise<ActionOut> {
    return doAction({
      VillageDeposit: { village: textArg(village, 'Village'), items: bundleArg(items) },
    })
  }
  async function withdrawVillage(
    village: string,
    items: Record<string, number>,
    approver: string | null = null,
  ): Promise<ActionOut> {
    return doAction({
      VillageWithdraw: {
        village: textArg(village, 'Village'),
        items: bundleArg(items),
        approver: approver ? approver.trim() : null,
      },
    })
  }
  async function createVillageProject(
    village: string,
    input: { id: string; definition: string; x: number; z: number; required: Record<string, number> },
  ): Promise<ActionOut> {
    return doAction({
      VillageProjectCreate: {
        village: textArg(village, 'Village'),
        id: textArg(input.id, 'Project id'),
        definition: textArg(input.definition, 'Definition'),
        x: intArg(input.x, 'X'),
        z: intArg(input.z, 'Z'),
        required: bundleArg(input.required),
      },
    })
  }
  async function contributeVillageProject(
    village: string,
    id: string,
    items: Record<string, number>,
  ): Promise<ActionOut> {
    return doAction({
      VillageProjectContribute: {
        village: textArg(village, 'Village'),
        id: textArg(id, 'Project id'),
        items: bundleArg(items),
      },
    })
  }
  async function blockVillageProject(village: string, id: string, reason: string): Promise<ActionOut> {
    return doAction({
      VillageProjectBlock: {
        village: textArg(village, 'Village'),
        id: textArg(id, 'Project id'),
        reason: textArg(reason, 'Reason'),
      },
    })
  }
  async function cancelVillageProject(village: string, id: string): Promise<ActionOut> {
    return doAction({
      VillageProjectCancel: { village: textArg(village, 'Village'), id: textArg(id, 'Project id') },
    })
  }
  async function completeVillageProject(village: string, id: string): Promise<ActionOut> {
    return doAction({
      VillageProjectComplete: { village: textArg(village, 'Village'), id: textArg(id, 'Project id') },
    })
  }

  async function createParty(id: string, capacity = 4): Promise<ActionOut> {
    return doAction({
      PartyCreate: { id: textArg(id, 'Party id'), capacity: intArg(capacity, 'Capacity', 1) },
    })
  }
  async function inviteParty(party: string, target: string): Promise<ActionOut> {
    return doAction({
      PartyInvite: { party: textArg(party, 'Party'), target: textArg(target, 'Traveler') },
    })
  }
  async function acceptParty(party: string): Promise<ActionOut> {
    return doAction({ PartyAccept: { party: textArg(party, 'Party') } })
  }
  async function kickParty(target: string): Promise<ActionOut> {
    return doAction({ PartyKick: { target: textArg(target, 'Traveler') } })
  }
  async function leaveParty(): Promise<ActionOut> {
    return doAction('PartyLeave')
  }

  async function depositMarket(market: string, items: Record<string, number>): Promise<ActionOut> {
    return doAction({
      MarketDeposit: { market: textArg(market, 'Market'), items: bundleArg(items) },
    })
  }
  async function withdrawMarket(market: string, items: Record<string, number>): Promise<ActionOut> {
    return doAction({
      MarketWithdraw: { market: textArg(market, 'Market'), items: bundleArg(items) },
    })
  }
  async function createMarketOrder(
    market: string,
    input: {
      id: string
      give: Record<string, number>
      want: Record<string, number>
      qty: number
      visibility?: string
      expires?: number | null
    },
  ): Promise<ActionOut> {
    const expires =
      input.expires === null || input.expires === undefined
        ? null
        : intArg(input.expires, 'Expires', 0)
    return doAction({
      MarketOrder: {
        market: textArg(market, 'Market'),
        id: textArg(input.id, 'Order id'),
        give: bundleArg(input.give),
        want: bundleArg(input.want),
        qty: intArg(input.qty, 'Quantity', 1),
        visibility: textArg(input.visibility || 'Public', 'Visibility'),
        expires,
      },
    })
  }
  async function fillMarketOrder(market: string, id: string, qty: number): Promise<ActionOut> {
    return doAction({
      MarketFill: {
        market: textArg(market, 'Market'),
        id: textArg(id, 'Order id'),
        qty: intArg(qty, 'Quantity', 1),
      },
    })
  }
  async function cancelMarketOrder(market: string, id: string): Promise<ActionOut> {
    return doAction({
      MarketCancel: { market: textArg(market, 'Market'), id: textArg(id, 'Order id') },
    })
  }
  async function expireMarketOrder(market: string, id: string): Promise<ActionOut> {
    return doAction({
      MarketExpire: { market: textArg(market, 'Market'), id: textArg(id, 'Order id') },
    })
  }

  async function handoffSignature(terms: RuntimeHandoffTerms): Promise<string> {
    const identity = signingIdentity ?? ws1Identity
    if (!identity)
      throw coded('SIGNER_UNAVAILABLE', 'Signing identity is not available in this session')
    return signMessage(identity, canonicalHandoffBytes(terms))
  }
  function handoffTerms(id: string): RuntimeHandoffTerms {
    const offers = get().view?.game?.handoffs?.offers || {}
    const offer = offers[id]
    const terms = offer?.terms
    if (!terms) throw coded('HANDOFF_NOT_FOUND', 'Handoff offer not found')
    return {
      id: terms.id || id,
      proposer: String(terms.proposer || ''),
      counterparty: String(terms.counterparty || ''),
      give: terms.give || {},
      want: terms.want || {},
    }
  }
  async function openHandoff(capacity = 10): Promise<ActionOut> {
    return doAction({ HandoffOpen: { capacity: intArg(capacity, 'Capacity', 1) } })
  }
  async function depositHandoff(items: Record<string, number>): Promise<ActionOut> {
    return doAction({ HandoffDeposit: { items: bundleArg(items) } })
  }
  async function withdrawHandoff(items: Record<string, number>): Promise<ActionOut> {
    return doAction({ HandoffWithdraw: { items: bundleArg(items) } })
  }
  async function proposeHandoff(input: {
    id: string
    counterparty: string
    give: Record<string, number>
    want: Record<string, number>
  }): Promise<ActionOut> {
    const id = textArg(input.id, 'Handoff id')
    const counterparty = textArg(input.counterparty, 'Counterparty')
    const give = bundleArg(input.give)
    const want = bundleArg(input.want, true)
    const proposer = currentSession?.pk || get().session.pk
    const terms: RuntimeHandoffTerms = { id, proposer, counterparty, give, want }
    const sig = await handoffSignature(terms)
    return doAction({ HandoffPropose: { id, counterparty, give, want, sig } })
  }
  async function acceptHandoff(id: string): Promise<ActionOut> {
    const offerId = textArg(id, 'Handoff id')
    const sig = await handoffSignature(handoffTerms(offerId))
    return doAction({ HandoffAccept: { id: offerId, sig } })
  }
  async function cancelHandoff(id: string): Promise<ActionOut> {
    const offerId = textArg(id, 'Handoff id')
    const sig = await handoffSignature(handoffTerms(offerId))
    return doAction({ HandoffCancel: { id: offerId, sig } })
  }

  // ---- traveler / map import-export ----------------------------------------
  async function backupTraveler(password: string): Promise<{ ok: boolean; file?: string; message?: string; code?: string }> {
    const res = await (actionsAdapter as ActionAdapterLocal).backupTraveler(password)
    set({ ...syncAdapterPatch(), ...syncSessionPatch() })
    if (!res.ok) return res
    if (res.file && currentSession) {
      ports.download?.(res.file, 'FreeWorld-' + currentSession.pk.slice(0, 8) + '.traveler')
      notice(tr('traveler.savedNotice'))
    }
    return res
  }
  async function stageRestore(text: string, password: string): Promise<ActionOut & { staged?: StagedRestore }> {
    const res = await (actionsAdapter as ActionAdapterLocal).stageRestore(text, password)
    set({ ...syncAdapterPatch(), ...syncSessionPatch() })
    return res
  }
  async function confirmRestore(): Promise<ActionOut> {
    const res = await (actionsAdapter as ActionAdapterLocal).confirmRestore({
      confirmFn: (msg: string) => ports.confirm?.(msg) ?? false,
    })
    set({ ...syncAdapterPatch(), ...syncSessionPatch() })
    if (res.ok && res.committed) openPanel('Pack')
    else bumpRender()
    return res
  }
  function cancelRestore(): void {
    actionsAdapter?.cancelRestore()
    set(syncAdapterPatch())
    bumpRender()
  }
  async function restoreFromFile(text: string, password: string): Promise<ActionOut> {
    const staged = await stageRestore(text, password)
    if (!staged.ok) return staged
    const res = await confirmRestore()
    if (res.ok && res.committed) notice(tr('traveler.restoreDone'))
    return res
  }
  function exportMap(): { ok: boolean; text?: string; message?: string } {
    if (!actionsAdapter) return { ok: false }
    const res = actionsAdapter.exportMap()
    if (!res || !res.ok) {
      if (res?.message) notice(res.message)
      else notice(errText('BAD_IMPORT'))
      return res || { ok: false }
    }
    if (res.text) ports.download?.(res.text, 'FreeWorld-map.json')
    return res
  }
  async function stageImport(text: string): Promise<{ ok: boolean; preview?: MapImportPreview }> {
    const res = await (actionsAdapter as ActionAdapterLocal).stageImport(text)
    set(syncAdapterPatch())
    if (res.ok) bumpRender()
    return res
  }
  async function confirmImport(): Promise<ActionOut> {
    const res = await (actionsAdapter as ActionAdapterLocal).confirmImport({
      confirmFn: (msg: string) => ports.confirm?.(msg) ?? false,
    })
    set(syncAdapterPatch())
    if (res.ok) bumpRender()
    return res
  }
  function cancelImport(): void {
    if (actionsAdapter) actionsAdapter.state.pendingImport = null
    set(syncAdapterPatch())
    bumpRender()
  }
  async function reconcile(): Promise<void> {
    if (!currentSession) return
    try {
      await currentSession.reconcile('manual', { force: true })
    } catch (error) {
      notice(errText(error))
    }
    set({ ...syncSessionPatch(), ...syncAdapterPatch() })
  }
  function togglePresence(): void {
    const presence = currentSession?.presence
    if (!presence) return
    const presenceOn = presence.enabled
    if (presenceOn) {
      presence.optOut()
      writeStored('fw-presence', 'off')
    } else {
      presence.optIn()
      writeStored('fw-presence', 'on')
    }
    presence.resumed = false
    if (presenceOn === false) presence.resume?.().catch(() => {})
    notice(presence.disclosure)
    set(syncSessionPatch())
    bumpRender()
  }

  // ---- safety ---------------------------------------------------------------
  function safetyMutate(kind: 'mute' | 'unmute' | 'block' | 'unblock', pk: string): void {
    if (kind === 'mute') prefs.mute(pk)
    else if (kind === 'unmute') prefs.unmute(pk)
    else if (kind === 'block') prefs.block(pk)
    else prefs.unblock(pk)
    updatePrefs()
    if (kind === 'mute') notice(tr('safety.mutedList') + ': ' + pk.slice(0, 8))
    if (kind === 'block') notice(tr('safety.blockedList') + ': ' + pk.slice(0, 8))
    syncEncounterSnapshot()
    if (activePanel) bumpRender()
  }
  function createReport(input: { category?: string; reasonCode?: string; subjectId: string; details?: string }): void {
    try {
      reportDraft = createLocalReport({
        version: 1,
        reporterPk: currentSession?.pk,
        category: input.category,
        reasonCode: input.reasonCode,
        subjectId: input.subjectId,
        details: input.details,
      }) as LocalReport
      notice(tr('safety.reportCreated'))
      set({ reportDraft })
      bumpRender()
    } catch {
      throw coded('REPORT_FIELDS', 'Fill in the report fields correctly.')
    }
  }
  function exportReportAction(): void {
    if (!reportDraft) return
    ports.download?.(exportReport(reportDraft), 'FreeWorld-report.json')
    notice(tr('safety.reportExported'))
  }
  function reportFromChat(action: 'mute' | 'block' | 'report', entryId: string): void {
    const st = chatTabState(chatTab)
    const entry = st.channel?.history?.items.find((m) => m.id === entryId)
    if (!entry || !currentSession) return
    const label = chatLabel(entry)
    if (action === 'mute') {
      prefs.mute(entry.author)
      updatePrefs()
      notice(tr('chat.muted', { name: label }))
    } else if (action === 'block') {
      prefs.block(entry.author)
      updatePrefs()
      notice(tr('chat.blocked', { name: label }))
    } else {
      try {
        const input = chatReportInput({ reporterPk: currentSession.pk, entry } as never) as unknown as LocalReport
        reportDraft = input
        notice(tr('chat.reportMade'))
        set({ reportDraft })
        openPanel('Profile')
      } catch (error) {
        notice(errText(error))
      }
    }
    syncChat()
  }

  // ---- goals / encounters ---------------------------------------------------
  function chooseGoal(code: string): void {
    goalState = chooseNextGoal(goalState, code) as GoalState
    set({ goalState })
    bumpRender()
  }
  function toggleTaskDismissed(): void {
    const dismissed = !get().taskDismissed
    goalState = dismissGoal(goalState, dismissed) as GoalState
    set({ taskDismissed: dismissed, goalState })
    bumpRender()
  }
  function hideTip(): void {
    goalState = dismissGoal(goalState, true) as GoalState
    set({ taskDismissed: true, goalState })
  }
  function ensureEncounterPreview(): EncounterPreviewLike {
    if (!currentSession) throw coded('UNKNOWN', 'No session')
    const world = get().view?.game.realms?.[get().realm]
    if (!encounterRegistry) throw coded('UNKNOWN', 'No encounters')
    if (!encounterPreview) {
      const Ctor = EncounterPreview as unknown as new (opts: Record<string, unknown>) => EncounterPreviewLike
      encounterPreview = new Ctor({
        registry: encounterRegistry,
        profileId: currentSession.pk,
        seed: world?.seed,
        pk: currentSession.pk,
        realm: get().realm,
      })
    }
    return encounterPreview
  }
  function startEncounter(id: string, opts: { peaceful?: boolean } = {}): void {
    localAdapterAction(() => {
      const preview = ensureEncounterPreview()
      return opts.peaceful ? preview.start(id, { peaceful: true }) : preview.start(id)
    })
  }
  function chooseEncounter(action: string): void {
    localAdapterAction(() => ensureEncounterPreview().choose(action))
  }
  function resolveEncounter(): void {
    localAdapterAction(() => ensureEncounterPreview().resolve())
  }
  function retryEncounter(): void {
    localAdapterAction(() => ensureEncounterPreview().retry())
  }
  function closeEncounter(): void {
    localAdapterAction(() => ensureEncounterPreview().close())
  }

  // ---- chat -----------------------------------------------------------------
  function setChatOpen(open: boolean): void {
    chatOpen = open
    if (open) {
      chatUnread[chatTab] = 0
      chatErrors[chatTab] = null
      try {
        renderer?.stop()
      } catch {}
    }
    syncChat()
  }
  function setChatTab(tab: 'world' | 'device'): void {
    chatTab = tab
    chatUnread[tab] = 0
    chatErrors[tab] = null
    syncChat()
  }
  async function sendChat(text: string): Promise<{ ok: boolean; clearInput: boolean }> {
    if (!currentSession) return { ok: false, clearInput: false }
    const tabId = chatTab
    const st = chatTabState(tabId)
    if (!st.tab.canSend || !st.channel) return { ok: false, clearInput: false }
    const name = get().view?.game.players[currentSession.pk]?.name || ''
    chatErrors[tabId] = null
    try {
      await st.channel.send(text, { name })
      chatErrors[tabId] = null
      syncChat()
      return { ok: true, clearInput: true }
    } catch (e) {
      let message: string | null = null
      if (e instanceof ChatError) {
        const err = e as unknown as { code: string; retryAfterMs?: number }
        if (err.code === 'THROTTLED') message = tr('chat.throttled', { seconds: Math.ceil((err.retryAfterMs || 0) / 1000) })
        else if (err.code === 'OFFLINE') message = tr('chat.sendOffline')
        else if (err.code === 'SEND_FAILED') message = tr('chat.notDelivered')
        else if (err.code === 'TOO_LONG' || err.code === 'TOO_LARGE') message = tr('chat.tooLong')
        else if (err.code !== 'EMPTY') message = tr('chat.badText')
      } else message = errText(e)
      if (message) chatErrors[tabId] = message
      syncChat()
      return { ok: false, clearInput: false }
    }
  }

  // ---- session start/stop ---------------------------------------------------
  function canOpenShared(): boolean {
    return (
      !!location &&
      location.pathname.startsWith('/v1/contract/web/') &&
      ['http:', 'https:'].includes(location.protocol)
    )
  }

  async function resolveWs1Identity(options: Record<string, unknown>): Promise<Identity> {
    const deny = DENY_STORAGE || options.denyStorage === true
    let storage: Awaited<ReturnType<typeof openDurableStorage>> | null = null
    try {
      storage = await openDurableStorage({
        scope: 'ws1-identity',
        forceDeny: deny,
      })
      const stored = await storage.getIdentity().catch(() => null)
      if (stored) return stored
      const fresh = ports.crypto?.newIdentity
        ? await ports.crypto.newIdentity()
        : await newIdentity()
      if (storage.available) await storage.putIdentity(fresh).catch(() => {})
      return fresh
    } finally {
      storage?.close?.()
    }
  }

  function isWs1Shared(sharedOverride: boolean | null | undefined): boolean {
    const loc = ports.location
    if (typeof sharedOverride === 'boolean') return sharedOverride
    return !!(
      loc &&
      loc.pathname.startsWith('/v1/contract/web/') &&
      ['http:', 'https:'].includes(loc.protocol)
    )
  }

  function ws1NodeUrl(): string | null {
    const loc = ports.location
    if (!loc) return null
    return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/v1/contract/command`
  }

  function setWs1PatchStatus(next: Ws1PatchStatus): void {
    ws1Status = next
    ports.ws1?.onPatchStatus?.(next)
  }

  async function closeWs1Storage(): Promise<void> {
    const presenceTransport = ws1PresenceTransport
    ws1PresenceTransport = null
    if (presenceTransport) {
      try {
        await presenceTransport.close()
      } catch {}
    }
    const presenceNode = ws1PresenceNode
    const presenceNodeOwned = ws1PresenceNodeOwned
    ws1PresenceNode = null
    ws1PresenceNodeOwned = false
    const storage = ws1Storage
    ws1Storage = null
    ws1Editor = null
    ws1Streamer = null
    ws1Writers = []
    ws1StatusNoticeShown = false
    if (storage) {
      try {
        await storage.close()
      } catch {}
    }
    if (presenceNodeOwned && presenceNode) {
      try {
        await presenceNode.close?.()
      } catch {}
    }
    setWs1PatchStatus({ mode: 'disabled', terrain: 'unknown', entities: 'unknown' })
    set({ worldEdit: { available: false, authorized: false, reason: null } })
  }

  async function ensureWs1GameContract(
    world: { worldId: Uint8Array; epoch: number; owner: Uint8Array },
    node: WorldStorageNodeLike,
  ): Promise<void> {
    if (!ports.ws1) return
    const params = gameParams(world.worldId, world.epoch, world.owner)
    const paramBytes = encodeParams(params)
    const wasm = ports.ws1.gameContractWasm
    const existing = await node.get(wasm, paramBytes)
    if (!existing) {
      await node.put(wasm, paramBytes, new TextEncoder().encode('[]'))
    }
  }

  async function prepareWs1(
    sessionOptions: Record<string, unknown>,
    sharedOverride: boolean | null | undefined,
  ): Promise<{ stream: ChunkSource | null }> {
    const ws1 = ports.ws1
    if (!ws1) return { stream: null }
    let identity = sessionOptions.identity as Identity | undefined
    if (!identity) {
      identity = await resolveWs1Identity(sessionOptions)
      sessionOptions.identity = identity
    }
    ws1Identity = identity
    signingIdentity = identity as Identity
    const terrace = experimentalTerrace
    if (terrace && (!ws1.terraceWorldgenWasm?.length || !ws1.terraceEngineWasm?.length)) {
      throw coded('MISSING_TERRACE_ARTIFACTS', 'Terraced test-world artifacts are unavailable')
    }
    const world = terrace ? defaultWorld() : resolveWorld(identity.pk)
    const params = gameParams(world.worldId, world.epoch, world.owner)
    const key = contractKeyBase58(codeHash(ws1.gameContractWasm), encodeParams(params))
    const domain = terrace
      ? terraceGameDomain(world.worldId, world.epoch)
      : gameDomain(world.worldId, world.epoch)
    sessionOptions.domain = domain
    sessionOptions.key = key
    sessionOptions.wasmBytes = terrace ? ws1.terraceEngineWasm : ws1.engineWasm
    sessionOptions.skipLegacy = true
    const shared = terrace ? false : isWs1Shared(sharedOverride)
    let sharedWriters: Uint8Array[] = []
    let shardsHaveRecords = true
    if (shared) {
      let node = ws1.node ?? null
      let nodeOwned = false
      if (!node) {
        const url = ws1NodeUrl()
        if (url) {
          node = new WorldStorageNode({
            url,
            timeoutMs: 15000,
            persistent: true,
            maxInFlight: 4,
            maxQueue: 64,
            reconnectAttempts: 1,
            reconnectBaseMs: 250,
            reconnectMaxMs: 5000,
          })
          nodeOwned = true
        }
      }
      if (node) {
        try {
          await ensureWs1GameContract(world, node)
        } catch (error) {
          notice(
            'World Storage v1 game contract could not be published to the node: ' +
              (error instanceof Error ? error.message : String(error)),
            true,
          )
        }
      }
      const terrainWasm = ws1.terrainWasm
      const entityWasm = ws1.entityWasm
      const writers = ws1.writers?.length ? ws1.writers : [world.owner]
      sharedWriters = writers
      ws1Writers = writers
      // The shared default world's synthetic owner has no signing key, so its
      // shard contracts can never hold records; probing them only floods the
      // node and trips the storage-unavailable notice.
      const defaultOwner = defaultWorld().owner
      shardsHaveRecords = writers.some((w) => !bytesEqual(w, defaultOwner))
      if (ws1.patchReader) setWs1PatchStatus({ mode: 'active', terrain: 'unknown', entities: 'unknown' })
      if (node && terrainWasm && entityWasm && !ws1.patchReader) {
        try {
          const storage = await openBrowserWorldStorage({
            url: ws1NodeUrl() ?? undefined,
            node,
            ownsNode: nodeOwned,
            terrainWasm,
            entityWasm,
            world: { worldId: world.worldId, epoch: world.epoch },
            owner: world.owner,
            writers,
            timeoutMs: 30000,
            retries: 1,
            retryDelayMs: 50,
            maxInFlight: 4,
            maxQueue: 64,
            reconnectAttempts: 2,
            reconnectBaseMs: 250,
            reconnectMaxMs: 4000,
            pollIntervalMs: 1500,
            maxPollIntervalMs: 30000,
            periodicIntervalMs: 30000,
            onStatus: (next) => {
              setWs1PatchStatus({
                mode: next.mode,
                terrain: next.terrain,
                entities: next.entities,
                ...(next.watchedChunks !== undefined
                  ? { watchedChunks: next.watchedChunks }
                  : {}),
                ...(next.lastError ? { lastError: next.lastError } : {}),
              })
              if (
                (next.mode === 'degraded' ||
                  next.terrain === 'offline' ||
                  next.terrain === 'error' ||
                  next.entities === 'offline' ||
                  next.entities === 'error') &&
                !ws1StatusNoticeShown
              ) {
                ws1StatusNoticeShown = true
                notice(
                  'Verified terrain/entity storage unavailable; using locally generated chunks' +
                    (next.lastError ? ': ' + next.lastError : ''),
                  true,
                )
              }
            },
          })
          ws1Storage = storage
          // Storage owns the node lifecycle (including an owned persistent socket).
          node = null
        } catch (error) {
          notice(
            'World Storage v1 verified shard reader unavailable: ' +
              (error instanceof Error ? error.message : String(error)),
            true,
          )
        }
      }
      const presenceWasm = ws1.presenceContractWasm
      const presenceNode = ws1Storage?.node ?? node
      if (presenceNode && presenceWasm && presenceWasm.length) {
        try {
          const transport = new PresenceContractTransport({
            node: presenceNode,
            wasm: presenceWasm,
            worldId: toHex(world.worldId).slice(0, 16),
            epoch: world.epoch,
          })
          // A created node not handed to shard storage stays alive for presence
          // and is closed exactly once in closeWs1Storage().
          if (!ws1Storage && nodeOwned) {
            ws1PresenceNode = node
            ws1PresenceNodeOwned = true
            node = null
            nodeOwned = false
          }
          ws1PresenceTransport = transport
          const presenceOptions =
            (sessionOptions.presence as Record<string, unknown> | undefined) ?? {}
          sessionOptions.presence = { ...presenceOptions, regionalTransport: transport }
        } catch (error) {
          notice(
            'Per-region presence contract unavailable; using filtered fallback: ' +
              (error instanceof Error ? error.message : String(error)),
            true,
          )
        }
      }
      if (node && nodeOwned) {
        try {
          await node.close?.()
        } catch {}
      }
    }
    const generator = await WorldGenerator.fromBytes(
      (terrace ? ws1.terraceWorldgenWasm : ws1.worldgenWasm) as unknown as BufferSource,
    )
    const cache = await openWorldCache()
    const worldConfig = {
      worldId: world.worldId,
      epoch: world.epoch,
      seed: world.seed,
      ...(terrace ? { terrainProfile: 'strata-terrace-1' as const } : {}),
    }
    const streamer = new WorldStreamer({
      generator,
      generate: terrace ? undefined : ws1.worker?.generate,
      world: worldConfig,
      cache,
      ...((ws1.patchReader ?? ws1Storage?.reader)
        ? { patches: (ws1.patchReader ?? ws1Storage!.reader) as PatchReader }
        : {}),
    })
    ws1Streamer = streamer
    ws1Editor = null
    let worldEdit: RuntimeWorldEditStatus
    if (shared && ws1Storage && identity && ws1Identity) {
      if (!canWriteWorld(sharedWriters, identity.pk)) {
        worldEdit = { available: true, authorized: false, reason: 'NOT_A_WRITER' }
      } else {
        try {
          ws1Editor = createWorldEditController({
            storage: { writer: ws1Storage.writer, reader: ws1Storage.reader },
            streamer,
            world: { worldId: world.worldId, epoch: world.epoch, seed: world.seed },
            writers: sharedWriters,
            signer: identity,
            owner: world.owner,
          })
          worldEdit = {
            available: true,
            authorized: true,
            pendingTerrain: 0,
            pendingEntities: 0,
            lastEdit: null,
            lastError: null,
          }
        } catch (error) {
          ws1Editor = null
          worldEdit = {
            available: true,
            authorized: false,
            reason:
              error && typeof error === 'object' && 'code' in error
                ? String((error as { code?: unknown }).code)
                : error instanceof Error
                  ? error.message
                  : String(error),
          }
        }
      }
    } else {
      worldEdit = {
        available: false,
        authorized: false,
        reason: shared ? 'NO_PERSISTENCE' : 'SOLO',
      }
    }
    set({ worldEdit })
    ws1Info = {
      kind: 'ws1',
      worldId: toHex(world.worldId),
      epoch: world.epoch,
      seed: toHex(world.seed),
      key,
      domain,
      ...(terrace ? { terrainProfile: 'strata-terrace-1' as const } : {}),
    }
    const storage = ws1Storage
    return {
      stream: {
        subscribe: (receive:(chunk:StreamChunkDataLike)=>void) => streamer.subscribe(chunk=>receive(chunk as unknown as StreamChunkDataLike)),
        loadChunk: async (cx: number, cz: number) => {
          // Render local chunks now; verified shards arrive asynchronously via watchChunk.
          const chunk = await streamer.loadChunk(
            cx,
            cz,
            storage ? { withPatches: false } : undefined,
          )
          if (storage && shardsHaveRecords && !disposed && ws1Storage === storage) {
            try {
              storage.watchChunk(cx, cz, (update) => {
                if (disposed || ws1Storage !== storage) return
                if (update.status !== 'verified') return
                try {
                  if (update.kind === 'terrain') {
                    streamer.applyRemoteRecords(
                      cx,
                      cz,
                      update.records as Parameters<WorldStreamer['applyRemoteRecords']>[2],
                      { verified: true },
                    )
                  } else {
                    streamer.applyRemoteEntityRecords(
                      cx,
                      cz,
                      update.records as Parameters<WorldStreamer['applyRemoteEntityRecords']>[2],
                      { verified: true },
                    )
                  }
                } catch {}
              })
            } catch (error) {
              if (!ws1StatusNoticeShown) {
                ws1StatusNoticeShown = true
                notice(
                  'World Storage v1 shard subscription unavailable: ' +
                    (error instanceof Error ? error.message : String(error)),
                  true,
                )
              }
            }
          }
          return resolveChunk(chunk) as unknown as StreamChunkDataLike
        },
      },
    }
  }

  async function startSession(opts: {
    profileKind?: string
    reed?: boolean
    sharedOverride?: boolean | null
  } = {}): Promise<void> {
    const kind = opts.profileKind
    const reed = !!opts.reed
    const sharedOverride = opts.sharedOverride
    await closeWs1Storage()
    if (currentSession) {
      try {
        currentSession.close()
      } catch {}
    }
    currentSession = null
    profileResetState()
    const sessionOptions: Record<string, unknown> = {
      ...(ports.session || {}),
      presence: {
        ...((ports.session as { presence?: Record<string, unknown> } | undefined)?.presence || {}),
        optedOut: !presenceEnabled(),
      },
    }
    if (ports.location) {
      sessionOptions.location = {
        pathname: ports.location.pathname,
        protocol: ports.location.protocol,
        host: ports.location.host,
      }
    }
    if (ports.clock?.now) sessionOptions.now = ports.clock.now
    if (ports.window !== undefined) sessionOptions.window = ports.window
    if (ports.websocket?.openTransport) sessionOptions.openTransport = ports.websocket.openTransport
    if (ports.websocket?.BroadcastChannel) sessionOptions.BroadcastChannel = ports.websocket.BroadcastChannel
    if (ports.session?.setIntervalFn) sessionOptions.setIntervalFn = ports.session.setIntervalFn
    if (ports.session?.clearIntervalFn) sessionOptions.clearIntervalFn = ports.session.clearIntervalFn
    if (DENY_STORAGE) sessionOptions.denyStorage = true
    if (typeof sharedOverride === 'boolean') sessionOptions.shared = sharedOverride
    const useWs1 = worldMode === 'ws1' && !!ports.ws1 && !reed
    if (useWs1) {
      const { stream } = await prepareWs1(sessionOptions, sharedOverride)
      ws1Stream = stream
    } else {
      ws1Stream = null
      ws1Info =
        worldMode === 'v1'
          ? {
              kind: 'v1',
              worldId: '',
              epoch: 0,
              seed: '',
              key: typeof sessionOptions.key === 'string' ? sessionOptions.key : '',
              domain: typeof sessionOptions.domain === 'string' ? sessionOptions.domain : '',
            }
          : null
    }
    if (reed) {
      const fresh = ports.crypto?.newIdentity ? await ports.crypto.newIdentity() : await newIdentity()
      const scope =
        'reed-demo-' + now() + '-' + Math.floor((ports.crypto?.random ? ports.crypto.random() : Math.random()) * 1e8).toString(36)
      sessionOptions.identity = fresh
      sessionOptions.storageScope = scope
      sessionOptions.profileId = scope
      sessionOptions.skipLegacy = true
      sessionOptions.shared = false
    }
    const sessionFn = session as unknown as (
      update: (view: RuntimeView) => void,
      notice: (msg: string) => void,
      options: Record<string, unknown>,
    ) => Promise<StoredSession>
    const nextStore = await sessionFn(updateView as (view: RuntimeView) => void, notice, sessionOptions)
    currentSession = nextStore as StoredSession
    if (sessionOptions.identity && typeof sessionOptions.identity === 'object' && !ws1Identity) {
      signingIdentity = sessionOptions.identity as Identity
    }
    if (useWs1 && ws1Identity && nextStore.storage?.available) {
      const storage = nextStore.storage as unknown as {
        getIdentity?(): Promise<Identity | null>
        putIdentity?(identity: Identity): Promise<void>
      }
      const existing = await storage
        .getIdentity?.()
        .catch(() => null) as Identity | null
      if (!existing) await storage.putIdentity?.(ws1Identity).catch(() => {})
    }
    const book = nextStore.engine('book') as RuntimeBook
    if (ws1Info && ws1Info.kind === 'v1') {
      ws1Info = { ...ws1Info, key: nextStore.key, domain: nextStore.domain }
    }
    set({ book, worldInfo: ws1Info, ...syncSessionPatch() })
    bindChat()
    profileKind = reed ? 'reed' : nextStore.shared ? 'shared' : kind || 'solo'
    const hadRenderer = !!renderer
    if (renderer && rendererHasStream !== !!ws1Stream) {
      try {
        renderer.dispose?.()
      } catch {}
      renderer = null
      rendererHasStream = null
    }
    if (!renderer) {
      createRendererIfReady()
    } else {
      renderer.setKeymap(keymap.toJSON())
      renderer.setReducedMotion(reducedMotion)
      try {
        renderer.go(0, 8)
      } catch {}
    }
    void hadRenderer
    gate = createIdentityGate(nextStore.key) as IdentityGate
    gate = confirmIdentity(gate, { pk: nextStore.pk, profileId: gate.profileId }) as IdentityGate
    journey = createJourneyState({
      profileKind,
      profileId: nextStore.key,
      trust: 'open',
      privacy: nextStore.shared ? 'public' : 'local',
      durability: nextStore.temporary ? 'temporary' : 'persistent',
      visibility: nextStore.shared ? 'public' : 'private',
      locale,
    }) as JourneyState
    journey = journeyReduce(journey, {
      type: 'SELECT_PROFILE',
      profileKind,
      profileId: nextStore.key,
    }) as JourneyState
    journey = journeyReduce(journey, { type: 'CONFIRM_PROFILE' }) as JourneyState
    previousView = null
    set({
      profileKind,
      gate,
      journey,
      worldInfo: ws1Info,
      view: null,
      realm: '',
      rendererInfo: null,
      goal: null,
      ...syncSessionPatch(),
    })
    if (reed) {
      try {
        const text = JSON.stringify(reedRaw)
        validateMapImport(text, { domain: nextStore.domain })
        await nextStore.import(text, { confirmed: true })
        notice(tr('journey.reedLoaded'))
      } catch (error) {
        notice(tr('journey.reedFailed', { reason: errText(error) }), true)
      }
    }
    updateView(nextStore.state.view)
    set({ ...syncSessionPatch(), ...syncAdapterPatch() })
  }

  async function chooseStart(
    action: 'solo' | 'shared' | 'restore' | 'reed' | 'legacy',
  ): Promise<void> {
    if (action !== 'restore') experimentalTerrace = false
    if (action === 'legacy') {
      worldMode = 'v1'
      closeStart()
      try {
        await startSession({ profileKind: 'legacy' })
        notice(tr('journey.legacyActive'), true)
      } catch (err) {
        notice(errText(err), true)
      }
      return
    }
    if (action === 'solo') {
      if (currentSession && !currentSession.shared && profileKind === 'solo') {
        closeStart()
        return
      }
      closeStart()
      try {
        await startSession({ profileKind: 'solo', sharedOverride: false })
      } catch (err) {
        notice(errText(err), true)
      }
      return
    }
    if (action === 'shared') {
      if (currentSession?.shared) {
        closeStart()
      } else if (canOpenShared()) {
        closeStart()
        try {
          await startSession({ profileKind: 'shared', sharedOverride: true })
        } catch (err) {
          notice(errText(err), true)
        }
      } else {
        notice(tr('journey.sharedUnavailable'), true)
      }
      return
    }
    if (action === 'restore') {
      closeStart()
      openPanel('Traveler')
      return
    }
    closeStart()
    try {
      await startSession({ profileKind: 'reed', reed: true })
    } catch (err) {
      notice(tr('journey.reedFailed', { reason: errText(err) }), true)
    }
  }

  async function useWorldStorage(): Promise<void> {
    const shared = !!currentSession?.shared
    experimentalTerrace = false
    worldMode = 'ws1'
    closePanel()
    try {
      await startSession({
        profileKind: shared ? 'shared' : 'solo',
        sharedOverride: shared,
      })
      if (ws1Info?.kind === 'ws1') notice(tr('journey.worldStorage'), false)
    } catch (err) {
      notice(errText(err), true)
    }
  }

  async function useTerraceTestWorld(): Promise<void> {
    if (!ports.ws1?.terraceWorldgenWasm?.length || !ports.ws1?.terraceEngineWasm?.length) {
      notice(tr('terrace.missing'), true)
      return
    }
    experimentalTerrace = true
    worldMode = 'ws1'
    closePanel()
    try {
      await startSession({ profileKind: 'solo', sharedOverride: false })
      notice(tr('terrace.entered'), true)
    } catch (err) {
      experimentalTerrace = false
      notice(errText(err), true)
    }
  }

  async function leaveTerraceTestWorld(): Promise<void> {
    experimentalTerrace = false
    worldMode = 'ws1'
    closePanel()
    try {
      await startSession({ profileKind: 'solo', sharedOverride: false })
      notice(tr('terrace.left'), false)
    } catch (err) {
      notice(errText(err), true)
    }
  }

  function openStart(): void {
    startOpen = true
    set({ startOpen })
  }
  function closeStart(): void {
    startOpen = false
    set({ startOpen })
  }

  async function start(): Promise<void> {
    if (started) return
    set({ status: 'starting', error: null })
    const initialReed = query.get('sample') === 'reed'
    try {
      await startSession({
        profileKind: initialReed ? 'reed' : undefined,
        reed: initialReed,
      })
    } catch (error) {
      set({ status: 'error', error: error instanceof Error ? error.message : String(error) })
      throw error
    }
    started = true
    set({ status: 'ready' })
    try {
      renderer?.start()
    } catch {}
    set({ ...syncAdapterPatch(), ...syncSessionPatch() })
    // Auto-config: start straight into the world. Setup stays available from Profile.
    closeStart()
    if (initialReed) notice(tr('journey.reedLoaded'))
    const intervalFn = setIntervalFn
    heartbeatTimer = intervalFn(() => {
      if (!currentSession || disposed) return
      try {
        const { pos, dir } = renderer ? renderer.info() : { pos: [0, 0] as [number, number], dir: 0 }
        currentSession
          .heartbeat(pos, dir)
          .catch((e) => notice(errText(e)))
        writeStored('fw-pos-' + currentSession.pk + '-' + get().realm, JSON.stringify(pos))
      } catch {}
    }, 1800)
    // Position presence runs ahead of the heartbeat so moving samples reach
    // the manager's 500 ms publish cadence instead of the 1800 ms heartbeat.
    presenceTimer = intervalFn(() => {
      if (!currentSession || disposed) return
      const update = currentSession.presenceUpdate
      if (typeof update !== 'function') return
      try {
        const { pos, dir } = renderer ? renderer.info() : { pos: [0, 0] as [number, number], dir: 0 }
        update.call(currentSession, pos, dir).catch(() => {})
      } catch {}
    }, 250)
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    cancelTreeHarvest()
    void closeWs1Storage()
    ports.ws1?.worker?.dispose()
    if (heartbeatTimer !== null) {
      try {
        clearIntervalFn(heartbeatTimer)
      } catch {}
      heartbeatTimer = null
    }
    if (presenceTimer !== null) {
      try {
        clearIntervalFn(presenceTimer)
      } catch {}
      presenceTimer = null
    }
    for (const off of chatOffs) {
      try {
        off()
      } catch {}
    }
    chatOffs = []
    if (currentSession) {
      try {
        currentSession.close()
      } catch {}
    }
    currentSession = null
    if (renderer) {
      try {
        renderer.dispose?.()
      } catch {}
      renderer = null
    }
    started = false
  }

  function attachRenderer(container: unknown): void {
    rendererContainer = container
    if (currentSession && !renderer) {
      createRendererIfReady()
      set({ ...syncSessionPatch() })
      syncRendererDerived()
    }
  }

  // ---- key handling / motion ------------------------------------------------
  function handleKeyDown(ev: KeyInput): KeyHandleResult {
    const result: KeyHandleResult = { preventDefault: false, focusChat: false, handled: false }
    if (ev.defaultPrevented) return result
    // Chat shortcut layer (runs before the game shortcut layer like main.js).
    if (!ev.repeat && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      if (!ev.editable && !startOpen && !rebinding) {
        if (ev.code === 'KeyT' || (ev.key === 'Enter' && ev.onCanvas)) {
          result.preventDefault = true
          result.handled = true
          setChatOpen(true)
          result.focusChat = true
          return result
        }
      }
    }
    if (rebinding) {
      result.preventDefault = true
      result.handled = true
      if (ev.key !== 'Escape') {
        keymap.bind(rebinding, ev.code)
        saveKeymap(keymapStorage(), keymap)
        renderer?.setKeymap(keymap.toJSON())
      }
      rebinding = ''
      set({ rebinding, keymap: keymap.toJSON() })
      bumpRender()
      return result
    }
    if (ev.key === 'Escape') {
      if (startOpen) closeStart()
      else closePanel()
      result.handled = true
      return result
    }
    if (ev.editable || ev.ctrlKey || ev.altKey || ev.metaKey) return result
    if (startOpen) return result
    if (ev.repeat && ev.code !== 'Space') return result
    if (ev.key === '?') {
      openPanel('Guide')
      result.handled = true
      return result
    }
    const numberTab = TAB_ORDER[Number(ev.key) - 1]
    const codeTab: Record<string, string> = {
      KeyB: 'Build',
      KeyM: 'Map',
      KeyI: 'Pack',
      KeyC: 'Craft',
      KeyP: 'Profile',
    }
    const tabName = numberTab || codeTab[ev.code]
    if (tabName) {
      if (activePanel === tabName) closePanel()
      else openPanel(tabName)
      result.handled = true
      return result
    }
    if (activePanel) return result
    const action = keymap.actionForCode(ev.code)
    if (action === 'interact') {
      void interact()
      result.handled = true
      return result
    }
    if (action && action !== 'interact') cancelTreeHarvest()
    if (action === 'jump' || ev.code === 'Space') result.preventDefault = true
    try {
      renderer?.moveKey({ code: ev.code, repeat: ev.repeat })
    } catch {}
    result.handled = true
    return result
  }
  function moveKey(ev: { code: string; repeat?: boolean }): void {
    cancelTreeHarvest()
    try {
      renderer?.moveKey(ev)
    } catch {}
  }
  function stopMovement(): void {
    try {
      renderer?.stop()
    } catch {}
  }
  function setStick(x: number, z: number): void {
    if (!renderer) return
    if (x || z) cancelTreeHarvest()
    renderer.stick.x = x
    renderer.stick.z = z
  }
  function zoom(step: number): void {
    renderer?.zoom(step)
  }
  function walkTo(x: number, z: number): void {
    cancelTreeHarvest()
    actionsAdapter?.teleport(() => renderer?.go(x, z))
    set(syncAdapterPatch())
    closePanel()
  }
  function walkToPeer(pk: string): void {
    cancelTreeHarvest()
    const res = actionsAdapter?.teleport(() => renderer?.goToPeer(pk))
    set(syncAdapterPatch())
    if (res?.result) closePanel()
  }
  function drawMap(canvas: unknown, big = false): void {
    try {
      renderer?.drawMap(canvas, big)
    } catch {}
  }

  // ---- commands object ------------------------------------------------------
  const commands: RuntimeCommands = {
    start,
    startSession,
    chooseStart,
    useWorldStorage,
    useTerraceTestWorld,
    leaveTerraceTestWorld,
    openStart,
    closeStart,
    openPanel,
    closePanel,
    togglePanel,
    refreshPanel,
    setLocale,
    confirmConsent,
    setDraft,
    selectionToken,
    act,
    doAction,
    checkReach,
    interact,
    gather,
    harvest,
    water,
    travel,
    craft,
    eat,
    rest,
    respawn,
    acceptQuest,
    claimQuest,
    moveStack,
    splitStack,
    mergeStack,
    equip,
    unequip,
    useItem,
    repair,
    salvage,
    dropItem,
    pickupItem,
    chestStore,
    chestTake,
    build,
    placeDesign,
    remove,
    postNote,
    setName,
    markHome,
    recallHome,
    setLaw,
    joinNation,
    leaveNation,
    foundNation,
    postListing,
    buyListing,
    cancelListing,
    selectListing,
    createRealm,
    publishDesign,
    backupTraveler,
    stageRestore,
    confirmRestore,
    cancelRestore,
    restoreFromFile,
    exportMap,
    exportArchive: exportMap,
    stageImport,
    confirmImport,
    cancelImport,
    reconcile,
    togglePresence,
    mute: (pk) => safetyMutate('mute', pk),
    unmute: (pk) => safetyMutate('unmute', pk),
    block: (pk) => safetyMutate('block', pk),
    unblock: (pk) => safetyMutate('unblock', pk),
    createReport,
    exportReport: exportReportAction,
    reportFromChat,
    dismissCorrection,
    chooseGoal,
    toggleTaskDismissed,
    hideTip,
    startEncounter,
    chooseEncounter,
    resolveEncounter,
    retryEncounter,
    closeEncounter,
    startWorldEncounter,
    joinEncounter,
    beginEncounter,
    encounterChoice,
    resolveEncounterAction,
    retreatEncounter,
    peacefulEncounter,
    settleEncounter,
    claimEncounter,
    missingEncounter,
    respawnEncounter,
    editWorldTerrain,
    editWorldEntity,
    retryWorldEdits,
    foundVillage,
    expandVillage,
    joinVillage,
    requestVillage,
    approveVillage,
    rejectVillage,
    inviteVillage,
    setVillageRole,
    kickVillage,
    leaveVillage,
    setVillagePolicy,
    proposeVillageOwner,
    acceptVillageOwner,
    cancelVillageOwner,
    recoverVillage,
    depositVillage,
    withdrawVillage,
    createVillageProject,
    contributeVillageProject,
    blockVillageProject,
    cancelVillageProject,
    completeVillageProject,
    createParty,
    inviteParty,
    acceptParty,
    kickParty,
    leaveParty,
    depositMarket,
    withdrawMarket,
    createMarketOrder,
    fillMarketOrder,
    cancelMarketOrder,
    expireMarketOrder,
    openHandoff,
    depositHandoff,
    withdrawHandoff,
    proposeHandoff,
    acceptHandoff,
    cancelHandoff,
    setChatOpen,
    setChatTab,
    sendChat,
    toggleSound,
    setReducedMotion: setReducedMotionValue,
    toggleReducedMotion: () => setReducedMotionValue(!reducedMotion),
    cycleQuality,
    setGraphics(next,quality,lighting){
      if(lighting)renderer?.setLighting?.(lighting)
      if(!renderer)return
      if(quality==='auto'||quality&&QUALITY_NAMES.includes(quality))renderer.setQuality(quality)
      style=next
      writeStored('fw-style',style)
      renderer.setStyle?.(style)
      syncRendererDerived()
    },
    beginRebind,
    resetKeymap,
    handleKeyDown,
    moveKey,
    stopMovement,
    setStick,
    zoom,
    walkTo,
    walkToPeer,
    drawMap,
  }

  const runtime: GameRuntime = {
    store,
    commands,
    selectors,
    get session() {
      return currentSession
    },
    start,
    dispose,
    attachRenderer,
    getRenderer: () => renderer,
    getActionsAdapter: () => actionsAdapter,
    getWs1PatchStatus: () => ({ ...ws1Status }),
    tr,
    errText,
    notice,
    getDraft: (key: string) => drafts.get(key),
    draftSnapshot: () => drafts.snapshot(),
    who: (pk: string) => selectors.selectWho(get(), pk),
    labels: () => ({ resources: selectors.RESOURCES, descriptions: selectors.ITEM_DESCRIPTIONS }),
    sitesNear,
    wildlifeInChunk,
  }
  void chime
  const localHost = ports.location?.host || ''
  if (
    FW_TEST ||
    localHost.startsWith('127.0.0.1') ||
    localHost.startsWith('localhost')
  ) {
    const g = globalThis as unknown as Record<string, unknown>
    g.__fwRuntime = runtime
  }
  return runtime
}
