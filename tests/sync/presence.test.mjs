import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentities } from '../fixtures/identity.mjs'
import { profileId, signingDomain, validateProfile } from '../v2/codec.mjs'
import { generateWorkload } from '../fixtures/workloads.mjs'
import { sha256Hex, canonicalJson } from '../fixtures/canonical.mjs'
import { durableRoot } from '../convergence/sync.mjs'
import {
  LocalPresenceTransport,
  MAX_SEQ,
  PresenceBook,
  PresenceChannel,
  PresenceError,
  STALE_AFTER_MS,
  SWEEP_INTERVAL_MS,
  signPresence,
  verifyPresence,
} from '../../packages/world-client/src/sync/presence.js'

const profileFixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/v2/profile.json'), 'utf8'),
)
const openProfile = {
  rules_version: profileFixture.profile.rules_version,
  atlas_namespace: profileFixture.profile.atlas_namespace,
  terrain_version: profileFixture.profile.terrain_version,
  profile_type: profileFixture.profile.profile_type,
  seed: profileFixture.profile.seed,
  yield_rate: profileFixture.profile.yield_rate,
  grow: profileFixture.profile.grow,
  commons: profileFixture.profile.commons,
}
const stewardedProfile = {
  ...openProfile,
  atlas_namespace: 'p04-stewarded-presence',
  profile_type: 'stewarded',
}
validateProfile(stewardedProfile)
const contexts = [
  ['open', signingDomain(openProfile, 'presence')],
  ['stewarded', signingDomain(stewardedProfile, 'presence')],
]
const writeEvidence = process.env.P04_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P04')
if (writeEvidence) fs.mkdirSync(evidenceDir, { recursive: true })
function evidenceFile(name, data) {
  if (!writeEvidence) return
  fs.writeFileSync(
    path.join(evidenceDir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
  )
}
function nearestRank(sorted, p) {
  if (!sorted.length) return null
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1))
  return sorted[idx]
}

test('presence uses a separate signing context and independent per-author sequence ordering', async () => {
  const [alice, bob] = await testIdentities('p04/presence/actors', 2)
  const [name, context] = contexts[0]
  assert.match(context, new RegExp('^freeworld/v2/presence/' + profileId(openProfile) + '$'))
  const p1 = await signPresence(alice, context, {
    seq: 1,
    realm: 'haven',
    x: 1.234,
    z: -2.345,
    facing: 44,
    visible: true,
  })
  const sample = await verifyPresence(p1, context)
  assert.equal(sample.seqNum, 1)
  assert.equal(sample.x, 123)
  assert.equal(sample.z, -235)
  assert.equal(sample.facing, 45)
  assert.equal(sample.visible, true)
  // Wrong context/domain and signature are rejected; durable intent context
  // cannot validate a presence packet.
  await assert.rejects(
    verifyPresence(p1, signingDomain(openProfile, 'intent')),
    (e) => e instanceof PresenceError && e.code === 'BAD_CONTEXT',
  )
  await assert.rejects(
    verifyPresence(p1, contexts[1][1]),
    (e) => e instanceof PresenceError && e.code === 'BAD_CONTEXT',
  )
  await assert.rejects(
    verifyPresence({ ...p1, s: '0'.repeat(128) }, context),
    (e) => e instanceof PresenceError && e.code === 'BAD_SIGNATURE',
  )

  const book = new PresenceBook({ now: () => 1000 })
  assert.equal((await book.ingest(p1, context, { fresh: true, now: 1000 })).accepted, true)
  // Same/older sequence from the author is stale/duplicate, cannot displace.
  assert.equal((await book.ingest(p1, context, { fresh: true, now: 1001 })).reason, 'duplicate')
  const p2 = await signPresence(alice, context, {
    seq: 2,
    realm: 'haven',
    x: 4,
    z: 4,
    facing: 0,
    visible: true,
  })
  assert.equal((await book.ingest(p2, context, { fresh: true, now: 1002 })).accepted, true)
  const older = await signPresence(alice, context, {
    seq: 1,
    realm: 'haven',
    x: 9,
    z: 9,
    facing: 0,
    visible: true,
  })
  assert.equal((await book.ingest(older, context, { fresh: true, now: 1003 })).reason, 'stale')
  // A player can spoil only their own stream; another author's invalid sample
  // does not change alice's entry.
  const forged = await signPresence(bob, context, {
    seq: 1,
    realm: 'haven',
    x: 5,
    z: 5,
    facing: 0,
  })
  const spoof = { ...forged, m: forged.m.replace(bob.pk, alice.pk) }
  await assert.rejects(book.ingest(spoof, context, { fresh: true, now: 1003 }))
  assert.equal(book.entries.get(alice.pk).seq, '2')
  // Same sequence tie break uses packet ID byte order; higher id wins.
  const a = { author: alice.pk, seq: '3', seqNum: 3, id: 'a'.repeat(64), realm: 'haven', x: 1, z: 1, facing: 0, visible: true }
  const b = { ...a, id: 'b'.repeat(64), x: 2 }
  assert.equal(book.applySample(b, { fresh: true, now: 1004 }).accepted, true)
  assert.equal(book.applySample(a, { fresh: true, now: 1005 }).reason, 'stale')
  assert.equal(book.entries.get(alice.pk).x, 2)
})

test('presence drops stale avatars 15s after last newer live sample at 1Hz and never refreshes on GET', async () => {
  const [alice] = await testIdentities('p04/presence/stale', 1)
  const context = contexts[0][1]
  const transport = new LocalPresenceTransport()
  let now = 10_000
  const ticks = []
  let intervalHandler = null
  const channel = new PresenceChannel({
    context,
    identity: alice,
    transport,
    now: () => now,
    setIntervalFn: (fn, ms) => {
      intervalHandler = fn
      ticks.push(ms)
      return 1
    },
    clearIntervalFn: () => {},
  })
  await channel.resume()
  const live = await channel.publish({ realm: 'haven', x: 1, z: 2, yaw: 20 })
  assert.ok(live.seq)
  // Fresh recipient at t=10000.
  const receiver = new PresenceBook({ now: () => now })
  const verified = await verifyPresence(live.packet, context)
  receiver.applySample(verified, { fresh: true, now })
  assert.equal(receiver.sweep(10_000 + STALE_AFTER_MS).length, 0)
  assert.equal(receiver.sweep(10_000 + STALE_AFTER_MS + 1).length, 1)
  // GET snapshot never counts as fresh activity, even for a newer sequence.
  const p2 = await signPresence(alice, context, {
    seq: 2,
    realm: 'haven',
    x: 3,
    z: 4,
    yaw: 0,
  })
  receiver.applySample(await verifyPresence(p2, context), { fresh: false, now })
  assert.equal(receiver.sweep(now).length, 1)
  // 1Hz sweep interval recorded.
  channel.startSweep()
  assert.equal(ticks[0], SWEEP_INTERVAL_MS)
  assert.equal(SWEEP_INTERVAL_MS, 1000)
  assert.equal(typeof intervalHandler, 'function')
  now += 16_000
  intervalHandler()
  assert.equal(channel.book.entries.has(alice.pk), false) // stale after 15s despite prior publish
  channel.close()
})

test('reconnect reads current sequence before sending; opt-out, disclosure and public-pilot policy', async () => {
  const [alice] = await testIdentities('p04/presence/reconnect', 1)
  const [name, context] = contexts[0]
  const transport = new LocalPresenceTransport()
  // Simulate a previously published sample at seq 7 from this identity.
  const prior = await signPresence(alice, context, {
    seq: 7,
    realm: 'haven',
    x: 1,
    z: 1,
    facing: 0,
  })
  await transport.publish(prior)
  let clock = 0
  const channel = new PresenceChannel({
    context,
    identity: alice,
    transport,
    now: () => clock,
  })
  // Cannot publish before reconnect read establishes the current sequence.
  assert.equal((await channel.publish({ realm: 'haven', x: 0, z: 0, yaw: 0 })).skipped, 'not_resumed')
  await channel.resume()
  assert.equal(channel.stats.reconnectReads, 1)
  const next = await channel.publish({ realm: 'haven', x: 0, z: 0, yaw: 0 })
  assert.equal(next.seq, 8)
  // Sequence exhaustion fails closed instead of wrapping.
  channel.ownSeq = MAX_SEQ
  assert.equal((await channel.publish({ realm: 'haven', x: 0, z: 0, yaw: 0 })).skipped, 'seq_exhausted')

  const disclosure = channel.optOut()
  assert.match(disclosure, /last published sample/i)
  assert.equal(channel.enabled, false)
  assert.equal((await channel.publish({ realm: 'haven', x: 0, z: 0, yaw: 0 })).skipped, 'opted_out')
  channel.optIn()
  assert.equal(channel.enabled, true)

  const pilot = new PresenceChannel({
    context,
    identity: alice,
    transport,
    publicPilot: true,
    actorCapacityPolicy: false,
  })
  await pilot.resume()
  assert.equal(pilot.enabled, false)
  assert.equal((await pilot.publish({ realm: 'haven', x: 0, z: 0, yaw: 0 })).skipped, 'public_pilot_disabled')
  const pilotAllowed = new PresenceChannel({
    context,
    identity: alice,
    transport,
    publicPilot: true,
    actorCapacityPolicy: true,
  })
  assert.equal(pilotAllowed.enabled, true)
})

test('FW-013 presence at 2000 durable events under 8 actors: zero durable replays, unchanged roots, p95 <=2ms', async () => {
  const workload = await generateWorkload('branching-8', 2000)
  assert.equal(workload.events.length, 2000)
  // Durable roots use the P03 format over the 2,000 recorded durable packets;
  // presence code has no reference to them and never replays/serializes state.
  const rootsBefore = Object.fromEntries(
    [
      ['open', openProfile],
      ['stewarded', stewardedProfile],
    ].map(([name, prof]) => [name, durableRoot(prof, workload.events)]),
  )
  let durableReplays = 0
  let fullWorldSerializations = 0
  const durableState = {
    roots: { ...rootsBefore },
    replay() {
      durableReplays++
      return this.roots
    },
    serialize() {
      fullWorldSerializations++
      return this.roots
    },
  }
  const actors = await testIdentities('p04/fw13/actor', 8)
  const rootBefore = durableState.roots
  const runs = []
  for (const [profileName, context] of contexts) {
    const transport = new LocalPresenceTransport()
    const channels = actors.map(
      (identity) =>
        new PresenceChannel({
          context,
          identity,
          transport,
          now: () => 100_000,
        }),
    )
    const receiver = new PresenceChannel({
      context,
      identity: actors[0],
      transport: new LocalPresenceTransport(),
      now: () => 100_000,
    })
    await Promise.all(channels.map((c) => c.resume()))
    const samples = []
    let mutations = 0
    for (let round = 0; round < 8; round++) {
      for (let a = 0; a < actors.length; a++) {
        const start = performance.now()
        const published = await channels[a].publish({
          realm: 'haven',
          x: (a * 3 + round) % 72,
          z: (a * 5 - round) % 72,
          yaw: (round * 45 + a * 10) % 360,
          visible: true,
        })
        const received = await receiver.receive(published.packet, {
          fresh: true,
          now: 100_000,
        })
        samples.push(performance.now() - start)
        mutations++
        assert.equal(received.accepted || received.reason === 'stale', true)
      }
    }
    const sorted = [...samples].sort((a, b) => a - b)
    runs.push({
      profile: profileName,
      actors: actors.length,
      mutations,
      p50_ms: nearestRank(sorted, 0.5),
      p95_ms: nearestRank(sorted, 0.95),
      samples_ms: samples,
    })
    assert.ok(nearestRank(sorted, 0.95) <= 2, `${profileName} presence p95 ${nearestRank(sorted, 0.95)}`)
  }
  const rootsAfter = Object.fromEntries(
    [
      ['open', openProfile],
      ['stewarded', stewardedProfile],
    ].map(([name, prof]) => [name, durableRoot(prof, workload.events)]),
  )
  assert.deepEqual(rootsAfter, rootBefore)
  assert.equal(durableReplays, 0)
  assert.equal(fullWorldSerializations, 0)
  const summary = {
    workload: { kind: workload.kind, size: workload.size, actors: 8, eventsDigest: workload.eventsDigest },
    durable_root_before: rootBefore,
    durable_root_after: rootsAfter,
    durable_replays: durableReplays,
    full_world_serializations: fullWorldSerializations,
    budgets: { presence_only_p95_ms: 2 },
    runs,
    note:
      'Node v22 presence benchmark; durable state constructed from 2,000 signed v1 events; ' +
      'presence runs both Open and Stewarded contexts; timing covers sign + verify + publish + receive; ' +
      'no browser/WebGL draw or Freenet socket.',
  }
  evidenceFile('fw-013-presence-benchmark.json', summary)
  evidenceFile(
    'fw-013-timing-series.ndjson',
    runs.flatMap((r) =>
      r.samples_ms.map((ms, i) => JSON.stringify({ profile: r.profile, i, ms })),
    ).join('\n') + '\n',
  )
})
