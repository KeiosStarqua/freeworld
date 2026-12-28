// P10 encounter content validation, deterministic IDs/selection and P06/P07
// hooks. Content is bounded plain data; nothing here evaluates code.
import {
  ASSIST_BONUS, CONTENT_SCHEMA, ENEMY_ARMOR, ENCOUNTER_FORMAT_VERSION,
  MAX_CONTENT_BYTES, MAX_PARTY, MAX_PEACEFUL_STEPS, MAX_REWARD_SLOTS,
  MAX_STAGES, MAX_TEXT_CHARS, MAX_TURNS, MAX_TUTORIAL_STEPS, NATIVE_ASSETS,
  NPC_FALLBACK_RADIUS, PLAYER_ATTACK, REWARD_SOURCES, EncounterError,
} from './constants.ts'
import { canonicalJson, sha256Hex } from './hash.ts'
import {
  checkInteraction, findRoute, R,
} from '../../motion/src/index.ts'
import type {
  BiomeDef, ContentLine, EncounterDef, EncounterRegistry, EncounterWorld, EntryPath,
  NpcDef, NpcInteraction, NpcLocation, OpponentDef, PeacefulDef, StageDef, TelegraphDef,
  Tile,
} from './types.ts'

const ID_RE = /^[a-z0-9_]{1,32}$/
const STORY_RE = /^[a-z0-9_.]{1,48}$/

// Untrusted registry JSON: every field is validated by exactKeys/text/id/intIn
// before it is copied into the typed registry, so `any` stays confined here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RawObject = Record<string, any>

function bad(detail: string): never {
  throw new EncounterError('BAD_CONTENT', detail)
}
function isObj(v: unknown): v is RawObject {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function exactKeys(obj: unknown, keys: readonly string[], label: string): asserts obj is RawObject {
  if (!isObj(obj)) bad(`${label} must be object`)
  const actual = Object.keys(obj).sort()
  const expected = [...keys].sort()
  if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
    bad(`${label} keys mismatch`)
  }
}
function text(value: unknown, max: number = MAX_TEXT_CHARS, label: string = 'text'): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    bad(`${label} length`)
  }
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    if (c < 0x20 || c > 0x7e) bad(`${label} chars`)
  }
  return value
}
function id(value: unknown, label: string = 'id'): string {
  if (typeof value !== 'string' || !ID_RE.test(value)) bad(`${label}`)
  return value
}
function storyId(value: unknown, label: string = 'story_id'): string {
  if (typeof value !== 'string' || !STORY_RE.test(value)) bad(`${label}`)
  return value
}
function intIn(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    bad(`${label}`)
  }
  return value
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function list(value: unknown, min: number, max: number, label: string): any[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) bad(`${label}`)
  return value
}
function parseLines(raw: unknown): ContentLine[] {
  const arr = list(raw, 1, 4, 'lines')
  return arr.map((line) => {
    exactKeys(line, ['code', 'text'], 'line')
    if (typeof line.code !== 'string' || !/^[A-Z0-9_]{1,48}$/.test(line.code)) bad('line code')
    return { code: line.code, text: text(line.text) }
  })
}
function parseTile(raw: unknown, label: string): Tile {
  exactKeys(raw, ['x', 'z'], label)
  const x = intIn(raw.x, -R, R, `${label} x`)
  const z = intIn(raw.z, -R, R, `${label} z`)
  return { x, z }
}

export function validateRegistry(input: unknown): EncounterRegistry {
  let raw: RawObject = input as RawObject
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > MAX_CONTENT_BYTES) bad('content too large')
    try { raw = JSON.parse(input) } catch { bad('invalid json') }
  }
  exactKeys(raw, [
    'schema', 'content_version', 'limits', 'biomes', 'npcs',
    'opponents', 'encounters',
  ], 'registry')
  if (raw.schema !== CONTENT_SCHEMA) bad('schema')
  const contentVersion = text(raw.content_version, 48, 'content_version')
  if (!/^[a-z0-9._-]{1,48}$/.test(contentVersion)) bad('content_version format')
  exactKeys(raw.limits, [
    'max_party', 'max_turns', 'max_reward_slots', 'max_stages', 'max_text_chars',
  ], 'limits')
  const limits = {
    maxParty: intIn(raw.limits.max_party, 1, MAX_PARTY, 'max_party'),
    maxTurns: intIn(raw.limits.max_turns, 1, MAX_TURNS, 'max_turns'),
    maxRewardSlots: intIn(raw.limits.max_reward_slots, 0, MAX_REWARD_SLOTS, 'max_reward_slots'),
    maxStages: intIn(raw.limits.max_stages, 1, MAX_STAGES, 'max_stages'),
    maxTextChars: intIn(raw.limits.max_text_chars, 16, MAX_TEXT_CHARS, 'max_text_chars'),
  }
  if (limits.maxParty !== MAX_PARTY || limits.maxTurns !== MAX_TURNS ||
      limits.maxRewardSlots !== MAX_REWARD_SLOTS || limits.maxStages !== MAX_STAGES ||
      limits.maxTextChars !== MAX_TEXT_CHARS) {
    bad('limits must match engine bounds')
  }

  const biomes: Record<string, BiomeDef> = {}
  for (const b of list(raw.biomes, 1, 8, 'biomes')) {
    exactKeys(b, ['id', 'name', 'realm', 'kind', 'description'], 'biome')
    const bid = id(b.id, 'biome id')
    if (biomes[bid]) bad('duplicate biome')
    if (!['grove', 'shore', 'ruin'].includes(b.kind)) bad('biome kind')
    biomes[bid] = {
      id: bid,
      name: text(b.name, 48),
      realm: id(b.realm, 'biome realm'),
      kind: b.kind,
      description: text(b.description, 160),
    }
  }

  const npcs: Record<string, NpcDef> = {}
  const npcRoles = new Set(['harbor_guide', 'gardener', 'cartographer'])
  for (const n of list(raw.npcs, 3, 3, 'npcs')) {
    exactKeys(n, [
      'id', 'name', 'role', 'realm', 'biome', 'anchor', 'teaches',
      'unlocks', 'story_id', 'tutorial', 'lines', 'points_to_encounter',
    ].filter((k) => k in n ? true : k !== 'points_to_encounter'), 'npc')
    // Re-check that no unknown keys survived the optional filter.
    const allowed = [
      'id', 'name', 'role', 'realm', 'biome', 'anchor', 'teaches',
      'unlocks', 'story_id', 'tutorial', 'lines', 'points_to_encounter',
    ]
    for (const key of Object.keys(n)) if (!allowed.includes(key)) bad('npc unknown key')
    const nid = id(n.id, 'npc id')
    if (npcs[nid]) bad('duplicate npc')
    if (!npcRoles.has(n.role)) bad('npc role')
    if (!biomes[n.biome]) bad('npc biome')
    if (biomes[n.biome].realm !== id(n.realm, 'npc realm')) bad('npc biome realm')
    const tutorial = list(n.tutorial, 1, MAX_TUTORIAL_STEPS, 'npc tutorial')
      .map((step) => text(step, MAX_TEXT_CHARS, 'tutorial'))
    const def: NpcDef = {
      id: nid,
      name: text(n.name, 48),
      role: n.role,
      realm: n.realm,
      biome: n.biome,
      anchor: parseTile(n.anchor, 'npc anchor'),
      teaches: id(n.teaches, 'npc teaches'),
      unlocks: id(n.unlocks, 'npc unlocks'),
      storyId: storyId(n.story_id, 'npc story_id'),
      tutorial,
      lines: parseLines(n.lines),
    }
    if ('points_to_encounter' in n) def.pointsToEncounter = id(n.points_to_encounter, 'points_to_encounter')
    npcs[nid] = def
  }

  const opponents: Record<string, OpponentDef> = {}
  for (const o of list(raw.opponents, 4, 4, 'opponents')) {
    exactKeys(o, ['id', 'name', 'kind', 'biome', 'stages', 'telegraphs'], 'opponent')
    const oid = id(o.id, 'opponent id')
    if (opponents[oid]) bad('duplicate opponent')
    if (!biomes[o.biome]) bad('opponent biome')
    if (!['standard', 'guardian'].includes(o.kind)) bad('opponent kind')
    const telegraphs: TelegraphDef[] = list(o.telegraphs, 1, 8, 'telegraphs').map((t) => {
      exactKeys(t, ['id', 'code', 'text', 'damage', 'icon'], 'telegraph')
      if (typeof t.code !== 'string' || !/^[A-Z0-9_]{1,48}$/.test(t.code)) bad('telegraph code')
      return {
        id: id(t.id, 'telegraph id'),
        code: t.code,
        text: text(t.text),
        damage: intIn(t.damage, 0, 5, 'telegraph damage'),
        icon: id(t.icon, 'telegraph icon'),
      }
    })
    const teleIds = new Set(telegraphs.map((t) => t.id))
    if (teleIds.size !== telegraphs.length) bad('duplicate telegraph')
    const stages: StageDef[] = list(o.stages, 1, MAX_STAGES, 'stages').map((s) => {
      exactKeys(s, ['id', 'name', 'max_hp', 'armor', 'pattern'], 'stage')
      const pattern = list(s.pattern, 1, 8, 'stage pattern')
        .map((pid) => {
          id(pid, 'pattern id')
          if (!teleIds.has(pid)) bad('unknown pattern telegraph')
          return pid
        })
      return {
        id: id(s.id, 'stage id'),
        name: text(s.name, 48),
        maxHp: intIn(s.max_hp, 1, 999, 'stage max_hp'),
        armor: intIn(s.armor, 0, 20, 'stage armor'),
        pattern,
      }
    })
    if (o.kind === 'standard' && stages.length !== 1) bad('standard needs one stage')
    if (o.kind === 'guardian' && (stages.length < 2 || stages.length > MAX_STAGES)) {
      bad('guardian needs multiple stages')
    }
    opponents[oid] = {
      id: oid,
      name: text(o.name, 48),
      kind: o.kind,
      biome: o.biome,
      stages,
      telegraphs,
    }
  }

  const encounters: Record<string, EncounterDef> = {}
  for (const e of list(raw.encounters, 4, 12, 'encounters')) {
    exactKeys(e, [
      'id', 'name', 'biome', 'realm', 'site', 'site_tile', 'opponent',
      'difficulty', 'story_id', 'drop_table', 'peaceful', 'tutorial',
    ], 'encounter')
    const eid = id(e.id, 'encounter id')
    if (encounters[eid]) bad('duplicate encounter')
    if (!biomes[e.biome]) bad('encounter biome')
    if (!opponents[e.opponent]) bad('encounter opponent')
    if (biomes[e.biome].realm !== id(e.realm, 'encounter realm')) bad('encounter realm')
    if (opponents[e.opponent].biome !== e.biome) bad('opponent biome mismatch')
    const drops = list(e.drop_table, 0, MAX_REWARD_SLOTS, 'drop_table').map((d) => {
      exactKeys(d, ['slot', 'asset', 'amount', 'source'], 'drop')
      if (!NATIVE_ASSETS.includes(d.asset)) bad('drop asset')
      if (!REWARD_SOURCES.includes(d.source)) bad('drop source')
      return {
        slot: id(d.slot, 'drop slot'),
        asset: d.asset,
        amount: intIn(d.amount, 1, 999, 'drop amount'),
        source: d.source,
      }
    })
    if (new Set(drops.map((d) => d.slot)).size !== drops.length) bad('duplicate drop slot')
    exactKeys(e.peaceful, ['steps', 'story_id', 'lines'], 'peaceful')
    const peaceful: PeacefulDef = {
      steps: list(e.peaceful.steps, 1, MAX_PEACEFUL_STEPS, 'peaceful steps')
        .map((s) => id(s, 'peaceful step')),
      storyId: storyId(e.peaceful.story_id, 'peaceful story_id'),
      lines: parseLines(e.peaceful.lines),
    }
    if (peaceful.storyId !== storyId(e.story_id, 'encounter story_id')) {
      bad('peaceful story must equal encounter story')
    }
    encounters[eid] = {
      id: eid,
      name: text(e.name, 48),
      biome: e.biome,
      realm: e.realm,
      site: id(e.site, 'encounter site'),
      siteTile: parseTile(e.site_tile, 'site_tile'),
      opponent: e.opponent,
      difficulty: intIn(e.difficulty, 1, 5, 'difficulty'),
      storyId: storyId(e.story_id, 'encounter story_id'),
      dropTable: drops,
      peaceful,
      tutorial: list(e.tutorial, 1, MAX_TUTORIAL_STEPS, 'encounter tutorial')
        .map((step) => text(step, MAX_TEXT_CHARS, 'tutorial')),
    }
  }
  for (const npc of Object.values(npcs)) {
    if (npc.pointsToEncounter && !encounters[npc.pointsToEncounter]) bad('npc points nowhere')
  }
  return { schema: raw.schema, contentVersion, limits, biomes, npcs, opponents, encounters }
}

export function encounterId(
  profileId: string, realm: string, site: string, generation: number,
): string {
  if (typeof profileId !== 'string' || profileId.length === 0 || profileId.length > 128) {
    throw new EncounterError('BAD_PROFILE')
  }
  if (typeof realm !== 'string' || !ID_RE.test(realm)) throw new EncounterError('BAD_REALM')
  if (typeof site !== 'string' || !ID_RE.test(site)) throw new EncounterError('BAD_SITE')
  if (!Number.isSafeInteger(generation) || generation < 0) throw new EncounterError('BAD_CONTENT')
  return sha256Hex(canonicalJson([
    'freeworld-encounter', ENCOUNTER_FORMAT_VERSION, profileId, realm, site, generation,
  ]))
}

export function rewardId(encounterIdValue: string, participant: string, slot: string): string {
  if (typeof encounterIdValue !== 'string' || !/^[0-9a-f]{64}$/.test(encounterIdValue)) {
    throw new EncounterError('BAD_CONTENT', 'reward needs 64-hex encounter id')
  }
  if (typeof participant !== 'string' || !/^[0-9a-f]{64}$/.test(participant)) {
    throw new EncounterError('BAD_PARTICIPANT')
  }
  if (typeof slot !== 'string' || !ID_RE.test(slot)) throw new EncounterError('UNKNOWN_SLOT')
  return sha256Hex(canonicalJson([
    'freeworld-encounter-reward', ENCOUNTER_FORMAT_VERSION, encounterIdValue, participant, slot,
  ]))
}

export function pickHash32(
  seed: number, identity: unknown, turn: number, purpose: unknown,
): number {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new EncounterError('BAD_CONTENT', 'seed')
  }
  if (!Number.isSafeInteger(turn) || turn < 0) throw new EncounterError('BAD_CONTENT', 'turn')
  const hex = sha256Hex(canonicalJson([
    'freeworld-encounter-pick', ENCOUNTER_FORMAT_VERSION, seed, identity,
    turn, String(purpose),
  ]))
  return parseInt(hex.slice(0, 8), 16)
}

export function deterministicPick(
  seed: number, identity: unknown, turn: number, purpose: unknown, modulo: number,
): number {
  if (!Number.isSafeInteger(modulo) || modulo <= 0) throw new EncounterError('BAD_CONTENT', 'modulo')
  return pickHash32(seed, identity, turn, purpose) % modulo
}

export function strikeDamage(
  attack: number = PLAYER_ATTACK, assist: number = 0, armor: number = ENEMY_ARMOR,
): number {
  const raw = attack + assist - armor
  return Math.max(1, raw)
}

export function guardDamage(incoming: number): number {
  if (!Number.isSafeInteger(incoming) || incoming <= 0) return 0
  return Math.ceil(incoming / 2)
}

export function assistBonusFor(choices: Iterable<string | null>): number {
  return [...choices].some((a) => a === 'assist') ? ASSIST_BONUS : 0
}

function center(tile: Tile): Tile {
  return { x: tile.x * 100, z: tile.z * 100 }
}

export function npcLocation(
  world: EncounterWorld, registry: EncounterRegistry, seed: number, npcId: string,
  realm: string, fromTile: Tile,
): NpcLocation {
  const npc = registry.npcs[npcId]
  if (!npc) throw new EncounterError('UNKNOWN_NPC')
  if (npc.realm !== realm) throw new EncounterError('WRONG_REALM')
  if (!world.isPassableCell(fromTile)) throw new EncounterError('BLOCKED_TILE')
  const anchor = { x: npc.anchor.x, z: npc.anchor.z }
  let blockedAnchor = world.isBlockedCell(anchor)
  if (!world.isPassableCell(anchor)) blockedAnchor = true
  if (!blockedAnchor) {
    try {
      findRoute(world, fromTile, anchor)
      return { npcId, anchor, tile: anchor, fallbackIndex: 0, blockedAnchor: false }
    } catch { /* fall through to deterministic fallback */ }
  }
  const candidates: Array<{ rank: number, dx: number, dz: number, tile: Tile }> = []
  for (let dz = -NPC_FALLBACK_RADIUS; dz <= NPC_FALLBACK_RADIUS; dz++) {
    for (let dx = -NPC_FALLBACK_RADIUS; dx <= NPC_FALLBACK_RADIUS; dx++) {
      if (dx === 0 && dz === 0) continue
      const tile = { x: anchor.x + dx, z: anchor.z + dz }
      if (!world.isPassableCell(tile)) continue
      const rank = pickHash32(seed, registry.contentVersion, 0,
        `npc:${npcId}:${dx}:${dz}`)
      candidates.push({ rank, dx, dz, tile })
    }
  }
  candidates.sort((a, b) => a.rank - b.rank || a.tile.z - b.tile.z || a.tile.x - b.tile.x)
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i]
    try {
      findRoute(world, fromTile, cand.tile)
      return {
        npcId, anchor, tile: cand.tile, fallbackIndex: i + 1, blockedAnchor,
      }
    } catch { /* deterministic next candidate */ }
  }
  throw new EncounterError('UNREACHABLE')
}

export function validateEntryPath(
  world: EncounterWorld, startTile: Tile, siteTile: Tile,
): EntryPath {
  if (!siteTile || !Number.isSafeInteger(siteTile.x) || !Number.isSafeInteger(siteTile.z)) {
    throw new EncounterError('BAD_SITE')
  }
  if (siteTile.x < -R || siteTile.x > R || siteTile.z < -R || siteTile.z > R) {
    throw new EncounterError('BAD_SITE')
  }
  if (!world.isPassableCell(startTile)) throw new EncounterError('BLOCKED_TILE')
  const candidates: Array<{ d2: number, tile: Tile }> = []
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue
      const tile = { x: siteTile.x + dx, z: siteTile.z + dz }
      if (tile.x < -R || tile.x > R || tile.z < -R || tile.z > R) continue
      if (!world.isPassableCell(tile)) continue
      const ddx = tile.x - startTile.x
      const ddz = tile.z - startTile.z
      candidates.push({ d2: ddx * ddx + ddz * ddz, tile })
    }
  }
  candidates.sort((a, b) => a.d2 - b.d2 || a.tile.z - b.tile.z || a.tile.x - b.tile.x)
  for (const cand of candidates) {
    let route
    try {
      route = findRoute(world, startTile, cand.tile)
      checkInteraction(world, center(cand.tile), siteTile)
    } catch {
      continue
    }
    return {
      approach: cand.tile,
      steps: route.steps,
      cost: route.cost,
    }
  }
  throw new EncounterError('UNREACHABLE')
}

export function validateNpcInteraction(
  world: EncounterWorld, registry: EncounterRegistry, seed: number, npcId: string,
  realm: string, fromTile: Tile, { hidden = false }: { hidden?: boolean } = {},
): NpcInteraction {
  if (hidden) throw new EncounterError('HIDDEN_CONTENT')
  const npc = registry.npcs[npcId]
  if (!npc) throw new EncounterError('UNKNOWN_NPC')
  const loc = npcLocation(world, registry, seed, npcId, realm, fromTile)
  try {
    checkInteraction(world, center(fromTile), loc.tile)
  } catch (err) {
    throw new EncounterError((err as { code?: string }).code || 'OUT_OF_REACH')
  }
  return {
    npcId: npc.id,
    name: npc.name,
    role: npc.role,
    teaches: npc.teaches,
    unlocks: npc.unlocks,
    storyId: npc.storyId,
    tutorial: [...npc.tutorial],
    lines: npc.lines.map((line) => ({ ...line })),
    pointsToEncounter: npc.pointsToEncounter || null,
    tile: loc.tile,
    fallbackIndex: loc.fallbackIndex,
    blockedAnchor: loc.blockedAnchor,
    journal: {
      id: `npc:${npc.id}`,
      kind: 'npc',
      storyId: npc.storyId,
      title: npc.name,
      text: npc.lines[0].text,
    },
  }
}
