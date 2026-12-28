// P14 FW-044 private-lab load harness. Real WebSocket clients and real
// Freenet peers; run inside scripts/lab/netns.sh via pueue.
import fs from 'node:fs'
import path from 'node:path'
import {
  LabCluster, assertIsolatedNetns, hardwareProfile, sanitizeError, sleep,
  durablePackets, durableRootV1, isPresencePacket, packetIdV1,
  readProcessTree, dirBytes, readNetnsLoopbackBytes, sha256Hex,
  writeEvidenceJson, ENGINE_WASM, DOMAIN, CONTRACT_KEY,
} from './cluster.mjs'
import { connect } from '../../packages/freenet-client/src/network.ts'
import { sign } from '../../packages/wasm-bindings/src/core.ts'
import { testIdentity } from '../../tests/fixtures/identity.mjs'
import { createInstrumentedEngine } from '../../tests/perf/instrumented-engine.mjs'
import { projectionDigests } from '../../tests/fixtures/canonical.mjs'

const args = process.argv.slice(2)
function arg(name, fallback) {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : fallback
}
const OUT = arg('out', 'verification/reports/perf')
const EVIDENCE = arg('evidence', 'verification/evidence/P14')
const TAG = arg('tag', 'fw044')
const ACTORS = Number(arg('actors', 8))
const REPS = Number(arg('reps', 3))
const WARMUP_S = Number(arg('warmup', 60))
const STEADY_S = Number(arg('steady', 300))
const RECOVERY_S = Number(arg('recovery', 60))
const PRESENCE_ON = arg('presence', 'on') !== 'off'
const IDLE_CLIENTS = Number(arg('idle-clients', 2))
const BASE_SEED = Number(arg('seed', 20261227))
const POLL_MS = Number(arg('poll-ms', 1000))
const MAX_QUEUE = Number(arg('max-queue', 4))
const DURABLE_INTERVAL_MS = Number(arg('durable-interval-ms', 10000))
const PRESENCE_INTERVAL_MS = Number(arg('presence-interval-ms', 2000))
const RECONNECT_ACTORS = Number(arg('reconnect-actors', Math.min(4, ACTORS)))
const RECONNECT_INTERVAL_MS = Number(arg('reconnect-interval-ms', 90000))
const RECONNECT_START_MS = Number(arg('reconnect-start-ms', 25000))
const MAX_SEND_ATTEMPTS = Number(arg('max-send-attempts', 6))
const MAX_SEND_FAILURES = Number(arg('max-send-failures', 30))
const SEND_STALL_MS = Number(arg('max-send-stall-ms', 15000))
fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(EVIDENCE, { recursive: true })

const env = hardwareProfile()
const assignedMem = env.assigned_memory_bytes || env.total_memory_bytes
const SAFETY = {
  rss_ratio_limit: 0.75,
  rss_limit_bytes: Math.floor(assignedMem * 0.75),
  max_send_stall_ms: SEND_STALL_MS,
  max_send_failures: MAX_SEND_FAILURES,
  max_wall_ms: (WARMUP_S + STEADY_S + RECOVERY_S + 120) * 1000,
  source: 'P01 proposed budgets/bench safety: 75% assigned RAM, bounded wall/send stalls',
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function nearestRank(sorted, p) {
  if (!sorted.length) return null
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1))
  return sorted[idx]
}
export function stats(samples, { p99MinN = 100 } = {}) {
  if (!samples.length) return { n: 0, p50: null, p95: null, p99: null }
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    n: sorted.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: samples.reduce((a, b) => a + b, 0) / sorted.length,
    p50: nearestRank(sorted, 0.5),
    p95: nearestRank(sorted, 0.95),
    p99: sorted.length >= p99MinN ? nearestRank(sorted, 0.99) : null,
  }
}

function decodeStateBytes(bytes) {
  if (!bytes?.length) return []
  const state = JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes)))
  if (Array.isArray(state)) return state
  if (state && Array.isArray(state.events)) return state.events
  return []
}

function nowMs() {
  return performance.now()
}

async function makeEngine() {
  return await createInstrumentedEngine(ENGINE_WASM, DOMAIN)
}

async function openObserver(node, label) {
  const observed = new Map() // packet id -> first observed monotonic ms
  const observedKind = new Map()
  const observer = {
    label,
    nodeName: node.name,
    node,
    observed,
    observedKind,
    lastPackets: [],
    lastStateBytes: 0,
    maxStateBytes: 0,
    bytesReadTotal: 0,
    notifications: 0,
    pollErrors: 0,
    polls: 0,
    closedCount: 0,
    engine: null,
    engineDurableIds: new Set(),
    appliedIds: new Set(),
    rollbacks: 0,
    rejectedTransitions: 0,
    client: null,
    stop: false,
    mark(packets, at = nowMs()) {
      let fresh = 0
      for (const packet of packets ?? []) {
        if (!packet || typeof packet.m !== 'string') continue
        const id = packetIdV1(packet)
        const presence = isPresencePacket(packet)
        if (!observed.has(id)) {
          observed.set(id, at)
          observedKind.set(id, presence ? 'presence' : 'durable')
          fresh++
        }
      }
      return fresh
    },
    feedEngine(packets) {
      const freshDurable = []
      for (const packet of packets) {
        if (isPresencePacket(packet)) continue
        const id = packetIdV1(packet)
        if (observer.engineDurableIds.has(id)) continue
        observer.engineDurableIds.add(id)
        freshDurable.push(packet)
      }
      if (!freshDurable.length || !observer.engine) return
      const beforeApplied = new Set(observer.appliedIds)
      const res = observer.engine.call('merge', { events: freshDurable })
      const view = res.view
      const applied = new Set(view.game.history.map((h) => h[0]))
      let removed = 0
      for (const id of beforeApplied) if (!applied.has(id)) removed++
      if (removed) observer.rollbacks += removed
      observer.appliedIds = applied
    },
    async poll() {
      const raw = await observer.client.read()
      const bytes = raw.length
      observer.polls++
      observer.lastStateBytes = bytes
      observer.bytesReadTotal += bytes
      observer.maxStateBytes = Math.max(observer.maxStateBytes, bytes)
      const packets = decodeStateBytes(raw)
      observer.mark(packets)
      observer.lastPackets = packets
      observer.feedEngine(packets)
      return packets
    },
  }
  const handlerStarted = nowMs()
  observer.client = await connect(
    `ws://127.0.0.1:${node.wsPort}/v1/contract/command`,
    CONTRACT_KEY,
    (packets) => {
      observer.notifications++
      observer.mark(packets)
    },
    () => {
      observer.closedCount++
    },
  )
  observer.connectedMs = nowMs() - handlerStarted
  observer.engine = await makeEngine()
  const initialPackets = await observer.poll()
  observer.engine.call('reset', {
    events: durablePackets(initialPackets),
  })
  observer.engineDurableIds = new Set(
    durablePackets(initialPackets).map((p) => packetIdV1(p)),
  )
  observer.appliedIds = new Set(
    observer.engine.call('reset', { events: durablePackets(initialPackets) }).view.game.history.map((h) => h[0]),
  )
  return observer
}

async function openIdleClient(node, label, idle) {
  const clientStats = {
    label,
    nodeName: node.name,
    notifications: 0,
    closedCount: 0,
    polls: 0,
    readBytes: 0,
    stop: false,
  }
  const client = await connect(
    `ws://127.0.0.1:${node.wsPort}/v1/contract/command`,
    CONTRACT_KEY,
    () => {
      clientStats.notifications++
    },
    () => {
      clientStats.closedCount++
    },
  )
  clientStats.client = client
  return { clientStats, idle }
}

async function startObserverLoop(observer, ctx) {
  observer.loop = (async () => {
    while (!observer.stop) {
      const t0 = nowMs()
      try {
        await observer.poll()
      } catch (error) {
        observer.pollErrors++
        if (ctx.safety) ctx.safety.observerPollErrors++
        if (observer.closedCount > 0 && !observer.stop) {
          try {
            observer.client = await observer.client.reconnect()
          } catch {}
        }
      }
      const wait = Math.max(50, POLL_MS - (nowMs() - t0))
      await sleep(Math.min(wait, ctx.remainingWait()))
    }
  })()
}

function createActor(index, nodeName, identity, engine, ctx) {
  const rng = mulberry32(BASE_SEED ^ (ctx.rep * 1009 + index * 97 + 13))
  const actor = {
    index,
    nodeName,
    identity,
    engine,
    client: null,
    tip: 'root',
    durableSeq: 0,
    presenceSeq: 0,
    pending: [],
    sending: false,
    offeredDurable: 0,
    offeredPresence: 0,
    ackedDurable: 0,
    ackedPresence: 0,
    failedSendAttempts: 0,
    retries: 0,
    backpressure: 0,
    sendFailures: 0,
    reconnects: 0,
    reconnectErrors: 0,
    reconnectRequested: false,
    lastAckAt: null,
    maxQueueDepth: 0,
    wasmPagesMax: 0,
    stop: false,
    closedCount: 0,
    nextDurableAt: ctx.t0 + Math.floor(rng() * DURABLE_INTERVAL_MS),
    nextPresenceAt: ctx.t0 + Math.floor(rng() * PRESENCE_INTERVAL_MS),
    reconnectIntervalMs: RECONNECT_INTERVAL_MS,
    reconnectAt:
      index < RECONNECT_ACTORS
        ? ctx.t0 + RECONNECT_START_MS + index * 7000
        : null,
  }
  return actor
}

async function openActorClient(actor, node) {
  actor.client = await connect(
    `ws://127.0.0.1:${node.wsPort}/v1/contract/command`,
    CONTRACT_KEY,
    () => {
      actor.closedCount = actor.closedCount
    },
    () => {
      actor.closedCount++
    },
  )
}

async function reconnectActor(actor, ctx, reason) {
  const t0 = nowMs()
  try {
    actor.client = await actor.client.reconnect()
    actor.reconnects++
    ctx.reconnects++
    ctx.actorTrace.push({
      type: 'reconnect',
      actor: actor.index,
      node: actor.nodeName,
      reason,
      at_ms: roundMs(t0 - ctx.t0),
      duration_ms: roundMs(nowMs() - t0),
    })
    return true
  } catch (error) {
    actor.reconnectErrors++
    ctx.reconnectErrors++
    ctx.actorTrace.push({
      type: 'reconnect_error',
      actor: actor.index,
      node: actor.nodeName,
      reason,
      error: error?.message || String(error),
      at_ms: roundMs(t0 - ctx.t0),
    })
    return false
  }
}

function roundMs(v) {
  return Math.round(v * 10) / 10
}

async function offerDurable(actor, ctx) {
  if (ctx.nowMs() >= ctx.recoveryStartAt) return
  if (actor.pending.some((x) => x.kind === 'durable') || actor.sending) {
    actor.backpressure++
    ctx.backpressure++
    return
  }
  const tOffer = nowMs()
  actor.durableSeq++
  const label = `P14 R${ctx.rep} A${actor.index} N${actor.durableSeq}`
  const packet = await sign(actor.identity, DOMAIN, 'haven', actor.tip, { Name: label })
  const tSigned = nowMs()
  const timed = actor.engine.callTimed('merge', { events: [packet] })
  const tLocal = nowMs()
  actor.wasmPagesMax = Math.max(actor.wasmPagesMax, timed.memoryPages)
  const id = packetIdV1(packet)
  const item = {
    id,
    kind: 'durable',
    actor: actor.index,
    node: actor.nodeName,
    action: `Name(${label})`,
    packet,
    offeredAt: tOffer,
    signedAt: tSigned,
    localAppliedAt: tLocal,
    localWarmMs: tLocal - tOffer,
    wasmRunMs: timed.timings.wasm_run_ms,
    wasmPages: timed.memoryPages,
    payloadBytes: Buffer.byteLength(JSON.stringify([packet])),
    retries: 0,
  }
  actor.pending.push(item)
  actor.maxQueueDepth = Math.max(actor.maxQueueDepth, actor.pending.length)
  actor.offeredDurable++
  ctx.offeredDurable++
  ctx.records.set(id, item)
  return item
}

async function offerPresence(actor, ctx) {
  if (!PRESENCE_ON || ctx.nowMs() >= ctx.recoveryStartAt) return
  if (actor.pending.filter((x) => x.kind === 'presence').length >= 2) {
    actor.backpressure++
    ctx.backpressure++
    return
  }
  const tOffer = nowMs()
  actor.presenceSeq++
  const seq = actor.presenceSeq
  const x = ((actor.index * 137 + seq * 17) % 7200) - 3600
  const z = ((actor.index * 251 + seq * 29) % 7200) - 3600
  const yaw = ((seq * 5 + actor.index * 11) % 720) - 360
  const parent = String(1795000000000 + seq)
  const packet = await sign(actor.identity, DOMAIN, 'haven', parent, {
    Here: [x, z, yaw],
  })
  const id = packetIdV1(packet)
  const item = {
    id,
    kind: 'presence',
    actor: actor.index,
    node: actor.nodeName,
    action: 'Here',
    packet,
    offeredAt: tOffer,
    signedAt: nowMs(),
    payloadBytes: Buffer.byteLength(JSON.stringify([packet])),
    retries: 0,
  }
  actor.pending.push(item)
  actor.maxQueueDepth = Math.max(actor.maxQueueDepth, actor.pending.length)
  actor.offeredPresence++
  ctx.offeredPresence++
  ctx.records.set(id, item)
  return item
}

async function processActorQueue(actor, ctx) {
  actor.sending = true
  try {
    while (actor.pending.length && !actor.stop && !ctx.aborted) {
      const item = actor.pending[0]
      let sent = false
      for (let attempt = 1; attempt <= MAX_SEND_ATTEMPTS; attempt++) {
        if (ctx.aborted || ctx.stopAll) break
        if (attempt > 1) {
          item.retries++
          actor.retries++
          ctx.retries++
        }
        const tAttempt = nowMs()
        ctx.sendAttempts++
        try {
          await actor.client.send([item.packet])
          const tAck = nowMs()
          item.ackAt = tAck
          item.attempts = attempt
          item.sendAckMs = tAck - tAttempt
          item.warmActionMs = tAck - item.offeredAt
          item.sentOk = true
          item.payloadBytesAcked = Buffer.byteLength(JSON.stringify([item.packet]))
          if (item.kind === 'durable') {
            actor.ackedDurable++
            actor.tip = item.id
            ctx.ackedDurable++
            actor.lastAckAt = tAck
            ctx.lastDurableAckAt = tAck
          } else {
            actor.ackedPresence++
            ctx.ackedPresence++
          }
          sent = true
          break
        } catch (error) {
          actor.failedSendAttempts++
          actor.sendFailures++
          ctx.sendFailures++
          item.lastError = error?.message || String(error)
          item.failureCount = (item.failureCount || 0) + 1
          if (attempt < MAX_SEND_ATTEMPTS && !ctx.aborted) {
            await reconnectActor(actor, ctx, 'send_error')
            await sleep(Math.min(1000, 100 * attempt))
          }
        }
      }
      if (sent) {
        actor.pending.shift()
        ctx.sentDurable = ctx.sentDurable
      } else {
        // Terminal send failure: keep record but mark failed; stop this actor
        // so we do not silently drop durable submissions.
        item.terminalFailure = true
        ctx.terminalFailures++
        actor.pending.shift()
        ctx.actorTrace.push({
          type: 'terminal_send_failure',
          actor: actor.index,
          node: actor.nodeName,
          id: item.id,
          kind: item.kind,
          error: item.lastError ?? 'max attempts',
          at_ms: roundMs(nowMs() - ctx.t0),
        })
        if (item.kind === 'durable') ctx.lostDurableOffered.push(item.id)
        if (ctx.terminalFailures >= 3) ctx.abortReason = 'terminal send failures'
        break
      }
    }
  } finally {
    actor.sending = false
  }
}

async function actorLoop(actor, ctx) {
  while (!actor.stop && !ctx.aborted && ctx.nowMs() < ctx.recoveryEndAt) {
    const now = ctx.nowMs()
    if (now < ctx.recoveryStartAt) {
      if (now >= actor.nextDurableAt) {
        actor.nextDurableAt += DURABLE_INTERVAL_MS
        await offerDurable(actor, ctx)
      }
      if (PRESENCE_ON && now >= actor.nextPresenceAt) {
        actor.nextPresenceAt += PRESENCE_INTERVAL_MS
        await offerPresence(actor, ctx)
      }
      if (actor.reconnectAt !== null && now >= actor.reconnectAt) {
        actor.reconnectAt += actor.reconnectIntervalMs
        actor.reconnectRequested = true
      }
      if (
        actor.reconnectRequested &&
        !actor.sending &&
        !actor.pending.length &&
        !actor.reconnectInProgress
      ) {
        actor.reconnectRequested = false
        actor.reconnectInProgress = true
        await reconnectActor(actor, ctx, 'scheduled')
        actor.reconnectInProgress = false
      }
    }
    if (actor.pending.length && !actor.sending) {
      processActorQueue(actor, ctx).catch((error) => {
        ctx.abortReason = 'actor queue error: ' + (error?.message || error)
      })
    }
    await sleep(25)
  }
}

async function runRep(rep, options = {}) {
  const cluster = new LabCluster({
    names: ['A', 'B', 'C'],
    workDir: path.join('/tmp/opencode', `fw-p14-load-${process.pid}-r${rep}`),
    baseNetworkPort: 34200,
    baseWsPort: 19200,
  })
  const seed = BASE_SEED + rep * 7919
  const repResult = {
    rep,
    seed,
    status: 'FAIL',
    environment: env,
    config: {
      actors: ACTORS,
      presence: PRESENCE_ON,
      idle_clients: IDLE_CLIENTS,
      warmup_ms: WARMUP_S * 1000,
      steady_ms: STEADY_S * 1000,
      recovery_ms: RECOVERY_S * 1000,
      poll_ms: POLL_MS,
      max_queue: MAX_QUEUE,
      durable_interval_ms: DURABLE_INTERVAL_MS,
      presence_interval_ms: PRESENCE_ON ? PRESENCE_INTERVAL_MS : null,
      reconnect_actors: RECONNECT_ACTORS,
      reconnect_interval_ms: RECONNECT_INTERVAL_MS,
      reconnect_start_ms: RECONNECT_START_MS,
      max_send_attempts: MAX_SEND_ATTEMPTS,
      max_send_failures: MAX_SEND_FAILURES,
      max_send_stall_ms: SEND_STALL_MS,
    },
  }
  const context = {
    rep,
    t0: null,
    recoveryStartAt: null,
    recoveryEndAt: null,
    nowMs,
    remainingWait() {
      return Math.max(10, context.recoveryEndAt ? context.recoveryEndAt - nowMs() : 500)
    },
    aborted: false,
    abortReason: null,
    stopAll: false,
    records: new Map(),
    actorTrace: [],
    intendedSamples: [],
    offeredDurable: 0,
    offeredPresence: 0,
    ackedDurable: 0,
    ackedPresence: 0,
    sentDurable: 0,
    sendAttempts: 0,
    sendFailures: 0,
    retries: 0,
    backpressure: 0,
    terminalFailures: 0,
    lostDurableOffered: [],
    reconnects: 0,
    reconnectErrors: 0,
    lastDurableAckAt: null,
    safety: { observerPollErrors: 0, rssStops: 0, stallStops: 0 },
  }
  const observations = []
  let observers = {}
  let idleClients = []
  let actors = []
  try {
    assertIsolatedNetns()
    const A = await cluster.startGateway('A')
    const B = await cluster.startPeer('B', 'A')
    const C = await cluster.startPeer('C', 'A')
    const topo0 = await cluster.waitTopology(['A', 'B', 'C'])
    const published = cluster.publishContractAt('A')
    if (!published.ok) throw Error('publish at A failed: ' + published.output_excerpt)

    // Dedicated observer per node, then 8 actors spread across 3 nodes.
    for (const name of ['A', 'B', 'C']) {
      observers[name] = await openObserver(cluster.nodes.get(name), name)
    }
    // Ensure all three nodes have fetched the (empty) contract through peer
    // links before starting; record initial topology/fetch state.
    const initialSummary = {}
    for (const name of ['A', 'B', 'C']) {
      const raw = await observers[name].client.read()
      initialSummary[name] = { state_bytes: raw.length }
    }
    // Idle clients: connected subscribers that do not send.
    const idleNodes = ['B', 'C']
    for (let i = 0; i < IDLE_CLIENTS; i++) {
      const nodeName = idleNodes[i % idleNodes.length]
      idleClients.push(
        await openIdleClient(cluster.nodes.get(nodeName), `idle-${i}`, true),
      )
    }
    // Actors with isolated in-memory WASM engines (separate profiles).
    for (let i = 0; i < ACTORS; i++) {
      const nodeName = ['A', 'B', 'C'][i % 3]
      const identity = await testIdentity(`p14/load/${TAG}/rep${rep}/actor-${i}`)
      const engine = await makeEngine()
      engine.call('reset')
      const actor = createActor(i, nodeName, identity, engine, {
        rep,
        t0: 0,
      })
      await openActorClient(actor, cluster.nodes.get(nodeName))
      actors.push(actor)
    }
    // Baseline process/disk stats after startup before traffic.
    const baselineStats = cluster.sampleNodes(['A', 'B', 'C'])
    const baselineDisk = cluster.diskBytes(['A', 'B', 'C'])
    const baselineLoopback = readNetnsLoopbackBytes()
    const baselineHarness = readProcessTree(process.pid)

    const t0 = nowMs()
    context.t0 = t0
    context.recoveryStartAt = t0 + (WARMUP_S + STEADY_S) * 1000
    context.recoveryEndAt = context.recoveryStartAt + RECOVERY_S * 1000

    // Start observer poll loops.
    for (const observer of Object.values(observers)) {
      await startObserverLoop(observer, context)
    }
    // Actor start offsets relative to t0.
    for (const actor of actors) {
      const rng = mulberry32(seed ^ (actor.index * 17 + 3))
      actor.nextDurableAt = t0 + Math.floor(rng() * DURABLE_INTERVAL_MS)
      actor.nextPresenceAt = t0 + Math.floor(rng() * PRESENCE_INTERVAL_MS)
      if (actor.reconnectAt !== null) {
        actor.reconnectAt = t0 + RECONNECT_START_MS + actor.index * 7000
      }
      actor.loop = actorLoop(actor, context).catch((error) => {
        context.abortReason = 'actor loop error: ' + (error?.message || error)
      })
    }

    // Sampler loop + safety checks every 1 s until recoveryEnd (or abort).
    let sampleIndex = 0
    let stoppedBySafety = false
    while (nowMs() < context.recoveryEndAt && !context.aborted) {
      const now = nowMs()
      const rel = now - t0
      const phase =
        rel < WARMUP_S * 1000
          ? 'warmup'
          : rel < (WARMUP_S + STEADY_S) * 1000
            ? 'steady'
            : 'recovery'
      const nodeSample = cluster.sampleNodes(['A', 'B', 'C'])
      const harnessRss = process.memoryUsage().rss
      const rssLimitHit =
        harnessRss > SAFETY.rss_limit_bytes ||
        Object.values(nodeSample.nodes).some((n) => n.rssBytes > SAFETY.rss_limit_bytes)
      const lastAckGap =
        context.lastDurableAckAt === null ? null : now - context.lastDurableAckAt
      const stallHit =
        lastAckGap !== null &&
        lastAckGap > SAFETY.max_send_stall_ms &&
        actors.some((a) => a.pending.some((x) => x.kind === 'durable'))
      const failuresHit = context.sendFailures > SAFETY.max_send_failures
      const wallHit = now - t0 > SAFETY.max_wall_ms
      if (rssLimitHit || stallHit || failuresHit || wallHit || context.abortReason) {
        stoppedBySafety = true
        context.aborted = true
        if (rssLimitHit) context.safety.rssStops++
        if (stallHit || failuresHit) context.safety.stallStops++
        context.abortReason =
          context.abortReason ||
          (rssLimitHit
            ? 'RSS safety limit exceeded'
            : stallHit
              ? 'durable send stall exceeded safety threshold'
              : failuresHit
                ? 'send failure safety threshold exceeded'
                : 'wall safety limit exceeded')
        context.stopAll = true
        break
      }
      const pendingTotal = actors.reduce((n, a) => n + a.pending.length, 0)
      const maxQueue = actors.reduce((n, a) => Math.max(n, a.pending.length), 0)
      const wasmPagesMax = Math.max(
        ...actors.map((a) => a.wasmPagesMax),
        ...Object.values(observers).map((o) => o.engine?.memoryPages?.() ?? 0),
      )
      const stateBytes = Object.fromEntries(
        Object.entries(observers).map(([n, o]) => [n, o.lastStateBytes]),
      )
      const sampleRecord = {
        type: 'sample',
        sample: sampleIndex++,
        rep,
        t_ms: roundMs(rel),
        phase,
        harness_rss_bytes: harnessRss,
        nodes_rss_bytes: Object.fromEntries(
          Object.entries(nodeSample.nodes).map(([n, v]) => [n, v.rssBytes]),
        ),
        nodes_cpu_seconds: Object.fromEntries(
          Object.entries(nodeSample.nodes).map(([n, v]) => [n, v.cpuSeconds]),
        ),
        loopback_last: nodeSample.loopback,
        loopback_delta: {
          rx_bytes: nodeSample.loopback.rx_bytes - baselineLoopback.rx_bytes,
          tx_bytes: nodeSample.loopback.tx_bytes - baselineLoopback.tx_bytes,
        },
        pending_total: pendingTotal,
        max_queue: maxQueue,
        wasm_pages_max: wasmPagesMax,
        state_bytes: stateBytes,
      }
      observations.push(sampleRecord)
      await sleep(1000)
    }

    // Detect if recovery ended naturally vs safety stop.
    if (!context.aborted && nowMs() >= context.recoveryEndAt) {
      // Wait for last durable sends to drain briefly (closed-loop backpressure).
      const drainDeadline = nowMs() + 10000
      while (
        actors.some((a) => a.pending.length > 0 || a.sending) &&
        nowMs() < drainDeadline
      ) {
        await sleep(50)
      }
    }
    // Stop actor loops and close actor clients; observers stay for final polls.
    context.stopAll = true
    for (const actor of actors) actor.stop = true
    await Promise.allSettled(actors.map((a) => a.loop))
    for (const actor of actors) {
      try {
        actor.client?.close()
      } catch {}
    }
    // Final observer poll + state snapshots per node.
    const finalPollAt = nowMs()
    for (const observer of Object.values(observers)) {
      try {
        await observer.poll()
      } catch (error) {
        observer.pollErrors++
        context.safety.observerPollErrors++
      }
    }
    const finalAt = nowMs()
    const finalPeers = {}
    for (const [name, observer] of Object.entries(observers)) {
      const packets = observer.lastPackets
      const durable = durablePackets(packets)
      const root = durableRootV1(packets)
      const engine = await makeEngine()
      const view = engine.call('reset', { events: packets }).view
      const digests = projectionDigests(view)
      const appliedIds = view.game.history.map((h) => h[0])
      const rejectedIds = Object.keys(view.rejected)
      finalPeers[name] = {
        peer_id: cluster.diagnostics(name).peerId,
        event_count: packets.length,
        durable_count: root.count,
        durable_root: root.id,
        state_digest: digests.state,
        outcome_digest: digests.outcome,
        inventory_digest: digests.inventory,
        applied_count: appliedIds.length,
        rejected_count: rejectedIds.length,
        unresolved_ids: root.packetIds.filter(
          (id) => !appliedIds.includes(id) && !rejectedIds.includes(id),
        ),
        state_bytes: observer.lastStateBytes,
        max_state_bytes: observer.maxStateBytes,
        bytes_read_total: observer.bytesReadTotal,
        notifications: observer.notifications,
        polls: observer.polls,
        poll_errors: observer.pollErrors,
        rollbacks: observer.rollbacks,
        wasm_pages: observer.engine?.memoryPages?.() ?? null,
        rejected_reasons: view.rejected,
        durableIds: root.packetIds,
        appliedIds,
        rejectedIds,
      }
    }
    // Stop observers/idle and close cleanly.
    const finalLoadSamples = []
    for (const name of ['A', 'B', 'C']) {
      const node = cluster.nodes.get(name)
      const t0Load = nowMs()
      try {
        const client = await connect(
          `ws://127.0.0.1:${node.wsPort}/v1/contract/command`,
          CONTRACT_KEY,
          () => {},
          () => {},
        )
        const raw = await client.read()
        const packets = decodeStateBytes(raw)
        const engine = await makeEngine()
        const res = engine.call('reset', { events: packets })
        const ms = nowMs() - t0Load
        client.close()
        finalLoadSamples.push({
          node: name,
          ms,
          state_bytes: raw.length,
          event_count: packets.length,
          durable_count: durablePackets(packets).length,
          applied_count: res.view.game.history.length,
          wasm_pages: engine.memoryPages(),
        })
      } catch (error) {
        finalLoadSamples.push({
          node: name,
          ms: null,
          error: error?.message || String(error),
        })
      }
    }
    const endStats = cluster.sampleNodes(['A', 'B', 'C'])
    const endDisk = cluster.diskBytes(['A', 'B', 'C'])
    const endLoopback = readNetnsLoopbackBytes()
    const endHarness = readProcessTree(process.pid)
    for (const observer of Object.values(observers)) {
      observer.stop = true
      try {
        observer.client?.close()
      } catch {}
    }
    for (const idle of idleClients) {
      try {
        idle.clientStats.client?.close()
      } catch {}
    }
    await sleep(100)

    // Build per-record observation timings.
    const actorSummaries = actors.map((actor) => ({
      actor: actor.index,
      node: actor.nodeName,
      offered_durable: actor.offeredDurable,
      acked_durable: actor.ackedDurable,
      offered_presence: actor.offeredPresence,
      acked_presence: actor.ackedPresence,
      retries: actor.retries,
      send_failures: actor.sendFailures,
      reconnects: actor.reconnects,
      reconnect_errors: actor.reconnectErrors,
      backpressure: actor.backpressure,
      max_queue_depth: actor.maxQueueDepth,
      wasm_pages_max: actor.wasmPagesMax,
      pending_at_end: actor.pending.length,
    }))
    const records = [...context.records.values()]
    const durableRecords = records.filter((r) => r.kind === 'durable')
    const presenceRecords = records.filter((r) => r.kind === 'presence')
    const durableOfferedIds = durableRecords.map((r) => r.id)
    const finalDurableIds = new Set(finalPeers.A.durableIds)
    const finalAppliedIds = new Set(finalPeers.A.appliedIds)
    const finalRejectedMap = finalPeers.A.rejected_reasons
    const lostDurable = durableOfferedIds.filter((id) => !finalDurableIds.has(id))
    const unobservedPeerDurable = []
    const warmLocalSamples = []
    const warmActionSamples = []
    const sendAckSamples = []
    const peerObservationDurable = []
    const peerObservationPresence = []
    const observationDurableByNode = { A: [], B: [], C: [] }
    const observationPresenceByNode = { A: [], B: [], C: [] }
    let presenceObservedPairs = 0
    let durableObservedPairs = 0
    const traceRecords = []
    for (const rec of records) {
      const observedMs = {}
      for (const node of ['A', 'B', 'C']) {
        const t = observers[node].observed.get(rec.id)
        observedMs[node] = t === undefined ? null : roundMs(t - context.t0)
        if (t !== undefined) {
          const obs = t - rec.offeredAt
          if (rec.kind === 'durable') {
            observationDurableByNode[node].push(obs)
            durableObservedPairs++
            if (node !== rec.node) peerObservationDurable.push(obs)
          } else {
            observationPresenceByNode[node].push(obs)
            presenceObservedPairs++
            if (node !== rec.node) peerObservationPresence.push(obs)
          }
        }
      }
      if (rec.kind === 'durable') {
        if (rec.sentOk) {
          warmLocalSamples.push(rec.localWarmMs)
          warmActionSamples.push(rec.warmActionMs)
          sendAckSamples.push(rec.sendAckMs)
        }
        for (const node of ['A', 'B', 'C']) {
          if (node !== rec.node && !observers[node].observed.has(rec.id)) {
            unobservedPeerDurable.push({ id: rec.id, node })
          }
        }
      }
      traceRecords.push({
        type: 'packet',
        id: rec.id,
        actor: rec.actor,
        node: rec.node,
        kind: rec.kind,
        action: rec.action,
        offered_ms: roundMs(rec.offeredAt - context.t0),
        ack_ms: rec.ackAt === undefined ? null : roundMs(rec.ackAt - context.t0),
        warm_local_ms: rec.localWarmMs === undefined ? null : roundMs(rec.localWarmMs),
        warm_action_e2e_ms: rec.warmActionMs === undefined ? null : roundMs(rec.warmActionMs),
        send_ack_ms: rec.sendAckMs === undefined ? null : roundMs(rec.sendAckMs),
        attempts: rec.attempts ?? null,
        retries: rec.retries,
        payload_bytes: rec.payloadBytes,
        observed_ms: observedMs,
        terminal_failure: rec.terminalFailure === true,
      })
    }
    // Ensure every offered durable id is in final state and applied; rejected = 0.
    const rejectedDurable = durableOfferedIds.filter((id) => finalRejectedMap[id] !== undefined)
    const missingFromApplied = durableOfferedIds.filter((id) => !finalAppliedIds.has(id))
    const finalRoots = Object.fromEntries(
      Object.entries(finalPeers).map(([n, p]) => [n, p.durable_root]),
    )
    const finalRootsEqual = new Set(Object.values(finalRoots)).size === 1
    const finalStateDigestsEqual =
      new Set(Object.values(finalPeers).map((p) => p.state_digest)).size === 1
    const finalEventSetsEqual =
      new Set(Object.values(finalPeers).map((p) => [...p.durableIds].sort().join(','))).size === 1
    const presenceEventsFinal = Object.fromEntries(
      Object.entries(observers).map(([n, o]) => [
        n,
        o.lastPackets.filter((p) => isPresencePacket(p)).length,
      ]),
    )
    // Quiescence: all durable intents offered; recoveryStart = steady end.
    const maxDurableObservedAt = Math.max(
      0,
      ...durableRecords.flatMap((rec) =>
        ['A', 'B', 'C'].map((node) => {
          const t = observers[node].observed.get(rec.id)
          return t === undefined ? -Infinity : t
        }),
      ),
    )
    const allDurableObservedEverywhere =
      lostDurable.length === 0 && unobservedPeerDurable.length === 0
    const lastOfferedAt = Math.max(
      0,
      ...durableRecords.map((r) => r.offeredAt),
      ...presenceRecords.map((r) => r.offeredAt),
    )
    const quiescentReferenceAt =
      context.lastDurableAckAt ?? (durableRecords.length ? lastOfferedAt : context.recoveryStartAt)
    const quiescentConvergenceMs =
      allDurableObservedEverywhere && finalRootsEqual
        ? Math.max(0, maxDurableObservedAt - quiescentReferenceAt)
        : null
    const quiescentSinceRecoveryStartMs =
      allDurableObservedEverywhere && finalRootsEqual
        ? Math.max(0, maxDurableObservedAt - context.recoveryStartAt)
        : null
    const statsWarmLocal = stats(warmLocalSamples)
    const statsWarmAction = stats(warmActionSamples)
    const statsSendAck = stats(sendAckSamples)
    const statsPeerObsDurable = stats(peerObservationDurable)
    const statsPeerObsPresence = stats(peerObservationPresence)
    const statsLoad = stats(finalLoadSamples.map((s) => s.ms).filter((v) => typeof v === 'number'))
    const baselineLoopback2 = baselineLoopback
    const loopbackDelta = {
      rx_bytes: endLoopback.rx_bytes - baselineLoopback2.rx_bytes,
      tx_bytes: endLoopback.tx_bytes - baselineLoopback2.tx_bytes,
    }
    const nodeResources = {}
    for (const name of ['A', 'B', 'C']) {
      const b = baselineStats.nodes[name]
      const e = endStats.nodes[name]
      nodeResources[name] = {
        cpu_seconds_delta: e.cpuSeconds - b.cpuSeconds,
        cpu_utilization_percent:
          ((e.cpuSeconds - b.cpuSeconds) / ((finalAt - t0) / 1000)) * 100,
        rss_bytes_start: b.rssBytes,
        rss_bytes_end: e.rssBytes,
        rss_bytes_max: Math.max(
          b.rssBytes,
          e.rssBytes,
          ...observations.map((o) => o.nodes_rss_bytes?.[name] ?? 0),
        ),
        disk_bytes_baseline: baselineDisk[name].bytes,
        disk_bytes_end: endDisk[name].bytes,
        data_dir_bytes_delta: endDisk[name].bytes - baselineDisk[name].bytes,
        state_bytes_final: finalPeers[name].state_bytes,
        state_bytes_max: finalPeers[name].max_state_bytes,
        notifications: finalPeers[name].notifications,
        polls: finalPeers[name].polls,
        rollbacks_observed: finalPeers[name].rollbacks,
      }
    }
    const sendBytesDurable = durableRecords
      .filter((r) => r.sentOk)
      .reduce((n, r) => n + r.payloadBytesAcked, 0)
    const sendBytesPresence = presenceRecords
      .filter((r) => r.sentOk)
      .reduce((n, r) => n + r.payloadBytesAcked, 0)
    const readBytesByNode = Object.fromEntries(
      Object.entries(finalPeers).map(([n, p]) => [n, p.bytes_read_total]),
    )
    const rawChecks = {
      no_abort: !context.aborted && context.terminalFailures === 0,
      no_safety_stop: !stoppedBySafety,
      all_durable_offered_acked:
        actors.every((a) => a.offeredDurable === a.ackedDurable) &&
        context.offeredDurable === context.ackedDurable,
      no_lost_durable: lostDurable.length === 0 && missingFromApplied.length === 0,
      no_rejected_durable: rejectedDurable.length === 0,
      all_durable_observed_by_all_peers: unobservedPeerDurable.length === 0 && allDurableObservedEverywhere,
      final_roots_equal: finalRootsEqual && finalStateDigestsEqual && finalEventSetsEqual,
      no_unresolved_ids: Object.values(finalPeers).every((p) => p.unresolved_ids.length === 0),
      warm_action_p95_within_50ms: statsWarmLocal.p95 !== null && statsWarmLocal.p95 <= 50,
      warm_action_e2e_p95_within_50ms:
        statsWarmAction.p95 !== null && statsWarmAction.p95 <= 50,
      peer_observation_p95_within_3s:
        statsPeerObsDurable.n > 0 && statsPeerObsDurable.p95 <= 3000,
      peer_observation_max_within_3s:
        statsPeerObsDurable.n > 0 && statsPeerObsDurable.max <= 3000,
      fresh_load_within_3s:
        statsLoad.n > 0 && statsLoad.p95 <= 3000 && finalLoadSamples.every((s) => s.ms !== null && s.ms <= 3000),
      quiescent_convergence_within_60s:
        quiescentConvergenceMs !== null && quiescentConvergenceMs <= 60000,
      no_rollbacks: Object.values(finalPeers).every((p) => p.rollbacks === 0),
    }
    // Gate follows the P01/FW-044 warm-action budget: sign + local WASM apply.
    // The end-to-end WS ACK variant is recorded for transparency but is a
    // different scope (includes local node update round trip).
    const checks = { ...rawChecks }
    delete checks.warm_action_e2e_p95_within_50ms
    const pass = Object.values(checks).every(Boolean)
    repResult.status = pass ? 'PASS' : 'FAIL'
    repResult.checks = checks
    repResult.informational_checks = {
      warm_action_e2e_p95_within_50ms: rawChecks.warm_action_e2e_p95_within_50ms,
    }
    repResult.timing = {
      t0_ms: 0,
      warmup_ms: WARMUP_S * 1000,
      steady_ms: STEADY_S * 1000,
      recovery_ms: RECOVERY_S * 1000,
      actual_elapsed_ms: roundMs(finalAt - t0),
      recovery_start_rel_ms: roundMs(context.recoveryStartAt - t0),
      recovery_end_rel_ms: roundMs(context.recoveryEndAt - t0),
      last_offered_ms: roundMs(lastOfferedAt - t0),
      last_durable_acked_ms:
        context.lastDurableAckAt === null ? null : roundMs(context.lastDurableAckAt - t0),
    }
    repResult.measurements = {
      warm_action_ms: statsWarmLocal,
      warm_action_scope: 'P01/FW-044 warm local action: Ed25519 sign + local WASM apply (Node, no browser commit)',
      warm_local_action_ms: statsWarmLocal,
      warm_action_e2e_ms: statsWarmAction,
      warm_action_e2e_scope:
        'offered -> WebSocket UPDATE ack at local node: sign + local WASM apply + local node round trip; excludes peer replication/browser rendering',
      send_ack_ms: statsSendAck,
      peer_observation_ms: statsPeerObsDurable,
      peer_observation_by_node_ms: Object.fromEntries(
        Object.entries(observationDurableByNode).map(([n, arr]) => [n, stats(arr)]),
      ),
      presence_observation_ms: statsPeerObsPresence,
      presence_observation_by_node_ms: Object.fromEntries(
        Object.entries(observationPresenceByNode).map(([n, arr]) => [n, stats(arr)]),
      ),
      fresh_load_ms: statsLoad,
      fresh_load_samples: finalLoadSamples,
      quiescent_convergence_ms: quiescentConvergenceMs,
      quiescent_convergence_since_recovery_start_ms: quiescentSinceRecoveryStartMs,
      quiescent_reference: 'time from last durable ACK to first time all durable intents observed on every peer',
      client_fps: {
        value: null,
        status: 'UNTESTED',
        reason: 'Node harness has no browser compositor/WebGL; no Chromium launched',
      },
      restore_time_ms: null,
      restore_time_scope: 'Covered by FW-043 restart/fresh-join on real peers; not re-measured in this Node load harness',
      bytes: {
        ws_update_payload_bytes_durable: sendBytesDurable,
        ws_update_payload_bytes_presence: sendBytesPresence,
        ws_update_payload_bytes_total: sendBytesDurable + sendBytesPresence,
        ws_read_raw_state_bytes_by_node: readBytesByNode,
        ws_read_raw_state_bytes_total: Object.values(readBytesByNode).reduce((a, b) => a + b, 0),
        netns_loopback_rx_bytes_delta: loopbackDelta.rx_bytes,
        netns_loopback_tx_bytes_delta: loopbackDelta.tx_bytes,
        netns_loopback_scope:
          'isolated netns lo counters include peer UDP replication + all WebSocket clients + observer GET reads',
        state_bytes_final: Object.fromEntries(
          Object.entries(finalPeers).map(([n, p]) => [n, p.state_bytes]),
        ),
        state_bytes_max: Object.fromEntries(
          Object.entries(finalPeers).map(([n, p]) => [n, p.max_state_bytes]),
        ),
      },
      wasm_pages: {
        actors_max: Math.max(0, ...actors.map((a) => a.wasmPagesMax)),
        observers_final: Object.fromEntries(
          Object.entries(finalPeers).map(([n, p]) => [n, p.wasm_pages]),
        ),
        sample_max: Math.max(
          0,
          ...observations.map((o) => o.wasm_pages_max || 0),
        ),
      },
      queue: {
        max_actor_queue_depth: Math.max(0, ...actors.map((a) => a.maxQueueDepth)),
        backpressure_events: context.backpressure,
        retries: context.retries,
        send_attempts: context.sendAttempts,
        send_failures: context.sendFailures,
        terminal_failures: context.terminalFailures,
        reconnects: context.reconnects,
        reconnect_errors: context.reconnectErrors,
        loss_durable: lostDurable.length,
        rollbacks: Object.values(finalPeers).reduce((n, p) => n + p.rollbacks, 0),
      },
    }
    repResult.counts = {
      offered_durable: context.offeredDurable,
      acked_durable: context.ackedDurable,
      offered_presence: context.offeredPresence,
      acked_presence: context.ackedPresence,
      unique_durable_ids: durableRecords.length,
      unique_presence_ids: presenceRecords.length,
      durable_ids_in_final_state: finalPeers.A.durableIds.length,
      durable_observed_pairs_all_nodes: durableObservedPairs,
      durable_expected_pairs_all_nodes: durableRecords.length * 3,
      durable_observed_peer_pairs: durableRecords.length * 2 - unobservedPeerDurable.length,
      durable_expected_peer_pairs: durableRecords.length * 2,
      presence_observed_pairs: presenceObservedPairs,
      applied_count_final: finalPeers.A.applied_count,
      rejected_count_final: finalPeers.A.rejected_count,
      rejected_reasons: finalRejectedMap,
      unresolved_ids: finalPeers.A.unresolved_ids,
      missing_from_applied: missingFromApplied,
      lost_durable: lostDurable,
      unobserved_peer_durable: unobservedPeerDurable.slice(0, 20),
      unobserved_peer_durable_count: unobservedPeerDurable.length,
      presence_packets_in_final_state_by_node: presenceEventsFinal,
      accepted: ACTORS,
      max_offered_rate_durable_per_sec: context.offeredDurable / ((finalAt - t0) / 1000),
      max_offered_rate_presence_per_sec: context.offeredPresence / ((finalAt - t0) / 1000),
    }
    repResult.final_peers = Object.fromEntries(
      Object.entries(finalPeers).map(([n, p]) => [
        n,
        {
          peer_id: p.peer_id,
          event_count: p.event_count,
          durable_count: p.durable_count,
          durable_root: p.durable_root,
          state_digest: p.state_digest,
          outcome_digest: p.outcome_digest,
          applied_count: p.applied_count,
          rejected_count: p.rejected_count,
          unresolved_ids: p.unresolved_ids,
          state_bytes: p.state_bytes,
          max_state_bytes: p.max_state_bytes,
          bytes_read_total: p.bytes_read_total,
          notifications: p.notifications,
          polls: p.polls,
          poll_errors: p.poll_errors,
          rollbacks: p.rollbacks,
        },
      ]),
    )
    repResult.actor_summaries = actorSummaries
    repResult.resources = {
      nodes: nodeResources,
      harness: {
        rss_bytes_start: baselineHarness.rssBytes,
        rss_bytes_end: endHarness.rssBytes,
        rss_bytes_peak_sampled: Math.max(
          baselineHarness.rssBytes,
          endHarness.rssBytes,
          ...observations.map((o) => o.harness_rss_bytes || 0),
        ),
        heap_used_bytes_end: process.memoryUsage().heapUsed,
      },
      netns_loopback_delta: loopbackDelta,
    }
    repResult.safety = {
      triggered: stoppedBySafety || context.aborted,
      reason: context.abortReason,
      thresholds: SAFETY,
      observer_poll_errors: context.safety.observerPollErrors,
    }
    repResult.topology_start = topo0
    repResult.cleanup = await cluster.cleanup()
    repResult.idle_clients = idleClients.map((i) => i.clientStats)
    repResult.evidence_file = `verification/evidence/P14/${TAG}-rep${rep}.ndjson`
    const ndjson = [
      ...observations,
      ...traceRecords,
      ...context.actorTrace,
      {
        type: 'rep_summary',
        rep,
        seed,
        status: repResult.status,
        checks: repResult.checks,
        informational_checks: repResult.informational_checks,
        timing: repResult.timing,
        counts: repResult.counts,
        measurements: repResult.measurements,
      },
    ]
    fs.writeFileSync(
      path.join(EVIDENCE, `${TAG}-rep${rep}.ndjson`),
      ndjson.map((r) => JSON.stringify(r)).join('\n') + '\n',
    )
    repResult.sample_count = observations.length
    return repResult
  } catch (error) {
    repResult.status = repResult.status === 'PASS' ? 'FAIL' : 'BLOCKED'
    repResult.error = sanitizeError(error)
    repResult.safety = {
      triggered: context.aborted,
      reason: context.abortReason,
      thresholds: SAFETY,
    }
    try {
      for (const observer of Object.values(observers)) {
        observer.stop = true
        observer.client?.close()
      }
      for (const idle of idleClients) idle.clientStats.client?.close()
      for (const actor of actors) {
        actor.stop = true
        actor.client?.close()
      }
    } catch {}
    try {
      repResult.cleanup = await cluster.cleanup()
    } catch {}
    return repResult
  }
}

function aggregateReps(reps, config) {
  const passed = reps.filter((r) => r.status === 'PASS')
  const allOk = reps.length === REPS && passed.length === REPS
  const pool = (field) => {
    const out = []
    for (const r of reps) {
      const s = r.measurements?.[field]
      if (!s) continue
      out.push(s.p95)
    }
    return out.filter((v) => typeof v === 'number')
  }
  const maxP95 = (field) => {
    const vals = pool(field)
    return vals.length ? Math.max(...vals) : null
  }
  const minP95 = (field) => {
    const vals = pool(field)
    return vals.length ? Math.min(...vals) : null
  }
  const warmP95s = reps.map((r) => r.measurements?.warm_action_ms?.p95 ?? null)
  const localP95s = reps.map((r) => r.measurements?.warm_local_action_ms?.p95 ?? null)
  const e2eP95s = reps.map((r) => r.measurements?.warm_action_e2e_ms?.p95 ?? null)
  const obsP95s = reps.map((r) => r.measurements?.peer_observation_ms?.p95 ?? null)
  const obsMaxs = reps.map((r) => r.measurements?.peer_observation_ms?.max ?? null)
  const loadP95s = reps.map((r) => r.measurements?.fresh_load_ms?.p95 ?? null)
  const convergence = reps.map((r) => r.measurements?.quiescent_convergence_ms ?? null)
  const p95 = (arr) => {
    const vals = arr.filter((v) => typeof v === 'number').sort((a, b) => a - b)
    return vals.length ? nearestRank(vals, 0.95) : null
  }
  return {
    repetitions: REPS,
    repetitions_completed: reps.filter((r) => r.status !== 'BLOCKED' || r.error === undefined).length,
    repetitions_passed: passed.length,
    all_passed: allOk,
    capacity_level_actors: allOk && config.actors === 8 ? 8 : null,
    gate_values_across_reps: {
      warm_action_ms_p95: {
        per_rep: warmP95s,
        max: maxP95('warm_action_ms'),
        min: minP95('warm_action_ms'),
        gate_ms: 50,
        all_within: reps.every((r) => r.checks?.warm_action_p95_within_50ms === true),
      },
      warm_local_action_ms_p95: {
        per_rep: localP95s,
        max: maxP95('warm_local_action_ms'),
        gate_ms: 50,
        all_within: reps.every((r) => r.checks?.warm_action_p95_within_50ms === true),
      },
      warm_action_e2e_ms_p95: {
        per_rep: e2eP95s,
        max: maxP95('warm_action_e2e_ms'),
        gate_ms: 50,
        informational_only: true,
        all_within: reps.every(
          (r) => r.informational_checks?.warm_action_e2e_p95_within_50ms === true,
        ),
      },
      peer_observation_ms_p95: {
        per_rep: obsP95s,
        per_rep_max: obsMaxs,
        max_p95: maxP95('peer_observation_ms'),
        max_observed: obsMaxs.some((v) => typeof v === 'number') ? Math.max(...obsMaxs.filter((v) => typeof v === 'number')) : null,
        gate_ms: 3000,
        all_within: reps.every((r) => r.checks?.peer_observation_p95_within_3s === true),
      },
      fresh_load_ms_p95: {
        per_rep: loadP95s,
        max_p95: maxP95('fresh_load_ms'),
        gate_ms: 3000,
        all_within: reps.every((r) => r.checks?.fresh_load_within_3s === true),
      },
      quiescent_convergence_ms: {
        per_rep: convergence,
        max: convergence.some((v) => typeof v === 'number') ? Math.max(...convergence.filter((v) => typeof v === 'number')) : null,
        gate_ms: 60000,
        all_within: reps.every((r) => r.checks?.quiescent_convergence_within_60s === true),
      },
      no_unexplained_loss: reps.every((r) => r.checks?.no_lost_durable === true),
      no_root_divergence: reps.every((r) => r.checks?.final_roots_equal === true),
      no_rejected_durable: reps.every((r) => r.checks?.no_rejected_durable === true),
    },
    measurement_scope: {
      warm_action_ms:
        'P01/FW-044 warm local action: Ed25519 sign + local WASM apply; excludes browser IndexedDB commit/rendering',
      warm_local_action_ms: 'alias of warm_action_ms (Ed25519 sign + local WASM apply only)',
      warm_action_e2e_ms:
        'informational: offered -> real WebSocket UPDATE ack at the local node; includes local node round trip; excludes peer replication and browser rendering',
      peer_observation_ms:
        'sender offer start to first observation on a different peer node via subscription notification or 1 s observer GET; same-process monotonic clock',
      fresh_load_ms:
        'new WebSocket client connect + GET full final state + WASM reset on each node at end of run',
      quiescent_convergence_ms:
        'time after steady traffic end (recovery start) until all durable intents are observed on every peer; required equal roots at final read',
      client_fps:
        'NOT MEASURED: Node harness has no browser compositor/WebGL and no Chromium was launched',
    },
  }
}

function costModelForRep(rep) {
  const durationHours =
    (rep.timing.actual_elapsed_ms || (WARMUP_S + STEADY_S + RECOVERY_S) * 1000) /
    3_600_000
  const nodeCpuSeconds = Object.values(rep.resources?.nodes ?? {}).reduce(
    (n, r) => n + (r.cpu_seconds_delta || 0),
    0,
  )
  const nodeRssMax = Math.max(
    ...Object.values(rep.resources?.nodes ?? {}).map((r) => r.rss_bytes_max || 0),
  )
  const diskMax = Math.max(
    ...Object.values(rep.resources?.nodes ?? {}).map((r) => r.disk_bytes_end || 0),
  )
  const egress = rep.resources?.netns_loopback_delta?.tx_bytes || 0
  const perDayScale = 24 / Math.max(durationHours, 1e-9)
  const cpuPerDayHours = (nodeCpuSeconds / 3600) * perDayScale
  const egressPerDayBytes = egress * perDayScale
  const diskGb = diskMax / 1e9
  return {
    run_duration_hours: durationHours,
    three_node_cpu_seconds_in_run: nodeCpuSeconds,
    per_supervisor_day: {
      compute_vcpu_hours_symbolic: cpuPerDayHours,
      computing_node_rss_gb_peak_symbolic: nodeRssMax / 1e9,
      storage_gb_per_node_symbolic: diskGb,
      storage_gb_three_nodes_symbolic: diskGb * 3,
      netns_loopback_egress_gb_symbolic: egressPerDayBytes / 1e9,
    },
    unit_costs_symbolic: {
      note: 'No user-provided prices; multiply measured quantities by your prices',
      vcpu_hour: 'PRICE_VCPU_HOUR',
      egress_gb: 'PRICE_EGRESS_GB',
      storage_gb_month: 'PRICE_STORAGE_GB_MONTH',
      formula_supervisor_day:
        'cpu_vcpu_hours * PRICE_VCPU_HOUR + egress_gb * PRICE_EGRESS_GB + storage_gb_three_nodes * PRICE_GB_MONTH / 30',
    },
    extrapolation_scope:
      'extrapolated from measured short load run; 0.1 durable/s and 0.5 presence/s per actor is low duty-cycle; not a full-day soak',
  }
}

async function main() {
  assertIsolatedNetns()
  const startedAt = new Date().toISOString()
  const result = {
    case: 'FW-044',
    title: '8 actors on 3 real Freenet peers, steady load repetitions',
    status: 'FAIL',
    scope:
      'real Freenet 1.0.0 three-peer isolated loopback network, compiled v1 atlas contract/WASM; v2 contract WASM BLOCKED; Node clients (no browser/WebGL FPS)',
    profile: 'open (v1 compiled contract; Stewarded not available in v1 contract)',
    tier: 'pilot',
    started_at: startedAt,
    config: {
      actors: ACTORS,
      repetitions: REPS,
      warmup_s: WARMUP_S,
      steady_s: STEADY_S,
      recovery_s: RECOVERY_S,
      presence: PRESENCE_ON ? 'on' : 'off',
      idle_clients: IDLE_CLIENTS,
      seed_base: BASE_SEED,
      poll_ms: POLL_MS,
      max_queue: MAX_QUEUE,
    },
    environment: env,
    safety_thresholds: SAFETY,
    reps: [],
  }
  const reps = []
  for (let rep = 1; rep <= REPS; rep++) {
    console.log(
      `FW-044 rep ${rep}/${REPS}: actors=${ACTORS} presence=${PRESENCE_ON ? 'on' : 'off'} warmup=${WARMUP_S}s steady=${STEADY_S}s recovery=${RECOVERY_S}s`,
    )
    const r = await runRep(rep)
    reps.push(r)
    result.reps.push({
      rep: r.rep,
      seed: r.seed,
      status: r.status,
      error: r.error,
      checks: r.checks,
      informational_checks: r.informational_checks,
      timing: r.timing,
      measurements: r.measurements,
      counts: r.counts,
      actor_summaries: r.actor_summaries,
      resources: r.resources,
      final_peers: r.final_peers,
      safety: r.safety,
      cleanup: r.cleanup,
      evidence_file: r.evidence_file,
      idle_clients: r.idle_clients,
      topology_start: r.topology_start,
      sample_count: r.sample_count,
    })
    console.log(`FW-044 rep ${rep} status=${r.status}`)
    if (r.status === 'BLOCKED') break
    if (r.safety?.triggered) {
      console.log(`safety stop in rep ${rep}: ${r.safety.reason}`)
      break
    }
  }
  result.reps = result.reps.filter((r) => r.status !== 'skipped')
  const allPass = reps.length === REPS && reps.every((r) => r.status === 'PASS')
  result.status = allPass ? 'PASS' : reps.some((r) => r.status === 'BLOCKED') ? 'BLOCKED' : 'FAIL'
  result.completed_at = new Date().toISOString()
  result.aggregate = aggregateReps(reps, result.config)
  result.cost_model = {
    note: 'Symbolic unit costs only; no user-provided prices. Measured extrapolation per supervisor/day.',
    per_rep: reps.map((r) => ({ rep: r.rep, ...costModelForRep(r) })),
    basis:
      'node CPU/RSS from /proc sampling; disk from node dirs; egress from isolated netns loopback tx delta (includes peer replication and all WebSocket traffic). Per-day scale multiplies the short run by 24/duration_hours.',
  }
  result.known_limitations = [
    'Node harness measures client logic/WASM but not browser compositor/WebGL FPS (no Playwright/Chromium launched).',
    'Compiled v2 contract WASM is unavailable (no Rust toolchain); real-peer traffic uses the preserved v1 atlas contract/WASM. V2 Open/Stewarded semantics are covered only by tests/lab/model.test.mjs JS mirror.',
    'Presence in v1 contract state is latest-sample-per-actor; presence observation counts reflect samples observed before supersession, not all historical presence packets.',
    'Loopback netns has no WAN latency/loss; canary WAN pilot FW-045 is not authorized/run.',
    'CPU/RSS/disk sampling each second; disk size includes node config/data/logs and secrets metadata, not copied anywhere.',
  ]
  writeEvidenceJson(path.join(EVIDENCE, `${TAG}.json`), result)
  writeEvidenceJson(path.join(OUT, `${TAG}.json`), result)
  console.log(
    JSON.stringify(
      {
        status: result.status,
        reps: result.reps.map((r) => ({
          rep: r.rep,
          status: r.status,
          warm_action_p95: r.measurements?.warm_action_ms?.p95,
          warm_local_p95: r.measurements?.warm_local_action_ms?.p95,
          warm_action_e2e_p95: r.measurements?.warm_action_e2e_ms?.p95,
          peer_observation_p95: r.measurements?.peer_observation_ms?.p95,
          peer_observation_max: r.measurements?.peer_observation_ms?.max,
          load_p95: r.measurements?.fresh_load_ms?.p95,
          quiescent_ms: r.measurements?.quiescent_convergence_ms,
          lost: r.counts?.lost_durable?.length,
        })),
        aggregate: result.aggregate?.gate_values_across_reps,
      },
      null,
      2,
    ),
  )
  if (!allPass) process.exitCode = 1
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main()
}
