// Test-only JS mirror of contracts/legacy-world/src/v2/economy.rs (P08). Production durable
// authority remains Rust; this mirror lets Node verify conservation, farming,
// recipes, escrow trade and reward receipts while Rust builds are blocked.
import crypto from 'node:crypto'
import { tile } from '../v2/reference.mjs'
import { canonicalJson } from '../v2/codec.mjs'

export const MAX_BALANCE = 1_000_000_000_000
export const MAX_RECIPE_LINES = 8
export const MAX_RECIPE_UNITS = 64
export const MAX_ORDER_QTY = 999
export const MAX_TITLE_CHARS = 48
export const MAX_DESIGN_NAME_CHARS = 22
export const MAX_DESIGN_AMOUNT = 24
export const FARM_BASE_YIELD = 3
export const FARM_MILL_BONUS = 2
export const FARM_SEED_YIELD = 1
export const MILL_RADIUS = 4
export const STEWARDED_FARM_COOLDOWN_TICKS = 1
export const OPEN_EFFORT_COST = 100
export const R = 72

export const NATIVE_ASSETS = Object.freeze([
  'wood', 'fiber', 'stone', 'seed', 'grain', 'crystal', 'water',
])
export const NATIVE_SET = new Set(NATIVE_ASSETS)

export const BUILTIN_ASSETS = Object.freeze({
  wood: { id: 'wood', class: 'native' },
  fiber: { id: 'fiber', class: 'native' },
  stone: { id: 'stone', class: 'native' },
  seed: { id: 'seed', class: 'native' },
  grain: { id: 'grain', class: 'native' },
  crystal: { id: 'crystal', class: 'native' },
  water: { id: 'water', class: 'native' },
  plank: { id: 'plank', class: 'crafted' },
  cloth: { id: 'cloth', class: 'crafted' },
  lantern: { id: 'lantern', class: 'crafted' },
  bread: { id: 'bread', class: 'crafted' },
  axe: { id: 'axe', class: 'tool', toolBonus: { resources: [1, 5], bonus: 2 } },
  pick: { id: 'pick', class: 'tool', toolBonus: { resources: [2, 4], bonus: 2 } },
})

export const BUILTIN_RECIPES = Object.freeze({
  axe: { bill: [['wood', 2], ['stone', 2]], output: 'axe', quantity: 1, class: 'tool' },
  plank: { bill: [['wood', 2]], output: 'plank', quantity: 2, class: 'crafted' },
  cloth: { bill: [['fiber', 2]], output: 'cloth', quantity: 1, class: 'crafted' },
  lantern: { bill: [['crystal', 1], ['wood', 1]], output: 'lantern', quantity: 1, class: 'crafted' },
  bread: { bill: [['grain', 2]], output: 'bread', quantity: 1, class: 'crafted' },
  pick: { bill: [['stone', 3], ['wood', 1]], output: 'pick', quantity: 1, class: 'tool' },
})

export const CONSTRUCTION_COSTS = Object.freeze({
  hut: [['plank', 2], ['stone', 2]],
  hall: [['plank', 3], ['stone', 3], ['cloth', 1]],
  farm: [['wood', 1], ['seed', 1]],
  grove: [['seed', 1]],
  bridge: [['wood', 2]],
  portal: [['stone', 2], ['crystal', 1]],
  beacon: [['lantern', 1]],
  fence: [['wood', 1]],
  path: [['stone', 1]],
  mill: [['plank', 2], ['cloth', 1]],
  tent: [['cloth', 1], ['wood', 1]],
})

export const DESIGN_MATERIALS = Object.freeze([
  'wood', 'stone', 'crystal', 'grain', 'cloth', 'bread', 'plank', 'fiber',
])
export const REWARD_SOURCES = Object.freeze(['loot', 'quest', 'community', 'season'])
export const RECONCILIATION_CATEGORIES = Object.freeze([
  'genesis', 'gather', 'farm_yield', 'mill_bonus', 'farm_input', 'craft',
  'loot', 'construction', 'community', 'trade', 'cancellation', 'migration',
  'disconnect', 'reward', 'expiry',
])

export class EconomyError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'EconomyError'
    this.code = code
    this.detail = detail
  }
}

export function accountKey(account) {
  if (typeof account === 'string') return account
  if (account.type === 'player') return `player:${account.id}`
  if (account.type === 'escrow') return `escrow:${account.id}`
  if (account.type === 'project') return `project:${account.id}`
  if (account.type === 'source') return `source:${account.kind}`
  if (account.type === 'sink') return `sink:${account.kind}`
  throw new EconomyError('BAD_ACCOUNT')
}

export const ACCOUNT = Object.freeze({
  player: (id) => `player:${id}`,
  escrow: (id) => `escrow:${id}`,
  project: (id) => `project:${id}`,
  source: (kind) => `source:${kind}`,
  sink: (kind) => `sink:${kind}`,
})

function accountType(account) {
  return account.slice(0, account.indexOf(':'))
}
function isInternal(account) {
  const t = accountType(account)
  return t === 'player' || t === 'escrow' || t === 'project'
}
function isHex64(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}
function isHex128(value) {
  return typeof value === 'string' && /^[0-9a-f]{128}$/.test(value)
}
function isValidItemRef(value) {
  return typeof value === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(value)
}
function checkedAmount(value, code = 'INVALID_AMOUNT') {
  if (!Number.isSafeInteger(value) || value <= 0) throw new EconomyError(code)
  if (value > MAX_BALANCE) throw new EconomyError('ARITHMETIC_OVERFLOW')
  return value
}
function checkedAdd(a, b) {
  const r = a + b
  if (!Number.isSafeInteger(r) || Math.abs(r) > MAX_BALANCE) {
    throw new EconomyError('ARITHMETIC_OVERFLOW')
  }
  return r
}
function validText(value, max, optional = false) {
  if (typeof value !== 'string') throw new EconomyError('BAD_TEXT')
  if (optional && value === '') return value
  const chars = [...value]
  if (
    value.trim().length === 0 ||
    chars.length > max ||
    !chars.every((c) => /[\p{L}\p{N}]/u.test(c) || " ,.'!?-+&()".includes(c))
  ) {
    throw new EconomyError('BAD_TEXT')
  }
  return value
}
function emptyMetrics() {
  return {
    source: {},
    sink: {},
    categoryMints: {},
    categoryBurns: {},
    categoryInternal: {},
    categoryOps: {},
    cancellationRefunds: {},
  }
}
function bump(map, key, amount = 1) {
  map[key] = (map[key] || 0) + amount
}
function ensureObject(obj, key) {
  if (!Object.hasOwn(obj, key)) obj[key] = {}
  return obj[key]
}
function addGroup(state, groupId) {
  if (Object.hasOwn(state.groups, groupId)) return state.groups[groupId]
  const recipes = {}
  for (const [id, r] of Object.entries(BUILTIN_RECIPES)) {
    recipes[id] = {
      id, group: groupId,
      bill: r.bill.map(([a, n]) => [a, n]),
      output: r.output, quantity: r.quantity, class: r.class, builtin: true,
    }
  }
  const assets = {}
  for (const id of Object.keys(BUILTIN_ASSETS)) assets[id] = true
  state.groups[groupId] = { assets, recipes, projects: {} }
  state.balances[groupId] = {}
  state.opening[groupId] = {}
  return state.groups[groupId]
}

export function defaultManifest(profile = {}) {
  return {
    authoredRealms: {
      haven: {
        group: 'atlas-core', shareGroupPermitted: true,
        name: 'Haven', seed: profile.seed ?? 7351,
        yieldRate: profile.yield_rate ?? 1, grow: profile.grow ?? 2,
        commons: !!profile.commons,
      },
      ember: {
        group: 'atlas-core', shareGroupPermitted: true,
        name: 'Ember Reach', seed: 81924, yieldRate: 2, grow: 3,
        commons: false,
      },
    },
  }
}

export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || !manifest.authoredRealms) {
    throw new EconomyError('BAD_MANIFEST')
  }
  const byGroup = new Map()
  for (const [realmId, entry] of Object.entries(manifest.authoredRealms)) {
    if (!entry || typeof entry.group !== 'string' || entry.group.length === 0) {
      throw new EconomyError('BAD_MANIFEST')
    }
    if (!byGroup.has(entry.group)) byGroup.set(entry.group, [])
    byGroup.get(entry.group).push([realmId, entry])
  }
  for (const [, entries] of byGroup) {
    if (entries.length > 1 && !entries.every(([, e]) => e.shareGroupPermitted === true)) {
      throw new EconomyError('SHARE_NOT_PERMITTED')
    }
  }
  return manifest
}

export function newEconomy(profile = {}, options = {}) {
  const yieldRate = profile.yield_rate ?? 1
  const grow = profile.grow ?? 2
  if (!(yieldRate >= 1 && yieldRate <= 4 && grow >= 1 && grow <= 6)) {
    throw new EconomyError('BAD_PROFILE')
  }
  const declared = options.profileType ?? profile.profile_type ?? 'open'
  const mode = declared === 'stewarded'
    ? { kind: 'stewarded', p05Enabled: options.p05Enabled ?? true }
    : { kind: 'open' }
  const manifest = validateManifest(options.manifest ?? defaultManifest(profile))
  const state = {
    version: 1,
    mode,
    manifest: structuredClone(manifest),
    operatorKey: options.operatorKey ?? null,
    rewardAuthority: options.rewardAuthority ?? null,
    openWaterCost: options.openWaterCost ?? 0,
    assets: structuredClone(BUILTIN_ASSETS),
    groups: {},
    realms: {},
    players: {},
    balances: {},
    opening: {},
    metrics: emptyMetrics(),
    orders: {},
    terminalOrders: {},
    plants: {},
    structures: {},
    gathered: {},
    harvestReceipts: {},
    usedReceipts: {},
    designs: {},
  }
  if (state.operatorKey !== null && !isHex64(state.operatorKey)) throw new EconomyError('BAD_KEY')
  if (state.rewardAuthority !== null && !isHex64(state.rewardAuthority)) throw new EconomyError('BAD_KEY')
  for (const [realmId, entry] of Object.entries(manifest.authoredRealms)) {
    addGroup(state, entry.group)
    state.realms[realmId] = {
      id: realmId,
      name: entry.name ?? realmId,
      group: entry.group,
      authored: true,
      owner: '',
      seed: entry.seed ?? 7351,
      yieldRate: entry.yieldRate ?? 1,
      grow: entry.grow ?? 2,
      commons: !!entry.commons,
      generation: 0,
    }
  }
  return state
}

export function ensurePlayer(state, actor, realm) {
  if (!Object.hasOwn(state.players, actor)) {
    state.players[actor] = { realm: realm ?? 'haven' }
  }
  return state.players[actor]
}
export function playerRealm(state, actor) {
  ensurePlayer(state, actor, 'haven')
  return state.players[actor].realm
}
export function activeGroup(state, actor) {
  const realm = state.realms[playerRealm(state, actor)]
  if (!realm) throw new EconomyError('UNKNOWN_REALM')
  return realm.group
}
export function accountBalance(state, group, account, asset) {
  return state.balances[group]?.[account]?.[asset] ?? 0
}
function setBalance(state, group, account, asset, value) {
  const accounts = ensureObject(state.balances, group)
  const bag = ensureObject(accounts, account)
  if (value === 0) delete bag[asset]
  else bag[asset] = value
  if (Object.keys(bag).length === 0) delete accounts[account]
}
function assetKnown(state, group, asset) {
  return state.groups[group]?.assets?.[asset] === true
}

// Double-entry post batch: every transaction must balance per asset. All
// debits/credits are validated on a preview before any state changes.
export function postBatch(state, group, txs) {
  if (!state.groups[group]) throw new EconomyError('UNKNOWN_GROUP')
  if (!Array.isArray(txs) || txs.length === 0) throw new EconomyError('EMPTY_TRANSACTION')
  const preview = new Map()
  for (const tx of txs) {
    if (!tx || typeof tx.category !== 'string' || !Array.isArray(tx.postings)) {
      throw new EconomyError('BAD_TRANSACTION')
    }
    if (!RECONCILIATION_CATEGORIES.includes(tx.category)) {
      throw new EconomyError('BAD_CATEGORY')
    }
    const sums = new Map()
    for (const p of tx.postings) {
      if (!p || typeof p.account !== 'string' || typeof p.asset !== 'string') {
        throw new EconomyError('BAD_POSTING')
      }
      if (!Number.isSafeInteger(p.delta) || p.delta === 0) {
        throw new EconomyError('BAD_AMOUNT')
      }
      const type = accountType(p.account)
      if (!['player', 'escrow', 'project', 'source', 'sink'].includes(type)) {
        throw new EconomyError('BAD_ACCOUNT')
      }
      if (type === 'source' && p.delta > 0) throw new EconomyError('BAD_SOURCE_SIGN')
      if (type === 'sink' && p.delta < 0) throw new EconomyError('BAD_SINK_SIGN')
      if (!assetKnown(state, group, p.asset)) throw new EconomyError('UNKNOWN_ASSET')
      const sum = checkedAdd(sums.get(p.asset) || 0, p.delta)
      sums.set(p.asset, sum)
      const key = `${p.account}|${p.asset}`
      const base = preview.has(key)
        ? preview.get(key)
        : accountBalance(state, group, p.account, p.asset)
      const next = checkedAdd(base, p.delta)
      if (isInternal(p.account) && next < 0) {
        throw new EconomyError('INSUFFICIENT_BALANCE')
      }
      preview.set(key, next)
    }
    for (const sum of sums.values()) {
      if (sum !== 0) throw new EconomyError('UNBALANCED_TRANSACTION')
    }
  }
  // Commit preview atomically.
  for (const [key, value] of preview) {
    const sep = key.lastIndexOf('|')
    const account = key.slice(0, sep)
    const asset = key.slice(sep + 1)
    setBalance(state, group, account, asset, value)
  }
  // Update per-source/sink/category metrics from the committed transactions.
  const m = state.metrics
  for (const tx of txs) {
    bump(m.categoryOps, `${group}|${tx.category}`)
    const internalMoved = new Map()
    for (const p of tx.postings) {
      const type = accountType(p.account)
      if (type === 'source') {
        const kind = p.account.slice('source:'.length)
        const minted = -p.delta
        bump(m.source, `${group}|${p.asset}|${kind}`, minted)
        bump(m.categoryMints, `${group}|${p.asset}|${tx.category}`, minted)
      } else if (type === 'sink') {
        const kind = p.account.slice('sink:'.length)
        const burned = p.delta
        bump(m.sink, `${group}|${p.asset}|${kind}`, burned)
        bump(m.categoryBurns, `${group}|${p.asset}|${tx.category}`, burned)
      } else if (p.delta > 0) {
        internalMoved.set(p.asset, (internalMoved.get(p.asset) || 0) + p.delta)
      }
    }
    for (const [asset, moved] of internalMoved) {
      bump(m.categoryInternal, `${group}|${asset}|${tx.category}`, moved)
      if (tx.category === 'cancellation') {
        bump(m.cancellationRefunds, `${group}|${asset}`, moved)
      }
    }
  }
}

export function mintGenesis(state, actor, asset, amount) {
  checkedAmount(amount)
  const group = activeGroup(state, actor)
  if (!assetKnown(state, group, asset)) throw new EconomyError('UNKNOWN_ASSET')
  postBatch(state, group, [{
    category: 'genesis',
    postings: [
      { account: ACCOUNT.source('genesis'), asset, delta: -amount },
      { account: ACCOUNT.player(actor), asset, delta: amount },
    ],
  }])
}

export function visibleInventory(state, actor) {
  const group = activeGroup(state, actor)
  const out = {}
  for (const [asset, amount] of Object.entries(state.balances[group]?.[ACCOUNT.player(actor)] ?? {})) {
    if (amount > 0) out[asset] = amount
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)))
}

export function parkedInventory(state, actor) {
  const group = activeGroup(state, actor)
  const out = {}
  for (const g of Object.keys(state.groups).sort()) {
    if (g === group) continue
    const bag = {}
    for (const [asset, amount] of Object.entries(state.balances[g]?.[ACCOUNT.player(actor)] ?? {})) {
      if (amount > 0) bag[asset] = amount
    }
    if (Object.keys(bag).length > 0) out[g] = bag
  }
  return out
}

export function groupInternalSupply(state, group) {
  if (!state.groups[group]) throw new EconomyError('UNKNOWN_GROUP')
  const out = {}
  for (const [account, bag] of Object.entries(state.balances[group] ?? {})) {
    if (!isInternal(account)) continue
    for (const [asset, amount] of Object.entries(bag)) {
      out[asset] = (out[asset] || 0) + amount
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)))
}

export function createRealm(state, eventId, owner, name, seed, yieldRate, grow, commons) {
  if (!isHex64(eventId)) throw new EconomyError('BAD_EVENT_ID')
  if (Object.hasOwn(state.realms, eventId)) throw new EconomyError('REALM_EXISTS')
  if (state.manifest.authoredRealms[eventId]) throw new EconomyError('REALM_EXISTS')
  validText(name, 28)
  if (!(Number.isInteger(yieldRate) && yieldRate >= 1 && yieldRate <= 4)) {
    throw new EconomyError('BAD_YIELD')
  }
  if (!(Number.isInteger(grow) && grow >= 1 && grow <= 6)) {
    throw new EconomyError('BAD_GROW')
  }
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new EconomyError('BAD_SEED')
  }
  const group = `realm:${eventId}`
  addGroup(state, group)
  state.realms[eventId] = {
    id: eventId, name, group, authored: false, owner,
    seed, yieldRate, grow, commons: !!commons, generation: 0,
  }
  return state.realms[eventId]
}

export function travel(state, actor, destination) {
  const realm = state.realms[destination]
  if (!realm) throw new EconomyError('UNKNOWN_REALM')
  ensurePlayer(state, actor, 'haven')
  const fromRealm = state.players[actor].realm
  const fromGroup = state.realms[fromRealm].group
  state.players[actor].realm = destination
  if (fromGroup !== realm.group) {
    bump(state.metrics.categoryOps, `${fromGroup}|migration`)
    bump(state.metrics.categoryOps, `${realm.group}|migration`)
  }
  return {
    fromRealm, toRealm: destination, fromGroup, toGroup: realm.group,
    crossGroup: fromGroup !== realm.group,
    activeBag: visibleInventory(state, actor),
    parked: parkedInventory(state, actor),
  }
}

export function returnHome(state, actor) {
  ensurePlayer(state, actor, 'haven')
  if (state.players[actor].realm === 'haven') throw new EconomyError('ALREADY_HOME')
  return travel(state, actor, 'haven')
}

export function recordDisconnect(state, actor) {
  const group = activeGroup(state, actor)
  bump(state.metrics.categoryOps, `${group}|disconnect`)
  return { actor, group, parked: parkedInventory(state, actor), ledgerChanged: false }
}

export function gatherId(realm, x, z, generation) {
  return `${realm}|${x}|${z}|${generation}`
}

function structureKey(realm, x, z) {
  return `${realm}|${x}|${z}`
}
function activeRealmOf(state, actor, realm) {
  if (!state.realms[realm]) throw new EconomyError('UNKNOWN_REALM')
  ensurePlayer(state, actor, 'haven')
  if (state.players[actor].realm !== realm) throw new EconomyError('WRONG_REALM')
  return state.realms[realm]
}

export function gather(state, actor, realmId, x, z, expectedGeneration) {
  if (!Number.isInteger(x) || !Number.isInteger(z) || Math.abs(x) > R || Math.abs(z) > R) {
    throw new EconomyError('OUTSIDE_MAP')
  }
  const realm = activeRealmOf(state, actor, realmId)
  if (expectedGeneration !== realm.generation) throw new EconomyError('STALE_GENERATION')
  const id = gatherId(realmId, x, z, realm.generation)
  if (state.gathered[id]) throw new EconomyError('ALREADY_GATHERED')
  if (state.structures[structureKey(realmId, x, z)]) throw new EconomyError('TILE_OCCUPIED')
  const [, res] = tile(realm.seed, x, z)
  let asset, base, tool
  if (res === 1 || res === 5) [asset, base, tool] = ['wood', 3, 'axe']
  else if (res === 2) [asset, base, tool] = ['stone', 3, 'pick']
  else if (res === 3) [asset, base, tool] = ['fiber', 2, '']
  else if (res === 4) [asset, base, tool] = ['crystal', 1, 'pick']
  else throw new EconomyError('NO_RESOURCE')
  const group = realm.group
  // Equipment bonus applies only to a tool in the active group bag.
  const activeTool = tool !== '' && accountBalance(state, group, ACCOUNT.player(actor), tool) > 0
  const bonus = activeTool ? 2 : 0
  const amount = checkedAdd(base, bonus) * realm.yieldRate
  if (!Number.isSafeInteger(amount) || amount > MAX_BALANCE) throw new EconomyError('ARITHMETIC_OVERFLOW')
  const postings = [
    { account: ACCOUNT.source('gather'), asset, delta: -amount },
    { account: ACCOUNT.player(actor), asset, delta: amount },
  ]
  const hasSeed = res === 1 || res === 3 || res === 5
  if (hasSeed) {
    postings.push(
      { account: ACCOUNT.source('gather'), asset: 'seed', delta: -FARM_SEED_YIELD },
      { account: ACCOUNT.player(actor), asset: 'seed', delta: FARM_SEED_YIELD },
    )
  }
  postBatch(state, group, [{ category: 'gather', postings }])
  state.gathered[id] = true
  return { gatherId: id, asset, amount, seed: hasSeed ? FARM_SEED_YIELD : 0, toolBonus: bonus }
}

export function aggregateBill(bill) {
  if (!Array.isArray(bill) || bill.length === 0) throw new EconomyError('INVALID_BILL')
  const totals = new Map()
  for (const line of bill) {
    if (!Array.isArray(line) || line.length !== 2) throw new EconomyError('INVALID_BILL')
    const [asset, amount] = line
    if (typeof asset !== 'string' || asset.length === 0) throw new EconomyError('INVALID_BILL')
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new EconomyError('INVALID_BILL')
    const next = checkedAdd(totals.get(asset) || 0, amount)
    totals.set(asset, next)
  }
  const entries = [...totals.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
  if (entries.length > MAX_RECIPE_LINES) throw new EconomyError('BILL_TOO_LARGE')
  let total = 0
  for (const [, amount] of entries) {
    if (amount > MAX_RECIPE_UNITS) throw new EconomyError('BILL_TOO_LARGE')
    total = checkedAdd(total, amount)
    if (total > MAX_RECIPE_UNITS) throw new EconomyError('BILL_TOO_LARGE')
  }
  return entries
}

export function constructionBill(kind) {
  const cost = CONSTRUCTION_COSTS[kind]
  if (!cost) throw new EconomyError('UNKNOWN_BUILDING')
  return aggregateBill(cost)
}
function constructionTx(state, actor, kind) {
  const group = activeGroup(state, actor)
  const bill = constructionBill(kind)
  const postings = []
  for (const [asset, amount] of bill) {
    if (!assetKnown(state, group, asset)) throw new EconomyError('UNKNOWN_ASSET')
    postings.push(
      { account: ACCOUNT.player(actor), asset, delta: -amount },
      { account: ACCOUNT.sink('construction'), asset, delta: amount },
    )
  }
  return { category: 'construction', postings }
}

export function burnConstruction(state, actor, kind) {
  const tx = constructionTx(state, actor, kind)
  postBatch(state, activeGroup(state, actor), [tx])
  return tx
}

function buildingIdInUse(state, eventId) {
  return Object.hasOwn(state.plants, eventId) ||
    Object.values(state.structures).some((s) => s.id === eventId)
}

export function buildPlant(state, eventId, actor, realmId, x, z, kind) {
  if (!isHex64(eventId)) throw new EconomyError('BAD_EVENT_ID')
  if (kind !== 'farm' && kind !== 'grove') throw new EconomyError('BAD_PLANT')
  if (!Number.isInteger(x) || !Number.isInteger(z) || Math.abs(x) > R || Math.abs(z) > R) {
    throw new EconomyError('OUTSIDE_MAP')
  }
  const realm = activeRealmOf(state, actor, realmId)
  if (buildingIdInUse(state, eventId)) throw new EconomyError('EVENT_ID_EXISTS')
  const key = structureKey(realmId, x, z)
  if (state.structures[key]) throw new EconomyError('TILE_OCCUPIED')
  const tx = constructionTx(state, actor, kind)
  postBatch(state, realm.group, [tx])
  const plant = {
    id: eventId, owner: actor, realm: realmId, group: realm.group,
    x, z, kind, need: realm.grow, careStep: 0, careSteps: {},
    cycle: 1, alive: true, generation: realm.generation, lastTick: null,
  }
  state.plants[eventId] = plant
  state.structures[key] = {
    id: eventId, kind, owner: actor, realm: realmId, x, z, plantId: eventId,
  }
  return plant
}

export function buildMill(state, eventId, actor, realmId, x, z) {
  if (!isHex64(eventId)) throw new EconomyError('BAD_EVENT_ID')
  if (!Number.isInteger(x) || !Number.isInteger(z) || Math.abs(x) > R || Math.abs(z) > R) {
    throw new EconomyError('OUTSIDE_MAP')
  }
  const realm = activeRealmOf(state, actor, realmId)
  if (buildingIdInUse(state, eventId)) throw new EconomyError('EVENT_ID_EXISTS')
  const key = structureKey(realmId, x, z)
  if (state.structures[key]) throw new EconomyError('TILE_OCCUPIED')
  const tx = constructionTx(state, actor, 'mill')
  postBatch(state, realm.group, [tx])
  state.structures[key] = {
    id: eventId, kind: 'mill', owner: actor, realm: realmId, x, z, plantId: null,
  }
  return state.structures[key]
}

export function removeStructure(state, actor, realmId, x, z) {
  const realm = activeRealmOf(state, actor, realmId)
  const key = structureKey(realmId, x, z)
  const structure = state.structures[key]
  if (!structure) throw new EconomyError('UNKNOWN_BUILDING')
  if (structure.owner !== actor) throw new EconomyError('NOT_OWNER')
  if (structure.plantId) {
    const plant = state.plants[structure.plantId]
    if (plant) plant.alive = false
  }
  delete state.structures[key]
  void realm
  return structure
}

export function advanceGeneration(state, realmId) {
  const realm = state.realms[realmId]
  if (!realm) throw new EconomyError('UNKNOWN_REALM')
  if (!Number.isSafeInteger(realm.generation + 1)) throw new EconomyError('ARITHMETIC_OVERFLOW')
  realm.generation += 1
  return realm.generation
}

export function plantAt(state, realmId, x, z) {
  const structure = state.structures[structureKey(realmId, x, z)]
  if (!structure || !structure.plantId) return null
  const plant = state.plants[structure.plantId]
  return plant && plant.alive ? plant : null
}

export function operatorTickBody(operator, index) {
  return canonicalJson(['freeworld-operator-tick', 1, operator, index])
}

export function sourceReceiptBody(receipt) {
  return canonicalJson([
    'freeworld-source-receipt', 1, receipt.source, receipt.receiptId,
    receipt.group, receipt.realm, receipt.actor, receipt.asset, receipt.amount,
  ])
}

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
export function verifyEd25519(publicKeyHex, message, signatureHex) {
  if (!isHex64(publicKeyHex) || !isHex128(signatureHex)) return false
  try {
    const key = crypto.createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
      format: 'der',
      type: 'spki',
    })
    return crypto.verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(signatureHex, 'hex'))
  } catch {
    return false
  }
}

export function verifyOperatorTick(state, tick) {
  if (state.mode.kind !== 'stewarded' || !state.mode.p05Enabled) {
    throw new EconomyError('STEWARDED_UNSUPPORTED')
  }
  if (
    !tick || typeof tick !== 'object' ||
    !isHex64(tick.operator) || !Number.isSafeInteger(tick.index) || tick.index < 0 ||
    typeof tick.signature !== 'string'
  ) {
    throw new EconomyError('INVALID_TICK')
  }
  if (!state.operatorKey || tick.operator !== state.operatorKey) {
    throw new EconomyError('INVALID_TICK')
  }
  if (!verifyEd25519(tick.operator, operatorTickBody(tick.operator, tick.index), tick.signature)) {
    throw new EconomyError('BAD_TICK_SIGNATURE')
  }
  return tick.index
}

function checkFarmTick(state, plant, tick) {
  if (state.mode.kind === 'open') return null
  const index = verifyOperatorTick(state, tick)
  const cooldown = STEWARDED_FARM_COOLDOWN_TICKS
  if (plant.lastTick !== null && index < plant.lastTick + cooldown) {
    throw new EconomyError('COOLDOWN')
  }
  return index
}

function activePlant(state, actor, plantId) {
  const plant = state.plants[plantId]
  if (!plant) throw new EconomyError('UNKNOWN_PLANT')
  if (plant.alive !== true) throw new EconomyError('PLANT_DESTROYED')
  if (plant.owner !== actor) throw new EconomyError('NOT_OWNER')
  const realm = activeRealmOf(state, actor, plant.realm)
  if (plant.generation !== realm.generation) throw new EconomyError('STALE_GENERATION')
  if (plant.group !== realm.group) throw new EconomyError('WRONG_GROUP')
  return plant
}

export function tend(state, actor, plantId, tick = null) {
  const plant = activePlant(state, actor, plantId)
  const tickIndex = checkFarmTick(state, plant, tick)
  if (plant.careStep >= plant.need) throw new EconomyError('ALREADY_READY')
  const txs = []
  if (state.mode.kind === 'open' && state.openWaterCost > 0) {
    const group = plant.group
    if (!assetKnown(state, group, 'water')) throw new EconomyError('UNKNOWN_ASSET')
    checkedAmount(state.openWaterCost)
    txs.push({
      category: 'farm_input',
      postings: [
        { account: ACCOUNT.player(actor), asset: 'water', delta: -state.openWaterCost },
        { account: ACCOUNT.sink('farm_water'), asset: 'water', delta: state.openWaterCost },
      ],
    })
  }
  if (txs.length) postBatch(state, plant.group, txs)
  plant.careStep += 1
  plant.careSteps[String(plant.careStep)] = true
  if (tickIndex !== null) plant.lastTick = tickIndex
  return plant
}

export function reap(state, actor, plantId, expectedCycle, tick = null) {
  const plant = activePlant(state, actor, plantId)
  const receiptKey = `${plantId}|${expectedCycle}`
  if (state.harvestReceipts[receiptKey]) throw new EconomyError('ALREADY_HARVESTED')
  if (!Number.isSafeInteger(expectedCycle) || plant.cycle !== expectedCycle) {
    throw new EconomyError('STALE_CYCLE')
  }
  const tickIndex = checkFarmTick(state, plant, tick)
  if (plant.careStep < plant.need) throw new EconomyError('NOT_READY')
  const realm = state.realms[plant.realm]
  const crop = plant.kind === 'grove' ? 'wood' : 'grain'
  const baseYield = FARM_BASE_YIELD * realm.yieldRate
  if (!Number.isSafeInteger(baseYield) || baseYield > MAX_BALANCE) {
    throw new EconomyError('ARITHMETIC_OVERFLOW')
  }
  let millBonus = 0
  for (const s of Object.values(state.structures)) {
    if (
      s.kind === 'mill' && s.realm === plant.realm &&
      Math.abs(s.x - plant.x) <= MILL_RADIUS &&
      Math.abs(s.z - plant.z) <= MILL_RADIUS
    ) {
      millBonus = FARM_MILL_BONUS
      break
    }
  }
  const txs = [{
    category: 'farm_yield',
    postings: [
      { account: ACCOUNT.source('farm_yield'), asset: crop, delta: -baseYield },
      { account: ACCOUNT.player(actor), asset: crop, delta: baseYield },
      { account: ACCOUNT.source('farm_yield'), asset: 'seed', delta: -FARM_SEED_YIELD },
      { account: ACCOUNT.player(actor), asset: 'seed', delta: FARM_SEED_YIELD },
    ],
  }]
  if (millBonus > 0) {
    txs.push({
      category: 'mill_bonus',
      postings: [
        { account: ACCOUNT.source('mill_bonus'), asset: crop, delta: -millBonus },
        { account: ACCOUNT.player(actor), asset: crop, delta: millBonus },
      ],
    })
  }
  postBatch(state, plant.group, txs)
  const receipt = {
    plantId, cycle: expectedCycle, owner: actor, realm: plant.realm,
    group: plant.group, crop, base: baseYield, seed: FARM_SEED_YIELD,
    millBonus, tick: tickIndex,
  }
  state.harvestReceipts[receiptKey] = receipt
  plant.cycle += 1
  plant.careStep = 0
  plant.careSteps = {}
  if (tickIndex !== null) plant.lastTick = tickIndex
  return receipt
}

export function registerRecipe(state, group, recipeId, bill, output, quantity) {
  if (!state.groups[group]) throw new EconomyError('UNKNOWN_GROUP')
  if (!isValidItemRef(recipeId)) throw new EconomyError('BAD_RECIPE_ID')
  if (Object.hasOwn(state.groups[group].recipes, recipeId)) {
    throw new EconomyError('RECIPE_EXISTS')
  }
  if (!isValidItemRef(output)) throw new EconomyError('BAD_OUTPUT')
  if (NATIVE_SET.has(output)) throw new EconomyError('NATIVE_OUTPUT_FORBIDDEN')
  if (Object.hasOwn(state.assets, output) || Object.hasOwn(state.groups[group].recipes, output)) {
    throw new EconomyError('DUPLICATE_OUTPUT')
  }
  const aggregated = aggregateBill(bill)
  for (const [asset] of aggregated) {
    if (!assetKnown(state, group, asset)) throw new EconomyError('UNKNOWN_ASSET')
  }
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_RECIPE_UNITS) {
    throw new EconomyError('BAD_QUANTITY')
  }
  state.assets[output] = { id: output, class: 'crafted' }
  state.groups[group].assets[output] = true
  const recipe = {
    id: recipeId, group, bill: aggregated, output, quantity,
    class: 'crafted', builtin: false,
  }
  state.groups[group].recipes[recipeId] = recipe
  return recipe
}

export function registerDesign(state, eventId, actor, name, style, material, amount) {
  if (!isHex64(eventId)) throw new EconomyError('BAD_EVENT_ID')
  if (Object.hasOwn(state.assets, eventId)) throw new EconomyError('DUPLICATE_OUTPUT')
  const group = activeGroup(state, actor)
  if (Object.hasOwn(state.groups[group].recipes, eventId)) {
    throw new EconomyError('RECIPE_EXISTS')
  }
  validText(name, MAX_DESIGN_NAME_CHARS)
  if (!Number.isInteger(style) || style < 0 || style >= 6) throw new EconomyError('BAD_STYLE')
  if (!DESIGN_MATERIALS.includes(material)) throw new EconomyError('BAD_MATERIAL')
  if (!assetKnown(state, group, material)) throw new EconomyError('UNKNOWN_ASSET')
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_DESIGN_AMOUNT) {
    throw new EconomyError('BAD_AMOUNT')
  }
  state.assets[eventId] = { id: eventId, class: 'design' }
  state.groups[group].assets[eventId] = true
  const recipe = {
    id: eventId, group, bill: [[material, amount]], output: eventId,
    quantity: 1, class: 'design', builtin: false, name, style,
  }
  state.groups[group].recipes[eventId] = recipe
  state.designs[eventId] = recipe
  return recipe
}

export function craft(state, actor, recipeId) {
  const group = activeGroup(state, actor)
  const recipe = state.groups[group].recipes[recipeId]
  if (!recipe) throw new EconomyError('UNKNOWN_RECIPE')
  const bill = aggregateBill(recipe.bill)
  const postings = []
  for (const [asset, amount] of bill) {
    if (!assetKnown(state, group, asset)) throw new EconomyError('UNKNOWN_ASSET')
    postings.push(
      { account: ACCOUNT.player(actor), asset, delta: -amount },
      { account: ACCOUNT.sink('craft_input'), asset, delta: amount },
    )
  }
  if (!assetKnown(state, group, recipe.output)) throw new EconomyError('UNKNOWN_ASSET')
  checkedAmount(recipe.quantity)
  postings.push(
    { account: ACCOUNT.source('craft_output'), asset: recipe.output, delta: -recipe.quantity },
    { account: ACCOUNT.player(actor), asset: recipe.output, delta: recipe.quantity },
  )
  postBatch(state, group, [{ category: 'craft', postings }])
  return { recipe: recipeId, output: recipe.output, quantity: recipe.quantity }
}

export function offer(state, eventId, actor, give, n, want, count, title = '') {
  return offerWithKind(state, eventId, actor, give, n, want, count, title, 'offer')
}
export function offerQuest(state, eventId, actor, give, n, want, count, title) {
  return offerWithKind(state, eventId, actor, give, n, want, count, title, 'delivery_quest')
}
function offerWithKind(state, eventId, actor, give, n, want, count, title, kind) {
  if (!isHex64(eventId)) throw new EconomyError('BAD_EVENT_ID')
  if (Object.hasOwn(state.orders, eventId) || Object.hasOwn(state.terminalOrders, eventId)) {
    throw new EconomyError('ORDER_ID_EXISTS')
  }
  const realmId = playerRealm(state, actor)
  const realm = state.realms[realmId]
  const group = realm.group
  if (!Number.isInteger(n) || n < 1 || n > MAX_ORDER_QTY) throw new EconomyError('BAD_QUANTITY')
  if (!Number.isInteger(count) || count < 1 || count > MAX_ORDER_QTY) throw new EconomyError('BAD_QUANTITY')
  if (give === want) throw new EconomyError('SAME_GOODS')
  if (!assetKnown(state, group, give) || !assetKnown(state, group, want)) {
    throw new EconomyError('UNKNOWN_ASSET')
  }
  if (title !== '') validText(title, MAX_TITLE_CHARS, true)
  postBatch(state, group, [{
    category: 'trade',
    postings: [
      { account: ACCOUNT.player(actor), asset: give, delta: -n },
      { account: ACCOUNT.escrow(eventId), asset: give, delta: n },
    ],
  }])
  const order = {
    id: eventId, group, realm: realmId, seller: actor, give, n, want, count,
    title, kind, status: 'open', hidden: false, buyer: null, closedBy: null,
  }
  state.orders[eventId] = order
  return order
}

export function setOrderHidden(state, orderId, hidden = true) {
  const order = state.orders[orderId]
  if (!order) throw new EconomyError('UNKNOWN_ORDER')
  order.hidden = !!hidden
  return order
}

function orderForActor(state, actor, orderId) {
  const order = state.orders[orderId]
  if (!order) throw new EconomyError('UNKNOWN_ORDER')
  if (Object.hasOwn(state.terminalOrders, orderId) || order.status !== 'open') {
    throw new EconomyError('ORDER_CLOSED')
  }
  const realmId = playerRealm(state, actor)
  if (realmId !== order.realm) throw new EconomyError('WRONG_REALM')
  if (state.realms[realmId].group !== order.group) throw new EconomyError('WRONG_GROUP')
  return order
}

function escrowCheck(state, order) {
  const account = ACCOUNT.escrow(order.id)
  const bag = state.balances[order.group]?.[account] ?? {}
  const entries = Object.entries(bag).filter(([, v]) => v !== 0)
  if (entries.length !== 1 || entries[0][0] !== order.give || entries[0][1] !== order.n) {
    throw new EconomyError('ESCROW_MISMATCH')
  }
}

function refundOrder(state, order, status, category) {
  escrowCheck(state, order)
  postBatch(state, order.group, [{
    category,
    postings: [
      { account: ACCOUNT.escrow(order.id), asset: order.give, delta: -order.n },
      { account: ACCOUNT.player(order.seller), asset: order.give, delta: order.n },
    ],
  }])
  order.status = status
  order.closedBy = order.seller
  state.terminalOrders[order.id] = {
    id: order.id, status, closedBy: order.seller, buyer: null,
  }
  return { order: order.id, seller: order.seller, item: order.give, n: order.n, status }
}

export function cancel(state, actor, orderId) {
  const order = orderForActor(state, actor, orderId)
  if (order.seller !== actor) throw new EconomyError('ONLY_SELLER')
  return refundOrder(state, order, 'canceled', 'cancellation')
}

export function expireOrder(state, orderId, trigger) {
  const order = state.orders[orderId]
  if (!order) throw new EconomyError('UNKNOWN_ORDER')
  if (Object.hasOwn(state.terminalOrders, orderId) || order.status !== 'open') {
    throw new EconomyError('ORDER_CLOSED')
  }
  if (!trigger || typeof trigger !== 'object') throw new EconomyError('BAD_TRIGGER')
  if (trigger.type === 'game_transition') {
    if (!isHex64(trigger.eventId)) throw new EconomyError('BAD_TRIGGER')
  } else if (trigger.type === 'operator_tick') {
    verifyOperatorTick(state, trigger.tick)
  } else {
    throw new EconomyError('BAD_TRIGGER')
  }
  return refundOrder(state, order, 'expired', 'expiry')
}

function settleOrder(state, actor, orderId, requiredKind) {
  const order = orderForActor(state, actor, orderId)
  if (requiredKind && order.kind !== requiredKind) throw new EconomyError('WRONG_ORDER_KIND')
  if (order.seller === actor) throw new EconomyError('SELF_TRADE')
  escrowCheck(state, order)
  postBatch(state, order.group, [{
    category: 'trade',
    postings: [
      { account: ACCOUNT.player(actor), asset: order.want, delta: -order.count },
      { account: ACCOUNT.player(order.seller), asset: order.want, delta: order.count },
      { account: ACCOUNT.escrow(order.id), asset: order.give, delta: -order.n },
      { account: ACCOUNT.player(actor), asset: order.give, delta: order.n },
    ],
  }])
  order.status = 'filled'
  order.buyer = actor
  order.closedBy = actor
  state.terminalOrders[order.id] = {
    id: order.id, status: 'filled', closedBy: actor, buyer: actor,
  }
  return {
    order: order.id, status: 'filled', buyer: actor, seller: order.seller,
    paid: { asset: order.want, amount: order.count },
    received: { asset: order.give, amount: order.n },
  }
}

export function buy(state, actor, orderId) {
  return settleOrder(state, actor, orderId, 'offer')
}
export function deliverQuest(state, actor, orderId) {
  return settleOrder(state, actor, orderId, 'delivery_quest')
}

export function grantSourceReward(state, receipt) {
  if (!receipt || typeof receipt !== 'object') throw new EconomyError('BAD_RECEIPT')
  if (!REWARD_SOURCES.includes(receipt.source)) throw new EconomyError('BAD_RECEIPT_TYPE')
  if (!isHex64(receipt.receiptId)) throw new EconomyError('BAD_RECEIPT_ID')
  if (state.usedReceipts[receipt.receiptId]) throw new EconomyError('RECEIPT_REUSED')
  if (!state.rewardAuthority) throw new EconomyError('REWARD_AUTHORITY_REQUIRED')
  if (receipt.issuer !== state.rewardAuthority) throw new EconomyError('BAD_RECEIPT_ISSUER')
  if (!verifyEd25519(receipt.issuer, sourceReceiptBody(receipt), receipt.signature)) {
    throw new EconomyError('BAD_RECEIPT_SIGNATURE')
  }
  if (!Number.isSafeInteger(receipt.amount) || receipt.amount <= 0 || receipt.amount > MAX_BALANCE) {
    throw new EconomyError('BAD_AMOUNT')
  }
  const realm = state.realms[receipt.realm]
  if (!realm) throw new EconomyError('UNKNOWN_REALM')
  if (realm.group !== receipt.group) throw new EconomyError('WRONG_GROUP')
  ensurePlayer(state, receipt.actor, 'haven')
  if (state.players[receipt.actor].realm !== receipt.realm) throw new EconomyError('WRONG_REALM')
  if (!assetKnown(state, receipt.group, receipt.asset)) throw new EconomyError('UNKNOWN_ASSET')
  const sourceKind = receipt.source === 'loot' ? 'loot' : 'reward'
  const category = receipt.source === 'loot' ? 'loot' : 'reward'
  postBatch(state, receipt.group, [{
    category,
    postings: [
      { account: ACCOUNT.source(sourceKind), asset: receipt.asset, delta: -receipt.amount },
      { account: ACCOUNT.player(receipt.actor), asset: receipt.asset, delta: receipt.amount },
    ],
  }])
  state.usedReceipts[receipt.receiptId] = true
  return {
    receiptId: receipt.receiptId, source: receipt.source, group: receipt.group,
    realm: receipt.realm, actor: receipt.actor, asset: receipt.asset, amount: receipt.amount,
  }
}

export function contributeCommunity(state, actor, project, asset, amount) {
  checkedAmount(amount)
  const group = activeGroup(state, actor)
  if (!assetKnown(state, group, asset)) throw new EconomyError('UNKNOWN_ASSET')
  if (typeof project !== 'string' || project.length === 0) throw new EconomyError('BAD_PROJECT')
  postBatch(state, group, [{
    category: 'community',
    postings: [
      { account: ACCOUNT.player(actor), asset, delta: -amount },
      { account: ACCOUNT.project(project), asset, delta: amount },
    ],
  }])
  state.groups[group].projects[project] = true
  return { project, asset, amount }
}

export function burnCommunity(state, group, project, asset, amount) {
  checkedAmount(amount)
  if (!state.groups[group]) throw new EconomyError('UNKNOWN_GROUP')
  if (!assetKnown(state, group, asset)) throw new EconomyError('UNKNOWN_ASSET')
  postBatch(state, group, [{
    category: 'community',
    postings: [
      { account: ACCOUNT.project(project), asset, delta: -amount },
      { account: ACCOUNT.sink('community'), asset, delta: amount },
    ],
  }])
  return { project, asset, amount }
}

export function beginAudit(state) {
  const opening = {}
  for (const group of Object.keys(state.groups)) {
    opening[group] = groupInternalSupply(state, group)
  }
  state.opening = opening
  state.metrics = emptyMetrics()
  return state.opening
}

function assertTerminalEscrow(state) {
  for (const order of Object.values(state.orders)) {
    const account = ACCOUNT.escrow(order.id)
    const bag = Object.fromEntries(
      Object.entries(state.balances[order.group]?.[account] ?? {}).filter(([, v]) => v !== 0),
    )
    if (order.status === 'open') {
      const entries = Object.entries(bag)
      if (entries.length !== 1 || entries[0][0] !== order.give || entries[0][1] !== order.n) {
        throw new EconomyError('ESCROW_MISMATCH', `open order ${order.id}`)
      }
      if (Object.hasOwn(state.terminalOrders, order.id)) {
        throw new EconomyError('TERMINAL_MARKER_INVALID', order.id)
      }
    } else {
      if (Object.keys(bag).length !== 0) {
        throw new EconomyError('ESCROW_MISMATCH', `closed order ${order.id}`)
      }
      const marker = state.terminalOrders[order.id]
      if (!marker || marker.status !== order.status) {
        throw new EconomyError('TERMINAL_MARKER_MISSING', order.id)
      }
    }
  }
  for (const id of Object.keys(state.terminalOrders)) {
    const order = state.orders[id]
    if (!order || order.status === 'open') {
      throw new EconomyError('TERMINAL_MARKER_INVALID', id)
    }
  }
}

export function balanceReport(state) {
  assertTerminalEscrow(state)
  const rows = []
  const groupIds = [...new Set([
    ...Object.keys(state.groups),
    ...Object.keys(state.opening),
    ...Object.keys(state.balances),
  ])].sort()
  for (const group of groupIds) {
    const assetSet = new Set()
    for (const acc of Object.values(state.balances[group] ?? {})) {
      for (const [asset, amount] of Object.entries(acc)) if (amount !== 0) assetSet.add(asset)
    }
    for (const asset of Object.keys(state.opening[group] ?? {})) assetSet.add(asset)
    for (const key of Object.keys(state.metrics.source)) {
      const [g, asset] = key.split('|')
      if (g === group) assetSet.add(asset)
    }
    for (const key of Object.keys(state.metrics.sink)) {
      const [g, asset] = key.split('|')
      if (g === group) assetSet.add(asset)
    }
    for (const asset of [...assetSet].sort()) {
      let closingPlayer = 0
      let closingEscrow = 0
      let closingProject = 0
      let ledgerMint = 0
      let ledgerBurn = 0
      for (const [account, bag] of Object.entries(state.balances[group] ?? {})) {
        const value = bag[asset] ?? 0
        const type = accountType(account)
        if (type === 'player') closingPlayer += value
        else if (type === 'escrow') closingEscrow += value
        else if (type === 'project') closingProject += value
        else if (type === 'source') ledgerMint += -value
        else if (type === 'sink') ledgerBurn += value
      }
      const closingInternal = closingPlayer + closingEscrow + closingProject
      const openingInternal = state.opening[group]?.[asset] ?? 0
      const sources = {}
      let metricMint = 0
      for (const [key, value] of Object.entries(state.metrics.source)) {
        const [g, a, kind] = key.split('|')
        if (g === group && a === asset) {
          sources[kind] = value
          metricMint += value
        }
      }
      const sinks = {}
      let metricBurn = 0
      for (const [key, value] of Object.entries(state.metrics.sink)) {
        const [g, a, kind] = key.split('|')
        if (g === group && a === asset) {
          sinks[kind] = value
          metricBurn += value
        }
      }
      const categories = {}
      let catMints = 0
      let catBurns = 0
      for (const [key, value] of Object.entries(state.metrics.categoryMints)) {
        const [g, a, cat] = key.split('|')
        if (g === group && a === asset) {
          categories[cat] = { ...(categories[cat] ?? { mints: 0, burns: 0, internal: 0 }), mints: value }
          catMints += value
        }
      }
      for (const [key, value] of Object.entries(state.metrics.categoryBurns)) {
        const [g, a, cat] = key.split('|')
        if (g === group && a === asset) {
          categories[cat] = { ...(categories[cat] ?? { mints: 0, burns: 0, internal: 0 }), burns: value }
          catBurns += value
        }
      }
      for (const [key, value] of Object.entries(state.metrics.categoryInternal)) {
        const [g, a, cat] = key.split('|')
        if (g === group && a === asset) {
          categories[cat] = { ...(categories[cat] ?? { mints: 0, burns: 0, internal: 0 }), internal: value }
        }
      }
      const driftCode = (detail) => new EconomyError('CONSERVATION_DRIFT', detail)
      if (metricMint !== ledgerMint) throw driftCode(`${group}/${asset} source ${metricMint} != ledger ${ledgerMint}`)
      if (metricBurn !== ledgerBurn) throw driftCode(`${group}/${asset} sink ${metricBurn} != ledger ${ledgerBurn}`)
      if (catMints !== metricMint) throw driftCode(`${group}/${asset} category mints`)
      if (catBurns !== metricBurn) throw driftCode(`${group}/${asset} category burns`)
      for (const cat of ['migration', 'disconnect']) {
        const c = categories[cat]
        if (c && (c.mints !== 0 || c.burns !== 0 || c.internal !== 0)) {
          throw driftCode(`${group}/${asset} ${cat} must not move stock`)
        }
      }
      const cancelInternal = categories.cancellation?.internal ?? 0
      const cancelRefunds = state.metrics.cancellationRefunds[`${group}|${asset}`] ?? 0
      if (cancelInternal !== cancelRefunds) throw driftCode(`${group}/${asset} cancellation refund mismatch`)
      const expected = openingInternal + metricMint - metricBurn
      const drift = closingInternal - expected
      if (drift !== 0) throw driftCode(`${group}/${asset} expected ${expected} closing ${closingInternal} drift ${drift}`)
      rows.push({
        group, asset, openingInternal,
        closingPlayer, closingEscrow, closingProject, closingInternal,
        minted: metricMint, burned: metricBurn, expected, drift,
        sources, sinks, categories,
      })
    }
  }
  // Terminal escrow assertions: open orders reserve exactly n/give; closed
  // orders have empty escrow and a durable terminal tombstone.
  for (const order of Object.values(state.orders)) {
    const account = ACCOUNT.escrow(order.id)
    const bag = Object.fromEntries(
      Object.entries(state.balances[order.group]?.[account] ?? {}).filter(([, v]) => v !== 0),
    )
    if (order.status === 'open') {
      const entries = Object.entries(bag)
      if (entries.length !== 1 || entries[0][0] !== order.give || entries[0][1] !== order.n) {
        throw new EconomyError('ESCROW_MISMATCH', `open order ${order.id}`)
      }
      if (Object.hasOwn(state.terminalOrders, order.id)) {
        throw new EconomyError('TERMINAL_MARKER_INVALID', order.id)
      }
    } else {
      if (Object.keys(bag).length !== 0) {
        throw new EconomyError('ESCROW_MISMATCH', `closed order ${order.id}`)
      }
      const marker = state.terminalOrders[order.id]
      if (!marker || marker.status !== order.status) {
        throw new EconomyError('TERMINAL_MARKER_MISSING', order.id)
      }
    }
  }
  for (const id of Object.keys(state.terminalOrders)) {
    const order = state.orders[id]
    if (!order || order.status === 'open') {
      throw new EconomyError('TERMINAL_MARKER_INVALID', id)
    }
  }
  const categorySummary = {}
  for (const [key, ops] of Object.entries(state.metrics.categoryOps)) {
    const [g, cat] = key.split('|')
    void g
    categorySummary[cat] = { ...(categorySummary[cat] ?? { ops: 0, mints: 0, burns: 0, internal: 0 }), ops: (categorySummary[cat]?.ops ?? 0) + ops }
  }
  for (const row of rows) {
    for (const [cat, c] of Object.entries(row.categories)) {
      const s = categorySummary[cat] ?? { ops: 0, mints: 0, burns: 0, internal: 0 }
      categorySummary[cat] = {
        ops: s.ops, mints: s.mints + c.mints, burns: s.burns + c.burns, internal: s.internal + c.internal,
      }
    }
  }
  return {
    rows,
    categories: categorySummary,
    sourceMetrics: { ...state.metrics.source },
    sinkMetrics: { ...state.metrics.sink },
    terminalEscrowOk: true,
    terminalOrders: Object.keys(state.terminalOrders).sort(),
    openOrders: Object.values(state.orders).filter((o) => o.status === 'open').map((o) => o.id).sort(),
  }
}

export function assertConservation(state) {
  return balanceReport(state)
}

// P06 motion adapter: reach/route/action budget run on clones before economy
// mutation; a failed motion check leaves inventory, plants and care unchanged.
export function applyEconomySpatialIntent(
  economy,
  motionProfile,
  world,
  game,
  motionState,
  author,
  eventId,
  intent,
  { validateSpatialIntent, currentPlayer, spendMovement, spendAction, SPAWN_TILE },
) {
  const validated = validateSpatialIntent(motionProfile, world, game, motionState, author, intent)
  const nextEconomy = structuredClone(economy)
  const nextMotion = structuredClone(motionState)
  const action = intent.action
  if (action.kind === 'act') {
    applyEconomyAction(nextEconomy, author, eventId, action.action, intent.realm)
  }
  const player = currentPlayer(nextMotion, author, game)
  spendMovement(player.budget, validated.movementCost)
  spendAction(player.budget, validated.actionCost)
  if (action.kind === 'rest') {
    player.budget.movement = Math.min(3200, player.budget.movement + 1600)
    player.budget.action = Math.min(3200, player.budget.action + 1600)
  } else if (action.kind === 'move') {
    player.anchor.tile = { ...validated.end }
  } else if (action.kind === 'recall') {
    player.anchor.tile = { ...(validated.landing ?? player.anchor.tile) }
  } else if (action.kind === 'surrender') {
    player.unresolvedEncounter = null
  } else if (action.kind === 'act') {
    if (action.action.tag === 'travel' || action.action.tag === 'return') {
      player.realm = nextEconomy.players[author]?.realm ?? player.realm
      player.anchor.tile = { ...(validated.landing ?? SPAWN_TILE) }
    } else {
      player.anchor.tile = { ...validated.end }
    }
  }
  player.anchor.revision = validated.nextRevision
  nextMotion.players[author] = player
  return { economy: nextEconomy, motionState: nextMotion, validated }
}

function applyEconomyAction(state, author, eventId, action, realmHint) {
  switch (action.tag) {
    case 'gather': {
      const realm = playerRealm(state, author)
      return gather(state, author, realm, action.x, action.z, state.realms[realm].generation)
    }
    case 'build': {
      if (action.kind === 'farm' || action.kind === 'grove') {
        return buildPlant(state, eventId, author, playerRealm(state, author), action.x, action.z, action.kind)
      }
      if (action.kind === 'mill') {
        return buildMill(state, eventId, author, playerRealm(state, author), action.x, action.z)
      }
      return burnConstruction(state, author, action.kind)
    }
    case 'remove': {
      return removeStructure(state, author, playerRealm(state, author), action.x, action.z)
    }
    case 'tend': {
      const realm = playerRealm(state, author)
      const plant = plantAt(state, realm, action.x, action.z)
      if (!plant) throw new EconomyError('UNKNOWN_PLANT')
      return tend(state, author, plant.id, null)
    }
    case 'reap': {
      const realm = playerRealm(state, author)
      const plant = plantAt(state, realm, action.x, action.z)
      if (!plant) throw new EconomyError('UNKNOWN_PLANT')
      return reap(state, author, plant.id, plant.cycle, null)
    }
    case 'offer':
      return offer(state, eventId, author, action.give, action.n, action.want, action.count, action.title ?? '')
    case 'buy':
      return buy(state, author, action.order)
    case 'cancel':
      return cancel(state, author, action.order)
    case 'realm':
      return createRealm(state, eventId, author, action.name, action.seed, action.yield_rate, action.grow, action.commons)
    case 'travel': {
      // Travel destination is resolved by the caller's portal building in the
      // full reducer; the spatial adapter accepts an explicit destination via
      // realmHint or a portal label in action.label.
      const dest = action.label ?? realmHint
      return travel(state, author, dest)
    }
    case 'return':
      return returnHome(state, author)
    case 'design':
      return registerDesign(state, eventId, author, action.name, action.style, action.material, action.amount)
    case 'craft':
      return craft(state, author, action.item)
    default:
      throw new EconomyError('UNSUPPORTED_ACTION', action.tag)
  }
}

export function groupSupplyDiff(before, after) {
  const groups = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
  const diff = {}
  for (const group of groups) {
    const assets = [...new Set([
      ...Object.keys(before[group] ?? {}), ...Object.keys(after[group] ?? {}),
    ])].sort()
    for (const asset of assets) {
      const a = before[group]?.[asset] ?? 0
      const b = after[group]?.[asset] ?? 0
      if (a !== b) {
        if (!diff[group]) diff[group] = {}
        diff[group][asset] = b - a
      }
    }
  }
  return diff
}
