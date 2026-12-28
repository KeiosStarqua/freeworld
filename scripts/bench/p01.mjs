// P01 reproduction, workload, timing, negative-control and budget harness.
// Usage (heavy; run through pueue):
//   node scripts/bench/p01.mjs --out verification/evidence/P01
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { createInstrumentedEngine } from '../../tests/perf/instrumented-engine.mjs'
import { nearestRank, STREAM_ACTORS } from '../../tests/perf/stream.mjs'
import {
  DOMAIN,
  WORKLOAD_KINDS,
  WORKLOAD_SIZES,
  generateWorkload,
} from '../../tests/fixtures/workloads.mjs'
import { projectionCounts, projectionDigests, sha256Hex } from '../../tests/fixtures/canonical.mjs'
import { testIdentity } from '../../tests/fixtures/identity.mjs'
import { sign } from '../../packages/wasm-bindings/src/core.js'

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const OUT = arg('out', 'verification/evidence/P01')
const WARMUPS = Number(arg('warmups', 3))
const TRIALS = Number(arg('trials', 30))
const MAX_TRIAL_MS = Number(arg('max-trial-ms', 20000))
const MAX_WALL_MS = Number(arg('max-wall-ms', 480000))
const RSS_LIMIT_RATIO = Number(arg('max-rss-ratio', 0.75))
const SIZES = arg('sizes', WORKLOAD_SIZES.join(','))
  .split(',')
  .map(Number)
const KINDS = arg('workloads', WORKLOAD_KINDS.join(',')).split(',')
const RUN_STREAM = arg('stream', '1') !== '0'
const STREAM_IDLE_MS = Number(arg('idle-ms', 250))

fs.mkdirSync(OUT, { recursive: true })
const wasm = fs.readFileSync('artifacts/wasm/engine.wasm')
const domain = fs.readFileSync('artifacts/genesis/atlas', 'utf8')
const budgets = JSON.parse(fs.readFileSync('tests/perf/budgets.json', 'utf8'))
const startedAt = new Date()
const startClock = performance.now()
const benchRecords = []
const envNotes = []

function readProc(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim()
  } catch {
    return null
  }
}
function assignedRamBytes() {
  const raw = readProc('/sys/fs/cgroup/memory.max')
  if (raw && raw !== 'max' && /^\d+$/.test(raw)) return Number(raw)
  return os.totalmem()
}
function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function seededOrder(items, seed) {
  const rng = mulberry32(seed)
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}
function stats(samples) {
  if (!samples.length) return { n: 0, p50: null, p95: null }
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    n: sorted.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p50: nearestRank(sorted, 0.5),
    p95: nearestRank(sorted, 0.95),
    p99: sorted.length >= 100 ? nearestRank(sorted, 0.99) : null,
  }
}
function stagesFor(timed, commitMs, totalMs) {
  return {
    signature_generation_ms: null,
    signature_checks_ms: null,
    input_decoding_ms: null,
    ordering_ms: null,
    reducer_ms: null,
    serialization_ms: null,
    wasm_boundary_ms: timed.timings.wasm_boundary_ms,
    wasm_copy_in_ms: timed.timings.wasm_copy_in_ms,
    wasm_run_ms: timed.timings.wasm_run_ms,
    js_request_encode_ms: timed.timings.js_request_encode_ms,
    js_response_decode_ms: timed.timings.js_response_decode_ms,
    js_commit_ms: commitMs,
    draw_ms: null,
    network_wait_ms: null,
    total_ms: totalMs,
  }
}
const STAGE_OBSERVABILITY = {
  signature_generation_ms: 'measured separately (signature_sample records)',
  signature_checks_ms: 'inside WASM wasm_run_ms; not separately observable through JS ABI',
  input_decoding_ms: 'inside WASM wasm_run_ms; not separately observable through JS ABI',
  ordering_ms: 'inside WASM wasm_run_ms; not separately observable through JS ABI',
  reducer_ms: 'inside WASM wasm_run_ms; not separately observable through JS ABI',
  serialization_ms: 'inside WASM wasm_run_ms; not separately observable through JS ABI',
  wasm_boundary_ms: 'measured: reserve+copy-in+run+output slice',
  js_commit_ms: 'measured: store-like event record Map rebuild',
  draw_ms: 'not observable in Node; no compositor/WebGL (browser test UNTESTED)',
  network_wait_ms: 'N/A local replay; no socket',
}

const environment = {
  date: startedAt.toISOString(),
  os: `${os.type()} ${os.release()} ${os.arch()}`,
  distro: readProc('/etc/os-release')?.match(/PRETTY_NAME="([^"]+)"/)?.[1] ?? null,
  node: process.version,
  expected_node: '24 (project baseline); environment deviation recorded',
  v8: process.versions.v8,
  npm: (() => {
    try {
      return execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim()
    } catch {
      return null
    }
  })(),
  python: (() => {
    try {
      return execFileSync('python3', ['--version'], { encoding: 'utf8' }).trim()
    } catch {
      return null
    }
  })(),
  playwright_python: (() => {
    try {
      execFileSync('python3', ['-c', 'import playwright'], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  })(),
  cpu_model: os.cpus()[0]?.model ?? null,
  cpu_count: os.cpus().length,
  total_memory_bytes: os.totalmem(),
  assigned_memory_bytes: assignedRamBytes(),
  loadavg: readProc('/proc/loadavg'),
  machine_load: os.loadavg(),
  git_head: gitHead(),
  domain_sha256: sha256Hex(domain),
  engine_wasm_sha256: sha256Hex(wasm),
  contract_wasm_sha256: sha256Hex(fs.readFileSync('artifacts/wasm/contract.wasm')),
  reed_landing_sha256: sha256Hex(fs.readFileSync('tests/fixtures/reed-landing.v1.json')),
  budgets_file: 'tests/perf/budgets.json',
  budgets_status: budgets.status,
  memory_measurement_scope:
    'Node harness process only; excludes browser compositor/WebGL/GPU and Freenet node',
  rust_toolchain_note:
    'No cargo/rustc/local Rust build was run; prebuilt artifacts/wasm/engine.wasm used. justrust unavailable per P00.',
}
envNotes.push(environment)

// --- FW-002 / FW-003: Reed Landing fresh projection + negative control ---
const reedBytes = fs.readFileSync('tests/fixtures/reed-landing.v1.json')
const reedFixture = JSON.parse(reedBytes.toString('utf8'))
const reedExpected = JSON.parse(
  fs.readFileSync('tests/fixtures/reed-landing.expected.json', 'utf8'),
)
const reedEngine = await createInstrumentedEngine(wasm, domain)
const reedState = reedEngine.call('reset', { events: reedFixture.events })
const reedDigests = projectionDigests(reedState.view)
const reedCounts = projectionCounts(reedFixture.events, reedState.view)
const brokenDigest = (reedDigests.state[0] === '0' ? '1' : '0') + reedDigests.state.slice(1)
const negativeControl = {
  type: 'negative_control',
  fixture: 'tests/fixtures/reed-landing.v1.json',
  fixture_sha256: sha256Hex(reedBytes),
  expected_digest: reedExpected.digests.state,
  actual_digest: reedDigests.state,
  correct_baseline_passes: reedDigests.state === reedExpected.digests.state,
  deliberately_wrong_digest: brokenDigest,
  negative_control_fails: brokenDigest !== reedDigests.state,
  comparison_failed_as_expected: brokenDigest !== reedExpected.digests.state,
}
benchRecords.push({ type: 'reed_landing', ...negativeControl, counts: reedCounts, digests: reedDigests })
fs.writeFileSync(path.join(OUT, 'reed-landing.json'), JSON.stringify(negativeControl, null, 2) + '\n')

// --- Generate and validate workloads ---
const cases = []
for (const kind of KINDS) {
  for (const size of SIZES) {
    const genStart = performance.now()
    const workload = await generateWorkload(kind, size)
    const genMs = performance.now() - genStart
    const state = reedEngine.call('reset', { events: workload.events })
    const counts = projectionCounts(workload.events, state.view)
    const digests = projectionDigests(state.view)
    cases.push({
      kind,
      size,
      events: workload.events,
      eventsDigest: workload.eventsDigest,
      actorCount: workload.actors.length,
      genMs,
      counts,
      digests,
      status: 'running',
      stopReason: null,
      samples: [],
      warmupSamples: [],
      replayRecords: [],
    })
    benchRecords.push({
      type: 'workload_summary',
      workload: kind,
      size,
      eventsDigest: workload.eventsDigest,
      eventsBytes: Buffer.byteLength(JSON.stringify(workload.events)),
      actors: workload.actors.length,
      genMs,
      counts,
      digests,
    })
  }
}
fs.writeFileSync(
  path.join(OUT, 'workloads.json'),
  JSON.stringify(
    cases.map((c) => ({
      workload: c.kind,
      size: c.size,
      events: c.events.length,
      eventsDigest: c.eventsDigest,
      eventsBytes: Buffer.byteLength(JSON.stringify(c.events)),
      actors: c.actorCount,
      genMs: c.genMs,
      counts: c.counts,
      digests: c.digests,
    })),
    null,
    2,
  ) + '\n',
)

// --- Randomized replay trials (3 warmups + 30 timed per affordable case) ---
const engine = await createInstrumentedEngine(wasm, domain)
const totalRounds = WARMUPS + TRIALS
const stopState = {
  last_successful_scale: null,
  first_failed_scale: null,
  stopped: false,
  reason: null,
  total_wall_ms_limit: MAX_WALL_MS,
  max_trial_ms: MAX_TRIAL_MS,
  rss_limit_bytes: Math.floor(assignedRamBytes() * RSS_LIMIT_RATIO),
}
for (let round = 0; round < totalRounds; round++) {
  const elapsed = performance.now() - startClock
  if (elapsed > MAX_WALL_MS) {
    stopState.stopped = true
    stopState.reason = `configured wall-time limit reached (${Math.round(elapsed)} ms)`
    stopState.first_failed_scale = stopState.first_failed_scale ?? { round, reason: stopState.reason }
    break
  }
  if (process.memoryUsage().rss > stopState.rss_limit_bytes) {
    stopState.stopped = true
    stopState.reason = '75% assigned RAM limit reached'
    stopState.first_failed_scale = stopState.first_failed_scale ?? { round, reason: stopState.reason }
    break
  }
  const active = cases.filter((c) => c.status === 'running')
  const order = seededOrder(active, 20261227 + round)
  for (const c of order) {
    if (c.status !== 'running') continue
    const phase = round < WARMUPS ? 'warmup' : 'timed'
    try {
      const t0 = performance.now()
      const timed = engine.callTimed('reset', { events: c.events })
      const c0 = performance.now()
      const recordMap = new Map()
      for (const p of timed.result.events) recordMap.set(p.s, p.m)
      const c1 = performance.now()
      const total = c1 - t0
      const stages = stagesFor(timed, c1 - c0, total)
      const sampleRecord = {
        type: 'replay_sample',
        workload: c.kind,
        size: c.size,
        phase,
        round,
        trial: phase === 'timed' ? round - WARMUPS : round,
        engine_instance: 'warm',
        commit_record_entries: recordMap.size,
        wasm_memory_pages: timed.memoryPages,
        request_utf8_bytes: timed.bytes.request_utf8,
        response_utf8_bytes: timed.bytes.response_utf8,
        rss_bytes: process.memoryUsage().rss,
        ...stages,
      }
      benchRecords.push(sampleRecord)
      c.replayRecords.push(sampleRecord)
      if (phase === 'timed') c.samples.push(total)
      else c.warmupSamples.push(total)
      if (total > MAX_TRIAL_MS) {
        c.timeouts = (c.timeouts ?? 0) + 1
      } else {
        c.timeouts = 0
      }
      if ((c.timeouts ?? 0) >= 2) {
        c.status = 'stopped'
        c.stopReason = 'repeated timeout'
        stopState.first_failed_scale = { workload: c.kind, size: c.size, reason: c.stopReason }
      }
    } catch (error) {
      c.status = 'failed'
      c.stopReason = `WASM/engine trap or error: ${error.message}`
      stopState.first_failed_scale = { workload: c.kind, size: c.size, reason: c.stopReason }
      benchRecords.push({
        type: 'error_sample',
        workload: c.kind,
        size: c.size,
        phase,
        round,
        error: String(error.message || error),
      })
    }
    if (process.memoryUsage().rss > stopState.rss_limit_bytes) {
      c.status = 'stopped'
      c.stopReason = '75% assigned RAM limit reached'
      stopState.stopped = true
      stopState.reason = c.stopReason
      stopState.first_failed_scale = { workload: c.kind, size: c.size, reason: c.stopReason }
      break
    }
  }
  if (stopState.stopped) break
}
for (const c of cases) {
  if (c.status === 'running') {
    if (c.samples.length >= TRIALS) c.status = 'passed'
    else if (stopState.stopped) {
      c.status = 'untested'
      c.stopReason = stopState.reason
    } else if (c.samples.length === 0) c.status = 'untested'
    else c.status = 'incomplete'
  }
}
{
  const timedCases = cases.filter((c) => c.samples.length > 0)
  if (timedCases.length) {
    const last = timedCases.reduce((a, b) => (a.size >= b.size ? a : b))
    stopState.last_successful_scale = { workload: last.kind, size: last.size }
  }
}

// --- Signature generation stage samples (3 warmups + 30 trials per case) ---
const signIdentity = await testIdentity('p01/signature-bench')
for (const c of cases) {
  const packets = Math.min(c.size, 100)
  for (let t = 0; t < WARMUPS + TRIALS; t++) {
    const t0 = performance.now()
    for (let i = 0; i < packets; i++) {
      await sign(signIdentity, DOMAIN, 'haven', 'root', { Name: `Sig ${t} ${i}` })
    }
    const ms = performance.now() - t0
    benchRecords.push({
      type: 'signature_sample',
      workload: c.kind,
      size: c.size,
      phase: t < WARMUPS ? 'warmup' : 'timed',
      trial: t < WARMUPS ? t : t - WARMUPS,
      packets,
      signature_generation_ms: ms,
      per_packet_ms: ms / packets,
    })
  }
}

// --- Warm local action latency at 2000 actions (budget workload) ---
const warmCases = []
for (const kind of KINDS) {
  const targetSize = 2000
  const c = cases.find((x) => x.kind === kind && x.size === targetSize)
  if (!c) continue
  const identities = await generateWorkloadSigner(kind)
  const warmSamples = []
  for (let t = 0; t < WARMUPS + TRIALS; t++) {
    const base = engine.call('reset', { events: c.events })
    const action = { Name: `Warm ${t}` }
    const t0 = performance.now()
    const packet = await sign(identities, DOMAIN, 'haven', base.view.tip, action)
    const signedAt = performance.now()
    const timed = engine.callTimed('try', { events: [packet] })
    const committedAt = performance.now()
    const map = new Map()
    for (const p of timed.result.events) map.set(p.s, p.m)
    const doneAt = performance.now()
    const total = doneAt - t0
    const rec = {
      type: 'warm_action_sample',
      workload: kind,
      size: targetSize,
      phase: t < WARMUPS ? 'warmup' : 'timed',
      trial: t < WARMUPS ? t : t - WARMUPS,
      accepted: timed.result.view.game.history.length > base.view.game.history.length,
      signature_generation_ms: signedAt - t0,
      wasm_boundary_ms: timed.timings.wasm_boundary_ms,
      wasm_run_ms: timed.timings.wasm_run_ms,
      js_request_encode_ms: timed.timings.js_request_encode_ms,
      js_response_decode_ms: timed.timings.js_response_decode_ms,
      js_commit_ms: doneAt - committedAt,
      total_ms: total,
    }
    benchRecords.push(rec)
    if (t >= WARMUPS) warmSamples.push(total)
  }
  warmCases.push({ workload: kind, size: targetSize, n: warmSamples.length, stats: stats(warmSamples) })
}
async function generateWorkloadSigner(kind) {
  return testIdentity(`p01/${kind}/actor/0`)
}

// --- Cold interactive load at 8-user, 2000-action realistic mix ---
// Includes fresh WASM instantiation + replay + JS commit; excludes browser DOM/WebGL draw.
const coldCase = cases.find((c) => c.kind === 'realistic-mix' && c.size === 2000)
let coldLoad = null
if (coldCase) {
  const coldSamples = []
  for (let t = 0; t < WARMUPS + TRIALS; t++) {
    const t0 = performance.now()
    const fresh = await createInstrumentedEngine(wasm, domain)
    const instantiateMs = performance.now() - t0
    const timed = fresh.callTimed('reset', { events: coldCase.events })
    const c0 = performance.now()
    const map = new Map()
    for (const p of timed.result.events) map.set(p.s, p.m)
    const c1 = performance.now()
    const total = c1 - t0
    const rec = {
      type: 'cold_load_sample',
      workload: 'realistic-mix',
      size: 2000,
      phase: t < WARMUPS ? 'warmup' : 'timed',
      trial: t < WARMUPS ? t : t - WARMUPS,
      engine_instantiate_ms: instantiateMs,
      wasm_boundary_ms: timed.timings.wasm_boundary_ms,
      wasm_run_ms: timed.timings.wasm_run_ms,
      js_response_decode_ms: timed.timings.js_response_decode_ms,
      js_commit_ms: c1 - c0,
      total_ms: total,
      commit_entries: map.size,
      scope: 'Node WASM instantiate+replay+commit; excludes browser DOM/WebGL draw',
    }
    benchRecords.push(rec)
    if (t >= WARMUPS) coldSamples.push(total)
  }
  coldLoad = {
    workload: 'realistic-mix',
    size: 2000,
    n: coldSamples.length,
    stats: stats(coldSamples),
    scope: 'Node WASM instantiate+replay+commit; excludes browser DOM/WebGL draw (full browser cold load UNTESTED)',
  }
}

// --- Synthetic local 3-peer partition reconciliation at 2000 durable actions ---
const partitionTrials = []
{
  const base = JSON.parse(fs.readFileSync('tests/fixtures/reed-landing.v1.json', 'utf8')).events
  const w = await generateWorkload('realistic-mix', 2000)
  const peers = 3
  const peerEvents = Array.from({ length: peers }, () => [])
  // Realistic-mix actions use 8 actor chains; assign each actor chain to one of 3 peers.
  const actorSlots = new Map(w.actors.map((pk, i) => [pk, i % peers]))
  for (const packet of w.events) {
    const msg = JSON.parse(packet.m)
    peerEvents[actorSlots.get(msg[1]) ?? 0].push(packet)
  }
  const reference = await createInstrumentedEngine(wasm, domain)
  for (let t = 0; t < 3; t++) {
    const t0 = performance.now()
    const stateEvents = []
    for (let p = 0; p < peers; p++) {
      const e = await createInstrumentedEngine(wasm, domain)
      const res = e.call('reset', { events: [...base, ...peerEvents[p]] })
      stateEvents.push(res.events)
    }
    // Partition heal: each peer publishes a 16-byte fingerprint summary; peers
    // exchange JSON deltas of unknown packets, then merge and replay to converge.
    const summaryBytes = stateEvents.reduce((n, events) => n + events.length * 16, 0)
    const allByS = new Map()
    for (const events of stateEvents) for (const pkt of events) allByS.set(pkt.s, pkt)
    const union = [...allByS.values()]
    const deltas = stateEvents.map((events) => {
      const own = new Set(events.map((pkt) => pkt.s))
      return union.filter((pkt) => !own.has(pkt.s))
    })
    const deltaBytes = deltas.reduce(
      (n, delta) => n + Buffer.byteLength(JSON.stringify(delta)),
      0,
    )
    const digests = []
    for (let p = 0; p < peers; p++) {
      const e = await createInstrumentedEngine(wasm, domain)
      e.call('reset', { events: stateEvents[p] })
      const merged = e.call('merge', { events: deltas[p] })
      digests.push(projectionDigests(merged.view).state)
    }
    const referenceDigest = projectionDigests(
      reference.call('reset', { events: union }).view,
    ).state
    const converged = digests.every((d) => d === referenceDigest)
    const ms = performance.now() - t0
    partitionTrials.push({
      trial: t,
      peers,
      durable_actions: 2000,
      base_events: base.length,
      events_total: union.length,
      summary_bytes: summaryBytes,
      delta_bytes: deltaBytes,
      converged,
      reconciliation_ms: ms,
      converged_state_digest: digests[0],
      note: 'synthetic local 3-engine partition; no live socket/node/network partition',
    })
  }
}
const partition = {
  n: partitionTrials.length,
  peers: 3,
  durable_actions: 2000,
  converged: partitionTrials.every((t) => t.converged),
  reconciliation_ms_stats: stats(partitionTrials.map((t) => t.reconciliation_ms)),
  trials: partitionTrials,
  target_ms: budgets.targets.post_partition_reconciliation_ms,
  note: 'synthetic local 3-engine partition; no live peers/network; live multi-peer partition UNTESTED',
}
for (const t of partitionTrials) benchRecords.push({ type: 'partition_sample', ...t })

// --- Stream-only Here/presence tests at 1, 8, 32 actors (isolated process) ---
let streamSummary = []
if (RUN_STREAM) {
  const streamOut = path.join(OUT, 'stream.ndjson')
  const streamSummaryPath = path.join(OUT, 'stream-summary.json')
  const res = spawnSync(
    process.execPath,
    [
      'tests/perf/stream.mjs',
      '--out',
      streamOut,
      '--summary',
      streamSummaryPath,
    ],
    { encoding: 'utf8' },
  )
  if (res.status !== 0) {
    throw Error(`stream harness failed: ${res.stderr || res.stdout}`)
  }
  streamSummary = JSON.parse(fs.readFileSync(streamSummaryPath, 'utf8'))
}

// --- Budget comparison (proposed targets, never silently loosened) ---
const realistic2000 = cases.find((c) => c.kind === 'realistic-mix' && c.size === 2000)
const warmRealistic = warmCases.find((w) => w.workload === 'realistic-mix')
const stream8 = streamSummary.find((s) => s.actorCount === 8)
const measuredBudgets = {
  warm_local_action_p95_ms: {
    target: budgets.targets.warm_local_action_p95_ms,
    measured: warmRealistic?.stats.p95 ?? null,
    within_target: warmRealistic ? warmRealistic.stats.p95 <= budgets.targets.warm_local_action_p95_ms : null,
    scope: 'sign+try WASM+commit at realistic-mix 2000 actions, 8 actors, Node harness',
  },
  presence_only_p95_ms: {
    target: budgets.targets.presence_only_p95_ms,
    measured: stream8?.work_per_mutation_ms_p95 ?? null,
    within_target: stream8 ? stream8.work_per_mutation_ms_p95 <= budgets.targets.presence_only_p95_ms : null,
    scope: '8-actor Here stream, Node engine merge per presence mutation (stream-only, no durable base)',
  },
  cold_interactive_load_ms: {
    target: budgets.targets.cold_interactive_load_ms,
    measured: coldLoad?.stats.p95 ?? null,
    within_target: coldLoad ? coldLoad.stats.p95 <= budgets.targets.cold_interactive_load_ms : null,
    scope: 'Node fresh WASM instantiate+2000-action replay+commit; excludes browser DOM/WebGL draw',
  },
  post_partition_reconciliation_ms: {
    target: budgets.targets.post_partition_reconciliation_ms,
    measured: partition.reconciliation_ms_stats.p95 ?? null,
    within_target: partition.converged ? partition.reconciliation_ms_stats.max <= budgets.targets.post_partition_reconciliation_ms : false,
    scope: 'synthetic local 3-engine partition reconciliation, 2000 durable actions; no live node/network',
  },
}

// --- Write outputs ---
fs.writeFileSync(
  path.join(OUT, 'bench.ndjson'),
  benchRecords.map((r) => JSON.stringify(r)).join('\n') + '\n',
)
fs.writeFileSync(
  path.join(OUT, 'negative-control.json'),
  JSON.stringify(negativeControl, null, 2) + '\n',
)

const caseSummaries = cases.map((c) => {
  const timed = c.replayRecords.filter((r) => r.phase === 'timed')
  const stageStats = {}
  for (const key of [
    'js_request_encode_ms',
    'wasm_copy_in_ms',
    'wasm_run_ms',
    'wasm_boundary_ms',
    'js_response_decode_ms',
    'js_commit_ms',
    'total_ms',
  ]) {
    stageStats[key] = stats(timed.map((r) => r[key]))
  }
  const sigSamples = benchRecords.filter(
    (r) => r.type === 'signature_sample' && r.workload === c.kind && r.size === c.size && r.phase === 'timed',
  )
  return {
    workload: c.kind,
    size: c.size,
    status: c.status,
    stopReason: c.stopReason,
    counts: c.counts,
    eventsDigest: c.eventsDigest,
    digests: c.digests,
    genMs: c.genMs,
    warmup_n: c.warmupSamples.length,
    timed_n: timed.length,
    cold_replay_total_ms: stats(timed.map((r) => r.total_ms)),
    stages: stageStats,
    signature_generation: stats(sigSamples.map((r) => r.signature_generation_ms)),
    signature_packets_per_trial: sigSamples[0]?.packets ?? 0,
    signature_per_packet_ms: stats(sigSamples.map((r) => r.per_packet_ms)),
  }
})

const summary = {
  task: 'P01',
  generated_at: new Date().toISOString(),
  environment,
  methodology: {
    warmups: WARMUPS,
    timed_trials: TRIALS,
    randomized_order: true,
    random_seed_base: 20261227,
    percentile: 'sorted nearest rank ceil(p*n)-1 zero based; p99 omitted when n<100',
    stage_observability: STAGE_OBSERVABILITY,
    stop_limits: stopState,
  },
  reed_landing: {
    fixture_sha256: negativeControl.fixture_sha256,
    counts: reedCounts,
    digests: reedDigests,
    expected_digests: reedExpected.digests,
    matches_expected:
      reedDigests.state === reedExpected.digests.state &&
      reedDigests.outcome === reedExpected.digests.outcome &&
      reedDigests.inventory === reedExpected.digests.inventory,
    negative_control: negativeControl,
  },
  cases: caseSummaries,
  warm_action: warmCases,
  cold_load: coldLoad,
  partition_reconciliation: partition,
  stream: streamSummary,
  budgets: {
    status: budgets.status,
    targets: budgets.targets,
    measured: measuredBudgets,
  },
  stop_state: stopState,
}
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')

function fmtMs(v) {
  if (v === null || v === undefined) return 'n/a'
  return Number(v).toFixed(3)
}
function fmtInt(v) {
  return v === null || v === undefined ? 'n/a' : String(Math.round(v))
}
const lines = []
lines.push('# P01 reproduction and baseline analysis')
lines.push('')
lines.push(`Generated: ${summary.generated_at}`)
lines.push(`Environment: ${environment.os}; Node ${environment.node}; CPU ${environment.cpu_model} (${environment.cpu_count} cores)`)
lines.push(`Load: ${JSON.stringify(environment.machine_load)}; assigned RAM ${environment.assigned_memory_bytes} bytes`)
lines.push('')
lines.push('## Reed Landing (FW-002) and negative control (FW-003)')
lines.push('')
lines.push(`- counts: ${JSON.stringify(reedCounts)}`)
lines.push(`- state digest: \`${reedDigests.state}\``)
lines.push(`- outcome digest: \`${reedDigests.outcome}\``)
lines.push(`- inventory digest: \`${reedDigests.inventory}\``)
lines.push(`- baseline passes: ${negativeControl.correct_baseline_passes}; negative control fails: ${negativeControl.negative_control_fails}`)
lines.push('')
lines.push('## Workloads (cold replay, nearest-rank p95)')
lines.push('')
lines.push('| workload | size | attempted | valid | rejected | pending | timed n | p50 ms | p95 ms | wasm run p95 ms | commit p95 ms | status |')
lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |')
for (const c of caseSummaries) {
  lines.push(
    `| ${c.workload} | ${c.size} | ${c.counts.attempted} | ${c.counts.valid} | ${c.counts.rejected} | ${c.counts.pending} | ${c.timed_n} | ${fmtMs(c.cold_replay_total_ms.p50)} | ${fmtMs(c.cold_replay_total_ms.p95)} | ${fmtMs(c.stages.wasm_run_ms.p95)} | ${fmtMs(c.stages.js_commit_ms.p95)} | ${c.status}${c.stopReason ? ` (${c.stopReason})` : ''} |`,
  )
}
lines.push('')
lines.push('Stage observability: signature checks, input decoding, ordering, reducer and serialization are inside `wasm_run_ms`; they are not separately observable through the JS ABI and are recorded as null, not invented.')
lines.push('')
lines.push('Signature generation samples (separate, per case):')
for (const c of caseSummaries) {
  lines.push(
    `- ${c.workload} size ${c.size}: ${c.signature_packets_per_trial} packets/trial, n=${c.signature_per_packet_ms.n}, p95=${fmtMs(c.signature_per_packet_ms.p95)} ms/packet`,
  )
}
lines.push('')
lines.push('## Warm local action latency (2000 actions)')
lines.push('')
lines.push('| workload | n | p50 ms | p95 ms |')
lines.push('| --- | ---: | ---: | ---: |')
for (const w of warmCases) lines.push(`| ${w.workload} | ${w.n} | ${fmtMs(w.stats.p50)} | ${fmtMs(w.stats.p95)} |`)
lines.push('')
if (coldLoad) {
  lines.push(`Cold interactive load (realistic-mix 2000): n=${coldLoad.n}, p50=${fmtMs(coldLoad.stats.p50)} ms, p95=${fmtMs(coldLoad.stats.p95)} ms; scope: ${coldLoad.scope}`)
  lines.push('')
}
lines.push('## Synthetic local 3-peer partition reconciliation')
lines.push('')
lines.push(`- converged: ${partition.converged}; p95=${fmtMs(partition.reconciliation_ms_stats.p95)} ms; target=${partition.target_ms} ms; ${partition.note}`)
lines.push('')
lines.push('## Stream-only Here/presence tests (memory = Node harness only; excludes compositor and node)')
lines.push('')
lines.push('| actors | mutations | bytes sent | bytes/mutation | event count | summary bytes | delta cold bytes | idle bytes | pages peak | peak RSS MB | work/mutation p95 ms | reconnect p95 ms |')
lines.push('| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
for (const s of streamSummary) {
  lines.push(
    `| ${s.actorCount} | ${s.mutations} | ${s.bytes_sent} | ${s.bytes_sent_per_mutation.toFixed(1)} | ${s.event_count_final} | ${s.summary_bytes} | ${s.delta_bytes_cold_peer} | ${s.idle_bytes_sent} | ${s.wasm_memory_pages_peak} | ${(s.peak_rss_bytes / 1048576).toFixed(1)} | ${fmtMs(s.work_per_mutation_ms_p95)} | ${fmtMs(s.reconnect_replay_ms_p95)} |`,
  )
}
lines.push('')
lines.push('## Proposed budgets (for P00 approval; not silently loosened)')
lines.push('')
lines.push('| budget | target | measured | within target | scope |')
lines.push('| --- | ---: | ---: | --- | --- |')
for (const [name, m] of Object.entries(measuredBudgets)) {
  lines.push(
    `| ${name} | ${m.target} | ${fmtMs(m.measured)} | ${m.within_target} | ${m.scope} |`,
  )
}
lines.push('')
lines.push('## Stop limits')
lines.push('')
lines.push(`- triggered: ${stopState.stopped}; reason: ${stopState.reason ?? 'none'}; last successful scale: ${JSON.stringify(stopState.last_successful_scale)}; first failed scale: ${JSON.stringify(stopState.first_failed_scale)}`)
lines.push(`- limits: max trial ${MAX_TRIAL_MS} ms, max wall ${MAX_WALL_MS} ms, RSS limit ${stopState.rss_limit_bytes} bytes (75% assigned RAM)`)
lines.push('')
lines.push('## Raw evidence')
lines.push('')
lines.push('- `bench.ndjson`: all raw samples (replay, signature, warm action, cold load, partition, workloads, negative control)')
lines.push('- `stream.ndjson`: raw stream/presence samples')
lines.push('- `summary.json`: machine-readable summary')
lines.push('- `workloads.json`: generated workload metadata and digests')
lines.push('- `reed-landing.json`, `negative-control.json`: FW-002/FW-003 results')
lines.push('')
fs.writeFileSync(path.join(OUT, 'analysis.md'), lines.join('\n') + '\n')

const envLines = Object.entries(environment).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
fs.writeFileSync(path.join(OUT, 'environment.txt'), envLines.join('\n') + '\n')

console.log(
  JSON.stringify(
    {
      out: OUT,
      cases: caseSummaries.length,
      stop: stopState,
      reed: { counts: reedCounts, matches: summary.reed_landing.matches_expected, negativeFails: negativeControl.negative_control_fails },
      budgets: measuredBudgets,
      stream: streamSummary.map((s) => ({ actors: s.actorCount, p95: s.work_per_mutation_ms_p95 })),
    },
    null,
    2,
  ),
)
