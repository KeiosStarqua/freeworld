// Public and shared types for the durable world client.
// TODO(protocol-types): converge SignedPacket/Identity/engine shapes with
// `packages/protocol-types` once it exists; these are local definitions.

// ---- Wire / identity -------------------------------------------------------

/** A signed envelope: `m` is the exact signed UTF-8 body, `s` the 128-hex Ed25519 signature. */
export interface SignedPacket {
  m: string
  s: string
}

/** Traveler identity: lowercase-hex public key plus the non-extractable-friendly signing key. */
export interface Identity {
  pk: string
  key: CryptoKey
}

/** Result of `verifyPacket`: structural facts about an authenticated packet. */
export interface VerifiedPacket {
  version: 1 | 2
  body: unknown[]
  author: string
  realm: string
  domain: string
  presence: boolean
  id: string
}

/** Genesis profile (v2) used to derive the signing domain. */
export interface WorldProfile {
  rules_version: string
  terrain_version: number
  profile_type: string
  atlas_namespace: string
  seed: number
  yield_rate: number
  grow: number
  commons: boolean
}

// ---- V1 actions (signed input) --------------------------------------------

/** v1 action, mirroring the Rust `game::Action` enum as externally tagged JSON. */
export type V1Action =
  | { Name: string }
  | { Gather: [number, number] }
  | { Craft: string }
  | { Build: [number, number, string, string] }
  | { Remove: [number, number] }
  | { Tend: [number, number] }
  | { Reap: [number, number] }
  | { Home: [number, number] }
  | { Nation: string }
  | { Join: string }
  | { Law: boolean }
  | 'Leave'
  | { Offer: [string, number, string, number, string] }
  | { Buy: string }
  | { Cancel: string }
  | { Realm: [string, number, number, number, boolean] }
  | { Travel: [number, number] }
  | 'Return'
  | { Design: [string, number, string, number] }
  | { Note: [number, number, string] }
  | { Here: [number, number, number] }

// ---- Engine (Rust/WASM rules) ---------------------------------------------

/** One applied history row: `[packetId, ...engine-defined fields]`. */
export type HistoryEntry = [id: string, ...rest: unknown[]]

export interface PlayerState {
  realm?: string
  [key: string]: unknown
}

export interface GameState {
  players: Record<string, PlayerState | undefined>
  history: HistoryEntry[]
  [key: string]: unknown
}

/** Projection returned by the Rust rules engine. */
export interface WorldView {
  game: GameState
  rejected: Record<string, string | undefined>
  tip: string
  /** Presence samples keyed by author: `[seq:idPrefix, realm, x, z, facing]`. */
  visitors: Record<string, unknown>
  [key: string]: unknown
}

export interface EngineState {
  events: SignedPacket[]
  view: WorldView
  [key: string]: unknown
}

/** Operations of the shipped engine ABI. */
export type EngineOp = 'grid' | 'tile' | 'resources' | 'book' | 'merge' | 'try' | 'reset'

export interface EngineParams {
  seed?: number
  x?: number
  z?: number
  cx?: number
  cz?: number
  events?: SignedPacket[]
  [key: string]: unknown
}

export interface EngineResultMap {
  grid: unknown
  tile: { height: number; water: boolean; resource: number; structure?: boolean }
  resources: { resources: { id: string; template: number; x: number; z: number; resource: number }[] }
  book: { craft: unknown; build: unknown; quests?: unknown; skills?: unknown }
  merge: EngineState
  try: EngineState
  reset: EngineState
}

/** Callable rules engine (`createEngine` result). Throws on rejected input. */
export type Engine = <Op extends EngineOp>(
  op: Op,
  params?: EngineParams,
) => EngineResultMap[Op]

// ---- Storage ---------------------------------------------------------------

export type OutboxState =
  | 'Draft'
  | 'SavedLocal'
  | 'Sent'
  | 'TransportAck'
  | 'ObservedInState'

export type ReducerStatus = 'Pending' | 'Applied' | 'Rejected'

export interface OutboxError {
  code: string
  message: string
}

/** Durable outbox row for one signed intent. */
export interface OutboxRecord {
  id: string
  packet: SignedPacket
  author: string
  seq: number | null
  state: OutboxState
  reducerStatus: ReducerStatus
  unknown: boolean
  attempts: number
  quarantined: boolean
  createdAt?: number
  updatedAt?: number
  fromImport?: boolean
  volatile?: boolean
  unknownReason?: string
  lastError?: OutboxError
  persistError?: string
  quarantineCode?: string
}

/** A draft has no authenticated ID yet. */
export type OutboxDraft = Omit<OutboxRecord, 'id'> & { id: string | null }

export interface StoredPacket extends SignedPacket {
  id: string
  author: string | null
  seq?: number | null
}

export interface HeadRecord {
  id: string
  author: string
  seq: number
  packetId: string
}

export interface ExpectedHead {
  id: string | null | undefined
  seq: number
}

export interface JournalEntry {
  id?: string
  kind: string
  at: number
  key?: number
  [key: string]: unknown
}

export interface CommitIntentEntry {
  packet: SignedPacket
  id: string
  author: string
  seq: number | null
  expectedHead: ExpectedHead | null | undefined
  outbox: OutboxRecord
  journal?: JournalEntry
}

export interface CommitIncomingEntry {
  packets?: StoredPacket[]
  heads?: HeadRecord[]
}

export interface CommitImportEntry {
  packets?: StoredPacket[]
  outbox?: OutboxRecord[]
  journal?: JournalEntry[]
}

/** Transient session storage seam used by the session and outbox. */
export interface DurableStorage {
  available: boolean
  volatile: boolean
  reason: string | null
  name: string | null
  /** True when commits are transactional compare-and-set. */
  cas: boolean
  getIdentity(): Promise<Identity | null>
  putIdentity(identity: Identity): Promise<void>
  getPackets(): Promise<SignedPacket[]>
  getHeads(): Promise<HeadRecord[]>
  getHead(author: string): Promise<HeadRecord | null>
  getOutbox(): Promise<OutboxRecord[]>
  getJournal(): Promise<JournalEntry[]>
  commitIntent(entry: CommitIntentEntry): Promise<{ head: { author: string; seq: number | null; packetId: string } } | void>
  commitIncoming(entry: CommitIncomingEntry): Promise<void>
  commitImport(entry: CommitImportEntry): Promise<void>
  putOutbox(record: OutboxRecord): Promise<void>
  deleteOutbox(id: string): Promise<void>
  appendJournal(entry: JournalEntry): Promise<void>
  close(): void
}

/** Legacy v1 save reader result. Read-only unless a fixture seeded it. */
export interface LegacySave {
  available: boolean
  volatile?: boolean
  readOnly?: boolean
  identity: Identity | null
  events: SignedPacket[]
  reason?: string
  close?(): void
}

// ---- Transport seam --------------------------------------------------------

export interface PacketBatchResult {
  packet: SignedPacket
  status: 'sent' | 'unknown' | 'quarantined' | 'failed' | (string & {})
  error?: { code?: string; message?: string }
}

/** Connected durable transport used by the session (`DurableTransportClient`). */
export interface SessionWire {
  closed: boolean
  ready: boolean
  generation: number
  connect(): Promise<unknown>
  send(packets: SignedPacket[]): Promise<unknown>
  read(): Promise<{ packets: SignedPacket[] }>
  close(): void
}

export type PacketSource = 'get' | 'notification' | 'bootstrap' | 'broadcast' | 'import' | (string & {})

export interface ReceiveOptions {
  source?: PacketSource
  authoritative?: boolean
  fresh?: boolean
  persist?: boolean
  /** Rebroadcast accepted packets to sibling tabs. */
  post?: boolean
}

// ---- Presence --------------------------------------------------------------

export interface PresenceSample {
  version?: 1
  context?: string
  author: string
  seq: string
  seqNum?: number
  id: string
  realm: string
  x: number
  z: number
  facing: number
  visible: boolean
}

export interface PresenceEntry extends PresenceSample {
  seqNum: number
  lastFreshAt: number | null
}

export type PresenceApplyResult =
  | { accepted: true; sample: PresenceEntry }
  | { accepted: false; reason: string }

export interface PresenceBookLike {
  staleAfterMs: number
  now: () => number
  entries: Map<string, PresenceEntry>
  stats: { accepted: number; staleSamples: number; sweeps: number; expired: number }
  applySample(
    sample: PresenceSample,
    options?: { fresh?: boolean; now?: number },
  ): PresenceApplyResult
  ingest(
    packet: unknown,
    context: string,
    options?: { fresh?: boolean; now?: number },
  ): Promise<PresenceApplyResult>
  sweep(now?: number): string[]
  maxFor(author: string): { seq: number; id: string } | null
  nextSequence(author: string): number
  view(options?: { includeHidden?: boolean }): Record<string, unknown>
}

export interface PresenceTransport {
  publish(packet: SignedPacket): Promise<unknown> | unknown
  subscribe?(listener: (packet: SignedPacket) => void): (() => unknown) | void
  readSnapshot?(): Promise<SignedPacket[]>
  readAuthorMax(context: string, author: string): Promise<{ seq: number; id: string } | null>
}

// ---- Chat ------------------------------------------------------------------

export interface ChatTransportLike {
  kind?: string
  status?: string
  canPublish?(): boolean
  publish(packet: SignedPacket): Promise<unknown> | unknown
  subscribe?(listener: (packet: SignedPacket, meta?: { history?: boolean }) => void): (() => unknown) | undefined
  close?(): void
  onStatus?(listener: (status: string, error: unknown) => void): (() => unknown) | undefined
  start?(): unknown
}

export interface ChatMessageEntry {
  id: string
  author: string
  name: string
  text: string
  seq: number
  at: number
  own: boolean
  history?: boolean
}

export interface ChatHistoryLike {
  items: ChatMessageEntry[]
  readonly size: number
  has(id: string): boolean
  add(entry: ChatMessageEntry): boolean
  view(prefs?: unknown): ChatMessageEntry[]
  clear(): void
}

export interface ChatChannelLike {
  identity: Identity
  readonly kind: string
  readonly status: string
  transport?: unknown
  history: ChatHistoryLike
  onStatus(listener: (status: string, error?: unknown) => void): () => unknown
  onMessage(listener: (entry: ChatMessageEntry) => void): () => unknown
  setPreferences(prefs: unknown): void
  send(text: string, options?: { name?: string }): Promise<unknown>
  receive(packet: unknown, meta?: unknown): Promise<unknown>
  messages(): ChatMessageEntry[]
  close(): void
}

// ---- Session public API ----------------------------------------------------

/** What the UI renders: the engine view with live presence merged into `visitors`. */
export type SessionView = WorldView

export type SessionUpdate = (view: SessionView) => void
export type SessionNotice = (message: string) => void

export type SessionMode = string

export interface SessionState extends EngineState {
  view: SessionView
}

export interface SessionStats {
  durableReplays: number
  durableResets: number
  presenceUpdates: number
  presenceOnlyNotifications: number
  fullWorldSerializations: number
  outboxSends: number
  reconcileReads: number
  reconcileBytes: number
  identityPersistError?: string
  temporaryReason?: string
}

export type RegionalPresenceUnsubscribeLike = () => unknown | PromiseLike<unknown> | void

/** Structural transport seam for real per-region presence contracts. */
export interface RegionalPresenceTransportLike {
  publish(regionKey: string, packet: SignedPacket): unknown | PromiseLike<unknown>
  subscribe(
    regionKey: string,
    handler: (packet: unknown) => void,
  ): RegionalPresenceUnsubscribeLike | PromiseLike<RegionalPresenceUnsubscribeLike>
}

export interface SessionPresenceOptions {
  transport?: PresenceTransport
  book?: PresenceBookLike
  context?: string
  publicPilot?: boolean
  actorCapacityPolicy?: boolean
  enabled?: boolean
  optedOut?: boolean
  sweepIntervalMs?: number
  now?: () => number
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>
  clearIntervalFn?: (timer: ReturnType<typeof setInterval>) => void
  /** Optional real per-region presence transport; falls back to filtered shared-log transport. */
  regionalTransport?: RegionalPresenceTransportLike
}

/** Handlers passed to a session transport opener (subset of freenet-client handlers). */
export interface SessionTransportHandlers {
  generation?: number
  onNotification?(packets: SignedPacket | SignedPacket[] | null | undefined): void
  onClose?(reason?: unknown): void
  onError?(error: unknown): void
}

export type OpenWorldFunction = (
  url: string,
  key: string,
  handlers: SessionTransportHandlers,
  options?: { timeoutMs?: number },
) => unknown

export interface SessionChatOptions {
  transport?: ChatTransportLike
  worldKey?: string
  worldTransport?: ChatTransportLike | null
  openWorld?: OpenWorldFunction
}

export type OpenTransportFunction = (
  url: string | URL,
  keyString: string,
  handlers?: SessionTransportHandlers,
  options?: { timeoutMs?: number },
) => unknown

/** Options for `session()`. Everything is injectable so tests run headless. */
export interface SessionOptions {
  domain?: string
  key?: string
  wasm?: string
  wasmBytes?: Uint8Array
  location?: { pathname: string; protocol: string; host: string }
  window?: Window | null
  now?: () => number
  shared?: boolean
  trace?: TraceEvent[]
  importLegacy?: boolean
  skipLegacy?: boolean
  profileId?: string
  storageScope?: string
  storageName?: string
  storage?: DurableStorage
  denyStorage?: boolean
  identity?: Identity
  persistIdentity?: (identity: Identity) => Promise<void> | void
  /** Freenet website sessions with a vault-backed identity may queue shared actions in memory. */
  volatileShared?: boolean
  presence?: SessionPresenceOptions
  chat?: SessionChatOptions
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>
  clearIntervalFn?: (timer: ReturnType<typeof setInterval>) => void
  BroadcastChannel?: typeof BroadcastChannel | false | null
  jitter?: () => number
  maxBatchBytes?: number
  maxBatchCost?: number
  isInvalidBatch?: (error: unknown) => boolean
  minGetIntervalMs?: number
  healthIntervalMs?: number
  timeoutMs?: number
  openTransport?: OpenTransportFunction
  unrefTimers?: boolean
  authorScope?: string
  navigator?: unknown
  requireLock?: boolean
}

export interface TraceEvent {
  kind: string
  at?: number
  id?: string | null
  [key: string]: unknown
}

export interface StagedRestore {
  staged?: boolean
  committed?: boolean
  currentPk?: string | null
  newPk?: string
  outstandingClaims?: string[]
  confirmationRequired?: boolean
  backupReminder?: string | null
  [key: string]: unknown
}

export interface RestoreCommitOptions {
  confirmed?: boolean
}

export interface RestoreStageOptions {
  filename?: string | null
  mimeType?: string | null
}

export type RestoreCommitResult =
  | {
      committed: false
      reason: string
      currentPk: string | null
      newPk: string
      outstandingClaims: string[]
    }
  | {
      committed: true
      pk: string
      outstandingClaims: string[]
      backupReminder: string | null
    }

export interface ImportOptions {
  maxBytes?: number
  maxEvents?: number
  confirmed?: boolean
  confirmation?: string
}

export interface MapImportPreview {
  domain: unknown
  eventCount: number
  durableCount: number
  presenceExcluded: number
  estimatedChanges: { appliedDelta: number; rejectedDelta: number }
  ids: string[]
  durable: SignedPacket[]
}

export interface PreparedImport {
  preview: MapImportPreview
  commit(): Promise<
    | { committed: false; duplicate: true }
    | { committed: true; packets: StoredPacket[]; outbox: OutboxRecord[] }
  >
}

export type ImportResult =
  | { committed: true; count: number }
  | { committed: false; duplicate: true }
  | { committed: false; code: string; reason: string; preview: MapImportPreview }

export interface SessionReconcileResult {
  skipped?: boolean
  paused?: boolean
  trigger?: string
  packets?: SignedPacket[]
  durationMs?: number
}

export interface HeartbeatOptions {
  visible?: boolean
}

export interface HeartbeatResult {
  skipped?: string
  seq?: number
  id?: string
  packet?: SignedPacket
}

export interface ReconcileStats {
  triggers: Record<string, number>
  reads: number
  skipped: number
  bytesRead: number
  fullGetMs: number[]
}

export interface WriterStats {
  writes: number
  conflicts: number
  lockMode: string
}
