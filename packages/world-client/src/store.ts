import { createEngine, newIdentity, sign } from '../../wasm-bindings/src/core.ts'
import {
  backup,
  stageRestore as passportStageRestore,
  confirmRestore as passportConfirmRestore,
  cancelRestore as passportCancelRestore,
} from '../../identity/src/passport.ts'
import { connect, openTransport } from '../../freenet-client/src/network.ts'
import {
  authenticatedId,
  isDurablePacket,
  isTerminalInputError,
  packetAuthor,
  presenceContext,
} from '../../freenet-client/src/packet.ts'
import { verifyPacket } from './sync/verify.ts'
import { DurableTransportClient, withTimeout } from '../../freenet-client/src/transport.ts'
import type { OpenHandlers, RawTransport } from '../../freenet-client/src/transport.ts'
import {
  openDurableStorage,
  openV1Legacy,
  v2DatabaseName,
} from './sync/storage.ts'
import { createWriterCoordinator } from './sync/coordination.ts'
import { Outbox } from './sync/outbox.ts'
import { BatchSender, JitterBackoff, Reconciler } from '../../freenet-client/src/batch.ts'
import type { SendOutcome } from '../../freenet-client/src/batch.ts'
import {
  LocalPresenceTransport,
  PresenceBook,
  PresenceChannel,
  STALE_AFTER_MS,
  SWEEP_INTERVAL_MS,
} from './sync/presence.ts'
import {
  RegionalPresenceManager,
  applyRegionalSampleToBook,
  regionForQuantized,
} from './sync/regionalPresence.ts'
import { SharedContractRegionalTransport } from './sync/regionalTransport.ts'
import {
  ChatChannel,
  LocalChatTransport,
  WORLD_ROOM,
  WorldChatTransport,
  chatContext,
  defaultChatTransport,
} from '../../chat-client/src/index.ts'
import { prepareMapImport } from './sync/map-import.ts'
import { createV1SyncAdapter } from './sync/v2-adapter.ts'
import type {
  ChatChannelLike,
  ChatTransportLike,
  DurableStorage,
  Engine,
  EngineOp,
  EngineParams,
  EngineState,
  HeartbeatOptions,
  HeartbeatResult,
  Identity,
  ImportOptions,
  ImportResult,
  LegacySave,
  OutboxRecord,
  PresenceTransport,
  RegionalPresenceTransportLike,
  PreparedImport,
  ReceiveOptions,
  ReconcileStats,
  ReducerStatus,
  SessionReconcileResult,
  RestoreCommitOptions,
  RestoreCommitResult,
  RestoreStageOptions,
  SessionNotice,
  SessionOptions,
  SessionPresenceOptions,
  SessionState,
  SessionStats,
  SessionUpdate,
  SignedPacket,
  StagedRestore,
  TraceEvent,
  V1Action,
  VerifiedPacket,
  WorldView,
  WriterStats,
} from './types.ts'

type CodedError = { code?: string; message?: string; name?: string } | null | undefined
type PacketEntry = { id: string; packet: SignedPacket }

const stageRestoreFn = passportStageRestore as unknown as (
  file: string,
  password: string,
  options?: {
    currentPk?: string | null
    outstandingClaims?: string[]
    volatileStorage?: boolean
    filename?: string | null
    mimeType?: string | null
  },
) => Promise<StagedRestore>
const confirmRestoreFn = passportConfirmRestore as unknown as (
  staged: StagedRestore,
  options?: {
    confirmed?: boolean
    pauseOutbox?: () => Promise<void>
    resumeOutbox?: () => Promise<void>
    commitIdentity?: (identity: Identity) => Promise<void>
  },
) => Promise<RestoreCommitResult>
const cancelRestoreFn = passportCancelRestore as unknown as (staged: StagedRestore) => boolean
const backupFn = backup as unknown as (identity: Identity, password: string) => Promise<string>

function readGlobal<T = unknown>(name: string): T | undefined {
  const globals = globalThis as Record<string, unknown>
  if (typeof globals[name] !== 'undefined') return globals[name] as T
  return undefined
}

function hasUnref(timer: unknown): timer is { unref(): void } {
  return Boolean(timer) && typeof (timer as { unref?: unknown }).unref === 'function'
}

function isPresencePacket(packet: SignedPacket): boolean {
  try {
    return !isDurablePacket(packet)
  } catch {
    return false
  }
}

function parseWs1Domain(
  domain: unknown,
): { worldId: string; epoch: number } | null {
  if (typeof domain !== 'string') return null
  const match = /^freeworld\/v1\/ws1-([0-9a-fA-F]{16,})-e([0-9]+)$/.exec(domain)
  if (!match) return null
  const epoch = Number(match[2])
  if (!Number.isSafeInteger(epoch) || epoch < 0 || epoch > 4_294_967_295) return null
  return { worldId: match[1].slice(0, 16).toLowerCase(), epoch }
}

export interface WorldSession {
  readonly engine: Engine
  readonly pk: string
  readonly temporary: boolean
  readonly stats: SessionStats
  readonly outbox: Outbox
  readonly presence: PresenceChannel
  readonly regionalPresence: RegionalPresenceManager | null
  readonly chat: ChatChannelLike
  readonly worldChat: ChatChannelLike | null
  readonly reconcileStats: ReconcileStats
  readonly writerStats: WriterStats
  readonly failures: OutboxRecord[]
  readonly storage: DurableStorage
  readonly shared: boolean
  readonly key: string
  readonly domain: string
  readonly state: SessionState
  readonly mode: string
  backup(password: string): Promise<string>
  restore(): Promise<never>
  stageRestore(file: string, password: string, options?: RestoreStageOptions): Promise<StagedRestore>
  commitRestore(staged: StagedRestore, options?: RestoreCommitOptions): Promise<RestoreCommitResult>
  cancelRestore(staged: StagedRestore): boolean
  act(action: V1Action): Promise<unknown>
  heartbeat(position: readonly number[], yaw: number, extra?: HeartbeatOptions): Promise<HeartbeatResult>
  presenceUpdate(position: readonly number[], yaw: number): Promise<void>
  flush(): Promise<void>
  reconcile(trigger?: string, opts?: { force?: boolean }): Promise<SessionReconcileResult>
  close(): void
  export(): string
  previewImport(text: unknown, options?: ImportOptions): Promise<PreparedImport>
  import(text: unknown, options?: ImportOptions): Promise<ImportResult>
}

export async function session(
  update?: SessionUpdate | null,
  notice?: SessionNotice | null,
  options: SessionOptions = {},
): Promise<WorldSession> {
  const domain =
    options.domain ??
    (typeof FW_DOMAIN !== 'undefined' ? FW_DOMAIN : readGlobal<string>('FW_DOMAIN'))
  const key =
    options.key ??
    (typeof FW_KEY !== 'undefined' ? FW_KEY : readGlobal<string>('FW_KEY'))
  const wasmB64 =
    options.wasm ??
    (typeof FW_WASM !== 'undefined' ? FW_WASM : readGlobal<string>('FW_WASM'))
  const wasmBytes =
    options.wasmBytes ??
    (wasmB64
      ? Uint8Array.from(atob(wasmB64), (c) => c.charCodeAt(0))
      : null)
  if (!domain || !key || !wasmBytes) throw Error('FreeWorld configuration missing')
  const locationObj =
    options.location ??
    (typeof location !== 'undefined'
      ? location
      : { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080' })
  const windowObj =
    options.window ?? (typeof window !== 'undefined' ? window : null)
  const now = options.now ?? (() => Date.now())
  const shared =
    typeof options.shared === 'boolean'
      ? options.shared
      : locationObj.pathname.startsWith('/v1/contract/web/') &&
        ['http:', 'https:'].includes(locationObj.protocol)
  const space = key + (shared ? '-net' : '-solo')
  const wsUrl =
    (locationObj.protocol === 'https:' ? 'wss:' : 'ws:') +
    '//' +
    locationObj.host +
    '/v1/contract/command'
  const trace: TraceEvent[] = options.trace ?? []
  const stats: SessionStats = {
    durableReplays: 0,
    durableResets: 0,
    presenceUpdates: 0,
    presenceOnlyNotifications: 0,
    fullWorldSerializations: 0,
    outboxSends: 0,
    reconcileReads: 0,
    reconcileBytes: 0,
  }

  // v1 legacy saves are never opened or written by default (decisions 0007/0008).
  const legacyOptIn = options.importLegacy === true || options.skipLegacy === false
  const legacy: LegacySave = legacyOptIn
    ? await openV1Legacy({ space })
    : { available: false, identity: null, events: [], close() {} }
  const profileScope: string =
    options.profileId ?? options.storageScope ?? space
  const durable: DurableStorage =
    options.storage ??
    (await openDurableStorage({
      scope: profileScope,
      name: options.storageName ?? v2DatabaseName(profileScope),
      forceDeny: options.denyStorage === true,
    }))
  let identityPersistError: string | null = null
  let storedIdentity: Identity | null = null
  if (durable.available) {
    try {
      storedIdentity = await durable.getIdentity()
    } catch {}
  }
  const initialIdentity =
    options.identity ?? storedIdentity ?? (legacyOptIn ? legacy.identity : null)
  const importedFromLegacy = !options.identity && !storedIdentity && Boolean(initialIdentity)
  let identity: Identity = initialIdentity ?? (await newIdentity())
  if (durable.available && !options.identity && (!storedIdentity || importedFromLegacy)) {
    try {
      await durable.putIdentity(identity)
    } catch (error) {
      identityPersistError = (error as CodedError)?.message || 'identity'
    }
  }
  if (identityPersistError) stats.identityPersistError = identityPersistError
  const temporary = !durable.available || Boolean(identityPersistError)
  const noticeFn = notice ?? (() => {})
  if (temporary) {
    noticeFn(
      'Storage unavailable. This session is temporary — export your map and traveler now.',
    )
  }

  const engine = (await createEngine(wasmBytes as unknown as BufferSource, domain)) as unknown as Engine
  const engineCall = (op: EngineOp, params: EngineParams = {}): EngineState => {
    if (op === 'merge') stats.durableReplays++
    if (op === 'reset') stats.durableResets++
    return engine(op, params) as EngineState
  }

  const packetById = new Map<string, PacketEntry>()
  const durablePackets: SignedPacket[] = []
  const legacyPresenceQueue: SignedPacket[] = []
  const authoritativeIds = new Set<string>()
  const storedEntries = new Map<string, PacketEntry>()
  async function collectStored(packets: SignedPacket[] | undefined): Promise<void> {
    for (const packet of packets ?? []) {
      let info
      try {
        info = await verifyPacket(packet, { domain })
      } catch {
        continue
      }
      if (info.presence) {
        if (info.version === 1) legacyPresenceQueue.push(packet)
        continue
      }
      const existing = storedEntries.get(info.id)
      if (existing) {
        if (info.version === 1 && packet.s > existing.packet.s) {
          storedEntries.set(info.id, { id: info.id, packet })
        }
        continue
      }
      storedEntries.set(info.id, { id: info.id, packet })
    }
  }
  const storedPackets = durable.available ? await durable.getPackets() : []
  await collectStored(storedPackets)
  if (legacyOptIn) await collectStored(legacy.events ?? [])
  let state: EngineState
  {
    const entries = [...storedEntries.values()]
    let accepted: PacketEntry[] = entries
    if (entries.length) {
      try {
        state = engineCall('reset', { events: entries.map((entry) => entry.packet) })
      } catch {
        state = engineCall('reset', { events: [] })
        accepted = []
        for (const entry of entries) {
          try {
            state = engineCall('merge', { events: [entry.packet] })
            accepted.push(entry)
          } catch {}
        }
      }
    } else {
      state = engineCall('reset', { events: [] })
    }
    for (const entry of accepted) {
      packetById.set(entry.id, entry)
      durablePackets.push(entry.packet)
    }
  }

  const outbox = new Outbox({ storage: durable.available ? durable : null, now, trace })
  await outbox.load()

  const presenceOptions: SessionPresenceOptions = options.presence ?? {}
  const presenceTransport: PresenceTransport =
    presenceOptions.transport ?? new LocalPresenceTransport()
  const book =
    presenceOptions.book ??
    new PresenceBook({ now, staleAfterMs: STALE_AFTER_MS })
  const presence = new PresenceChannel({
    context: presenceOptions.context ?? presenceContext(options.profileId ?? domain),
    identity,
    transport: presenceTransport,
    book,
    now,
    publicPilot: presenceOptions.publicPilot === true,
    actorCapacityPolicy: presenceOptions.actorCapacityPolicy === true,
    enabled: presenceOptions.enabled !== false,
    optedOut: presenceOptions.optedOut === true,
    sweepIntervalMs: presenceOptions.sweepIntervalMs ?? SWEEP_INTERVAL_MS,
    setIntervalFn: options.setIntervalFn,
    clearIntervalFn: options.clearIntervalFn,
  })
  // Ephemeral chat: separate signed channel, never part of state/outbox/saves.
  // Shared sessions use an injected transport or same-device tabs; solo sessions
  // get an inert local transport and the UI shows a connect-to-a-node state.
  const chat = new ChatChannel({
    context: chatContext(options.profileId ?? domain),
    identity,
    transport:
      options.chat?.transport ??
      (shared ? defaultChatTransport(options.profileId ?? domain) : new LocalChatTransport()),
    now,
  }) as unknown as ChatChannelLike
  // World channel: a public room in its own contract (FW_CHAT_KEY, published
  // beside the game contract). Only shared sessions connect; solo has none.
  const worldKey =
    options.chat?.worldKey ??
    (typeof FW_CHAT_KEY !== 'undefined' ? FW_CHAT_KEY : readGlobal<string>('FW_CHAT_KEY'))
  const worldTransport: ChatTransportLike | null =
    options.chat?.worldTransport ??
    (shared && worldKey
      ? (new WorldChatTransport({
          key: worldKey,
          timeoutMs: options.timeoutMs ?? 15000,
          open: (handlers: OpenHandlers) =>
            (options.chat?.openWorld ?? options.openTransport ?? openTransport)(
              wsUrl,
              worldKey,
              handlers,
              { timeoutMs: options.timeoutMs ?? 15000 },
            ) as Promise<RawTransport>,
        }) as unknown as ChatTransportLike)
      : null)
  const worldChat = worldTransport
    ? (new ChatChannel({
        context: chatContext(WORLD_ROOM),
        identity,
        transport: worldTransport,
        now,
      }) as unknown as ChatChannelLike)
    : null
  worldTransport?.start?.()
  let lastPresenceSignature = ''
  function presenceView(): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...state.view.visitors }
    for (const [author, entry] of Object.entries(presence.view())) merged[author] = entry
    return merged
  }
  function currentView(): WorldView {
    return { ...state.view, visitors: presenceView() }
  }
  function refreshPresenceView(): boolean {
    const view = presenceView()
    const sig = JSON.stringify(view)
    if (sig === lastPresenceSignature) return false
    lastPresenceSignature = sig
    update?.(currentView())
    return true
  }
  async function applyLegacyPresence(
    packet: SignedPacket,
    { fresh, nowMs = now() }: { fresh?: boolean; nowMs?: number } = {},
  ): Promise<boolean> {
    try {
      const info = await verifyPacket(packet, { domain })
      if (info.version !== 1 || !info.presence) return false
      const body = info.body
      const author = body[1] as string
      const realm = body[2] as string
      const [x, z, yaw] = (body[4] as { Here: [number, number, number] }).Here
      const seqNum = Number(body[3])
      book.applySample(
        {
          author,
          seq: String(seqNum),
          seqNum,
          id: (body[3] as string) + ':' + packet.s.slice(0, 16),
          realm,
          x,
          z,
          facing: yaw,
          visible: true,
        },
        { fresh, now: nowMs },
      )
      return true
    } catch {
      return false
    }
  }
  presenceTransport.subscribe?.((packet) => {
    presence
      .receive(packet, { fresh: true, now: now() })
      .then(() => refreshPresenceView())
      .catch(() => {})
  })
  for (const packet of legacyPresenceQueue)
    await applyLegacyPresence(packet, { fresh: false })

  function outcomesFromState(): Map<string, ReducerStatus> {
    const rejected = state.view?.rejected ?? {}
    const applied = new Set((state.view?.game?.history ?? []).map((h) => h[0]))
    const out = new Map<string, ReducerStatus>()
    for (const id of packetById.keys()) {
      out.set(id, rejected[id] ? 'Rejected' : applied.has(id) ? 'Applied' : 'Pending')
    }
    return out
  }
  let previousOutcomes = outcomesFromState()

  async function afterStateChange(
    { persistJournal = true }: { persistJournal?: boolean } = {},
  ): Promise<void> {
    const outcomes = outcomesFromState()
    if (persistJournal) {
      await outbox.recordOutcomeChanges(previousOutcomes, outcomes)
    }
    await outbox.updateReducerStatuses(outcomes)
    for (const id of authoritativeIds) {
      if (outbox.records.has(id)) {
        await outbox.observe(id, { resolution: 'observed_in_state' })
      }
    }
    previousOutcomes = outcomes
  }

  let channel: BroadcastChannel | undefined
  try {
    const Channel = options.BroadcastChannel ?? readGlobal<typeof BroadcastChannel>('BroadcastChannel')
    if (Channel) channel = new Channel('fw-sync-' + space)
  } catch {}
  if (channel) {
    channel.onmessage = (event) => {
      receivePackets(event.data, { source: 'broadcast', fresh: true }).catch(() => {})
    }
  }

  let queue: Promise<unknown> = Promise.resolve()
  let mode = shared ? 'Connecting' : 'Solo'
  let wire: DurableTransportClient | null = null
  let epoch = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let healthTimer: ReturnType<typeof setInterval> | null = null
  let sweepTimer: ReturnType<typeof setInterval> | null = null
  let sendQueue: Promise<unknown> = Promise.resolve()
  let closed = false
  let outboxPaused = false
  let lastReadPackets: SignedPacket[] | null = null
  let lastSendFailure: unknown = null
  const backoff = new JitterBackoff({
    jitter: options.jitter ?? Math.random,
  })
  let reconnectAttempt = 0

  const regionalDomain = parseWs1Domain(domain)
  let regional: {
    manager: RegionalPresenceManager
    transport: RegionalPresenceTransportLike
    /** Present only for the filtered shared-game-log fallback transport. */
    fallback: SharedContractRegionalTransport | null
    realm: string
    identityPk: string
    authors: Map<string, string>
  } | null = null
  const externalRegionalTransport = presenceOptions.regionalTransport ?? null

  function disposeRegional(): void {
    if (!regional) return
    const current = regional
    regional = null
    try {
      current.manager.close()
    } catch {}
    if (current.fallback) {
      try {
        current.fallback.close()
      } catch {}
    }
    for (const author of current.authors.keys()) {
      book.entries.delete(author)
    }
  }

  function syncRegionalPresenceView(nowMs = now()): void {
    if (!regional) return
    const current = regional
    try {
      current.manager.pruneExpired(nowMs)
    } catch {}
    const visible = current.manager
      .visibleSamples({ now: nowMs })
      .filter((sample) => current.manager.maintained.has(sample.regionKey))
    const visibleAuthors = new Set<string>()
    for (const sample of visible) {
      visibleAuthors.add(sample.author)
      try {
        applyRegionalSampleToBook(book, sample, { fresh: true, now: sample.receivedAt })
      } catch {}
      current.authors.set(sample.author, sample.regionKey)
    }
    for (const author of [...current.authors.keys()]) {
      if (visibleAuthors.has(author)) continue
      current.authors.delete(author)
      book.entries.delete(author)
    }
  }

  function ensureRegionalPresence(realm: string): typeof regional {
    if (!regionalDomain || !domain) return null
    if (regional && regional.realm === realm && regional.identityPk === identity.pk) {
      return regional
    }
    disposeRegional()
    let fallback: SharedContractRegionalTransport | null = null
    let transport: RegionalPresenceTransportLike
    if (externalRegionalTransport) {
      transport = externalRegionalTransport
    } else {
      fallback = new SharedContractRegionalTransport({
        publish: async (_regionKey, packet) => {
          if (!presence.enabled) {
            const error = Error('presence opted out') as Error & { code?: string }
            error.code = 'OPTED_OUT'
            throw error
          }
          if (!wire || wire.closed || !wire.ready) {
            const error = Error('transport not connected') as Error & { code?: string }
            error.code = 'NOT_CONNECTED'
            throw error
          }
          return wire.send([packet])
        },
      })
      transport = fallback
    }
    const manager = new RegionalPresenceManager({
      identity,
      worldId: regionalDomain.worldId,
      epoch: regionalDomain.epoch,
      realm,
      domain,
      transport,
      now,
      viewRadius: 1,
      // 9 visible regions plus one boundary band held for unsubscribe debounce.
      maxRegions: 12,
      onSample: () => {
        if (closed) return
        syncRegionalPresenceView(now())
        refreshPresenceView()
      },
    })
    regional = {
      manager,
      transport,
      fallback,
      realm,
      identityPk: identity.pk,
      authors: new Map(),
    }
    return regional
  }

  function routeRegionalPresence(packet: SignedPacket, info: VerifiedPacket): boolean {
    if (!regional || info.version !== 1) return false
    const current = regional
    const fallback = current.fallback
    if (!fallback) return false
    if (info.realm !== current.manager.realm) return false
    const action = info.body[4]
    if (!action || typeof action !== 'object' || !('Here' in action)) return false
    const here = (action as { Here?: unknown }).Here
    if (!Array.isArray(here) || here.length !== 3) return false
    const [x, z] = here as unknown[]
    if (
      typeof x !== 'number' ||
      typeof z !== 'number' ||
      !Number.isInteger(x) ||
      !Number.isInteger(z)
    ) {
      return false
    }
    let regionKey: string
    try {
      regionKey = regionForQuantized(
        current.manager.worldId,
        current.manager.epoch,
        info.realm,
        x,
        z,
        current.manager.regionTiles,
      ).key
    } catch {
      return false
    }
    return fallback.deliver(regionKey, packet) > 0
  }

  async function tickRegionalPresence(nowMs = now()): Promise<void> {
    if (closed || !regional || !presence.enabled) return
    try {
      await regional.manager.tick(nowMs)
    } catch {}
    if (closed) return
    syncRegionalPresenceView(now())
    refreshPresenceView()
  }

  function markTemporary(reason: string | undefined): void {
    stats.temporaryReason = reason || stats.temporaryReason || 'storage'
  }

  async function receivePackets(
    packets: unknown,
    opts: ReceiveOptions = {},
  ): Promise<WorldView | []> {
    if (!Array.isArray(packets) || !packets.length) return []
    const source = opts.source ?? 'notification'
    const authoritative =
      opts.authoritative ??
      ['get', 'notification', 'bootstrap'].includes(source)
    const fresh: PacketEntry[] = []
    const freshIds = new Set<string>()
    let knownAuthoritative = false
    let presenceActivity = false
    for (const incoming of packets) {
      const candidate = incoming as { m?: unknown; s?: unknown } | null | undefined
      if (
        !candidate ||
        typeof candidate.m !== 'string' ||
        typeof candidate.s !== 'string'
      ) {
        continue
      }
      const packet: SignedPacket = { m: candidate.m, s: candidate.s }
      let info
      try {
        info = await verifyPacket(packet, { domain })
      } catch {
        continue
      }
      if (info.presence) {
        if (regionalDomain) {
          // Regional presence is live-only: GET/bootstrap snapshots must not
          // resurrect stale UI samples after reconnect.
          const presenceFresh = opts.fresh ?? source !== 'get'
          if (
            presenceFresh &&
            !externalRegionalTransport &&
            routeRegionalPresence(packet, info)
          ) {
            presenceActivity = true
          }
          continue
        }
        if (
          info.version === 1 &&
          (await applyLegacyPresence(packet, {
            fresh: opts.fresh ?? source !== 'get',
          }))
        ) {
          presenceActivity = true
        }
        continue
      }
      if (packetById.has(info.id)) {
        if (authoritative) {
          authoritativeIds.add(info.id)
          knownAuthoritative = true
        }
        continue
      }
      if (freshIds.has(info.id)) continue
      freshIds.add(info.id)
      fresh.push({ id: info.id, packet })
    }
    if (!fresh.length) {
      if (presenceActivity && !knownAuthoritative) {
        stats.presenceOnlyNotifications++
        stats.presenceUpdates++
      }
      if (knownAuthoritative) {
        await afterStateChange()
        update?.(currentView())
      } else if (presenceActivity) {
        refreshPresenceView()
      }
      return []
    }
    let accepted: PacketEntry[] = []
    try {
      state = engineCall('merge', { events: fresh.map((f) => f.packet) })
      accepted = fresh
    } catch {
      for (const entry of fresh) {
        try {
          state = engineCall('merge', { events: [entry.packet] })
          accepted.push(entry)
        } catch {}
      }
    }
    if (!accepted.length) {
      if (presenceActivity) refreshPresenceView()
      return []
    }
    for (const { id, packet } of accepted) {
      packetById.set(id, { id, packet })
      durablePackets.push(packet)
      if (authoritative) authoritativeIds.add(id)
    }
    if (opts.persist !== false && durable.available) {
      try {
        await durable.commitIncoming({
          packets: accepted.map(({ id, packet }) => ({
            id,
            m: packet.m,
            s: packet.s,
            author: packetAuthor(packet),
            seq: null,
          })),
        })
      } catch (error) {
        markTemporary((error as CodedError)?.message)
        noticeFn('Storage write failed. Export your map now.')
      }
    }
    await afterStateChange()
    if (opts.post) channel?.postMessage?.(accepted.map((f) => f.packet))
    update?.(currentView())
    return state.view
  }

  function trackSend(promise: Promise<unknown>): Promise<unknown> {
    sendQueue = sendQueue.then(() => promise).catch(() => {})
    return sendQueue
  }

  const batchSender = new BatchSender({
    send: async (packets: SignedPacket[]) => {
      if (!wire || wire.closed || !wire.ready) {
        const error = Error('transport not connected') as Error & { code?: string }
        error.code = 'NOT_CONNECTED'
        throw error
      }
      if (wire.generation !== transportGeneration) {
        const error = Error('stale socket write') as Error & { code?: string }
        error.code = 'STALE_GENERATION'
        throw error
      }
      return wire.send(packets)
    },
    maxInFlight: 2,
    maxBytes: options.maxBatchBytes,
    maxCost: options.maxBatchCost,
    isInvalidBatch: options.isInvalidBatch,
  })
  let transportGeneration = 0

  async function dispatchOutbox(records: OutboxRecord[]): Promise<SendOutcome[]> {
    if (outboxPaused) return []
    const sendable = records.filter(
      (r) =>
        !r.quarantined &&
        !r.unknown &&
        (r.state === 'SavedLocal' || r.state === 'Sent'),
    )
    if (!sendable.length) return []
    if (!wire || wire.closed || !wire.ready) return []
    for (const record of sendable) {
      if (record.state === 'SavedLocal' || record.state === 'Sent') {
        await outbox.markSent(record.id)
      }
    }
    const byEnvelope = new Map<string, OutboxRecord>()
    const packets: SignedPacket[] = []
    for (const record of sendable) {
      const recordNow = outbox.records.get(record.id)
      if (!recordNow || recordNow.unknown) continue
      const key = recordNow.packet.m + '\u0000' + recordNow.packet.s
      byEnvelope.set(key, recordNow)
      packets.push(recordNow.packet)
    }
    if (!packets.length) return []
    stats.outboxSends++
    const results = await batchSender.sendAll(packets)
    for (const result of results) {
      const key = result.packet.m + '\u0000' + result.packet.s
      const record = byEnvelope.get(key)
      if (!record) continue
      if (result.status === 'sent') {
        await outbox.markTransportAck(record.id)
      } else if (result.status === 'unknown') {
        await outbox.markUnknown(record.id, 'send_timeout')
      } else if (result.status === 'quarantined') {
        const code = isTerminalInputError(result.error?.code)
          ? result.error.code
          : 'INVALID_PACKET'
        await outbox.quarantine(record.id, code)
      } else {
        lastSendFailure = result.error
        await outbox.noteFailure(record.id, result.error)
      }
    }
    return results
  }

  const reconciler = new Reconciler({
    readState: async () => {
      if (!wire || wire.closed || !wire.ready) return []
      const result = await wire.read()
      lastReadPackets = result.packets
      stats.reconcileReads = reconciler.stats.reads
      stats.reconcileBytes = reconciler.stats.bytesRead
      return result.packets
    },
    now,
    minIntervalMs: options.minGetIntervalMs ?? 5000,
    healthIntervalMs: options.healthIntervalMs ?? 30000,
  })

  async function reconcile(
    trigger = 'manual',
    opts: { force?: boolean } = {},
  ): Promise<SessionReconcileResult> {
    if (outboxPaused) return { skipped: true, paused: true }
    if (!shared || !wire || wire.closed || !wire.ready) return { skipped: true }
    const gen = wire.generation
    const result = await reconciler.reconcile(trigger, opts)
    if (!wire || wire.generation !== gen || wire.closed) return result
    if (result.skipped) return result
    // Unknown timed-out sends are resolved by read-and-compare first, then
    // retried with the exact same signed bytes if still missing.
    const unknown = [...outbox.records.values()].filter((r) => r.unknown)
    if (unknown.length) {
      const remote: SignedPacket[] =
        lastReadPackets ??
        (Array.isArray(result.packets) ? result.packets : [])
      const reconciled = await outbox.reconcileUnknown({
        readPackets: async () => remote,
        sendPacket: async (packet) => {
          if (!wire || wire.closed || !wire.ready)
            throw Object.assign(Error('transport not connected'), { code: 'NOT_CONNECTED' })
          if (wire.generation !== transportGeneration)
            throw Object.assign(Error('stale socket write'), { code: 'STALE_GENERATION' })
          return wire.send([packet])
        },
      })
      trace.push(...reconciled.map((entry) => ({ kind: 'reconcile_unknown', ...entry })))
    }
    await dispatchOutbox([...outbox.records.values()])
    update?.(currentView())
    return result
  }

  function scheduleReconnect(): void {
    if (closed || !shared) return
    clearTimeout(reconnectTimer ?? undefined)
    const delay = backoff.delayMs(reconnectAttempt++)
    reconnectTimer = setTimeout(() => {
      if (!closed) link()
    }, delay)
    if (options.unrefTimers && hasUnref(reconnectTimer))
      reconnectTimer.unref()
  }

  function offline(error?: unknown): void {
    if (!shared || closed) return
    if (error) console.warn((error as CodedError)?.message || error)
    epoch++
    const old = wire
    wire = null
    try {
      old?.close()
    } catch {}
    mode = 'Reconnecting'
    update?.(currentView())
    scheduleReconnect()
  }

  async function link(): Promise<void> {
    if (!shared || closed) return
    const myEpoch = ++epoch
    try {
      const url = wsUrl
      const openFn = options.openTransport ?? openTransport
      const client = new DurableTransportClient({
        open: (handlers) =>
          openFn(url, key!, handlers, { timeoutMs: options.timeoutMs ?? 15000 }) as Promise<RawTransport>,
        key,
        timeoutMs: options.timeoutMs ?? 15000,
        onPackets: async (packets, meta) => {
          if (myEpoch !== epoch || (wire !== null && wire !== client)) return
          await receivePackets(packets, {
            source: meta.source,
            fresh: meta.source !== 'get' && meta.source !== 'bootstrap',
            authoritative: ['get', 'notification', 'bootstrap'].includes(meta.source),
          })
        },
        onClose: () => {
          if (myEpoch === epoch && wire === client) offline()
        },
        onError: (error) => {
          console.warn((error as CodedError)?.message || error)
        },
      })
      wire = client
      try {
        await client.connect()
      } catch (error) {
        if (wire === client) wire = null
        throw error
      }
      if (myEpoch !== epoch || closed) {
        client.close()
        return
      }
      transportGeneration = client.generation
      reconnectAttempt = 0
      mode = 'Freenet'
      await presence.resume().catch(() => {})
      await reconcile('reconnect', { force: true })
      if (regional && presence.enabled) await tickRegionalPresence(now())
      update?.(currentView())
    } catch (error) {
      if (myEpoch === epoch && !closed) offline(error)
    }
  }

  async function act(action: V1Action): Promise<unknown> {
    const promise = queue.then(async () => {
      const run = async (): Promise<unknown> => {
        const realm = state.view.game.players[identity.pk]?.realm || 'haven'
        const p = await sign(identity, domain!, realm, state.view.tip, action)
        const id = await authenticatedId(p)
        let savedRecord: OutboxRecord | null = null
        if (durable.available) {
          const head = await durable.getHead(identity.pk)
          const expectedHead = head
            ? { id: head.packetId ?? head.id, seq: head.seq }
            : { id: null, seq: 0 }
          const nextSeq = (head?.seq ?? 0) + 1
          const draft = outbox.draft({ packet: p, author: identity.pk, seq: nextSeq })
          draft.id = id
          const saved: OutboxRecord = { ...draft, id, state: 'SavedLocal' }
          try {
            await durable.commitIntent({
              packet: p,
              id,
              author: identity.pk,
              seq: nextSeq,
              expectedHead,
              outbox: saved,
              journal: {
                id,
                kind: 'intent_saved',
                author: identity.pk,
                seq: nextSeq,
                at: now(),
              },
            })
          } catch (error) {
            trace.push({
              kind: 'writer_conflict',
              id,
              code: (error as CodedError)?.code || 'COMMIT_FAILED',
              at: now(),
            })
            if ((error as CodedError)?.name === 'HeadConflictError') {
              throw Error('Another tab wrote this traveler. Reload and try again.')
            }
            throw error
          }
          savedRecord = await outbox.trackSaved(saved)
        } else if (shared && !options.volatileShared) {
          throw Error(
            'Storage unavailable (temporary mode). Export your map and traveler before shared actions.',
          )
        } else {
          // Volatile solo prediction, or a Freenet website session whose
          // identity vault replaces Web Storage: queue the signed action in
          // memory and publish it to the contract immediately.
          const draft = outbox.draft({ packet: p, author: identity.pk, seq: null })
          draft.id = id
          savedRecord = await outbox.trackSaved({
            ...draft,
            id,
            state: 'SavedLocal',
            volatile: true,
          })
          if (!shared) markTemporary('storage')
        }
        packetById.set(id, { id, packet: p })
        durablePackets.push(p)
        const next = engineCall('merge', { events: [p] })
        state = next
        await afterStateChange()
        if (channel) channel.postMessage?.([p])
        update?.(currentView())
        const reason = state.view.rejected?.[id]
        if (shared && savedRecord) {
          trackSend(dispatchOutbox([savedRecord]))
        }
        if (reason) throw Error(reason)
        const entry = (state.view.game.history ?? []).find((h) => h[0] === id)
        return entry ? entry[3] : undefined
      }
      if (shared && durable.available) {
        return writer.run(run)
      }
      return run()
    })
    queue = promise.catch(() => {})
    return promise
  }

  const writer = createWriterCoordinator({
    scope: profileScope + ':' + (options.authorScope ?? 'atlas'),
    navigator: options.navigator ?? readGlobal<unknown>('navigator'),
    storage: durable,
    requireLock: options.requireLock,
  })

  let lastHere = ''
  let lastHereAt = 0
  async function publishHere(realm: string, x: number, z: number, yaw: number): Promise<void> {
    // Shared-game-log v1 Here packets are what cross browsers; the v2
    // PresenceChannel transport only reaches this page.
    if (!wire || wire.closed || !wire.ready || !domain || !presence.enabled) return
    const hx = Math.round(x * 100)
    const hz = Math.round(z * 100)
    const hyaw = Math.round(yaw)
    if (Math.abs(hx) > 104_857_500 || Math.abs(hz) > 104_857_500 || Math.abs(hyaw) > 360) return
    const action = { Here: [hx, hz, hyaw] as [number, number, number] }
    const where = realm + JSON.stringify(action)
    const at = now()
    if (lastHere === where && at - lastHereAt < 6000) return
    lastHere = where
    lastHereAt = at
    const packet = await sign(identity, domain, realm, String(at), action)
    if (!wire || wire.closed || !wire.ready) return
    await wire.send([packet])
  }

  async function heartbeat(
    position: readonly number[],
    yaw: number,
    extra: HeartbeatOptions = {},
  ): Promise<HeartbeatResult> {
    const [x, z] = position
    if (!shared) return { skipped: 'solo' }
    if (!presence.resumed) {
      try {
        await presence.resume()
      } catch {
        return { skipped: 'not_resumed' }
      }
    }
    const realm = state.view.game.players[identity.pk]?.realm || 'haven'
    const result = await presence.publish({
      realm,
      x,
      z,
      yaw,
      visible: extra.visible !== false,
    })
    if (result.packet) {
      stats.presenceUpdates++
      // Local display of own sample is filtered by renderer/store.pk.
      refreshPresenceView()
    }
    if (regionalDomain) {
      if (presence.enabled && extra.visible !== false) {
        const current = ensureRegionalPresence(realm)
        if (current) {
          try {
            await current.manager.update({ x, z, yaw })
          } catch {}
          syncRegionalPresenceView(now())
          refreshPresenceView()
        }
      }
    } else {
      await publishHere(realm, x, z, yaw).catch(() => {})
    }
    return result
  }

  // Fast position feed for WSv1 regions; the 1800 ms heartbeat stays the
  // legacy/local presence and persistence cadence.
  async function presenceUpdate(position: readonly number[], yaw: number): Promise<void> {
    if (closed || !shared || !presence.enabled || !regionalDomain) return
    const [x, z] = position
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    const realm = state.view.game.players[identity.pk]?.realm || 'haven'
    const current = ensureRegionalPresence(realm)
    if (!current) return
    try {
      await current.manager.update({ x, z, yaw })
    } catch {}
    syncRegionalPresenceView(now())
    refreshPresenceView()
  }

  function startPresenceSweep(): void {
    if (sweepTimer) return
    const intervalFn = options.setIntervalFn ?? setInterval
    sweepTimer = intervalFn(() => {
      const nowMs = now()
      const removed = presence.sweep(nowMs)
      if (regional) {
        syncRegionalPresenceView(nowMs)
        if (presence.enabled && (!regional.fallback || (wire && wire.ready))) {
          void tickRegionalPresence(nowMs)
        }
      }
      if (removed.length || regional) refreshPresenceView()
    }, presenceOptions.sweepIntervalMs ?? SWEEP_INTERVAL_MS) as ReturnType<typeof setInterval>
    if (options.unrefTimers && hasUnref(sweepTimer)) sweepTimer.unref()
  }

  function onFocus(): void {
    reconcile('focus').catch(() => {})
  }
  if (windowObj?.addEventListener) {
    windowObj.addEventListener('focus', onFocus)
    windowObj.addEventListener('beforeunload', (e) => {
      if (outbox.outstanding().length && (temporary || outbox.visibleFailures().length)) {
        e.preventDefault()
        e.returnValue = true
      }
    })
    windowObj.addEventListener('pagehide', () => {
      try {
        wire?.close()
      } catch {}
    })
    windowObj.addEventListener('pageshow', (e) => {
      if (e.persisted && shared) {
        // Reconnect increments generation; old socket writes are fenced.
        offline()
        link()
      }
    })
  }

  if (shared) {
    await presence.resume().catch(() => {})
    setTimeout(() => link(), 0)
    const healthInterval = options.healthIntervalMs ?? 30000
    const intervalFn = options.setIntervalFn ?? setInterval
    healthTimer = intervalFn(() => {
      reconcile('health').catch(() => {})
    }, healthInterval) as ReturnType<typeof setInterval>
    if (options.unrefTimers && hasUnref(healthTimer)) healthTimer.unref()
    startPresenceSweep()
  }

  async function previewImportImpl(
    text: unknown,
    importOptions: ImportOptions = {},
  ): Promise<PreparedImport> {
    const previewEngine = (await createEngine(
      wasmBytes as unknown as BufferSource,
      domain!,
    )) as unknown as Engine
    return prepareMapImport(text, {
      domain,
      maxBytes: importOptions.maxBytes,
      baselineEvents: state.events.filter((p) => !isPresencePacket(p)),
      baselineHistory: state.view.game.history.length,
      baselineRejected: Object.keys(state.view.rejected).length,
      engine: ((op: EngineOp, params?: EngineParams) =>
        previewEngine(op, params) as EngineState) as Engine,
      shared,
      confirmed: importOptions.confirmed ?? false,
      storage: durable.available ? durable : null,
      requireDurable: shared,
      now,
    })
  }

  function close(): void {
    closed = true
    clearTimeout(reconnectTimer ?? undefined)
    if (healthTimer) (options.clearIntervalFn ?? clearInterval)(healthTimer)
    if (sweepTimer) (options.clearIntervalFn ?? clearInterval)(sweepTimer)
    healthTimer = null
    sweepTimer = null
    disposeRegional()
    presence.close()
    chat.close()
    worldChat?.close()
    try {
      wire?.close()
    } catch {}
    wire = null
    try {
      channel?.close?.()
    } catch {}
    try {
      durable.close()
    } catch {}
    try {
      legacy.close?.()
    } catch {}
  }

  const sessionState: WorldSession = {
    engine,
    get pk() {
      return identity.pk
    },
    get temporary() {
      return temporary
    },
    get stats() {
      return stats
    },
    get outbox() {
      return outbox
    },
    get presence() {
      return presence
    },
    get regionalPresence() {
      return regional?.manager ?? null
    },
    get chat() {
      return chat
    },
    get worldChat() {
      return worldChat
    },
    get reconcileStats() {
      return reconciler.stats
    },
    get writerStats() {
      return writer.stats
    },
    get failures() {
      return outbox.visibleFailures()
    },
    get storage() {
      return durable
    },
    backup: (password) => backupFn(identity, password),
    async restore(): Promise<never> {
      throw Error(
        'Restore must be staged and explicitly confirmed via stageRestore/commitRestore',
      )
    },
    async stageRestore(file, password, restoreOptions = {}) {
      return stageRestoreFn(file, password, {
        currentPk: identity.pk,
        outstandingClaims: outbox.outstanding().map((r) => r.id),
        volatileStorage: temporary || !durable.available,
        filename: restoreOptions.filename ?? null,
        mimeType: restoreOptions.mimeType ?? null,
      })
    },
    async commitRestore(staged, { confirmed = false } = {}) {
      return confirmRestoreFn(staged, {
        confirmed,
        pauseOutbox: async () => {
          outboxPaused = true
          await queue
          await sendQueue
        },
        resumeOutbox: async () => {
          outboxPaused = false
        },
        commitIdentity: async (incoming) => {
          await queue
          await sendQueue
          if (options.persistIdentity) await options.persistIdentity(incoming as Identity)
          if (durable.available) {
            try {
              await durable.putIdentity(incoming)
            } catch (error) {
              markTemporary((error as CodedError)?.message || 'identity')
              throw error
            }
          }
          identity = incoming
          presence.identity = incoming
          disposeRegional()
          chat.identity = incoming
          if (worldChat) worldChat.identity = incoming
          presence.resumed = false
          if (shared) await presence.resume().catch(() => {})
          update?.(currentView())
        },
      })
    },
    cancelRestore: (staged) => cancelRestoreFn(staged),
    act,
    heartbeat,
    presenceUpdate,
    flush: async () => {
      await queue
      await sendQueue
      if (reconciler.inFlight) await reconciler.inFlight.catch(() => {})
      await queue
      await sendQueue
    },
    reconcile: (trigger = 'manual', opts) => reconcile(trigger, opts),
    close,
    shared,
    key,
    domain,
    get state() {
      return { ...state, view: currentView() }
    },
    get mode() {
      const n = outbox.outstanding().length
      const base = n ? 'Syncing ' + n : mode
      return base + (temporary ? ' · temporary' : '')
    },
    export() {
      stats.fullWorldSerializations++
      return JSON.stringify({
        domain,
        events: state.events.filter((p) => !isPresencePacket(p)),
      })
    },
    previewImport: previewImportImpl,
    async import(text, importOptions = {}) {
      const confirmed =
        importOptions.confirmed === true ||
        importOptions.confirmation === 'MERGE_SHARED'
      const prepared = await previewImportImpl(text, { ...importOptions, confirmed })
      if (!confirmed) {
        return {
          committed: false,
          code: 'CONFIRM_REQUIRED',
          reason: 'CONFIRMATION_REQUIRED',
          preview: prepared.preview,
        }
      }
      const commit = await prepared.commit()
      if (!commit.committed) return commit
      const freshPackets = commit.packets.map((p) => ({ m: p.m, s: p.s }))
      await receivePackets(freshPackets, {
        source: 'import',
        persist: false,
      })
      if (commit.outbox.length) {
        for (const record of commit.outbox) outbox.records.set(record.id, record)
        if (shared) {
          trackSend(dispatchOutbox(commit.outbox))
        }
      }
      if (shared) reconcile('import').catch(() => {})
      return { committed: true, count: commit.packets.length }
    },
  }
  return sessionState
}
