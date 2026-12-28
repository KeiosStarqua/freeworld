// Test-only JS mirror of contracts/legacy-world/src/v2/index.rs + cache.rs (P03 incremental replay).
// The normative oracle remains referenceReplay/stateRoots in tests/v2/reference.mjs;
// production durable authority remains Rust.
import { CodecError, decodeVerified, encodeIntent, intentDomain, profileId, sha256Hex } from '../v2/codec.mjs'
import {
  ReplayError, applyGame, effectId, genesisState, mapRuleError, stateRoots,
} from '../v2/reference.mjs'
import { canonicalJson } from '../v2/codec.mjs'

export const CHECKPOINT_FORMAT_VERSION = 1
export const DEFAULT_CHECKPOINT_INTERVAL = 128
export const DEFAULT_MAX_CHECKPOINTS = 8
export const DEFAULT_SIGNATURE_CACHE_ENTRIES = 4096
export const REDUCER_VERSION = 'freeworld-rules/v2'

export function defaultIndexConfig() {
  return {
    checkpointInterval: DEFAULT_CHECKPOINT_INTERVAL,
    maxCheckpoints: DEFAULT_MAX_CHECKPOINTS,
    signatureCacheEntries: DEFAULT_SIGNATURE_CACHE_ENTRIES,
  }
}

export function defaultCounters() {
  return {
    cache_hits: 0,
    cache_misses: 0,
    cache_invalidations: 0,
    cache_evictions: 0,
    checkpoints_created: 0,
    signature_cache_hits: 0,
    signature_cache_misses: 0,
    signature_cache_corrupt: 0,
    full_reducer_calls: 0,
    incremental_updates: 0,
    suffix_records_replayed: 0,
    common_prefix: 0,
    last_replayed_from: 0,
  }
}

export function outcomeJson(outcome) {
  if (outcome.kind === 'applied') return ['applied', [...outcome.effects].sort()]
  if (outcome.kind === 'rejected') return ['rejected', outcome.code]
  if (outcome.kind === 'pending') return ['pending', [...outcome.missing].sort()]
  throw new Error('bad outcome')
}

function applied(effects) { return { kind: 'applied', effects } }
function rejected(code) { return { kind: 'rejected', code } }
function pending(missing) { return { kind: 'pending', missing: [...missing].sort() } }

export function prefixDigest(profileKey, ids) {
  return sha256Hex(canonicalJson(['freeworld-prefix', 1, profileKey, ids]))
}

export function computeCheckpointChecksum(cp) {
  const gameRoot = sha256Hex(canonicalJson(cp.game))
  const ordered = cp.ordered.map(([depth, id]) => [depth, id])
  const records = [...cp.records.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, outcome]) => [id, outcomeJson(outcome)])
  const heads = [...cp.heads.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([author, head]) => [author, String(head.seq), head.id])
  return sha256Hex(canonicalJson([
    'freeworld-checkpoint', CHECKPOINT_FORMAT_VERSION,
    cp.profile_id, cp.domain, cp.reducer_version,
    cp.length, cp.prefix_digest, cp.order, ordered, records, heads, gameRoot,
  ]))
}

export function makeCheckpoint(profile, length, prefixDigestHex, order, ordered, game, heads, records) {
  const cp = {
    format_version: CHECKPOINT_FORMAT_VERSION,
    profile_id: profileId(profile),
    domain: intentDomain(profile),
    reducer_version: REDUCER_VERSION,
    length,
    prefix_digest: prefixDigestHex,
    order: [...order],
    ordered: ordered.map(([d, id]) => [d, id]),
    game: structuredClone(game),
    heads: new Map([...heads].map(([k, v]) => [k, { ...v }])),
    records: new Map([...records].map(([k, v]) => [k, structuredClone(v)])),
    checksum: '',
  }
  cp.checksum = computeCheckpointChecksum(cp)
  return cp
}

export function validateCheckpoint(profile, cp, expectedPrefixIds) {
  try {
    if (!cp || cp.format_version !== CHECKPOINT_FORMAT_VERSION) return false
    if (cp.profile_id !== profileId(profile)) return false
    if (cp.domain !== intentDomain(profile)) return false
    if (cp.reducer_version !== REDUCER_VERSION) return false
    if (cp.length !== expectedPrefixIds.length) return false
    if (cp.order.length !== cp.length || cp.ordered.length !== cp.length) return false
    for (let i = 0; i < cp.length; i++) {
      if (cp.order[i] !== expectedPrefixIds[i]) return false
      if (cp.ordered[i][1] !== expectedPrefixIds[i]) return false
    }
    const digest = prefixDigest(profileId(profile), cp.order)
    if (digest !== cp.prefix_digest) return false
    const orderSet = new Set(cp.order)
    for (const id of cp.records.keys()) {
      if (!orderSet.has(id)) return false
    }
    return computeCheckpointChecksum(cp) === cp.checksum
  } catch {
    return false
  }
}

export class CheckpointCache {
  constructor(maxEntries) {
    this.maxEntries = maxEntries
    this.entries = []
  }
  retainAtMost(maxLength) {
    const before = this.entries.length
    this.entries = this.entries.filter((cp) => cp.length <= maxLength)
    return before - this.entries.length
  }
  latestAtMost(maxLength) {
    let best = null
    for (const cp of this.entries) {
      if (cp.length <= maxLength && (best === null || cp.length > best)) best = cp.length
    }
    return best
  }
  getExact(length) {
    return this.entries.find((cp) => cp.length === length) ?? null
  }
  containsLength(length) {
    return this.entries.some((cp) => cp.length === length)
  }
  removeLength(length) {
    const before = this.entries.length
    this.entries = this.entries.filter((cp) => cp.length !== length)
    return this.entries.length !== before
  }
  insert(cp) {
    if (this.maxEntries <= 0) return 0
    const idx = this.entries.findIndex((old) => old.length === cp.length)
    if (idx >= 0) this.entries[idx] = cp
    else this.entries.push(cp)
    this.entries.sort((a, b) => a.length - b.length)
    let evicted = 0
    while (this.entries.length > this.maxEntries) {
      this.entries.shift()
      evicted++
    }
    return evicted
  }
}

export class SignatureCache {
  constructor(maxEntries) {
    this.maxEntries = maxEntries
    this.entries = new Map()
  }
  key(domain, packet) {
    return `${domain}\u0000${packet.m}\u0000${packet.s}`
  }
  lookup(profile, packet) {
    const domain = intentDomain(profile)
    const key = this.key(domain, packet)
    const entry = this.entries.get(key)
    if (!entry) return { status: 'miss' }
    let valid = false
    try {
      valid = entry.id === sha256Hex(packet.m) &&
        entry.intent && entry.intent.domain === domain &&
        entry.signature === packet.s
    } catch {
      valid = false
    }
    if (!valid) {
      this.entries.delete(key)
      return { status: 'corrupt' }
    }
    return {
      status: 'hit',
      value: {
        id: entry.id,
        intent: structuredClone(entry.intent),
        signature: entry.signature,
      },
    }
  }
  insert(profile, packet, verified) {
    if (this.maxEntries <= 0) return
    const domain = intentDomain(profile)
    const key = this.key(domain, packet)
    this.entries.set(key, {
      id: verified.id,
      intent: structuredClone(verified.intent),
      signature: packet.s,
    })
    while (this.entries.size > this.maxEntries) {
      const first = this.entries.keys().next().value
      this.entries.delete(first)
    }
  }
}

function actionTile(action) {
  switch (action.tag) {
    case 'gather': case 'remove': case 'tend': case 'reap':
    case 'home': case 'travel':
      return [action.x, action.z]
    case 'build': case 'note':
      return [action.x, action.z]
    default:
      return null
  }
}

function buildGraph(verified) {
  const keys = [...verified.keys()].sort()
  const parents = new Map()
  const reverse = new Map()
  for (const id of keys) {
    const intent = verified.get(id)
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
  for (const id of keys) {
    let missingHere = false
    for (const parent of parents.get(id)) {
      if (!verified.has(parent)) {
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
      if (!verified.has(child)) continue
      if (!pendingMissing.has(child)) pendingMissing.set(child, new Set())
      const entry = pendingMissing.get(child)
      const before = entry.size
      for (const m of missing) entry.add(m)
      if (entry.size !== before) queue.push(child)
    }
  }
  const remaining = new Set(keys.filter((id) => !pendingMissing.has(id)))
  const unresolved = new Set(remaining)
  const parentCount = new Map()
  const maxParentDepth = new Map()
  const children = new Map()
  for (const parent of reverse.keys()) children.set(parent, [...reverse.get(parent)].sort())
  const ready = []
  const insertReady = (depth, id) => {
    let i = 0
    while (i < ready.length &&
      (ready[i][0] < depth || (ready[i][0] === depth && ready[i][1] <= id))) i++
    ready.splice(i, 0, [depth, id])
  }
  for (const id of remaining) {
    const refs = parents.get(id) ?? []
    let count = 0
    for (const parent of refs) {
      if (remaining.has(parent)) count++
    }
    parentCount.set(id, count)
    maxParentDepth.set(id, 0)
    if (count === 0) insertReady(1, id)
  }
  const ordered = []
  while (ready.length) {
    const [depth, id] = ready.shift()
    if (!unresolved.delete(id)) continue
    ordered.push([depth, id])
    for (const kid of children.get(id) ?? []) {
      if (!unresolved.has(kid)) continue
      parentCount.set(kid, parentCount.get(kid) - 1)
      maxParentDepth.set(kid, Math.max(maxParentDepth.get(kid), depth))
      if (parentCount.get(kid) === 0) insertReady(maxParentDepth.get(kid) + 1, kid)
    }
  }
  return { parents, children, pendingMissing, ordered, unresolved }
}

function applyOrderedRecord(profile, verified, id, ctx) {
  const intent = verified.get(id)
  const author = intent.author
  const head = ctx.heads.get(author)
  let chainOk = false
  if (!head) {
    if (intent.seq === 1) chainOk = true
    else ctx.records.set(id, rejected('BAD_PREV'))
  } else if (intent.seq <= head.seq) {
    ctx.records.set(id, rejected('SEQ_CONFLICT'))
  } else if (intent.seq !== head.seq + 1) {
    ctx.records.set(id, rejected('BAD_PREV'))
  } else if (intent.prev_author !== head.id) {
    ctx.records.set(id, rejected('BAD_PREV'))
  } else {
    chainOk = true
  }
  if (!chainOk) return
  ctx.heads.set(author, { seq: intent.seq, id })
  const realm = intent.realm
  const playerRealm = ctx.game.players[author]?.realm ?? 'haven'
  if (playerRealm !== realm || !Object.hasOwn(ctx.game.realms, realm)) {
    ctx.records.set(id, rejected('BAD_REALM'))
    return
  }
  const nextGame = structuredClone(ctx.game)
  try {
    applyGame(nextGame, id, author, realm, intent.action)
    ctx.game = nextGame
    ctx.records.set(id, applied([effectId(id, intent.action.tag, 0)]))
  } catch (error) {
    if (!(error instanceof Error)) throw error
    ctx.records.set(id, rejected(mapRuleError(error.message)))
  }
}

function outcomesEqual(a, b) {
  if (a === undefined || b === undefined) return a === b
  return canonicalJson(outcomeJson(a)) === canonicalJson(outcomeJson(b))
}

export class ReplayIndex {
  constructor(profile, config = {}) {
    this.profile = structuredClone(profile)
    profileId(this.profile)
    this.config = { ...defaultIndexConfig(), ...config }
    this.counters = defaultCounters()
    const genesis = genesisState(this.profile)
    this.cache = new CheckpointCache(this.config.maxCheckpoints)
    this.sigCache = new SignatureCache(this.config.signatureCacheEntries)
    this.index = {
      verified: new Map(),
      children: new Map(),
      missing: new Map(),
      ordered: [],
      orderIndex: new Map(),
      actorHeads: new Map(),
      outcomes: new Map(),
      prefixCommitments: new Map(),
      byAuthor: new Map(),
      byTile: new Map(),
    }
    this.state = {
      profile: structuredClone(profile),
      game: structuredClone(genesis.game),
      intents: new Map(),
      packets: new Map(),
      records: new Map(),
      order: [],
      heads: new Map(),
    }
  }

  roots() {
    return stateRoots(this.profile, this.state)
  }

  checkpointLengths() {
    return this.cache.entries.map((cp) => cp.length)
  }

  checkpointCount() {
    return this.cache.entries.length
  }

  idsByAuthor(author) {
    return [...(this.index.byAuthor.get(author) ?? new Set())].sort()
  }

  idsByTile(x, z) {
    return [...(this.index.byTile.get(`${x},${z}`) ?? new Set())].sort()
  }

  async verifyPacket(packet) {
    const result = this.sigCache.lookup(this.profile, packet)
    if (result.status === 'hit') {
      this.counters.signature_cache_hits++
      return result.value
    }
    if (result.status === 'corrupt') this.counters.signature_cache_corrupt++
    this.counters.signature_cache_misses++
    const verified = await decodeVerified(this.profile, packet)
    this.sigCache.insert(this.profile, packet, verified)
    return verified
  }

  async ingest(packets) {
    const oldRoots = this.roots()
    const oldOrder = [...this.state.order]
    const oldRecords = new Map([...this.state.records].map(([k, v]) => [k, structuredClone(v)]))
    const admissionErrors = []
    for (let i = 0; i < packets.length; i++) {
      const packet = packets[i]
      let verified
      try {
        verified = await this.verifyPacket(packet)
      } catch (error) {
        if (error instanceof CodecError) {
          admissionErrors.push({ index: i, code: error.code })
          continue
        }
        throw error
      }
      const existing = this.index.verified.get(verified.id)
      if (existing) {
        if (encodeIntent(this.profile, existing).body !==
            encodeIntent(this.profile, verified.intent).body) {
          throw new ReplayError('INTEGRITY_CONFLICT')
        }
      }
      const oldPacket = this.state.packets.get(verified.id)
      if (!oldPacket || packet.s < oldPacket.s) {
        this.state.packets.set(verified.id, { m: packet.m, s: packet.s })
      }
      if (!existing) {
        this.index.verified.set(verified.id, structuredClone(verified.intent))
        const author = verified.intent.author
        if (!this.index.byAuthor.has(author)) this.index.byAuthor.set(author, new Set())
        this.index.byAuthor.get(author).add(verified.id)
        const tile = actionTile(verified.intent.action)
        if (tile) {
          const key = `${tile[0]},${tile[1]}`
          if (!this.index.byTile.has(key)) this.index.byTile.set(key, new Set())
          this.index.byTile.get(key).add(verified.id)
        }
      }
    }

    const graph = buildGraph(this.index.verified)
    this.index.children = graph.children
    this.index.missing = graph.pendingMissing
    this.index.ordered = graph.ordered
    this.index.orderIndex = new Map(graph.ordered.map(([, id], i) => [id, i]))
    const nextOrder = graph.ordered.map(([, id]) => id)
    let common = 0
    while (common < oldOrder.length && common < nextOrder.length &&
           oldOrder[common] === nextOrder[common]) common++

    this.counters.cache_invalidations += this.cache.retainAtMost(common)
    let baseCp = null
    while (true) {
      const len = this.cache.latestAtMost(common)
      if (len === null) break
      const cp = this.cache.getExact(len)
      if (cp && validateCheckpoint(this.profile, cp, nextOrder.slice(0, len))) {
        baseCp = cp
        break
      }
      if (this.cache.removeLength(len)) this.counters.cache_invalidations++
      else break
    }

    let baseLen
    let ctx
    if (baseCp) {
      this.counters.cache_hits++
      baseLen = baseCp.length
      ctx = {
        game: structuredClone(baseCp.game),
        heads: new Map([...baseCp.heads].map(([k, v]) => [k, { ...v }])),
        records: new Map([...baseCp.records].map(([k, v]) => [k, structuredClone(v)])),
      }
    } else {
      this.counters.cache_misses++
      baseLen = 0
      const genesis = genesisState(this.profile)
      ctx = { game: structuredClone(genesis.game), heads: new Map(), records: new Map() }
    }
    if (baseLen === 0) this.counters.full_reducer_calls++

    const interval = this.config.checkpointInterval
    for (let pos = baseLen; pos < graph.ordered.length; pos++) {
      const id = graph.ordered[pos][1]
      applyOrderedRecord(this.profile, this.index.verified, id, ctx)
      const len = pos + 1
      if (interval > 0 && this.config.maxCheckpoints > 0 &&
          len % interval === 0 && !this.cache.containsLength(len)) {
        const orderPrefix = nextOrder.slice(0, len)
        const digest = prefixDigest(profileId(this.profile), orderPrefix)
        const cp = makeCheckpoint(
          this.profile, len, digest, orderPrefix, graph.ordered.slice(0, len),
          ctx.game, ctx.heads, ctx.records,
        )
        this.counters.cache_evictions += this.cache.insert(cp)
        this.counters.checkpoints_created++
        this.index.prefixCommitments.set(len, digest)
      }
    }

    for (const [id, missing] of graph.pendingMissing) {
      ctx.records.set(id, pending(missing))
    }
    for (const id of graph.unresolved) {
      ctx.records.set(id, rejected('UNKNOWN_DEP'))
    }

    const nextState = {
      profile: structuredClone(this.profile),
      game: ctx.game,
      intents: new Map(this.index.verified),
      packets: new Map(this.state.packets),
      records: ctx.records,
      order: nextOrder,
      heads: ctx.heads,
    }
    const nextRoots = stateRoots(this.profile, nextState)
    const changes = []
    if (canonicalJson(oldOrder) !== canonicalJson(nextOrder)) {
      changes.push({ type: 'order_changed', from: oldOrder, to: [...nextOrder] })
    }
    const ids = [...new Set([...oldRecords.keys(), ...ctx.records.keys()])].sort()
    for (const id of ids) {
      const from = oldRecords.get(id)
      const to = ctx.records.get(id)
      if (!outcomesEqual(from, to)) {
        changes.push({
          type: 'outcome_changed', id,
          from: from ? outcomeJson(from) : null,
          to: to ? outcomeJson(to) : null,
        })
      }
    }
    if (oldRoots.game_root !== nextRoots.game_root) {
      changes.push({ type: 'game_root_changed', from: oldRoots.game_root, to: nextRoots.game_root })
    }
    this.index.actorHeads = ctx.heads
    this.index.outcomes = ctx.records
    this.state = nextState
    this.counters.incremental_updates++
    this.counters.common_prefix = common
    this.counters.last_replayed_from = baseLen
    this.counters.suffix_records_replayed += graph.ordered.length - baseLen
    return {
      roots: nextRoots,
      changes,
      admission_errors: admissionErrors,
      counters: { ...this.counters },
      common_prefix: common,
      used_checkpoint_length: baseLen,
      replayed_records: graph.ordered.length - baseLen,
      cache_hit: baseLen > 0,
    }
  }
}

export async function incrementalReplay(profile, packets, config = {}) {
  const index = new ReplayIndex(profile, config)
  const report = await index.ingest(packets)
  return { index, report }
}
