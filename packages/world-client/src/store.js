import { createEngine, newIdentity, sign } from '../../wasm-bindings/src/core.js'
import {
  backup,
  stageRestore as passportStageRestore,
  confirmRestore as passportConfirmRestore,
  cancelRestore as passportCancelRestore,
} from '../../identity/src/passport.js'
import { connect, openTransport } from '../../freenet-client/src/network.js'
import {
  authenticatedId,
  isDurablePacket,
  isTerminalInputError,
  packetAuthor,
  presenceContext,
} from '../../freenet-client/src/packet.js'
import { verifyPacket } from './sync/verify.js'
import { DurableTransportClient, withTimeout } from '../../freenet-client/src/transport.js'
import {
  openDurableStorage,
  openV1Legacy,
  v2DatabaseName,
} from './sync/storage.js'
import { createWriterCoordinator } from './sync/coordination.js'
import { Outbox } from './sync/outbox.js'
import { BatchSender, JitterBackoff, Reconciler } from '../../freenet-client/src/batch.js'
import {
  LocalPresenceTransport,
  PresenceBook,
  PresenceChannel,
  STALE_AFTER_MS,
  SWEEP_INTERVAL_MS,
} from './sync/presence.js'
import {
  ChatChannel,
  LocalChatTransport,
  WORLD_ROOM,
  WorldChatTransport,
  chatContext,
  defaultChatTransport,
} from '../../chat-client/src/index.js'
import { prepareMapImport } from './sync/map-import.js'
import { createV1SyncAdapter } from './sync/v2-adapter.js'

function readGlobal(name) {
  if (typeof globalThis[name] !== 'undefined') return globalThis[name]
  return undefined
}

function isPresencePacket(packet) {
  try {
    return !isDurablePacket(packet)
  } catch {
    return false
  }
}

export async function session(update, notice, options = {}) {
  const domain =
    options.domain ??
    (typeof FW_DOMAIN !== 'undefined' ? FW_DOMAIN : readGlobal('FW_DOMAIN'))
  const key =
    options.key ??
    (typeof FW_KEY !== 'undefined' ? FW_KEY : readGlobal('FW_KEY'))
  const wasmB64 =
    options.wasm ??
    (typeof FW_WASM !== 'undefined' ? FW_WASM : readGlobal('FW_WASM'))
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
  const trace = options.trace ?? []
  const stats = {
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
  const legacy = legacyOptIn
    ? await openV1Legacy({
        indexedDB: options.indexedDB,
        space,
      })
    : { available: false, identity: null, events: [], close() {} }
  const profileScope =
    options.profileId ?? options.storageScope ?? space
  const durable =
    options.storage ??
    (await openDurableStorage({
      indexedDB: options.indexedDB,
      scope: profileScope,
      name: options.storageName ?? v2DatabaseName(profileScope),
      forceDeny: options.denyStorage === true,
    }))
  let identityPersistError = null
  let storedIdentity = null
  if (durable.available) {
    try {
      storedIdentity = await durable.getIdentity()
    } catch {}
  }
  let identity =
    options.identity ?? storedIdentity ?? (legacyOptIn ? legacy.identity : null)
  const importedFromLegacy = !options.identity && !storedIdentity && Boolean(identity)
  if (!identity) identity = await newIdentity()
  if (durable.available && !options.identity && (!storedIdentity || importedFromLegacy)) {
    try {
      await durable.putIdentity(identity)
    } catch (error) {
      identityPersistError = error?.message || 'identity'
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

  const engine = await createEngine(wasmBytes, domain)
  const engineCall = (op, params = {}) => {
    if (op === 'merge') stats.durableReplays++
    if (op === 'reset') stats.durableResets++
    return engine(op, params)
  }

  const packetById = new Map()
  const durablePackets = []
  const legacyPresenceQueue = []
  const authoritativeIds = new Set()
  const storedEntries = new Map()
  async function collectStored(packets) {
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
  let state
  {
    const entries = [...storedEntries.values()]
    let accepted = entries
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

  const presenceOptions = options.presence ?? {}
  const presenceTransport =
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
  })
  // World channel: a public room in its own contract (FW_CHAT_KEY, published
  // beside the game contract). Only shared sessions connect; solo has none.
  const worldKey =
    options.chat?.worldKey ??
    (typeof FW_CHAT_KEY !== 'undefined' ? FW_CHAT_KEY : readGlobal('FW_CHAT_KEY'))
  const worldTransport =
    options.chat?.worldTransport ??
    (shared && worldKey
      ? new WorldChatTransport({
          key: worldKey,
          timeoutMs: options.timeoutMs ?? 15000,
          open: (handlers) =>
            (options.chat?.openWorld ?? options.openTransport ?? openTransport)(
              wsUrl,
              worldKey,
              handlers,
              { timeoutMs: options.timeoutMs ?? 15000 },
            ),
        })
      : null)
  const worldChat = worldTransport
    ? new ChatChannel({
        context: chatContext(WORLD_ROOM),
        identity,
        transport: worldTransport,
        now,
      })
    : null
  worldTransport?.start?.()
  let lastPresenceSignature = ''
  function presenceView() {
    const merged = { ...state.view.visitors }
    for (const [author, entry] of Object.entries(presence.view())) merged[author] = entry
    return merged
  }
  function currentView() {
    return { ...state.view, visitors: presenceView() }
  }
  function refreshPresenceView() {
    const view = presenceView()
    const sig = JSON.stringify(view)
    if (sig === lastPresenceSignature) return false
    lastPresenceSignature = sig
    update?.(currentView())
    return true
  }
  async function applyLegacyPresence(packet, { fresh, nowMs = now() } = {}) {
    try {
      const info = await verifyPacket(packet, { domain })
      if (info.version !== 1 || !info.presence) return false
      const body = info.body
      const author = body[1]
      const realm = body[2]
      const [x, z, yaw] = body[4].Here
      const seqNum = Number(body[3])
      book.applySample(
        {
          author,
          seq: String(seqNum),
          seqNum,
          id: body[3] + ':' + packet.s.slice(0, 16),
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

  function outcomesFromState() {
    const rejected = state.view?.rejected ?? {}
    const applied = new Set((state.view?.game?.history ?? []).map((h) => h[0]))
    const out = new Map()
    for (const id of packetById.keys()) {
      out.set(id, rejected[id] ? 'Rejected' : applied.has(id) ? 'Applied' : 'Pending')
    }
    return out
  }
  let previousOutcomes = outcomesFromState()

  async function afterStateChange({ persistJournal = true } = {}) {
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

  let channel
  try {
    const Channel = options.BroadcastChannel ?? readGlobal('BroadcastChannel')
    if (Channel) channel = new Channel('fw-sync-' + space)
  } catch {}
  if (channel) {
    channel.onmessage = (event) => {
      receivePackets(event.data, { source: 'broadcast', fresh: true }).catch(() => {})
    }
  }

  let queue = Promise.resolve()
  let mode = shared ? 'Connecting' : 'Solo'
  let wire = null
  let epoch = 0
  let reconnectTimer = null
  let healthTimer = null
  let sweepTimer = null
  let sendQueue = Promise.resolve()
  let closed = false
  let outboxPaused = false
  let lastReadPackets = null
  let lastSendFailure = null
  const backoff = new JitterBackoff({
    jitter: options.jitter ?? Math.random,
  })
  let reconnectAttempt = 0

  function markTemporary(reason) {
    stats.temporaryReason = reason || stats.temporaryReason || 'storage'
  }

  async function receivePackets(packets, opts = {}) {
    if (!Array.isArray(packets) || !packets.length) return []
    const source = opts.source ?? 'notification'
    const authoritative =
      opts.authoritative ??
      ['get', 'notification', 'bootstrap'].includes(source)
    const fresh = []
    const freshIds = new Set()
    let knownAuthoritative = false
    let presenceActivity = false
    for (const incoming of packets) {
      if (!incoming || typeof incoming.m !== 'string' || typeof incoming.s !== 'string')
        continue
      const packet = { m: incoming.m, s: incoming.s }
      let info
      try {
        info = await verifyPacket(packet, { domain })
      } catch {
        continue
      }
      if (info.presence) {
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
    let accepted = []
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
        markTemporary(error?.message)
        noticeFn('Storage write failed. Export your map now.')
      }
    }
    await afterStateChange()
    if (opts.post) channel?.postMessage?.(accepted.map((f) => f.packet))
    update?.(currentView())
    return state.view
  }

  function trackSend(promise) {
    sendQueue = sendQueue.then(() => promise).catch(() => {})
    return sendQueue
  }

  const batchSender = new BatchSender({
    send: async (packets) => {
      if (!wire || wire.closed || !wire.ready) {
        const error = Error('transport not connected')
        error.code = 'NOT_CONNECTED'
        throw error
      }
      if (wire.generation !== transportGeneration) {
        const error = Error('stale socket write')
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

  async function dispatchOutbox(records) {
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
    const byEnvelope = new Map()
    const packets = []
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

  async function reconcile(trigger = 'manual', opts = {}) {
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
      const remote =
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

  function scheduleReconnect() {
    if (closed || !shared) return
    clearTimeout(reconnectTimer)
    const delay = backoff.delayMs(reconnectAttempt++)
    reconnectTimer = setTimeout(() => {
      if (!closed) link()
    }, delay)
    if (options.unrefTimers && typeof reconnectTimer?.unref === 'function')
      reconnectTimer.unref()
  }

  function offline(error) {
    if (!shared || closed) return
    if (error) console.warn(error.message || error)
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

  async function link() {
    if (!shared || closed) return
    const myEpoch = ++epoch
    try {
      const url = wsUrl
      const openFn = options.openTransport ?? openTransport
      const client = new DurableTransportClient({
        open: (handlers) =>
          openFn(url, key, handlers, { timeoutMs: options.timeoutMs ?? 15000 }),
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
          console.warn(error?.message || error)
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
      update?.(currentView())
    } catch (error) {
      if (myEpoch === epoch && !closed) offline(error)
    }
  }

  async function act(action) {
    const promise = queue.then(async () => {
      const run = async () => {
        const realm = state.view.game.players[identity.pk]?.realm || 'haven'
        const p = await sign(identity, domain, realm, state.view.tip, action)
        const id = await authenticatedId(p)
        let savedRecord = null
        if (durable.available) {
          const head = await durable.getHead(identity.pk)
          const expectedHead = head
            ? { id: head.packetId ?? head.id, seq: head.seq }
            : { id: null, seq: 0 }
          const nextSeq = (head?.seq ?? 0) + 1
          const draft = outbox.draft({ packet: p, author: identity.pk, seq: nextSeq })
          draft.id = id
          const saved = { ...draft, state: 'SavedLocal' }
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
              code: error?.code || 'COMMIT_FAILED',
              at: now(),
            })
            if (error?.name === 'HeadConflictError') {
              throw Error('Another tab wrote this traveler. Reload and try again.')
            }
            throw error
          }
          savedRecord = await outbox.trackSaved(saved)
        } else if (shared) {
          throw Error(
            'Storage unavailable (temporary mode). Export your map and traveler before shared actions.',
          )
        } else {
          // Explicit volatile solo mode: local-only prediction, never reported
          // as durable success.
          const draft = outbox.draft({ packet: p, author: identity.pk, seq: null })
          draft.id = id
          savedRecord = await outbox.trackSaved({
            ...draft,
            state: 'SavedLocal',
            volatile: true,
          })
          markTemporary('storage')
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
    navigator: options.navigator ?? readGlobal('navigator'),
    storage: durable,
    requireLock: options.requireLock,
  })

  async function heartbeat([x, z], yaw, extra = {}) {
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
    return result
  }

  function startPresenceSweep() {
    if (sweepTimer) return
    const intervalFn = options.setIntervalFn ?? setInterval
    sweepTimer = intervalFn(() => {
      const removed = presence.sweep(now())
      if (removed.length) refreshPresenceView()
    }, presenceOptions.sweepIntervalMs ?? SWEEP_INTERVAL_MS)
    if (options.unrefTimers && typeof sweepTimer?.unref === 'function')
      sweepTimer.unref()
  }

  function onFocus() {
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
    }, healthInterval)
    if (options.unrefTimers && typeof healthTimer?.unref === 'function')
      healthTimer.unref()
    startPresenceSweep()
  }

  async function previewImportImpl(text, importOptions = {}) {
    const previewEngine = await createEngine(wasmBytes, domain)
    return prepareMapImport(text, {
      domain,
      maxBytes: importOptions.maxBytes,
      baselineEvents: state.events.filter((p) => !isPresencePacket(p)),
      baselineHistory: state.view.game.history.length,
      baselineRejected: Object.keys(state.view.rejected).length,
      engine: (op, params) => previewEngine(op, params),
      shared,
      confirmed: importOptions.confirmed ?? false,
      storage: durable.available ? durable : null,
      requireDurable: shared,
      now,
    })
  }

  function close() {
    closed = true
    clearTimeout(reconnectTimer)
    if (healthTimer) (options.clearIntervalFn ?? clearInterval)(healthTimer)
    if (sweepTimer) (options.clearIntervalFn ?? clearInterval)(sweepTimer)
    healthTimer = null
    sweepTimer = null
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

  return {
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
    backup: (password) => backup(identity, password),
    async restore() {
      throw Error(
        'Restore must be staged and explicitly confirmed via stageRestore/commitRestore',
      )
    },
    async stageRestore(file, password, restoreOptions = {}) {
      return passportStageRestore(file, password, {
        currentPk: identity.pk,
        outstandingClaims: outbox.outstanding().map((r) => r.id),
        volatileStorage: temporary || !durable.available,
        filename: restoreOptions.filename ?? null,
        mimeType: restoreOptions.mimeType ?? null,
      })
    },
    async commitRestore(staged, { confirmed = false } = {}) {
      return passportConfirmRestore(staged, {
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
          if (durable.available) {
            try {
              await durable.putIdentity(incoming)
            } catch (error) {
              markTemporary(error?.message || 'identity')
              throw error
            }
          }
          identity = incoming
          presence.identity = incoming
          chat.identity = incoming
          if (worldChat) worldChat.identity = incoming
          presence.resumed = false
          if (shared) await presence.resume().catch(() => {})
          update?.(currentView())
        },
      })
    },
    cancelRestore: (staged) => passportCancelRestore(staged),
    act,
    heartbeat,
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
}
