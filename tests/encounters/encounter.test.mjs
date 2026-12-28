// P10 NPCs and cooperative encounters tests (FW-032, FW-033).
// Exercises src/encounters (client/test mirror of contracts/legacy-world/src/v2/encounter.rs),
// P06 motion helpers, P07 visibility helpers and the P08 economy mirror while
// Rust/WASM compilation is prohibited in this environment.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentity } from '../fixtures/identity.mjs'
import {
  ACTION_COST, MotionError, MotionWorld, checkInteraction, findRoute,
} from '../../packages/motion/src/index.ts'
import {
  ACCOUNT, accountBalance, assertConservation, ensurePlayer, grantSourceReward,
  mintGenesis, newEconomy, sourceReceiptBody, verifyOperatorTick,
} from '../economy/economy.mjs'
import { canonicalJson as codecCanonicalJson } from '../v2/codec.mjs'
import { projectItem } from '../../packages/safety/src/index.ts'
import {
  ASSIST_BONUS, CONTENT_SCHEMA, ENCOUNTER_FORMAT_VERSION, ENCOUNTER_STATE_FIELDS,
  EncounterBook, EncounterError, MAX_PARTY, MEND_HEAL, NATIVE_ASSETS, PLAYER_ATTACK,
  PLAYER_MAX_HP, canonicalJson, createEncounterView,
  deterministicPick, encounterId, expectedReward, guardDamage, journalEntry,
  npcLocation, projectEncounterJournal, projectNpcList,
  resolveTurn, rewardId, sha256Hex, simulateFramePolling, snapshotEncounter,
  restoreEncounter, strikeDamage, validateEntryPath, validateNpcInteraction,
  validateRegistry,
} from '../../packages/encounters/src/index.ts'

const WRITE = process.env.P10_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P10')
if (WRITE) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidence(name, data) {
  if (!WRITE) return
  fs.writeFileSync(
    path.join(evidenceDir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
  )
}

const REGISTRY = validateRegistry(fs.readFileSync('content/encounters/registry.json', 'utf8'))
const PROFILE = { seed: 7351, yield_rate: 1, grow: 2, commons: false, profile_type: 'open' }
const ACTORS = ['1', '2', '3', '4'].map((prefix) => prefix + 'e'.repeat(63))
const ACTOR_A = ACTORS[0]
const ACTOR_B = ACTORS[1]
const ACTOR_C = ACTORS[2]
const PROFILE_ID = 'b'.repeat(64)

function expectCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof EncounterError || err.code, `expected coded error, got ${err}`)
    assert.equal(err.code, code)
    return true
  })
}
function flatWorld(overrides = {}) {
  return new MotionWorld({ seed: PROFILE.seed, heightAt: () => 2, overrides })
}
function startEncounter(book, {
  profileType = 'open', encounterDef = 'thornmere_bramble', participants = [ACTOR_A, ACTOR_B],
  generation = 0,
} = {}) {
  const def = REGISTRY.encounters[encounterDef]
  return book.start(REGISTRY, {
    profileId: PROFILE_ID, seed: PROFILE.seed, realm: def.realm, site: def.site,
    generation, encounterDef, participants, profileType,
  })
}
function economyAdapter(state) {
  return {
    realmGroup: (realm) => state.realms[realm]?.group || null,
    verifyOperatorTick: (tick) => verifyOperatorTick(state, tick),
    grantSourceReward: (receipt) => grantSourceReward(state, receipt),
  }
}
async function signedTick(identity, index) {
  const sig = await crypto.webcrypto.subtle.sign(
    'Ed25519', identity.key,
    new TextEncoder().encode(canonicalJson(['freeworld-operator-tick', 1, identity.pk, index])),
  )
  return { operator: identity.pk, index, signature: Buffer.from(sig).toString('hex') }
}
async function signedReceipt(identity, fields) {
  const receipt = { ...fields }
  receipt.issuer = identity.pk
  const sig = await crypto.webcrypto.subtle.sign(
    'Ed25519', identity.key, new TextEncoder().encode(sourceReceiptBody(receipt)),
  )
  receipt.signature = Buffer.from(sig).toString('hex')
  return receipt
}
async function setupEconomy(profileType, authority) {
  const state = newEconomy(
    { ...PROFILE, profile_type: profileType },
    {
      profileType,
      p05Enabled: true,
      rewardAuthority: authority.pk,
    },
  )
  for (const actor of [ACTOR_A, ACTOR_B]) ensurePlayer(state, actor, 'haven')
  return state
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

test('content registry validates bounded definitions and rejects malformed content', () => {
  assert.equal(REGISTRY.schema, CONTENT_SCHEMA)
  assert.equal(REGISTRY.contentVersion, 'encounters-2026-12-27.1')
  assert.equal(Object.keys(REGISTRY.biomes).length, 3)
  assert.equal(Object.keys(REGISTRY.npcs).length, 3)
  assert.equal(Object.keys(REGISTRY.opponents).length, 4)
  assert.equal(Object.keys(REGISTRY.encounters).length, 4)
  const roles = Object.values(REGISTRY.npcs).map((n) => n.role).sort()
  assert.deepEqual(roles, ['cartographer', 'gardener', 'harbor_guide'])
  assert.equal(REGISTRY.npcs.cartographer.pointsToEncounter, 'emberkiln_echo')
  const kinds = Object.values(REGISTRY.opponents).map((o) => o.kind).sort()
  assert.deepEqual(kinds, ['guardian', 'standard', 'standard', 'standard'])
  assert.equal(REGISTRY.opponents.verdigris_colossus.stages.length, 2)
  const telegraphCodes = new Set()
  for (const opponent of Object.values(REGISTRY.opponents)) {
    for (const tele of opponent.telegraphs) telegraphCodes.add(tele.code)
  }
  assert.equal(telegraphCodes.size, 8, 'distinct telegraph machine codes')
  for (const enc of Object.values(REGISTRY.encounters)) {
    assert.ok(enc.peaceful.storyId === enc.storyId, 'peaceful story access equals combat story')
    assert.ok(enc.dropTable.length <= 4)
    for (const drop of enc.dropTable) assert.ok(NATIVE_ASSETS.includes(drop.asset))
  }
  // Bounded validation rejects malformed / executable-ish / oversized input.
  const base = JSON.parse(fs.readFileSync('content/encounters/registry.json', 'utf8'))
  expectCode(() => validateRegistry('x'.repeat(70000)), 'BAD_CONTENT')
  expectCode(() => validateRegistry({ ...base, schema: 'other' }), 'BAD_CONTENT')
  expectCode(() => validateRegistry({ ...base, extra: true }), 'BAD_CONTENT')
  const badAsset = structuredClone(base)
  badAsset.encounters[0].drop_table[0].asset = 'free-mint'
  expectCode(() => validateRegistry(badAsset), 'BAD_CONTENT')
  const badScript = structuredClone(base)
  badScript.npcs[0].script = 'alert(1)'
  expectCode(() => validateRegistry(badScript), 'BAD_CONTENT')
  const badGuardian = structuredClone(base)
  badGuardian.opponents[3].stages = badGuardian.opponents[3].stages.slice(0, 1)
  expectCode(() => validateRegistry(badGuardian), 'BAD_CONTENT')
  writeEvidence('content-validation.json', {
    contentVersion: REGISTRY.contentVersion,
    biomeCount: Object.keys(REGISTRY.biomes).length,
    npcRoles: roles,
    opponents: Object.values(REGISTRY.opponents).map((o) => ({
      id: o.id, kind: o.kind, stages: o.stages.length,
      telegraphs: o.telegraphs.map((t) => ({ code: t.code, damage: t.damage })),
    })),
    encounters: Object.values(REGISTRY.encounters).map((e) => ({
      id: e.id, realm: e.realm, site: e.site, difficulty: e.difficulty,
      drops: e.dropTable, storyId: e.storyId, peacefulSteps: e.peaceful.steps,
    })),
    rejectedCases: ['oversize', 'schema', 'unknownKey', 'unknownAsset', 'scriptKey', 'guardianPosture'],
  })
})

test('hash/canonical JSON/IDs/formulas match pinned golden vectors', () => {
  for (const s of ['', 'abc', 'freeworld', 'x'.repeat(300)]) {
    assert.equal(
      sha256Hex(s),
      crypto.createHash('sha256').update(s).digest('hex'),
      'pure JS sha256 matches node crypto',
    )
  }
  assert.equal(
    canonicalJson(['freeworld', 1, 'a', 2]),
    codecCanonicalJson(['freeworld', 1, 'a', 2]),
  )
  const id = encounterId(PROFILE_ID, 'haven', 'thornmere_grove', 0)
  assert.equal(id, 'c3db3e40a75bfb269486b98a72c27626f70f5fa0ef60978234ce5aa62e9c2fc5')
  assert.equal(
    encounterId('a'.repeat(64), 'haven', 'thornmere_grove', 0),
    '3379e1011b9d0a35150b5d453608de3c31f616a5f52cfba77839378817011076',
  )
  assert.equal(
    rewardId('3379e1011b9d0a35150b5d453608de3c31f616a5f52cfba77839378817011076', 'a'.repeat(64), 'core'),
    '149498eba4304feb36d8b0d4673e5a95503217d7bcfa52ad61024630e4928274',
  )
  assert.equal(strikeDamage(5, 0, 2), 3)
  assert.equal(strikeDamage(5, ASSIST_BONUS, 2), 5)
  assert.equal(strikeDamage(1, 0, 9), 1)
  assert.equal(guardDamage(5), 3)
  assert.equal(guardDamage(4), 2)
  assert.equal(guardDamage(1), 1)
  assert.equal(guardDamage(0), 0)
  assert.equal(PLAYER_MAX_HP, 12)
  assert.equal(PLAYER_ATTACK, 5)
  assert.equal(MEND_HEAL, 3)
  assert.equal(MAX_PARTY, 4)
  assert.equal(ENCOUNTER_FORMAT_VERSION, 1)
  assert.equal(deterministicPick(7351, id, 1, 'loot-variant', 4), 2)
  const golden = JSON.parse(fs.readFileSync('tests/encounters/golden-vectors.json', 'utf8'))
  assert.equal(golden.encounterId, id)
  assert.equal(golden.rewardIdA, rewardId(id, ACTOR_A, 'core'))
  assert.equal(golden.guard5, 3)
  assert.equal(golden.strike, 3)
  assert.equal(golden.selection, 2)
  // Balance changes require regenerating golden vectors.
  assert.equal(golden.schema, 'freeworld.encounters.golden.v1')
  assert.equal(golden.contentVersion, REGISTRY.contentVersion)
  writeEvidence('formulas.json', {
    encounterId: id,
    rewardIdA: rewardId(id, ACTOR_A, 'core'),
    strikeDamageBase: 3,
    strikeDamageAssist: 5,
    guardDamage5: 3,
    encounterStateFields: [...ENCOUNTER_STATE_FIELDS],
  })
})

test('NPC placement reproducible from seed/content version with deterministic blocked fallback; P06 reach and P07 visibility', () => {
  const world = flatWorld()
  const from = { x: 0, z: 8 }
  const loc1 = npcLocation(world, REGISTRY, PROFILE.seed, 'harbor_guide', 'haven', from)
  const loc2 = npcLocation(world, REGISTRY, PROFILE.seed, 'harbor_guide', 'haven', from)
  assert.deepEqual(loc1, loc2)
  assert.deepEqual(loc1.tile, { x: 2, z: 8 })
  assert.equal(loc1.fallbackIndex, 0)
  assert.equal(loc1.blockedAnchor, false)
  // Block the anchor tile: deterministic fallback, same result on repeat.
  const blockedWorld = flatWorld({ '2,8': 'solid' })
  const fb1 = npcLocation(blockedWorld, REGISTRY, PROFILE.seed, 'harbor_guide', 'haven', from)
  const fb2 = npcLocation(blockedWorld, REGISTRY, PROFILE.seed, 'harbor_guide', 'haven', from)
  assert.deepEqual(fb1, fb2)
  assert.equal(fb1.blockedAnchor, true)
  assert.ok(fb1.fallbackIndex >= 1)
  assert.notDeepEqual(fb1.tile, { x: 2, z: 8 })
  assert.ok(blockedWorld.isPassableCell(fb1.tile))
  assert.ok(findRoute(blockedWorld, from, fb1.tile).steps <= 64)
  // Different content version candidate order is deterministic too.
  const otherSeed = npcLocation(blockedWorld, REGISTRY, 4242, 'harbor_guide', 'haven', from)
  assert.equal(otherSeed.blockedAnchor, true)
  for (const npcId of ['harbor_guide', 'gardener', 'cartographer']) {
    const loc = npcLocation(world, REGISTRY, PROFILE.seed, npcId, 'haven', from)
    assert.ok(world.isPassableCell(loc.tile))
  }
  // P06 interaction reach + hidden content rejection.
  const interaction = validateNpcInteraction(
    world, REGISTRY, PROFILE.seed, 'harbor_guide', 'haven', { x: 1, z: 8 },
  )
  assert.equal(interaction.storyId, 'journal.guide.gathering')
  assert.equal(interaction.role, 'harbor_guide')
  assert.ok(interaction.tutorial.length >= 1)
  expectCode(
    () => validateNpcInteraction(world, REGISTRY, PROFILE.seed, 'harbor_guide', 'haven', { x: 1, z: 8 }, { hidden: true }),
    'HIDDEN_CONTENT',
  )
  expectCode(
    () => validateNpcInteraction(world, REGISTRY, PROFILE.seed, 'harbor_guide', 'haven', { x: 10, z: 8 }),
    'OUT_OF_REACH',
  )
  // P06 entry path: valid path to approach tile adjacent to site.
  const entry = validateEntryPath(world, { x: 0, z: 8 }, REGISTRY.encounters.thornmere_bramble.siteTile)
  assert.ok(entry.steps >= 1)
  assert.ok(world.isPassableCell(entry.approach))
  assert.doesNotThrow(() => checkInteraction(
    world, { x: entry.approach.x * 100, z: entry.approach.z * 100 },
    REGISTRY.encounters.thornmere_bramble.siteTile,
  ))
  expectCode(() => validateEntryPath(flatWorld({ '0,8': 'solid' }), { x: 0, z: 8 }, { x: 12, z: 12 }), 'BLOCKED_TILE')
  // P07 visibility projection filters hidden NPCs without exposing titles.
  const visible = projectNpcList(REGISTRY, 'haven')
  assert.equal(visible.length, 3)
  const hidden = projectNpcList(REGISTRY, 'haven', { moderatorHidden: new Set(['npc:gardener']) })
  const hiddenEntry = hidden.find((n) => n.id === 'npc:gardener')
  assert.equal(hiddenEntry.hidden, true)
  assert.equal(hiddenEntry.title, undefined)
  assert.equal(hiddenEntry.name, undefined)
  assert.equal(hiddenEntry.settlementRef, 'npc:gardener')
  writeEvidence('npc-affordances.json', {
    seed: PROFILE.seed,
    contentVersion: REGISTRY.contentVersion,
    anchorLocation: loc1,
    blockedFallback: fb1,
    blockedFallbackSeed4242: otherSeed,
    interactionStory: interaction.storyId,
    entryPath: entry,
    hiddenNpcProjectsToPlaceholder: true,
    p07Projection: hiddenEntry,
  })
})

test('FW-032 both profiles: Guard turns 5 into 3, duplicate winning turn yields exactly one reward receipt', async () => {
  const authority = await testIdentity('p10-fw032-authority')
  const traces = []
  for (const profileType of ['open', 'stewarded']) {
    const economy = await setupEconomy(profileType, authority)
    const adapter = economyAdapter(economy)
    mintGenesis(economy, ACTOR_A, 'wood', 1)
    const balanceBefore = structuredClone(economy.balances)
    const book = new EncounterBook()
    const id = startEncounter(book, { profileType })
    assert.equal(id, encounterId(PROFILE_ID, 'haven', 'thornmere_grove', 0))
    const tele = book.enter(id, REGISTRY)
    assert.equal(tele.code, 'THORN_LASH')
    assert.equal(tele.damage, 5)
    book.beginCollect(id)
    // Turn 1: both Guard; 5 incoming -> 3 on lowest actor ID.
    book.submitChoice(id, ACTOR_A, 1, 'guard')
    book.submitChoice(id, ACTOR_B, 1, 'guard')
    const t1 = book.resolveTurn(id, 1, REGISTRY)
    assert.equal(t1.enemyAction.rawDamage, 5)
    assert.equal(t1.enemyAction.damage, 3)
    assert.equal(t1.enemyAction.guarded, true)
    assert.equal(t1.enemyAction.target, ACTOR_A)
    assert.equal(t1.memberHp[ACTOR_A], 9)
    // Turn 2: Strike 5 - armor 2 = 3 each; duplicate Strike has one effect.
    book.beginCollect(id)
    book.submitChoice(id, ACTOR_A, 2, 'strike')
    assert.equal(book.submitChoice(id, ACTOR_B, 2, 'strike').duplicate, false)
    assert.equal(book.submitChoice(id, ACTOR_B, 2, 'strike').duplicate, true)
    const t2 = book.resolveTurn(id, 2, REGISTRY)
    assert.equal(t2.damageDealt, 6)
    assert.equal(t2.phase, 'telegraph')
    // Turn 3: winning turn, then duplicate winning turn is idempotent.
    book.beginCollect(id)
    book.submitChoice(id, ACTOR_A, 3, 'strike')
    book.submitChoice(id, ACTOR_B, 3, 'strike')
    const win = book.resolveTurn(id, 3, REGISTRY)
    assert.equal(win.won, true)
    assert.equal(win.phase, 'reward')
    assert.equal(win.damageDealt, 3)
    assert.equal(win.storyGranted, true)
    const dupWin = book.resolveTurn(id, 3, REGISTRY)
    assert.deepEqual(dupWin, win)
    const encAfterDup = book.get(id)
    assert.equal(encAfterDup.phase, 'reward')
    // Reward goes through P08 typed signed source receipt only.
    const expected = expectedReward(encAfterDup, ACTOR_A, 'core', adapter)
    assert.equal(expected.receiptId, rewardId(id, ACTOR_A, 'core'))
    assert.equal(expected.source, 'loot')
    assert.equal(expected.asset, 'fiber')
    assert.equal(expected.amount, 2)
    const receipt = await signedReceipt(authority, expected)
    // Wrong asset/amount receipt is rejected before touching economy.
    expectCode(
      () => book.claimReward(id, adapter, ACTOR_A, 'core', { ...receipt, asset: 'crystal' }),
      'REWARD_MISMATCH',
    )
    assert.equal(Object.keys(economy.usedReceipts).length, 0)
    const grant = book.claimReward(id, adapter, ACTOR_A, 'core', receipt)
    assert.equal(grant.receiptId, expected.receiptId)
    assert.equal(grant.amount, 2)
    assert.equal(accountBalance(economy, 'atlas-core', ACCOUNT.player(ACTOR_A), 'fiber'), 2)
    assert.equal(Object.keys(economy.usedReceipts).length, 1)
    expectCode(() => book.claimReward(id, adapter, ACTOR_A, 'core', receipt), 'ALREADY_REWARDED')
    assert.equal(Object.keys(economy.usedReceipts).length, 1)
    // Duplicate resolve after reward claim still does not mint again.
    assert.deepEqual(book.resolveTurn(id, 3, REGISTRY), win)
    assert.equal(Object.keys(economy.usedReceipts).length, 1)
    // Forged signature is rejected by P08 and does not mark slot rewarded.
    const receiptB = await signedReceipt(authority, expectedReward(book.get(id), ACTOR_B, 'core', adapter))
    expectCode(
      () => book.claimReward(id, adapter, ACTOR_B, 'core', { ...receiptB, signature: 'f'.repeat(128) }),
      'BAD_RECEIPT_SIGNATURE',
    )
    assert.equal(book.get(id).members[ACTOR_B].rewardedSlots.length, 0)
    // Committed wood unchanged; conservation holds.
    assert.equal(accountBalance(economy, 'atlas-core', ACCOUNT.player(ACTOR_A), 'wood'), 1)
    assert.equal(economy.balances['atlas-core'][ACCOUNT.player(ACTOR_A)].wood,
      balanceBefore['atlas-core'][ACCOUNT.player(ACTOR_A)].wood)
    const report = assertConservation(economy)
    traces.push({
      profileType,
      encounterId: id,
      guardIncoming: 5,
      guardTaken: t1.enemyAction.damage,
      duplicateStrikeIdempotent: true,
      winningTurn: win.turn,
      duplicateWinningResolveEqual: true,
      rewardReceiptId: grant.receiptId,
      rewardReceiptsInEconomy: Object.keys(economy.usedReceipts).length,
      repeatClaimCode: 'ALREADY_REWARDED',
      forgedReceiptCode: 'BAD_RECEIPT_SIGNATURE',
      fiberMinted: 2,
      woodUnchanged: 1,
      conservationDrift: 0,
      balanceReportLootMints: report.categories.loot.mints,
    })
  }
  writeEvidence('fw-032.json', {
    scenario: 'FW-032',
    guardDamage5to3: true,
    duplicateWinningTurnRewards: 1,
    profiles: traces,
  })
})

test('FW-033 both profiles: absent member blocks without timeout; rejoin same turn; remaining exit without reward or loss', async () => {
  const authority = await testIdentity('p10-fw033-authority')
  const traces = []
  for (const profileType of ['open', 'stewarded']) {
    const economy = await setupEconomy(profileType, authority)
    const adapter = economyAdapter(economy)
    mintGenesis(economy, ACTOR_A, 'wood', 3)
    mintGenesis(economy, ACTOR_B, 'stone', 2)
    const before = structuredClone(economy.balances)
    const book = new EncounterBook()
    const id = startEncounter(book, { profileType, generation: 0 })
    book.enter(id, REGISTRY)
    book.beginCollect(id)
    book.submitChoice(id, ACTOR_A, 1, 'guard')
    book.markAbsent(id, ACTOR_B)
    // No time parameter exists; absent member blocks progress, no timeout close.
    expectCode(() => book.resolveTurn(id, 1, REGISTRY), 'ABSENT_BLOCKS')
    const snapshotBeforeRejoin = snapshotEncounter(book.get(id))
    assert.equal(snapshotBeforeRejoin.phase, 'collect')
    assert.equal(snapshotBeforeRejoin.members[ACTOR_A].chosen, 'guard')
    // Disconnected member rejoins the same turn, choice preserved.
    const rejoin = book.rejoin(ACTOR_B, id)
    assert.equal(rejoin.turn, 1)
    assert.equal(rejoin.absent, false)
    assert.equal(book.get(id).members[ACTOR_A].chosen, 'guard')
    book.submitChoice(id, ACTOR_B, 1, 'strike')
    const t1 = book.resolveTurn(id, 1, REGISTRY)
    assert.equal(t1.phase, 'telegraph')
    // Next turn: member disappears again; remaining party exits without reward.
    book.beginCollect(id)
    book.markAbsent(id, ACTOR_B)
    const exitA = book.exit(id, ACTOR_A)
    assert.equal(exitA.remaining, 1)
    assert.equal(book.get(id).members[ACTOR_A].status, 'exited')
    const exitB = book.exit(id, ACTOR_B)
    assert.equal(exitB.phase, 'retreat')
    assert.equal(exitB.closedReason, 'abandoned')
    const enc = book.get(id)
    assert.equal(enc.phase, 'retreat')
    assert.equal(enc.won, false)
    assert.equal(enc.storyGranted, false)
    expectCode(() => expectedReward(enc, ACTOR_A, 'core', adapter), 'NO_REWARD')
    expectCode(() => expectedReward(enc, ACTOR_B, 'core', adapter), 'NO_REWARD')
    assert.equal(Object.keys(economy.usedReceipts).length, 0)
    assert.deepEqual(economy.balances, before, 'no item loss beyond committed spends')
    assert.equal(book.activeFor(ACTOR_A), null)
    assert.equal(book.activeFor(ACTOR_B), null)
    // Persisted intermediate state roundtrip still blocks reward claim.
    const restored = restoreEncounter(snapshotEncounter(enc))
    expectCode(() => expectedReward(restored, ACTOR_A, 'core', adapter), 'NO_REWARD')
    // New run under a new ID is allowed after exit.
    const newId = startEncounter(book, { profileType, generation: 1, participants: [ACTOR_A] })
    assert.notEqual(newId, id)
    assert.equal(book.activeFor(ACTOR_A), newId)
    traces.push({
      profileType,
      encounterId: id,
      absentBlockedCode: 'ABSENT_BLOCKS',
      rejoinSameTurn: rejoin.turn,
      rejoinPreservedChoice: true,
      abandonedPhase: exitB.phase,
      abandonedReason: exitB.closedReason,
      unearnedRewardCode: 'NO_REWARD',
      rewardReceipts: 0,
      balancesUnchanged: true,
      newRunId: newId,
      newRunDifferentId: newId !== id,
    })
  }
  writeEvidence('fw-033.json', {
    scenario: 'FW-033',
    timeoutClosesTurn: false,
    profiles: traces,
  })
})

test('guardian multi-stage and retreat give no partial boss reward; peaceful alternative grants equivalent story access', () => {
  const book = new EncounterBook()
  const id = startEncounter(book, {
    encounterDef: 'emberkiln_guardian', participants: [ACTOR_A, ACTOR_B],
  })
  const def = REGISTRY.encounters.emberkiln_guardian
  book.enter(id, REGISTRY)
  book.beginCollect(id)
  book.submitChoice(id, ACTOR_A, 1, 'strike')
  book.submitChoice(id, ACTOR_B, 1, 'strike')
  book.resolveTurn(id, 1, REGISTRY)
  book.beginCollect(id)
  book.submitChoice(id, ACTOR_A, 2, 'strike')
  book.submitChoice(id, ACTOR_B, 2, 'strike')
  const stageOut = book.resolveTurn(id, 2, REGISTRY)
  assert.equal(stageOut.stageAdvanced, true)
  assert.equal(book.get(id).enemyStage, 1)
  assert.equal(stageOut.enemyDefeated, false)
  book.beginCollect(id)
  const ex1 = book.exit(id, ACTOR_A)
  const ex2 = book.exit(id, ACTOR_B)
  assert.equal(ex1.remaining, 1)
  assert.equal(ex2.phase, 'retreat')
  const economy = newEconomy(PROFILE, { rewardAuthority: 'a'.repeat(64) })
  expectCode(() => expectedReward(book.get(id), ACTOR_A, 'heart', economyAdapter(economy)), 'NO_REWARD')
  expectCode(() => book.claimReward(id, economyAdapter(economy), ACTOR_A, 'heart', {}), 'NO_REWARD')
  assert.equal(book.get(id).storyGranted, false)
  // Peaceful alternatives for all encounters grant their story without combat.
  for (const encounterDef of ['thornmere_bramble', 'tidewash_skitter', 'emberkiln_echo', 'emberkiln_guardian']) {
    const b2 = new EncounterBook()
    const pid = startEncounter(b2, { encounterDef, participants: [ACTOR_A] })
    const encDef = REGISTRY.encounters[encounterDef]
    expectCode(
      () => b2.resolvePeaceful(pid, REGISTRY, ACTOR_A, [...encDef.peaceful.steps].reverse()),
      'BAD_PEACEFUL_STEPS',
    )
    const peaceful = b2.resolvePeaceful(pid, REGISTRY, ACTOR_A, encDef.peaceful.steps)
    assert.equal(peaceful.peaceful, true)
    assert.equal(peaceful.storyId, encDef.storyId)
    assert.equal(b2.resolvePeaceful(pid, REGISTRY, ACTOR_A, encDef.peaceful.steps).duplicate, true)
    const enc = b2.get(pid)
    assert.equal(enc.storyGranted, true)
    assert.equal(journalEntry(enc, REGISTRY).storyId, encDef.storyId)
    expectCode(() => expectedReward(enc, ACTOR_A, encDef.dropTable[0].slot, economyAdapter(economy)), 'NO_REWARD')
  }
  writeEvidence('boss-peaceful.json', {
    guardianEncounterId: id,
    stageAdvancedWithoutBossReward: stageOut.stageAdvanced,
    retreatPhase: ex2.phase,
    partialBossReward: 'NO_REWARD',
    peacefulEncounters: ['thornmere_bramble', 'tidewash_skitter', 'emberkiln_echo', 'emberkiln_guardian'],
    storyAccessEquivalent: true,
  })
})

test('turn determinism: all choice permutations and 30/120 Hz polling match; duplicate/conflict/stale rejection', () => {
  const actions = {
    [ACTOR_A]: 'strike', [ACTOR_B]: 'assist', [ACTOR_C]: 'guard',
  }
  const orders = permutations(Object.entries(actions))
  const outcomes = []
  const snapshots = []
  for (const order of orders) {
    const book = new EncounterBook()
    const id = startEncounter(book, {
      participants: [ACTOR_A, ACTOR_B, ACTOR_C], encounterDef: 'tidewash_skitter',
    })
    book.enter(id, REGISTRY)
    book.beginCollect(id)
    for (const [actor, action] of order) {
      const res = book.submitChoice(id, actor, 1, action)
      assert.equal(res.duplicate, false)
    }
    const out = book.resolveTurn(id, 1, REGISTRY)
    outcomes.push(JSON.stringify(out))
    snapshots.push(JSON.stringify(snapshotEncounter(book.get(id))))
  }
  assert.equal(new Set(outcomes).size, 1, 'all 6 permutations resolve identically')
  assert.equal(new Set(snapshots).size, 1, 'state identical across permutations')
  // Duplicate identical choice idempotent; conflict and stale turn rejected.
  const book = new EncounterBook()
  const id = startEncounter(book, { participants: [ACTOR_A, ACTOR_B] })
  book.enter(id, REGISTRY)
  book.beginCollect(id)
  book.submitChoice(id, ACTOR_A, 1, 'strike')
  assert.equal(book.submitChoice(id, ACTOR_A, 1, 'strike').duplicate, true)
  expectCode(() => book.submitChoice(id, ACTOR_A, 1, 'guard'), 'CHOICE_CONFLICT')
  expectCode(() => book.submitChoice(id, ACTOR_B, 2, 'strike'), 'STALE_TURN')
  expectCode(() => book.resolveTurn(id, 1, REGISTRY), 'PENDING_CHOICES')
  book.submitChoice(id, ACTOR_B, 1, 'guard')
  const firstOutcome = book.resolveTurn(id, 1, REGISTRY)
  assert.deepEqual(book.resolveTurn(id, 1, REGISTRY), firstOutcome)
  // Frame-rate independence: client projections never mutate engine state.
  const enc = book.get(id)
  const snapBefore = JSON.stringify(snapshotEncounter(enc))
  const view30 = simulateFramePolling(enc, REGISTRY, 30, { actor: ACTOR_A })
  const view120 = simulateFramePolling(enc, REGISTRY, 120, { actor: ACTOR_A })
  const view900 = simulateFramePolling(enc, REGISTRY, 900, { actor: ACTOR_A })
  assert.deepEqual(view30, view120)
  assert.deepEqual(view120, view900)
  assert.equal(JSON.stringify(snapshotEncounter(enc)), snapBefore)
  // Snapshot persistence continues identically.
  const restored = restoreEncounter(snapshotEncounter(enc))
  assert.deepEqual(snapshotEncounter(restored), snapshotEncounter(enc))
  book.beginCollect(id)
  restored.phase = 'collect'
  restored.members[ACTOR_A].chosen = 'strike'
  restored.members[ACTOR_B].chosen = 'guard'
  book.submitChoice(id, ACTOR_B, 2, 'guard')
  book.submitChoice(id, ACTOR_A, 2, 'strike')
  const live = book.resolveTurn(id, 2, REGISTRY)
  const restoredOut = resolveTurn(restored, 2, REGISTRY)
  assert.deepEqual(restoredOut, live)
  writeEvidence('determinism.json', {
    permutationCount: orders.length,
    uniqueOutcomes: new Set(outcomes).size,
    uniqueSnapshots: new Set(snapshots).size,
    frameRatesCompared: [30, 120, 900],
    frameViewsEqual: true,
    stateUnchangedByFrames: true,
    duplicateChoiceIdempotent: true,
    conflictCode: 'CHOICE_CONFLICT',
    staleTurnCode: 'STALE_TURN',
    snapshotRoundtripEqual: true,
  })
})

test('party rules: Open unanimous continue vote, Stewarded withdrawal, parallel run rejection and travel surrender', () => {
  // Open voluntary withdrawal requires unanimous continue vote.
  const openBook = new EncounterBook()
  const openId = startEncounter(openBook, { profileType: 'open' })
  openBook.enter(openId, REGISTRY)
  openBook.beginCollect(openId)
  const w = openBook.withdraw(openId, ACTOR_A)
  assert.equal(w.continueRequired, true)
  expectCode(() => openBook.submitChoice(openId, ACTOR_B, 1, 'guard'), 'VOTE_REQUIRED')
  expectCode(() => openBook.resolveTurn(openId, 1, REGISTRY), 'VOTE_REQUIRED')
  const vote = openBook.voteContinue(openId, ACTOR_B, true)
  assert.equal(vote.continued, true)
  assert.equal(openBook.get(openId).continueRequired, false)
  openBook.submitChoice(openId, ACTOR_B, 1, 'guard')
  const out = openBook.resolveTurn(openId, 1, REGISTRY)
  assert.equal(out.phase, 'telegraph')
  // Declined vote retreats with no reward.
  const declineBook = new EncounterBook()
  const declineId = startEncounter(declineBook, { profileType: 'open' })
  declineBook.enter(declineId, REGISTRY)
  declineBook.beginCollect(declineId)
  declineBook.withdraw(declineId, ACTOR_A)
  const declined = declineBook.voteContinue(declineId, ACTOR_B, false)
  assert.equal(declined.phase, 'retreat')
  assert.equal(declineBook.get(declineId).closedReason, 'vote_declined')
  // Stewarded voluntary withdrawal continues without vote gate.
  const stewBook = new EncounterBook()
  const stewId = startEncounter(stewBook, { profileType: 'stewarded' })
  stewBook.enter(stewId, REGISTRY)
  stewBook.beginCollect(stewId)
  const sw = stewBook.withdraw(stewId, ACTOR_A)
  assert.equal(sw.continued, true)
  assert.equal(stewBook.get(stewId).continueRequired, false)
  // Parallel participation rejected; incompatible travel deterministically surrenders.
  const book = new EncounterBook()
  const id = startEncounter(book, { encounterDef: 'thornmere_bramble' })
  expectCode(() => startEncounter(book, { generation: 1 }), 'PARALLEL_RUN')
  expectCode(
    () => book.start(REGISTRY, {
      profileId: PROFILE_ID, seed: PROFILE.seed, realm: 'haven', site: 'thornmere_grove',
      generation: 2, encounterDef: 'thornmere_bramble', participants: [ACTOR_A], profileType: 'open',
    }),
    'PARALLEL_RUN',
  )
  book.enter(id, REGISTRY)
  const surrendered = book.travelSurrender(ACTOR_A, 'ember')
  assert.equal(surrendered, id)
  assert.equal(book.get(id).members[ACTOR_A].status, 'exited')
  assert.equal(book.activeFor(ACTOR_A), null)
  assert.equal(book.activeFor(ACTOR_B), id)
  // Persisted intermediate state equals deterministic replay on a fresh book.
  const replayBook = new EncounterBook()
  const rid = startEncounter(replayBook, { encounterDef: 'thornmere_bramble' })
  replayBook.enter(rid, REGISTRY)
  replayBook.travelSurrender(ACTOR_A, 'ember')
  assert.deepEqual(snapshotEncounter(replayBook.get(rid)), snapshotEncounter(book.get(id)))
  // Travel within the same realm does not surrender.
  const same = new EncounterBook()
  const sid = startEncounter(same, {})
  assert.equal(same.travelSurrender(ACTOR_A, 'haven'), null)
  assert.equal(same.get(sid).members[ACTOR_A].status, 'active')
  writeEvidence('party-travel.json', {
    openWithdrawContinueRequired: true,
    openVoteRequiredCode: 'VOTE_REQUIRED',
    openContinueUnanimous: true,
    openDeclinedPhase: declined.phase,
    stewardedWithdrawContinued: true,
    parallelRunCode: 'PARALLEL_RUN',
    travelSurrenderEncounterId: surrendered,
    travelSurrenderStatus: book.get(id).members[ACTOR_A].status,
    deterministicReplayEqual: true,
  })
})

test('Stewarded deadline in signed receipt ticks assigns Guard to missing participant; Open rejects', async () => {
  const operator = await testIdentity('p10-operator')
  const openState = newEconomy(PROFILE, { rewardAuthority: operator.pk })
  const openAdapter = economyAdapter(openState)
  const openBook = new EncounterBook()
  const openId = startEncounter(openBook, { profileType: 'open' })
  openBook.enter(openId, REGISTRY)
  openBook.beginCollect(openId)
  const tick1 = await signedTick(operator, 1)
  expectCode(() => openBook.announceDeadline(openId, openAdapter, tick1, 5), 'STEWARDED_UNSUPPORTED')
  const stewState = newEconomy(
    { ...PROFILE, profile_type: 'stewarded' },
    { profileType: 'stewarded', p05Enabled: true, operatorKey: operator.pk, rewardAuthority: operator.pk },
  )
  ensurePlayer(stewState, ACTOR_A, 'haven')
  ensurePlayer(stewState, ACTOR_B, 'haven')
  const adapter = economyAdapter(stewState)
  const book = new EncounterBook()
  const id = startEncounter(book, { profileType: 'stewarded' })
  book.enter(id, REGISTRY)
  book.beginCollect(id)
  book.submitChoice(id, ACTOR_A, 1, 'guard')
  book.markAbsent(id, ACTOR_B)
  expectCode(() => book.resolveTurn(id, 1, REGISTRY), 'ABSENT_BLOCKS')
  // Announcement before deadline; early tick cannot assign Guard.
  const announced = book.announceDeadline(id, adapter, tick1, 5)
  assert.equal(announced.deadlineTick, 5)
  const early = await signedTick(operator, 4)
  expectCode(() => book.applyDeadlineGuard(id, adapter, early), 'TICK_BEFORE_DEADLINE')
  expectCode(() => book.resolveTurn(id, 1, REGISTRY), 'ABSENT_BLOCKS')
  const forged = { ...(await signedTick(operator, 5)), signature: '0'.repeat(128) }
  expectCode(() => book.applyDeadlineGuard(id, adapter, forged), 'BAD_TICK_SIGNATURE')
  const due = await signedTick(operator, 5)
  const assigned = book.applyDeadlineGuard(id, adapter, due)
  assert.deepEqual(assigned.assigned, [ACTOR_B])
  assert.equal(book.get(id).members[ACTOR_B].chosen, 'guard')
  assert.equal(book.get(id).members[ACTOR_B].deadlineGuard, true)
  const out = book.resolveTurn(id, 1, REGISTRY)
  assert.equal(out.phase, 'telegraph')
  // P05 disabled is explicit unsupported.
  const disabled = newEconomy(
    { ...PROFILE, profile_type: 'stewarded' },
    { profileType: 'stewarded', p05Enabled: false, operatorKey: operator.pk },
  )
  const disabledBook = new EncounterBook()
  const did = startEncounter(disabledBook, { profileType: 'stewarded' })
  disabledBook.enter(did, REGISTRY)
  disabledBook.beginCollect(did)
  expectCode(() => disabledBook.announceDeadline(did, economyAdapter(disabled), tick1, 5), 'STEWARDED_UNSUPPORTED')
  writeEvidence('stewarded-deadline.json', {
    openRejected: 'STEWARDED_UNSUPPORTED',
    p05DisabledRejected: 'STEWARDED_UNSUPPORTED',
    deadlineTick: announced.deadlineTick,
    earlyTickRejected: 'TICK_BEFORE_DEADLINE',
    forgedTickRejected: 'BAD_TICK_SIGNATURE',
    assignedGuard: assigned.assigned,
    browserTimeoutInputs: 0,
  })
})

test('end-to-end quest: guide -> encounter -> journal; tutorial/controls/focus/telegraph text alternatives and fail-retry', () => {
  const world = flatWorld()
  const guide = validateNpcInteraction(
    world, REGISTRY, PROFILE.seed, 'harbor_guide', 'haven', { x: 1, z: 8 },
  )
  assert.equal(guide.storyId, 'journal.guide.gathering')
  assert.ok(guide.tutorial.length > 0)
  const cartographer = validateNpcInteraction(
    world, REGISTRY, PROFILE.seed, 'cartographer', 'haven', { x: 2, z: 8 },
  )
  assert.equal(cartographer.pointsToEncounter, 'emberkiln_echo')
  assert.equal(cartographer.storyId, 'journal.cartographer.ruin_optional')
  const gardener = validateNpcInteraction(
    world, REGISTRY, PROFILE.seed, 'gardener', 'haven', { x: -1, z: 7 },
  )
  assert.equal(gardener.unlocks, 'seed_projects')

  const book = new EncounterBook()
  const id = startEncounter(book, { participants: [ACTOR_A, ACTOR_B] })
  const tele = book.enter(id, REGISTRY)
  book.beginCollect(id)
  const view = createEncounterView(book.get(id), REGISTRY, { actor: ACTOR_A })
  assert.equal(view.encounterName, 'Thornmere Bramble')
  assert.equal(view.controls.length, 5)
  assert.deepEqual(view.controls.map((c) => c.action), ['strike', 'guard', 'mend', 'assist', 'retreat'])
  assert.deepEqual(view.keyboardFocusOrder, ['strike', 'guard', 'mend', 'assist', 'retreat'])
  assert.equal(view.controls[0].label, 'Strike')
  assert.equal(view.controls[0].keyHint, '1')
  assert.equal(view.telegraph.code, tele.code)
  assert.ok(view.telegraph.ariaLabel.includes('THORN_LASH'))
  assert.ok(view.telegraph.ariaLabel.includes('damage 5'))
  assert.ok(view.telegraph.textAlternative.includes('icon'))
  assert.ok(view.tutorial.length >= 3)
  // Claim control request (client never signs or mints).
  book.submitChoice(id, ACTOR_A, 1, 'guard')
  book.submitChoice(id, ACTOR_B, 1, 'guard')
  book.resolveTurn(id, 1, REGISTRY)
  book.beginCollect(id)
  book.submitChoice(id, ACTOR_A, 2, 'strike')
  book.submitChoice(id, ACTOR_B, 2, 'strike')
  book.resolveTurn(id, 2, REGISTRY)
  book.beginCollect(id)
  book.submitChoice(id, ACTOR_A, 3, 'strike')
  book.submitChoice(id, ACTOR_B, 3, 'strike')
  book.resolveTurn(id, 3, REGISTRY)
  const rewardView = createEncounterView(book.get(id), REGISTRY, { actor: ACTOR_A })
  assert.equal(rewardView.journal.storyId, 'story.thornmere')
  assert.ok(rewardView.claimable.length >= 1)
  assert.equal(rewardView.claimable[0].rewardId, rewardId(id, ACTOR_A, 'core'))
  // Journal projection under P07 visibility can hide without deleting.
  const projected = projectEncounterJournal(book.get(id), REGISTRY)
  assert.equal(projected.hidden, false)
  assert.equal(projected.storyId, 'story.thornmere')
  const hiddenJournal = projectEncounterJournal(
    book.get(id), REGISTRY, { moderatorHidden: new Set([`encounter:${id}`]) },
  )
  assert.equal(hiddenJournal.hidden, true)
  assert.equal(hiddenJournal.title, undefined)
  assert.equal(hiddenJournal.settlementRef, `encounter:${id}`)
  // Retreat/fail state offers retry flow on a new run.
  const failBook = new EncounterBook()
  const failId = startEncounter(failBook, { participants: [ACTOR_A] })
  failBook.enter(failId, REGISTRY)
  failBook.beginCollect(failId)
  failBook.exit(failId, ACTOR_A)
  const failView = createEncounterView(failBook.get(failId), REGISTRY, { actor: ACTOR_A })
  assert.equal(failView.failRetry.canRetry, true)
  assert.ok(failView.failRetry.hint.length > 0)
  assert.equal(failView.journal, null)
  // P07 text helper renders hidden content as text node placeholder.
  const item = projectItem({ id: 'x', title: 'Secret' }, { surface: 'journal', moderatorHidden: new Set(['x']) })
  assert.equal(item.hidden, true)
  writeEvidence('client-quest.json', {
    guideStory: guide.storyId,
    gardenerUnlock: gardener.unlocks,
    cartographerPointsTo: cartographer.pointsToEncounter,
    encounterStory: rewardView.journal.storyId,
    controls: view.controls.map((c) => ({ action: c.action, label: c.label, keyHint: c.keyHint })),
    keyboardFocusOrder: view.keyboardFocusOrder,
    telegraphAriaLabel: view.telegraph.ariaLabel,
    tutorialSteps: view.tutorial,
    hiddenJournalProjected: true,
    failRetry: failView.failRetry,
    claimableExample: rewardView.claimable[0],
  })
})

test('engagement invariants across seeded deterministic playthroughs', () => {
  const failures = []
  const summaries = []
  for (let seed = 0; seed < 120; seed++) {
    try {
      const partySize = 1 + (seed % 4)
      const actors = [ACTOR_A, ACTOR_B, ACTOR_C, ACTORS[3]].slice(0, partySize).map((_, i) =>
        (String(i + 1).padStart(2, '0') + 'e'.repeat(62)))
      const defs = Object.keys(REGISTRY.encounters).sort()
      const encounterDef = defs[seed % defs.length]
      const book = new EncounterBook()
      const id = startEncounter(book, {
        encounterDef, participants: actors, profileType: seed % 2 ? 'stewarded' : 'open',
        generation: seed,
      })
      book.enter(id, REGISTRY)
      let turns = 0
      while (['telegraph', 'collect'].includes(book.get(id).phase) && turns < 25) {
        if (book.get(id).phase === 'telegraph') book.beginCollect(id)
        const turn = book.get(id).turn
        for (let i = 0; i < actors.length; i++) {
          const action = ['strike', 'guard', 'mend', 'assist'][(seed + turn + i) % 4]
          book.submitChoice(id, actors[i], turn, action)
        }
        const out = book.resolveTurn(id, turn, REGISTRY)
        const enc = book.get(id)
        for (const actor of actors) {
          const m = enc.members[actor]
          assert.ok(m.hp >= 0 && m.hp <= m.maxHp)
        }
        assert.ok(enc.turn <= 20)
        if (out.enemyDefeated) assert.equal(enc.phase, 'reward')
        if (out.phase === 'retreat') assert.equal(enc.won, false)
        turns += 1
      }
      summaries.push({
        seed, encounterDef, partySize, turns, phase: book.get(id).phase, won: book.get(id).won,
      })
    } catch (err) {
      failures.push({ seed, error: String(err.stack || err) })
    }
  }
  assert.deepEqual(failures, [])
  writeEvidence('seeded-playthroughs.json', {
    seeds: 120,
    failures: failures.length,
    sample: summaries.slice(0, 8),
    phases: summaries.reduce((acc, s) => {
      acc[s.phase] = (acc[s.phase] || 0) + 1
      return acc
    }, {}),
  })
})


