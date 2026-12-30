import assert from 'node:assert/strict'
import test from 'node:test'
import { testIdentities } from '../fixtures/identity.ts'
import { PresenceBook } from '../../packages/world-client/src/sync/presence.ts'
import { verifyPacket } from '../../packages/world-client/src/sync/verify.ts'
import {
  MAX_REGIONAL_PACKET_BYTES,
  RegionalPresenceError,
  RegionalPresenceManager,
  applyRegionalSampleToBook,
  normalizeRegionalSeq,
  quantizeRegionalYaw,
  regionForPosition,
  regionForQuantized,
  regionKeyFor,
  regionalV1Domain,
  signRegionalHereSample,
} from '../../packages/world-client/src/sync/regionalPresence.ts'

const WORLD_ID = 'ab'.repeat(32)
const EPOCH = 7
const REALM = 'haven'
const DOMAIN = regionalV1Domain(WORLD_ID, EPOCH)
const BASE_TIME = 1_700_000_000_000

function makeTransport(overrides = {}) {
  const published = []
  const subscribeCalls = []
  const unsubscribeCalls = []
  const handlers = new Map()
  const transport = {
    published,
    subscribeCalls,
    unsubscribeCalls,
    handlers,
    publish(regionKey, packet) {
      if (overrides.publish) return overrides.publish(regionKey, packet)
      published.push({ regionKey, packet })
      return { ok: true }
    },
    subscribe(regionKey, handler) {
      subscribeCalls.push(regionKey)
      if (overrides.subscribe) return overrides.subscribe(regionKey, handler)
      let set = handlers.get(regionKey)
      if (!set) {
        set = new Set()
        handlers.set(regionKey, set)
      }
      set.add(handler)
      const unsub = () => {
        unsubscribeCalls.push(regionKey)
        const current = handlers.get(regionKey)
        if (current) current.delete(handler)
      }
      return unsub
    },
    deliver(regionKey, packet) {
      const set = handlers.get(regionKey)
      if (!set) return
      for (const handler of [...set]) handler(packet)
    },
  }
  return transport
}

function errorCode(code) {
  return (error) => error instanceof RegionalPresenceError && error.code === code
}

async function flushMicrotasks() {
  await new Promise((resolve) => setImmediate(resolve))
}

async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return predicate()
}

test('region keys are deterministic and handle negative canonical coordinates', () => {
  const origin = regionForPosition(WORLD_ID, EPOCH, REALM, 0, 0)
  assert.equal(origin.rx, 0)
  assert.equal(origin.rz, 0)
  assert.equal(origin.key, regionKeyFor(WORLD_ID, EPOCH, REALM, 0, 0))
  assert.equal(
    regionForPosition(WORLD_ID, EPOCH, REALM, 0, 0).key,
    origin.key,
  )

  const justWest = regionForPosition(WORLD_ID, EPOCH, REALM, -0.01, -0.01)
  assert.equal(justWest.x, -1)
  assert.equal(justWest.z, -1)
  assert.equal(justWest.rx, -1)
  assert.equal(justWest.rz, -1)
  assert.match(justWest.key, /\/-1,-1$/)

  assert.equal(regionForPosition(WORLD_ID, EPOCH, REALM, -1024, 0).rx, -1)
  assert.equal(regionForPosition(WORLD_ID, EPOCH, REALM, -1024.01, 0).rx, -2)
  assert.equal(regionForPosition(WORLD_ID, EPOCH, REALM, 1023.99, 0).rx, 0)
  assert.equal(regionForPosition(WORLD_ID, EPOCH, REALM, 1024, 0).rx, 1)

  const small = regionForPosition(WORLD_ID, EPOCH, REALM, 32, 0, 32)
  assert.equal(small.rx, 1)
  assert.equal(small.regionTiles, 32)
  assert.notEqual(small.key, regionForPosition(WORLD_ID, EPOCH, REALM, 32, 0).key)
  assert.notEqual(
    regionKeyFor(WORLD_ID, EPOCH, REALM, 0, 0),
    regionKeyFor(WORLD_ID, EPOCH, `${REALM}2`, 0, 0),
  )
  assert.notEqual(
    regionKeyFor(WORLD_ID, EPOCH, REALM, 0, 0),
    regionKeyFor(WORLD_ID, EPOCH + 1, REALM, 0, 0),
  )
  assert.notEqual(
    regionKeyFor(WORLD_ID, EPOCH, REALM, 0, 0),
    regionKeyFor('cd'.repeat(32), EPOCH, REALM, 0, 0),
  )

  assert.equal(
    regionForQuantized(WORLD_ID, EPOCH, REALM, 102_400, 0).key,
    regionForPosition(WORLD_ID, EPOCH, REALM, 1024, 0).key,
  )

  assert.throws(
    () => regionForPosition(WORLD_ID, EPOCH, REALM, 1_048_576, 0),
    errorCode('BAD_POSITION'),
  )
  assert.throws(
    () => regionForPosition(WORLD_ID, EPOCH, REALM, 0, Number.NaN),
    errorCode('BAD_POSITION'),
  )
  assert.throws(
    () => regionKeyFor(WORLD_ID, EPOCH, REALM, 0.5, 0),
    errorCode('BAD_REGION'),
  )
  assert.throws(
    () => regionForPosition(WORLD_ID, -1, REALM, 0, 0),
    errorCode('BAD_EPOCH'),
  )

  assert.equal(quantizeRegionalYaw(0), 0)
  assert.equal(quantizeRegionalYaw(-90), 270)
  assert.equal(quantizeRegionalYaw(360), 0)
  assert.equal(quantizeRegionalYaw(-360), 0)
  assert.throws(() => quantizeRegionalYaw(361), errorCode('BAD_YAW'))
  assert.throws(() => quantizeRegionalYaw(Number.POSITIVE_INFINITY), errorCode('BAD_YAW'))
})

test('signed regional Here samples use the v1 wire shape, domain and quantized bounds', async () => {
  const [alice] = await testIdentities('regional-presence/sign', 1)
  const seq = normalizeRegionalSeq(1_700_000_000_001)
  assert.equal(seq, '1700000000001')
  const signed = await signRegionalHereSample(alice, {
    domain: DOMAIN,
    realm: REALM,
    seq,
    x: 12.34,
    z: -6.78,
    yaw: 91,
  })
  assert.equal(DOMAIN, 'freeworld/v1/ws1-abababababababab-e7')
  assert.equal(signed.x, 1234)
  assert.equal(signed.z, -678)
  assert.equal(signed.yaw, 91)
  const body = JSON.parse(signed.packet.m)
  assert.deepEqual(body, [
    DOMAIN,
    alice.pk,
    REALM,
    seq,
    { Here: [1234, -678, 91] },
  ])
  const verified = await verifyPacket(signed.packet, { domain: DOMAIN })
  assert.equal(verified.version, 1)
  assert.equal(verified.presence, true)
  assert.equal(verified.author, alice.pk)
  assert.ok(Buffer.byteLength(signed.packet.m) <= MAX_REGIONAL_PACKET_BYTES)

  await assert.rejects(
    signRegionalHereSample(alice, {
      domain: 'freeworld/v1/ws1-abababababababab-e7',
      realm: REALM,
      seq,
      x: 2_000_000,
      z: 0,
      yaw: 0,
    }),
    errorCode('BAD_POSITION'),
  )
  await assert.rejects(
    signRegionalHereSample(alice, {
      domain: DOMAIN,
      realm: REALM,
      seq,
      x: 0,
      z: 0,
      yaw: 400,
    }),
    errorCode('BAD_YAW'),
  )
  await assert.rejects(
    signRegionalHereSample(alice, {
      domain: DOMAIN,
      realm: REALM,
      seq: 'not-a-seq',
      x: 0,
      z: 0,
      yaw: 0,
    }),
    errorCode('BAD_SEQ'),
  )
  await assert.rejects(
    signRegionalHereSample(alice, {
      domain: 'freeworld/v1/other',
      realm: REALM,
      seq,
      x: 0,
      z: 0,
      yaw: 0,
    }),
    errorCode('BAD_DOMAIN'),
  )
})

test('moving samples cap at 2 Hz, idle heartbeats stay in 5-8 s and per-frame updates do not write', async () => {
  const [alice] = await testIdentities('regional-presence/cadence', 1)
  let clock = BASE_TIME
  const transport = makeTransport()
  const published = []
  transport.publish = (regionKey, packet) => {
    published.push({ regionKey, packet, at: clock })
    return { ok: true }
  }
  const manager = new RegionalPresenceManager({
    identity: alice,
    worldId: WORLD_ID,
    epoch: EPOCH,
    realm: REALM,
    transport,
    now: () => clock,
    viewRadius: 0,
    maxRegions: 1,
  })

  await manager.update({ x: 0, z: 0, yaw: 0 })
  assert.equal(published.length, 1)
  assert.equal(manager.stats.published, 1)
  const first = published[0]
  assert.equal(first.regionKey, regionForPosition(WORLD_ID, EPOCH, REALM, 0, 0).key)

  // Simulate a 60 Hz caller moving for one second: no write per frame, <= 2 Hz.
  for (let i = 1; i <= 60; i++) {
    clock += 16
    await manager.update({ x: i * 0.1, z: 0, yaw: i })
  }
  assert.ok(published.length <= 3)
  for (let i = 1; i < published.length; i++) {
    assert.ok(published[i].at - published[i - 1].at >= 500)
  }

  // Let the last moving sample flush at the 500 ms boundary, then stop.
  clock += 500
  await manager.update({ x: 6, z: 0, yaw: 60 })
  const stopClock = clock
  const countAfterMove = published.length
  for (let t = 100; t < 5000; t += 100) {
    clock = stopClock + t
    await manager.update({ x: 6, z: 0, yaw: 60 })
  }
  assert.equal(published.length, countAfterMove)
  clock = stopClock + 5000
  await manager.tick()
  if (published.length === countAfterMove) {
    clock = stopClock + 6000
    await manager.tick()
  }
  assert.equal(published.length, countAfterMove + 1)
  assert.ok(published[countAfterMove].at - published[countAfterMove - 1].at >= 5000)
  assert.ok(published[countAfterMove].at - published[countAfterMove - 1].at <= 8000)
  const lastAt = published[countAfterMove].at
  // Next idle heartbeat is also in the 5-8 s range.
  const before = published.length
  clock = lastAt + 4999
  await manager.tick()
  assert.equal(published.length, before)
  clock = lastAt + 6000
  await manager.tick()
  assert.equal(published.length, before + 1)
  assert.equal(manager.stats.published, published.length)
})

test('interest subscriptions add immediately and unsubscribe only after the debounce hysteresis', async () => {
  const [alice] = await testIdentities('regional-presence/hysteresis', 1)
  let clock = BASE_TIME
  const transport = makeTransport()
  const manager = new RegionalPresenceManager({
    identity: alice,
    worldId: WORLD_ID,
    epoch: EPOCH,
    realm: REALM,
    transport,
    now: () => clock,
    viewRadius: 0,
    maxRegions: 2,
    unsubscribeDebounceMs: 1000,
    maxInflight: 4,
  })
  const region0 = regionForPosition(WORLD_ID, EPOCH, REALM, 0, 0).key
  const region1 = regionForPosition(WORLD_ID, EPOCH, REALM, 1500, 0).key
  assert.notEqual(region0, region1)

  await manager.update({ x: 0, z: 0, yaw: 0 })
  assert.deepEqual(manager.activeRegions(), [region0])
  assert.equal(transport.subscribeCalls.length, 1)

  clock += 100
  await manager.update({ x: 1500, z: 0, yaw: 0 })
  assert.deepEqual(manager.activeRegions().sort(), [region0, region1].sort())
  assert.equal(transport.unsubscribeCalls.length, 0)

  // Return before the debounce expires: the old region never unsubscribed.
  clock += 500
  await manager.update({ x: 0, z: 0, yaw: 0 })
  assert.equal(transport.unsubscribeCalls.length, 0)
  assert.deepEqual(manager.activeRegions().sort(), [region0, region1].sort())

  clock += 990
  await manager.tick()
  assert.equal(transport.unsubscribeCalls.length, 0)
  clock += 20
  await manager.tick()
  assert.deepEqual(transport.unsubscribeCalls, [region1])
  assert.deepEqual(manager.activeRegions(), [region0])
})

test('interest queue prioritizes the player region, bounds inflight/queued work and retries with backoff', async () => {
  const [alice] = await testIdentities('regional-presence/backpressure', 1)
  let clock = BASE_TIME
  const resolvers = new Map()
  const unsubscribed = []
  const subscribeCalls = []
  const transport = {
    publish() {
      return { ok: true }
    },
    subscribe(regionKey, _handler) {
      subscribeCalls.push(regionKey)
      return new Promise((resolve) => {
        resolvers.set(regionKey, resolve)
      })
    },
  }
  const player = regionForPosition(WORLD_ID, EPOCH, REALM, 100, 100)
  const manager = new RegionalPresenceManager({
    identity: alice,
    worldId: WORLD_ID,
    epoch: EPOCH,
    realm: REALM,
    transport,
    now: () => clock,
    viewRadius: 1,
    maxRegions: 9,
    maxInflight: 1,
    maxQueuedOps: 4,
  })
  await manager.update({ x: 100, z: 100, yaw: 0 })
  assert.equal(manager.interestInflight, 1)
  assert.equal(manager.pendingOps.size, 3)
  assert.ok(manager.pendingOps.size <= 4)
  assert.ok(manager.stats.droppedJobs >= 1)
  assert.equal(subscribeCalls.length, 1)
  assert.equal(subscribeCalls[0], player.key)

  resolvers.get(player.key)(() => unsubscribed.push(player.key))
  await flushMicrotasks()
  assert.deepEqual(manager.activeRegions(), [player.key])
  assert.equal(manager.interestInflight, 1)
  assert.equal(subscribeCalls.length, 2)
  const secondRegion = subscribeCalls[1]
  assert.notEqual(secondRegion, player.key)
  assert.ok(manager.queuedOps().every((entry) => entry.startsWith('subscribe:')))

  manager.close()
  assert.deepEqual(unsubscribed, [player.key])

  // A failing subscribe is retried only after exponential backoff.
  let retryClock = BASE_TIME
  const retryCalls = []
  let failFirst = true
  const retryTransport = {
    publish() {
      return { ok: true }
    },
    subscribe(regionKey, _handler) {
      retryCalls.push({ regionKey, at: retryClock })
      if (failFirst) {
        failFirst = false
        throw new Error('temporary')
      }
      return () => {}
    },
  }
  const retryManager = new RegionalPresenceManager({
    identity: alice,
    worldId: WORLD_ID,
    epoch: EPOCH,
    realm: REALM,
    transport: retryTransport,
    now: () => retryClock,
    viewRadius: 0,
    maxRegions: 1,
    maxInflight: 1,
    retryBaseMs: 100,
    retryMaxMs: 250,
  })
  await retryManager.update({ x: 0, z: 0, yaw: 0 })
  assert.equal(retryCalls.length, 1)
  assert.equal(retryManager.activeRegions().length, 0)
  assert.equal(retryManager.stats.interestFailures, 1)
  retryClock += 50
  await retryManager.tick()
  assert.equal(retryCalls.length, 1)
  retryClock += 50
  await retryManager.tick()
  assert.equal(retryCalls.length, 2)
  assert.equal(retryCalls[1].at, BASE_TIME + 100)
  assert.equal(retryManager.activeRegions().length, 1)
  retryManager.close()

  // Publish failure retries the same signed sample after backoff.
  let pubClock = BASE_TIME
  const pubCalls = []
  let failPublish = true
  const pubTransport = {
    publish(regionKey, packet) {
      pubCalls.push({ regionKey, packet, at: pubClock })
      if (failPublish) {
        failPublish = false
        throw new Error('offline')
      }
      return { ok: true }
    },
    subscribe() {
      return () => {}
    },
  }
  const pubManager = new RegionalPresenceManager({
    identity: alice,
    worldId: WORLD_ID,
    epoch: EPOCH,
    realm: REALM,
    transport: pubTransport,
    now: () => pubClock,
    viewRadius: 0,
    maxRegions: 1,
    retryBaseMs: 200,
    retryMaxMs: 1000,
  })
  await pubManager.update({ x: 0, z: 0, yaw: 0 })
  assert.equal(pubCalls.length, 1)
  assert.equal(pubManager.stats.published, 0)
  assert.equal(pubManager.publishRetry.attempts, 1)
  assert.equal(pubManager.publishRetry.nextAt, BASE_TIME + 200)
  pubClock += 100
  await pubManager.tick()
  assert.equal(pubCalls.length, 1)
  pubClock += 100
  await pubManager.tick()
  assert.equal(pubCalls.length, 2)
  assert.equal(pubCalls[1].packet.m, pubCalls[0].packet.m)
  assert.equal(pubManager.stats.published, 1)
  assert.equal(pubManager.publishRetry, null)
  pubManager.close()
})

test('regional samples dedup, ignore self, hand off regions and reject malformed/wrong-region/oversize packets', async () => {
  const [alice, bob, carol] = await testIdentities('regional-presence/receive', 3)
  let clock = BASE_TIME
  const transport = makeTransport()
  const manager = new RegionalPresenceManager({
    identity: alice,
    worldId: WORLD_ID,
    epoch: EPOCH,
    realm: REALM,
    transport,
    now: () => clock,
    viewRadius: 1,
    maxRegions: 9,
    maxPerRegion: 8,
  })
  // Center near a boundary so region A and neighbor B are both subscribed.
  await manager.update({ x: 1000, z: 100, yaw: 0 })
  const regionA = regionForPosition(WORLD_ID, EPOCH, REALM, 10, 10).key
  const regionB = regionForPosition(WORLD_ID, EPOCH, REALM, 1100, 10).key
  assert.ok(manager.maintained.has(regionA))
  assert.ok(manager.maintained.has(regionB))
  assert.notEqual(regionA, regionB)

  const seq1 = 1_700_000_000_001
  const seq2 = 1_700_000_000_002
  const sampleA = await signRegionalHereSample(bob, {
    domain: DOMAIN,
    realm: REALM,
    seq: seq1,
    x: 10,
    z: 10,
    yaw: 45,
  })
  const sampleB = await signRegionalHereSample(bob, {
    domain: DOMAIN,
    realm: REALM,
    seq: seq2,
    x: 1100,
    z: 10,
    yaw: 90,
  })

  const frozenA = Object.freeze({ ...sampleA.packet })
  const accepted = await manager.receive(regionA, frozenA, clock + 100)
  assert.equal(accepted.accepted, true)
  assert.equal(accepted.sample.author, bob.pk)
  assert.equal(accepted.sample.x, 1000)
  assert.equal(accepted.sample.z, 1000)
  assert.equal(accepted.sample.receivedAt, clock + 100)

  const duplicate = await manager.receive(regionA, sampleA.packet, clock + 200)
  assert.deepEqual(duplicate, { accepted: false, reason: 'DUPLICATE' })
  assert.equal(manager.stats.duplicate, 1)

  // Self samples are ignored and never stored.
  const self = await signRegionalHereSample(alice, {
    domain: DOMAIN,
    realm: REALM,
    seq: seq1,
    x: 10,
    z: 10,
    yaw: 0,
  })
  const selfResult = await manager.receive(regionA, self.packet, clock + 200)
  assert.deepEqual(selfResult, { accepted: false, reason: 'SELF' })
  assert.equal(manager.stats.selfIgnored, 1)
  assert.equal(manager.visibleSamples({ now: clock + 200 }).length, 1)

  // Newer sequence in the neighbor region is a valid handoff.
  const handedOff = await manager.receive(regionB, sampleB.packet, clock + 300)
  assert.equal(handedOff.accepted, true)
  assert.equal(manager.stats.handoffs, 1)
  const afterHandoff = manager.visibleSamples({ now: clock + 300 })
  assert.equal(afterHandoff.length, 1)
  assert.equal(afterHandoff[0].regionKey, regionB)
  assert.equal(afterHandoff[0].seq, normalizeRegionalSeq(seq2))

  // Old sequence replayed from the old region is stale; crossing coords into
  // the wrong region handler is rejected before dedup.
  const stale = await manager.receive(regionA, sampleA.packet, clock + 400)
  assert.deepEqual(stale, { accepted: false, reason: 'STALE' })
  const wrongRegion = await manager.receive(regionB, sampleA.packet, clock + 400)
  assert.deepEqual(wrongRegion, { accepted: false, reason: 'WRONG_REGION' })
  assert.equal(manager.stats.wrongRegion, 1)

  // Handler delivery uses the same validation path.
  const carolSample = await signRegionalHereSample(carol, {
    domain: DOMAIN,
    realm: REALM,
    seq: seq1,
    x: 20,
    z: 20,
    yaw: 180,
  })
  transport.deliver(regionA, carolSample.packet)
  assert.equal(
    await waitFor(() =>
      manager
        .visibleSamples({ now: clock + 500 })
        .some((entry) => entry.author === carol.pk),
    ),
    true,
  )

  // Malformed, tampered, wrong-domain/realm, and oversize inputs are rejected.
  const malformed = await manager.receive(regionA, { m: '{', s: '0'.repeat(128) })
  assert.equal(malformed.accepted, false)
  const missing = await manager.receive(regionA, null)
  assert.deepEqual(missing, { accepted: false, reason: 'INVALID_ENVELOPE' })
  const tampered = await manager.receive(regionA, {
    ...sampleA.packet,
    s: '0'.repeat(128),
  })
  assert.equal(tampered.accepted, false)
  assert.equal(tampered.reason, 'BAD_SIGNATURE')
  const oversize = await manager.receive(regionA, {
    m: 'x'.repeat(MAX_REGIONAL_PACKET_BYTES + 1),
    s: 'a'.repeat(128),
  })
  assert.deepEqual(oversize, { accepted: false, reason: 'TOO_LARGE' })
  const foreignDomain = await signRegionalHereSample(carol, {
    domain: regionalV1Domain('cd'.repeat(32), EPOCH),
    realm: REALM,
    seq: seq2,
    x: 20,
    z: 20,
    yaw: 0,
  })
  const badDomain = await manager.receive(regionA, foreignDomain.packet)
  assert.deepEqual(badDomain, { accepted: false, reason: 'BAD_DOMAIN' })
  const wrongRealm = await signRegionalHereSample(carol, {
    domain: DOMAIN,
    realm: 'other',
    seq: seq2,
    x: 20,
    z: 20,
    yaw: 0,
  })
  const badRealm = await manager.receive(regionA, wrongRealm.packet)
  assert.deepEqual(badRealm, { accepted: false, reason: 'WRONG_REALM' })

  // Received samples are copies; mutating them does not alter stored state.
  const view = manager.visibleSamples({ now: clock + 500 })
  const before = view.find((entry) => entry.author === bob.pk).x
  view.find((entry) => entry.author === bob.pk).x = 999999
  const viewAgain = manager.visibleSamples({ now: clock + 500 })
  assert.equal(viewAgain.find((entry) => entry.author === bob.pk).x, before)
  assert.equal(JSON.parse(frozenA.m)[4].Here[0], 1000)
  manager.close()
})

test('per-region overflow is deterministically bounded and expiry is a UI-only local hint', async () => {
  const [receiver, ...actors] = await testIdentities('regional-presence/overflow', 6)
  const sorted = [...actors].sort((a, b) => (a.pk < b.pk ? -1 : a.pk > b.pk ? 1 : 0))
  const [a, b, c, d, e] = sorted
  let clock = BASE_TIME
  const make = () =>
    new RegionalPresenceManager({
      identity: receiver,
      worldId: WORLD_ID,
      epoch: EPOCH,
      realm: REALM,
      transport: makeTransport(),
      now: () => clock,
      viewRadius: 0,
      maxRegions: 1,
      maxPerRegion: 3,
    })
  const region = regionForPosition(WORLD_ID, EPOCH, REALM, 0, 0).key
  const packets = new Map()
  for (const actor of [a, b, c, d, e]) {
    const signed = await signRegionalHereSample(actor, {
      domain: DOMAIN,
      realm: REALM,
      seq: 1_700_000_000_001,
      x: 1,
      z: 1,
      yaw: 0,
    })
    packets.set(actor.pk, signed.packet)
  }

  const m1 = make()
  await m1.update({ x: 0, z: 0, yaw: 0 })
  for (const actor of [d, c, b]) {
    assert.equal((await m1.receive(region, packets.get(actor.pk), clock)).accepted, true)
  }
  const full = await m1.receive(region, packets.get(e.pk), clock)
  assert.deepEqual(full, { accepted: false, reason: 'REGION_FULL' })
  assert.equal(m1.stats.overflowRejected, 1)
  assert.equal(m1.visibleSamples({ now: clock }).length, 3)
  const admitted = await m1.receive(region, packets.get(a.pk), clock)
  assert.equal(admitted.accepted, true)
  assert.equal(m1.stats.evicted, 1)
  assert.deepEqual(
    m1.visibleSamples({ now: clock }).map((entry) => entry.author),
    [a.pk, b.pk, c.pk],
  )

  // Same final set regardless of insertion order.
  const m2 = make()
  await m2.update({ x: 0, z: 0, yaw: 0 })
  for (const actor of [e, a, d, c, b]) {
    await m2.receive(region, packets.get(actor.pk), clock)
  }
  assert.deepEqual(
    m2.visibleSamples({ now: clock }).map((entry) => entry.author),
    [a.pk, b.pk, c.pk],
  )

  // Expiry at >15 s is a local display hint; stale rows can still be inspected/pruned.
  const expiry = make()
  await expiry.update({ x: 0, z: 0, yaw: 0 })
  const receivedAt = 10_000
  const received = await expiry.receive(region, packets.get(a.pk), receivedAt)
  assert.equal(received.accepted, true)
  assert.equal(expiry.visibleSamples({ now: receivedAt + 15_000 }).length, 1)
  assert.equal(expiry.visibleSamples({ now: receivedAt + 15_001 }).length, 0)
  assert.equal(
    expiry.visibleSamples({ now: receivedAt + 15_001, includeStale: true }).length,
    1,
  )
  assert.equal(expiry.pruneExpired(receivedAt + 15_001), 1)
  assert.equal(expiry.visibleSamples({ now: receivedAt + 15_001, includeStale: true }).length, 0)
  assert.equal(expiry.stats.expired, 1)
  m1.close()
  m2.close()
  expiry.close()
})

test('regional presence is UI-only and does not mutate the existing presence book or durable inputs', async () => {
  const [alice, bob] = await testIdentities('regional-presence/ui-only', 2)
  let clock = BASE_TIME
  const transport = makeTransport()
  const manager = new RegionalPresenceManager({
    identity: alice,
    worldId: WORLD_ID,
    epoch: EPOCH,
    realm: REALM,
    transport,
    now: () => clock,
    viewRadius: 0,
    maxRegions: 1,
  })
  const position = Object.freeze({ x: 4, z: -3, yaw: 12 })
  await manager.update(position)
  const region = regionForPosition(WORLD_ID, EPOCH, REALM, 4, -3).key
  const signed = await signRegionalHereSample(bob, {
    domain: DOMAIN,
    realm: REALM,
    seq: 1_700_000_000_001,
    x: 4,
    z: -3,
    yaw: 12,
  })
  const book = new PresenceBook({ now: () => clock })
  const result = await manager.receive(region, signed.packet, clock)
  assert.equal(result.accepted, true)
  // Receiving regional presence never touches the existing durable presence book.
  assert.equal(book.entries.size, 0)
  assert.equal(book.stats.accepted, 0)
  // The explicit optional integration helper is the only bridge.
  const applied = applyRegionalSampleToBook(book, result.sample, {
    fresh: true,
    now: clock,
  })
  assert.equal(applied.accepted, true)
  assert.equal(book.entries.size, 1)
  const entry = book.entries.get(bob.pk)
  assert.equal(entry.x, 400)
  assert.equal(entry.z, -300)
  assert.equal(entry.facing, 12)
  assert.equal(entry.realm, REALM)
  // Input position and packet bodies were not mutated.
  assert.deepEqual(position, { x: 4, z: -3, yaw: 12 })
  assert.equal(JSON.parse(signed.packet.m)[4].Here[0], 400)
  manager.close()
})
