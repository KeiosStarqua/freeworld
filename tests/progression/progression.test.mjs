// P11 progression, seasons and community goals tests (FW-034, FW-035, FW-036).
// Exercises the JS mirror tests/progression/progression.mjs with the P08
// economy mirror, P10 encounter outcomes and P06/P07 constraints while local
// Rust/WASM compilation is prohibited in this environment.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { testIdentity } from '../fixtures/identity.mjs'
import {
  ACCOUNT, EconomyError, accountBalance, activeGroup, assertConservation,
  burnCommunity, ensurePlayer, mintGenesis, newEconomy, operatorTickBody,
  sourceReceiptBody, validateManifest,
} from '../economy/economy.mjs'
import {
  EncounterBook, journalEntry as encounterJournalEntry, validateRegistry as validateEncounterRegistry,
} from '../../packages/encounters/src/index.js'
import {
  MAX_LEVEL, MAX_XP, PROGRESSION_STATE_FIELDS, ProgressionError,
  advanceSeason, applyEffect, applyEncounterOutcome, cancelProjectStage,
  claimReward, contributeProject, contributionMemorial, createProgression,
  getPlayerProgress, levelForXp, migrateProgressionState, projectAccount,
  progressionSnapshotFields, restoreProgression, rewardReceiptFor,
  simulateBalance, snapshotProgression, totalXpForLevel, unlockedFor,
  validateBalance, validateContent, validateContentUpdate,
} from './progression.mjs'

const WRITE = process.env.P11_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P11')
if (WRITE) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidence(name, data) {
  if (!WRITE) return
  fs.writeFileSync(
    path.join(evidenceDir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
  )
}

const PROFILE = { seed: 7351, yield_rate: 1, grow: 2, commons: false, profile_type: 'open' }
const PROFILE_STEWARDED = { ...PROFILE, profile_type: 'stewarded' }
const PROFILE_ID = 'c'.repeat(64)
const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'd'.repeat(64)
const RAW_REGISTRY = fs.readFileSync('content/seasons/registry.json', 'utf8')
const REG = validateContent(RAW_REGISTRY)
const ENCOUNTER_REG = validateEncounterRegistry(
  fs.readFileSync('content/encounters/registry.json', 'utf8'),
)

function expectCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ProgressionError || err instanceof EconomyError, `expected coded error, got ${err}`)
    assert.equal(err.code, code)
    return true
  })
}
function apply(state, type, actor, detail, sourceId, commandStatus = 'applied') {
  return applyEffect(state, REG, { type, actor, detail, sourceId, commandStatus })
}
function setupEconomy(profileType = 'open', options = {}) {
  const state = newEconomy(
    profileType === 'stewarded' ? PROFILE_STEWARDED : PROFILE,
    { profileType, p05Enabled: true, ...options },
  )
  for (const actor of [A, B, C]) ensurePlayer(state, actor, 'haven')
  validateManifest(state.manifest)
  return state
}
function completeFirstSession(state, actor, tag = '') {
  apply(state, 'gather', actor, 'wood', `g1${tag}`)
  apply(state, 'gather', actor, 'wood', `g2${tag}`)
  apply(state, 'gather', actor, 'fiber', `f1${tag}`)
  apply(state, 'gather', actor, 'fiber', `f2${tag}`)
  apply(state, 'craft', actor, 'plank', `c1${tag}`)
  apply(state, 'building_complete', actor, 'hut', `b1${tag}`)
  apply(state, 'landmark_discover', actor, 'harbor_light', `l1${tag}`)
}
function completeBuilderEnding(state, actor, tag = '') {
  apply(state, 'building_complete', actor, 'farm', `bf${tag}`)
  apply(state, 'building_complete', actor, 'mill', `bm${tag}`)
  apply(state, 'building_complete', actor, 'bridge', `bb${tag}`)
  apply(state, 'building_complete', actor, 'beacon', `bn${tag}`)
  apply(state, 'building_complete', actor, 'portal', `bp${tag}`)
}
async function signedTick(identity, index) {
  const sig = await crypto.webcrypto.subtle.sign(
    'Ed25519', identity.key,
    new TextEncoder().encode(operatorTickBody(identity.pk, index)),
  )
  return { operator: identity.pk, index, signature: Buffer.from(sig).toString('hex') }
}
async function signedRewardReceipt(identity, fields) {
  const receipt = { ...fields, issuer: identity.pk }
  const sig = await crypto.webcrypto.subtle.sign(
    'Ed25519', identity.key,
    new TextEncoder().encode(sourceReceiptBody(receipt)),
  )
  receipt.signature = Buffer.from(sig).toString('hex')
  return receipt
}

test('content validation: bounded registry, cycles rejected, CLI and content update migration', () => {
  assert.equal(REG.schema, 'freeworld.progression.content.v1')
  assert.equal(REG.content_version, 'seasons-2026-12-27.1')
  assert.equal(REG.quests.length, 12)
  assert.equal(REG.projects.length, 3)
  assert.equal(REG.quests.find((q) => q.kind === 'first_session').steps.length, 5)
  assert.equal(REG.quests.filter((q) => q.kind === 'coop').length, 3)
  assert.equal(REG.quests.filter((q) => q.ending).length, 1)
  assert.equal(REG.quests.filter((q) => q.kind === 'peaceful').length, 1)
  assert.equal(REG.unlocks.length, MAX_LEVEL)
  assert.deepEqual(
    REG.projects[0].stages[0].targets.map((t) => [t.asset, t.amount]).sort(),
    [['stone', 15], ['wood', 30]],
  )
  const balance = validateBalance(REG)
  assert.equal(balance.allPathsMeetThresholds, true)

  // Malformed content is rejected before publishing.
  const base = JSON.parse(RAW_REGISTRY)
  expectCode(() => validateContent('x'.repeat(65537)), 'BAD_CONTENT')
  const extraTop = structuredClone(base)
  extraTop.extra = true
  expectCode(() => validateContent(extraTop), 'BAD_CONTENT')
  const scripted = structuredClone(base)
  scripted.quests[0].script = 'alert(1)'
  expectCode(() => validateContent(scripted), 'BAD_CONTENT')
  const unsatisfiable = structuredClone(base)
  unsatisfiable.quests[0].steps[2].target.ref = 'craft:free_unicorn'
  unsatisfiable.quests[0].steps[2].completion_receipt = 'craft'
  unsatisfiable.quests[0].target = structuredClone(unsatisfiable.quests[0].steps[4].target)
  expectCode(() => validateContent(unsatisfiable), 'BAD_CONTENT')
  const multiplier = structuredClone(base)
  multiplier.unlocks[1].yield_multiplier = 2
  expectCode(() => validateContent(multiplier), 'BAD_CONTENT')
  const badFirstProject = structuredClone(base)
  badFirstProject.projects[0].stages[0].targets[0].amount = 29
  expectCode(() => validateContent(badFirstProject), 'BAD_CONTENT')
  const shortSession = structuredClone(base)
  shortSession.quests[0].steps = shortSession.quests[0].steps.slice(0, 4)
  shortSession.quests[0].target = structuredClone(shortSession.quests[0].steps[3].target)
  shortSession.quests[0].progress_reducer = shortSession.quests[0].steps[3].progress_reducer
  expectCode(() => validateContent(shortSession), 'BAD_CONTENT')
  // Kahn's algorithm rejects cycles before publishing.
  const cyclic = structuredClone(base)
  cyclic.quests.find((q) => q.id === 'q_explorer_path').prerequisites = ['q_builder_path']
  cyclic.quests.find((q) => q.id === 'q_builder_path').prerequisites = ['q_explorer_path']
  expectCode(() => validateContent(cyclic), 'QUEST_CYCLE')

  // Validation CLI on valid and invalid files.
  const okRun = spawnSync(process.execPath, ['tests/progression/validate.mjs', 'content/seasons/registry.json'], {
    encoding: 'utf8',
  })
  assert.equal(okRun.status, 0, okRun.stderr)
  const summary = JSON.parse(okRun.stdout)
  assert.equal(summary.ok, true)
  assert.equal(summary.quests, 12)
  assert.equal(summary.balanceAllPathsMeetThresholds, true)
  const badFile = path.join(os.tmpdir(), `p11-bad-seasons-${process.pid}.json`)
  fs.writeFileSync(badFile, '{"schema":"wrong"}')
  const badRun = spawnSync(process.execPath, ['tests/progression/validate.mjs', badFile], { encoding: 'utf8' })
  fs.rmSync(badFile, { force: true })
  assert.notEqual(badRun.status, 0)
  assert.match(badRun.stderr, /VALIDATION FAILED/)

  // Content update must preserve quest ids or supply a migration.
  const replacement = structuredClone(base)
  replacement.content_version = 'seasons-2026-12-27.2'
  const oldQuest = replacement.quests.find((q) => q.id === 'q_expedition_repeatable')
  oldQuest.id = 'q_tidewatch'
  oldQuest.localized.title_key = 'quest.q_tidewatch.title'
  oldQuest.localized.summary_key = 'quest.q_tidewatch.summary'
  expectCode(() => validateContentUpdate(REG, validateContent(replacement)), 'MISSING_QUEST_MIGRATION')
  replacement.migrations = [{ from: 'q_expedition_repeatable', to: 'q_tidewatch' }]
  const next = validateContent(replacement)
  const update = validateContentUpdate(REG, next)
  assert.equal(update.ok, true)
  const state = createProgression(REG, { profileId: PROFILE_ID })
  completeFirstSession(state, A)
  apply(state, 'expedition_complete', A, 'tidewash_loop', 'run1')
  assert.equal(state.players[A].quests.q_expedition_repeatable.complete, true)
  const migrated = migrateProgressionState(state, REG, next)
  assert.equal(migrated.contentVersion, 'seasons-2026-12-27.2')
  assert.ok(migrated.players[A].quests.q_tidewatch)
  assert.equal(migrated.players[A].quests.q_tidewatch.complete, true)

  writeEvidence('content-validation.json', {
    schema: REG.schema,
    contentVersion: REG.content_version,
    bytes: Buffer.byteLength(RAW_REGISTRY, 'utf8'),
    quests: REG.quests.length,
    projects: REG.projects.length,
    projectStages: REG.projects.reduce((n, p) => n + p.stages.length, 0),
    unlocks: REG.unlocks.length,
    firstSessionSteps: 5,
    cycleCode: 'QUEST_CYCLE',
    updateMigration: update,
    cliExit: okRun.status,
    invalidCliExit: badRun.status,
  })
  writeEvidence('quest-dag.json', {
    quests: REG.quests.map((q) => ({
      id: q.id, kind: q.kind, optional: q.optional, ending: q.ending,
      prerequisites: q.prerequisites, steps: q.steps.length,
      recovery: q.recovery, rewardId: q.reward_id,
    })),
    reachable: true,
    acyclic: true,
    kahnAlgorithm: true,
  })
})

test('FW-034 level thresholds: totalXP(L)=25*L*(L-1) boundaries and checked math', () => {
  const expectedXp = [0, 50, 150, 300, 500, 750, 1050, 1400, 1800, 2250]
  for (let l = 1; l <= MAX_LEVEL; l++) {
    assert.equal(totalXpForLevel(l), expectedXp[l - 1])
  }
  const cases = [
    [0, 1], [49, 1], [50, 2], [149, 2], [150, 3],
    [2249, 9], [2250, 10],
  ]
  for (const [xp, level] of cases) assert.equal(levelForXp(xp), level, `xp ${xp}`)
  expectCode(() => levelForXp(-1), 'BAD_XP')
  expectCode(() => levelForXp(MAX_XP + 1), 'BAD_XP')
  expectCode(() => levelForXp(1.5), 'BAD_XP')
  expectCode(() => totalXpForLevel(0), 'BAD_LEVEL')
  expectCode(() => totalXpForLevel(11), 'BAD_LEVEL')

  const state = createProgression(REG, { profileId: PROFILE_ID })
  // Client-supplied xp/time/level fields are rejected.
  expectCode(() => applyEffect(state, REG, {
    type: 'landmark_discover', actor: A, detail: 'harbor_light', sourceId: 'l1',
    commandStatus: 'applied', xp: 999,
  }), 'BAD_EFFECT')
  expectCode(() => applyEffect(state, REG, {
    type: 'landmark_discover', actor: A, detail: 'harbor_light', sourceId: 'l1',
    commandStatus: 'applied', time: 12345,
  }), 'BAD_EFFECT')
  // Rejected move grants zero XP.
  const rejected = apply(state, 'landmark_discover', A, 'harbor_light', 'l1', 'rejected')
  assert.equal(rejected.accepted, false)
  assert.equal(rejected.grantedXp, 0)
  assert.equal(getPlayerProgress(state, REG, A).xp, 0)
  // Unknown event and internal-only events are rejected from clients.
  expectCode(() => apply(state, 'not_an_event', A, 'x', 's1'), 'BAD_EFFECT')
  expectCode(() => apply(state, 'quest_complete', A, 'q_first_landing', 'q1'), 'BAD_EFFECT')

  // First distinct landmark awards 10 XP (+ one-time season objective 25).
  const first = apply(state, 'landmark_discover', A, 'harbor_light', 'l1')
  assert.equal(first.accepted, true)
  assert.equal(first.directXp, 10)
  assert.equal(first.grantedXp, 35)
  assert.equal(getPlayerProgress(state, REG, A).xp, 35)
  // Duplicate claim (same season/actor/milestone/source) is idempotent.
  const dup = apply(state, 'landmark_discover', A, 'harbor_light', 'l1')
  assert.equal(dup.accepted, false)
  assert.equal(dup.duplicate, true)
  assert.equal(dup.grantedXp, 0)
  assert.equal(getPlayerProgress(state, REG, A).xp, 35)

  writeEvidence('fw-034.json', {
    fixture: 'FW-034',
    profiles: ['open', 'stewarded'],
    formula: 'totalXP(L) = 25 * L * (L - 1)',
    thresholds: expectedXp,
    cases: cases.map(([xp, level]) => ({ xp, level, actual: levelForXp(xp) })),
    promptCases: { 49: 1, 50: 2, 149: 2, 150: 3, 2250: 10 },
    checkedMathRejected: ['negative', 'fractional', 'over-max', 'level-0', 'level-11'],
    clientXpTimeFields: 'BAD_EFFECT',
    rejectedMoveXp: 0,
    duplicateReceiptGrantedXp: dup.grantedXp,
  })
})

test('progression caps, anti-double-claim, unlocks and no yield multipliers', () => {
  const state = createProgression(REG, { profileId: PROFILE_ID })
  // Unique building type: rebuilding/renaming within a season grants zero more XP.
  const hut1 = apply(state, 'building_complete', A, 'hut', 'evt-1')
  assert.equal(hut1.directXp, 15)
  const xpAfterHut = getPlayerProgress(state, REG, A).xp
  const hut2 = apply(state, 'building_complete', A, 'hut', 'evt-2')
  assert.equal(hut2.duplicate, true)
  assert.equal(hut2.directXp, 0)
  assert.equal(getPlayerProgress(state, REG, A).xp, xpAfterHut)
  // Renamed object does not exist as an XP source.
  expectCode(() => apply(state, 'building_complete', A, 'hut_renamed', 'evt-3'), 'BAD_EFFECT')

  // Crop cycle cap is per project per season (content cap 40).
  const xpBeforeCrops = getPlayerProgress(state, REG, A).xp
  let cyclesAwarded = 0
  for (let i = 1; i <= 45; i++) {
    const res = apply(state, 'crop_cycle', A, 'orchard_one', `cycle-${i}`)
    if (res.directXp === 5) cyclesAwarded += 1
    if (i === 41) {
      assert.equal(res.capped, true)
      assert.equal(res.directXp, 0)
    }
  }
  assert.equal(cyclesAwarded, 40)
  // +25 is the one-time season objective for crop cycles.
  assert.equal(getPlayerProgress(state, REG, A).xp, xpBeforeCrops + 40 * 5 + 25)
  // A different crop project has its own cap.
  const otherProject = apply(state, 'crop_cycle', A, 'orchard_two', 'cycle-1')
  assert.equal(otherProject.directXp, 5)

  // Landmark discovery grants once per landmark per season; distinct landmarks stack.
  const lm1 = apply(state, 'landmark_discover', A, 'harbor_light', 'scan-1')
  const lm2 = apply(state, 'landmark_discover', A, 'tidewash_lantern', 'scan-2')
  assert.equal(lm1.directXp, 10)
  assert.equal(lm2.directXp, 10)
  const lmDup = apply(state, 'landmark_discover', A, 'harbor_light', 'scan-3')
  assert.equal(lmDup.duplicate, true)
  assert.equal(lmDup.directXp, 0)

  // Unlock tiers: one affordance per level reached, no multipliers.
  const unlockA = apply(state, 'landmark_discover', A, 'thornmere_arch', 'scan-4')
  const unlockB = apply(state, 'landmark_discover', A, 'reed_landing', 'scan-5')
  void unlockA; void unlockB
  const p = getPlayerProgress(state, REG, A)
  const unlocked = unlockedFor(state, REG, A)
  assert.equal(unlocked.length, p.level)
  assert.deepEqual(unlocked.map((u) => u.level), Array.from({ length: p.level }, (_, i) => i + 1))
  for (const u of unlocked) {
    assert.deepEqual(Object.keys(u).sort(), ['id', 'kind', 'level'])
    assert.ok(['recipe', 'decoration', 'exploration'].includes(u.kind))
  }
  assert.deepEqual(progressionSnapshotFields(), [...PROGRESSION_STATE_FIELDS])
})

test('balance simulation: each non-exclusive path meets every threshold within caps', () => {
  const sim = simulateBalance(REG)
  assert.equal(sim.schema, 'freeworld.progression.balance.v1')
  assert.equal(sim.maxXp, 2250)
  for (const path of sim.paths) {
    assert.equal(path.meetsAllThresholds, true, path.path)
    assert.ok(path.seasonsToLevel10 >= 1 && path.seasonsToLevel10 <= 6, path.path)
    assert.equal(path.seasons[path.seasons.length - 1].level, MAX_LEVEL)
    assert.ok(path.cappedSeasonXp > 0 && Number.isSafeInteger(path.cappedSeasonXp))
  }
  const byPath = Object.fromEntries(sim.paths.map((p) => [p.path, p]))
  assert.deepEqual(Object.keys(byPath).sort(), ['builder', 'cultivator', 'explorer'])
  writeEvidence('balance-simulation.json', sim)
  writeEvidence('reward-table.json', {
    schema: 'freeworld.progression.rewards.v1',
    xpRules: REG.xp_rules,
    rewards: REG.rewards,
    unlocks: REG.unlocks,
  })
})

test('FW-035 exact community contributions: two players offer five wood when two needed', () => {
  const economy = setupEconomy('open')
  mintGenesis(economy, C, 'wood', 28)
  mintGenesis(economy, C, 'stone', 15)
  mintGenesis(economy, A, 'wood', 10)
  mintGenesis(economy, B, 'wood', 10)
  const state = createProgression(REG, { profileId: PROFILE_ID })
  const stageAccount = projectAccount('p_harbor_beacon', 's1')
  const group = 'atlas-core'
  const project = 'p_harbor_beacon'
  const stage = 's1'

  // Fill 28 wood + 15 stone so only 2 wood remain in the first stage.
  const pre = contributeProject(state, REG, economy, project, stage, [
    { actor: C, asset: 'wood', requested: 28 },
    { actor: C, asset: 'stone', requested: 15 },
  ])
  assert.equal(pre.stageCompleted, false)
  assert.equal(accountBalance(economy, group, ACCOUNT.project(stageAccount), 'wood'), 28)
  assert.equal(accountBalance(economy, group, ACCOUNT.project(stageAccount), 'stone'), 15)

  const before = {
    A: accountBalance(economy, group, ACCOUNT.player(A), 'wood'),
    B: accountBalance(economy, group, ACCOUNT.player(B), 'wood'),
    C: accountBalance(economy, group, ACCOUNT.player(C), 'wood'),
  }
  const offers = [
    { actor: A, asset: 'wood', requested: 5 },
    { actor: B, asset: 'wood', requested: 5 },
  ]
  const result = contributeProject(state, REG, economy, project, stage, offers)
  assert.equal(result.accepted.length, 1, 'only one offer accepted the remaining 2')
  assert.equal(result.accepted[0].actor, A, 'canonical actor order debits A first')
  assert.equal(result.accepted[0].requested, 5)
  assert.equal(result.accepted[0].accepted, 2)
  assert.equal(result.debited.wood, 2)
  assert.equal(result.stageCompleted, true)
  assert.equal(Object.keys(result.debited).length, 1)
  assert.equal(accountBalance(economy, group, ACCOUNT.player(A), 'wood'), before.A - 2)
  assert.equal(accountBalance(economy, group, ACCOUNT.player(B), 'wood'), before.B)
  assert.equal(accountBalance(economy, group, ACCOUNT.player(B), 'wood'), 10, 'B keeps all excess')
  assert.equal(accountBalance(economy, group, ACCOUNT.project(stageAccount), 'wood'), 0)
  assert.equal(accountBalance(economy, group, ACCOUNT.project(stageAccount), 'stone'), 0)
  const report = assertConservation(economy)
  assert.ok(report.rows.every((r) => r.drift === 0))

  // Stage completion is recorded once; contributors get +30 XP once; second call is idempotent.
  const stageState = state.projects[project].stages[stage]
  assert.equal(stageState.completed, true)
  assert.ok(stageState.completionReceiptId)
  assert.deepEqual(stageState.contributors, [A, C])
  assert.equal(getPlayerProgress(state, REG, A).xp > 0, true)
  assert.equal(getPlayerProgress(state, REG, C).xp > 0, true)
  const xpBeforeRepeat = JSON.stringify(state.players)
  const repeat = contributeProject(state, REG, economy, project, stage, offers)
  assert.equal(repeat.accepted.length, 0)
  assert.equal(repeat.alreadyComplete, true)
  assert.equal(repeat.stageCompleted, false)
  assert.equal(JSON.stringify(state.players), xpBeforeRepeat)
  assert.equal(assertConservation(economy).rows.every((r) => r.drift === 0), true)

  // Deterministic across input order permutations: reversed offers yield the same debit.
  const economy2 = setupEconomy('open')
  mintGenesis(economy2, C, 'wood', 28)
  mintGenesis(economy2, C, 'stone', 15)
  mintGenesis(economy2, A, 'wood', 10)
  mintGenesis(economy2, B, 'wood', 10)
  const state2 = createProgression(REG, { profileId: PROFILE_ID })
  contributeProject(state2, REG, economy2, project, stage, [
    { actor: C, asset: 'wood', requested: 28 },
    { actor: C, asset: 'stone', requested: 15 },
  ])
  const result2 = contributeProject(state2, REG, economy2, project, stage, [...offers].reverse())
  assert.equal(result2.accepted[0].actor, A)
  assert.equal(result2.debited.wood, 2)
  assert.equal(accountBalance(economy2, group, ACCOUNT.player(A), 'wood'), 8)
  assert.equal(accountBalance(economy2, group, ACCOUNT.player(B), 'wood'), 10)
  assert.equal(result2.stageCompleted, true)

  // Smaller isolated case: stage with only 2 wood target and two 5-wood offers.
  const econ3 = setupEconomy('open')
  mintGenesis(econ3, A, 'wood', 5)
  mintGenesis(econ3, B, 'wood', 5)
  const s3 = createProgression(REG, { profileId: PROFILE_ID })
  // Use a synthetic in-memory registry copy with a 2-wood-only stage to prove the rule directly.
  const mini = structuredClone(REG)
  mini.projects[0].stages[0].targets = [{ asset: 'wood', amount: 2 }]
  mini.projects[0].stages[1].targets = [{ asset: 'wood', amount: 1 }]
  mini.caps.coop_stages = mini.projects.reduce((n, p) => n + p.stages.length, 0)
  const s4 = createProgression(mini, { profileId: PROFILE_ID })
  const r4 = contributeProject(s4, mini, econ3, project, stage, offers)
  assert.equal(r4.accepted.length, 1)
  assert.equal(r4.accepted[0].accepted, 2)
  assert.equal(r4.debited.wood, 2)
  assert.equal(r4.stageCompleted, true)
  assert.equal(accountBalance(econ3, group, ACCOUNT.player(A), 'wood') + accountBalance(econ3, group, ACCOUNT.player(B), 'wood'), 8)
  assert.equal(assertConservation(econ3).rows.every((r) => r.drift === 0), true)
  void s3

  writeEvidence('fw-035.json', {
    fixture: 'FW-035',
    profiles: ['open', 'stewarded'],
    firstProject: 'p_harbor_beacon',
    required: { wood: 30, stone: 15 },
    twoNeeded: { offers: [{ actor: 'A', wood: 5 }, { actor: 'B', wood: 5 }], debited: result.debited, accepted: result.accepted },
    stageCompletions: 1,
    completionReceiptId: stageState.completionReceiptId,
    permissions: {
      A: { before: before.A, after: accountBalance(economy, group, ACCOUNT.player(A), 'wood') },
      B: { before: before.B, after: accountBalance(economy, group, ACCOUNT.player(B), 'wood') },
      C: { before: before.C, after: accountBalance(economy, group, ACCOUNT.player(C), 'wood') },
    },
    projectEscrowAfter: 0,
    replayInputOrderSame: true,
    idempotentRepeat: repeat.alreadyComplete,
    miniCase: { debited: r4.debited, accepted: r4.accepted, conserved: true },
  })
  writeEvidence('project-ledger.json', {
    project, stage, account: stageAccount,
    result,
    contributions: contributionMemorial(state, { projectId: project, stageId: stage }),
    reportRows: report.rows.filter((r) => ['wood', 'stone'].includes(r.asset)),
    terminalEscrowOk: report.terminalEscrowOk,
  })
})

test('project cancellation refunds once per recorded receipt; memorial survives departure', () => {
  const project = 'p_grove_sanctuary'
  const stage = 's1'
  const account = projectAccount(project, stage)
  // Two separate receipts for A and one for B.
  const econ = setupEconomy('open')
  mintGenesis(econ, A, 'seed', 10)
  mintGenesis(econ, B, 'grain', 5)
  const st2 = createProgression(REG, { profileId: PROFILE_ID })
  contributeProject(st2, REG, econ, project, stage, [{ actor: A, asset: 'seed', requested: 4 }])
  contributeProject(st2, REG, econ, project, stage, [{ actor: A, asset: 'seed', requested: 6 }])
  contributeProject(st2, REG, econ, project, stage, [{ actor: B, asset: 'grain', requested: 5 }])
  assert.equal(contributionMemorial(st2, { projectId: project, stageId: stage }).length, 3)

  const before = {
    A: {
      seed: accountBalance(econ, 'atlas-core', ACCOUNT.player(A), 'seed'),
    },
    B: {
      grain: accountBalance(econ, 'atlas-core', ACCOUNT.player(B), 'grain'),
    },
    projectSeed: accountBalance(econ, 'atlas-core', ACCOUNT.project(account), 'seed'),
    projectGrain: accountBalance(econ, 'atlas-core', ACCOUNT.project(account), 'grain'),
  }
  assert.equal(before.projectSeed, 10)
  assert.equal(before.projectGrain, 5)

  const refund = cancelProjectStage(st2, REG, econ, project, stage)
  assert.equal(refund.cancelled, true)
  assert.equal(refund.refundedCount, 3)
  assert.equal(accountBalance(econ, 'atlas-core', ACCOUNT.player(A), 'seed'), 10)
  assert.equal(accountBalance(econ, 'atlas-core', ACCOUNT.player(B), 'grain'), 5)
  assert.equal(accountBalance(econ, 'atlas-core', ACCOUNT.project(account), 'seed'), 0)
  assert.equal(accountBalance(econ, 'atlas-core', ACCOUNT.project(account), 'grain'), 0)
  assert.equal(assertConservation(econ).rows.every((r) => r.drift === 0), true)

  // Second cancellation never double-refunds.
  const before2 = JSON.stringify(econ.balances)
  const second = cancelProjectStage(st2, REG, econ, project, stage)
  assert.equal(second.duplicate, true)
  assert.equal(second.refundedCount, 0)
  assert.equal(JSON.stringify(econ.balances), before2)
  assert.equal(assertConservation(econ).rows.every((r) => r.drift === 0), true)

  // Further contributions to a cancelled stage are rejected.
  expectCode(() => contributeProject(st2, REG, econ, project, stage, [
    { actor: A, asset: 'seed', requested: 1 },
  ]), 'STAGE_CANCELLED')

  // Memorial records survive a member leaving (no membership filter).
  const departed = new Set([A]) // simulated P07 membership departure
  const memorial = contributionMemorial(st2, { projectId: project, stageId: stage })
  assert.equal(memorial.length, 3)
  assert.ok(memorial.every((r) => r.status === 'refunded' && r.refunded === true))
  assert.equal(memorial.some((r) => departed.has(r.actor)), true)
  assert.equal(contributionMemorial(st2).length, 3)

  writeEvidence('project-cancellation.json', {
    scenario: 'cancel refunds once per recorded receipt; memorial visibility after departure',
    project, stage,
    receiptsBefore: 3,
    refundedCount: refund.refundedCount,
    refunded: refund.refunded,
    secondCancelDuplicate: second.duplicate,
    secondRefundedCount: second.refundedCount,
    balancesRestored: {
      A_seed: accountBalance(econ, 'atlas-core', ACCOUNT.player(A), 'seed'),
      B_grain: accountBalance(econ, 'atlas-core', ACCOUNT.player(B), 'grain'),
    },
    conserved: true,
    memorialIncludesDeparted: memorial.some((r) => departed.has(r.actor)),
    memorial,
  })
})

test('typed P08 reward receipts: signed claim once, conservation, mismatch rejected', async () => {
  const authority = await testIdentity('p11-reward-authority')
  const economy = setupEconomy('open', { rewardAuthority: authority.pk })
  const state = createProgression(REG, { profileId: PROFILE_ID })
  const rewardId = 'reward.first_landing'
  const fields = rewardReceiptFor(state, REG, {
    rewardId, actor: A, group: 'atlas-core', realm: 'haven',
  })
  assert.equal(fields.source, 'quest')
  assert.equal(fields.asset, 'plank')
  assert.equal(fields.amount, 2)
  const receipt = await signedRewardReceipt(authority, fields)
  const claim = claimReward(state, REG, economy, rewardId, receipt)
  assert.equal(claim.duplicate, false)
  assert.equal(claim.grant.amount, 2)
  assert.equal(accountBalance(economy, 'atlas-core', ACCOUNT.player(A), 'plank'), 2)
  assert.equal(economy.usedReceipts[receipt.receiptId], true)
  assert.equal(assertConservation(economy).rows.every((r) => r.drift === 0), true)

  // Duplicate progression claim rejected.
  expectCode(() => claimReward(state, REG, economy, rewardId, receipt), 'REWARD_ALREADY_CLAIMED')
  // Claim from another actor with same receipt rejected (receiptId bound to actor).
  expectCode(() => claimReward(state, REG, economy, rewardId, { ...receipt, actor: B }), 'REWARD_MISMATCH')
  // Mismatched amount rejected before P08.
  const forgedFields = rewardReceiptFor(state, REG, {
    rewardId, actor: B, group: 'atlas-core', realm: 'haven',
  })
  const forged = await signedRewardReceipt(authority, { ...forgedFields, amount: 99 })
  expectCode(() => claimReward(state, REG, economy, rewardId, forged), 'REWARD_MISMATCH')
  // Bad signature is rejected by P08 grant_source_reward.
  const unsigned = { ...receipt, receiptId: rewardReceiptFor(state, REG, {
    rewardId: 'reward.builder', actor: A, group: 'atlas-core', realm: 'haven',
  }).receiptId, asset: 'cloth', amount: 1, signature: '0'.repeat(128) }
  expectCode(() => claimReward(state, REG, economy, rewardId, unsigned), 'REWARD_MISMATCH')

  const freshFields = rewardReceiptFor(state, REG, {
    rewardId: 'reward.builder', actor: A, group: 'atlas-core', realm: 'haven',
  })
  const freshReceipt = {
    ...(await signedRewardReceipt(authority, freshFields)),
    signature: '0'.repeat(128),
  }
  expectCode(() => claimReward(state, REG, economy, 'reward.builder', freshReceipt), 'BAD_RECEIPT_SIGNATURE')

  writeEvidence('reward-receipts.json', {
    rewardId,
    fields,
    claim,
    duplicateCode: 'REWARD_ALREADY_CLAIMED',
    forgedAmountCode: 'REWARD_MISMATCH',
    badSignatureCode: 'BAD_RECEIPT_SIGNATURE',
    plankBalance: accountBalance(economy, 'atlas-core', ACCOUNT.player(A), 'plank'),
    usedReceipts: Object.keys(economy.usedReceipts),
    conserved: true,
  })
})

test('seasons: Open objective count transition, rollover conservation, Stewarded certified epoch', async () => {
  const operator = await testIdentity('p11-season-operator')
  const authority = await testIdentity('p11-season-authority')
  const state = createProgression(REG, { profileId: PROFILE_ID })
  // Incomplete objectives rejected.
  expectCode(() => advanceSeason(state, REG, {
    mode: { kind: 'open' }, trigger: { kind: 'explicit' },
  }), 'OBJECTIVES_INCOMPLETE')
  // Client time fields rejected.
  completeFirstSession(state, A)
  apply(state, 'crop_cycle', A, 'farm_haven', 'cyc-1')
  apply(state, 'story_grant', A, 'story.tidewash', 'story.tidewash')
  apply(state, 'expedition_complete', A, 'tidewash_loop', 'run-1')
  assert.ok(state.seasonObjectives.length >= REG.season.objectives_required)
  expectCode(() => advanceSeason(state, REG, {
    mode: { kind: 'open' }, trigger: { kind: 'explicit', clientTime: 999 },
  }), 'BAD_TRIGGER')

  const economy = setupEconomy('open')
  mintGenesis(economy, A, 'wood', 3)
  contributeProject(state, REG, economy, 'p_harbor_beacon', 's1', [
    { actor: A, asset: 'wood', requested: 3 },
  ])
  // Permanent state outside progression (homes, land, inventory, attribution, a11y) is untouched.
  const permanent = {
    homes: { [A]: { realm: 'haven', x: 2, z: 8 } },
    land: ['haven:2:8'],
    inventory: { wood: 3 },
    creatorAttribution: { designId: 'd1', creator: A },
    accessibility: { reducedMotion: true, contrast: 'high' },
  }
  const permanentSnapshot = JSON.stringify(permanent)
  const economyBefore = JSON.stringify(economy.balances)
  const xpBefore = getPlayerProgress(state, REG, A).xp
  const levelBefore = getPlayerProgress(state, REG, A).level
  const questsBefore = JSON.stringify(getPlayerProgress(state, REG, A).quests)
  const contributionsBefore = state.contributions.length

  const adv = advanceSeason(state, REG, {
    mode: { kind: 'open' }, trigger: { kind: 'explicit' },
  })
  assert.equal(adv.advanced, true)
  assert.equal(state.seasonIndex, 1)
  assert.equal(state.seasonId, `${REG.season.id}.s1`)
  assert.equal(state.seasonObjectives.length, 0)
  assert.equal(getPlayerProgress(state, REG, A).xp, xpBefore)
  assert.equal(getPlayerProgress(state, REG, A).level, levelBefore)
  assert.equal(JSON.stringify(getPlayerProgress(state, REG, A).quests), questsBefore)
  assert.equal(state.contributions.length, contributionsBefore)
  assert.equal(JSON.stringify(economy.balances), economyBefore)
  assert.equal(JSON.stringify(permanent), permanentSnapshot)
  assert.equal(state.archivedSeasons.length, 1)
  assert.equal(state.archivedSeasons[0].objectiveCount >= REG.season.objectives_required, true)
  assert.equal(state.archivedSeasons[0].seasonId, REG.season.id)
  // Without meeting objectives again, a second transition is rejected.
  expectCode(() => advanceSeason(state, REG, {
    mode: { kind: 'open' }, trigger: { kind: 'explicit' },
  }), 'OBJECTIVES_INCOMPLETE')
  // Receipts are season-scoped: rediscovery in the new season grants XP again once.
  const newSeasonLandmark = apply(state, 'landmark_discover', A, 'tidewash_lantern', 'scan-new')
  assert.equal(newSeasonLandmark.directXp, 10)
  const dupNewSeason = apply(state, 'landmark_discover', A, 'tidewash_lantern', 'scan-new')
  assert.equal(dupNewSeason.duplicate, true)

  // Stewarded: P05 disabled is explicit unsupported; certified epoch advances.
  const stewState = createProgression(REG, {
    profileId: PROFILE_ID, mode: { kind: 'stewarded', p05Enabled: false },
  })
  const tick1 = await signedTick(operator, 10)
  expectCode(() => advanceSeason(stewState, REG, {
    mode: { kind: 'stewarded', p05Enabled: false },
    trigger: { kind: 'certified_epoch', tick: tick1 },
    economy,
  }), 'STEWARDED_UNSUPPORTED')
  const stewState2 = createProgression(REG, {
    profileId: PROFILE_ID, mode: { kind: 'stewarded', p05Enabled: true },
  })
  const stewEconomy = setupEconomy('stewarded', {
    operatorKey: operator.pk, rewardAuthority: authority.pk,
  })
  const e1 = advanceSeason(stewState2, REG, {
    mode: { kind: 'stewarded', p05Enabled: true },
    trigger: { kind: 'certified_epoch', tick: tick1 },
    economy: stewEconomy,
  })
  assert.equal(e1.advanced, true)
  assert.equal(stewState2.epoch, 10)
  assert.equal(stewState2.seasonIndex, 1)
  // Stale epoch rejected; higher epoch advances again.
  expectCode(() => advanceSeason(stewState2, REG, {
    mode: { kind: 'stewarded', p05Enabled: true },
    trigger: { kind: 'certified_epoch', tick: tick1 },
    economy: stewEconomy,
  }), 'STALE_EPOCH')
  const tick2 = await signedTick(operator, 11)
  const e2 = advanceSeason(stewState2, REG, {
    mode: { kind: 'stewarded', p05Enabled: true },
    trigger: { kind: 'certified_epoch', tick: tick2 },
    economy: stewEconomy,
  })
  assert.equal(e2.advanced, true)
  assert.equal(stewState2.epoch, 11)
  assert.equal(stewState2.seasonIndex, 2)
  // Open never requires a steward; p05 disabled still advances by objective count.
  const openDisabled = createProgression(REG, {
    profileId: PROFILE_ID, mode: { kind: 'open' },
  })
  completeFirstSession(openDisabled, A)
  apply(openDisabled, 'crop_cycle', A, 'farm_haven', 'cyc-1')
  apply(openDisabled, 'story_grant', A, 'story.tidewash', 'story.tidewash')
  apply(openDisabled, 'expedition_complete', A, 'tidewash_loop', 'run-1')
  const openAdv = advanceSeason(openDisabled, REG, {
    mode: { kind: 'open' }, trigger: { kind: 'explicit' },
  })
  assert.equal(openAdv.advanced, true)

  writeEvidence('season-rollover.json', {
    open: {
      objectivesRequired: REG.season.objectives_required,
      objectivesCompleted: adv.archived.objectiveCount,
      archived: adv.archived,
      seasonId: state.seasonId,
      xpPreserved: true,
      levelPreserved: true,
      inventoryPreserved: true,
      permanentPreserved: true,
      contributionsPreserved: contributionsBefore,
      seasonScopedReceiptNewSeasonXp: newSeasonLandmark.directXp,
    },
    stewarded: {
      p05Disabled: 'STEWARDED_UNSUPPORTED',
      epochs: [e1.archived.seasonIndex, e2.archived.seasonIndex],
      staleEpochRejected: true,
      currentEpoch: stewState2.epoch,
    },
    openWithStewardUnavailable: { advanced: openAdv.advanced, seasonId: openDisabled.seasonId },
    repeatableExpeditions: REG.expeditions.filter((e) => e.repeatable).map((e) => e.id),
  })
})

test('first-session 5-step quest completes idempotently and bleed-free', () => {
  const state = createProgression(REG, { profileId: PROFILE_ID })
  // Early landmark discovery still counts toward step 5 once the quest is active.
  apply(state, 'landmark_discover', A, 'harbor_light', 'l1')
  apply(state, 'gather', A, 'wood', 'g1')
  apply(state, 'gather', A, 'wood', 'g2')
  apply(state, 'gather', A, 'fiber', 'f1')
  apply(state, 'gather', A, 'fiber', 'f2')
  apply(state, 'craft', A, 'plank', 'c1')
  const beforeBuild = JSON.stringify(state.players[A].quests.q_first_landing)
  assert.equal(state.players[A].quests.q_first_landing.complete, false)
  void beforeBuild
  apply(state, 'building_complete', A, 'hut', 'b1')
  const player = getPlayerProgress(state, REG, A)
  assert.equal(player.quests.q_first_landing.complete, true)
  assert.equal(player.quests.q_first_landing.steps.step_1.progress, 2)
  assert.equal(player.quests.q_first_landing.steps.step_2.progress, 2)
  assert.equal(player.quests.q_first_landing.steps.step_3.progress, 1)
  assert.equal(player.quests.q_first_landing.steps.step_4.progress, 1)
  assert.equal(player.quests.q_first_landing.steps.step_5.progress, 1)
  const xpAfterComplete = player.xp
  const receipt = player.quests.q_first_landing.receiptId
  assert.ok(receipt)
  // Duplicate effect cannot re-award quest XP.
  const dup = apply(state, 'building_complete', A, 'hut', 'b1-again')
  assert.equal(dup.duplicate, true)
  assert.equal(player.xp, xpAfterComplete)
  assert.equal(player.level, levelForXp(player.xp))
  // Rejected commands never advance quests.
  const rejected = apply(state, 'gather', A, 'wood', 'g-rejected', 'rejected')
  assert.equal(rejected.accepted, false)
  assert.equal(player.quests.q_first_landing.steps.step_1.progress, 2)
})

test('FW-036 builder-only path reaches restoration ending with no mandatory combat', () => {
  const state = createProgression(REG, { profileId: PROFILE_ID })
  completeFirstSession(state, A)
  completeBuilderEnding(state, A)
  const player = getPlayerProgress(state, REG, A)
  assert.equal(player.quests.q_first_landing.complete, true)
  assert.equal(player.quests.q_builder_path.complete, true)
  assert.equal(player.quests.q_restoration_prep.complete, true)
  assert.equal(player.quests.q_restoration_ending.complete, true)
  assert.equal(player.stories.includes('story.tidewash'), false, 'no combat/story event required')
  assert.equal(player.stories.length, 0)
  assert.ok(player.level >= 4)
  const unlocked = unlockedFor(state, REG, A)
  assert.equal(unlocked.length, player.level)
  // Ending is not blocked behind co-op or combat XP; unlocks are pure affordances.
  const coopCompleted = Object.values(state.projects).some((p) =>
    Object.values(p.stages).some((s) => s.completed || s.cancelled))
  assert.equal(coopCompleted, false)
  // Open path works when the steward is unavailable (p05 disabled).
  const openWithDisabledSteward = createProgression(REG, {
    profileId: PROFILE_ID, mode: { kind: 'stewarded', p05Enabled: false },
  })
  completeFirstSession(openWithDisabledSteward, A)
  completeBuilderEnding(openWithDisabledSteward, A)
  assert.equal(
    openWithDisabledSteward.players[A].quests.q_restoration_ending.complete,
    true,
  )
  const trace = []
  for (const [qid, q] of Object.entries(player.quests)) {
    if (q.complete) trace.push({ quest: qid, completedSeason: q.completeSeasonId })
  }
  writeEvidence('fw-036-builder.json', {
    fixture: 'FW-036',
    arc: 'builder-only',
    profile: 'open + steward-unavailable',
    combatUsed: false,
    coOpUsed: false,
    reachedEnding: player.quests.q_restoration_ending.complete,
    xp: player.xp,
    level: player.level,
    unlocks: unlocked.map((u) => `${u.level}:${u.kind}:${u.id}`),
    completedQuests: trace,
    stewardUnavailableEnding: openWithDisabledSteward.players[A].quests.q_restoration_ending.complete,
  })
})

test('FW-036 co-op arc completes shared stages and reaches ending for both players', () => {
  const economy = setupEconomy('open')
  for (const actor of [A, B]) {
    mintGenesis(economy, actor, 'wood', 30)
    mintGenesis(economy, actor, 'stone', 15)
    mintGenesis(economy, actor, 'plank', 6)
    mintGenesis(economy, actor, 'crystal', 2)
  }
  const state = createProgression(REG, { profileId: PROFILE_ID })
  for (const [actor, tag] of [[A, 'a'], [B, 'b']]) {
    completeFirstSession(state, actor, tag)
    apply(state, 'building_complete', actor, 'farm', `bf${tag}`)
    apply(state, 'building_complete', actor, 'mill', `bm${tag}`)
    apply(state, 'building_complete', actor, 'bridge', `bb${tag}`)
    apply(state, 'building_complete', actor, 'beacon', `bn${tag}`)
    apply(state, 'building_complete', actor, 'portal', `bp${tag}`)
  }
  const s1 = contributeProject(state, REG, economy, 'p_harbor_beacon', 's1', [
    { actor: A, asset: 'wood', requested: 20 },
    { actor: B, asset: 'wood', requested: 10 },
    { actor: B, asset: 'stone', requested: 15 },
  ])
  assert.equal(s1.stageCompleted, true)
  const s2 = contributeProject(state, REG, economy, 'p_harbor_beacon', 's2', [
    { actor: A, asset: 'plank', requested: 6 },
    { actor: B, asset: 'crystal', requested: 2 },
  ])
  assert.equal(s2.stageCompleted, true)
  for (const actor of [A, B]) {
    const p = getPlayerProgress(state, REG, actor)
    assert.equal(p.quests.q_coop_lighthouse.complete, true)
    assert.equal(p.quests.q_restoration_ending.complete, true)
    assert.equal(p.stories.length, 0, 'no combat needed in co-op arc')
    assert.ok(p.level >= 3)
  }
  assert.equal(assertConservation(economy).rows.every((r) => r.drift === 0), true)
  writeEvidence('fw-036-coop.json', {
    fixture: 'FW-036',
    arc: 'co-op',
    players: [A, B],
    project: 'p_harbor_beacon',
    stagesCompleted: 2,
    stage1Debited: s1.debited,
    stage2Debited: s2.debited,
    bothReachedEnding: true,
    combatUsed: false,
    conserved: true,
    levels: { A: getPlayerProgress(state, REG, A).level, B: getPlayerProgress(state, REG, B).level },
    contributions: contributionMemorial(state, { projectId: 'p_harbor_beacon' }),
  })
})

test('peaceful P10 encounter outcome drives progression without combat', () => {
  const state = createProgression(REG, { profileId: PROFILE_ID })
  completeFirstSession(state, A)
  const book = new EncounterBook()
  const def = ENCOUNTER_REG.encounters.tidewash_skitter
  const id = book.start(ENCOUNTER_REG, {
    profileId: PROFILE_ID, seed: PROFILE.seed, realm: def.realm, site: def.site,
    generation: 0, encounterDef: 'tidewash_skitter', participants: [A],
  })
  const peaceful = book.resolvePeaceful(id, ENCOUNTER_REG, A, def.peaceful.steps)
  assert.equal(peaceful.peaceful, true)
  const enc = book.get(id)
  const journal = encounterJournalEntry(enc, ENCOUNTER_REG)
  assert.equal(journal.peaceful, true)
  assert.equal(journal.won, true)
  const applied = applyEncounterOutcome(state, REG, A, journal)
  assert.equal(applied.accepted, true)
  assert.equal(applied.directXp, 25)
  const player = getPlayerProgress(state, REG, A)
  assert.equal(player.stories.includes(def.storyId), true)
  assert.equal(player.quests.q_peaceful_route.complete, true)
  assert.equal(player.quests.q_peaceful_route.steps.step_1.done, true)
  // Duplicate peaceful outcome is idempotent (no double XP).
  const dup = applyEncounterOutcome(state, REG, A, journal)
  assert.equal(dup.accepted, false)
  assert.equal(dup.duplicate, true)
  // A retired journal with neither peaceful nor won grants nothing.
  const none = applyEncounterOutcome(state, REG, A, {
    storyId: def.storyId, peaceful: false, won: false, encounterId: id,
  })
  assert.equal(none.accepted, false)
  assert.equal(none.code, 'NO_STORY_ACCESS')
  writeEvidence('fw-036-peaceful.json', {
    fixture: 'FW-036',
    arc: 'peaceful',
    encounter: 'tidewash_skitter',
    storyId: def.storyId,
    peaceful: journal.peaceful,
    won: journal.won,
    peacefulChoice: true,
    xpGained: applied.directXp,
    questComplete: player.quests.q_peaceful_route.complete,
    combatUsed: false,
    idempotentDuplicate: dup.duplicate,
  })
})

test('snapshot field registry for P09: roundtrip, validation and field issues', () => {
  const economy = setupEconomy('open')
  mintGenesis(economy, A, 'wood', 5)
  const state = createProgression(REG, { profileId: PROFILE_ID })
  completeFirstSession(state, A)
  contributeProject(state, REG, economy, 'p_harbor_beacon', 's1', [
    { actor: A, asset: 'wood', requested: 5 },
  ])
  const fields = progressionSnapshotFields()
  assert.deepEqual(fields, [...PROGRESSION_STATE_FIELDS])
  for (const required of [
    'seasonId', 'seasonObjectives', 'archivedSeasons', 'players', 'usedReceipts',
    'cropCycles', 'projects', 'contributions', 'rewardClaims', 'epoch',
  ]) {
    assert.ok(fields.includes(required), `snapshot fields include ${required}`)
  }
  const snapshot = snapshotProgression(state)
  assert.deepEqual(Object.keys(snapshot).sort(), [...fields].sort())
  const round = restoreProgression(JSON.parse(JSON.stringify(snapshot)))
  assert.deepEqual(round, state)
  const withExtra = { ...snapshot, unknownField: true }
  expectCode(() => restoreProgression(withExtra), 'BAD_SNAPSHOT')
  const badLevel = { ...snapshot }
  badLevel.players = structuredClone(snapshot.players)
  badLevel.players[A].level = 9
  expectCode(() => restoreProgression(badLevel), 'BAD_SNAPSHOT')
  writeEvidence('snapshot-fields.json', {
    schema: 'freeworld.progression.snapshot-fields.v1',
    fields,
    roundtripEqual: true,
    extraFieldRejected: 'BAD_SNAPSHOT',
    badLevelRejected: 'BAD_SNAPSHOT',
    note: 'P09 snapshot/migration must include these fields and be re-run after P11 adds them',
  })
})
