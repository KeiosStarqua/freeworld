import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BACKOFF_MAX_MS,
  BACKOFF_MIN_MS,
  BatchSender,
  InFlightLimiter,
  JitterBackoff,
  Reconciler,
  packetCost,
  planBatches,
} from '../../packages/freenet-client/src/batch.ts'

function packet(i) {
  return {
    m: '["freeworld/v1/weak/x","' + 'a'.repeat(64) + '","haven","root",{"Name":"B' + i + '"}]',
    s: String(i).padStart(128, '0'),
  }
}

test('planBatches respects encoded byte and per-packet cost limits', () => {
  const packets = Array.from({ length: 10 }, (_, i) => packet(i))
  const single = packetCost(packets[0])
  const batches = planBatches(packets, {
    maxBytes: 1_000_000,
    maxCost: single * 2.5,
  })
  assert.ok(batches.length >= 5)
  for (const b of batches) {
    assert.ok(b.cost <= single * 2.5)
    assert.equal(
      b.cost,
      b.packets.reduce((n, p) => n + packetCost(p), 0),
    )
  }
  assert.equal(batches.flatMap((b) => b.packets).length, 10)
})

test('jittered backoff stays between 0.5s and 30s for injected jitter', () => {
  const low = new JitterBackoff({ jitter: () => 0 })
  const high = new JitterBackoff({ jitter: () => 1 })
  const mid = new JitterBackoff({ jitter: () => 0.5 })
  for (let attempt = 0; attempt < 20; attempt++) {
    for (const b of [low, high, mid]) {
      const d = b.delayMs(attempt)
      assert.ok(d >= BACKOFF_MIN_MS && d <= BACKOFF_MAX_MS, `attempt ${attempt}: ${d}`)
    }
  }
  assert.ok(high.delayMs(3) > low.delayMs(3))
  assert.equal(high.delayMs(50), BACKOFF_MAX_MS)
  assert.equal(low.delayMs(0), BACKOFF_MIN_MS)
})

test('in-flight batches are capped at two and invalid batches split to isolate bad records', async () => {
  const packets = Array.from({ length: 5 }, (_, i) => packet(i))
  const bad = packets[2]
  let concurrent = 0
  let peak = 0
  const sent = []
  const sender = new BatchSender({
    maxInFlight: 2,
    maxBytes: 1_000_000,
    send: async (batch) => {
      concurrent++
      peak = Math.max(peak, concurrent)
      await new Promise((r) => setTimeout(r, 5))
      concurrent--
      if (batch.some((p) => p.m === bad.m)) {
        const error = Error('invalid batch')
        error.code = 'INVALID_BATCH'
        error.invalidBatch = true
        throw error
      }
      sent.push(...batch)
    },
  })
  const results = await sender.sendAll(packets)
  assert.ok(peak <= 2, `peak concurrency ${peak}`)
  assert.equal(results.filter((r) => r.status === 'sent').length, 4)
  assert.equal(results.filter((r) => r.status === 'quarantined').length, 1)
  assert.equal(results.find((r) => r.status === 'quarantined').packet.m, bad.m)
  assert.equal(sent.length, 4)
  assert.ok(sender.stats.splits >= 2)
})

test('limiter bounds concurrency and reconciler supports reconnect/focus/health triggers with GET rate limit', async () => {
  const limiter = new InFlightLimiter(2)
  let active = 0
  let peak = 0
  const jobs = Array.from({ length: 6 }, async () => {
    await limiter.acquire()
    active++
    peak = Math.max(peak, active)
    await new Promise((r) => setTimeout(r, 5))
    active--
    limiter.release()
  })
  await Promise.all(jobs)
  assert.ok(peak <= 2)

  let clock = 0
  let reads = 0
  const triggers = []
  const reconciler = new Reconciler({
    now: () => clock,
    minIntervalMs: 5000,
    readState: async () => {
      reads++
      return [packet(1)]
    },
    onPackets: async (_packets, meta) => triggers.push(meta.trigger),
  })
  await reconciler.reconcile('reconnect')
  await reconciler.reconcile('focus') // within min interval -> skipped full GET
  clock += 5001
  await reconciler.reconcile('health')
  clock += 5001
  await reconciler.reconcile('focus')
  clock += 5001
  await reconciler.reconcile('health')
  assert.equal(reads, 4)
  assert.equal(reconciler.stats.skipped, 1)
  assert.deepEqual(triggers, ['reconnect', 'health', 'focus', 'health'])
  assert.ok(reconciler.stats.bytesRead > 0)
})
