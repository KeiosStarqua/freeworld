// Test-only JS mirror of contracts/legacy-world/src/v2/reference.rs and the reused v1 game projection.
// It exists to exercise FW-004..FW-007 in Node when Rust compilation is blocked;
// production durable authority remains the Rust engine.
import {
  canonicalJson, CodecError, decodeVerified, encodeIntent, intentDomain, isIdHex,
  profileId, sha256Hex,
} from './codec.mjs'

const R = 72
const RESOURCE_NAMES = ['wood', 'fiber', 'stone', 'seed', 'grain', 'crystal']

export class ReplayError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

// --- terrain.rs mirror ---
function mix(n) {
  n = n >>> 0
  n ^= n >>> 16
  n = Math.imul(n, 0x7feb352d) >>> 0
  n ^= n >>> 15
  n = Math.imul(n, 0x846ca68b) >>> 0
  return (n ^ (n >>> 16)) >>> 0
}
function roll(seed, x, z) {
  const s = seed >>> 0
  const xu = x >>> 0
  const zu = z >>> 0
  return mix((s ^ Math.imul(xu, 0x9e3779b9) ^ Math.imul(zu, 0x85ebca6b)) >>> 0)
}
function noise(seed, x, z, scale) {
  const a = Math.floor(x / scale)
  const b = Math.floor(z / scale)
  const u = x - a * scale
  const v = z - b * scale
  const get = (i, j) => (roll(seed, i, j) % 201) - 100
  const row = (j) => get(a, j) * (scale - u) + get(a + 1, j) * u
  return Math.trunc((row(b) * (scale - v) + row(b + 1) * v) / (scale * scale))
}
function isqrt(n) {
  let x = Math.floor(Math.sqrt(n))
  while ((x + 1) * (x + 1) <= n) x++
  while (x * x > n) x--
  return x
}
export function tile(seed, x, z) {
  const d = x * x + z * z
  const rugged = noise(seed, x, z, 14)
  const small = noise(seed ^ 45, x, z, 5)
  const ridge = (cx, cz, h) =>
    Math.max(0, h - isqrt(((x - cx) * (x - cx) + (z - cz) * (z - cz)) * 12))
  const peaks = Math.max(
    ridge(-23, -30, 94), ridge(18, -39, 108), ridge(34, -31, 80),
    ridge(-33, 19, 76), ridge(31, 28, 62),
  )
  let height = 11 + Math.trunc(rugged / 9) + Math.trunc(small / 19) + peaks
  height = Math.min(height, Math.trunc((3450 - d) / 36) + Math.trunc(small / 7) + Math.trunc(rugged / 5))
  const river = Math.abs(x + 8 - Math.trunc(Math.abs(z + 10) / 5) - Math.trunc(noise(seed ^ 235, 0, z, 16) / 17))
  height = Math.min(height, (river - 2) * 4 - 1 + Math.trunc(small / 40))
  if (Math.abs(x) <= 4 && Math.abs(z - 8) <= 4) {
    height = 9 + Math.trunc((z - 8) / 3)
  }
  const r = roll(seed ^ 1222, x, z) % 100
  let resource
  if (height <= 3 || height >= 68) resource = 0
  else if (r < (height > 24 ? 7 : 2)) resource = 4
  else if (r < (height > 24 ? 32 : 9)) resource = 2
  else if (r < Math.min(42, Math.max(12, 24 + Math.trunc(noise(seed ^ 99, x, z, 9) / 5)))) {
    resource = height > 18 || r % 3 === 0 ? 1 : 5
  } else if (r >= 48 && r < 59) resource = 3
  else resource = 0
  if (Math.abs(x) <= 4 && Math.abs(z - 8) <= 4) {
    const key = `${x},${z}`
    const fixed = {
      '0,7': 1, '-3,6': 1, '3,4': 1,
      '2,7': 2, '-3,9': 2,
      '-1,8': 3, '2,6': 3,
      '4,9': 4,
      '-4,5': 5, '3,10': 5,
    }
    resource = fixed[key] ?? 0
  }
  return [height, resource]
}

// --- game.rs mirror ---
function require(ok, message) {
  if (!ok) throw new Error(message)
}
function isAlnum(ch) {
  return /[\p{L}\p{N}]/u.test(ch)
}
function text(v, max) {
  const chars = [...v]
  require(
    v.trim().length > 0 &&
      chars.length <= max &&
      chars.every((c) => isAlnum(c) || " ,.'!?-+&()".includes(c)),
    'Use letters, numbers and simple punctuation',
  )
}
function add(bag, key, n) {
  bag[key] = (bag[key] || 0) + n
}
function pay(bag, cost) {
  const bill = {}
  for (const [k, n] of cost) add(bill, k, n)
  for (const [k, n] of Object.entries(bill)) {
    require((bag[k] || 0) >= n, 'Gather more materials first')
  }
  for (const [k, n] of Object.entries(bill)) bag[k] -= n
}
const recipes = () => ({
  axe: [['wood', 2], ['stone', 2]],
  plank: [['wood', 2]],
  cloth: [['fiber', 2]],
  lantern: [['crystal', 1], ['wood', 1]],
  bread: [['grain', 2]],
  pick: [['stone', 3], ['wood', 1]],
})
const costs = () => ({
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
function known(k, designs) {
  return RESOURCE_NAMES.includes(k) || Object.hasOwn(recipes(), k) || Object.hasOwn(designs, k)
}
export function pos(x, z) {
  require(x >= -R && x <= R && z >= -R && z <= R, 'Outside the map')
  return `${x},${z}`
}
function claim(realm, x, z) {
  for (const b of Object.values(realm.buildings)) {
    if (b.kind === 'hall' && Math.abs(b.x - x) <= 4 && Math.abs(b.z - z) <= 4) return b.by
  }
  return null
}
function access(realm, x, z, member) {
  const owner = claim(realm, x, z)
  if (owner) {
    const closed = Object.hasOwn(realm.nations, owner) ? realm.nations[owner].closed : true
    require(!closed || member === owner, 'This village reserves land for members')
  }
}
export function newGame(profile) {
  return {
    players: {},
    realms: {
      haven: {
        name: 'Haven', seed: profile.seed, yield_rate: profile.yield_rate,
        grow: profile.grow, commons: profile.commons, by: '',
        buildings: {}, cleared: [], nations: {}, trades: {}, notes: {},
      },
      ember: {
        name: 'Ember Reach', seed: 81924, yield_rate: 2, grow: 3,
        commons: false, by: '',
        buildings: {}, cleared: [], nations: {}, trades: {}, notes: {},
      },
    },
    designs: {},
    history: [],
  }
}
function newPlayer(pk) {
  return {
    name: `Scout ${pk.slice(0, 5)}`,
    realm: 'haven',
    bag: {},
    homes: {},
    memberships: {},
  }
}
function insertSorted(array, value) {
  if (array.includes(value)) return
  array.push(value)
  array.sort()
}

export function applyGame(game, id, pk, world, action) {
  let p = structuredClone(game.players[pk] ?? newPlayer(pk))
  require(p.realm === world, 'Player is in a different realm')
  const w = game.realms[world]
  require(Boolean(w), 'Unknown realm')
  const member = p.memberships[world] ?? ''
  let label
  switch (action.tag) {
    case 'name': {
      text(action.text, 20)
      p.name = action.text
      label = `now travels as ${action.text}`
      break
    }
    case 'gather': {
      const { x, z } = action
      const key = pos(x, z)
      access(w, x, z, member)
      require(!w.cleared.includes(key) && !Object.hasOwn(w.buildings, key), 'Already gathered')
      const [, res] = tile(w.seed, x, z)
      let k, n, tool
      if (res === 1 || res === 5) [k, n, tool] = ['wood', 3, 'axe']
      else if (res === 2) [k, n, tool] = ['stone', 3, 'pick']
      else if (res === 3) [k, n, tool] = ['fiber', 2, '']
      else if (res === 4) [k, n, tool] = ['crystal', 1, 'pick']
      else throw new Error('No resource on this tile')
      const amount = (n + ((p.bag[tool] || 0) > 0 ? 2 : 0)) * w.yield_rate
      add(p.bag, k, amount)
      if (res === 1 || res === 3 || res === 5) add(p.bag, 'seed', 1)
      insertSorted(w.cleared, key)
      label = `gathered ${amount} ${k}`
      break
    }
    case 'craft': {
      const k = action.item
      let name, q
      if (game.designs[k]) {
        const d = game.designs[k]
        pay(p.bag, [[d.material, d.amount]])
        name = d.name
        q = 1
      } else {
        const cost = recipes()[k]
        require(Boolean(cost), 'Unknown recipe')
        pay(p.bag, cost)
        name = k
        q = k === 'plank' ? 2 : 1
      }
      add(p.bag, k, q)
      label = `crafted ${name}`
      break
    }
    case 'build': {
      const { x, z, kind, label: buildLabel } = action
      const key = pos(x, z)
      require(!Object.hasOwn(w.buildings, key), 'Tile already built on')
      const [h, r] = tile(w.seed, x, z)
      require(h > 0 || kind === 'bridge', 'Build on dry land or use a bridge')
      require(h < 64, 'Summit is too steep')
      require(r === 0 || w.cleared.includes(key), 'Gather the resource first')
      access(w, x, z, member)
      if (kind === 'portal') {
        require(buildLabel !== world && Object.hasOwn(game.realms, buildLabel), 'Select another realm')
      } else if (kind === 'hall') {
        text(buildLabel, 24)
        require(!w.commons, 'This world is common land')
        require(member === '', 'Leave your current nation first')
        require(!Object.values(w.buildings).some((b) =>
          b.kind === 'hall' &&
          (b.by === pk || (Math.abs(b.x - x) <= 8 && Math.abs(b.z - z) <= 8))),
        'One hall each, at least nine tiles apart')
      } else {
        require(buildLabel === '', 'Unexpected building label')
      }
      let name
      if (game.designs[kind]) {
        pay(p.bag, [[kind, 1]])
        name = game.designs[kind].name
      } else {
        const c = costs()[kind]
        require(Boolean(c), 'Unknown building')
        pay(p.bag, c)
        name = kind
      }
      if (kind === 'hall') p.memberships[world] = pk
      if (kind === 'hut') p.homes[world] = [x, z]
      w.buildings[key] = {
        kind, by: pk, label: buildLabel, growth: 0, x, z,
      }
      label = kind === 'hall'
        ? `founded ${buildLabel} at ${x}, ${z}`
        : `built ${name} at ${x}, ${z}`
      break
    }
    case 'remove': {
      const { x, z } = action
      const key = pos(x, z)
      const b = w.buildings[key]
      require(Boolean(b), 'No building')
      require(b.by === pk && b.kind !== 'hall', 'Only owners can remove structures. Halls are permanent')
      const name = b.kind
      delete w.buildings[key]
      label = `removed ${name}`
      break
    }
    case 'tend':
    case 'reap': {
      const { x, z } = action
      const key = pos(x, z)
      const b = w.buildings[key]
      require(Boolean(b), 'No planting here')
      require(b.by === pk && (b.kind === 'farm' || b.kind === 'grove'), 'Choose your own farm or grove')
      const need = w.grow
      if (action.tag === 'tend') {
        require(b.growth < need, 'Ready for harvest')
        b.growth += 1
        label = 'watered a planting'
      } else {
        require(b.growth >= need, 'Water the planting first')
        const k = b.kind === 'grove' ? 'wood' : 'grain'
        const bonus = Object.values(w.buildings).some((m) =>
          m.kind === 'mill' && Math.abs(m.x - x) <= 4 && Math.abs(m.z - z) <= 4) ? 2 : 0
        add(p.bag, k, 3 + bonus)
        add(p.bag, 'seed', 1)
        b.growth = 0
        label = `harvested ${k}`
      }
      break
    }
    case 'home': {
      const { x, z } = action
      pos(x, z)
      require(tile(w.seed, x, z)[0] > 0, 'Mark dry land')
      p.homes[world] = [x, z]
      label = 'marked home'
      break
    }
    case 'nation': {
      text(action.name, 24)
      require(member === pk && !Object.hasOwn(w.nations, pk), 'Found a village first')
      w.nations[pk] = { name: action.name, closed: true }
      label = `proclaimed ${action.name}`
      break
    }
    case 'join': {
      require(member === '', 'Already a member')
      const n = w.nations[action.owner]
      require(Boolean(n), 'Unknown nation')
      p.memberships[world] = action.owner
      label = `joined ${n.name}`
      break
    }
    case 'leave': {
      require(member !== '' && member !== pk, 'Founders stay with their village')
      delete p.memberships[world]
      label = 'left a nation'
      break
    }
    case 'law': {
      require(Boolean(w.nations[pk]), 'Only founders set laws')
      w.nations[pk].closed = action.closed
      label = action.closed
        ? 'reserved village land for members'
        : 'opened village land to visitors'
      break
    }
    case 'offer': {
      const { give, n, want, count, title } = action
      require(
        n > 0 && n <= 999 && count > 0 && count <= 999 && give !== want &&
          known(give, game.designs) && known(want, game.designs),
        'Choose two different goods and quantities 1–999',
      )
      if (title !== '') text(title, 48)
      pay(p.bag, [[give, n]])
      w.trades[id] = { by: pk, give, n, want, count, title }
      label = title === '' ? 'listed a trade' : `posted a quest · ${title}`
      break
    }
    case 'buy': {
      const t = w.trades[action.order]
      require(Boolean(t), 'Listing already closed')
      require(t.by !== pk, 'This is your listing')
      pay(p.bag, [[t.want, t.count]])
      add(p.bag, t.give, t.n)
      const seller = game.players[t.by]
      require(Boolean(seller), 'Listing already closed')
      add(seller.bag, t.want, t.count)
      delete w.trades[action.order]
      label = 'completed an exchange'
      break
    }
    case 'cancel': {
      const t = w.trades[action.order]
      require(Boolean(t), 'Listing already closed')
      require(t.by === pk, 'Only the seller can cancel')
      add(p.bag, t.give, t.n)
      delete w.trades[action.order]
      label = 'withdrew a listing'
      break
    }
    case 'realm': {
      const { name, seed, yield_rate: y, grow: g, commons: c } = action
      text(name, 28)
      require(y >= 1 && y <= 4 && g >= 1 && g <= 6, 'Yield 1–4 and growth 1–6')
      game.realms[id] = {
        name, seed, yield_rate: y, grow: g, commons: c, by: pk,
        buildings: {}, cleared: [], nations: {}, trades: {}, notes: {},
      }
      label = `charted ${name}`
      break
    }
    case 'travel': {
      const { x, z } = action
      const key = pos(x, z)
      const b = w.buildings[key]
      require(Boolean(b), 'No gateway here')
      require(b.kind === 'portal', 'Choose a gateway')
      p.realm = b.label
      require(Boolean(game.realms[p.realm]), 'Unknown realm')
      label = `entered ${game.realms[p.realm].name}`
      break
    }
    case 'return': {
      require(world !== 'haven', 'Already in Haven')
      p.realm = 'haven'
      label = 'returned to Haven'
      break
    }
    case 'design': {
      const { name, style, material, amount } = action
      text(name, 22)
      require(
        style < 6 &&
          ['wood', 'stone', 'crystal', 'grain', 'cloth', 'bread', 'plank', 'fiber'].includes(material) &&
          amount >= 1 && amount <= 24,
        'Invalid design',
      )
      game.designs[id] = { by: pk, name, style, material, amount }
      label = `published the ${name} recipe`
      break
    }
    case 'note': {
      const { x, z, text: msg } = action
      text(msg, 80)
      const key = pos(x, z)
      access(w, x, z, member)
      require(!Object.hasOwn(w.notes, key) || w.notes[key][0] === pk, 'A traveler has left a note here')
      w.notes[key] = [pk, msg]
      label = `left a field note at ${x}, ${z}`
      break
    }
    default:
      throw new Error('Presence is separate')
  }
  game.history.push([id, pk, world, label])
  game.players[pk] = p
}

export function mapRuleError(message) {
  switch (message) {
    case 'Player is in a different realm':
    case 'Unknown realm':
      return 'BAD_REALM'
    case 'Unknown recipe':
    case 'Unknown building':
    case 'Unknown nation':
    case 'No building':
    case 'No planting here':
    case 'Listing already closed':
    case 'No gateway here':
      return 'UNKNOWN_DEP'
    default:
      return 'RULE_DENIED'
  }
}

export function effectId(intentId, tag, ordinal = 0) {
  return sha256Hex(canonicalJson(['freeworld-effect', 2, intentId, tag, ordinal]))
}

function outcomeJson(outcome) {
  if (outcome.kind === 'applied') return ['applied', [...outcome.effects].sort()]
  if (outcome.kind === 'rejected') return ['rejected', outcome.code]
  if (outcome.kind === 'pending') return ['pending', [...outcome.missing].sort()]
  throw new Error('bad outcome')
}

function pendingOutcome(missing) {
  return { kind: 'pending', missing: [...missing].sort() }
}
function rejected(code) {
  return { kind: 'rejected', code }
}
function applied(effects) {
  return { kind: 'applied', effects }
}

function recompute(profile, intents, packets) {
  const parents = new Map()
  const reverse = new Map()
  for (const [id, intent] of intents) {
    const refs = []
    if (intent.basis !== null) refs.push(intent.basis)
    if (intent.prev_author !== null) refs.push(intent.prev_author)
    const unique = [...new Set(refs)].sort()
    for (const parent of unique) {
      if (!reverse.has(parent)) reverse.set(parent, [])
      reverse.get(parent).push(id)
    }
    parents.set(id, unique)
  }
  const pendingMissing = new Map()
  const queue = []
  for (const [id, refs] of parents) {
    let missingHere = false
    for (const parent of refs) {
      if (!intents.has(parent)) {
        if (!pendingMissing.has(id)) pendingMissing.set(id, new Set())
        pendingMissing.get(id).add(parent)
        missingHere = true
      }
    }
    if (missingHere) queue.push(id)
  }
  while (queue.length) {
    const node = queue.shift()
    const missing = pendingMissing.get(node)
    if (!missing) continue
    for (const child of reverse.get(node) ?? []) {
      if (!intents.has(child)) continue
      if (!pendingMissing.has(child)) pendingMissing.set(child, new Set())
      const entry = pendingMissing.get(child)
      const before = entry.size
      for (const m of missing) entry.add(m)
      if (entry.size !== before) queue.push(child)
    }
  }
  const remaining = new Set([...intents.keys()].filter((id) => !pendingMissing.has(id)))
  const unresolved = new Set(remaining)
  const parentCount = new Map()
  const maxParentDepth = new Map()
  const children = new Map()
  const ready = []
  const insertReady = (item) => {
    let i = 0
    while (i < ready.length &&
      (ready[i][0] < item[0] || (ready[i][0] === item[0] && ready[i][1] <= item[1]))) i++
    ready.splice(i, 0, item)
  }
  for (const id of remaining) {
    const refs = parents.get(id) ?? []
    let count = 0
    for (const parent of refs) {
      if (remaining.has(parent)) {
        if (!children.has(parent)) children.set(parent, [])
        children.get(parent).push(id)
        count++
      }
    }
    parentCount.set(id, count)
    maxParentDepth.set(id, 0)
    if (count === 0) insertReady([1, id])
  }
  const order = []
  while (ready.length) {
    const [depth, id] = ready.shift()
    if (!unresolved.delete(id)) continue
    order.push(id)
    for (const kid of children.get(id) ?? []) {
      if (!unresolved.has(kid)) continue
      parentCount.set(kid, parentCount.get(kid) - 1)
      maxParentDepth.set(kid, Math.max(maxParentDepth.get(kid), depth))
      if (parentCount.get(kid) === 0) insertReady([maxParentDepth.get(kid) + 1, kid])
    }
  }
  const records = new Map()
  for (const [id, missing] of pendingMissing) records.set(id, pendingOutcome(missing))
  for (const id of unresolved) records.set(id, rejected('UNKNOWN_DEP'))

  let game = newGame(profile)
  const heads = new Map()
  for (const id of order) {
    const intent = intents.get(id)
    const author = intent.author
    const head = heads.get(author)
    let chainOk = false
    if (!head) {
      if (intent.seq === 1) chainOk = true
      else records.set(id, rejected('BAD_PREV'))
    } else if (intent.seq <= head.seq) {
      records.set(id, rejected('SEQ_CONFLICT'))
    } else if (intent.seq !== head.seq + 1) {
      records.set(id, rejected('BAD_PREV'))
    } else if (intent.prev_author !== head.id) {
      records.set(id, rejected('BAD_PREV'))
    } else {
      chainOk = true
    }
    if (!chainOk) continue
    heads.set(author, { seq: intent.seq, id })
    const realm = intent.realm
    const playerRealm = game.players[author]?.realm ?? 'haven'
    if (playerRealm !== realm || !Object.hasOwn(game.realms, realm)) {
      records.set(id, rejected('BAD_REALM'))
      continue
    }
    const nextGame = structuredClone(game)
    try {
      applyGame(nextGame, id, author, realm, intent.action)
      game = nextGame
      records.set(id, applied([effectId(id, intent.action.tag, 0)]))
    } catch (error) {
      if (!(error instanceof Error)) throw error
      records.set(id, rejected(mapRuleError(error.message)))
    }
  }
  return {
    profile: structuredClone(profile),
    game,
    intents,
    packets,
    records,
    order,
    heads,
  }
}

async function absorbPackets(profile, intents, selected, incoming, failures) {
  for (let index = 0; index < incoming.length; index++) {
    const packet = incoming[index]
    try {
      const verified = await decodeVerified(profile, packet)
      if (intents.has(verified.id)) {
        const oldBody = encodeIntent(profile, intents.get(verified.id)).body
        const newBody = encodeIntent(profile, verified.intent).body
        if (oldBody !== newBody) throw new ReplayError('INTEGRITY_CONFLICT')
      }
      const old = selected.get(verified.id)
      if (!old || packet.s < old.s) selected.set(verified.id, { m: packet.m, s: packet.s })
      intents.set(verified.id, verified.intent)
    } catch (error) {
      if (error instanceof CodecError) {
        failures.push({ index, code: error.code })
      } else {
        throw error
      }
    }
  }
}

export async function referenceReplay(profile, packets) {
  try {
    profileId(profile)
  } catch {
    throw new ReplayError('BAD_PROFILE')
  }
  const intents = new Map()
  const selected = new Map()
  const admissionErrors = []
  await absorbPackets(profile, intents, selected, packets, admissionErrors)
  const state = recompute(profile, intents, selected)
  return { state, admission_errors: admissionErrors }
}

export function stateRoots(profile, state) {
  if (profileId(state.profile) !== profileId(profile)) throw new ReplayError('STATE_MISMATCH')
  const gameRoot = sha256Hex(canonicalJson(state.game))
  const order = [...state.order]
  const recordIds = [...state.records.keys()].sort()
  const records = recordIds.map((id) => [id, outcomeJson(state.records.get(id))])
  const heads = [...state.heads.keys()].sort().map((author) => {
    const head = state.heads.get(author)
    return [author, String(head.seq), head.id]
  })
  const protocolRoot = sha256Hex(canonicalJson([
    'protocol-root', 2, profileId(profile), gameRoot, order, records, heads,
  ]))
  return { game_root: gameRoot, protocol_root: protocolRoot }
}

function outcomeEqual(a, b) {
  if (a === undefined || b === undefined) return a === b
  return canonicalJson(outcomeJson(a)) === canonicalJson(outcomeJson(b))
}

export async function plan(profile, state, packets) {
  if (profileId(state.profile) !== profileId(profile)) throw new ReplayError('STATE_MISMATCH')
  const base = stateRoots(profile, state)
  const intents = new Map([...state.intents].map(([k, v]) => [k, structuredClone(v)]))
  const selected = new Map([...state.packets].map(([k, v]) => [k, structuredClone(v)]))
  const admissionErrors = []
  await absorbPackets(profile, intents, selected, packets, admissionErrors)
  const next = recompute(profile, intents, selected)
  const nextRoots = stateRoots(profile, next)
  const changes = []
  if (canonicalJson(state.order) !== canonicalJson(next.order)) {
    changes.push({ type: 'order_changed', from: [...state.order], to: [...next.order] })
  }
  const ids = [...new Set([...state.records.keys(), ...next.records.keys()])].sort()
  for (const id of ids) {
    const from = state.records.get(id)
    const to = next.records.get(id)
    if (!outcomeEqual(from, to)) {
      changes.push({
        type: 'outcome_changed', id,
        from: from ? outcomeJson(from) : null,
        to: to ? outcomeJson(to) : null,
      })
    }
  }
  if (base.game_root !== nextRoots.game_root) {
    changes.push({ type: 'game_root_changed', from: base.game_root, to: nextRoots.game_root })
  }
  return {
    base, next, next_roots: nextRoots, admission_errors: admissionErrors, changes,
  }
}

export function commit(state, planValue) {
  const current = stateRoots(state.profile, state)
  if (canonicalJson(current) !== canonicalJson(planValue.base)) {
    throw new ReplayError('STALE_PLAN')
  }
  const expected = stateRoots(planValue.next.profile, planValue.next)
  if (canonicalJson(expected) !== canonicalJson(planValue.next_roots)) {
    throw new ReplayError('STATE_MISMATCH')
  }
  state.profile = planValue.next.profile
  state.game = planValue.next.game
  state.intents = planValue.next.intents
  state.packets = planValue.next.packets
  state.records = planValue.next.records
  state.order = planValue.next.order
  state.heads = planValue.next.heads
  return {
    roots: planValue.next_roots,
    changes: planValue.changes,
    admission_errors: planValue.admission_errors,
  }
}

export function genesisState(profile) {
  profileId(profile)
  return recompute(profile, new Map(), new Map())
}
