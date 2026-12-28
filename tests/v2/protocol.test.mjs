// P02 acceptance and protocol tests for FW-004..FW-007 and edge cases.
// Runs the JS signing/codec bridge plus a test-only normative reference mirror
// because local Rust/WASM compilation is prohibited in this environment.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentity } from '../fixtures/identity.mjs'
import {
  ACTION_TAGS, MAX_BODY_BYTES, MAX_ROUTE_STEPS, MAX_SEQ, CodecError,
  canonicalJson, decodeVerified, encodeIntent, genesisDigest, intentDomain,
  profileId, sha256Hex, signIntent, signingDomain,
} from './codec.mjs'
import {
  commit, genesisState, plan, referenceReplay, stateRoots,
} from './reference.mjs'

const fixtureDir = path.resolve('tests/fixtures/v2')
const profileFixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'profile.json'), 'utf8'))
const goldenFixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'golden-intents.json'), 'utf8'))
const profile = {
  rules_version: profileFixture.profile.rules_version,
  atlas_namespace: profileFixture.profile.atlas_namespace,
  terrain_version: profileFixture.profile.terrain_version,
  profile_type: profileFixture.profile.profile_type,
  seed: profileFixture.profile.seed,
  yield_rate: profileFixture.profile.yield_rate,
  grow: profileFixture.profile.grow,
  commons: profileFixture.profile.commons,
}
const domain = intentDomain(profile)
const alice = await testIdentity('v2/alice')
const bob = await testIdentity('v2/bob')
const cara = await testIdentity('v2/cara')
const dave = await testIdentity('v2/dave')
const writeEvidence = process.env.P02_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P02')
if (writeEvidence) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidenceFile(name, data) {
  if (!writeEvidence) return
  fs.writeFileSync(
    path.join(evidenceDir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
  )
}

function makeIntent(identity, fields) {
  return {
    domain: fields.domain ?? domain,
    author: identity.pk,
    seq: fields.seq,
    prev_author: fields.prev_author ?? null,
    basis: fields.basis ?? null,
    realm: fields.realm ?? 'haven',
    action: fields.action,
  }
}
async function signEvent(identity, fields) {
  const intent = makeIntent(identity, fields)
  const encoded = encodeIntent(profile, intent)
  const packet = await signIntent(identity, profile, intent)
  return { packet, id: encoded.id, intent }
}
async function signRawBody(identity, body) {
  const sig = await crypto.webcrypto.subtle.sign(
    'Ed25519', identity.key, Buffer.from(body, 'utf8'),
  )
  return { m: body, s: Buffer.from(sig).toString('hex') }
}
async function replay(profileValue, events) {
  return referenceReplay(profileValue, events.map((e) => e.packet ?? e))
}
function outcomesObject(state) {
  return Object.fromEntries(
    [...state.records.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(
      ([id, outcome]) => {
        if (outcome.kind === 'applied') return [id, ['applied', [...outcome.effects].sort()]]
        if (outcome.kind === 'rejected') return [id, ['rejected', outcome.code]]
        return [id, ['pending', [...outcome.missing].sort()]]
      },
    ),
  )
}
function effectsOf(state) {
  return [...state.records.entries()]
    .filter(([, o]) => o.kind === 'applied')
    .flatMap(([, o]) => o.effects)
    .sort()
}
function inventoryTotals(game) {
  const totals = {}
  for (const player of Object.values(game.players)) {
    for (const [item, qty] of Object.entries(player.bag)) {
      totals[item] = (totals[item] || 0) + qty
    }
  }
  return Object.fromEntries(Object.entries(totals).sort())
}
function permutations(items) {
  if (items.length <= 1) return [items]
  const out = []
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)]
    for (const p of permutations(rest)) out.push([items[i], ...p])
  }
  return out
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

test('profile identity, domains and golden vectors match checked-in fixtures', async () => {
  assert.equal(genesisDigest(profile), profileFixture.profile.genesis_digest)
  assert.equal(profileId(profile), profileFixture.profile.profile_id)
  assert.equal(domain, profileFixture.profile.intent_domain)
  for (const [context, expected] of Object.entries(profileFixture.profile.domains)) {
    assert.equal(signingDomain(profile, context), expected)
  }
  assert.deepEqual(ACTION_TAGS, profileFixture.constants.action_tags)
  assert.equal(MAX_BODY_BYTES, 2048)
  assert.equal(MAX_ROUTE_STEPS, 64)
  assert.equal(MAX_SEQ, 4294967295)
  assert.equal(goldenFixture.vectors.length, 21)
  for (const vector of goldenFixture.vectors) {
    const identity = vector.author_label === 'v2/alice'
      ? alice : vector.author_label === 'v2/bob' ? bob : cara
    assert.equal(identity.pk, vector.author)
    const intent = makeIntent(identity, {
      seq: vector.seq,
      prev_author: vector.prev_author,
      basis: vector.basis,
      realm: vector.realm,
      action: vector.action,
    })
    const encoded = encodeIntent(profile, intent)
    assert.equal(encoded.body, vector.expected_body, `body ${vector.name}`)
    assert.equal(encoded.id, vector.id, `id ${vector.name}`)
    const packet = await signIntent(identity, profile, intent)
    assert.equal(packet.s, vector.signature, `signature ${vector.name}`)
    const decoded = await decodeVerified(profile, packet)
    assert.equal(decoded.id, vector.id)
    assert.equal(encodeIntent(profile, decoded.intent).body, vector.expected_body)
  }
  // Decomposed Unicode normalizes to NFC before signing.
  const norm = goldenFixture.normalization
  const decomposed = await signIntent(alice, profile, makeIntent(alice, {
    seq: 1, action: { tag: 'name', text: norm.input },
  }))
  assert.equal(decomposed.m, norm.expected_body)
  assert.equal(sha256Hex(decomposed.m), norm.id)
  assert.ok(decomposed.m.includes(norm.normalized))
  assert.ok(!decomposed.m.includes('\u0301'))
  // A hand-signed non-NFC body differs from canonical re-encoding and is rejected.
  const rawNonNfc = JSON.stringify([
    2, domain, alice.pk, '1', null, null, 'haven', 'name', [norm.input],
  ]).replaceAll('\u00e9', 'e\u0301')
  const rawPacket = await signRawBody(alice, rawNonNfc)
  await assert.rejects(
    decodeVerified(profile, rawPacket),
    (error) => error instanceof CodecError && error.code === 'NON_CANONICAL',
  )
  writeEvidenceFile('profile-golden.json', {
    profile_id: profileFixture.profile.profile_id,
    domain: profileFixture.profile.intent_domain,
    golden_vectors: goldenFixture.vectors.length,
    all_golden_match: true,
    normalization_id: norm.id,
    decomposed_rejected: 'NON_CANONICAL',
  })
})

test('codec rejects malformed shapes, wrong context, bad signatures, oversized and decomposed bytes', async () => {
  const validBody = (await signEvent(alice, {
    seq: 1, action: { tag: 'gather', x: 0, z: 7 },
  })).packet
  const raw = JSON.parse(validBody.m)
  const cases = []
  // Wrong context: same body shape but presence domain, signed by the right key.
  const wrongDomain = canonicalJson([
    2, signingDomain(profile, 'presence'), alice.pk, '1', null, null, 'haven',
    'gather', [0, 7],
  ])
  cases.push([await signRawBody(alice, wrongDomain), 'BAD_DOMAIN'])
  // Different profile/domain.
  const otherProfile = { ...profile, atlas_namespace: 'other-namespace' }
  const otherDomain = canonicalJson([
    2, intentDomain(otherProfile), alice.pk, '1', null, null, 'haven',
    'gather', [0, 7],
  ])
  cases.push([await signRawBody(alice, otherDomain), 'BAD_DOMAIN'])
  // Malformed top-level field count.
  const shortBody = canonicalJson([2, domain, alice.pk, '1', null, null, 'haven', 'gather'])
  cases.push([await signRawBody(alice, shortBody), 'BAD_BODY'])
  // Extra top-level field.
  const longBody = canonicalJson([2, domain, alice.pk, '1', null, null, 'haven', 'gather', [0, 7], 9])
  cases.push([await signRawBody(alice, longBody), 'BAD_BODY'])
  // Wrong args arity and wrong arg type.
  const shortArgs = canonicalJson([2, domain, alice.pk, '1', null, null, 'haven', 'gather', [0]])
  cases.push([await signRawBody(alice, shortArgs), 'BAD_ARGS'])
  const floatArg = `[2,${JSON.stringify(domain)},${JSON.stringify(alice.pk)},"1",null,null,"haven","gather",[0.0,7]]`
  cases.push([await signRawBody(alice, floatArg), 'NON_CANONICAL'])
  // Unknown action tag.
  const badTag = canonicalJson([2, domain, alice.pk, '1', null, null, 'haven', 'mint', [100]])
  cases.push([await signRawBody(alice, badTag), 'BAD_ACTION'])
  // Missing/extra spaces and number formatting.
  const spaced = validBody.m.replaceAll(',', ', ')
  cases.push([await signRawBody(alice, spaced), 'NON_CANONICAL'])
  // Non-lowercase canonical author key.
  const upperKey = canonicalJson([
    2, domain, alice.pk.toUpperCase(), '1', null, null, 'haven', 'gather', [0, 7],
  ])
  const upperPacket = { m: upperKey, s: '0'.repeat(128) }
  cases.push([upperPacket, 'BAD_AUTHOR'])
  // Bad signature encoding and wrong signing key.
  cases.push([{ ...validBody, s: '0'.repeat(127) }, 'BAD_SIGNATURE'])
  const tampered = { ...validBody, s: validBody.s.slice(0, 127) + (validBody.s.endsWith('0') ? '1' : '0') }
  cases.push([tampered, 'BAD_SIGNATURE'])
  const spoofBody = canonicalJson([
    2, domain, bob.pk, '1', null, null, 'haven', 'gather', [0, 7],
  ])
  cases.push([await signRawBody(alice, spoofBody), 'BAD_SIGNATURE'])
  // Oversized body.
  cases.push([{ m: 'x'.repeat(MAX_BODY_BYTES + 1), s: '0'.repeat(128) }, 'TOO_LARGE'])
  // Invalid seq forms.
  cases.push([await signRawBody(alice, canonicalJson([
    2, domain, alice.pk, '01', null, null, 'haven', 'gather', [0, 7],
  ])), 'BAD_SEQ'])
  cases.push([await signRawBody(alice, canonicalJson([
    2, domain, alice.pk, 1, null, null, 'haven', 'gather', [0, 7],
  ])), 'BAD_SEQ'])
  // Invalid realm and basis rules.
  cases.push([await signRawBody(alice, canonicalJson([
    2, domain, alice.pk, '1', null, null, 'Bad Realm', 'gather', [0, 7],
  ])), 'BAD_REALM'])
  cases.push([await signRawBody(alice, canonicalJson([
    2, domain, alice.pk, '2', null, null, 'haven', 'gather', [0, 7],
  ])), 'BAD_PREV_AUTHOR'])
  cases.push([await signRawBody(alice, canonicalJson([
    2, domain, alice.pk, '2', '0'.repeat(64), null, 'haven', 'gather', [0, 7],
  ])), 'BAD_BASIS'])
  const results = []
  for (const [packet, expected] of cases) {
    try {
      await decodeVerified(profile, packet)
      assert.fail(`expected ${expected}`)
    } catch (error) {
      assert.ok(error instanceof CodecError, String(error))
      assert.equal(error.code, expected, `${expected}: ${error.message}`)
      results.push({ expected, observed: error.code })
    }
  }
  assert.ok(raw.length === 9)
  writeEvidenceFile('codec-negative.json', {
    cases: results.length,
    all_rejected: true,
    results,
  })
})

test('FW-004 duplicate and wrong-context packets: one effect, unauthenticated input mutates nothing', async () => {
  const harvest = await signEvent(alice, {
    seq: 1, action: { tag: 'gather', x: 0, z: 7 },
  })
  const once = await replay(profile, [harvest])
  const repeated = await replay(profile, [harvest, harvest, harvest])
  assert.deepEqual(stateRoots(profile, repeated.state), stateRoots(profile, once.state))
  assert.equal(Object.keys(outcomesObject(repeated.state)).length, 1)
  assert.equal(effectsOf(repeated.state).length, 1)
  assert.equal(repeated.state.game.history.length, 1)
  assert.equal(repeated.state.game.players[alice.pk].bag.wood, 3)
  // Wrong-context packet: valid Ed25519 signature over the wrong signing domain.
  const wrongBody = canonicalJson([
    2, signingDomain(profile, 'presence'), alice.pk, '1', null, null, 'haven',
    'gather', [0, 7],
  ])
  const wrong = await signRawBody(alice, wrongBody)
  const mixed = await replay(profile, [harvest, wrong, harvest])
  assert.equal(mixed.admission_errors.length, 1)
  assert.equal(mixed.admission_errors[0].code, 'BAD_DOMAIN')
  assert.equal(mixed.admission_errors[0].index, 1)
  assert.deepEqual(stateRoots(profile, mixed.state), stateRoots(profile, once.state))
  assert.equal(effectsOf(mixed.state).length, 1)
  assert.equal(mixed.state.game.history.length, 1)
  // Wrong context only: no state mutation.
  const rejected = await replay(profile, [wrong])
  assert.equal(rejected.admission_errors.length, 1)
  assert.equal(rejected.state.game.history.length, 0)
  assert.deepEqual(
    stateRoots(profile, rejected.state),
    stateRoots(profile, genesisState(profile)),
  )
  writeEvidenceFile('fw-004.json', {
    case: 'FW-004',
    duplicate_events: 3,
    unique_effects: 1,
    game_history: 1,
    wrong_context_admission_error: mixed.admission_errors[0],
    roots_equal_to_single: true,
    wrong_context_only_game_history: 0,
    wood_after_duplicates: 3,
  })
})

test('FW-005 four signed events in all 24 orders give one canonical result and zero drift', async () => {
  const e1 = await signEvent(alice, {
    seq: 1, action: { tag: 'gather', x: 0, z: 7 },
  })
  const e2 = await signEvent(alice, {
    seq: 2, prev_author: e1.id, basis: e1.id, action: { tag: 'craft', item: 'plank' },
  })
  const e3 = await signEvent(bob, {
    seq: 1, action: { tag: 'gather', x: 2, z: 7 },
  })
  const e4 = await signEvent(cara, {
    seq: 1, action: { tag: 'gather', x: 4, z: 9 },
  })
  const events = [e1, e2, e3, e4]
  const baseline = await replay(profile, events)
  const baseRoots = stateRoots(profile, baseline.state)
  const baseOutcomes = canonicalJson(outcomesObject(baseline.state))
  const baseOrder = canonicalJson(baseline.state.order)
  const baseEffects = canonicalJson(effectsOf(baseline.state))
  const baseInventory = canonicalJson(inventoryTotals(baseline.state.game))
  const baseGameRoot = baseRoots.game_root
  const report = []
  let allSame = true
  let maxDrift = 0
  for (const order of permutations(events)) {
    const run = await replay(profile, order)
    const roots = stateRoots(profile, run.state)
    const outcomes = canonicalJson(outcomesObject(run.state))
    const orderJson = canonicalJson(run.state.order)
    const effects = canonicalJson(effectsOf(run.state))
    const inventory = canonicalJson(inventoryTotals(run.state.game))
    // Unexplained item drift: any difference in normalized total inventory.
    const drift = canonicalJson(run.state.game) === canonicalJson(baseline.state.game) ? 0 : 1
    maxDrift = Math.max(maxDrift, drift)
    const same = canonicalJson(roots) === canonicalJson(baseRoots) &&
      outcomes === baseOutcomes && orderJson === baseOrder &&
      effects === baseEffects && inventory === baseInventory &&
      roots.game_root === baseGameRoot
    if (!same) allSame = false
    report.push({
      order: order.map((e) => e.id),
      game_root: roots.game_root,
      protocol_root: roots.protocol_root,
      crate_order: run.state.order,
      effects,
      inventory,
      same,
    })
  }
  assert.equal(report.length, 24)
  assert.equal(allSame, true)
  assert.equal(maxDrift, 0)
  assert.equal(baseline.state.order.length, 4)
  assert.equal(baseline.state.order[3], e2.id)
  assert.equal(baseline.state.game.history.length, 4)
  assert.deepEqual(inventoryTotals(baseline.state.game), {
    crystal: 1, plank: 2, seed: 1, stone: 3, wood: 1,
  })
  // Every output of the four-action trace is deterministic.
  const unique = new Set(report.map((r) => `${r.game_root}:${r.protocol_root}`))
  assert.equal(unique.size, 1)
  writeEvidenceFile('fw-005-permutations.json', {
    case: 'FW-005',
    permutations: report.length,
    all_same: allSame,
    max_item_drift: maxDrift,
    canonical_order: baseline.state.order,
    roots: baseRoots,
    inventory: inventoryTotals(baseline.state.game),
    event_ids: events.map((e) => e.id),
    effects: effectsOf(baseline.state),
    report,
  })
})

test('FW-006 same-author seq 2 forks: only the canonical winner and its descendants apply', async () => {
  const gen1 = await signEvent(alice, {
    seq: 1, action: { tag: 'gather', x: 0, z: 7 },
  })
  const forkA = await signEvent(alice, {
    seq: 2, prev_author: gen1.id, basis: gen1.id,
    action: { tag: 'gather', x: 2, z: 7 },
  })
  const forkB = await signEvent(alice, {
    seq: 2, prev_author: gen1.id, basis: gen1.id,
    action: { tag: 'craft', item: 'plank' },
  })
  const childA = await signEvent(alice, {
    seq: 3, prev_author: forkA.id, basis: forkA.id,
    action: { tag: 'craft', item: 'plank' },
  })
  const childB = await signEvent(alice, {
    seq: 3, prev_author: forkB.id, basis: forkB.id,
    action: { tag: 'gather', x: 2, z: 7 },
  })
  const winnerFork = forkA.id < forkB.id ? forkA : forkB
  const loserFork = forkA.id < forkB.id ? forkB : forkA
  const winnerChild = forkA.id < forkB.id ? childA : childB
  const loserChild = forkA.id < forkB.id ? childB : childA
  const events = [gen1, forkA, forkB, childA, childB]
  const baseline = await replay(profile, events)
  const baseRoots = stateRoots(profile, baseline.state)
  const baseOutcomes = canonicalJson(outcomesObject(baseline.state))
  const baseOrder = canonicalJson(baseline.state.order)
  const outcomes = outcomesObject(baseline.state)
  assert.equal(outcomes[gen1.id][0], 'applied')
  assert.equal(outcomes[winnerFork.id][0], 'applied')
  assert.equal(outcomes[loserFork.id][0], 'rejected')
  assert.equal(outcomes[loserFork.id][1], 'SEQ_CONFLICT')
  assert.equal(outcomes[winnerChild.id][0], 'applied')
  assert.equal(outcomes[loserChild.id][0], 'rejected')
  assert.equal(outcomes[loserChild.id][1], 'BAD_PREV')
  assert.equal(baseline.state.heads.get(alice.pk).seq, 3)
  assert.equal(baseline.state.heads.get(alice.pk).id, winnerChild.id)
  assert.equal(baseline.state.game.history.length, 3)
  assert.equal(baseline.state.order.length, 5)
  // All 120 arrival orders yield the same ordered IDs and outcomes.
  let allSame = true
  for (const order of permutations(events)) {
    const run = await replay(profile, order)
    const same = canonicalJson(stateRoots(profile, run.state)) === canonicalJson(baseRoots) &&
      canonicalJson(outcomesObject(run.state)) === baseOutcomes &&
      canonicalJson(run.state.order) === baseOrder
    if (!same) allSame = false
  }
  assert.equal(allSame, true)
  writeEvidenceFile('fw-006-fork.json', {
    case: 'FW-006',
    arrival_permutations: 120,
    all_same: allSame,
    ordered_ids: baseline.state.order,
    outcomes: outcomesObject(baseline.state),
    winner_fork: winnerFork.id,
    loser_fork: loserFork.id,
    winner_child: winnerChild.id,
    loser_child: loserChild.id,
    consumed_head: { author: alice.pk, ...baseline.state.heads.get(alice.pk) },
    applied_effects: effectsOf(baseline.state),
    roots: baseRoots,
    history: baseline.state.game.history,
  })
})

test('FW-007 child before parent stays pending across restart, then executes at most once', async () => {
  const parent = await signEvent(alice, {
    seq: 1, action: { tag: 'gather', x: 0, z: 7 },
  })
  const child = await signEvent(alice, {
    seq: 2, prev_author: parent.id, basis: parent.id,
    action: { tag: 'craft', item: 'plank' },
  })
  const pending = await replay(profile, [child])
  const pendingOutcomes = outcomesObject(pending.state)
  assert.deepEqual(pendingOutcomes[child.id], ['pending', [parent.id]])
  assert.equal(pending.state.order.length, 0)
  assert.equal(pending.state.game.history.length, 0)
  const pendingRoots = stateRoots(profile, pending.state)
  const pendingGameRoot = pendingRoots.game_root
  assert.equal(pendingGameRoot, stateRoots(profile, genesisState(profile)).game_root)
  assert.notEqual(pendingRoots.protocol_root, stateRoots(profile, genesisState(profile)).protocol_root)
  // Restart: persist only the verified signed packet (sanitized JSON), rebuild.
  const persisted = JSON.stringify([child.packet])
  const restarted = await referenceReplay(profile, JSON.parse(persisted))
  assert.deepEqual(stateRoots(profile, restarted.state), pendingRoots)
  const restartedOutcomes = outcomesObject(restarted.state)
  assert.deepEqual(restartedOutcomes[child.id], ['pending', [parent.id]])
  assert.equal(restarted.state.game.history.length, 0)
  // Parent arrives after restart: plan + atomic commit activates the pending child once.
  const state = restarted.state
  const plan1 = await plan(profile, state, [parent.packet])
  const report1 = commit(state, plan1)
  const afterParentOutcomes = outcomesObject(state)
  assert.equal(afterParentOutcomes[parent.id][0], 'applied')
  assert.equal(afterParentOutcomes[child.id][0], 'applied')
  assert.equal(state.order.length, 2)
  assert.equal(state.order[0], parent.id)
  assert.equal(state.order[1], child.id)
  assert.equal(state.game.history.length, 2)
  assert.equal(state.game.players[alice.pk].bag.plank, 2)
  assert.equal(state.game.players[alice.pk].bag.wood, 1)
  const childEffects = state.records.get(child.id).effects
  assert.equal(childEffects.length, 1)
  assert.equal(report1.admission_errors.length, 0)
  const afterParentRoots = stateRoots(profile, state)
  // Re-deliver the parent and child after commit: no second execution.
  const plan2 = await plan(profile, state, [parent.packet, child.packet, child.packet])
  const report2 = commit(state, plan2)
  assert.deepEqual(stateRoots(profile, state), afterParentRoots)
  assert.deepEqual(state.records.get(child.id).effects, childEffects)
  assert.equal(state.game.history.length, 2)
  assert.deepEqual(report2.changes, [])
  // Direct replay with both orders matches.
  const forward = await replay(profile, [parent, child])
  const reverse = await replay(profile, [child, parent])
  assert.deepEqual(stateRoots(profile, forward.state), afterParentRoots)
  assert.deepEqual(stateRoots(profile, reverse.state), afterParentRoots)
  writeEvidenceFile('fw-007-restart-trace.json', {
    case: 'FW-007',
    steps: [
      {
        step: 'child_before_parent',
        game_root: pendingGameRoot,
        protocol_root: pendingRoots.protocol_root,
        child_outcome: pendingOutcomes[child.id],
        game_history: 0,
      },
      {
        step: 'restart_from_persisted_packet',
        roots_equal_pending: true,
        child_outcome: restartedOutcomes[child.id],
        game_history: 0,
      },
      {
        step: 'parent_arrives_plan_commit',
        parent_outcome: afterParentOutcomes[parent.id],
        child_outcome: afterParentOutcomes[child.id],
        game_history: 2,
        order: state.order,
        child_effect_count: childEffects.length,
        roots: afterParentRoots,
      },
      {
        step: 'duplicate_parent_and_child_after_commit',
        changes: report2.changes,
        roots_unchanged: true,
        child_effect_count: 1,
        game_history: 2,
      },
    ],
    pending_roots_equal_genesis: pendingRoots.game_root === stateRoots(profile, genesisState(profile)).game_root,
    persisted_bytes: Buffer.byteLength(persisted, 'utf8'),
  })
})

test('equal-depth branches, missing dependency vs malformed, chain codes, failed spend and bad realm', async () => {
  // Equal depth roots tie-break by ascending ID.
  const rootA = await signEvent(bob, { seq: 1, action: { tag: 'name', text: 'Bob' } })
  const rootB = await signEvent(cara, { seq: 1, action: { tag: 'name', text: 'Cara' } })
  const r1 = await replay(profile, [rootA, rootB])
  const r2 = await replay(profile, [rootB, rootA])
  assert.deepEqual(stateRoots(profile, r1.state), stateRoots(profile, r2.state))
  assert.deepEqual(r1.state.order, [rootA.id, rootB.id].sort())
  // Missing dependency is pending with closure; no effect.
  const missingId = sha256Hex('missing-parent')
  const orphan = await signEvent(alice, {
    seq: 2, prev_author: missingId, basis: missingId,
    action: { tag: 'gather', x: 0, z: 7 },
  })
  const pending = await replay(profile, [orphan])
  assert.deepEqual(outcomesObject(pending.state)[orphan.id], ['pending', [missingId]])
  assert.equal(pending.state.game.history.length, 0)
  // Malformed seq 2 with null prev is rejected at admission, not admitted.
  const malformedBody = canonicalJson([
    2, domain, alice.pk, '2', null, null, 'haven', 'gather', [0, 7],
  ])
  const malformed = await signRawBody(alice, malformedBody)
  const malformedReplay = await replay(profile, [malformed])
  assert.equal(malformedReplay.admission_errors[0].code, 'BAD_PREV_AUTHOR')
  assert.equal(Object.keys(outcomesObject(malformedReplay.state)).length, 0)
  // Failed spend consumes the author slot and has no state effect.
  const failed = await signEvent(alice, {
    seq: 1, action: { tag: 'craft', item: 'plank' },
  })
  const next = await signEvent(alice, {
    seq: 2, prev_author: failed.id, basis: failed.id,
    action: { tag: 'gather', x: 0, z: 7 },
  })
  const failReplay = await replay(profile, [next, failed])
  const failOutcomes = outcomesObject(failReplay.state)
  assert.deepEqual(failOutcomes[failed.id], ['rejected', 'RULE_DENIED'])
  assert.equal(failOutcomes[next.id][0], 'applied')
  assert.equal(failReplay.state.game.history.length, 1)
  assert.equal(failReplay.state.heads.get(alice.pk).seq, 2)
  // Skipping a sequence with a present wrong prevAuthor is BAD_PREV.
  const seq1 = await signEvent(dave, { seq: 1, action: { tag: 'name', text: 'Dave' } })
  const skipped = await signEvent(dave, {
    seq: 3, prev_author: seq1.id, basis: seq1.id,
    action: { tag: 'name', text: 'Skip' },
  })
  const skipReplay = await replay(profile, [seq1, skipped])
  assert.deepEqual(outcomesObject(skipReplay.state)[skipped.id], ['rejected', 'BAD_PREV'])
  // Wrong and unknown realms reject with BAD_REALM without mutating the game.
  const wrongRealm = await signEvent(alice, {
    seq: 1, realm: 'ember', action: { tag: 'gather', x: 0, z: 7 },
  })
  const unknownRealm = await signEvent(bob, {
    seq: 1, realm: 'nowhere', action: { tag: 'gather', x: 2, z: 7 },
  })
  const realmReplay = await replay(profile, [wrongRealm, unknownRealm])
  assert.deepEqual(outcomesObject(realmReplay.state)[wrongRealm.id], ['rejected', 'BAD_REALM'])
  assert.deepEqual(outcomesObject(realmReplay.state)[unknownRealm.id], ['rejected', 'BAD_REALM'])
  assert.equal(realmReplay.state.game.history.length, 0)
  // Unknown referenced trade id is UNKNOWN_DEP.
  const wood = await signEvent(alice, {
    seq: 1, action: { tag: 'gather', x: 0, z: 7 },
  })
  const unknownOrder = await signEvent(alice, {
    seq: 2, prev_author: wood.id, basis: wood.id,
    action: { tag: 'buy', order: sha256Hex('no-such-order') },
  })
  const depReplay = await replay(profile, [wood, unknownOrder])
  assert.deepEqual(outcomesObject(depReplay.state)[unknownOrder.id], ['rejected', 'UNKNOWN_DEP'])
  // Stale plan rejection.
  const state = (await replay(profile, [wood])).state
  const stale = await plan(profile, state, [unknownOrder.packet])
  const advance = await signEvent(alice, {
    seq: 2, prev_author: wood.id, basis: wood.id,
    action: { tag: 'gather', x: 2, z: 7 },
  })
  const replacement = await plan(profile, state, [advance.packet])
  commit(state, replacement)
  assert.throws(() => commit(state, stale), (e) => e.code === 'STALE_PLAN')
  writeEvidenceFile('edge-cases.json', {
    equal_depth_order: r1.state.order,
    pending_missing: outcomesObject(pending.state),
    malformed_admission: malformedReplay.admission_errors,
    failed_spend: { outcome: failOutcomes[failed.id], history: failReplay.state.game.history.length, head: failReplay.state.heads.get(alice.pk) },
    bad_prev: outcomesObject(skipReplay.state)[skipped.id],
    bad_realms: [outcomesObject(realmReplay.state)[wrongRealm.id], outcomesObject(realmReplay.state)[unknownRealm.id]],
    unknown_dep: outcomesObject(depReplay.state)[unknownOrder.id],
    stale_plan: 'STALE_PLAN',
  })
})

test('concurrent cross-author buys have one settlement and conserve items', async () => {
  const a1 = await signEvent(alice, {
    seq: 1, action: { tag: 'gather', x: 0, z: 7 },
  })
  const offer = await signEvent(alice, {
    seq: 2, prev_author: a1.id, basis: a1.id,
    action: { tag: 'offer', give: 'wood', n: 2, want: 'stone', count: 1, title: 'Stone please' },
  })
  const b1 = await signEvent(bob, {
    seq: 1, action: { tag: 'gather', x: 2, z: 7 },
  })
  const c1 = await signEvent(cara, {
    seq: 1, action: { tag: 'gather', x: -3, z: 9 },
  })
  const buyB = await signEvent(bob, {
    seq: 2, prev_author: b1.id, basis: offer.id,
    action: { tag: 'buy', order: offer.id },
  })
  const buyC = await signEvent(cara, {
    seq: 2, prev_author: c1.id, basis: offer.id,
    action: { tag: 'buy', order: offer.id },
  })
  const events = [a1, offer, b1, c1, buyB, buyC]
  const baseline = await replay(profile, events)
  const roots = stateRoots(profile, baseline.state)
  const outcomes = outcomesObject(baseline.state)
  const appliedBuys = [buyB, buyC].filter((e) => outcomes[e.id][0] === 'applied')
  const lostBuys = [buyB, buyC].filter((e) => outcomes[e.id][0] === 'rejected')
  assert.equal(appliedBuys.length, 1)
  assert.equal(lostBuys.length, 1)
  assert.equal(outcomes[lostBuys[0].id][1], 'UNKNOWN_DEP')
  assert.equal(baseline.state.game.realms.haven.trades[offer.id], undefined)
  assert.deepEqual(inventoryTotals(baseline.state.game), { seed: 1, stone: 6, wood: 3 })
  let allSame = true
  for (const order of permutations(events)) {
    const run = await replay(profile, order)
    if (canonicalJson(stateRoots(profile, run.state)) !== canonicalJson(roots) ||
        canonicalJson(outcomesObject(run.state)) !== canonicalJson(outcomes) ||
        canonicalJson(run.state.order) !== canonicalJson(baseline.state.order)) {
      allSame = false
    }
  }
  assert.equal(allSame, true)
  writeEvidenceFile('concurrent-buys.json', {
    permutations: 720,
    all_same: allSame,
    applied_buy: appliedBuys[0].id,
    rejected_buy: { id: lostBuys[0].id, code: outcomes[lostBuys[0].id][1] },
    roots,
    inventory: inventoryTotals(baseline.state.game),
  })
})

test('1,000 seeded random traces produce equal roots, effects and order under shuffled arrival', async () => {
  const authors = [alice, bob, cara, dave]
  const coords = [[0, 7], [2, 7], [4, 9], [-3, 9], [-1, 8], [-3, 6], [3, 4], [-4, 5]]
  const actionFor = (rng, step, prevId) => {
    const r = rng()
    const [x, z] = coords[Math.floor(rng() * coords.length)]
    if (step === 0 || r < 0.28) return { tag: 'gather', x, z }
    if (r < 0.40) return { tag: 'name', text: `Scout ${step}` }
    if (r < 0.52) return { tag: 'craft', item: rng() < 0.5 ? 'plank' : 'pick' }
    if (r < 0.62) return { tag: 'home', x, z }
    if (r < 0.72) return { tag: 'build', x, z, kind: rng() < 0.5 ? 'hut' : 'farm', label: '' }
    if (r < 0.80) return { tag: 'offer', give: 'wood', n: 1, want: 'stone', count: 1, title: '' }
    if (r < 0.86) return { tag: 'join', owner: prevId || sha256Hex('nation') }
    if (r < 0.92) return { tag: 'note', x, z, text: `Trace note ${step}` }
    return { tag: 'law', closed: rng() < 0.5 }
  }
  let traces = 0
  let equalRoots = 0
  let equalEffects = 0
  let equalOrder = 0
  let admissionFailures = 0
  let totalEvents = 0
  let pendingTraces = 0
  let rejectedTraces = 0
  const ndjson = []
  for (let seed = 0; seed < 1000; seed++) {
    const rng = mulberry32(seed + 0x51f15e)
    const eventCount = 5 + Math.floor(rng() * 5)
    const events = []
    const lastByAuthor = new Map()
    const seqByAuthor = new Map()
    for (let step = 0; step < eventCount; step++) {
      const identity = authors[Math.floor(rng() * authors.length)]
      const seq = (seqByAuthor.get(identity.pk) || 0) + 1
      const prev = lastByAuthor.get(identity.pk) || null
      let basis = null
      if (seq > 1) {
        basis = prev
      } else if (events.length > 0 && rng() < 0.25) {
        basis = events[Math.floor(rng() * events.length)].id
      }
      const action = actionFor(rng, step, prev)
      try {
        const event = await signEvent(identity, {
          seq, prev_author: prev, basis, action,
        })
        events.push(event)
        seqByAuthor.set(identity.pk, seq)
        lastByAuthor.set(identity.pk, event.id)
      } catch (error) {
        // Action schema is intentionally bounded; skip only if generated text/number was invalid.
        if (error instanceof CodecError) continue
        throw error
      }
    }
    // Every fifth trace carries an orphan whose dependency is absent.
    if (seed % 5 === 0) {
      const missingId = sha256Hex(`missing-${seed}`)
      const identity = authors[seed % authors.length]
      const orphanAction = { tag: 'gather', x: 0, z: 7 }
      const orphan = await signEvent(identity, {
        seq: 2, prev_author: missingId, basis: missingId, action: orphanAction,
      })
      events.push(orphan)
    }
    // Inject a wrong-context packet and a duplicate in seeded traces.
    if (seed % 3 === 0 && events.length) {
      const victim = events[0]
      const wrongBody = canonicalJson([
        2, signingDomain(profile, 'moderation'), victim.intent.author,
        String(victim.intent.seq), victim.intent.prev_author, victim.intent.basis,
        victim.intent.realm, victim.intent.action.tag,
        (() => {
          const a = victim.intent.action
          switch (a.tag) {
            case 'gather': return [a.x, a.z]
            case 'name': return [a.text]
            case 'craft': return [a.item]
            case 'home': return [a.x, a.z]
            case 'build': return [a.x, a.z, a.kind, a.label]
            case 'offer': return [a.give, a.n, a.want, a.count, a.title]
            case 'join': return [a.owner]
            case 'note': return [a.x, a.z, a.text]
            case 'law': return [a.closed]
            default: return []
          }
        })(),
      ])
      const wrong = await signRawBody(identityForSeed(seed), wrongBody)
      events.push({ packet: wrong, id: sha256Hex(wrong.m), intent: null, invalid: true })
    }
    if (events.length && seed % 2 === 0) events.push(events[0])
    const uniqueEvents = [...new Set(events)]
    const order1 = shuffled(uniqueEvents, mulberry32(seed * 31 + 1))
    const order2 = shuffled(uniqueEvents, mulberry32(seed * 31 + 2))
    const run1 = await referenceReplay(profile, order1.map((e) => e.packet ?? e))
    const run2 = await referenceReplay(profile, order2.map((e) => e.packet ?? e))
    if (run1.admission_errors.length || run2.admission_errors.length) {
      admissionFailures += run1.admission_errors.length
    }
    const roots1 = stateRoots(profile, run1.state)
    const roots2 = stateRoots(profile, run2.state)
    const outcomes1 = canonicalJson(outcomesObject(run1.state))
    const outcomes2 = canonicalJson(outcomesObject(run2.state))
    const effects1 = canonicalJson(effectsOf(run1.state))
    const effects2 = canonicalJson(effectsOf(run2.state))
    const orderEqual = canonicalJson(run1.state.order) === canonicalJson(run2.state.order)
    if (canonicalJson(roots1) === canonicalJson(roots2)) equalRoots++
    if (effects1 === effects2 && outcomes1 === outcomes2) equalEffects++
    if (orderEqual) equalOrder++
    // No negative player balances in any trace.
    for (const player of Object.values(run1.state.game.players)) {
      for (const qty of Object.values(player.bag)) assert.ok(qty >= 0)
    }
    const hasPending = [...run1.state.records.values()].some((o) => o.kind === 'pending')
    const hasRejected = [...run1.state.records.values()].some((o) => o.kind === 'rejected')
    if (hasPending) pendingTraces++
    if (hasRejected) rejectedTraces++
    totalEvents += uniqueEvents.length
    traces++
    if (writeEvidence) {
      ndjson.push(JSON.stringify({
        seed,
        unique_events: uniqueEvents.length,
        admission_errors: run1.admission_errors.length,
        game_root: roots1.game_root,
        protocol_root: roots1.protocol_root,
        order_equal: orderEqual,
        effects_equal: effects1 === effects2 && outcomes1 === outcomes2,
        pending: hasPending,
        rejected: hasRejected,
      }))
    }
  }
  assert.equal(traces, 1000)
  assert.equal(equalRoots, 1000)
  assert.equal(equalEffects, 1000)
  assert.equal(equalOrder, 1000)
  const summary = {
    traces,
    total_unique_events: totalEvents,
    equal_roots: equalRoots,
    equal_effects_and_outcomes: equalEffects,
    equal_order: equalOrder,
    injection_admission_failures: admissionFailures,
    pending_traces: pendingTraces,
    rejected_traces: rejectedTraces,
    seeds: '0..999 (mulberry32 seeded by 0x51f15e)',
  }
  writeEvidenceFile('random-traces-summary.json', summary)
  if (writeEvidence) {
    writeEvidenceFile(
      'random-traces.ndjson',
      ndjson.join('\n') + '\n',
    )
  }
})

function identityForSeed(seed) {
  return authorsForSeed[seed % authorsForSeed.length]
}
const authorsForSeed = [alice, bob, cara, dave]
