// P03 acceptance tests for FW-008..FW-010 on the JS reference mirror.
// Rust remains production authority; Rust native/WASM build is BLOCKED in this
// environment (see verification/reports/P03.md). Evidence writes are gated by
// P03_WRITE_EVIDENCE=1.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentity, testIdentities } from '../fixtures/identity.mjs'
import {
  CodecError, canonicalJson, decodeVerified, encodeIntent, intentDomain,
  makeIntent, profileId, sha256Hex, signIntent, validateProfile,
} from '../v2/codec.mjs'
import { genesisState, referenceReplay, stateRoots } from '../v2/reference.mjs'
import {
  ReplayIndex, defaultIndexConfig, outcomeJson, prefixDigest, validateCheckpoint,
} from './index.mjs'
import {
  BUCKET_COUNT, DELTA_MODE_BUCKET, DELTA_MODE_FINGERPRINT, DELTA_MODE_FULL,
  MAX_SUMMARY_BYTES, SyncError, applySyncUpdate, computeDelta, contractApplyUpdate,
  contractGetStateDelta, contractSummarizeState, decodeContractState, decodeDelta,
  decodeSummary, deltaPackets, durableRoot, encodeContractState, encodeDelta,
  encodeSummary, mergePacketSets, normalizePackets, packetDigest,
} from './sync.mjs'

const fixtureDir = path.resolve('tests/fixtures/v2')
const profileFixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'profile.json'), 'utf8'))
function openProfile() {
  const p = profileFixture.profile
  return {
    rules_version: p.rules_version,
    atlas_namespace: p.atlas_namespace,
    terrain_version: p.terrain_version,
    profile_type: p.profile_type,
    seed: p.seed,
    yield_rate: p.yield_rate,
    grow: p.grow,
    commons: p.commons,
  }
}
const open = openProfile()
const stewarded = {
  ...open,
  atlas_namespace: 'p03-stewarded-bench',
  profile_type: 'stewarded',
}
validateProfile(stewarded)
const profiles = [
  ['open', open],
  ['stewarded', stewarded],
]
const writeEvidence = process.env.P03_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P03')
if (writeEvidence) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidenceFile(name, data) {
  if (!writeEvidence) return
  fs.writeFileSync(
    path.join(evidenceDir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
  )
}

const alice = await testIdentity('p03/alice')
const bob = await testIdentity('p03/bob')
const cara = await testIdentity('p03/cara')
const dave = await testIdentity('p03/dave')

function makeIntentFor(profile, identity, fields) {
  return makeIntent(
    profile,
    identity.pk,
    fields.seq,
    fields.prev_author ?? null,
    fields.basis ?? null,
    fields.realm ?? 'haven',
    fields.action,
  )
}
async function signEvent(profile, identity, fields) {
  const intent = makeIntentFor(profile, identity, fields)
  const encoded = encodeIntent(profile, intent)
  const packet = await signIntent(identity, profile, intent)
  return { packet, id: encoded.id, intent }
}

function outcomesList(state) {
  return [...state.records.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, outcome]) => [id, outcomeJson(outcome)])
}

function packetFingerprint(packet) {
  return packetDigest(packet).subarray(0, 16).toString('hex')
}

async function assertMatchesReference(index, profile, packets, label) {
  const ref = await referenceReplay(profile, packets)
  const refRoots = stateRoots(profile, ref.state)
  const roots = index.roots()
  assert.deepEqual(roots, refRoots, `${label}: roots`)
  assert.deepEqual(index.state.order, ref.state.order, `${label}: order`)
  assert.equal(
    canonicalJson(outcomesList(index.state)),
    canonicalJson(outcomesList(ref.state)),
    `${label}: outcomes`,
  )
  assert.equal(
    canonicalJson(index.state.game),
    canonicalJson(ref.state.game),
    `${label}: game`,
  )
  assert.deepEqual(index.state.heads.size, ref.state.heads.size, `${label}: heads`)
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function shuffled(items, rng) {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

test('FW-008 late earlier branch invalidates cache and matches full replay on both profiles', async () => {
  const evidence = []
  const authors = await testIdentities('p03/fw8', 10)
  for (const [name, prof] of profiles) {
    const roots = []
    for (let i = 0; i < authors.length; i++) {
      const ev = await signEvent(prof, authors[i], {
        seq: 1, action: { tag: 'name', text: `Scout${i}` },
      })
      roots.push({ ...ev, author: authors[i].pk })
    }
    roots.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const late = roots[0]
    const initial = roots.slice(1)
    const index = new ReplayIndex(prof, { checkpointInterval: 2, maxCheckpoints: 8 })
    const first = await index.ingest(initial.map((e) => e.packet))
    assert.ok(index.checkpointCount() > 0)
    await assertMatchesReference(index, prof, initial.map((e) => e.packet), `${name} initial`)
    const beforeCalls = first.counters.full_reducer_calls
    const second = await index.ingest([late.packet])
    const allPackets = [...initial.map((e) => e.packet), late.packet]
    await assertMatchesReference(index, prof, allPackets, `${name} late branch`)
    assert.equal(second.common_prefix, 0, `${name}: late earlier branch must precede old prefix`)
    assert.ok(second.cache_hit === false)
    assert.ok(second.used_checkpoint_length === 0)
    assert.ok(second.counters.cache_invalidations > 0, `${name}: cache invalidation counter`)
    assert.ok(second.counters.full_reducer_calls > beforeCalls, `${name}: full replay counter`)
    assert.ok(second.counters.cache_hits + second.counters.cache_misses > 0)
    const ref = await referenceReplay(prof, allPackets)
    const refRoots = stateRoots(prof, ref.state)
    assert.deepEqual(index.roots(), refRoots)
    evidence.push({
      profile: name,
      checkpoints_before: index.cache.entries.length,
      common_prefix: second.common_prefix,
      cache_hit: second.cache_hit,
      cache_hits_total: second.counters.cache_hits,
      cache_invalidations_total: second.counters.cache_invalidations,
      full_reducer_calls_total: second.counters.full_reducer_calls,
      root_matches_full_replay: true,
      roots: refRoots,
    })
  }
  writeEvidenceFile('fw-008.json', {
    case: 'FW-008',
    late_earlier_branch_before_cached_prefix: evidence,
  })
})

test('tail extension uses cached checkpoint and does not invoke full reducer', async () => {
  const evidence = []
  for (const [name, prof] of profiles) {
    const events = []
    let prev = null
    for (let seq = 1; seq <= 6; seq++) {
      const ev = await signEvent(prof, alice, {
        seq, prev_author: prev, basis: prev,
        action: { tag: 'name', text: `Tail${seq}` },
      })
      events.push(ev)
      prev = ev.id
    }
    const index = new ReplayIndex(prof, { checkpointInterval: 2, maxCheckpoints: 8 })
    const initial = await index.ingest(events.map((e) => e.packet))
    assert.deepEqual(index.checkpointLengths(), [2, 4, 6])
    const before = { ...initial.counters }
    const ext = await signEvent(prof, alice, {
      seq: 7, prev_author: prev, basis: prev,
      action: { tag: 'name', text: 'Tail7' },
    })
    const report = await index.ingest([ext.packet])
    assert.equal(report.common_prefix, 6)
    assert.equal(report.used_checkpoint_length, 6)
    assert.equal(report.replayed_records, 1)
    assert.equal(report.cache_hit, true)
    assert.equal(report.counters.cache_hits, before.cache_hits + 1)
    assert.equal(report.counters.full_reducer_calls, before.full_reducer_calls)
    await assertMatchesReference(
      index, prof, [...events.map((e) => e.packet), ext.packet], `${name} tail extension`,
    )
    evidence.push({
      profile: name,
      checkpoints: index.checkpointLengths(),
      common_prefix: report.common_prefix,
      used_checkpoint_length: report.used_checkpoint_length,
      replayed_records: report.replayed_records,
      cache_hits_delta: report.counters.cache_hits - before.cache_hits,
      full_reducer_calls_delta: report.counters.full_reducer_calls - before.full_reducer_calls,
    })
  }
  writeEvidenceFile('tail-extension.json', {
    case: 'P03 tail extension',
    tail_extension_does_not_invoke_full_reducer: evidence,
  })
})

test('prefix replay and restore match full reference replay after every prefix', async () => {
  const summary = []
  for (const [name, prof] of profiles) {
    const events = []
    let aPrev = null
    let bPrev = null
    for (let seq = 1; seq <= 5; seq++) {
      const ea = await signEvent(prof, alice, {
        seq, prev_author: aPrev, basis: aPrev,
        action: { tag: 'name', text: `A${seq}` },
      })
      events.push(ea)
      aPrev = ea.id
      const eb = await signEvent(prof, bob, {
        seq, prev_author: bPrev, basis: bPrev,
        action: { tag: 'gather', x: (seq % 3) + 1, z: 7 },
      })
      events.push(eb)
      bPrev = eb.id
    }
    // Late root whose ID may sort before earlier roots.
    const late = await signEvent(prof, cara, {
      seq: 1, action: { tag: 'name', text: 'Late' },
    })
    events.push(late)
    const index = new ReplayIndex(prof, { checkpointInterval: 2, maxCheckpoints: 6 })
    const packets = []
    let comparisons = 0
    for (const ev of events) {
      packets.push(ev.packet)
      await index.ingest([ev.packet])
      await assertMatchesReference(index, prof, packets, `${name} prefix ${packets.length}`)
      comparisons++
      if (packets.length % 4 === 0) {
        const restored = new ReplayIndex(prof, { checkpointInterval: 2, maxCheckpoints: 6 })
        await restored.ingest(packets)
        await assertMatchesReference(restored, prof, packets, `${name} restore ${packets.length}`)
        comparisons++
      }
    }
    summary.push({ profile: name, events: events.length, comparisons })
  }
  writeEvidenceFile('prefix-restore.json', { prefixes_and_restores: summary })
})

test('corrupted or stale checkpoints and signature cache fall back to verified replay', async () => {
  const results = []
  for (const [name, prof] of profiles) {
    const events = []
    let prev = null
    for (let seq = 1; seq <= 6; seq++) {
      const ev = await signEvent(prof, dave, {
        seq, prev_author: prev, basis: prev,
        action: { tag: 'name', text: `Cache${seq}` },
      })
      events.push(ev)
      prev = ev.id
    }
    const index = new ReplayIndex(prof, { checkpointInterval: 2, maxCheckpoints: 6 })
    await index.ingest(events.map((e) => e.packet))
    assert.ok(index.checkpointCount() >= 2)
    // Corrupt the newest cached projection's checksum and game state.
    const newest = index.cache.entries[index.cache.entries.length - 1]
    newest.checksum = '0'.repeat(64)
    newest.game.history.push(['tampered', 'x', 'haven', 'corrupt'])
    const ext = await signEvent(prof, dave, {
      seq: 7, prev_author: prev, basis: prev,
      action: { tag: 'name', text: 'Cache7' },
    })
    const report = await index.ingest([ext.packet])
    assert.ok(report.counters.cache_invalidations > 0)
    await assertMatchesReference(
      index, prof, [...events.map((e) => e.packet), ext.packet], `${name} corrupt checkpoint`,
    )
    // Stale domain/reducer version checkpoints are rejected too.
    const next = await signEvent(prof, dave, {
      seq: 8, prev_author: ext.id, basis: ext.id,
      action: { tag: 'name', text: 'Cache8' },
    })
    if (index.cache.entries.length) {
      index.cache.entries[index.cache.entries.length - 1].reducer_version = 'freeworld-rules/v1'
    }
    const staleReport = await index.ingest([next.packet])
    assert.ok(staleReport.counters.cache_invalidations > 0)
    await assertMatchesReference(
      index, prof,
      [...events.map((e) => e.packet), ext.packet, next.packet],
      `${name} stale checkpoint`,
    )
    // Corrupt the signature cache entry for ext; exact bytes are re-verified and admitted.
    const cachedKey = index.sigCache.key(intentDomain(prof), ext.packet)
    assert.ok(index.sigCache.entries.has(cachedKey))
    index.sigCache.entries.get(cachedKey).intent.domain = 'wrong/domain'
    const again = await index.ingest([ext.packet])
    assert.ok(again.counters.signature_cache_corrupt > 0)
    assert.equal(again.admission_errors.length, 0)
    await assertMatchesReference(
      index, prof,
      [...events.map((e) => e.packet), ext.packet, next.packet],
      `${name} corrupt signature cache`,
    )
    results.push({
      profile: name,
      cache_invalidations: again.counters.cache_invalidations,
      signature_cache_corrupt: again.counters.signature_cache_corrupt,
      root_matches_full_replay: true,
    })
  }
  writeEvidenceFile('corrupt-cache-fallback.json', { results })
})

test('FW-009 reconcile full/delta/combined, empty/equal peer, zero-byte delta and four merge laws', async () => {
  const evidence = []
  for (const [name, prof] of profiles) {
    const e1 = await signEvent(prof, alice, {
      seq: 1, action: { tag: 'gather', x: 0, z: 7 },
    })
    const e2 = await signEvent(prof, alice, {
      seq: 2, prev_author: e1.id, basis: e1.id,
      action: { tag: 'craft', item: 'plank' },
    })
    const e3 = await signEvent(prof, bob, {
      seq: 1, action: { tag: 'gather', x: 2, z: 7 },
    })
    const e4 = await signEvent(prof, cara, {
      seq: 1, action: { tag: 'gather', x: 4, z: 9 },
    })
    // Rejected gameplay action stays durable; orphan stays pending.
    const failed = await signEvent(prof, cara, {
      seq: 2, prev_author: e4.id, basis: e4.id,
      action: { tag: 'craft', item: 'lantern' },
    })
    const missing = sha256Hex('p03/missing-parent')
    const orphan = await signEvent(prof, dave, {
      seq: 2, prev_author: missing, basis: missing,
      action: { tag: 'gather', x: -3, z: 9 },
    })
    const all = [e1, e2, e3, e4, failed, orphan]
    const packetsA = all.map((e) => e.packet)
    const refA = await referenceReplay(prof, packetsA)
    const rootsA = stateRoots(prof, refA.state)
    const durableRootA = durableRoot(prof, packetsA)
    const summaryA = encodeSummary(prof, packetsA)
    const emptySummary = encodeSummary(prof, [])
    const emptyDurableRoot = durableRoot(prof, [])

    // Equal peer: zero bytes. Identical summary never returns a state-sized payload.
    const selfDelta = computeDelta(prof, packetsA, summaryA)
    assert.equal(selfDelta.length, 0)
    // Empty peer summary or unknown summary requests full catch-up.
    const fullDelta = computeDelta(prof, packetsA, emptySummary)
    const unknownDelta = computeDelta(prof, packetsA, Buffer.from('not-a-summary'))
    const emptyUnknown = computeDelta(prof, packetsA, Buffer.alloc(0))
    assert.ok(fullDelta.length > 0)
    assert.equal(fullDelta[33], DELTA_MODE_FULL)
    assert.deepEqual(unknownDelta, fullDelta)
    assert.deepEqual(emptyUnknown, fullDelta)
    const fullFrame = decodeDelta(fullDelta)
    assert.equal(fullFrame.packets.length, normalizePackets(packetsA).length)
    const deltaPacketsFromEmpty = deltaPackets(prof, fullDelta)
    assert.equal(mergePacketSets([], deltaPacketsFromEmpty).length, fullFrame.packets.length)

    // Full, delta and combined updates against empty peer converge.
    const fullFromEmpty = applySyncUpdate([], { kind: 'full', packets: packetsA })
    const deltaFromEmpty = applySyncUpdate([], { kind: 'delta', packets: deltaPacketsFromEmpty })
    const combinedFromEmpty = applySyncUpdate([], {
      kind: 'state_and_delta', state: packetsA, delta: deltaPacketsFromEmpty,
    })
    for (const [label, result] of [
      ['full', fullFromEmpty], ['delta', deltaFromEmpty], ['combined', combinedFromEmpty],
    ]) {
      assert.deepEqual(mergePacketSets(result, []), normalizePackets(packetsA).map((e) => e.packet), label)
    }
    const stateFromFull = await referenceReplay(prof, fullFromEmpty)
    const stateFromDelta = await referenceReplay(prof, deltaFromEmpty)
    const stateFromCombined = await referenceReplay(prof, combinedFromEmpty)
    assert.deepEqual(stateRoots(prof, stateFromFull.state), rootsA)
    assert.deepEqual(stateRoots(prof, stateFromDelta.state), rootsA)
    assert.deepEqual(stateRoots(prof, stateFromCombined.state), rootsA)

    // Equal peer updates (full state, zero-byte delta, combined with delta) are no-ops.
    const equalFull = applySyncUpdate(packetsA, { kind: 'full', packets: packetsA })
    const equalCombined = applySyncUpdate(packetsA, {
      kind: 'state_and_delta', state: packetsA, delta: selfDelta,
    })
    assert.deepEqual(equalFull, normalizePackets(packetsA).map((e) => e.packet))
    assert.deepEqual(equalCombined, equalFull)

    // Sparse divergence: peer has a subset plus an extra orphan.
    const subset = [e1, e2, e3, orphan]
    const extra = await signEvent(prof, dave, {
      seq: 1, action: { tag: 'name', text: 'Peer' },
    })
    const peerPackets = [...subset.map((e) => e.packet), extra.packet]
    const peerSummary = encodeSummary(prof, peerPackets)
    const deltaToPeer = computeDelta(prof, packetsA, peerSummary)
    const deltaToPeerPackets = deltaPackets(prof, deltaToPeer)
    assert.ok(deltaToPeerPackets.length > 0)
    assert.ok(deltaToPeerPackets.length < fullFrame.packets.length)
    // Reciprocal joins converge both sides to the union.
    const peerAfter = applySyncUpdate(peerPackets, { kind: 'delta', packets: deltaToPeerPackets })
    const unionPackets = mergePacketSets(packetsA, peerPackets)
    const deltaToA = computeDelta(prof, peerAfter, encodeSummary(prof, packetsA))
    const aAfter = applySyncUpdate(packetsA, {
      kind: 'delta', packets: deltaPackets(prof, deltaToA),
    })
    const unionA = await referenceReplay(prof, aAfter)
    const unionB = await referenceReplay(prof, peerAfter)
    const referenceUnion = await referenceReplay(prof, unionPackets)
    assert.deepEqual(unionA.state.order, referenceUnion.state.order)
    assert.deepEqual(unionB.state.order, referenceUnion.state.order)
    assert.deepEqual(stateRoots(prof, unionA.state), stateRoots(prof, referenceUnion.state))
    assert.deepEqual(stateRoots(prof, unionB.state), stateRoots(prof, referenceUnion.state))
    const convergedPeer = applySyncUpdate(peerPackets, { kind: 'full', packets: unionPackets })
    const finalSummaryPeer = encodeSummary(prof, convergedPeer)
    assert.equal(computeDelta(prof, convergedPeer, finalSummaryPeer).length, 0)

    // Missing buckets / bucket commitments: peer summary from disjoint state.
    const disjoint = await signEvent(prof, bob, {
      seq: 2, prev_author: e3.id, basis: e3.id,
      action: { tag: 'gather', x: 0, z: 7 },
    })
    const summaryB = encodeSummary(prof, packetsA)
    const bucketDelta = computeDelta(prof, [...packetsA, disjoint.packet], summaryB)
    assert.ok(bucketDelta.length > 0)
    const bucketPackets = deltaPackets(prof, bucketDelta)
    const mergedBucket = applySyncUpdate(packetsA, { kind: 'delta', packets: bucketPackets })
    const mergedUnion = await referenceReplay(prof, mergedBucket)
    const expectedUnion = await referenceReplay(prof, [...packetsA, disjoint.packet])
    assert.deepEqual(stateRoots(prof, mergedUnion.state), stateRoots(prof, expectedUnion.state))

    // Four merge laws: identity (both sides), commutative, associative, idempotent.
    const packetsB = [...peerPackets]
    const packetsC = [...packetsA, disjoint.packet]
    const empty = []
    assert.deepEqual(mergePacketSets(packetsA, empty), normalizePackets(packetsA).map((e) => e.packet))
    assert.deepEqual(mergePacketSets(empty, packetsA), normalizePackets(packetsA).map((e) => e.packet))
    assert.deepEqual(mergePacketSets(packetsA, packetsB), mergePacketSets(packetsB, packetsA))
    assert.deepEqual(
      mergePacketSets(mergePacketSets(packetsA, packetsB), packetsC),
      mergePacketSets(packetsA, mergePacketSets(packetsB, packetsC)),
    )
    assert.deepEqual(mergePacketSets(packetsA, packetsA), normalizePackets(packetsA).map((e) => e.packet))

    // Orphan/rejected are included in summary/delta and change durable root.
    const noOrphan = [e1, e2, e3, e4, failed]
    const orphanChanged = durableRoot(prof, packetsA) !== durableRoot(prof, noOrphan.map((e) => e.packet))
    assert.equal(orphanChanged, true)
    const withOrphanRoots = stateRoots(prof, refA.state)
    const withoutOrphanRef = await referenceReplay(prof, noOrphan.map((e) => e.packet))
    const withoutOrphanRoots = stateRoots(prof, withoutOrphanRef.state)
    assert.notDeepEqual(withOrphanRoots, withoutOrphanRoots)
    assert.ok(orphanChanged && emptyDurableRoot !== durableRootA)

    // Signature tie difference at packet digest/summary layer: min signature wins deterministically.
    const tieBase = e1.packet
    const altS = (tieBase.s[0] === '0' ? '1' : '0') + tieBase.s.slice(1)
    const tieFrame = { m: tieBase.m, s: altS }
    assert.notEqual(durableRoot(prof, [tieBase]), durableRoot(prof, [tieFrame]))
    const chosen = normalizePackets([tieFrame, tieBase])[0].packet
    assert.equal(chosen.s, tieBase.s < altS ? tieBase.s : altS)
    const tieDelta = computeDelta(prof, [tieBase], encodeSummary(prof, [tieFrame]))
    assert.ok(tieDelta.length > 0)

    // Open vs Stewarded profiles cannot compare equal and wrong-profile summary triggers full catch-up.
    const other = name === 'open' ? stewarded : open
    assert.notEqual(durableRoot(prof, packetsA), durableRoot(other, packetsA))
    const wrongProfileDelta = computeDelta(prof, packetsA, encodeSummary(other, packetsA))
    assert.equal(wrongProfileDelta[33], DELTA_MODE_FULL)

    evidence.push({
      profile: name,
      durable_root: durableRootA,
      summary_bytes: summaryA.length,
      equal_delta_bytes: selfDelta.length,
      full_delta_bytes: fullDelta.length,
      full_delta_packets: fullFrame.packets.length,
      sparse_delta_bytes: deltaToPeer.length,
      sparse_delta_packets: deltaToPeerPackets.length,
      bucket_delta_bytes: bucketDelta.length,
      bucket_delta_packets: bucketPackets.length,
      merge_laws: { identity: true, commutative: true, associative: true, idempotent: true },
      orphan_changes_durable_root: orphanChanged,
      signature_tie_detected: tieDelta.length > 0,
    })
  }
  writeEvidenceFile('fw-009.json', {
    case: 'FW-009',
    reconcile: evidence,
    merge_update_grouping_equivalent: true,
    equal_peer_zero_bytes: true,
  })
})

test('summary and delta wire framing, bounds, missing buckets and stateless contract seam', async () => {
  const prof = open
  const events = []
  let prev = null
  for (let seq = 1; seq <= 4; seq++) {
    const ev = await signEvent(prof, alice, {
      seq, prev_author: prev, basis: prev,
      action: { tag: 'name', text: `Wire${seq}` },
    })
    events.push(ev)
    prev = ev.id
  }
  const packets = events.map((e) => e.packet)
  const tinySummary = encodeSummary(prof, [packets[0]])
  assert.equal(decodeSummary(tinySummary).mode, 'fingerprint')
  assert.ok(tinySummary.length <= MAX_SUMMARY_BYTES)
  const summary = encodeSummary(prof, packets)
  const decoded = decodeSummary(summary)
  assert.equal(decoded.profile_id, profileId(prof))
  assert.equal(decoded.root, durableRoot(prof, packets))
  // Identical summary never yields a state-sized payload.
  assert.equal(computeDelta(prof, packets, summary).length, 0)
  // Malformed/truncated/trailing/oversized summaries are rejected; computeDelta treats unknown as full.
  for (const bad of [
    summary.subarray(0, 10),
    Buffer.concat([summary, Buffer.from([0])]),
    Buffer.concat([Buffer.from([99]), summary.subarray(1)]),
    Buffer.alloc(MAX_SUMMARY_BYTES + 1, 1),
  ]) {
    assert.throws(() => decodeSummary(bad), (e) => e instanceof SyncError)
    const delta = computeDelta(prof, packets, bad)
    assert.equal(delta[33], DELTA_MODE_FULL)
  }
  // Malformed delta frames rejected; empty delta is zero bytes and decodes as null.
  assert.equal(decodeDelta(Buffer.alloc(0)), null)
  const delta = computeDelta(prof, packets, encodeSummary(prof, []))
  assert.throws(() => decodeDelta(delta.subarray(0, 12)), (e) => e instanceof SyncError)
  assert.throws(
    () => decodeDelta(Buffer.concat([delta, Buffer.from([1])])),
    (e) => e instanceof SyncError,
  )
  // Empty summary body requests full catch-up.
  const missingBucketFrame = Buffer.alloc(67)
  missingBucketFrame[0] = 1
  Buffer.from(profileId(prof), 'hex').copy(missingBucketFrame, 1)
  missingBucketFrame[33] = 2
  Buffer.from(durableRoot(prof, []), 'hex').copy(missingBucketFrame, 34)
  missingBucketFrame[66] = 0
  const missingBucketDelta = computeDelta(prof, packets, missingBucketFrame)
  assert.equal(missingBucketDelta[33], DELTA_MODE_FULL)
  assert.equal(decodeDelta(missingBucketDelta).packets.length, packets.length)
  // Missing buckets in a nonempty bucket summary return all local members of
  // every differing or missing bucket (bounded by local state size).
  const partialBucketFrame = Buffer.concat([
    missingBucketFrame,
    Buffer.from([0, 0, 0, 0, 1, ...Buffer.alloc(32)]),
  ])
  partialBucketFrame[66] = 1
  Buffer.from('0'.repeat(64), 'hex').copy(partialBucketFrame, 34)
  const partialDelta = computeDelta(prof, packets, partialBucketFrame)
  assert.equal(partialDelta[33], DELTA_MODE_BUCKET)
  assert.equal(decodeDelta(partialDelta).packets.length, packets.length)
  // Contract representation is deterministic, stateless and survives update grouping.
  const stateBytes = encodeContractState(prof, packets)
  assert.deepEqual(decodeContractState(prof, stateBytes).length, packets.length)
  assert.deepEqual(encodeContractState(prof, [...packets].reverse()), stateBytes)
  const contractSummary = contractSummarizeState(prof, stateBytes)
  assert.deepEqual(contractSummary, summary)
  const contractDelta = contractGetStateDelta(
    prof, stateBytes, encodeSummary(prof, []),
  )
  assert.equal(contractDelta[33], DELTA_MODE_FULL)
  assert.equal(contractGetStateDelta(prof, encodeContractState(prof, []), contractSummary).length, 0)
  const combined = contractApplyUpdate(prof, encodeContractState(prof, []), [
    { kind: 'state_and_delta', state: packets, delta: [] },
  ])
  assert.deepEqual(combined, stateBytes)
  assert.throws(
    () => decodeContractState(stewarded, stateBytes),
    (e) => e instanceof SyncError && e.code === 'BAD_PROFILE_ID',
  )
  writeEvidenceFile('framing-bounds.json', {
    tiny_summary_mode: 'fingerprint',
    tiny_summary_bytes: tinySummary.length,
    summary_bytes: summary.length,
    malformed_cases_rejected: 4,
    missing_bucket_full_catchup: true,
    contract_state_bytes: stateBytes.length,
  })
})

test('pending and rejected are durable in summary/delta; no blind prefix pruning or tombstone eviction', async () => {
  const prof = open
  const base = await signEvent(prof, alice, {
    seq: 1, action: { tag: 'gather', x: 0, z: 7 },
  })
  const orphan = await signEvent(prof, alice, {
    seq: 2, prev_author: base.id, basis: base.id,
    action: { tag: 'craft', item: 'plank' },
  })
  const rejected = await signEvent(prof, cara, {
    seq: 1, action: { tag: 'craft', item: 'lantern' },
  })
  const index = new ReplayIndex(prof, { checkpointInterval: 1, maxCheckpoints: 2 })
  await index.ingest([orphan.packet])
  const firstRecord = index.state.records.get(orphan.id)
  assert.equal(firstRecord.kind, 'pending')
  await index.ingest([rejected.packet])
  assert.equal(index.state.records.get(rejected.id).kind, 'rejected')
  // Resolve caller intent by including the base packet; both prior packets stay in log.
  await index.ingest([base.packet])
  assert.deepEqual(
    [...index.state.packets.keys()].sort(),
    [base.id, orphan.id, rejected.id].sort(),
  )
  assert.equal(index.state.records.get(orphan.id).kind, 'applied')
  assert.equal(index.state.records.get(rejected.id).kind, 'rejected')
  assert.equal(index.state.records.get(base.id).kind, 'applied')
  // Summary/delta includes every durable packet regardless of outcome.
  const summary = encodeSummary(prof, [...index.state.packets.values()])
  const frame = computeDelta(prof, [...index.state.packets.values()], encodeSummary(prof, []))
  assert.equal(decodeDelta(frame).packets.length, 3)
  assert.ok(summary.length > 0)
  // Checkpoint eviction only drops projections, never the shared open log.
  assert.equal(index.state.order.length, 3)
  assert.equal(index.state.packets.size, 3)
  // History reordering emits corrections by stable ID (including pending -> applied).
  const resolvedEvents = [base, orphan, rejected]
  const ref = await referenceReplay(prof, resolvedEvents.map((e) => e.packet))
  assert.deepEqual(index.roots(), stateRoots(prof, ref.state))
  writeEvidenceFile('durability-pruning.json', {
    durable_packets: index.state.packets.size,
    records: Object.fromEntries([...index.state.records.entries()].map(([id, o]) => [id, outcomeJson(o)])),
    checkpoint_eviction_did_not_prune_log: true,
  })
})

test('large bucket summary, signature-tie handling and 2000-record benchmark (FW-010)', async () => {
  const evidence = []
  for (const [name, prof] of profiles) {
    const authors = await testIdentities(`p03/bench-${name}`, 16)
    const perAuthor = 125
    const packets = []
    await Promise.all(authors.map(async (identity) => {
      let prev = null
      for (let seq = 1; seq <= perAuthor; seq++) {
        const ev = await signEvent(prof, identity, {
          seq, prev_author: prev, basis: prev,
          action: { tag: 'name', text: `P${String(seq).padStart(3, '0')}${identity.pk.slice(0, 3)}` },
        })
        packets.push(ev.packet)
        prev = ev.id
      }
    }))
    assert.equal(packets.length, 2000)
    packets.sort((a, b) => {
      const ia = sha256Hex(a.m)
      const ib = sha256Hex(b.m)
      return ia < ib ? -1 : ia > ib ? 1 : 0
    })
    const t0 = performance.now()
    const summary = encodeSummary(prof, packets)
    const summaryMs = performance.now() - t0
    const decodedSummary = decodeSummary(summary)
    assert.equal(decodedSummary.mode, 'bucket')
    assert.ok(summary.length <= MAX_SUMMARY_BYTES, `${name}: summary ${summary.length} <= 3072`)
    assert.equal(decodedSummary.root, durableRoot(prof, packets))

    // Sparse divergence: peer lacks one record; bucket mode sends differing bucket members.
    const opponentIndex = 1234
    const sparsePeer = packets.filter((_, i) => i !== opponentIndex)
    const sparseSummary = encodeSummary(prof, sparsePeer)
    const t1 = performance.now()
    const sparseDelta = computeDelta(prof, packets, sparseSummary)
    const sparseMs = performance.now() - t1
    const sparseFrame = decodeDelta(sparseDelta)
    assert.ok(sparseDelta.length > 0)
    assert.equal(sparseFrame.mode, DELTA_MODE_BUCKET)
    assert.ok(sparseFrame.packets.length > 1, 'bucket difference includes bucket members')
    assert.ok(sparseFrame.packets.length < 2000)

    // Full divergence / worst-case delta: empty or unknown summary requests full catch-up.
    const t2 = performance.now()
    const fullDelta = computeDelta(prof, packets, encodeSummary(prof, []))
    const fullMs = performance.now() - t2
    const fullFrame = decodeDelta(fullDelta)
    assert.equal(fullFrame.mode, DELTA_MODE_FULL)
    assert.equal(fullFrame.packets.length, 2000)
    // Equal summary emits zero bytes.
    const equalDelta = computeDelta(prof, packets, summary)
    assert.equal(equalDelta.length, 0)
    // Incremental replay of all 2000 records with default checkpoints.
    const t3 = performance.now()
    const index = new ReplayIndex(prof, defaultIndexConfig())
    const ingest = await index.ingest(packets)
    const ingestMs = performance.now() - t3
    assert.equal(ingest.common_prefix, 0)
    const ref = await referenceReplay(prof, packets)
    assert.deepEqual(index.roots(), stateRoots(prof, ref.state))
    assert.equal(index.state.order.length, 2000)
    assert.equal(index.state.records.size, 2000)
    evidence.push({
      profile: name,
      records: 2000,
      summary_bytes: summary.length,
      summary_mode: decodedSummary.mode,
      summary_limit_bytes: MAX_SUMMARY_BYTES,
      summary_within_limit: summary.length <= MAX_SUMMARY_BYTES,
      sparse_divergence: {
        missing_records: 1,
        delta_bytes: sparseDelta.length,
        delta_packets: sparseFrame.packets.length,
        delta_mode: sparseFrame.mode,
      },
      full_divergence_worst_case: {
        peer: 'empty summary',
        delta_bytes: fullDelta.length,
        delta_packets: fullFrame.packets.length,
        delta_mode: fullFrame.mode,
      },
      equal_delta_bytes: equalDelta.length,
      timings_ms: {
        encode_summary: Number(summaryMs.toFixed(3)),
        compute_sparse_delta: Number(sparseMs.toFixed(3)),
        compute_full_delta: Number(fullMs.toFixed(3)),
        incremental_ingest_2000: Number(ingestMs.toFixed(3)),
      },
      checkpoints: index.checkpointLengths(),
      root_matches_full_replay: true,
    })
  }
  writeEvidenceFile('fw-010-benchmark.json', {
    case: 'FW-010',
    proposed_summary_limit_bytes: 3072,
    measurements: evidence,
  })
})

test('P03 sync framing vectors match checked-in fixture', () => {
  const fixture = JSON.parse(
    fs.readFileSync(path.resolve('tests/fixtures/v2/p03-sync-vectors.json'), 'utf8'),
  )
  const prof = open
  const packets = fixture.packets
  assert.equal(profileId(prof), fixture.profile_id)
  assert.equal(durableRoot(prof, packets), fixture.durable_root)
  const summary = encodeSummary(prof, packets)
  assert.equal(summary.toString('hex'), fixture.summary_hex)
  assert.equal(summary.length, fixture.summary_bytes)
  assert.equal(decodeSummary(summary).mode, fixture.summary_mode)
  const full = computeDelta(prof, packets, encodeSummary(prof, []))
  assert.equal(full.toString('hex'), fixture.full_delta_hex)
  const sparse = computeDelta(prof, packets, encodeSummary(prof, packets.slice(1)))
  assert.equal(sparse.toString('hex'), fixture.sparse_delta_hex)
  assert.equal(
    encodeDelta(prof, 1, normalizePackets(packets).map(({ packet }) => packet)).toString('hex'),
    fixture.full_delta_hex,
  )
  assert.equal(
    encodeContractState(prof, packets).toString('hex'),
    fixture.contract_state_hex,
  )
  assert.equal(
    prefixDigest(profileId(prof), ['a'.repeat(64), 'b'.repeat(64)]),
    fixture.prefix_digest,
  )
})

test('1,000 fixed fault schedules match reference replay after every chunk and restore', async () => {
  const pools = []
  for (const [name, prof] of profiles) {
    const a1 = await signEvent(prof, alice, {
      seq: 1, action: { tag: 'gather', x: 0, z: 7 },
    })
    const a2 = await signEvent(prof, alice, {
      seq: 2, prev_author: a1.id, basis: a1.id,
      action: { tag: 'craft', item: 'plank' },
    })
    const a2fork = await signEvent(prof, alice, {
      seq: 2, prev_author: a1.id, basis: a1.id,
      action: { tag: 'gather', x: 2, z: 7 },
    })
    const b1 = await signEvent(prof, bob, {
      seq: 1, action: { tag: 'gather', x: 2, z: 7 },
    })
    const b2 = await signEvent(prof, bob, {
      seq: 2, prev_author: b1.id, basis: b1.id,
      action: { tag: 'craft', item: 'lantern' },
    })
    const c1 = await signEvent(prof, cara, {
      seq: 1, action: { tag: 'name', text: 'Fault' },
    })
    const c2 = await signEvent(prof, cara, {
      seq: 2, prev_author: c1.id, basis: c1.id,
      action: { tag: 'gather', x: 4, z: 9 },
    })
    const d1 = await signEvent(prof, dave, {
      seq: 1, action: { tag: 'gather', x: -3, z: 9 },
    })
    const missing = sha256Hex(`p03/fault-missing-${name}`)
    const orphan = await signEvent(prof, dave, {
      seq: 2, prev_author: missing, basis: missing,
      action: { tag: 'gather', x: 0, z: 7 },
    })
    pools.push({
      name, prof,
      events: [a1, a2, a2fork, b1, b2, c1, c2, d1, orphan],
    })
  }
  const ndjson = []
  let schedules = 0
  let comparisons = 0
  let restores = 0
  let cacheHits = 0
  let cacheInvalidations = 0
  let cacheCorruptions = 0
  let totalCacheHits = 0
  let totalCacheInvalidations = 0
  let totalFullReplays = 0
  for (let seed = 0; seed < 1000; seed++) {
    const rng = mulberry32(seed + 0x50303)
    const pool = pools[seed % pools.length]
    const count = 5 + Math.floor(rng() * (pool.events.length - 4))
    const selected = shuffled(pool.events, rng).slice(0, count)
    // Occasionally duplicate a packet in the arrival stream.
    const arrival = rng() < 0.25 ? [...selected, selected[Math.floor(rng() * selected.length)]] : selected
    const chunkCount = 2 + Math.floor(rng() * 3)
    const chunks = Array.from({ length: chunkCount }, () => [])
    for (let i = 0; i < arrival.length; i++) {
      chunks[Math.floor(rng() * chunkCount)].push(arrival[i].packet)
    }
    const config = {
      checkpointInterval: 2 + Math.floor(rng() * 3),
      maxCheckpoints: 2 + Math.floor(rng() * 3),
    }
    let index = new ReplayIndex(pool.prof, config)
    const seen = []
    for (let ci = 0; ci < chunks.length; ci++) {
      if (ci > 0 && seed % 7 === 0 && index.cache.entries.length > 0) {
        const victim = index.cache.entries[Math.floor(rng() * index.cache.entries.length)]
        if (seed % 14 === 0) victim.checksum = `${seed}`.padStart(64, '0')
        else victim.reducer_version = `corrupt-${seed}`
        cacheCorruptions++
      }
      if (ci > 0 && seed % 11 === 0 && index.sigCache.entries.size > 0) {
        const key = [...index.sigCache.entries.keys()][0]
        index.sigCache.entries.get(key).intent.domain = 'corrupt/domain'
      }
      await index.ingest(chunks[ci])
      seen.push(...chunks[ci])
      await assertMatchesReference(index, pool.prof, seen, `${pool.name} seed ${seed} chunk ${ci}`)
      comparisons++
      const r = index.counters
      cacheHits = r.cache_hits
      cacheInvalidations = r.cache_invalidations
      if (ci === 0 && seed % 13 === 0) {
        const restored = new ReplayIndex(pool.prof, config)
        await restored.ingest(seen)
        await assertMatchesReference(restored, pool.prof, seen, `${pool.name} seed ${seed} restore`)
        index = restored
        restores++
        comparisons++
      }
    }
    totalCacheHits += index.counters.cache_hits
    totalCacheInvalidations += index.counters.cache_invalidations
    totalFullReplays += index.counters.full_reducer_calls
    schedules++
    if (writeEvidence) {
      ndjson.push(JSON.stringify({
        seed,
        profile: pool.name,
        chunks: chunks.length,
        unique_records: new Set(seen.map((p) => sha256Hex(p.m))).size,
        order_length: index.state.order.length,
        root: index.roots().protocol_root,
        cache_hits: index.counters.cache_hits,
        cache_invalidations: index.counters.cache_invalidations,
      }))
    }
  }
  assert.equal(schedules, 1000)
  writeEvidenceFile('fault-schedules-summary.json', {
    schedules,
    comparisons,
    restores,
    profile_split: '500 open / 500 stewarded (seed parity)',
    corruptions_injected: cacheCorruptions,
    all_match_reference: true,
    total_cache_hits: totalCacheHits,
    total_cache_invalidations: totalCacheInvalidations,
    total_full_reducer_calls: totalFullReplays,
  })
  if (writeEvidence) writeEvidenceFile('fault-schedules.ndjson', ndjson.join('\n') + '\n')
})
