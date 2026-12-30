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
} from './ui.ts'
import { loadKeymap, prefersReducedMotion, saveKeymap } from './input.ts'
import encountersRaw from '../../../content/encounters/registry.json' with { type: 'json' }
import reedRaw from '../../../examples/Reed-Landing.json' with { type: 'json' }
import type { RuntimePorts, StoragePort } from './ports.ts'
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
  RuntimeState,
  RuntimeView,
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
  resolveWorld,
  encodeParams,
  gameDomain,
  gameParams,
  openWorldCache,
  resolveChunk,
  toHex,
} from '@freeworld/world-storage'
import type {
  RuntimeWorldInfo,
  StreamChunkDataLike,ChunkSource,LightPreset,
} from './types.ts'
import * as selectors from './selectors.ts'

const TAB_ORDER = ['Pack', 'Craft', 'Build', 'Village', 'Market', 'Map', 'Worlds', 'Journal']
const QUALITY_NAMES = ['high', 'shadow-512', 'shadow-256', 'dpr-1.25', 'dpr-1.0', 'foliage-low']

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
  gather(target: [number, number], opts?: { check?: boolean; selectionToken?: SelectionToken }): Promise<ActionOut>
  harvest(target: [number, number]): Promise<ActionOut>
  water(target: [number, number]): Promise<ActionOut>
  travel(target: [number, number]): Promise<ActionOut>
  craft(recipe: string): Promise<ActionOut>
  eat(item: string): Promise<ActionOut>
  rest(): Promise<ActionOut>
  acceptQuest(id: string): Promise<ActionOut>
  claimQuest(id: string): Promise<ActionOut>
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
  startEncounter(id: string, opts?: { peaceful?: boolean }): void
  chooseEncounter(action: string): void
  resolveEncounter(): void
  retryEncounter(): void
  closeEncounter(): void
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
  tr(key: string, params?: Record<string, unknown>): string
  errText(error: unknown, params?: Record<string, unknown>): string
  notice(message: string, hold?: boolean): void
  getDraft(key: string): string
  draftSnapshot(): Record<string, string>
  who(pk: string): string
  labels(): { resources: readonly string[]; descriptions: Readonly<Record<string, string>> }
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
  let ws1Info: RuntimeWorldInfo | null = null
  let ws1Identity: Identity | null = null
  let ws1Stream: ChunkSource | null = null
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
    view: null,
    realm: '',
    rendererInfo: null,
    rendererStats: null,
    quality: null,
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
  async function doAction(action: unknown, exit = false, options: Record<string, unknown> = {}): Promise<ActionOut> {
    const res = await act(action, { ...options, exit })
    if (res.ok) chime()
    return res
  }
  function checkReach(): void {
    if (!renderer) return
    const info = renderer.info()
    if (info.distance > 2.22) throw coded('MOVE_CLOSER', 'Move closer to this tile first')
  }
  async function interact(): Promise<ActionOut | null> {
    const prompt = selectors.selectPrompt(get())
    if (prompt.kind === 'walk') {
      if (prompt.target && renderer) renderer.go(prompt.target[0], prompt.target[1])
      return null
    }
    if (prompt.kind === 'inspect' || prompt.kind === 'build') {
      openPanel('Build')
      return null
    }
    if (prompt.action !== null && prompt.action !== undefined) return doAction(prompt.action)
    return null
  }
  async function gather(
    target: [number, number],
    opts: { check?: boolean; selectionToken?: SelectionToken } = {},
  ): Promise<ActionOut> {
    if (opts.check) checkReach()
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

  async function ensureWs1GameContract(
    options: Record<string, unknown>,
    world: { worldId: Uint8Array; epoch: number; owner: Uint8Array },
    sharedOverride: boolean | null | undefined,
  ): Promise<void> {
    const loc = ports.location
    const shared =
      typeof sharedOverride === 'boolean'
        ? sharedOverride
        : !!(
            loc &&
            loc.pathname.startsWith('/v1/contract/web/') &&
            ['http:', 'https:'].includes(loc.protocol)
          )
    if (!shared || !ports.ws1 || !loc) return
    const url = `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/v1/contract/command`
    const node = new WorldStorageNode({ url, timeoutMs: 15000 })
    const params = gameParams(world.worldId, world.epoch, world.owner)
    const paramBytes = encodeParams(params)
    const wasm = ports.ws1.gameContractWasm
    const existing = await node.get(wasm, paramBytes)
    if (!existing) {
      await node.put(wasm, paramBytes, new TextEncoder().encode('[]'))
    }
    void options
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
    const world = resolveWorld(identity.pk)
    const params = gameParams(world.worldId, world.epoch, world.owner)
    const key = contractKeyBase58(codeHash(ws1.gameContractWasm), encodeParams(params))
    const domain = gameDomain(world.worldId, world.epoch)
    sessionOptions.domain = domain
    sessionOptions.key = key
    sessionOptions.wasmBytes = ws1.engineWasm
    sessionOptions.skipLegacy = true
    try {
      await ensureWs1GameContract(sessionOptions, world, sharedOverride)
    } catch (error) {
      notice(
        'World Storage v1 game contract could not be published to the node: ' +
          (error instanceof Error ? error.message : String(error)),
        true,
      )
    }
    const generator = await WorldGenerator.fromBytes(ws1.worldgenWasm as unknown as BufferSource)
    const cache = await openWorldCache()
    const streamer = new WorldStreamer({
      generator,
      generate:ws1.worker?.generate,
      world: { worldId: world.worldId, epoch: world.epoch, seed: world.seed },
      cache,
    })
    ws1Info = {
      kind: 'ws1',
      worldId: toHex(world.worldId),
      epoch: world.epoch,
      seed: toHex(world.seed),
      key,
      domain,
    }
    return {
      stream: {
        subscribe: (receive:(chunk:StreamChunkDataLike)=>void) => streamer.subscribe(chunk=>receive(chunk as unknown as StreamChunkDataLike)),
        loadChunk: async (cx: number, cz: number) =>
          resolveChunk(await streamer.loadChunk(cx, cz)) as unknown as StreamChunkDataLike,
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
    if (!nextStore.shared && !reed) {
      notice(
        'Play multiplayer: host a local node with bash scripts/freenet/play-freenet.sh, then open the URL it prints in two browser profiles.',
        true,
      )
    }
  }

  async function chooseStart(
    action: 'solo' | 'shared' | 'restore' | 'reed' | 'legacy',
  ): Promise<void> {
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
    if (!initialReed && !currentSession?.shared) openStart()
    else if (!initialReed) closeStart()
    else {
      closeStart()
      notice(tr('journey.reedLoaded'))
    }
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
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    ports.ws1?.worker?.dispose()
    if (heartbeatTimer !== null) {
      try {
        clearIntervalFn(heartbeatTimer)
      } catch {}
      heartbeatTimer = null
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
    if (action === 'jump' || ev.code === 'Space') result.preventDefault = true
    try {
      renderer?.moveKey({ code: ev.code, repeat: ev.repeat })
    } catch {}
    result.handled = true
    return result
  }
  function moveKey(ev: { code: string; repeat?: boolean }): void {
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
    renderer.stick.x = x
    renderer.stick.z = z
  }
  function zoom(step: number): void {
    renderer?.zoom(step)
  }
  function walkTo(x: number, z: number): void {
    actionsAdapter?.teleport(() => renderer?.go(x, z))
    set(syncAdapterPatch())
    closePanel()
  }
  function walkToPeer(pk: string): void {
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
    acceptQuest,
    claimQuest,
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
    tr,
    errText,
    notice,
    getDraft: (key: string) => drafts.get(key),
    draftSnapshot: () => drafts.snapshot(),
    who: (pk: string) => selectors.selectWho(get(), pk),
    labels: () => ({ resources: selectors.RESOURCES, descriptions: selectors.ITEM_DESCRIPTIONS }),
  }
  void chime
  return runtime
}
