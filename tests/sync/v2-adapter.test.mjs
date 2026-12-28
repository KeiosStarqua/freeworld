import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentity } from '../fixtures/identity.mjs'
import {
  encodeIntent, intentDomain, makeIntent, profileId, signIntent, validateProfile,
} from '../v2/codec.mjs'
import {
  computeDelta, deltaPackets, encodeSummary, mergePacketSets,
} from '../convergence/sync.mjs'
import {
  V2SyncUnavailableError,
  createV1SyncAdapter,
  createV2SyncAdapter,
} from '../../packages/world-client/src/sync/v2-adapter.js'

const fixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/v2/profile.json'), 'utf8'),
)
const profile = {
  rules_version: fixture.profile.rules_version,
  atlas_namespace: fixture.profile.atlas_namespace,
  terrain_version: fixture.profile.terrain_version,
  profile_type: fixture.profile.profile_type,
  seed: fixture.profile.seed,
  yield_rate: fixture.profile.yield_rate,
  grow: fixture.profile.grow,
  commons: fixture.profile.commons,
}
validateProfile(profile)
const syncOps = { computeDelta, deltaPackets, encodeSummary, mergePacketSets }

async function sign(identity, seq, prev, action) {
  const intent = makeIntent(profile, identity.pk, seq, prev, null, 'haven', action)
  const encoded = encodeIntent(profile, intent)
  const packet = await signIntent(identity, profile, intent)
  return { packet, id: encoded.id }
}

test('v2 sync adapter uses P03 summary/delta seam with zero-byte equal state and sparse delta merge', async () => {
  const alice = await testIdentity('p04/v2/alice')
  const bob = await testIdentity('p04/v2/bob')
  const a1 = await sign(alice, 1, null, { tag: 'name', text: 'Alice' })
  const b1 = await sign(bob, 1, null, { tag: 'name', text: 'Bob' })
  const adapter = createV2SyncAdapter({ profile, syncOps })
  assert.equal(adapter.usesFullGet, false)
  const local = [a1.packet, b1.packet]
  const summary = adapter.summary(local)
  assert.ok(summary.length > 0 && summary.length <= 3072)
  assert.equal(adapter.delta(local, summary).length, 0)
  let sentDelta = 0
  const equal = await adapter.exchange({
    localPackets: local,
    readPeerSummary: async () => summary,
    sendDelta: async () => {
      sentDelta++
    },
  })
  assert.equal(equal.deltaBytes, 0)
  assert.equal(sentDelta, 0)
  assert.equal(equal.usedFullGet, false)

  // Sparse peer: only a1 missing on peer; compute delta and apply it.
  const peerPackets = [b1.packet]
  const peerSummary = adapter.summary(peerPackets)
  const delta = adapter.delta(local, peerSummary)
  assert.ok(delta.length > 0)
  const merged = adapter.apply(peerPackets, delta)
  assert.equal(merged.length, 2)
  // Empty peer -> full catch-up delta.
  const full = adapter.delta(local, new Uint8Array())
  assert.equal(adapter.apply([], full).length, 2)
  // No summary endpoint: documented full-GET fallback.
  const fallback = await adapter.exchange({
    localPackets: local,
    readFullState: async () => peerPackets,
  })
  assert.equal(fallback.usedFullGet, true)
  assert.equal(fallback.packets.length, 2)
  assert.throws(
    () => createV2SyncAdapter({ profile, syncOps: {} }),
    (e) => e instanceof V2SyncUnavailableError,
  )
})

test('v1 adapter preserves old-save JSON GET/delta exchange', async () => {
  const calls = []
  const remote = [{ m: 'old', s: '1'.repeat(128) }]
  let sent = null
  const transport = {
    async read() {
      calls.push('read')
      return { packets: remote }
    },
    async send(packets) {
      calls.push('send')
      sent = packets
    },
  }
  const adapter = createV1SyncAdapter({ transport })
  assert.equal(adapter.usesFullGet, true)
  const local = [{ m: 'new', s: '2'.repeat(128) }]
  const result = await adapter.exchange({ localPackets: local })
  assert.equal(result.usedFullGet, true)
  assert.equal(result.missingSent, 1)
  assert.deepEqual(sent, local)
  assert.deepEqual(calls, ['read', 'send'])
})
