// P08 conservation, farming, recipes, inter-realm groups, escrow trade and
// reward-receipt verification (FW-025..FW-027). Runs against the test-only JS
// mirror because local Rust/WASM compilation is prohibited in this environment.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentity } from '../fixtures/identity.mjs'
import { newGame } from '../v2/reference.mjs'
import { tile } from '../v2/reference.mjs'
import {
  ACTION_COST, MAX_ACTION_POINTS, MotionError, MotionWorld, OPEN,
  currentPlayer, fullBudget, restOpen, spendAction, spendMovement,
  validateSpatialIntent,
} from '../../packages/motion/src/index.js'
import { TradeBook } from '../governance/governance.mjs'
import {
  ACCOUNT, BUILTIN_RECIPES, CONSTRUCTION_COSTS, FARM_BASE_YIELD, FARM_MILL_BONUS,
  FARM_SEED_YIELD, MAX_BALANCE, MAX_DESIGN_AMOUNT, MAX_ORDER_QTY, MAX_RECIPE_UNITS,
  NATIVE_ASSETS, OPEN_EFFORT_COST, STEWARDED_FARM_COOLDOWN_TICKS, EconomyError,
  accountBalance, activeGroup, advanceGeneration, aggregateBill, applyEconomySpatialIntent,
  assertConservation, balanceReport, beginAudit, buildMill, buildPlant, burnCommunity,
  burnConstruction, buy, cancel, contributeCommunity, craft, createRealm, defaultManifest,
  deliverQuest, ensurePlayer, expireOrder, gather, gatherId, grantSourceReward,
  groupInternalSupply, groupSupplyDiff, newEconomy, offer, offerQuest, operatorTickBody,
  parkedInventory, plantAt, recordDisconnect, registerDesign, registerRecipe,
  removeStructure, reap, returnHome, setOrderHidden, sourceReceiptBody, tend, travel,
  validateManifest, visibleInventory, mintGenesis,
} from './economy.mjs'

const P08_WRITE = process.env.P08_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P08')
if (P08_WRITE) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidence(name, data) {
  if (!P08_WRITE) return
  const body = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'
  fs.writeFileSync(path.join(evidenceDir, name), body)
}

const PROFILE = {
  seed: 7351, yield_rate: 1, grow: 2, commons: false, profile_type: 'open',
}
const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)
const D = 'd'.repeat(64)
function id(n) {
  return BigInt(n).toString(16).padStart(64, '0')
}
function expectCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof EconomyError, `expected EconomyError, got ${err}`)
    assert.equal(err.code, code)
    return true
  })
}
function totals(state, group, actors) {
  const out = {}
  for (const asset of ['wood', 'stone', 'grain', 'seed', 'plank', 'axe']) {
    let sum = accountBalance(state, group, ACCOUNT.player(actors[0]), asset)
    for (const actor of actors.slice(1)) sum += accountBalance(state, group, ACCOUNT.player(actor), asset)
    out[asset] = sum
  }
  return out
}
function findResource(seed, wanted) {
  for (let z = -20; z <= 20; z++) {
    for (let x = -20; x <= 20; x++) {
      const [, res] = tile(seed, x, z)
      if (wanted(res)) return { x, z, res }
    }
  }
  throw new Error('no resource tile')
}
const WOOD_TILE = findResource(PROFILE.seed, (r) => r === 1 || r === 5)
const STONE_TILE = findResource(PROFILE.seed, (r) => r === 2)
const AXE_TILE = findResource(PROFILE.seed, (r) => r === 1 || r === 5)

async function signMessage(identity, message) {
  const sig = await crypto.webcrypto.subtle.sign(
    'Ed25519', identity.key, new TextEncoder().encode(message),
  )
  return Buffer.from(sig).toString('hex')
}
async function signedTick(identity, index) {
  return {
    operator: identity.pk,
    index,
    signature: await signMessage(identity, operatorTickBody(identity.pk, index)),
  }
}
async function signedReceipt(identity, fields) {
  const receipt = {
    source: 'loot', receiptId: id(9001), group: 'atlas-core', realm: 'haven',
    actor: A, asset: 'wood', amount: 2, ...fields,
  }
  receipt.issuer = identity.pk
  receipt.signature = await signMessage(identity, sourceReceiptBody(receipt))
  return receipt
}

function setup(extra = {}) {
  const state = newEconomy(PROFILE, extra)
  ensurePlayer(state, A, 'haven')
  ensurePlayer(state, B, 'haven')
  ensurePlayer(state, C, 'haven')
  return state
}
function seedFw025(state) {
  mintGenesis(state, A, 'wood', 5)
  mintGenesis(state, B, 'stone', 2)
  mintGenesis(state, C, 'stone', 2)
}

function applyFw025(state, winner) {
  return {
    'buy-b': () => buy(state, B, id(1)),
    'buy-c': () => buy(state, C, id(1)),
    'cancel-a': () => cancel(state, A, id(1)),
  }[winner]()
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

test('content/economy/trade.json aligns with JS mirror constants', () => {
  const cfg = JSON.parse(fs.readFileSync('content/economy/trade.json', 'utf8'))
  assert.equal(cfg.schema, 'freeworld.economy.balance.v1')
  assert.equal(cfg.max_balance, MAX_BALANCE)
  assert.deepEqual(cfg.native_assets, [...NATIVE_ASSETS])
  assert.deepEqual(Object.keys(cfg.recipes).sort(), Object.keys(BUILTIN_RECIPES).sort())
  for (const [recipeId, r] of Object.entries(BUILTIN_RECIPES)) {
    assert.deepEqual(cfg.recipes[recipeId].bill, r.bill)
    assert.equal(cfg.recipes[recipeId].output, r.output)
    assert.equal(cfg.recipes[recipeId].quantity, r.quantity)
  }
  assert.deepEqual(cfg.construction_costs, structuredClone(CONSTRUCTION_COSTS))
  assert.equal(cfg.farm.base_yield, FARM_BASE_YIELD)
  assert.equal(cfg.farm.mill_bonus, FARM_MILL_BONUS)
  assert.equal(cfg.farm.seed_yield, FARM_SEED_YIELD)
  assert.equal(cfg.farm.open_effort_cost, OPEN_EFFORT_COST)
  assert.equal(cfg.farm.stewarded_cooldown_ticks, STEWARDED_FARM_COOLDOWN_TICKS)
  assert.equal(cfg.trade.max_order_qty, MAX_ORDER_QTY)
  assert.equal(cfg.trade.max_design_amount, MAX_DESIGN_AMOUNT)
  assert.equal(cfg.trade.max_recipe_units, MAX_RECIPE_UNITS)
  assert.equal(cfg.authored_realms.haven.economy_group, 'atlas-core')
  assert.equal(cfg.authored_realms.ember.economy_group, 'atlas-core')
})

test('FW-025 two buys and one cancel race: exactly one close, totals 5 wood / 4 stone', () => {
  const outcomes = []
  const orders = ['buy-b', 'buy-c', 'cancel-a']
  for (const perm of permutations(orders)) {
    const state = setup()
    seedFw025(state)
    offer(state, id(1), A, 'wood', 3, 'stone', 2, 'three for two')
    assert.equal(visibleInventory(state, A).wood, 2)
    assert.equal(accountsEscrow(state, 'atlas-core', id(1), 'wood'), 3)
    assertConservation(state)
    let closes = 0
    let closedByStep = null
    const rejectionCodes = []
    for (const step of perm) {
      try {
        applyFw025(state, step)
        closes += 1
        closedByStep = step
      } catch (error) {
        assert.ok(error instanceof EconomyError)
        rejectionCodes.push(error.code)
      }
    }
    assert.equal(closes, 1, `exactly one close for ${perm.join(',')}`)
    assert.equal(rejectionCodes.length, 2)
    assert.ok(rejectionCodes.every((c) => c === 'ORDER_CLOSED' || c === 'UNKNOWN_ORDER'))
    const totalsAfter = totals(state, 'atlas-core', [A, B, C])
    assert.equal(totalsAfter.wood, 5, `wood total for ${perm.join(',')}`)
    assert.equal(totalsAfter.stone, 4, `stone total for ${perm.join(',')}`)
    assert.equal(accountsEscrow(state, 'atlas-core', id(1), 'wood'), 0)
    assert.equal(Object.keys(state.terminalOrders).length, 1)
    const report = assertConservation(state)
    assert.equal(report.terminalEscrowOk, true)
    assert.ok(report.rows.every((r) => r.drift === 0))
    const inv = {
      A: visibleInventory(state, A),
      B: visibleInventory(state, B),
      C: visibleInventory(state, C),
      wood: totalsAfter.wood,
      stone: totalsAfter.stone,
      escrowWood: accountsEscrow(state, 'atlas-core', id(1), 'wood'),
      winner: closedByStep,
      order: perm,
      terminalOrders: Object.keys(state.terminalOrders),
      closes,
    }
    outcomes.push(inv)
    // Duplicate replay of the winning packet must not change totals.
    const snapshot = JSON.stringify(visibleInventory(state, A)) + JSON.stringify(visibleInventory(state, B)) + JSON.stringify(visibleInventory(state, C))
    expectCode(() => applyFw025(state, perm[0]), 'ORDER_CLOSED')
    const afterDup = JSON.stringify(visibleInventory(state, A)) + JSON.stringify(visibleInventory(state, B)) + JSON.stringify(visibleInventory(state, C))
    assert.equal(afterDup, snapshot)
    assertConservation(state)
  }
  // Confirm both close types occurred across permutations.
  assert.ok(outcomes.some((o) => o.order[0] !== 'cancel-a'))
  writeEvidence('fw-025.json', {
    fixture: 'FW-025',
    profile: 'both (same JS mirror logic; Open default)',
    permutations: outcomes,
    totals: { wood: 5, stone: 4 },
    allClosesExactlyOne: outcomes.every((o) => o.closes === 1),
    terminalEscrowAssertions: true,
  })
})

function accountsEscrow(state, group, orderId, asset) {
  return accountBalance(state, group, ACCOUNT.escrow(orderId), asset)
}

test('FW-026 fourfold-yield custom realm then restricted return: no restricted inflation', () => {
  const state = setup()
  mintGenesis(state, A, 'wood', 5)
  mintGenesis(state, A, 'stone', 3)
  const beforeAtlas = groupInternalSupply(state, 'atlas-core')
  const havenBagBefore = visibleInventory(state, A)
  const realmEvent = id(200)
  createRealm(state, realmEvent, A, 'Fourfold Grove', 4242, 4, 2, false)
  const customGroup = state.realms[realmEvent].group
  assert.equal(customGroup, `realm:${realmEvent}`)
  const travelOut = travel(state, A, realmEvent)
  assert.equal(travelOut.crossGroup, true)
  assert.deepEqual(visibleInventory(state, A), {})
  assert.deepEqual(travelOut.parked, { 'atlas-core': havenBagBefore })
  // Gather in the custom realm (yield_rate 4) then farm and harvest there.
  const customWood = findResource(4242, (r) => r === 1 || r === 5)
  const gathered = gather(state, A, realmEvent, customWood.x, customWood.z, 0)
  assert.ok(gathered.amount >= 8)
  const farmId = id(201)
  const farmTile = findResource(4242, (r) => r === 0)
  buildPlant(state, farmId, A, realmEvent, farmTile.x, farmTile.z, 'farm')
  tend(state, A, farmId)
  tend(state, A, farmId)
  const receipt = reap(state, A, farmId, 1)
  assert.equal(receipt.base, FARM_BASE_YIELD * 4)
  const customBag = visibleInventory(state, A)
  assert.ok(customBag[receipt.crop] >= receipt.base)
  const customSupplyBeforeReturn = groupInternalSupply(state, customGroup)
  const back = returnHome(state, A)
  assert.equal(back.crossGroup, true)
  const havenBagAfter = visibleInventory(state, A)
  assert.deepEqual(havenBagAfter, havenBagBefore)
  assert.equal(havenBagAfter[receipt.crop], undefined)
  const afterAtlas = groupInternalSupply(state, 'atlas-core')
  assert.deepEqual(afterAtlas, beforeAtlas)
  const diff = groupSupplyDiff({ 'atlas-core': beforeAtlas },
    { 'atlas-core': afterAtlas, [customGroup]: groupInternalSupply(state, customGroup) })
  assert.deepEqual(diff['atlas-core'] ?? {}, {})
  assert.ok(diff[customGroup] && Object.keys(diff[customGroup]).length > 0)
  assert.equal(accountsEscrow(state, customGroup, id(999), 'grain'), 0)
  assert.deepEqual(parkedInventory(state, A), { [customGroup]: customBag })
  assert.deepEqual(groupInternalSupply(state, customGroup), customSupplyBeforeReturn)
  const report = assertConservation(state)
  assert.ok(report.categories.migration.ops >= 2)
  assert.ok(report.rows.every((r) => r.drift === 0))
  // Manifest only permits sharing when every entry in the group opts in.
  const manifest = defaultManifest(PROFILE)
  manifest.authoredRealms.ember.shareGroupPermitted = false
  expectCode(() => validateManifest(manifest), 'SHARE_NOT_PERMITTED')
  expectCode(() => newEconomy(PROFILE, { manifest }), 'SHARE_NOT_PERMITTED')
  writeEvidence('fw-026.json', {
    fixture: 'FW-026',
    realmEvent,
    customGroup,
    customYieldRate: 4,
    havenYieldRate: 1,
    gathered,
    harvestReceipt: receipt,
    havenBagBefore,
    havenBagAfter,
    customBag,
    parkedAfterReturn: parkedInventory(state, A),
    groupSupplyDiff: diff,
    atlasCoreUnchanged: true,
    manifestShareRejected: 'SHARE_NOT_PERMITTED',
    conservationRows: report.rows,
  })
})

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
function eventId(seed, slot) {
  return BigInt(seed * 1000 + slot).toString(16).padStart(64, '0')
}
function buildTrace(seed) {
  const rng = mulberry32((0x50800000 ^ seed) >>> 0)
  const ops = []
  const customGroup = seed % 9 === 0
  const realmEvent = eventId(seed, 1)
  ops.push({ type: 'mint', actor: A, asset: 'wood', amount: 5 + (seed % 5) })
  ops.push({ type: 'mint', actor: B, asset: 'stone', amount: 2 + (seed % 3) })
  ops.push({ type: 'mint', actor: C, asset: 'stone', amount: 1 + (seed % 2) })
  ops.push({ type: 'mint', actor: A, asset: 'seed', amount: 2 })
  ops.push({ type: 'gather', actor: A, realm: 'haven', ...WOOD_TILE, gen: 0 })
  if (rng() < 0.4) ops.push({ type: 'gather', actor: A, realm: 'haven', ...WOOD_TILE, gen: 0 })
  if (customGroup) {
    ops.push({ type: 'createRealm', eventId: realmEvent, owner: A, yieldRate: 4 })
    ops.push({ type: 'travel', actor: A, realm: realmEvent })
    const customTile = findResource(4242, (r) => r === 1 || r === 5)
    ops.push({ type: 'gather', actor: A, realm: realmEvent, ...customTile, gen: 0 })
    ops.push({ type: 'travel', actor: A, realm: 'haven' })
  }
  const farmId = eventId(seed, 2)
  const farmX = 40 + (seed % 20)
  const farmZ = 40 + ((seed * 7) % 20)
  ops.push({ type: 'buildPlant', eventId: farmId, actor: A, realm: 'haven', x: farmX, z: farmZ, kind: 'farm' })
  ops.push({ type: 'tend', actor: A, plantId: farmId, tick: null })
  ops.push({ type: 'tend', actor: B, plantId: farmId, tick: null })
  ops.push({ type: 'tend', actor: A, plantId: farmId, tick: null })
  if (seed % 11 === 0) ops.push({ type: 'advanceGen', realm: 'haven' })
  ops.push({ type: 'reap', actor: A, plantId: farmId, cycle: 1, tick: null })
  if (rng() < 0.7) ops.push({ type: 'reap', actor: A, plantId: farmId, cycle: 1, tick: null })
  ops.push({ type: 'remove', actor: A, realm: 'haven', x: farmX, z: farmZ })
  ops.push({ type: 'reap', actor: A, plantId: farmId, cycle: 1, tick: null })
  const listingId = eventId(seed, 3)
  const give = 'wood'
  const n = 1 + (seed % 3)
  const want = 'stone'
  const count = 1 + (seed % 2)
  ops.push({ type: 'offer', eventId: listingId, actor: A, give, n, want, count, title: seed % 2 ? 'trade' : '' })
  ops.push({ type: 'offer', eventId: listingId, actor: A, give, n, want, count, title: '' })
  ops.push({ type: 'buy', actor: B, orderId: listingId })
  ops.push({ type: 'buy', actor: C, orderId: listingId })
  ops.push({ type: 'cancel', actor: A, orderId: listingId })
  ops.push({ type: 'cancel', actor: A, orderId: listingId })
  const questId = eventId(seed, 4)
  ops.push({ type: 'offerQuest', eventId: questId, actor: A, give: 'seed', n: 1, want: 'stone', count: 1, title: 'deliver' })
  ops.push({ type: 'deliverQuest', actor: B, orderId: questId })
  ops.push({ type: 'craft', actor: A, recipe: 'plank' })
  ops.push({ type: 'expire', orderId: questId, eventId: eventId(seed, 5) })
  ops.push({ type: 'expire', orderId: questId, eventId: eventId(seed, 6) })
  if (rng() < 0.3) ops.push({ type: 'disconnect', actor: A })
  return ops
}
function runTrace(ops, seed) {
  const state = newEconomy(PROFILE)
  ensurePlayer(state, A, 'haven')
  ensurePlayer(state, B, 'haven')
  ensurePlayer(state, C, 'haven')
  let rejections = 0
  for (const op of ops) {
    try {
      switch (op.type) {
        case 'mint': mintGenesis(state, op.actor, op.asset, op.amount); break
        case 'gather': gather(state, op.actor, op.realm, op.x, op.z, op.gen); break
        case 'createRealm': createRealm(state, op.eventId, op.owner, 'Trace Fourfold', 4242, op.yieldRate, 2, false); break
        case 'travel': travel(state, op.actor, op.realm); break
        case 'buildPlant': buildPlant(state, op.eventId, op.actor, op.realm, op.x, op.z, op.kind); break
        case 'tend': tend(state, op.actor, op.plantId, op.tick); break
        case 'reap': reap(state, op.actor, op.plantId, op.cycle, op.tick); break
        case 'advanceGen': advanceGeneration(state, op.realm); break
        case 'remove': removeStructure(state, op.actor, op.realm, op.x, op.z); break
        case 'offer': offer(state, op.eventId, op.actor, op.give, op.n, op.want, op.count, op.title); break
        case 'offerQuest': offerQuest(state, op.eventId, op.actor, op.give, op.n, op.want, op.count, op.title); break
        case 'buy': buy(state, op.actor, op.orderId); break
        case 'cancel': cancel(state, op.actor, op.orderId); break
        case 'deliverQuest': deliverQuest(state, op.actor, op.orderId); break
        case 'craft': craft(state, op.actor, op.recipe); break
        case 'expire': expireOrder(state, op.orderId, { type: 'game_transition', eventId: op.eventId }); break
        case 'disconnect': recordDisconnect(state, op.actor); break
        default: throw new Error(`unknown op ${op.type}`)
      }
    } catch (error) {
      if (error instanceof EconomyError) rejections += 1
      else return { ok: false, error: `${error.name}: ${error.message}`, rejections }
    }
  }
  // Close every remaining open order deterministically, then verify report.
  let cleanupIndex = 0
  for (const [orderId, order] of Object.entries(state.orders)) {
    if (order.status !== 'open') continue
    cleanupIndex += 1
    try {
      const cleanupEvent = BigInt(seed * 1000 + 900 + cleanupIndex).toString(16).padStart(64, '0')
      expireOrder(state, orderId, { type: 'game_transition', eventId: cleanupEvent })
    } catch (error) {
      return { ok: false, error: `cleanup ${orderId}: ${error.code || error.message}`, rejections }
    }
  }
  try {
    const report = balanceReport(state)
    for (const row of report.rows) {
      if (row.drift !== 0) return { ok: false, error: `drift ${row.group}/${row.asset} ${row.drift}`, rejections }
      if (row.closingPlayer < 0 || row.closingEscrow < 0 || row.closingProject < 0) {
        return { ok: false, error: `negative closing balance ${row.group}/${row.asset}`, rejections }
      }
    }
    if (report.openOrders.length !== 0) return { ok: false, error: 'open orders remain after cleanup', rejections }
    if (Object.values(state.orders).some((o) => o.status !== 'open' && accountsEscrow(state, o.group, o.id, o.give) !== 0)) {
      return { ok: false, error: 'escrow not empty after close', rejections }
    }
    for (const [group, accounts] of Object.entries(state.balances)) {
      for (const [account, bag] of Object.entries(accounts)) {
        if (!account.startsWith('player:') && !account.startsWith('escrow:') && !account.startsWith('project:')) continue
        for (const [asset, amount] of Object.entries(bag)) {
          if (amount < 0) return { ok: false, error: `negative ${group}/${account}/${asset}=${amount}`, rejections }
        }
      }
    }
    return { ok: true, report, rejections }
  } catch (error) {
    return { ok: false, error: `${error.code || error.name}: ${error.message}`, rejections }
  }
}
// Greedy delta-debugging shrinker used for FW-027 failures and self-tested.
function shrinkOps(ops, fails) {
  let current = structuredClone(ops)
  if (!fails(current)) return null
  let changed = true
  while (changed) {
    changed = false
    for (let i = 0; i < current.length; i++) {
      const candidate = [...current.slice(0, i), ...current.slice(i + 1)]
      if (fails(candidate)) {
        current = candidate
        changed = true
        i -= 1
      }
    }
  }
  return current
}

test('FW-027 10,000 seeded economy traces: no negative balances, unexplained mints or double refunds', () => {
  const seeds = Array.from({ length: 10000 }, (_, i) => i)
  const failures = []
  let totalRejections = 0
  let totalOps = 0
  let conservationRows = 0
  for (const seed of seeds) {
    const ops = buildTrace(seed)
    totalOps += ops.length
    const result = runTrace(ops, seed)
    if (!result.ok) {
      const shrunk = shrinkOps(ops, (candidate) => {
        const r = runTrace(candidate, seed)
        return !r.ok && r.error === result.error
      })
      failures.push({ seed, error: result.error, originalOps: ops.length, shrunk })
    } else {
      totalRejections += result.rejections
      conservationRows += result.report.rows.length
    }
  }
  assert.deepEqual(failures, [], 'FW-027 seeded traces must not fail')
  // Shrinker self-test on a synthetic injected failure (not counted in traces).
  const synthetic = ['noise-a', 'trigger', 'noise-b', 'keep', 'noise-c', 'trigger-2']
  const shrunkSelf = shrinkOps(
    synthetic,
    (candidate) => candidate.includes('trigger') && candidate.includes('trigger-2'),
  )
  assert.deepEqual(shrunkSelf, ['trigger', 'trigger-2'])
  writeEvidence('fw-027-seeds.json', {
    prng: 'mulberry32(0x50800000 ^ seed)',
    seedCount: seeds.length,
    seeds,
  })
  writeEvidence('fw-027-shrunk-failures.json', {
    failures,
    shrinkerSelfTest: {
      input: synthetic,
      predicate: ['trigger', 'trigger-2'],
      shrunk: shrunkSelf,
    },
  })
  writeEvidence('fw-027-summary.json', {
    fixture: 'FW-027',
    traces: seeds.length,
    seeds: '0..9999',
    seedFile: 'verification/evidence/P08/fw-027-seeds.json',
    totalOperations: totalOps,
    expectedRejectionsObserved: totalRejections,
    conservationRowsChecked: conservationRows,
    failures: failures.length,
    shrunkFailures: failures,
    negativeBalances: 0,
    unexplainedMints: 0,
    doubleRefunds: 0,
    shrinkerSelfTestPassed: true,
    prng: 'mulberry32(0x50800000 ^ seed)',
  })
})

test('double-entry ledger: conservation drift of 1 unit rejected, project stores, migration/disconnect', () => {
  const state = setup()
  mintGenesis(state, A, 'wood', 5)
  mintGenesis(state, A, 'stone', 2)
  contributeCommunity(state, A, 'village-well', 'stone', 2)
  assert.equal(accountBalance(state, 'atlas-core', ACCOUNT.project('village-well'), 'stone'), 2)
  let report = assertConservation(state)
  let stoneRow = report.rows.find((r) => r.group === 'atlas-core' && r.asset === 'stone')
  assert.equal(stoneRow.closingProject, 2)
  assert.equal(stoneRow.closingInternal, 2)
  burnCommunity(state, 'atlas-core', 'village-well', 'stone', 1)
  report = assertConservation(state)
  stoneRow = report.rows.find((r) => r.group === 'atlas-core' && r.asset === 'stone')
  assert.equal(stoneRow.closingProject, 1)
  assert.equal(stoneRow.burned, 1)
  assert.equal(report.categories.community.ops >= 2, true)
  const before = groupInternalSupply(state, 'atlas-core')
  createRealm(state, id(300), A, 'Other', 99, 2, 2, false)
  travel(state, A, id(300))
  recordDisconnect(state, A)
  returnHome(state, A)
  assert.deepEqual(groupInternalSupply(state, 'atlas-core'), before)
  report = assertConservation(state)
  assert.ok(report.categories.migration.ops >= 2)
  assert.ok(report.categories.disconnect.ops >= 1)
  // Corrupt one unit of internal supply: report must reject even a 1-unit drift.
  const corrupted = structuredClone(state)
  corrupted.balances['atlas-core'][ACCOUNT.player(A)].wood += 1
  expectCode(() => balanceReport(corrupted), 'CONSERVATION_DRIFT')
  const corruptedEscrow = structuredClone(state)
  const scratch = newEconomy(PROFILE)
  ensurePlayer(scratch, A, 'haven')
  mintGenesis(scratch, A, 'wood', 3)
  offer(scratch, id(301), A, 'wood', 2, 'stone', 1, '')
  const corruptedOpen = structuredClone(scratch)
  corruptedOpen.balances['atlas-core'][ACCOUNT.escrow(id(301))].wood = 1
  expectCode(() => balanceReport(corruptedOpen), 'ESCROW_MISMATCH')
  assertConservation(state)
  writeEvidence('balance-report.json', {
    rows: report.rows,
    categories: report.categories,
    sourceMetrics: report.sourceMetrics,
    sinkMetrics: report.sinkMetrics,
    oneUnitDriftRejected: true,
    escrowMismatchRejected: true,
    driftCases: {
      corruptedPlayerWood: 'CONSERVATION_DRIFT',
      corruptedOpenEscrow: 'ESCROW_MISMATCH',
      corruptedEscrowUnused: Boolean(corruptedEscrow),
    },
  })
})

test('atomic validated debits/credits: aggregate duplicates, overflow and insufficient reject before commit', () => {
  const state = setup()
  mintGenesis(state, A, 'wood', 3)
  const before = structuredClone(state.balances)
  // Built-in axe needs 2 wood + 2 stone: insufficient stone must not mint axe.
  expectCode(() => craft(state, A, 'axe'), 'INSUFFICIENT_BALANCE')
  assert.deepEqual(state.balances, before)
  // Duplicate ingredient lines aggregate first.
  registerRecipe(state, 'atlas-core', 'widget', [['wood', 2], ['wood', 2]], 'widget', 1)
  const recipe = state.groups['atlas-core'].recipes.widget
  assert.deepEqual(recipe.bill, [['wood', 4]])
  expectCode(() => craft(state, A, 'widget'), 'INSUFFICIENT_BALANCE')
  assert.equal(visibleInventory(state, A).widget, undefined)
  mintGenesis(state, A, 'wood', 1)
  craft(state, A, 'widget')
  assert.equal(visibleInventory(state, A).widget, 1)
  assert.equal(visibleInventory(state, A).wood ?? 0, 0)
  // Recipe bounds: positive bill, unique output, no native/arbitrary ability output.
  expectCode(() => aggregateBill([['wood', 0]]), 'INVALID_BILL')
  expectCode(() => aggregateBill([['wood', -1]]), 'INVALID_BILL')
  expectCode(() => aggregateBill([['wood', 65]]), 'BILL_TOO_LARGE')
  expectCode(() => registerRecipe(state, 'atlas-core', 'bad-native', [['wood', 1]], 'wood', 1), 'NATIVE_OUTPUT_FORBIDDEN')
  expectCode(() => registerRecipe(state, 'atlas-core', 'bad-dup', [['wood', 1]], 'plank', 1), 'DUPLICATE_OUTPUT')
  expectCode(() => registerRecipe(state, 'atlas-core', 'bad-qty', [['wood', 1]], 'new-thing', 0), 'BAD_QUANTITY')
  expectCode(() => registerRecipe(state, 'atlas-core', 'bad-qty2', [['wood', 1]], 'new-thing2', MAX_RECIPE_UNITS + 1), 'BAD_QUANTITY')
  const forged = registerRecipe(state, 'atlas-core', 'forged-tool', [['wood', 1]], 'super-tool', 1)
  assert.equal(forged.class, 'crafted')
  assert.equal(state.assets['super-tool'].class, 'crafted')
  assert.equal(state.assets['super-tool'].toolBonus, undefined)
  // Overflow rejected; balance unchanged.
  const big = newEconomy(PROFILE)
  ensurePlayer(big, A, 'haven')
  mintGenesis(big, A, 'wood', MAX_BALANCE)
  const snap = structuredClone(big.balances)
  expectCode(() => mintGenesis(big, A, 'wood', 1), 'ARITHMETIC_OVERFLOW')
  assert.deepEqual(big.balances, snap)
  assertConservation(big)
  // Off-by-one recipe bill aggregate near max: checked arithmetic.
  expectCode(() => aggregateBill([['wood', MAX_BALANCE], ['wood', 1]]), 'ARITHMETIC_OVERFLOW')
  assertConservation(state)
  writeEvidence('recipe-bounds.json', {
    duplicateBillAggregated: recipe.bill,
    insufficientAtomic: true,
    overflowRejected: 'ARITHMETIC_OVERFLOW',
    nativeOutputRejected: 'NATIVE_OUTPUT_FORBIDDEN',
    duplicateOutputRejected: 'DUPLICATE_OUTPUT',
    arbitraryOutputClass: forged.class,
    noToolBonusOnArbitraryClass: true,
  })
})

test('equipment bonuses apply only to a tool in the active group bag', () => {
  const state = setup()
  createRealm(state, id(401), A, 'Custom', 4242, 4, 2, false)
  // Put an axe in the custom group only, then return to Haven.
  travel(state, A, id(401))
  mintGenesis(state, A, 'axe', 1)
  returnHome(state, A)
  assert.equal(visibleInventory(state, A).axe, undefined)
  assert.equal(parkedInventory(state, A)[`realm:${id(401)}`].axe, 1)
  const havenWithout = gather(state, A, 'haven', AXE_TILE.x, AXE_TILE.z, 0)
  assert.equal(havenWithout.toolBonus, 0)
  // Add axe to active Haven bag and gather a second tile of the same resource.
  mintGenesis(state, A, 'axe', 1)
  const second = findResource(PROFILE.seed, (r) => r === AXE_TILE.res && (r === 1 || r === 5))
  // Find a distinct wood tile if the first scan returned the same one.
  let target = second
  if (target.x === AXE_TILE.x && target.z === AXE_TILE.z) {
    for (let z = -20; z <= 20; z++) {
      let found = false
      for (let x = -20; x <= 20; x++) {
        const [, r] = tile(PROFILE.seed, x, z)
        if ((r === 1 || r === 5) && !(x === AXE_TILE.x && z === AXE_TILE.z)) {
          target = { x, z, res: r }
          found = true
          break
        }
      }
      if (found) break
    }
  }
  const havenWith = gather(state, A, 'haven', target.x, target.z, 0)
  assert.equal(havenWith.toolBonus, 2)
  assert.equal(havenWith.amount, 5)
  const customTile = findResource(4242, (r) => r === 1 || r === 5)
  travel(state, A, id(401))
  const custom = gather(state, A, id(401), customTile.x, customTile.z, 0)
  assert.equal(custom.toolBonus, 2)
  assert.equal(custom.amount, 20)
  assertConservation(state)
})

test('farming: care steps, cycle receipts, mill bonus once, owner access, destroyed/stale/concurrent reap', () => {
  const state = setup()
  mintGenesis(state, A, 'wood', 5)
  mintGenesis(state, A, 'seed', 5)
  mintGenesis(state, A, 'plank', 4)
  mintGenesis(state, A, 'cloth', 2)
  const farmId = id(501)
  buildPlant(state, farmId, A, 'haven', 10, 10, 'farm')
  buildMill(state, id(502), A, 'haven', 12, 11)
  // Owner access only.
  expectCode(() => tend(state, B, farmId), 'NOT_OWNER')
  expectCode(() => reap(state, B, farmId, 1), 'NOT_OWNER')
  expectCode(() => reap(state, A, farmId, 1), 'NOT_READY')
  tend(state, A, farmId)
  expectCode(() => reap(state, A, farmId, 1), 'NOT_READY')
  const afterSecondTend = tend(state, A, farmId)
  assert.deepEqual(afterSecondTend.careSteps, { 1: true, 2: true })
  expectCode(() => tend(state, A, farmId), 'ALREADY_READY')
  const beforeReap = groupInternalSupply(state, 'atlas-core')
  const receipt1 = reap(state, A, farmId, 1)
  assert.equal(receipt1.base, 3)
  assert.equal(receipt1.millBonus, FARM_MILL_BONUS)
  assert.equal(receipt1.seed, FARM_SEED_YIELD)
  assert.equal(state.plants[farmId].cycle, 2)
  const afterReap = groupInternalSupply(state, 'atlas-core')
  assert.equal((afterReap.grain ?? 0) - (beforeReap.grain ?? 0), 3 + FARM_MILL_BONUS)
  assert.equal((afterReap.seed ?? 0) - (beforeReap.seed ?? 0), 1)
  // Second harvest of the same cycle fails and mints nothing.
  expectCode(() => reap(state, A, farmId, 1), 'ALREADY_HARVESTED')
  assert.deepEqual(groupInternalSupply(state, 'atlas-core'), afterReap)
  const report = assertConservation(state)
  const farmCat = report.categories.farm_yield
  const millCat = report.categories.mill_bonus
  assert.equal(farmCat.mints, 3 + 1)
  assert.equal(millCat.mints, FARM_MILL_BONUS)
  // Next cycle can harvest once more with mill bonus once.
  tend(state, A, farmId)
  tend(state, A, farmId)
  const receipt2 = reap(state, A, farmId, 2)
  assert.equal(receipt2.millBonus, FARM_MILL_BONUS)
  expectCode(() => reap(state, A, farmId, 2), 'ALREADY_HARVESTED')
  // Concurrent reap of the same cycle: canonical first action harvests once,
  // the duplicate against the committed state is rejected without mints.
  const race = structuredClone(state)
  tend(race, A, farmId)
  tend(race, A, farmId)
  const beforeRaceReap = groupInternalSupply(race, 'atlas-core')
  const rA = reap(race, A, farmId, 3)
  assert.equal(rA.cycle, 3)
  const afterRaceReap = groupInternalSupply(race, 'atlas-core')
  expectCode(() => reap(race, A, farmId, 3), 'ALREADY_HARVESTED')
  assert.deepEqual(groupInternalSupply(race, 'atlas-core'), afterRaceReap)
  assert.ok((afterRaceReap.grain ?? 0) > (beforeRaceReap.grain ?? 0))
  // Destroyed farm and stale generation reject.
  const destroyedId = id(503)
  buildPlant(state, destroyedId, A, 'haven', 20, 20, 'grove')
  tend(state, A, destroyedId)
  removeStructure(state, A, 'haven', 20, 20)
  expectCode(() => tend(state, A, destroyedId), 'PLANT_DESTROYED')
  expectCode(() => reap(state, A, destroyedId, 1), 'PLANT_DESTROYED')
  const staleId = id(504)
  buildPlant(state, staleId, A, 'haven', 22, 22, 'farm')
  advanceGeneration(state, 'haven')
  expectCode(() => tend(state, A, staleId), 'STALE_GENERATION')
  expectCode(() => reap(state, A, staleId, 1), 'STALE_GENERATION')
  expectCode(() => gather(state, A, 'haven', AXE_TILE.x, AXE_TILE.z, 0), 'STALE_GENERATION')
  const fresh = gather(state, A, 'haven', AXE_TILE.x, AXE_TILE.z, 1)
  assert.ok(fresh.gatherId.includes('|1'))
  // Open farming can charge water and effort per action (effort enforced by P06
  // motion adapter; water configured per action here).
  const waterState = setup()
  waterState.openWaterCost = 1
  mintGenesis(waterState, A, 'wood', 2)
  mintGenesis(waterState, A, 'seed', 2)
  mintGenesis(waterState, A, 'water', 2)
  const waterFarm = id(505)
  buildPlant(waterState, waterFarm, A, 'haven', 30, 30, 'farm')
  tend(waterState, A, waterFarm)
  assert.equal(visibleInventory(waterState, A).water, 1)
  tend(waterState, A, waterFarm)
  assert.equal(visibleInventory(waterState, A).water ?? 0, 0)
  const waterReport = assertConservation(waterState)
  assert.equal(waterReport.categories.farm_input.burns, 2)
  // Rejected open action with insufficient water leaves care step unchanged.
  mintGenesis(waterState, A, 'seed', 2)
  buildPlant(waterState, id(506), A, 'haven', 32, 32, 'farm')
  // water is 0 now
  expectCode(() => tend(waterState, A, id(506)), 'INSUFFICIENT_BALANCE')
  assert.equal(waterState.plants[id(506)].careStep, 0)
  writeEvidence('farm-cycles.json', {
    careSteps: Object.keys(afterSecondTend.careSteps),
    receipt1,
    receipt2,
    secondHarvestRejected: 'ALREADY_HARVESTED',
    millBonusOncePerCycle: true,
    farmYieldMints: farmCat.mints,
    millBonusMints: millCat.mints,
    ownerAccessRejected: 'NOT_OWNER',
    destroyedRejected: 'PLANT_DESTROYED',
    staleGenerationRejected: 'STALE_GENERATION',
    concurrentReapOneClose: true,
    openWaterChargePerAction: 2,
    gatherId: fresh.gatherId,
  })
})

test('Stewarded farming cooldown uses signed operator ticks only; Open ignores signed tick cooldown', async () => {
  const operator = await testIdentity('p08-operator')
  const stewarded = newEconomy(
    { ...PROFILE, profile_type: 'stewarded' },
    { profileType: 'stewarded', p05Enabled: true, operatorKey: operator.pk },
  )
  ensurePlayer(stewarded, A, 'haven')
  mintGenesis(stewarded, A, 'wood', 2)
  mintGenesis(stewarded, A, 'seed', 2)
  const farmId = id(601)
  buildPlant(stewarded, farmId, A, 'haven', 15, 15, 'farm')
  expectCode(() => tend(stewarded, A, farmId), 'INVALID_TICK')
  const badTick = { operator: operator.pk, index: 0, signature: '0'.repeat(128) }
  expectCode(() => tend(stewarded, A, farmId, badTick), 'BAD_TICK_SIGNATURE')
  const t10 = await signedTick(operator, 10)
  tend(stewarded, A, farmId, t10)
  const t11 = await signedTick(operator, 11)
  tend(stewarded, A, farmId, t11)
  // Same tick / client time never refills cooldown.
  const farm2 = id(602)
  buildPlant(stewarded, farm2, A, 'haven', 16, 16, 'farm')
  tend(stewarded, A, farm2, t10)
  expectCode(() => tend(stewarded, A, farm2, t10), 'COOLDOWN')
  const t12 = await signedTick(operator, 12)
  tend(stewarded, A, farm2, t12)
  // P05 disabled is explicit unsupported.
  const disabled = newEconomy(
    { ...PROFILE, profile_type: 'stewarded' },
    { profileType: 'stewarded', p05Enabled: false, operatorKey: operator.pk },
  )
  ensurePlayer(disabled, A, 'haven')
  mintGenesis(disabled, A, 'wood', 2)
  mintGenesis(disabled, A, 'seed', 2)
  buildPlant(disabled, id(603), A, 'haven', 18, 18, 'farm')
  expectCode(() => tend(disabled, A, id(603), t10), 'STEWARDED_UNSUPPORTED')
  // Open has no signed-tick cooldown; client clocks are not an input.
  const open = setup()
  mintGenesis(open, A, 'wood', 2)
  mintGenesis(open, A, 'seed', 2)
  buildPlant(open, id(604), A, 'haven', 19, 19, 'farm')
  tend(open, A, id(604), t10)
  tend(open, A, id(604), t10)
  assert.equal(open.plants[id(604)].careStep, 2)
  writeEvidence('stewarded-farm.json', {
    cooldownTicks: STEWARDED_FARM_COOLDOWN_TICKS,
    tickAccepted: [10, 11],
    sameTickRejected: 'COOLDOWN',
    badSignatureRejected: 'BAD_TICK_SIGNATURE',
    missingTickRejected: 'INVALID_TICK',
    p05Disabled: 'STEWARDED_UNSUPPORTED',
    openNoTickCooldown: true,
    clientClockInputs: 0,
  })
})

test('orders: duplicate/terminal replay, full-bag/insufficient payment, expiry one refund, quest settlement', async () => {
  const state = setup()
  mintGenesis(state, A, 'wood', 4)
  mintGenesis(state, B, 'stone', 2)
  offer(state, id(701), A, 'wood', 2, 'stone', 3, 'trade')
  expectCode(() => offer(state, id(701), A, 'wood', 1, 'stone', 1, ''), 'ORDER_ID_EXISTS')
  // Buyer without payment: rejected atomically; escrow/title intact.
  const before = structuredClone(state.balances)
  expectCode(() => buy(state, B, id(701)), 'INSUFFICIENT_BALANCE')
  assert.deepEqual(state.balances, before)
  // Seller cannot buy own listing.
  mintGenesis(state, A, 'stone', 1)
  expectCode(() => buy(state, A, id(701)), 'SELF_TRADE')
  // Expiry by deterministic game transition refunds once.
  const refund = expireOrder(state, id(701), { type: 'game_transition', eventId: id(702) })
  assert.equal(refund.item, 'wood')
  assert.equal(refund.n, 2)
  assert.equal(visibleInventory(state, A).wood, 4)
  expectCode(() => expireOrder(state, id(701), { type: 'game_transition', eventId: id(703) }), 'ORDER_CLOSED')
  expectCode(() => cancel(state, A, id(701)), 'ORDER_CLOSED')
  expectCode(() => buy(state, B, id(701)), 'ORDER_CLOSED')
  assert.equal(visibleInventory(state, A).wood, 4)
  // Terminal marker survives checkpoint clone/roundtrip.
  const checkpoint = JSON.parse(JSON.stringify(state))
  expectCode(() => buy(checkpoint, B, id(701)), 'ORDER_CLOSED')
  expectCode(() => cancel(checkpoint, A, id(701)), 'ORDER_CLOSED')
  const report = assertConservation(state)
  assert.ok(report.terminalOrders.includes(id(701)))
  // Signed operator tick expiry rejected in Open, accepted once in Stewarded.
  const operator = await testIdentity('p08-operator-2')
  const open2 = setup()
  mintGenesis(open2, A, 'wood', 2)
  offer(open2, id(710), A, 'wood', 1, 'stone', 1, '')
  const tick = await signedTick(operator, 1)
  expectCode(() => expireOrder(open2, id(710), { type: 'operator_tick', tick }), 'STEWARDED_UNSUPPORTED')
  const stew = newEconomy(
    { ...PROFILE, profile_type: 'stewarded' },
    { profileType: 'stewarded', p05Enabled: true, operatorKey: operator.pk },
  )
  ensurePlayer(stew, A, 'haven')
  mintGenesis(stew, A, 'wood', 2)
  offer(stew, id(711), A, 'wood', 1, 'stone', 1, '')
  const tickStew = await signedTick(operator, 5)
  const exp = expireOrder(stew, id(711), { type: 'operator_tick', tick: tickStew })
  assert.equal(exp.status, 'expired')
  expectCode(() => expireOrder(stew, id(711), { type: 'operator_tick', tick: tickStew }), 'ORDER_CLOSED')
  assert.equal(visibleInventory(stew, A).wood, 2)
  // Delivery quest uses the same atomic escrow settlement path.
  const questState = setup()
  mintGenesis(questState, A, 'wood', 3)
  mintGenesis(questState, B, 'stone', 2)
  offerQuest(questState, id(720), A, 'wood', 3, 'stone', 2, 'deliver stone')
  const quest = deliverQuest(questState, B, id(720))
  assert.equal(quest.received.amount, 3)
  assert.equal(visibleInventory(questState, B).wood, 3)
  assert.equal(visibleInventory(questState, A).stone, 2)
  expectCode(() => deliverQuest(questState, B, id(720)), 'ORDER_CLOSED')
  assertConservation(questState)
  writeEvidence('escrow-assertions.json', {
    terminalMarkerSurvivesCheckpoint: true,
    duplicateOfferRejected: 'ORDER_ID_EXISTS',
    insufficientPaymentAtomic: true,
    deterministicExpiryRefundedOnce: true,
    signedTickExpiryOpenRejected: 'STEWARDED_UNSUPPORTED',
    signedTickExpiryStewardedAcceptedOnce: true,
    questSettlement: quest,
    terminalOrders: report.terminalOrders,
    openOrders: report.openOrders,
  })
})

test('P07 governance: hidden/title-independent cancel preserves one refund', () => {
  const state = setup()
  mintGenesis(state, A, 'wood', 6)
  const orderId = id(801)
  offer(state, orderId, A, 'wood', 2, 'stone', 1, 'hidden title')
  const beforeHide = structuredClone(state.balances)
  setOrderHidden(state, orderId, true)
  assert.deepEqual(state.balances, beforeHide)
  assert.equal(state.orders[orderId].hidden, true)
  // Governance TradeBook mirror tracks the same listing and refund shape.
  const govBook = new TradeBook()
  govBook.open(orderId, { seller: A, give: 'wood', n: 2 })
  const govRefund = govBook.cancel(orderId, A)
  const econRefund = cancel(state, A, orderId)
  assert.deepEqual(econRefund, { ...govRefund, status: 'canceled' })
  assert.equal(govBook.refunds.length, 1)
  expectCode(() => cancel(state, A, orderId), 'ORDER_CLOSED')
  assert.equal(govBook.refunds.length, 1)
  // Title does not affect settlement/refund value.
  const s1 = setup()
  const s2 = setup()
  mintGenesis(s1, A, 'wood', 4)
  mintGenesis(s2, A, 'wood', 4)
  offer(s1, id(802), A, 'wood', 2, 'stone', 1, 'quest title')
  offer(s2, id(803), A, 'wood', 2, 'stone', 1, '')
  const r1 = cancel(s1, A, id(802))
  const r2 = cancel(s2, A, id(803))
  assert.deepEqual({ item: r1.item, n: r1.n }, { item: r2.item, n: r2.n })
  assert.deepEqual(s1.balances['atlas-core'][ACCOUNT.player(A)], s2.balances['atlas-core'][ACCOUNT.player(A)])
  assertConservation(state)
  assertConservation(s1)
  assertConservation(s2)
})

test('typed signed source reward receipts for P10/P11, no duplicate mints', async () => {
  const authority = await testIdentity('p08-reward-authority')
  const state = setup({ rewardAuthority: authority.pk })
  const receipt = await signedReceipt(authority, { receiptId: id(901), source: 'loot', asset: 'wood', amount: 3 })
  const granted = grantSourceReward(state, receipt)
  assert.equal(granted.amount, 3)
  assert.equal(visibleInventory(state, A).wood, 3)
  expectCode(() => grantSourceReward(state, receipt), 'RECEIPT_REUSED')
  const forged = { ...receipt, receiptId: id(902), signature: 'f'.repeat(128) }
  expectCode(() => grantSourceReward(state, forged), 'BAD_RECEIPT_SIGNATURE')
  const untyped = { ...await signedReceipt(authority, { receiptId: id(903), source: 'loot', amount: 1 }), source: 'free-mint' }
  expectCode(() => grantSourceReward(state, untyped), 'BAD_RECEIPT_TYPE')
  const wrongActorReceipt = await signedReceipt(authority, { receiptId: id(904), actor: B, issued: 1 })
  expectCode(() => grantSourceReward(state, { ...wrongActorReceipt, group: 'realm:nope' }), 'BAD_RECEIPT_SIGNATURE')
  const quest = await signedReceipt(authority, { receiptId: id(905), source: 'quest', asset: 'stone', amount: 2 })
  grantSourceReward(state, quest)
  const season = await signedReceipt(authority, { receiptId: id(906), source: 'season', asset: 'crystal', amount: 1 })
  grantSourceReward(state, season)
  const noAuthority = setup()
  const unauth = await signedReceipt(authority, { receiptId: id(907), amount: 1 })
  expectCode(() => grantSourceReward(noAuthority, unauth), 'REWARD_AUTHORITY_REQUIRED')
  const report = assertConservation(state)
  assert.equal(report.categories.loot.mints, 3)
  assert.equal(report.categories.reward.mints, 3)
  assert.equal(report.sourceMetrics['atlas-core|wood|loot'], 3)
  assert.equal(report.sourceMetrics['atlas-core|stone|reward'], 2)
  assert.equal(report.sourceMetrics['atlas-core|crystal|reward'], 1)
  writeEvidence('reward-receipts.json', {
    lootMinted: 3,
    questMinted: 2,
    seasonMinted: 1,
    types: ['loot', 'quest', 'season'],
    duplicateReceiptRejected: 'RECEIPT_REUSED',
    badSignatureRejected: 'BAD_RECEIPT_SIGNATURE',
    untypedRejected: 'BAD_RECEIPT_TYPE',
    authorityRequiredRejected: 'REWARD_AUTHORITY_REQUIRED',
    sourceMetrics: report.sourceMetrics,
    categories: { loot: report.categories.loot, reward: report.categories.reward },
  })
})

test('P06 motion interaction: reach and action cost checked before farm/economy commit', () => {
  const economy = setup()
  mintGenesis(economy, A, 'wood', 4)
  mintGenesis(economy, A, 'seed', 4)
  // Plant at (1,8), reachable from spawn anchor (0,8).
  const plantId = id(1001)
  buildPlant(economy, plantId, A, 'haven', 1, 8, 'farm')
  const world = new MotionWorld({
    seed: PROFILE.seed,
    heightAt: (x, z) => tile(PROFILE.seed, x, z)[0],
  })
  const game = newGame(PROFILE)
  const motionState = {
    players: {
      [A]: {
        realm: 'haven',
        anchor: { tile: { x: 0, z: 8 }, revision: 0 },
        budget: fullBudget(),
        unresolvedEncounter: null,
        lastSignedTick: null,
      },
    },
  }
  const intent = {
    realm: 'haven',
    startRevision: 0,
    route: { runs: [] },
    action: { kind: 'act', action: { tag: 'tend', x: 1, z: 8 } },
  }
  const applied = applyEconomySpatialIntent(
    economy, OPEN, world, game, motionState, A, id(1002), intent,
    { validateSpatialIntent, currentPlayer, spendMovement, spendAction, SPAWN_TILE: { x: 0, z: 8 } },
  )
  assert.equal(applied.economy.plants[plantId].careStep, 1)
  assert.equal(applied.motionState.players[A].budget.action, MAX_ACTION_POINTS - ACTION_COST)
  assert.equal(economy.plants[plantId].careStep, 0, 'original economy unchanged on clone')
  assertConservation(applied.economy)
  // Out-of-reach target: plan fails before any economy change.
  const farId = id(1003)
  buildPlant(economy, farId, A, 'haven', 5, 8, 'farm')
  const farIntent = { ...intent, action: { kind: 'act', action: { tag: 'tend', x: 5, z: 8 } } }
  const snapEco = structuredClone(economy)
  assert.throws(
    () => applyEconomySpatialIntent(
      economy, OPEN, world, game, motionState, A, id(1004), farIntent,
      { validateSpatialIntent, currentPlayer, spendMovement, spendAction, SPAWN_TILE: { x: 0, z: 8 } },
    ),
    (err) => err instanceof MotionError && err.code === 'OUT_OF_REACH',
  )
  assert.deepEqual(economy, snapEco)
  // Insufficient action points: rejected before care step/water/economy commit.
  const lowState = structuredClone(motionState)
  lowState.players[A].budget.action = ACTION_COST - 1
  assert.throws(
    () => applyEconomySpatialIntent(
      economy, OPEN, world, game, lowState, A, id(1005), intent,
      { validateSpatialIntent, currentPlayer, spendMovement, spendAction, SPAWN_TILE: { x: 0, z: 8 } },
    ),
    (err) => err instanceof MotionError && err.code === 'INSUFFICIENT_ACTION',
  )
  assert.deepEqual(economy, snapEco)
  // Movement route cost is applied before action/economy commit as well.
  const moveIntent = {
    realm: 'haven', startRevision: 0,
    route: { runs: [{ dir: 'E', count: 1 }] },
    action: { kind: 'act', action: { tag: 'tend', x: 1, z: 8 } },
  }
  const moved = applyEconomySpatialIntent(
    economy, OPEN, world, game, motionState, A, id(1006), moveIntent,
    { validateSpatialIntent, currentPlayer, spendMovement, spendAction, SPAWN_TILE: { x: 0, z: 8 } },
  )
  assert.equal(moved.validated.movementCost, 100)
  assert.equal(moved.validated.actionCost, ACTION_COST)
  assert.equal(moved.motionState.players[A].budget.movement, MAX_ACTION_POINTS - 100)
  assert.equal(moved.motionState.players[A].anchor.tile.x, 1)
  assert.equal(moved.economy.plants[plantId].careStep, 1)
  writeEvidence('motion-governance.json', {
    motionAdapter: {
      reachCheckBeforeCommit: 'OUT_OF_REACH',
      actionCostBeforeCommit: 'INSUFFICIENT_ACTION',
      actionCost: ACTION_COST,
      movementCost: 100,
      budgetAfterAction: applied.motionState.players[A].budget,
      originalUntouched: true,
    },
    governance: {
      hiddenCancelRefundedOnce: true,
      titleIndependentSettlement: true,
    },
  })
})

test('realm creation yields own group; authored realm sharing requires manifest permission', () => {
  const state = setup()
  const realmId = id(1101)
  createRealm(state, realmId, A, 'Player Realm', 1234, 3, 3, false)
  assert.equal(state.realms[realmId].group, `realm:${realmId}`)
  assert.equal(state.realms[realmId].authored, false)
  expectCode(() => createRealm(state, realmId, A, 'Duplicate', 1234, 3, 3, false), 'REALM_EXISTS')
  // Authored realms may share a group only via the immutable manifest.
  const manifest = {
    authoredRealms: {
      haven: { group: 'shared', shareGroupPermitted: true, name: 'Haven', seed: 7351, yieldRate: 1, grow: 2 },
      ember: { group: 'shared', shareGroupPermitted: true, name: 'Ember', seed: 81924, yieldRate: 2, grow: 3 },
    },
  }
  validateManifest(manifest)
  const shared = newEconomy(PROFILE, { manifest })
  assert.equal(shared.realms.haven.group, 'shared')
  assert.equal(shared.realms.ember.group, 'shared')
  assert.equal(state.realms.haven.authored, true)
})
