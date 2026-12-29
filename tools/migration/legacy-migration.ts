// P09 legacy v1 map migration: verify domain/signatures with the pinned v1
// engine, dry-run an explicit diff, bind a new v2 genesis to the report/root and
// support idempotent opt-in cutover. Never edits the legacy file, never re-signs
// old intents and never deploys publicly.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEngine } from '../../packages/wasm-bindings/src/core.ts'
import {
  P09Error, fail, canonicalJson, sha256Hex, isHex64, verifyEd25519,
  RULES_VERSION, TERRAIN_VERSION, validateProfile, profileIdOf, intentDomain, genesisDigest,
} from './canonical.ts'
import { writeFileAtomic } from './archive-store.ts'
import {
  SNAPSHOT_REVISION, P10_EXTENSION_SECTION, P10_EXTENSION_SCHEMA,
  P11_EXTENSION_SECTION, P11_EXTENSION_SCHEMA, initialMigrationExtensions,
  validateP10EncounterSection, validateP11ProgressionSection,
} from './snapshot-format.ts'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const P11_CONTENT_REGISTRY_PATH = path.join(REPO_ROOT, 'content/seasons/registry.json')
export const LEGACY_DOMAIN = 'freeworld/v1/archipelago'
export const LEGACY_ENGINE_PATH = path.join(REPO_ROOT, 'tests/fixtures/legacy/v1/bin/engine.wasm')
export const LEGACY_ENGINE_SHA256 = 'a35ccf8c85ae1de9e768a8a5391d615f504b42a7a03bcfb6ab29cf23970801a2'
export const MAX_LEGACY_EXPORT_BYTES = 16 * 1024 * 1024
export const MAX_LEGACY_EVENTS = 200_000

export const MIGRATION_REPORT_SCHEMA = 'freeworld.migration-report.v1'
// v2 adds required initialized P10/P11 snapshot extension sections to genesis.
export const MIGRATION_REPORT_REVISION = 'freeworld.migration.p09.v2'
export const MIGRATION_GENESIS_SCHEMA = 'freeworld.migration-genesis.v1'
export const MIGRATION_ACTIVE_SCHEMA = 'freeworld.migration-active.v1'
export const MIGRATION_OWNER = 'P09'

const V1_ACTIONS = new Set([
  'Name', 'Gather', 'Craft', 'Build', 'Remove', 'Tend', 'Reap', 'Home', 'Nation',
  'Join', 'Law', 'Leave', 'Offer', 'Buy', 'Cancel', 'Realm', 'Travel', 'Return',
  'Design', 'Note', 'Here',
])
const V1_BUILTIN_ASSETS = new Set([
  'wood', 'fiber', 'stone', 'seed', 'grain', 'crystal',
  'plank', 'cloth', 'lantern', 'bread', 'axe', 'pick',
])
const V1_BUILDING_KINDS = new Set([
  'hut', 'hall', 'farm', 'grove', 'bridge', 'portal', 'beacon', 'fence', 'path',
  'mill', 'tent',
])

export function packetIdV1(message) {
  return sha256Hex(Buffer.from(message, 'utf8')).slice(0, 32)
}

export function parseLegacyDomain(domain) {
  if (typeof domain !== 'string' || !domain.startsWith('freeworld/v1/') || domain.length > 64) {
    fail('BAD_LEGACY_DOMAIN')
  }
  const fields = domain.slice('freeworld/v1/'.length).split('/')
  const name = fields[0]
  if (!name || name.length > 24 || !/^[A-Za-z0-9-]+$/.test(name)) fail('BAD_LEGACY_DOMAIN')
  if (fields.length === 1) {
    return { name, seed: 7351, yield_rate: 1, grow: 2, commons: false }
  }
  if (fields.length !== 5) fail('BAD_LEGACY_DOMAIN')
  const seed = /^\d+$/.test(fields[1]) ? Number(fields[1]) : NaN
  const yieldRate = /^\d+$/.test(fields[2]) ? Number(fields[2]) : NaN
  const grow = /^\d+$/.test(fields[3]) ? Number(fields[3]) : NaN
  if (!Number.isSafeInteger(seed) || seed > 0xffffffff) fail('BAD_LEGACY_DOMAIN')
  if (!(yieldRate >= 1 && yieldRate <= 4) || !(grow >= 1 && grow <= 6)) fail('BAD_LEGACY_DOMAIN')
  if (!['open', 'town'].includes(fields[4])) fail('BAD_LEGACY_DOMAIN')
  return { name, seed, yield_rate: yieldRate, grow, commons: fields[4] === 'open' }
}

export function verifyLegacyExport(input, options = {}) {
  const bytes = Buffer.isBuffer(input)
    ? input
    : input instanceof Uint8Array
      ? Buffer.from(input)
      : Buffer.from(String(input), 'utf8')
  if (bytes.length > MAX_LEGACY_EXPORT_BYTES) fail('TOO_LARGE', 'legacy export')
  let data
  try {
    data = JSON.parse(bytes.toString('utf8'))
  } catch {
    fail('BAD_LEGACY_EXPORT')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('BAD_LEGACY_EXPORT')
  for (const key of Object.keys(data)) {
    if (!['domain', 'events'].includes(key)) fail('UNEXPECTED_LEGACY_FIELD', key)
  }
  if (typeof data.domain !== 'string') fail('BAD_LEGACY_DOMAIN')
  if (options.expectedDomain && data.domain !== options.expectedDomain) fail('WRONG_LEGACY_DOMAIN')
  const profile = parseLegacyDomain(data.domain)
  if (!Array.isArray(data.events)) fail('BAD_LEGACY_EXPORT')
  if (data.events.length > MAX_LEGACY_EVENTS) fail('TOO_LARGE', 'legacy events')
  const durablePackets = []
  const presencePackets = []
  const seenIds = new Set()
  let duplicates = 0
  for (let index = 0; index < data.events.length; index++) {
    const packet = data.events[index]
    if (!packet || typeof packet !== 'object' || Array.isArray(packet)) fail('BAD_LEGACY_PACKET', `#${index}`)
    for (const key of Object.keys(packet)) {
      if (!['m', 's'].includes(key)) fail('BAD_LEGACY_PACKET', `#${index} field ${key}`)
    }
    if (typeof packet.m !== 'string' || typeof packet.s !== 'string') fail('BAD_LEGACY_PACKET', `#${index}`)
    if (Buffer.byteLength(packet.m, 'utf8') > 768) fail('BAD_LEGACY_PACKET', `#${index} body too large`)
    if (!/^[0-9a-f]{128}$/.test(packet.s)) fail('BAD_LEGACY_SIGNATURE', `#${index}`)
    let body
    try {
      body = JSON.parse(packet.m)
    } catch {
      fail('BAD_LEGACY_PACKET', `#${index} malformed body`)
    }
    if (!Array.isArray(body) || body.length !== 5) fail('BAD_LEGACY_PACKET', `#${index} shape`)
    const [domain, author, realm, parent, action] = body
    if (domain !== data.domain) fail('WRONG_LEGACY_DOMAIN', `#${index}`)
    if (typeof author !== 'string' || !isHex64(author)) fail('BAD_LEGACY_PACKET', `#${index} author`)
    if (typeof realm !== 'string' || realm.length === 0 || realm.length > 32) {
      fail('BAD_LEGACY_PACKET', `#${index} realm`)
    }
    if (!action || typeof action !== 'object' || Array.isArray(action)) fail('BAD_LEGACY_PACKET', `#${index} action`)
    const keys = Object.keys(action)
    if (keys.length !== 1 || !V1_ACTIONS.has(keys[0])) fail('BAD_LEGACY_PACKET', `#${index} action`)
    if (keys[0] === 'Here') {
      if (typeof parent !== 'string' || !/^\d{13}$/.test(parent)) fail('BAD_LEGACY_PACKET', `#${index} presence time`)
    } else if (parent !== 'root' && !/^[0-9a-f]{32}$/.test(String(parent))) {
      fail('BAD_LEGACY_PACKET', `#${index} parent`)
    }
    if (!verifyEd25519(author, packet.m, packet.s)) fail('BAD_LEGACY_SIGNATURE', `#${index}`)
    const id = packetIdV1(packet.m)
    if (seenIds.has(id)) duplicates += 1
    else seenIds.add(id)
    if (keys[0] === 'Here') presencePackets.push({ m: packet.m, s: packet.s })
    else durablePackets.push({ m: packet.m, s: packet.s })
  }
  return {
    data,
    bytes,
    byteLength: bytes.length,
    digest: sha256Hex(bytes),
    domain: data.domain,
    profile,
    durablePackets,
    presencePackets,
    presenceExcluded: presencePackets.length,
    duplicates,
    eventCount: data.events.length,
  }
}

export async function replayLegacyExport(exportData, options = {}) {
  const enginePath = options.enginePath ?? LEGACY_ENGINE_PATH
  if (!fs.existsSync(enginePath)) fail('LEGACY_ENGINE_MISSING')
  const wasm = fs.readFileSync(enginePath)
  const engineDigest = sha256Hex(wasm)
  if (!options.skipPinCheck && engineDigest !== LEGACY_ENGINE_SHA256) {
    fail('LEGACY_ENGINE_MISMATCH', engineDigest)
  }
  const call = await createEngine(wasm, exportData.domain)
  let state
  try {
    state = call('reset', { events: exportData.durablePackets })
  } catch (error) {
    fail('LEGACY_ENGINE_ERROR', error.message)
  }
  const view = state.view
  const history = Array.isArray(view?.game?.history) ? view.game.history : []
  const appliedIds = [...new Set(history.map((entry) => entry[0]))].sort()
  const rejectedEntries = Object.entries(view?.rejected ?? {})
    .map(([id, reason]) => ({ id, reason: String(reason) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const rejectedIds = new Set(rejectedEntries.map((entry) => entry.id))
  const appliedSet = new Set(appliedIds)
  const ids = [...new Set(exportData.durablePackets.map((p) => packetIdV1(p.m)))]
  const pendingIds = ids.filter((id) => !appliedSet.has(id) && !rejectedIds.has(id)).sort()
  return {
    view,
    events: state.events,
    engineDigest,
    classification: {
      attempted: exportData.eventCount,
      durableAttempted: exportData.durablePackets.length,
      uniqueDurable: ids.length,
      appliedCount: appliedIds.length,
      appliedIds,
      rejectedCount: rejectedEntries.length,
      rejected: rejectedEntries,
      pendingCount: pendingIds.length,
      pending: pendingIds,
      presenceExcluded: exportData.presenceExcluded,
      duplicates: exportData.duplicates,
      tip: view.tip,
      viewDigest: sha256Hex(canonicalJson(view)),
    },
  }
}

function mappedAsset(asset, designs, unmappable, resolved, ref) {
  if (V1_BUILTIN_ASSETS.has(asset)) return asset
  if (designs && Object.hasOwn(designs, asset)) return `legacy:v1:design:${asset}`
  if (isResolvedDrop(resolved, 'asset', ref ?? asset)) return null
  unmappable.push({ kind: 'asset', legacyRef: ref ?? asset, reason: 'unknown legacy asset' })
  return null
}

function isResolvedDrop(resolutions, kind, legacyRef) {
  if (!resolutions || !Array.isArray(resolutions.unmappable)) return false
  return resolutions.unmappable.some(
    (entry) => entry && entry.reviewed === true && entry.action === 'drop' &&
      entry.kind === kind && entry.legacyRef === legacyRef,
  )
}

function sortedObjectEntries(obj) {
  return Object.entries(obj ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

function actorTag(pk) {
  return `legacy:v1:actor:${pk}`
}
function realmTag(realmId) {
  return `legacy:v1:realm:${realmId}`
}
function designTag(designId) {
  return `legacy:v1:design:${designId}`
}
function orderTag(eventId) {
  return `legacy:v1:order:${eventId}`
}

export function mapLegacyState({ exportData, replay, profile, resolutions = null, sourceRelease = 'freeworld-v0.2-p09' }) {
  validateProfile(profile)
  const { view, classification } = replay
  if (classification.pendingCount > 0) {
    const allowed = new Set(
      (resolutions?.pending ?? [])
        .filter((entry) => entry && entry.reviewed === true && entry.action === 'exclude')
        .map((entry) => entry.id),
    )
    const unresolved = classification.pending.filter((id) => !allowed.has(id))
    if (unresolved.length > 0) {
      const error = new P09Error('UNRESOLVED_INPUTS', `${unresolved.length} pending legacy inputs`)
      error.pending = unresolved
      error.classification = classification
      throw error
    }
  }
  if (classificationsInvalid(classification)) fail('BAD_LEGACY_CLASSIFICATION')
  const game = view.game
  const designs = game.designs ?? {}
  const unmappable = []
  const legacyGroup = `legacy:v1:${sha256Hex(exportData.domain).slice(0, 12)}`
  const mappedRealms = {}
  const mappedPlayers = {}
  const mappedBalances = {}
  const mappedHomes = {}
  const mappedMemberships = {}
  const buildings = []
  const land = {}
  const nations = []
  const portals = []
  const orders = []
  const escrow = {}
  const legacyBagTotals = {}
  const mappedBagTotals = {}
  const escrowTotals = {}
  const addTotal = (bag, asset, amount) => {
    if (!asset) return
    bag[asset] = (bag[asset] || 0) + amount
  }

  // Realms, land, buildings, nations, open offers and notes.
  for (const [realmId, realm] of sortedObjectEntries(game.realms ?? {})) {
    const rTag = realmTag(realmId)
    const realmBuildings = []
    for (const [coord, building] of sortedObjectEntries(realm.buildings ?? {})) {
      const bTag = `legacy:v1:building:${realmId}:${coord}`
      const byTag = actorTag(building.by)
      let kind = building.kind
      let kindTag = kind
      if (designs && Object.hasOwn(designs, kind)) {
        kindTag = designTag(kind)
      } else if (!V1_BUILDING_KINDS.has(kind)) {
        if (isResolvedDrop(resolutions, 'building', bTag)) {
          kindTag = null
        } else {
          unmappable.push({ kind: 'building', legacyRef: bTag, reason: `unknown building kind ${kind}` })
          kindTag = null
        }
      }
      let portalTarget = null
      if (kind === 'portal' && kindTag) {
        if (Object.hasOwn(game.realms ?? {}, building.label)) {
          portalTarget = realmTag(building.label)
          portals.push({ building: bTag, from: rTag, target: portalTarget, label: building.label })
        } else if (!isResolvedDrop(resolutions, 'portal_target', bTag)) {
          unmappable.push({ kind: 'portal_target', legacyRef: bTag, reason: `unknown target realm ${building.label}` })
        }
      }
      if (kindTag === null) continue
      const entry = {
        id: bTag,
        legacyCoord: coord,
        kind: kindTag,
        legacyKind: kind,
        by: byTag,
        label: building.label ?? '',
        growth: building.growth ?? 0,
        x: building.x,
        z: building.z,
        portalTarget,
      }
      realmBuildings.push(entry)
      buildings.push({ ...entry, realm: rTag })
    }
    realmBuildings.sort((a, b) => (a.x - b.x) || (a.z - b.z) || (a.legacyCoord < b.legacyCoord ? -1 : 1))
    mappedRealms[rTag] = {
      id: rTag,
      legacyId: realmId,
      name: realm.name,
      seed: realm.seed,
      yieldRate: realm.yield_rate,
      grow: realm.grow,
      commons: !!realm.commons,
      by: realm.by ? actorTag(realm.by) : null,
      cleared: [...(realm.cleared ?? [])].sort(),
      notes: sortedObjectEntries(realm.notes ?? {}).map(([coord, note]) => ({
        coord, by: actorTag(note[0]), text: note[1],
      })),
      buildings: realmBuildings.map((b) => b.id),
    }
    land[rTag] = {
      cleared: [...(realm.cleared ?? [])].sort(),
      notes: sortedObjectEntries(realm.notes ?? {}).map(([coord, note]) => ({
        coord, by: actorTag(note[0]), text: note[1],
      })),
    }
    for (const [owner, nation] of sortedObjectEntries(realm.nations ?? {})) {
      nations.push({
        id: `legacy:v1:nation:${realmId}:${owner}`,
        realm: rTag,
        owner: actorTag(owner),
        name: nation.name,
        closed: !!nation.closed,
      })
    }
    for (const [tradeId, trade] of sortedObjectEntries(realm.trades ?? {})) {
      const give = mappedAsset(trade.give, designs, unmappable, resolutions, `trade:${tradeId}:give`)
      const want = mappedAsset(trade.want, designs, unmappable, resolutions, `trade:${tradeId}:want`)
      const seller = actorTag(trade.by)
      const oTag = orderTag(tradeId)
      if (!give || !want) {
        if (!isResolvedDrop(resolutions, 'order', oTag)) {
          unmappable.push({ kind: 'order', legacyRef: oTag, reason: 'unmapped trade asset' })
        }
        continue
      }
      orders.push({
        id: oTag,
        legacyId: tradeId,
        realm: rTag,
        group: legacyGroup,
        seller,
        give,
        n: trade.n,
        want,
        count: trade.count,
        title: trade.title ?? '',
        kind: 'offer',
        status: 'open',
      })
      escrow[oTag] = { group: legacyGroup, asset: give, amount: trade.n }
      addTotal(escrowTotals, give, trade.n)
    }
  }

  // Designs/custom recipes (design event IDs preserved in tagged namespace).
  const customDefinitions = {}
  const customRecipes = []
  for (const [designId, design] of sortedObjectEntries(designs)) {
    const material = mappedAsset(design.material, designs, unmappable, resolutions, `design:${designId}:material`)
    const dTag = designTag(designId)
    if (!material) continue
    customDefinitions[dTag] = {
      id: dTag,
      legacyId: designId,
      kind: 'design',
      by: actorTag(design.by),
      name: design.name,
      style: design.style,
      material,
      amount: design.amount,
    }
    customRecipes.push({
      id: dTag,
      output: dTag,
      bill: [[material, design.amount]],
      quantity: 1,
      class: 'design',
      builtin: false,
      name: design.name,
      style: design.style,
    })
  }

  // Actors, homes, memberships and the single legacy inventory group.
  const ownerCounts = {
    players: 0, realms: 0, buildings: 0, designs: 0, nations: 0, openOrders: 0,
  }
  for (const [pk, player] of sortedObjectEntries(game.players ?? {})) {
    const aTag = actorTag(pk)
    ownerCounts.players += 1
    mappedPlayers[aTag] = {
      id: aTag,
      legacyId: pk,
      name: player.name,
      realm: realmTag(player.realm),
    }
    const mappedBag = {}
    for (const [asset, amount] of sortedObjectEntries(player.bag ?? {})) {
      const mapped = mappedAsset(asset, designs, unmappable, resolutions, `inventory:${pk}:${asset}`)
      if (!mapped) continue
      if (!Number.isSafeInteger(amount) || amount < 0) fail('BAD_LEGACY_AMOUNT')
      if (amount === 0) continue
      mappedBag[mapped] = (mappedBag[mapped] || 0) + amount
      addTotal(legacyBagTotals, mapped, amount)
      addTotal(mappedBagTotals, mapped, amount)
    }
    mappedBalances[aTag] = Object.fromEntries(sortedObjectEntries(mappedBag))
    mappedHomes[aTag] = Object.fromEntries(
      sortedObjectEntries(player.homes ?? {}).map(([realmId, pos]) => [realmTag(realmId), [pos[0], pos[1]]]),
    )
    mappedMemberships[aTag] = Object.fromEntries(
      sortedObjectEntries(player.memberships ?? {}).map(([realmId, owner]) => [realmTag(realmId), actorTag(owner)]),
    )
  }
  // Include realms/buildings/designs/nations counts and sorted copies.
  ownerCounts.realms = Object.keys(mappedRealms).length
  ownerCounts.buildings = buildings.length
  ownerCounts.designs = Object.keys(customDefinitions).length
  ownerCounts.nations = nations.length
  ownerCounts.openOrders = orders.length
  buildings.sort((a, b) => (a.realm < b.realm ? -1 : a.realm > b.realm ? 1 : a.x - b.x || a.z - b.z))
  nations.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  orders.sort((a, b) => (a.legacyId < b.legacyId ? -1 : a.legacyId > b.legacyId ? 1 : 0))
  portals.sort((a, b) => (a.building < b.building ? -1 : 1))
  if (unmappable.length > 0) {
    unmappable.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.legacyRef < b.legacyRef ? -1 : 1))
    const error = new P09Error('UNMAPPABLE_OBJECTS', `${unmappable.length} unmappable objects require reviewed resolutions`)
    error.unmappable = unmappable
    throw error
  }
  const sortedMap = (obj) => Object.fromEntries(sortedObjectEntries(obj))
  const totalSupplyTotals = {}
  for (const [asset, amount] of [...Object.entries(mappedBagTotals), ...Object.entries(escrowTotals)]) {
    totalSupplyTotals[asset] = (totalSupplyTotals[asset] || 0) + amount
  }
  const legacyReconciled = canonicalJson(sortedMap(legacyBagTotals)) === canonicalJson(sortedMap(mappedBagTotals))
  const escrowReconciledExpect = {}
  const mappedEscrowTotal = {}
  for (const order of orders) addTotal(escrowReconciledExpect, order.give, order.n)
  for (const [, entry] of Object.entries(escrow)) addTotal(mappedEscrowTotal, entry.asset, entry.amount)
  const escrowReconciled = canonicalJson(sortedMap(escrowReconciledExpect)) === canonicalJson(sortedMap(mappedEscrowTotal)) &&
    canonicalJson(sortedMap(escrowTotals)) === canonicalJson(sortedMap(mappedEscrowTotal))
  const claims = {
    appliedEvents: classification.appliedCount,
    rejectedEvents: classification.rejectedCount,
    pendingEvents: classification.pendingCount,
    pendingExcluded: classification.pendingCount,
    presenceExcluded: classification.presenceExcluded,
    legacyBagTotals: sortedMap(legacyBagTotals),
    mappedBagTotals: sortedMap(mappedBagTotals),
    escrowTotals: sortedMap(escrowTotals),
    mappedEscrowTotals: sortedMap(mappedEscrowTotal),
    totalSupplyTotals: sortedMap(totalSupplyTotals),
    bagReconciled: legacyReconciled,
    escrowReconciled,
    claimsReconciled: legacyReconciled && escrowReconciled,
    ownerCounts,
    openOfferPresent: orders.length > 0,
  }
  if (!claims.claimsReconciled) fail('CLAIM_MISMATCH')
  const mappedState = {
    schema: MIGRATION_GENESIS_SCHEMA,
    revision: MIGRATION_REPORT_REVISION,
    protocolFixtureVersion: 1,
    sourceRelease,
    legacy: {
      domain: exportData.domain,
      sha256: exportData.digest,
      profile: exportData.profile,
    },
    terrainRules: {
      seed: exportData.profile.seed,
      yieldRate: exportData.profile.yield_rate,
      grow: exportData.profile.grow,
      commons: exportData.profile.commons,
    },
    legacyGroup,
    economyGroups: [legacyGroup],
    actors: mappedPlayers,
    balances: { group: legacyGroup, players: mappedBalances },
    homes: mappedHomes,
    memberships: mappedMemberships,
    realms: mappedRealms,
    land,
    buildings,
    nations,
    portals,
    designs: customDefinitions,
    customRecipes,
    openOrders: orders,
    openEscrow: escrow,
    inventories: {
      group: legacyGroup,
      policy: 'single-legacy-bag-no-per-realm-duplication',
      players: mappedBalances,
    },
    claims,
  }
  const mapping = {
    legacyIdsTag: 'legacy:v1:<kind>:<legacyId>',
    groupId: legacyGroup,
    profile,
    maps: {
      actors: Object.fromEntries(sortedObjectEntries(mappedPlayers).map(([tag, p]) => [tag, p.legacyId])),
      realms: Object.fromEntries(sortedObjectEntries(mappedRealms).map(([tag, r]) => [tag, r.legacyId])),
      designs: Object.fromEntries(sortedObjectEntries(customDefinitions).map(([tag, d]) => [tag, d.legacyId])),
      orders: Object.fromEntries(orders.map((o) => [o.id, o.legacyId])),
    },
    terrainRules: mappedState.terrainRules,
    openOrderTitlePreservation: true,
    reSignsLegacyIntents: false,
    silentMintPerRealm: false,
  }
  return { mappedState, mapping, claims, unmappable }
}

function classificationsInvalid(c) {
  return !c || typeof c.appliedCount !== 'number' || typeof c.pendingCount !== 'number' ||
    typeof c.rejectedCount !== 'number'
}

export async function buildMigration(input) {
  if (!input || typeof input !== 'object') fail('BAD_INPUT')
  const profileType = input.profileType ?? 'open'
  if (!['open', 'stewarded'].includes(profileType)) fail('BAD_PROFILE_TYPE')
  const sourceRelease = input.sourceRelease ?? 'freeworld-v0.2-p09'
  const raw = fs.existsSync(input.legacyFile)
    ? fs.readFileSync(input.legacyFile)
    : Buffer.from(String(input.legacyText ?? ''), 'utf8')
  const exportData = verifyLegacyExport(raw, { expectedDomain: input.expectedDomain })
  const replay = await replayLegacyExport(exportData, input.legacyEngineOptions)
  const atlasNamespace = input.atlasNamespace ??
    `v1-${profileType === 'stewarded' ? 'stew' : 'open'}-${sha256Hex(exportData.domain).slice(0, 8)}`
  const profile = {
    rules_version: RULES_VERSION,
    atlas_namespace: atlasNamespace,
    terrain_version: TERRAIN_VERSION,
    profile_type: profileType,
    seed: exportData.profile.seed,
    yield_rate: exportData.profile.yield_rate,
    grow: exportData.profile.grow,
    commons: exportData.profile.commons,
  }
  validateProfile(profile)
  const { mappedState: mappedStateBase, mapping, claims, unmappable } = mapLegacyState({
    exportData, replay, profile, resolutions: input.resolutions ?? null, sourceRelease,
  })
  const target = {
    profile,
    profileId: profileIdOf(profile),
    genesisDigest: genesisDigest(profile),
    domain: intentDomain(profile),
    atlasNamespace,
    profileType,
  }
  if (!fs.existsSync(P11_CONTENT_REGISTRY_PATH)) fail('MISSING_P11_CONTENT')
  let progressionRegistry
  try {
    progressionRegistry = JSON.parse(fs.readFileSync(P11_CONTENT_REGISTRY_PATH, 'utf8'))
  } catch {
    fail('BAD_P11_CONTENT')
  }
  const extensions = initialMigrationExtensions({
    profileId: target.profileId,
    profileType,
    registry: progressionRegistry,
  })
  const extensionHooks = {
    schemaRevision: SNAPSHOT_REVISION,
    sections: [
      {
        id: P10_EXTENSION_SECTION, schema: P10_EXTENSION_SCHEMA, provider: 'P10',
        initialState: 'empty-encounter-book',
      },
      {
        id: P11_EXTENSION_SECTION, schema: P11_EXTENSION_SCHEMA, provider: 'P11',
        initialState: 'fresh-progression', contentVersion: progressionRegistry.content_version,
      },
    ],
    legacyStatePresent: false,
    note: 'legacy v1 map has no P10/P11 state; fresh registered sections are initialized and must be populated by P10/P11',
  }
  const mappedState = { ...mappedStateBase, extensions }
  const mappingWithExtensions = {
    ...mapping,
    extensionSections: [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION],
    extensionState: 'initialized-empty-book-and-fresh-progression',
  }
  const reportBody = {
    schema: MIGRATION_REPORT_SCHEMA,
    revision: MIGRATION_REPORT_REVISION,
    owner: MIGRATION_OWNER,
    protocolFixtureVersion: 1,
    sourceRelease,
    legacy: {
      domain: exportData.domain,
      sha256: exportData.digest,
      bytes: exportData.byteLength,
      events: exportData.eventCount,
      profile: exportData.profile,
      classification: replay.classification,
    },
    target,
    mapping: mappingWithExtensions,
    extensionHooks,
    resolutions: input.resolutions ?? null,
    unmappable,
    claims,
    legacyFileUnchanged: true,
    optIn: true,
    publicDeployment: false,
  }
  const reportDigest = sha256Hex(canonicalJson(reportBody))
  const genesisRoot = sha256Hex(canonicalJson([
    'freeworld-migration-genesis', 1, target.profileId, reportDigest, mappedState,
  ]))
  const report = { ...reportBody, reportDigest, genesisRoot }
  const genesis = {
    schema: MIGRATION_GENESIS_SCHEMA,
    revision: MIGRATION_REPORT_REVISION,
    protocolFixtureVersion: 1,
    profileId: target.profileId,
    profileType,
    domain: target.domain,
    atlasNamespace,
    reportDigest,
    genesisDigest: target.genesisDigest,
    genesisRoot,
    legacySourceDigest: exportData.digest,
    state: mappedState,
    reimportGuard: {
      legacySourceDigest: exportData.digest,
      refuseReimportAsActions: true,
      policy: 'legacy history is never imported as fresh v2 actions',
    },
  }
  const diff = {
    legacy: {
      domain: exportData.domain, sha256: exportData.digest, bytes: exportData.byteLength,
      attempted: exportData.eventCount, applied: replay.classification.appliedCount,
      rejected: replay.classification.rejectedCount, pending: replay.classification.pendingCount,
      presenceExcluded: replay.classification.presenceExcluded,
    },
    target: {
      profileId: target.profileId, profileType, domain: target.domain,
      atlasNamespace, genesis: target.genesisDigest,
    },
    mapping: {
      legacyIdsTag: mapping.legacyIdsTag, legacyGroup: mapping.groupId,
      realms: Object.keys(mappedState.realms).length,
      actors: Object.keys(mappedState.actors).length,
      buildings: mappedState.buildings.length,
      designs: Object.keys(mappedState.designs).length,
      nations: mappedState.nations.length,
      openOrders: mappedState.openOrders.length,
      openEscrow: Object.keys(mappedState.openEscrow).length,
      openOffer: mappedState.openOrders[0] ?? null,
      extensionSections: Object.keys(mappedState.extensions).sort(),
    },
    extensionHooks,
    claims,
    unmappable,
    reportDigest,
    genesisRoot,
  }
  return {
    report,
    genesis,
    diff,
    exportData,
    replay,
    atlasNamespace,
  }
}

export function dryRunMigration(input) {
  return buildMigration(input).then((built) => ({
    dryRun: true,
    writes: [],
    diff: built.diff,
    report: built.report,
    genesis: built.genesis,
  }))
}

export function verifyMigrationArtifacts(dir, options = {}) {
  const reportFile = path.join(dir, 'report.json')
  const genesisFile = path.join(dir, 'genesis.json')
  if (!fs.existsSync(reportFile) || !fs.existsSync(genesisFile)) fail('MISSING_MIGRATION_ARTIFACTS')
  let report
  let genesis
  try {
    report = JSON.parse(fs.readFileSync(reportFile, 'utf8'))
    genesis = JSON.parse(fs.readFileSync(genesisFile, 'utf8'))
  } catch {
    fail('BAD_MIGRATION_ARTIFACTS')
  }
  if (report.schema !== MIGRATION_REPORT_SCHEMA || report.revision !== MIGRATION_REPORT_REVISION) {
    fail('BAD_MIGRATION_ARTIFACTS')
  }
  if (report.owner !== MIGRATION_OWNER || report.protocolFixtureVersion !== 1) fail('BAD_MIGRATION_ARTIFACTS')
  if (genesis.schema !== MIGRATION_GENESIS_SCHEMA || genesis.revision !== MIGRATION_REPORT_REVISION) {
    fail('BAD_MIGRATION_ARTIFACTS')
  }
  if (!report.reportDigest || !report.genesisRoot) fail('BAD_MIGRATION_ARTIFACTS')
  const { reportDigest, genesisRoot, ...reportBody } = report
  const recomputedReportDigest = sha256Hex(canonicalJson(reportBody))
  if (recomputedReportDigest !== reportDigest) fail('BAD_REPORT_DIGEST')
  if (genesis.reportDigest !== reportDigest) fail('BAD_REPORT_DIGEST')
  if (genesis.profileId !== report.target?.profileId) fail('BAD_MIGRATION_ARTIFACTS')
  validateProfile(report.target.profile)
  if (profileIdOf(report.target.profile) !== report.target.profileId) fail('BAD_MIGRATION_ARTIFACTS')
  const recomputedGenesisRoot = sha256Hex(canonicalJson([
    'freeworld-migration-genesis', 1, genesis.profileId, reportDigest, genesis.state,
  ]))
  if (recomputedGenesisRoot !== genesisRoot || genesis.genesisRoot !== genesisRoot) {
    fail('BAD_GENESIS_ROOT')
  }
  if (genesis.legacySourceDigest !== report.legacy.sha256) fail('BAD_MIGRATION_ARTIFACTS')
  if (!genesis.reimportGuard || genesis.reimportGuard.refuseReimportAsActions !== true) {
    fail('MISSING_REIMPORT_GUARD')
  }
  const hooks = report.extensionHooks
  if (!hooks || hooks.schemaRevision !== SNAPSHOT_REVISION || !Array.isArray(hooks.sections)) {
    fail('MISSING_EXTENSION_HOOKS')
  }
  const stateExtensions = genesis.state?.extensions
  if (!stateExtensions || typeof stateExtensions !== 'object') fail('MISSING_EXTENSION_HOOKS')
  const expectedSections = hooks.sections.map((entry) => entry.id).sort()
  const actualSections = Object.keys(stateExtensions).sort()
  if (canonicalJson(expectedSections) !== canonicalJson(actualSections)) {
    fail('MISSING_EXTENSION_HOOKS')
  }
  for (const entry of hooks.sections) {
    const payload = stateExtensions[entry.id]
    if (entry.id === P10_EXTENSION_SECTION) {
      if (entry.schema !== P10_EXTENSION_SCHEMA) fail('BAD_EXTENSION_PAYLOAD')
      validateP10EncounterSection(payload)
    } else if (entry.id === P11_EXTENSION_SECTION) {
      if (entry.schema !== P11_EXTENSION_SCHEMA) fail('BAD_EXTENSION_PAYLOAD')
      validateP11ProgressionSection(payload)
      if (payload.profile_id !== report.target.profileId) fail('BAD_EXTENSION_PAYLOAD')
    } else {
      fail('UNKNOWN_EXTENSION_SECTION')
    }
  }
  if (options.legacyFile) {
    if (!fs.existsSync(options.legacyFile)) fail('MISSING_LEGACY_FILE')
    const actual = sha256Hex(fs.readFileSync(options.legacyFile))
    if (actual !== report.legacy.sha256) fail('LEGACY_FILE_CHANGED')
  }
  let active = null
  const activeFile = path.join(dir, 'active.json')
  if (fs.existsSync(activeFile)) {
    try {
      active = JSON.parse(fs.readFileSync(activeFile, 'utf8'))
    } catch {
      fail('BAD_MIGRATION_ACTIVE')
    }
    if (active.schema !== MIGRATION_ACTIVE_SCHEMA) fail('BAD_MIGRATION_ACTIVE')
    if (
      active.profileId !== report.target.profileId ||
      active.reportDigest !== reportDigest ||
      active.genesisRoot !== genesisRoot ||
      active.legacySourceDigest !== report.legacy.sha256 ||
      active.publicDeployment !== false
    ) fail('BAD_MIGRATION_ACTIVE')
  }
  return {
    verified: true,
    profileId: report.target.profileId,
    reportDigest,
    genesisRoot,
    legacySourceDigest: report.legacy.sha256,
    active,
    claims: report.claims,
    target: report.target,
    extensionHooks: report.extensionHooks,
  }
}

export async function cutoverMigration(input) {
  if (input.confirmCutover !== true) fail('CONFIRM_REQUIRED')
  const legacyFile = input.legacyFile
  const legacyBefore = legacyFile && fs.existsSync(legacyFile) ? sha256Hex(fs.readFileSync(legacyFile)) : null
  const built = await buildMigration(input)
  const targetDir = path.join(input.outDir, built.report.target.profileId)
  fs.mkdirSync(targetDir, { recursive: true })
  const reportFile = path.join(targetDir, 'report.json')
  const genesisFile = path.join(targetDir, 'genesis.json')
  const activeFile = path.join(targetDir, 'active.json')
  const existing = fs.existsSync(reportFile) || fs.existsSync(genesisFile) || fs.existsSync(activeFile)
  if (existing) {
    const verified = verifyMigrationArtifacts(targetDir)
    if (
      verified.reportDigest === built.report.reportDigest &&
      verified.genesisRoot === built.genesis.genesisRoot &&
      verified.legacySourceDigest === built.report.legacy.sha256
    ) {
      if (!fs.existsSync(activeFile)) {
        writeFileAtomic(activeFile, JSON.stringify(activeRecord(built), null, 2) + '\n')
      }
      return {
        cutover: true,
        alreadyMigrated: true,
        writes: [],
        targetDir,
        reportDigest: verified.reportDigest,
        genesisRoot: verified.genesisRoot,
        legacySha256: verified.legacySourceDigest,
        legacyUnchanged: legacyFile ? legacySha256(legacyFile) === legacyBefore : true,
        publicDeployment: false,
      }
    }
    fail('MIGRATION_CONFLICT')
  }
  const writes = []
  writeFileAtomic(reportFile, JSON.stringify(built.report, null, 2) + '\n')
  writes.push(reportFile)
  writeFileAtomic(genesisFile, JSON.stringify(built.genesis, null, 2) + '\n')
  writes.push(genesisFile)
  writeFileAtomic(activeFile, JSON.stringify(activeRecord(built), null, 2) + '\n')
  writes.push(activeFile)
  if (legacyFile && legacyBefore !== null) {
    const after = legacySha256(legacyFile)
    if (after !== legacyBefore) fail('LEGACY_FILE_CHANGED')
  }
  return {
    cutover: true,
    alreadyMigrated: false,
    writes,
    targetDir,
    reportDigest: built.report.reportDigest,
    genesisRoot: built.genesis.genesisRoot,
    legacySha256: built.report.legacy.sha256,
    legacyUnchanged: true,
    publicDeployment: false,
    diff: built.diff,
  }
}

function legacySha256(file) {
  return sha256Hex(fs.readFileSync(file))
}

function activeRecord(built) {
  return {
    schema: MIGRATION_ACTIVE_SCHEMA,
    profileId: built.report.target.profileId,
    profileType: built.report.target.profileType,
    reportDigest: built.report.reportDigest,
    genesisRoot: built.report.genesisRoot,
    legacySourceDigest: built.report.legacy.sha256,
    protocolFixtureVersion: 1,
    cutover: true,
    optIn: true,
    publicDeployment: false,
  }
}

export { writeFileAtomic }
