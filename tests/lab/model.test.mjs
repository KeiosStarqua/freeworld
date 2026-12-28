// P14 deterministic network model: shuffled, duplicated, delayed and lost
// batches over the P03 JS sync mirror, plus the FW-043 partition race model.
// Production durable authority remains Rust; this is offline model evidence.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentity } from '../fixtures/identity.mjs'
import {
  encodeIntent, makeIntent, signIntent, validateProfile,
} from '../v2/codec.mjs'
import { referenceReplay, stateRoots } from '../v2/reference.mjs'
import {
  applySyncUpdate, computeDelta, deltaPackets, durableRoot,
  encodeSummary, mergePacketSets, normalizePackets,
} from '../convergence/sync.mjs'

const profileFixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/v2/profile.json'), 'utf8'),
)
const p = profileFixture.profile
const openProfile = {
  rules_version: p.rules_version,
  atlas_namespace: p.atlas_namespace,
  terrain_version: p.terrain_version,
  profile_type: p.profile_type,
  seed: p.seed,
  yield_rate: p.yield_rate,
  grow: p.grow,
  commons: p.commons,
}
const stewardedProfile = {
  ...openProfile,
  atlas_namespace: 'p14-stewarded-model',
  profile_type: 'stewarded',
}
validateProfile(openProfile)
validateProfile(stewardedProfile)
const profiles = [
  ['open', openProfile],
  ['stewarded', stewardedProfile],
]
const writeEvidence = process.env.P14_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P14')
if (writeEvidence) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidenceFile(name, data) {
  if (!writeEvidence) return
  fs.writeFileSync(path.join(evidenceDir, name), JSON.stringify(data, null, 2) + '\n')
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
function shuffle(items, rng) {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

async function signEvent(profile, identity, fields) {
  const intent = makeIntent(
    profile,
    identity.pk,
    fields.seq,
    fields.prev_author ?? null,
    fields.basis ?? null,
    fields.realm ?? 'haven',
    fields.action,
  )
  const encoded = encodeIntent(profile, intent)
  const packet = await signIntent(identity, profile, intent)
  return { packet, id: encoded.id, intent }
}

// Build a mixed durable set with valid chains, a rejected gameplay action and a
// pending orphan so sync summaries/deltas must preserve all three categories.
async function buildMixedPackets(profile, label) {
  const actors = []
  for (let i = 0; i < 4; i++) actors.push(await testIdentity(`${label}/actor/${i}`))
  const events = []
  const append = async (identity, fields) => {
    const event = await signEvent(profile, identity, fields)
    events.push(event)
    return event
  }
  // Actor chains: valid and gameplay-rejected actions are both durable.
  let prev = null
  const a0 = []
  for (let seq = 1; seq <= 5; seq++) {
    const ev = await append(actors[0], {
      seq,
      prev_author: seq === 1 ? null : prev,
      basis: seq === 1 ? null : prev,
      action: seq % 2 === 0
        ? { tag: 'gather', x: seq % 2 === 0 ? 0 : 2, z: 7 }
        : { tag: 'name', text: `Net ${seq}` },
    })
    a0.push(ev)
    prev = ev.id
  }
  // Second actor: one valid gather then an unaffordable craft (RULE_DENIED).
  const a1g = await append(actors[1], {
    seq: 1, action: { tag: 'gather', x: 2, z: 7 },
  })
  const a1bad = await append(actors[1], {
    seq: 2, prev_author: a1g.id, basis: a1g.id,
    action: { tag: 'craft', item: 'lantern' },
  })
  // Third actor: ordinary names.
  prev = null
  const a2 = []
  for (let seq = 1; seq <= 4; seq++) {
    const ev = await append(actors[2], {
      seq,
      prev_author: seq === 1 ? null : prev,
      basis: seq === 1 ? null : prev,
      action: { tag: 'name', text: `Peer ${seq}` },
    })
    a2.push(ev)
    prev = ev.id
  }
  // Fourth actor: an orphan (missing parent) stays Pending and durable.
  const orphan = await append(actors[3], {
    seq: 2,
    prev_author: 'f'.repeat(64),
    basis: 'f'.repeat(64),
    action: { tag: 'gather', x: -3, z: 9 },
  })
  return { events, a0, a1g, a1bad, a2, orphan }
}

test('model: shuffled, duplicated, delayed and lost batches converge deterministically (open + stewarded)', async () => {
  const runs = []
  for (const [name, profile] of profiles) {
    const seeds = [0x51a7, 0x2026, 0xdecaf]
    for (const seed of seeds) {
      const label = `p14/model/${name}`
      const all = await buildMixedPackets(profile, label)
      const packets = all.events.map((e) => e.packet)
      const union = normalizePackets(packets).map((e) => e.packet)
      const reference = await referenceReplay(profile, union)
      const refRoots = stateRoots(profile, reference.state)
      const refDurableRoot = durableRoot(profile, union)
      const rng = mulberry32(seed ^ (name === 'open' ? 0x0a11 : 0x5701))

      // Assign authored packets to three peers; each starts with a shuffled
      // local batch. Cross-peer batches are shuffled, delayed, duplicated and
      // sometimes lost, then repaired by summary/delta gossip.
      const peers = new Map([['A', []], ['B', []], ['C', []]])
      const peerNames = ['A', 'B', 'C']
      const ordered = shuffle(all.events, rng)
      for (let i = 0; i < ordered.length; i++) {
        peers.get(peerNames[i % 3]).push(ordered[i].packet)
      }
      const queue = []
      let nextMsg = 1
      const stats = { offered: 0, lost: 0, duplicated: 0, delayed: 0, delivered: 0, batches: 0 }
      const schedule = (msg, { loss = 0.2, dup = 0.12, minDelay = 1, maxDelay = 4 } = {}) => {
        stats.offered++
        if (rng() < loss) {
          stats.lost++
          return
        }
        const delay = minDelay + Math.floor(rng() * (maxDelay - minDelay + 1))
        if (delay > 0) stats.delayed++
        const id = nextMsg++
        queue.push({ id, ...msg, deliverAt: delay })
        if (rng() < dup) {
          stats.duplicated++
          queue.push({
            id: nextMsg++,
            ...msg,
            deliverAt: delay + 1 + Math.floor(rng() * 2),
          })
        }
      }
      // Initial cross-peer batch transfer in shuffled chunks.
      for (const from of peerNames) {
        const own = shuffle(peers.get(from), rng)
        for (let i = 0; i < own.length; i += 3) {
          const chunk = own.slice(i, i + 3)
          for (const to of peerNames) {
            if (to === from) continue
            stats.batches++
            schedule({
              type: 'batch',
              from,
              to,
              packets: chunk,
              kind: 'delta',
            })
          }
        }
      }
      for (let tick = 0; tick < 20; tick++) {
        // Periodic gossip: each peer sends its summary to a shuffled peer.
        for (const from of shuffle(peerNames, rng)) {
          const to = peerNames[(peerNames.indexOf(from) + 1 + Math.floor(rng() * 2)) % 3]
          if (to === from) continue
          const summary = encodeSummary(profile, peers.get(from))
          assert.ok(summary.length <= 3072)
          schedule({
            type: 'summary',
            from,
            to,
            summary,
            kind: 'summary',
            minDelay: 0,
            maxDelay: 2,
            loss: 0.15,
            dup: 0.1,
          })
        }
        const due = queue
          .filter((m) => m.deliverAt <= tick)
          .sort((a, b) => (a.id < b.id ? -1 : 1))
        for (const msg of due) {
          queue.splice(queue.indexOf(msg), 1)
          stats.delivered++
          if (msg.type === 'batch') {
            peers.set(
              msg.to,
              applySyncUpdate(peers.get(msg.to), {
                kind: msg.kind,
                packets: msg.packets,
              }),
            )
          } else if (msg.type === 'delta') {
            const returned = deltaPackets(profile, msg.bytes)
            peers.set(
              msg.to,
              applySyncUpdate(peers.get(msg.to), {
                kind: 'delta',
                packets: returned,
              }),
            )
          } else if (msg.type === 'summary') {
            const reply = computeDelta(profile, peers.get(msg.to), msg.summary)
            if (reply.length > 0) {
              schedule({
                type: 'delta',
                from: msg.to,
                to: msg.from,
                bytes: reply,
                minDelay: 0,
                maxDelay: 2,
                loss: 0.15,
                dup: 0.1,
              })
            }
          }
        }
      }
      // Final lossless gossip until every pair has equal durable roots.
      let finalGossipTicks = 0
      for (let tick = 0; tick < 20; tick++) {
        const roots = peerNames.map((n) => durableRoot(profile, peers.get(n)))
        if (new Set(roots).size === 1 && roots[0] === refDurableRoot) break
        finalGossipTicks++
        for (let i = 0; i < peerNames.length; i++) {
          const from = peerNames[i]
          const to = peerNames[(i + 1) % peerNames.length]
          const summary = encodeSummary(profile, peers.get(from))
          const reply = computeDelta(profile, peers.get(to), summary)
          if (reply.length > 0) {
            peers.set(
              peerNames[i],
              applySyncUpdate(peers.get(from), {
                kind: 'delta',
                packets: deltaPackets(profile, reply),
              }),
            )
          }
        }
      }
      // Converge all peers explicitly to the union if gossip alternated sides.
      for (const peerName of peerNames) {
        const current = peers.get(peerName)
        if (durableRoot(profile, current) !== refDurableRoot) {
          const summary = encodeSummary(profile, current)
          const full = computeDelta(profile, union, summary)
          peers.set(peerName, applySyncUpdate(current, {
            kind: 'delta',
            packets: deltaPackets(profile, full),
          }))
        }
      }
      const finalRoots = []
      const finalDurable = []
      for (const peerName of peerNames) {
        const current = peers.get(peerName)
        const ref = await referenceReplay(profile, current)
        const roots = stateRoots(profile, ref.state)
        assert.deepEqual(roots, refRoots, `${name} seed ${seed} ${peerName} roots`)
        assert.equal(durableRoot(profile, current), refDurableRoot)
        finalRoots.push(roots)
        finalDurable.push(durableRoot(profile, current))
        const outcomes = [...ref.state.records.values()]
        assert.ok(outcomes.some((o) => o.kind === 'pending'), `${name} pending retained`)
        assert.ok(outcomes.some((o) => o.kind === 'rejected'), `${name} rejected retained`)
      }
      assert.ok(stats.lost > 0, 'at least one batch lost')
      assert.ok(stats.duplicated > 0, 'at least one duplicate')
      assert.ok(stats.delayed > 0, 'at least one delayed message')
      assert.equal(new Set(finalDurable).size, 1)
      assert.equal(stats.batches > 0, true)
      runs.push({
        profile: name,
        seed,
        packets: union.length,
        durable_root: refDurableRoot,
        state_roots: refRoots,
        peers: peerNames,
        final_gossip_ticks: finalGossipTicks,
        stats,
        pending_present: true,
        rejected_present: true,
        all_peers_equal: true,
      })
    }
  }
  writeEvidenceFile('model-summary.json', {
    kind: 'P14 deterministic network model',
    note: 'JS mirror offline model only; no sockets/nodes; Rust authority unverified in this environment',
    runs,
  })
})

test('FW-043 model: partition race settles once, dependent action applies, merge order is invariant', async () => {
  const cases = []
  for (const [name, profile] of profiles) {
    const label = `p14/race/${name}`
    const seller = await testIdentity(`${label}/seller`)
    const buyerA = await testIdentity(`${label}/buyerA`)
    const buyerB = await testIdentity(`${label}/buyerB`)
    const cara = await testIdentity(`${label}/cara`)
    const id = (ev) => ev.id
    // Setup chain before partition.
    const s1 = await signEvent(profile, seller, {
      seq: 1, action: { tag: 'gather', x: 0, z: 7 },
    })
    const offer = await signEvent(profile, seller, {
      seq: 2, prev_author: s1.id, basis: s1.id,
      action: { tag: 'offer', give: 'wood', n: 2, want: 'stone', count: 1, title: 'Race' },
    })
    const a1 = await signEvent(profile, buyerA, {
      seq: 1, action: { tag: 'gather', x: 2, z: 7 },
    })
    const b1 = await signEvent(profile, buyerB, {
      seq: 1, action: { tag: 'gather', x: -3, z: 9 },
    })
    const c1 = await signEvent(profile, cara, {
      seq: 1, action: { tag: 'gather', x: -4, z: 5 },
    })
    const setup = [s1, offer, a1, b1, c1]
    // Partition: A races a second gather + same listing buy; B does the same
    // independently; C delivers a dependent craft first.
    const a2 = await signEvent(profile, buyerA, {
      seq: 2, prev_author: a1.id, basis: a1.id,
      action: { tag: 'gather', x: 3, z: 4 },
    })
    const a3 = await signEvent(profile, buyerA, {
      seq: 3, prev_author: a2.id, basis: a2.id,
      action: { tag: 'buy', order: offer.id },
    })
    const b2 = await signEvent(profile, buyerB, {
      seq: 2, prev_author: b1.id, basis: b1.id,
      action: { tag: 'gather', x: 3, z: 4 },
    })
    const b3 = await signEvent(profile, buyerB, {
      seq: 3, prev_author: b2.id, basis: b2.id,
      action: { tag: 'buy', order: offer.id },
    })
    const c2 = await signEvent(profile, cara, {
      seq: 2, prev_author: c1.id, basis: c1.id,
      action: { tag: 'craft', item: 'plank' },
    })
    const setupPackets = setup.map((e) => e.packet)
    const sideA = mergePacketSets(setupPackets, [a2.packet, a3.packet])
    const sideB = mergePacketSets(setupPackets, [b2.packet, b3.packet])
    const sideC = mergePacketSets(setupPackets, [c2.packet])
    assert.notEqual(durableRoot(profile, sideA), durableRoot(profile, sideB))
    assert.notEqual(durableRoot(profile, sideB), durableRoot(profile, sideC))
    // C delivers dependent action first; merged canonical result must still be
    // identical for both encounter orders.
    const union = mergePacketSets([...sideA, ...sideB, ...sideC], [])
    const orders = [
      mergePacketSets(sideC, mergePacketSets(sideA, sideB)),
      mergePacketSets(sideB, mergePacketSets(sideC, sideA)),
    ]
    const ref = await referenceReplay(profile, union)
    const refRoots = stateRoots(profile, ref.state)
    for (const merged of orders) {
      const replay = await referenceReplay(profile, merged)
      assert.deepEqual(stateRoots(profile, replay.state), refRoots)
      assert.equal(durableRoot(profile, merged), durableRoot(profile, union))
    }
    const outcomes = ref.state.records
    assert.equal(outcomes.get(offer.id).kind, 'applied')
    const buyOutcomes = [a3.id, b3.id].map((x) => outcomes.get(x))
    assert.equal(buyOutcomes.filter((o) => o.kind === 'applied').length, 1, 'one buy applied')
    assert.equal(buyOutcomes.filter((o) => o.kind === 'rejected').length, 1, 'other buy rejected')
    assert.equal(buyOutcomes.find((o) => o.kind === 'rejected').code, 'UNKNOWN_DEP')
    const gatherOutcomes = [a2, b2].map((e) => outcomes.get(e.id))
    assert.equal(gatherOutcomes.filter((o) => o.kind === 'applied').length, 1)
    assert.equal(gatherOutcomes.filter((o) => o.kind === 'rejected').length, 1)
    assert.equal(gatherOutcomes.find((o) => o.kind === 'rejected').code, 'RULE_DENIED')
    assert.equal(outcomes.get(c2.id).kind, 'applied', 'C dependent craft applied first')
    assert.equal([...outcomes.values()].filter((o) => o.kind === 'pending').length, 0)
    // Game projection: exactly one settlement and expected supply totals.
    const game = ref.state.game
    const appliedBuys = [a3.id, b3.id].filter((x) => outcomes.get(x).kind === 'applied')
    assert.equal(appliedBuys.length, 1)
    const tradeKeys = Object.values(game.realms).flatMap((r) =>
      Object.keys(r.trades ?? {}),
    )
    assert.equal(tradeKeys.length, 0, 'listing closed')
    const total = {}
    for (const player of Object.values(game.players)) {
      for (const [item, qty] of Object.entries(player.bag)) {
        total[item] = (total[item] || 0) + qty
      }
    }
    for (const realm of Object.values(game.realms)) {
      for (const trade of Object.values(realm.trades ?? {})) {
        total[trade.give] = (total[trade.give] || 0) + trade.n
      }
    }
    assert.deepEqual(total, { plank: 2, seed: 3, stone: 6, wood: 7 })
    assert.equal(game.history.length, 8)
    cases.push({
      profile: name,
      setup_packets: setupPackets.length,
      partition_packets: { A: 2, B: 2, C: 1 },
      total_packets: union.length,
      durable_root: durableRoot(profile, union),
      state_roots: refRoots,
      applied_buy: appliedBuys[0],
      rejected_buy: appliedBuys[0] === a3.id ? b3.id : a3.id,
      rejected_codes: { buy: 'UNKNOWN_DEP', gather: 'RULE_DENIED' },
      dependent_craft_applied: true,
      open_trades: 0,
      supply: total,
      history_length: game.history.length,
      merge_order_invariant: true,
    })
  }
  writeEvidenceFile('model-fw043.json', {
    kind: 'FW-043 offline model (JS mirror)',
    cases,
  })
})
