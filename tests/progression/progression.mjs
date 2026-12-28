// P11 progression, seasons and community goals. Test-only JS mirror of
// contracts/legacy-world/src/v2/progression.rs while Rust compilation is prohibited in this
// environment. Production durable authority remains Rust; every asset reward
// and project contribution routes through the P08 economy mirror ledger.
import { canonicalJson, sha256Hex as codecSha256Hex } from '../v2/codec.mjs'
import {
  ACCOUNT, accountBalance, activeGroup, burnCommunity,
  contributeCommunity, grantSourceReward, postBatch, verifyOperatorTick,
} from '../economy/economy.mjs'

export const PROGRESSION_FORMAT_VERSION = 1
export const CONTENT_SCHEMA = 'freeworld.progression.content.v1'
export const MAX_CONTENT_BYTES = 65536
export const MAX_LEVEL = 10
export const MAX_XP = 2250
export const MAX_TEXT_CHARS = 120
export const MAX_QUESTS = 12
export const MAX_STEPS = 5
export const MAX_RECEIPT_SOURCE_CHARS = 80

export const P08_ASSETS = Object.freeze([
  'wood', 'fiber', 'stone', 'seed', 'grain', 'crystal', 'water',
  'plank', 'cloth', 'lantern', 'bread', 'axe', 'pick',
])
export const P08_BUILDINGS = Object.freeze([
  'hut', 'hall', 'farm', 'grove', 'bridge', 'portal', 'beacon', 'fence',
  'path', 'mill', 'tent',
])
export const P08_RECIPES = Object.freeze(['axe', 'plank', 'cloth', 'lantern', 'bread', 'pick'])
export const STORY_IDS = Object.freeze([
  'story.thornmere', 'story.tidewash', 'story.emberkiln', 'story.emberkiln.guardian',
])
export const EXTERNAL_EFFECT_TYPES = Object.freeze([
  'landmark_discover', 'building_complete', 'crop_cycle', 'expedition_complete',
  'story_grant', 'gather', 'craft',
])
export const INTERNAL_EFFECT_TYPES = Object.freeze([
  'project_stage', 'quest_complete', 'community_contribute', 'season_objective',
])
export const ALL_EFFECT_TYPES = Object.freeze([
  ...EXTERNAL_EFFECT_TYPES, ...INTERNAL_EFFECT_TYPES,
])
export const REDUCERS = Object.freeze(['count', 'distinct'])
export const RECOVERIES = Object.freeze(['resume', 'retry_safe', 'rejoin'])
export const UNLOCK_KINDS = Object.freeze(['recipe', 'decoration', 'exploration'])
export const QUEST_KINDS = Object.freeze([
  'first_session', 'explorer', 'builder', 'cultivator', 'coop', 'peaceful',
  'restoration', 'expedition', 'community',
])
export const REWARD_SOURCES = Object.freeze(['loot', 'quest', 'community', 'season'])
export const CAP_SCOPES = Object.freeze(['unique', 'project', 'season'])
export const PROGRESSION_STATE_FIELDS = Object.freeze([
  'version', 'profileId', 'contentVersion', 'mode', 'seasonIndex', 'baseSeasonId',
  'seasonId', 'seasonObjectives', 'archivedSeasons', 'players', 'usedReceipts',
  'cropCycles', 'projects', 'contributions', 'rewardClaims', 'epoch',
])

const ID_RE = /^[a-z0-9_]{1,32}$/
const QUEST_ID_RE = /^q_[a-z0-9_]{1,28}$/
const PROJECT_ID_RE = /^p_[a-z0-9_]{1,28}$/
const REWARD_ID_RE = /^reward\.[a-z0-9_]{1,28}$/
const EVENT_RE = /^[a-z][a-z0-9_]{1,31}$/
const DETAIL_RE = /^[a-z0-9_*][a-z0-9_.*/-]{0,63}$/
const SOURCE_ID_RE = /^[a-z0-9_.:/-]{1,80}$/
const KEY_RE = /^[a-z0-9_.]{1,64}$/
const HEX64_RE = /^[0-9a-f]{64}$/
const CONTENT_VERSION_RE = /^[a-z0-9._-]{1,48}$/

export class ProgressionError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'ProgressionError'
    this.code = code
    this.detail = detail
  }
}

function fail(code, detail = '') {
  throw new ProgressionError(code, detail)
}
function bad(detail) {
  fail('BAD_CONTENT', detail)
}
function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}
function exactKeys(obj, keys, label, code = 'BAD_CONTENT') {
  if (!isObj(obj)) {
    if (code === 'BAD_CONTENT') bad(`${label} must be an object`)
    fail(code, `${label} must be an object`)
  }
  const actual = Object.keys(obj).sort()
  const expected = [...keys].sort()
  if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
    if (code === 'BAD_CONTENT') bad(`${label} keys mismatch`)
    fail(code, `${label} keys mismatch`)
  }
}
function isInt(v, min, max) {
  return Number.isSafeInteger(v) && v >= min && v <= max
}
function intIn(v, min, max, label) {
  if (!isInt(v, min, max)) bad(`${label}`)
  return v
}
function asciiText(v, max, label, optional = false) {
  if (typeof v !== 'string') bad(`${label}`)
  if (optional && v === '') return v
  if (v.length === 0 || v.length > max) bad(`${label} length`)
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i)
    if (c < 0x20 || c > 0x7e) bad(`${label} chars`)
  }
  return v
}
function matchPattern(v, re, label) {
  if (typeof v !== 'string' || !re.test(v)) bad(label)
  return v
}
function arrayIn(v, min, max, label) {
  if (!Array.isArray(v) || v.length < min || v.length > max) bad(label)
  return v
}
function clone(v) {
  return structuredClone(v)
}
function sha256(value) {
  return codecSha256Hex(value)
}

export function totalXpForLevel(level) {
  if (!Number.isSafeInteger(level) || level < 1 || level > MAX_LEVEL) {
    throw new ProgressionError('BAD_LEVEL')
  }
  const value = 25 * level * (level - 1)
  if (!Number.isSafeInteger(value) || value > MAX_XP) throw new ProgressionError('XP_OVERFLOW')
  return value
}

export function levelForXp(xp) {
  if (!Number.isSafeInteger(xp) || xp < 0 || xp > MAX_XP) throw new ProgressionError('BAD_XP')
  let level = 1
  for (let l = MAX_LEVEL; l >= 1; l--) {
    if (totalXpForLevel(l) <= xp) {
      level = l
      break
    }
  }
  return level
}

// ---- content validation -------------------------------------------------

function validEventDetail(event, detail, ctx) {
  if (detail === '*') return
  if (event === 'landmark_discover') {
    if (!ctx.landmarks.has(detail)) bad(`unknown landmark ${detail}`)
  } else if (event === 'building_complete') {
    if (!P08_BUILDINGS.includes(detail)) bad(`unknown building ${detail}`)
  } else if (event === 'gather') {
    if (!P08_ASSETS.includes(detail)) bad(`unknown gather asset ${detail}`)
  } else if (event === 'craft') {
    if (!P08_RECIPES.includes(detail)) bad(`unknown recipe ${detail}`)
  } else if (event === 'story_grant') {
    if (!STORY_IDS.includes(detail)) bad(`unknown story ${detail}`)
  } else if (event === 'expedition_complete') {
    if (!ctx.expeditions.has(detail)) bad(`unknown expedition ${detail}`)
  } else if (event === 'crop_cycle') {
    if (!ID_RE.test(detail)) bad(`bad crop project ${detail}`)
  } else if (event === 'project_stage') {
    if (!ctx.projectStages.has(detail)) bad(`unknown project stage ${detail}`)
  } else if (event === 'community_contribute') {
    if (!ctx.projects.has(detail)) bad(`unknown project ${detail}`)
  } else if (event === 'quest_complete') {
    if (!ctx.quests.has(detail)) bad(`unknown quest ${detail}`)
  } else if (event === 'season_objective') {
    if (!ctx.objectives.has(detail)) bad(`unknown objective ${detail}`)
  } else {
    bad(`unknown event ${event}`)
  }
}

function splitRef(ref) {
  const idx = ref.indexOf(':')
  return [ref.slice(0, idx), ref.slice(idx + 1)]
}
function parseTarget(raw, label, ctx) {
  exactKeys(raw, ['kind', 'ref', 'count'], label)
  if (raw.kind !== 'event') bad(`${label} kind`)
  matchPattern(raw.ref, /^[a-z][a-z0-9_]{1,31}:[a-z0-9_*][a-z0-9_.*/-]{0,63}$/, `${label} ref`)
  const [event, detail] = splitRef(raw.ref)
  if (!ALL_EFFECT_TYPES.includes(event)) bad(`${label} event ${event}`)
  validEventDetail(event, detail, ctx)
  const count = intIn(raw.count, 1, 100, `${label} count`)
  return { kind: 'event', ref: raw.ref, count }
}

function parseStart(raw, label, questIds, storyIds) {
  if (!isObj(raw)) bad(`${label} start`)
  const kind = raw.kind
  if (kind === 'always') {
    exactKeys(raw, ['kind'], label)
    return { kind: 'always' }
  }
  if (kind === 'quest_complete') {
    exactKeys(raw, ['kind', 'quest'], label)
    if (!questIds.has(raw.quest)) bad(`${label} start quest`)
    return { kind, quest: raw.quest }
  }
  if (kind === 'any_quest') {
    exactKeys(raw, ['kind', 'quests'], label)
    const arr = arrayIn(raw.quests, 1, 4, `${label} start quests`)
    const out = []
    for (const q of arr) {
      if (!questIds.has(q)) bad(`${label} start quest`)
      if (out.includes(q)) bad(`${label} duplicate start quest`)
      out.push(q)
    }
    return { kind, quests: out }
  }
  if (kind === 'story') {
    exactKeys(raw, ['kind', 'story'], label)
    if (!storyIds.includes(raw.story)) bad(`${label} start story`)
    return { kind, story: raw.story }
  }
  bad(`${label} start kind`)
}

function kahnCheckQuests(quests, prerequisites) {
  const indeg = new Map()
  const adj = new Map()
  for (const q of quests) {
    indeg.set(q, 0)
    adj.set(q, [])
  }
  for (const q of quests) {
    for (const p of prerequisites[q]) {
      adj.get(p).push(q)
      indeg.set(q, indeg.get(q) + 1)
    }
  }
  const ready = [...indeg.entries()].filter(([, d]) => d === 0).map(([id]) => id).sort()
  const visited = []
  while (ready.length > 0) {
    const id = ready.shift()
    visited.push(id)
    for (const next of adj.get(id).sort()) {
      indeg.set(next, indeg.get(next) - 1)
      if (indeg.get(next) === 0) {
        let i = 0
        while (i < ready.length && ready[i] < next) i++
        ready.splice(i, 0, next)
      }
    }
  }
  if (visited.length !== quests.length) fail('QUEST_CYCLE', 'quest prerequisites contain a cycle')
  return visited
}

export function validateContent(input) {
  let raw = input
  if (typeof input === 'string') {
    if (Buffer.byteLength(input, 'utf8') > MAX_CONTENT_BYTES) bad('content too large')
    try {
      raw = JSON.parse(input)
    } catch {
      bad('invalid json')
    }
  }
  exactKeys(raw, [
    'schema', 'content_version', 'limits', 'xp_rules', 'unlocks', 'landmarks',
    'expeditions', 'caps', 'season', 'projects', 'rewards', 'quests', 'migrations',
  ], 'registry')
  if (raw.schema !== CONTENT_SCHEMA) bad('schema')
  matchPattern(raw.content_version, CONTENT_VERSION_RE, 'content_version')

  exactKeys(raw.limits, [
    'max_level', 'max_text_chars', 'max_quests', 'max_steps', 'max_content_bytes',
  ], 'limits')
  if (raw.limits.max_level !== MAX_LEVEL ||
      raw.limits.max_text_chars !== MAX_TEXT_CHARS ||
      raw.limits.max_quests !== MAX_QUESTS ||
      raw.limits.max_steps !== MAX_STEPS ||
      raw.limits.max_content_bytes !== MAX_CONTENT_BYTES) {
    bad('limits must match engine bounds')
  }

  // xp rules
  const xpRules = []
  const ruleByEvent = new Map()
  for (const r of arrayIn(raw.xp_rules, 1, 16, 'xp_rules')) {
    exactKeys(r, ['id', 'event', 'amount', 'cap_scope', 'cap'], 'xp_rule')
    const id = matchPattern(r.id, ID_RE, 'xp_rule id')
    const event = matchPattern(r.event, EVENT_RE, 'xp_rule event')
    if (!ALL_EFFECT_TYPES.includes(event)) bad(`xp_rule event ${event}`)
    if (ruleByEvent.has(event)) bad(`duplicate xp_rule event ${event}`)
    const amount = intIn(r.amount, 1, 100, 'xp_rule amount')
    if (!CAP_SCOPES.includes(r.cap_scope)) bad('xp_rule cap_scope')
    const cap = intIn(r.cap, 0, 200, 'xp_rule cap')
    if (r.cap_scope === 'unique' && cap !== 0) bad('unique cap must be 0')
    if (r.cap_scope !== 'unique' && cap < 1) bad('capped rule needs cap >= 1')
    if (xpRules.some((x) => x.id === id)) bad('duplicate xp_rule')
    const rule = { id, event, amount, cap_scope: r.cap_scope, cap }
    xpRules.push(rule)
    ruleByEvent.set(event, rule)
  }
  for (const required of ['landmark_discover', 'building_complete', 'crop_cycle', 'project_stage']) {
    if (!ruleByEvent.has(required)) bad(`missing xp_rule ${required}`)
  }
  if (ruleByEvent.get('crop_cycle').cap_scope !== 'project') bad('crop_cycle cap must be per project')

  // unlocks: exactly one per level, no effect multipliers
  const unlocks = []
  const unlockIds = new Set()
  const unlockLevels = new Set()
  for (const u of arrayIn(raw.unlocks, MAX_LEVEL, MAX_LEVEL, 'unlocks')) {
    exactKeys(u, ['level', 'kind', 'id'], 'unlock')
    const level = intIn(u.level, 1, MAX_LEVEL, 'unlock level')
    if (!UNLOCK_KINDS.includes(u.kind)) bad('unlock kind')
    const id = matchPattern(u.id, ID_RE, 'unlock id')
    if (unlockIds.has(id) || unlockLevels.has(level)) bad('duplicate unlock')
    unlockIds.add(id)
    unlockLevels.add(level)
    unlocks.push({ level, kind: u.kind, id })
  }
  for (let l = 1; l <= MAX_LEVEL; l++) if (!unlockLevels.has(l)) bad('missing unlock tier')

  // landmarks
  const landmarks = []
  const landmarkIds = new Set()
  for (const l of arrayIn(raw.landmarks, 1, 100, 'landmarks')) {
    exactKeys(l, ['id', 'realm', 'name_key', 'name'], 'landmark')
    const id = matchPattern(l.id, ID_RE, 'landmark id')
    if (landmarkIds.has(id)) bad('duplicate landmark')
    landmarkIds.add(id)
    if (!['haven', 'ember'].includes(l.realm)) bad('landmark realm')
    matchPattern(l.name_key, KEY_RE, 'landmark name_key')
    asciiText(l.name, MAX_TEXT_CHARS, 'landmark name')
    landmarks.push({ id, realm: l.realm, name_key: l.name_key, name: l.name })
  }

  // expeditions
  const expeditions = []
  const expeditionIds = new Set()
  for (const e of arrayIn(raw.expeditions, 1, 12, 'expeditions')) {
    exactKeys(e, ['id', 'realm', 'site', 'story_id', 'repeatable'], 'expedition')
    const id = matchPattern(e.id, ID_RE, 'expedition id')
    if (expeditionIds.has(id)) bad('duplicate expedition')
    if (!['haven', 'ember'].includes(e.realm)) bad('expedition realm')
    matchPattern(e.site, ID_RE, 'expedition site')
    if (!STORY_IDS.includes(e.story_id)) bad('expedition story_id')
    if (e.repeatable !== true) bad('expedition must be repeatable')
    expeditionIds.add(id)
    expeditions.push({ id, realm: e.realm, site: e.site, story_id: e.story_id, repeatable: true })
  }

  // caps
  exactKeys(raw.caps, [
    'landmarks', 'building_types', 'crop_projects', 'crop_cycles_per_project',
    'coop_stages', 'quests', 'expedition_runs', 'story_grants',
  ], 'caps')
  const caps = {}
  for (const key of Object.keys(raw.caps)) caps[key] = intIn(raw.caps[key], 1, 1000, `caps.${key}`)
  if (caps.landmarks !== landmarks.length) bad('caps.landmarks mismatch')
  if (caps.building_types !== P08_BUILDINGS.length) bad('caps.building_types mismatch')
  if (caps.crop_cycles_per_project > ruleByEvent.get('crop_cycle').cap) {
    bad('crop cycles cap exceeds xp rule cap')
  }
  if (caps.quests !== MAX_QUESTS) bad('caps.quests mismatch')
  if (caps.story_grants > STORY_IDS.length) bad('caps.story_grants mismatch')

  // season manifest
  exactKeys(raw.season, [
    'id', 'objectives_required', 'objectives', 'open_transition', 'stewarded_transition',
  ], 'season')
  matchPattern(raw.season.id, ID_RE, 'season id')
  const objectivesRequired = intIn(raw.season.objectives_required, 1, 10, 'objectives_required')
  if (raw.season.open_transition !== 'explicit_objective_count') bad('open_transition')
  if (raw.season.stewarded_transition !== 'explicit_certified_epoch') bad('stewarded_transition')
  const objectives = []
  const objectiveIds = new Set()
  for (const o of arrayIn(raw.season.objectives, 1, 10, 'objectives')) {
    exactKeys(o, ['id', 'event', 'detail'], 'objective')
    const id = matchPattern(o.id, ID_RE, 'objective id')
    if (objectiveIds.has(id)) bad('duplicate objective')
    const event = matchPattern(o.event, EVENT_RE, 'objective event')
    if (!ALL_EFFECT_TYPES.includes(event)) bad('objective event')
    const detail = o.detail === '*' ? '*' : matchPattern(o.detail, DETAIL_RE, 'objective detail')
    objectiveIds.add(id)
    objectives.push({ id, event, detail })
  }
  if (objectivesRequired > objectives.length) bad('objectives_required too high')
  const season = {
    id: raw.season.id,
    objectives_required: objectivesRequired,
    objectives,
    open_transition: 'explicit_objective_count',
    stewarded_transition: 'explicit_certified_epoch',
  }

  // rewards
  const rewards = []
  const rewardIds = new Set()
  for (const r of arrayIn(raw.rewards, 1, 32, 'rewards')) {
    exactKeys(r, ['id', 'source', 'asset', 'amount'], 'reward')
    const id = matchPattern(r.id, REWARD_ID_RE, 'reward id')
    if (rewardIds.has(id)) bad('duplicate reward')
    if (!REWARD_SOURCES.includes(r.source)) bad('reward source')
    if (!P08_ASSETS.includes(r.asset)) bad('reward asset')
    const amount = intIn(r.amount, 1, 100, 'reward amount')
    rewardIds.add(id)
    rewards.push({ id, source: r.source, asset: r.asset, amount })
  }

  // quests first pass: ids/kinds/pre-reqs
  const questsRaw = arrayIn(raw.quests, MAX_QUESTS, MAX_QUESTS, 'quests')
  const questIds = new Set()
  for (const q of questsRaw) {
    exactKeys(q, [
      'id', 'kind', 'optional', 'ending', 'prerequisites', 'start', 'target',
      'progress_reducer', 'completion_receipt', 'localized', 'recovery', 'reward_id',
      'steps',
    ], 'quest')
    const id = matchPattern(q.id, QUEST_ID_RE, 'quest id')
    if (questIds.has(id)) bad('duplicate quest')
    questIds.add(id)
  }

  // projects first pass: ids/stages
  const projectsRaw = arrayIn(raw.projects, 3, 3, 'projects')
  const projectIds = new Set()
  const projectStages = new Set()
  const projectQuestIds = new Set()
  let coopStageCount = 0
  for (const p of projectsRaw) {
    exactKeys(p, ['id', 'quest_id', 'title_key', 'title', 'summary_key', 'summary', 'stages'], 'project')
    const id = matchPattern(p.id, PROJECT_ID_RE, 'project id')
    if (projectIds.has(id)) bad('duplicate project')
    projectIds.add(id)
    matchPattern(p.quest_id, QUEST_ID_RE, 'project quest_id')
    if (projectQuestIds.has(p.quest_id)) bad('duplicate project quest')
    projectQuestIds.add(p.quest_id)
    matchPattern(p.title_key, KEY_RE, 'project title_key')
    matchPattern(p.summary_key, KEY_RE, 'project summary_key')
    asciiText(p.title, MAX_TEXT_CHARS, 'project title')
    asciiText(p.summary, MAX_TEXT_CHARS, 'project summary')
    const stageIds = new Set()
    for (const s of arrayIn(p.stages, 1, 4, 'project stages')) {
      exactKeys(s, ['id', 'targets'], 'project stage')
      const sid = matchPattern(s.id, ID_RE, 'stage id')
      if (stageIds.has(sid)) bad('duplicate stage')
      stageIds.add(sid)
      projectStages.add(`${id}/${sid}`)
      const seenAssets = new Set()
      for (const t of arrayIn(s.targets, 1, 4, 'stage targets')) {
        exactKeys(t, ['asset', 'amount'], 'stage target')
        if (!P08_ASSETS.includes(t.asset)) bad('stage target asset')
        if (seenAssets.has(t.asset)) bad('duplicate stage target asset')
        seenAssets.add(t.asset)
        intIn(t.amount, 1, 999, 'stage target amount')
      }
      coopStageCount += 1
    }
  }
  if (coopStageCount !== caps.coop_stages) bad('caps.coop_stages mismatch')
  // first community project requires exactly 30 wood and 15 stone in stage 1
  const firstTargets = projectsRaw[0].stages[0].targets
    .map((t) => `${t.asset}:${t.amount}`).sort()
  if (JSON.stringify(firstTargets) !== JSON.stringify(['stone:15', 'wood:30'])) {
    bad('first community project must require 30 wood and 15 stone')
  }

  const ctx = {
    landmarks: landmarkIds,
    expeditions: expeditionIds,
    projectStages,
    projects: projectIds,
    quests: questIds,
    objectives: objectiveIds,
  }

  // quests full validation
  const quests = []
  const prerequisites = {}
  let firstSessionCount = 0
  let coopQuestCount = 0
  let endingCount = 0
  let peacefulCount = 0
  for (const q of questsRaw) {
    if (!QUEST_KINDS.includes(q.kind)) bad('quest kind')
    if (typeof q.optional !== 'boolean') bad('quest optional')
    if (typeof q.ending !== 'boolean') bad('quest ending')
    const prereqs = arrayIn(q.prerequisites, 0, 6, 'quest prerequisites')
    const seenPre = new Set()
    for (const p of prereqs) {
      if (!questIds.has(p) || p === q.id) bad('quest prerequisite')
      if (seenPre.has(p)) bad('duplicate quest prerequisite')
      seenPre.add(p)
    }
    prerequisites[q.id] = [...prereqs]
    const start = parseStart(q.start, q.id, questIds, STORY_IDS)
    const target = parseTarget(q.target, `${q.id} target`, ctx)
    if (!REDUCERS.includes(q.progress_reducer)) bad('quest progress_reducer')
    if (q.completion_receipt !== 'quest_complete') bad('quest completion_receipt')
    if (!ruleByEvent.has('quest_complete')) bad('quest_complete xp rule required')
    exactKeys(q.localized, ['title_key', 'summary_key', 'title', 'summary'], 'quest localized')
    matchPattern(q.localized.title_key, KEY_RE, 'title_key')
    matchPattern(q.localized.summary_key, KEY_RE, 'summary_key')
    if (q.localized.title_key !== `quest.${q.id}.title` ||
        q.localized.summary_key !== `quest.${q.id}.summary`) {
      bad('quest localized keys')
    }
    asciiText(q.localized.title, MAX_TEXT_CHARS, 'quest title')
    asciiText(q.localized.summary, MAX_TEXT_CHARS, 'quest summary')
    if (!RECOVERIES.includes(q.recovery)) bad('quest recovery')
    if (!rewardIds.has(q.reward_id)) bad('quest reward_id')

    const steps = []
    const stepIds = new Set()
    for (const st of arrayIn(q.steps, 1, MAX_STEPS, 'quest steps')) {
      exactKeys(st, ['id', 'target', 'progress_reducer', 'completion_receipt'], 'quest step')
      const sid = matchPattern(st.id, ID_RE, 'step id')
      if (stepIds.has(sid)) bad('duplicate step')
      stepIds.add(sid)
      const stTarget = parseTarget(st.target, `${q.id}/${sid} target`, ctx)
      if (!REDUCERS.includes(st.progress_reducer)) bad('step progress_reducer')
      const event = splitRef(stTarget.ref)[0]
      if (st.completion_receipt !== event) bad('step completion_receipt must match target event')
      steps.push({
        id: sid,
        target: stTarget,
        progress_reducer: st.progress_reducer,
        completion_receipt: st.completion_receipt,
      })
    }
    const lastStep = steps[steps.length - 1]
    if (q.progress_reducer !== lastStep.progress_reducer ||
        target.ref !== lastStep.target.ref ||
        target.count !== lastStep.target.count) {
      bad('quest target must match final step')
    }
    if (q.kind === 'first_session') {
      firstSessionCount += 1
      if (steps.length !== MAX_STEPS) bad('first_session quest must have 5 steps')
    }
    if (q.kind === 'coop') {
      coopQuestCount += 1
      if (!q.optional) bad('coop quests must be optional')
      if (!projectsRaw.some((p) => p.quest_id === q.id)) bad('coop quest needs a project')
    }
    if (q.ending) endingCount += 1
    if (q.kind === 'peaceful') peacefulCount += 1
    quests.push({
      id: q.id,
      kind: q.kind,
      optional: q.optional,
      ending: q.ending,
      prerequisites: [...prereqs],
      start,
      target,
      progress_reducer: q.progress_reducer,
      completion_receipt: q.completion_receipt,
      localized: { ...q.localized },
      recovery: q.recovery,
      reward_id: q.reward_id,
      steps,
    })
  }
  if (firstSessionCount !== 1) bad('exactly one first_session quest required')
  if (coopQuestCount !== 3) bad('exactly three coop quests required')
  if (endingCount !== 1) bad('exactly one restoration ending quest required')
  if (peacefulCount < 1) bad('peaceful route quest required')

  // every project quest must exist and be distinct
  for (const qid of projectQuestIds) {
    if (!questIds.has(qid)) bad('unknown project quest')
  }

  // acyclicity via Kahn's algorithm (reject cycle before publishing)
  kahnCheckQuests(quests.map((q) => q.id), prerequisites)

  // reachability: every quest can become active from an always-start root
  const edges = new Map()
  for (const q of quests) edges.set(q.id, new Set())
  for (const q of quests) {
    for (const p of q.prerequisites) edges.get(p).add(q.id)
    const start = q.start
    if (start.kind === 'quest_complete') edges.get(start.quest).add(q.id)
    if (start.kind === 'any_quest') for (const p of start.quests) edges.get(p).add(q.id)
  }
  const reachable = new Set(quests.filter((q) => q.start.kind === 'always').map((q) => q.id))
  const stack = [...reachable]
  while (stack.length) {
    const id = stack.pop()
    for (const next of edges.get(id)) {
      if (!reachable.has(next)) {
        reachable.add(next)
        stack.push(next)
      }
    }
  }
  if (reachable.size !== quests.length) bad('unreachable quest')
  // ending must be reachable without a co-op prerequisite chain (builder-only proof structure)
  const ending = quests.find((q) => q.ending)
  if (ending.prerequisites.some((p) => quests.find((q) => q.id === p).kind === 'coop')) {
    bad('ending must not require co-op')
  }
  const peaceful = quests.find((q) => q.kind === 'peaceful')
  if (peaceful.prerequisites.some((p) => quests.find((q) => q.id === p).kind === 'coop')) {
    bad('peaceful route must not require co-op')
  }

  // migrations
  const migrations = []
  const seenFrom = new Set()
  for (const m of arrayIn(raw.migrations, 0, 32, 'migrations')) {
    exactKeys(m, ['from', 'to'], 'migration')
    matchPattern(m.from, QUEST_ID_RE, 'migration from')
    matchPattern(m.to, QUEST_ID_RE, 'migration to')
    if (seenFrom.has(m.from)) bad('duplicate migration')
    if (!questIds.has(m.to)) bad('migration target unknown')
    seenFrom.add(m.from)
    migrations.push({ from: m.from, to: m.to })
  }

  // rebuild projects with validated targets
  const projects = []
  for (const p of projectsRaw) {
    projects.push({
      id: p.id,
      quest_id: p.quest_id,
      title_key: p.title_key,
      title: p.title,
      summary_key: p.summary_key,
      summary: p.summary,
      stages: p.stages.map((s) => ({
        id: s.id,
        targets: s.targets.map((t) => ({ asset: t.asset, amount: t.amount })),
      })),
    })
  }

  return {
    schema: CONTENT_SCHEMA,
    content_version: raw.content_version,
    limits: { ...raw.limits },
    xp_rules: xpRules,
    unlocks,
    landmarks,
    expeditions,
    caps,
    season,
    projects,
    rewards,
    quests,
    migrations,
  }
}

export function validateContentUpdate(previous, next) {
  const prev = validateContent(previous)
  const nextReg = validateContent(next)
  const nextQuestIds = new Set(nextReg.quests.map((q) => q.id))
  const migrations = new Map(nextReg.migrations.map((m) => [m.from, m.to]))
  const missing = []
  for (const q of prev.quests) {
    if (nextQuestIds.has(q.id)) continue
    if (migrations.has(q.id) && nextQuestIds.has(migrations.get(q.id))) continue
    missing.push(q.id)
  }
  if (missing.length > 0) fail('MISSING_QUEST_MIGRATION', missing.join(','))
  return { ok: true, migrations: nextReg.migrations }
}

// ---- receipts and state -------------------------------------------------

export function milestoneReceiptId(profileId, seasonId, actor, milestone, source) {
  return sha256(canonicalJson([
    'freeworld-progression-receipt', 1, profileId, seasonId, actor, milestone, source,
  ]))
}
export function rewardReceiptId(profileId, rewardId, actor) {
  return sha256(canonicalJson(['freeworld-progression-reward', 1, profileId, rewardId, actor]))
}
export function contributionReceiptId(profileId, seasonId, projectId, stageId, actor, asset, seq) {
  return sha256(canonicalJson([
    'freeworld-community-contribution', 1, profileId, seasonId, projectId, stageId, actor, asset, seq,
  ]))
}
export function stageCompletionReceiptId(profileId, seasonId, projectId, stageId) {
  return sha256(canonicalJson([
    'freeworld-community-stage', 1, profileId, seasonId, projectId, stageId,
  ]))
}

export function createProgression(registry, options = {}) {
  if (!isObj(registry) || registry.schema !== CONTENT_SCHEMA) bad('registry must be validated content')
  const profileId = options.profileId
  if (typeof profileId !== 'string' || !HEX64_RE.test(profileId)) fail('BAD_PROFILE')
  const mode = options.mode ?? { kind: 'open' }
  if (!isObj(mode) || !['open', 'stewarded'].includes(mode.kind)) fail('BAD_MODE')
  if (mode.kind === 'stewarded' && typeof mode.p05Enabled !== 'boolean') fail('BAD_MODE')
  const state = {
    version: PROGRESSION_FORMAT_VERSION,
    profileId,
    contentVersion: registry.content_version,
    mode: mode.kind === 'open' ? { kind: 'open' } : { kind: 'stewarded', p05Enabled: mode.p05Enabled },
    seasonIndex: 0,
    baseSeasonId: registry.season.id,
    seasonId: registry.season.id,
    seasonObjectives: [],
    archivedSeasons: [],
    players: {},
    usedReceipts: {},
    cropCycles: {},
    projects: {},
    contributions: [],
    rewardClaims: {},
    epoch: null,
  }
  for (const p of registry.projects) {
    const stages = {}
    for (const s of p.stages) {
      stages[s.id] = {
        accepted: {},
        receipts: [],
        completed: false,
        cancelled: false,
        completionReceiptId: null,
        contributors: [],
        nextSeq: 0,
        cancelledSeasonId: null,
      }
    }
    state.projects[p.id] = { stages }
  }
  return state
}

function ensurePlayerProgress(state, registry, actor) {
  if (!state.players[actor]) {
    const quests = {}
    for (const q of registry.quests) {
      const steps = {}
      for (const st of q.steps) {
        steps[st.id] = { progress: 0, details: [], done: false, receiptId: null }
      }
      quests[q.id] = {
        active: false, complete: false, completeSeasonId: null, receiptId: null, steps,
      }
    }
    state.players[actor] = { xp: 0, level: 1, stories: [], quests }
  }
  return state.players[actor]
}

export function getPlayerProgress(state, registry, actor) {
  if (typeof actor !== 'string' || !HEX64_RE.test(actor)) fail('BAD_ACTOR')
  return ensurePlayerProgress(state, registry, actor)
}

function awardXp(state, actor, amount) {
  const player = state.players[actor]
  if (!player) fail('BAD_ACTOR')
  if (!Number.isSafeInteger(amount) || amount < 0) fail('BAD_XP')
  if (!Number.isSafeInteger(player.xp) || player.xp < 0 || player.xp > MAX_XP) fail('BAD_XP')
  const sum = player.xp + amount
  if (!Number.isSafeInteger(sum)) fail('XP_OVERFLOW')
  player.xp = Math.min(MAX_XP, sum)
  player.level = levelForXp(player.xp)
}

function startSatisfied(state, actor, start) {
  const player = state.players[actor]
  if (!player) return false
  if (start.kind === 'always') return true
  if (start.kind === 'quest_complete') return player.quests[start.quest]?.complete === true
  if (start.kind === 'any_quest') {
    return start.quests.some((q) => player.quests[q]?.complete === true)
  }
  if (start.kind === 'story') return player.stories.includes(start.story)
  return false
}

function matchesTarget(target, event, detail) {
  const idx = target.ref.indexOf(':')
  const refEvent = target.ref.slice(0, idx)
  const refDetail = target.ref.slice(idx + 1)
  if (refEvent !== event) return false
  return refDetail === '*' || refDetail === detail
}

function findRule(registry, event) {
  return registry.xp_rules.find((r) => r.event === event) ?? null
}

function advanceQuests(state, registry, actor, event, detail) {
  const player = state.players[actor]
  for (const q of registry.quests) {
    const qs = player.quests[q.id]
    if (qs.complete) continue
    if (!startSatisfied(state, actor, q.start)) continue
    if (!qs.active) qs.active = true
    for (const st of q.steps) {
      const ss = qs.steps[st.id]
      if (ss.done) continue
      if (!matchesTarget(st.target, event, detail)) continue
      if (st.progress_reducer === 'distinct') {
        if (!ss.details.includes(detail)) ss.details.push(detail)
        ss.details.sort()
        ss.progress = ss.details.length
      } else {
        ss.progress = Math.min(st.target.count, ss.progress + 1)
      }
      if (ss.progress >= st.target.count) {
        ss.done = true
        const rid = milestoneReceiptId(
          state.profileId, state.seasonId, actor,
          `quest_step:${q.id}:${st.id}`, `step:${q.id}:${st.id}`,
        )
        if (!state.usedReceipts[rid]) {
          state.usedReceipts[rid] = {
            type: 'quest_step', actor, detail: `${q.id}:${st.id}`,
            sourceId: `step:${q.id}:${st.id}`, seasonId: state.seasonId, xp: 0,
          }
        }
        ss.receiptId = rid
      }
    }
    if (q.steps.every((st) => qs.steps[st.id].done)) {
      qs.complete = true
      qs.completeSeasonId = state.seasonId
      qs.receiptId = milestoneReceiptId(
        state.profileId, state.seasonId, actor, `quest_complete:${q.id}`, `quest:${q.id}`,
      )
      processEffect(state, registry, {
        type: 'quest_complete', actor, detail: q.id, sourceId: `quest:${q.id}`,
        commandStatus: 'applied',
      }, true)
    }
  }
}

function receiptDescriptor(type, detail, sourceId) {
  if (type === 'landmark_discover' || type === 'building_complete' ||
      type === 'story_grant' || type === 'project_stage' || type === 'quest_complete' ||
      type === 'season_objective' || type === 'community_contribute') {
    // One claim per (season, actor, milestone, source=detail/stage/entity).
    if (type === 'community_contribute') return [`${type}`, sourceId]
    return [type, detail]
  }
  if (type === 'crop_cycle') return [`crop_cycle:${detail}`, sourceId]
  if (type === 'expedition_complete') return ['expedition_complete', `${detail}:${sourceId}`]
  return [type, `${detail}:${sourceId}`]
}

function processEffect(state, registry, effect, internal) {
  if (!isObj(effect)) fail('BAD_EFFECT')
  exactKeys(effect, ['type', 'actor', 'detail', 'sourceId', 'commandStatus'], 'effect', 'BAD_EFFECT')
  const { type, actor, detail, sourceId, commandStatus } = effect
  if (typeof type !== 'string' || !ALL_EFFECT_TYPES.includes(type)) fail('BAD_EFFECT', 'type')
  if (!internal && !EXTERNAL_EFFECT_TYPES.includes(type)) fail('BAD_EFFECT', 'internal type')
  if (typeof actor !== 'string' || !HEX64_RE.test(actor)) fail('BAD_ACTOR')
  if (typeof detail !== 'string' || !DETAIL_RE.test(detail)) fail('BAD_EFFECT', 'detail')
  if (typeof sourceId !== 'string' || !SOURCE_ID_RE.test(sourceId)) fail('BAD_EFFECT', 'sourceId')
  if (typeof commandStatus !== 'string') fail('BAD_EFFECT', 'commandStatus')
  ensurePlayerProgress(state, registry, actor)
  if (commandStatus !== 'applied') {
    return {
      accepted: false, duplicate: false, code: 'EFFECT_NOT_APPLIED', grantedXp: 0,
      directXp: 0, capped: false, level: state.players[actor].level,
    }
  }
  if (!internal) {
    if ((type === 'landmark_discover' && !registry.landmarks.some((l) => l.id === detail)) ||
        (type === 'building_complete' && !P08_BUILDINGS.includes(detail)) ||
        (type === 'gather' && !P08_ASSETS.includes(detail)) ||
        (type === 'craft' && !P08_RECIPES.includes(detail)) ||
        (type === 'story_grant' && !STORY_IDS.includes(detail)) ||
        (type === 'expedition_complete' && !registry.expeditions.some((e) => e.id === detail)) ||
        (type === 'crop_cycle' && !ID_RE.test(detail))) {
      fail('BAD_EFFECT', 'unknown detail')
    }
  }
  const player = state.players[actor]
  const [milestone, receiptSource] = receiptDescriptor(type, detail, sourceId)
  const receiptId = milestoneReceiptId(
    state.profileId, state.seasonId, actor, milestone, receiptSource,
  )
  if (state.usedReceipts[receiptId]) {
    return {
      accepted: false, duplicate: true, receiptId, code: 'RECEIPT_REUSED',
      grantedXp: 0, directXp: 0, capped: false, level: player.level,
    }
  }
  const xpBefore = player.xp
  const levelBefore = player.level
  const rule = findRule(registry, type)
  let directXp = 0
  let capped = false
  if (rule) {
    if (rule.cap_scope === 'project') {
      const key = `${state.seasonId}|${actor}|${detail}`
      const used = state.cropCycles[key] || 0
      if (used >= rule.cap) capped = true
      else {
        state.cropCycles[key] = used + 1
        directXp = rule.amount
      }
    } else {
      directXp = rule.amount
    }
  }
  state.usedReceipts[receiptId] = {
    type, actor, detail, sourceId, seasonId: state.seasonId, xp: directXp, capped,
  }
  if (directXp > 0) awardXp(state, actor, directXp)

  if (type === 'story_grant' && !player.stories.includes(detail)) {
    player.stories.push(detail)
    player.stories.sort()
  }

  // season objectives (unique per season, advance season progress)
  for (const obj of registry.season.objectives) {
    if (state.seasonObjectives.includes(obj.id)) continue
    if (obj.event !== type) continue
    if (obj.detail !== '*' && obj.detail !== detail) continue
    state.seasonObjectives.push(obj.id)
    state.seasonObjectives.sort()
    const objRule = findRule(registry, 'season_objective')
    if (objRule) {
      const rid = milestoneReceiptId(
        state.profileId, state.seasonId, actor, `season_objective:${obj.id}`, obj.id,
      )
      if (!state.usedReceipts[rid]) {
        state.usedReceipts[rid] = {
          type: 'season_objective', actor, detail: obj.id, sourceId: obj.id,
          seasonId: state.seasonId, xp: objRule.amount, capped: false,
        }
        awardXp(state, actor, objRule.amount)
      }
    }
  }

  advanceQuests(state, registry, actor, type, detail)
  return {
    accepted: true,
    duplicate: false,
    receiptId,
    directXp,
    capped,
    grantedXp: player.xp - xpBefore,
    levelBefore,
    level: player.level,
    levelUp: player.level > levelBefore,
  }
}

export function applyEffect(state, registry, effect) {
  return processEffect(state, registry, effect, false)
}

// P10 integration: accepts journalEntry(enc, registry) from src/encounters.
// Either a peaceful resolution or a combat victory grants the same story access.
export function applyEncounterOutcome(state, registry, actor, journal) {
  if (!isObj(journal)) fail('BAD_JOURNAL')
  if (typeof journal.storyId !== 'string' || !STORY_IDS.includes(journal.storyId)) {
    fail('BAD_JOURNAL', 'storyId')
  }
  if (typeof journal.peaceful !== 'boolean' || typeof journal.won !== 'boolean') {
    fail('BAD_JOURNAL', 'flags')
  }
  if (!journal.peaceful && !journal.won) {
    return {
      accepted: false, duplicate: false, code: 'NO_STORY_ACCESS', grantedXp: 0,
      level: getPlayerProgress(state, registry, actor).level,
    }
  }
  const sourceId = typeof journal.encounterId === 'string' && HEX64_RE.test(journal.encounterId)
    ? journal.encounterId
    : journal.storyId
  return applyEffect(state, registry, {
    type: 'story_grant', actor, detail: journal.storyId, sourceId, commandStatus: 'applied',
  })
}

// ---- community projects -------------------------------------------------

function projectStage(state, registry, projectId, stageId) {
  const def = registry.projects.find((p) => p.id === projectId)
  if (!def) fail('UNKNOWN_PROJECT')
  const stageDef = def.stages.find((s) => s.id === stageId)
  if (!stageDef) fail('UNKNOWN_STAGE')
  const st = state.projects[projectId]?.stages?.[stageId]
  if (!st) fail('UNKNOWN_STAGE')
  return { def, stageDef, st }
}

export function projectAccount(projectId, stageId) {
  return `project:${projectId}:${stageId}`
}

function completeProjectStage(state, registry, economy, projectId, stageId, group, stageDef, st) {
  if (st.completed) return
  const account = projectAccount(projectId, stageId)
  for (const t of stageDef.targets) {
    if ((st.accepted[t.asset] || 0) !== t.amount) fail('STAGE_INCOMPLETE')
    burnCommunity(economy, group, account, t.asset, t.amount)
  }
  st.completed = true
  const receiptId = stageCompletionReceiptId(state.profileId, state.seasonId, projectId, stageId)
  st.completionReceiptId = receiptId
  const contributors = [...new Set(st.receipts.map((r) => r.actor))].sort()
  st.contributors = contributors
  for (const actor of contributors) {
    processEffect(state, registry, {
      type: 'project_stage', actor, detail: `${projectId}/${stageId}`,
      sourceId: receiptId, commandStatus: 'applied',
    }, true)
  }
}

export function contributeProject(state, registry, economy, projectId, stageId, contributions, options = {}) {
  const { stageDef, st } = projectStage(state, registry, projectId, stageId)
  if (st.cancelled) fail('STAGE_CANCELLED')
  if (st.completed) {
    return {
      projectId, stageId, accepted: [], debited: {}, stageCompleted: false,
      alreadyComplete: true, completionReceiptId: st.completionReceiptId,
      contributors: [...st.contributors],
    }
  }
  if (!Array.isArray(contributions)) fail('BAD_CONTRIBUTION')
  const targets = new Map(stageDef.targets.map((t) => [t.asset, t.amount]))
  const ordered = contributions.map((c, index) => ({ c, index })).sort((a, b) => {
    const ka = `${a.c.actor}|${a.c.asset}|${String(a.index).padStart(8, '0')}`
    const kb = `${b.c.actor}|${b.c.asset}|${String(b.index).padStart(8, '0')}`
    return ka < kb ? -1 : ka > kb ? 1 : 0
  })
  const acceptedOut = []
  const debited = {}
  let group = options.group ?? null
  const account = projectAccount(projectId, stageId)
  for (const { c } of ordered) {
    if (!isObj(c)) fail('BAD_CONTRIBUTION')
    exactKeys(c, ['actor', 'asset', 'requested'], 'contribution', 'BAD_CONTRIBUTION')
    if (typeof c.actor !== 'string' || !HEX64_RE.test(c.actor)) fail('BAD_ACTOR')
    if (typeof c.asset !== 'string' || !P08_ASSETS.includes(c.asset)) fail('UNKNOWN_TARGET_ITEM')
    if (!targets.has(c.asset)) fail('UNKNOWN_TARGET_ITEM')
    if (!Number.isSafeInteger(c.requested) || c.requested <= 0) fail('BAD_CONTRIBUTION', 'requested')
    const actorGroup = activeGroup(economy, c.actor)
    if (group === null) group = actorGroup
    if (actorGroup !== group) fail('WRONG_GROUP')
    st.group = group
    const remaining = targets.get(c.asset) - (st.accepted[c.asset] || 0)
    if (remaining <= 0) continue
    const available = accountBalance(economy, group, ACCOUNT.player(c.actor), c.asset)
    const accepted = Math.min(c.requested, available, remaining)
    if (accepted <= 0) continue
    contributeCommunity(economy, c.actor, account, c.asset, accepted)
    st.accepted[c.asset] = (st.accepted[c.asset] || 0) + accepted
    debited[c.asset] = (debited[c.asset] || 0) + accepted
    const seq = st.nextSeq
    st.nextSeq += 1
    const receiptId = contributionReceiptId(
      state.profileId, state.seasonId, projectId, stageId, c.actor, c.asset, seq,
    )
    const receipt = {
      receiptId, projectId, stageId, actor: c.actor, asset: c.asset,
      requested: c.requested, accepted, seasonId: state.seasonId, group,
      status: 'active', refunded: false, seq,
    }
    st.receipts.push(receipt)
    state.contributions.push(structuredClone(receipt))
    acceptedOut.push({
      actor: c.actor, asset: c.asset, requested: c.requested, accepted, receiptId,
    })
    processEffect(state, registry, {
      type: 'community_contribute', actor: c.actor, detail: projectId,
      sourceId: receiptId, commandStatus: 'applied',
    }, true)
    if (stageDef.targets.every((t) => (st.accepted[t.asset] || 0) === t.amount)) {
      completeProjectStage(state, registry, economy, projectId, stageId, group, stageDef, st)
    }
  }
  // If all targets were already met on entry (e.g., restored state), complete once.
  if (!st.completed && !st.cancelled &&
      stageDef.targets.every((t) => (st.accepted[t.asset] || 0) === t.amount)) {
    if (group === null) group = st.group ?? st.receipts[0]?.group ?? 'atlas-core'
    completeProjectStage(state, registry, economy, projectId, stageId, group, stageDef, st)
  }
  return {
    projectId,
    stageId,
    accepted: acceptedOut,
    debited,
    stageCompleted: st.completed,
    alreadyComplete: false,
    completionReceiptId: st.completionReceiptId,
    contributors: [...st.contributors],
  }
}

export function cancelProjectStage(state, registry, economy, projectId, stageId) {
  const { st } = projectStage(state, registry, projectId, stageId)
  if (st.completed) fail('STAGE_COMPLETE')
  if (st.cancelled) {
    return {
      projectId, stageId, duplicate: true, cancelled: true, refunded: [],
      refundedCount: 0, cancelledSeasonId: st.cancelledSeasonId,
    }
  }
  const account = projectAccount(projectId, stageId)
  const refunded = []
  for (const rec of st.receipts) {
    if (rec.status !== 'active') continue
    postBatch(economy, rec.group, [{
      category: 'cancellation',
      postings: [
        { account: ACCOUNT.project(account), asset: rec.asset, delta: -rec.accepted },
        { account: ACCOUNT.player(rec.actor), asset: rec.asset, delta: rec.accepted },
      ],
    }])
    rec.status = 'refunded'
    rec.refunded = true
    const memorial = state.contributions.find((r) => r.receiptId === rec.receiptId)
    if (memorial) {
      memorial.status = 'refunded'
      memorial.refunded = true
    }
    refunded.push({
      receiptId: rec.receiptId, actor: rec.actor, asset: rec.asset,
      amount: rec.accepted, seasonId: rec.seasonId,
    })
  }
  st.cancelled = true
  st.cancelledSeasonId = state.seasonId
  return {
    projectId, stageId, duplicate: false, cancelled: true, refunded,
    refundedCount: refunded.length, cancelledSeasonId: st.cancelledSeasonId,
  }
}

// Contribution visibility is independent of current membership: departed
// members keep their memorial records and receipts.
export function contributionMemorial(state, options = {}) {
  let rows = state.contributions
  if (options.projectId) rows = rows.filter((r) => r.projectId === options.projectId)
  if (options.stageId) rows = rows.filter((r) => r.stageId === options.stageId)
  if (options.seasonId) rows = rows.filter((r) => r.seasonId === options.seasonId)
  return rows.map((r) => structuredClone(r)).sort((a, b) => {
    const ka = `${a.seasonId}|${a.projectId}|${a.stageId}|${String(a.seq).padStart(8, '0')}`
    const kb = `${b.seasonId}|${b.projectId}|${b.stageId}|${String(b.seq).padStart(8, '0')}`
    return ka < kb ? -1 : ka > kb ? 1 : 0
  })
}

// ---- seasons ------------------------------------------------------------

export function advanceSeason(state, registry, options = {}) {
  const mode = options.mode ?? state.mode
  if (!isObj(mode) || !['open', 'stewarded'].includes(mode.kind)) fail('BAD_MODE')
  const trigger = options.trigger
  if (!isObj(trigger)) fail('BAD_TRIGGER')
  if (mode.kind === 'open') {
    exactKeys(trigger, ['kind'], 'trigger', 'BAD_TRIGGER')
    if (trigger.kind !== 'explicit') fail('BAD_TRIGGER')
    if (state.seasonObjectives.length < registry.season.objectives_required) {
      fail('OBJECTIVES_INCOMPLETE')
    }
  } else {
    if (mode.p05Enabled !== true) fail('STEWARDED_UNSUPPORTED')
    exactKeys(trigger, ['kind', 'tick'], 'trigger', 'BAD_TRIGGER')
    if (trigger.kind !== 'certified_epoch') fail('BAD_TRIGGER')
    if (!options.economy) fail('BAD_TRIGGER', 'economy required for certified epoch')
    const tick = trigger.tick
    if (!isObj(tick)) fail('BAD_TRIGGER', 'tick')
    exactKeys(tick, ['operator', 'index', 'signature'], 'tick', 'BAD_TRIGGER')
    const index = verifyOperatorTick(options.economy, tick)
    if (state.epoch !== null && index <= state.epoch) fail('STALE_EPOCH')
    state.epoch = index
  }
  const playerLevels = {}
  for (const [actor, p] of Object.entries(state.players)) {
    playerLevels[actor] = { xp: p.xp, level: p.level }
  }
  const archived = {
    seasonId: state.seasonId,
    seasonIndex: state.seasonIndex,
    objectives: [...state.seasonObjectives].sort(),
    objectiveCount: state.seasonObjectives.length,
    players: playerLevels,
    contributionCount: state.contributions.filter((r) => r.seasonId === state.seasonId).length,
    cropCycleCount: Object.entries(state.cropCycles)
      .filter(([k]) => k.startsWith(`${state.seasonId}|`))
      .reduce((sum, [, v]) => sum + v, 0),
  }
  state.archivedSeasons.push(archived)
  const previousSeasonId = state.seasonId
  state.seasonIndex += 1
  state.seasonId = `${state.baseSeasonId}.s${state.seasonIndex}`
  state.seasonObjectives = []
  state.cropCycles = {}
  return {
    advanced: true,
    previousSeasonId,
    seasonId: state.seasonId,
    seasonIndex: state.seasonIndex,
    archived: structuredClone(archived),
  }
}

// ---- reward routing through P08 typed receipts --------------------------

export function rewardReceiptFor(state, registry, { rewardId, actor, group, realm }) {
  const reward = registry.rewards.find((r) => r.id === rewardId)
  if (!reward) fail('UNKNOWN_REWARD')
  if (typeof actor !== 'string' || !HEX64_RE.test(actor)) fail('BAD_ACTOR')
  if (typeof group !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(group)) fail('BAD_GROUP')
  if (typeof realm !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(realm)) fail('BAD_REALM')
  return {
    source: reward.source,
    receiptId: rewardReceiptId(state.profileId, rewardId, actor),
    group,
    realm,
    actor,
    asset: reward.asset,
    amount: reward.amount,
  }
}

export function claimReward(state, registry, economy, rewardId, receipt) {
  const reward = registry.rewards.find((r) => r.id === rewardId)
  if (!reward) fail('UNKNOWN_REWARD')
  if (!isObj(receipt)) fail('BAD_RECEIPT')
  const expectedKeys = [
    'source', 'receiptId', 'group', 'realm', 'actor', 'asset', 'amount', 'issuer', 'signature',
  ]
  exactKeys(receipt, expectedKeys, 'receipt', 'BAD_RECEIPT')
  if (receipt.source !== reward.source || receipt.asset !== reward.asset ||
      receipt.amount !== reward.amount) {
    fail('REWARD_MISMATCH')
  }
  if (typeof receipt.actor !== 'string' || !HEX64_RE.test(receipt.actor)) fail('BAD_ACTOR')
  const expectedId = rewardReceiptId(state.profileId, rewardId, receipt.actor)
  if (receipt.receiptId !== expectedId) fail('REWARD_MISMATCH', 'receiptId')
  const key = `${rewardId}|${receipt.actor}`
  if (state.rewardClaims[key]) fail('REWARD_ALREADY_CLAIMED')
  const grant = grantSourceReward(economy, receipt)
  state.rewardClaims[key] = {
    receiptId: receipt.receiptId, rewardId, actor: receipt.actor,
    seasonId: state.seasonId, group: receipt.group,
  }
  return { duplicate: false, grant }
}

// ---- content update migration ------------------------------------------

export function migrateProgressionState(state, previous, next) {
  const prev = validateContent(previous)
  const nextReg = validateContent(next)
  validateContentUpdate(prev, nextReg)
  const nextIds = new Set(nextReg.quests.map((q) => q.id))
  const map = new Map(nextReg.migrations.map((m) => [m.from, m.to]))
  for (const p of Object.values(state.players)) {
    const quests = {}
    for (const [id, value] of Object.entries(p.quests)) {
      if (nextIds.has(id)) {
        quests[id] = value
      } else if (map.has(id) && nextIds.has(map.get(id))) {
        if (value.complete || value.active) quests[map.get(id)] = value
      } else if (value.complete || value.active) {
        fail('MISSING_QUEST_MIGRATION', id)
      }
    }
    for (const q of nextReg.quests) {
      if (!quests[q.id]) {
        const steps = {}
        for (const st of q.steps) {
          steps[st.id] = { progress: 0, details: [], done: false, receiptId: null }
        }
        quests[q.id] = {
          active: false, complete: false, completeSeasonId: null, receiptId: null, steps,
        }
      }
    }
    p.quests = quests
  }
  state.contentVersion = nextReg.content_version
  return state
}

// ---- snapshot hooks for P09 --------------------------------------------

export function progressionSnapshotFields() {
  return [...PROGRESSION_STATE_FIELDS]
}

export function snapshotProgression(state) {
  const out = {}
  for (const field of PROGRESSION_STATE_FIELDS) out[field] = clone(state[field])
  return out
}

export function restoreProgression(data) {
  if (!isObj(data)) fail('BAD_SNAPSHOT')
  exactKeys(data, PROGRESSION_STATE_FIELDS, 'snapshot', 'BAD_SNAPSHOT')
  if (data.version !== PROGRESSION_FORMAT_VERSION) fail('BAD_SNAPSHOT', 'version')
  if (!isObj(data.players)) fail('BAD_SNAPSHOT', 'players')
  for (const [actor, p] of Object.entries(data.players)) {
    if (!HEX64_RE.test(actor) || !isObj(p)) fail('BAD_SNAPSHOT', 'player')
    if (!Number.isSafeInteger(p.xp) || p.xp < 0 || p.xp > MAX_XP) fail('BAD_SNAPSHOT', 'xp')
    if (p.level !== levelForXp(p.xp)) fail('BAD_SNAPSHOT', 'level')
  }
  const restored = clone(data)
  restored.seasonObjectives = [...restored.seasonObjectives].sort()
  for (const p of Object.values(restored.players)) {
    if (Array.isArray(p.stories)) p.stories = [...p.stories].sort()
  }
  return restored
}

export function unlockedFor(state, registry, actor) {
  const level = state.players[actor]?.level ?? 1
  return registry.unlocks
    .filter((u) => u.level <= level)
    .map((u) => ({ ...u }))
    .sort((a, b) => a.level - b.level)
}

// ---- spreadsheet-free balance simulation --------------------------------

export function simulateBalance(registry) {
  const eventAmount = (event) => findRule(registry, event)?.amount ?? 0
  const caps = registry.caps
  const objectiveAmount = eventAmount('season_objective') * registry.season.objectives_required
  const oneTimeQuestXp = registry.quests.length * eventAmount('quest_complete')
  const paths = {
    explorer: caps.landmarks * eventAmount('landmark_discover') +
      caps.expedition_runs * eventAmount('expedition_complete') +
      caps.story_grants * eventAmount('story_grant'),
    builder: caps.building_types * eventAmount('building_complete') +
      caps.coop_stages * eventAmount('project_stage'),
    cultivator: caps.crop_projects * caps.crop_cycles_per_project * eventAmount('crop_cycle'),
  }
  const thresholds = []
  for (let l = 2; l <= MAX_LEVEL; l++) thresholds.push(totalXpForLevel(l))
  const results = []
  for (const [path, perSeason] of Object.entries(paths)) {
    let xp = 0
    const seasons = []
    let season = 0
    let firstLevel10 = null
    while (season < 12) {
      season += 1
      const gain = perSeason + objectiveAmount + (season === 1 ? oneTimeQuestXp : 0)
      xp = Math.min(MAX_XP, xp + gain)
      const level = levelForXp(xp)
      seasons.push({ season, xpGained: gain, xp, level })
      if (level === MAX_LEVEL && firstLevel10 === null) firstLevel10 = season
      if (level === MAX_LEVEL) break
    }
    const reached = thresholds.every((t) => xp >= t)
    results.push({
      path,
      xpPerSeason: perSeason + objectiveAmount,
      oneTimeQuestXp,
      seasons,
      seasonsToLevel10: firstLevel10,
      meetsAllThresholds: reached && firstLevel10 !== null,
      cappedSeasonXp: perSeason + objectiveAmount,
    })
  }
  return {
    schema: 'freeworld.progression.balance.v1',
    contentVersion: registry.content_version,
    maxXp: MAX_XP,
    thresholds,
    objectiveXpPerSeason: objectiveAmount,
    oneTimeQuestXp,
    paths: results,
  }
}

export function validateBalance(registry) {
  const sim = simulateBalance(registry)
  return {
    ...sim,
    allPathsMeetThresholds: sim.paths.every((p) => p.meetsAllThresholds),
  }
}

