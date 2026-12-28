// Stream-only Here/presence harness at 1, 8 and 32 actors. No socket, node or
// browser compositor is started: memory measurements cover this Node process only.
import fs from 'node:fs'
import crypto from 'node:crypto'
import { sign } from '../../packages/wasm-bindings/src/core.ts'
import { createInstrumentedEngine } from './instrumented-engine.mjs'
import { testIdentities } from '../fixtures/identity.mjs'

export const STREAM_ACTORS = [1, 8, 32]

export function nearestRank(sorted, p) {
  if (!sorted.length) return null
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1))
  return sorted[index]
}

function fingerprintBytes(packet) {
  return crypto.createHash('sha256').update(JSON.stringify(packet)).digest().subarray(0, 16)
}

export async function runStreamTests({
  actorsList = STREAM_ACTORS,
  wasm = fs.readFileSync('artifacts/wasm/engine.wasm'),
  domain = fs.readFileSync('artifacts/genesis/atlas', 'utf8'),
  idleMs = 250,
  reconnectTrials = 3,
  onRecord = () => {},
} = {}) {
  const summary = []
  for (const actorCount of actorsList) {
    const identities = await testIdentities(`p01/stream/${actorCount}/actor`, actorCount)
    const engine = await createInstrumentedEngine(wasm, domain)
    engine.call('reset')
    const pagesInitial = engine.memoryPages()
    let peakPages = pagesInitial
    let peakRss = process.memoryUsage().rss
    let peakHeap = process.memoryUsage().heapUsed
    let bytesSent = 0
    let packetsSigned = 0
    let logicalObjects = 0
    let eventsSeen = 0
    let lastEvents = []
    const mutationTimes = []
    let lastDeltaBytes = 0
    let lastSummaryBytes = 0
    const mutations = Math.max(16, actorCount * 4)

    for (let m = 0; m < mutations; m++) {
      const slot = m % actorCount
      const timestamp = String(1790000000000 + m)
      const x = ((m * 37 + slot * 11) % 14400) - 7200
      const z = ((m * 53 + slot * 7) % 14400) - 7200
      const yaw = ((m * 29) % 720) - 360
      const action = { Here: [x, z, yaw] }
      logicalObjects += 1
      const packet = await sign(identities[slot], domain, 'haven', timestamp, action)
      packetsSigned++
      const wirePayload = JSON.stringify([packet])
      const wireBytes = Buffer.byteLength(wirePayload)
      bytesSent += wireBytes
      const timed = engine.callTimed('merge', { events: [packet] })
      const rss = process.memoryUsage().rss
      const heap = process.memoryUsage().heapUsed
      peakRss = Math.max(peakRss, rss)
      peakHeap = Math.max(peakHeap, heap)
      peakPages = Math.max(peakPages, timed.memoryPages)
      mutationTimes.push(timed.timings.total_ms)
      const state = timed.result
      eventsSeen = state.events.length
      lastEvents = state.events
      lastSummaryBytes = state.events.reduce(
        (n, p) => n + fingerprintBytes(p).length,
        0,
      )
      lastDeltaBytes = Buffer.byteLength(JSON.stringify([packet]))
      logicalObjects += 2 // response object + events array wrapper
      onRecord({
        type: 'stream_mutation',
        actorCount,
        mutation: m,
        actorSlot: slot,
        mutation_ms: timed.timings.total_ms,
        wasm_run_ms: timed.timings.wasm_run_ms,
        packet_bytes: Buffer.byteLength(packet.m) + Buffer.byteLength(packet.s),
        wire_update_bytes: wireBytes,
        state_payload_bytes: timed.bytes.response_utf8,
        event_count: eventsSeen,
        visitor_count: Object.keys(state.view.visitors).length,
        summary_bytes: lastSummaryBytes,
        delta_bytes_warm: lastDeltaBytes,
        delta_bytes_cold: Buffer.byteLength(JSON.stringify(state.events)),
        wasm_memory_pages: timed.memoryPages,
        rss_bytes: rss,
        heap_used_bytes: heap,
        objects_allocated_logical: logicalObjects,
      })
    }

    // Idle window: no mutations are queued; measure bytes sent and engine calls.
    const idleStart = performance.now()
    const bytesBeforeIdle = bytesSent
    await new Promise((resolve) => setTimeout(resolve, idleMs))
    const idleElapsed = performance.now() - idleStart
    const idleBytes = bytesSent - bytesBeforeIdle
    onRecord({
      type: 'stream_idle',
      actorCount,
      idle_window_ms: idleElapsed,
      bytes_sent: idleBytes,
      engine_calls: 0,
    })

    // Reconnect simulation: new engine instance plus replay of stored events.
    const reconnectSamples = []
    for (let t = 0; t < reconnectTrials; t++) {
      const start = performance.now()
      const fresh = await createInstrumentedEngine(wasm, domain)
      const freshPages = fresh.memoryPages()
      const state = fresh.call('reset', { events: lastEvents })
      reconnectSamples.push({
        ms: performance.now() - start,
        pages: freshPages,
        events: state.events.length,
      })
    }

    const sorted = [...mutationTimes].sort((a, b) => a - b)
    const summaryRecord = {
      type: 'stream_summary',
      actorCount,
      mutations,
      total_packets_sent: packetsSigned,
      bytes_sent: bytesSent,
      bytes_sent_per_mutation: bytesSent / mutations,
      object_allocations_logical: logicalObjects,
      allocation_note:
        'logical harness objects counted; Node does not expose per-object profiler counts',
      heap_used_bytes_peak: peakHeap,
      peak_rss_bytes: peakRss,
      proc_max_rss_bytes: process.resourceUsage().maxRSS * 1024,
      memory_scope:
        'Node harness process only; excludes browser compositor/WebGL/GPU and Freenet node',
      wasm_memory_pages_initial: pagesInitial,
      wasm_memory_pages_peak: peakPages,
      event_count_final: eventsSeen,
      summary_bytes: lastSummaryBytes,
      delta_bytes_warm: lastDeltaBytes,
      delta_bytes_identical_peer: 0,
      delta_bytes_cold_peer: Buffer.byteLength(JSON.stringify(lastEvents)),
      idle_bytes_sent: idleBytes,
      idle_window_ms: idleElapsed,
      work_per_mutation_ms_mean: mutationTimes.reduce((a, b) => a + b, 0) / mutations,
      work_per_mutation_ms_p95: nearestRank(sorted, 0.95),
      reconnect_replay_ms_samples: reconnectSamples.map((s) => s.ms),
      reconnect_replay_ms_p95: nearestRank(
        reconnectSamples.map((s) => s.ms).sort((a, b) => a - b),
        0.95,
      ),
      reconnect_events: reconnectSamples[0]?.events,
      notes:
        'No live socket was opened; bytes are encoded signed packet/update payload sizes; summary is v1 16-byte fingerprint summary over latest events; delta is JSON of unknown packets; reconnect replays stored events into a new WASM engine instance.',
    }
    for (const sample of reconnectSamples) {
      onRecord({
        type: 'stream_reconnect',
        actorCount,
        trial_ms: sample.ms,
        wasm_memory_pages: sample.pages,
      })
    }
    onRecord(summaryRecord)
    summary.push(summaryRecord)
  }
  return summary
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outIndex = process.argv.indexOf('--out')
  const summaryIndex = process.argv.indexOf('--summary')
  const out = outIndex > 0 ? process.argv[outIndex + 1] : null
  const summaryPath = summaryIndex > 0 ? process.argv[summaryIndex + 1] : null
  const lines = []
  const summary = await runStreamTests({
    onRecord: (record) => lines.push(JSON.stringify(record)),
  })
  if (out) {
    fs.mkdirSync(out.replace(/\/[^/]+$/, '') || '.', { recursive: true })
    fs.writeFileSync(out, lines.join('\n') + '\n')
  } else {
    console.log(lines.join('\n'))
  }
  if (summaryPath) fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n')
  if (!summaryPath) console.error(JSON.stringify(summary, null, 2))
}
