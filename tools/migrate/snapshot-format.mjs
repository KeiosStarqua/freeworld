// P09 SnapshotV2 format, archive container, Open checkpoint rules and Stewarded
// certified bundles. This is the runnable JS mirror; Rust authority lives in
// contracts/legacy-world/src/v2/snapshot.rs (uncompiled in this environment).
// Additive snapshot schema revision: freeworld.snapshot.p09.v1. Protocol fixture
// version 1 and protocols/world/v2/specification.md are not reinterpreted.
import zlib from 'node:zlib'
import fs from 'node:fs'
import {
  P09Error, canonicalJson, fail, isHex64, isHex128, sha256Hex, sha256Bytes,
  validateProfile, profileIdOf, intentDomain, verifyEd25519, RULES_VERSION,
  TERRAIN_VERSION,
} from './canonical.mjs'

export const SNAPSHOT_SCHEMA = 'freeworld.snapshot.v2'
export const SNAPSHOT_FORMAT_VERSION = 1
export const SNAPSHOT_REVISION = 'freeworld.snapshot.p09.v1'
export const REDUCER_ID = RULES_VERSION
export const PROTOCOL_FIXTURE_VERSION = 1
export const TERRAIN_VERSION_VALUE = TERRAIN_VERSION
export const STEWARDED_SUFFIX_LIMIT = 256

export const ARCHIVE_MAGIC = Buffer.from('FWSNAP2\0', 'ascii')
export const ARCHIVE_CONTAINER_VERSION = 1
export const COMPRESSION_NONE = 0
export const COMPRESSION_GZIP = 1
export const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024
export const MAX_DECODED_BYTES = 8 * 1024 * 1024
export const MAX_HEADER_BYTES = 64 * 1024
export const MAX_SECTION_BYTES = 2 * 1024 * 1024
export const MAX_SECTIONS = 64
export const CONTAINER_HEADER_BYTES = 52
export const OPEN_UNLIMITED_HISTORY_SUPPORTED = false

export const CORE_SECTION_IDS = Object.freeze([
  'actor_sequence_heads',
  'anchor_revisions',
  'buildings',
  'closed_orders',
  'combat_turns',
  'crops_cleared_generations',
  'custom_definitions',
  'economy_tombstones',
  'game_projection',
  'inventory_groups',
  'land',
  'moderation_policy',
  'open_escrow',
  'ordered_records',
  'progression',
  'project_receipts',
  'unresolved_dependencies',
])

// Reserved extension hooks for P10 (encounters/combat) and P11 (progression/
// seasons/community goals). Owners register additional `ext.<owner>.<name>`
// sections; re-run P09 snapshot/migration acceptance after P10/P11 land.
export const EXTENSION_HOOKS = Object.freeze({
  p10: ['ext.p10.encounters', 'ext.p10.combat_turns'],
  p11: ['ext.p11.progression', 'ext.p11.season_receipts'],
})
export const EXTENSION_SECTION_RE = /^ext\.[a-z0-9][a-z0-9_-]{0,23}\.[a-z0-9][a-z0-9_-]{0,31}$/

// P10/P11 extension payloads pinned by P09 after the roadmap re-run. Canonical
// extension fields use snake_case (matching Rust serde/field constants); JS
// camelCase snapshots are converted with toCanonicalSnake before encoding.
export const P10_EXTENSION_SECTION = 'ext.p10.encounters'
export const P10_EXTENSION_SCHEMA = 'freeworld.snapshot.p10.encounters.v1'
export const P10_ENCOUNTER_STATE_FIELDS = Object.freeze([
  'id', 'profile_id', 'seed', 'realm', 'site', 'generation', 'content_version',
  'encounter_def', 'phase', 'turn', 'enemy_stage', 'enemy_hp', 'enemy_armor',
  'telegraph', 'members', 'continue_required', 'continue_votes', 'story_granted',
  'won', 'peaceful', 'last_resolved', 'closed_reason', 'deadline_tick',
  'deadline_guards', 'peaceful_steps', 'manifest',
])
export const P11_EXTENSION_SECTION = 'ext.p11.progression'
export const P11_EXTENSION_SCHEMA = 'freeworld.snapshot.p11.progression.v1'
export const P11_PROGRESSION_STATE_FIELDS = Object.freeze([
  'version', 'profile_id', 'content_version', 'mode', 'season_index',
  'base_season_id', 'season_id', 'season_objectives', 'archived_seasons',
  'players', 'used_receipts', 'crop_cycles', 'projects', 'contributions',
  'reward_claims', 'epoch',
])
export const EXTENSION_PAYLOAD_SCHEMAS = Object.freeze({
  [P10_EXTENSION_SECTION]: P10_EXTENSION_SCHEMA,
  [P11_EXTENSION_SECTION]: P11_EXTENSION_SCHEMA,
})

function snakeKey(key) {
  if (!/[A-Z]/.test(key)) return key
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
}

export function toCanonicalSnake(value) {
  if (Array.isArray(value)) return value.map(toCanonicalSnake)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, entry] of Object.entries(value)) {
      const snake = snakeKey(key)
      if (Object.hasOwn(out, snake)) fail('BAD_EXTENSION_PAYLOAD', `duplicate field ${snake}`)
      out[snake] = toCanonicalSnake(entry)
    }
    return out
  }
  return value
}

function requireExactObjectFields(value, fields, code, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(code, `${label} must be object`)
  const keys = Object.keys(value)
  for (const field of fields) {
    if (!Object.hasOwn(value, field)) fail(code, `${label} missing ${field}`)
  }
  for (const key of keys) {
    if (!fields.includes(key)) fail(code, `${label} unknown field ${key}`)
  }
}

export function validateP10EncounterSection(section) {
  if (!section || typeof section !== 'object' || Array.isArray(section)) {
    fail('BAD_EXTENSION_PAYLOAD', 'p10 section must be object')
  }
  const allowed = ['schema', 'provider', 'fields', 'encounters', 'active_by_actor']
  for (const key of Object.keys(section)) {
    if (!allowed.includes(key)) fail('BAD_EXTENSION_PAYLOAD', `p10 unknown key ${key}`)
  }
  if (section.schema !== P10_EXTENSION_SCHEMA) fail('BAD_EXTENSION_PAYLOAD', 'p10 schema')
  if (section.provider !== 'P10') fail('BAD_EXTENSION_PAYLOAD', 'p10 provider')
  if (
    !Array.isArray(section.fields) ||
    canonicalJson(section.fields) !== canonicalJson(P10_ENCOUNTER_STATE_FIELDS)
  ) fail('BAD_EXTENSION_PAYLOAD', 'p10 fields')
  if (!section.encounters || typeof section.encounters !== 'object' || Array.isArray(section.encounters)) {
    fail('BAD_EXTENSION_PAYLOAD', 'p10 encounters')
  }
  if (
    !section.active_by_actor ||
    typeof section.active_by_actor !== 'object' ||
    Array.isArray(section.active_by_actor)
  ) fail('BAD_EXTENSION_PAYLOAD', 'p10 active_by_actor')
  checkForbiddenKeys(section, P10_EXTENSION_SECTION)
  for (const [id, encounter] of Object.entries(section.encounters)) {
    if (!isHex64(id)) fail('BAD_EXTENSION_PAYLOAD', 'p10 encounter id')
    requireExactObjectFields(encounter, P10_ENCOUNTER_STATE_FIELDS, 'BAD_EXTENSION_PAYLOAD', `p10 ${id}`)
    if (encounter.id !== id) fail('BAD_EXTENSION_PAYLOAD', 'p10 encounter id mismatch')
    if (typeof encounter.profile_id !== 'string' || !isHex64(encounter.profile_id)) {
      fail('BAD_EXTENSION_PAYLOAD', 'p10 profile_id')
    }
  }
  for (const [actor, activeId] of Object.entries(section.active_by_actor)) {
    if (!isHex64(actor) || !isHex64(activeId) || !Object.hasOwn(section.encounters, activeId)) {
      fail('BAD_EXTENSION_PAYLOAD', 'p10 active_by_actor')
    }
  }
  return section
}

export function buildP10EncounterSection({ encounters = {}, activeByActor = {} } = {}) {
  const normalizedEncounters = {}
  for (const [id, raw] of Object.entries(encounters)) {
    if (!isHex64(id)) fail('BAD_EXTENSION_PAYLOAD', 'p10 encounter id')
    const snake = toCanonicalSnake(raw)
    requireExactObjectFields(snake, P10_ENCOUNTER_STATE_FIELDS, 'BAD_EXTENSION_PAYLOAD', `p10 ${id}`)
    normalizedEncounters[id] = snake
  }
  const active = {}
  for (const [actor, id] of Object.entries(activeByActor)) active[actor] = id
  const section = {
    schema: P10_EXTENSION_SCHEMA,
    provider: 'P10',
    fields: [...P10_ENCOUNTER_STATE_FIELDS],
    encounters: normalizedEncounters,
    active_by_actor: active,
  }
  return validateP10EncounterSection(section)
}

export function validateP11ProgressionSection(section) {
  if (!section || typeof section !== 'object' || Array.isArray(section)) {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 section must be object')
  }
  const expected = ['schema', 'provider', 'fields', ...P11_PROGRESSION_STATE_FIELDS]
  for (const key of Object.keys(section)) {
    if (!expected.includes(key)) fail('BAD_EXTENSION_PAYLOAD', `p11 unknown key ${key}`)
  }
  if (section.schema !== P11_EXTENSION_SCHEMA) fail('BAD_EXTENSION_PAYLOAD', 'p11 schema')
  if (section.provider !== 'P11') fail('BAD_EXTENSION_PAYLOAD', 'p11 provider')
  if (
    !Array.isArray(section.fields) ||
    canonicalJson(section.fields) !== canonicalJson(P11_PROGRESSION_STATE_FIELDS)
  ) fail('BAD_EXTENSION_PAYLOAD', 'p11 fields')
  for (const field of P11_PROGRESSION_STATE_FIELDS) {
    if (!Object.hasOwn(section, field)) fail('BAD_EXTENSION_PAYLOAD', `p11 missing ${field}`)
  }
  if (section.version !== 1) fail('BAD_EXTENSION_PAYLOAD', 'p11 version')
  if (!isHex64(section.profile_id)) fail('BAD_EXTENSION_PAYLOAD', 'p11 profile_id')
  if (typeof section.content_version !== 'string' || section.content_version.length === 0) {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 content_version')
  }
  for (const field of ['base_season_id', 'season_id']) {
    if (typeof section[field] !== 'string' || section[field].length === 0) {
      fail('BAD_EXTENSION_PAYLOAD', `p11 ${field}`)
    }
  }
  if (!Number.isSafeInteger(section.season_index) || section.season_index < 0) {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 season_index')
  }
  if (section.epoch !== null && (!Number.isSafeInteger(section.epoch) || section.epoch < 0)) {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 epoch')
  }
  for (const field of ['players', 'used_receipts', 'crop_cycles', 'projects', 'reward_claims']) {
    if (!section[field] || typeof section[field] !== 'object' || Array.isArray(section[field])) {
      fail('BAD_EXTENSION_PAYLOAD', `p11 ${field}`)
    }
  }
  if (!section.mode || typeof section.mode !== 'object' || !['open', 'stewarded'].includes(section.mode.kind)) {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 mode')
  }
  if (section.mode.kind === 'stewarded' && typeof section.mode.p05_enabled !== 'boolean') {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 mode p05_enabled')
  }
  if (!section.players || typeof section.players !== 'object' || Array.isArray(section.players)) {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 players')
  }
  if (!Array.isArray(section.archived_seasons)) fail('BAD_EXTENSION_PAYLOAD', 'p11 archived_seasons')
  if (!Array.isArray(section.contributions)) fail('BAD_EXTENSION_PAYLOAD', 'p11 contributions')
  if (!Array.isArray(section.season_objectives)) fail('BAD_EXTENSION_PAYLOAD', 'p11 season_objectives')
  checkForbiddenKeys(section, P11_EXTENSION_SECTION)
  return section
}

export function buildP11ProgressionSection(progressionSnapshot) {
  if (!progressionSnapshot || typeof progressionSnapshot !== 'object' || Array.isArray(progressionSnapshot)) {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 snapshot')
  }
  const snake = toCanonicalSnake(progressionSnapshot)
  requireExactObjectFields(snake, P11_PROGRESSION_STATE_FIELDS, 'BAD_EXTENSION_PAYLOAD', 'p11 state')
  const section = {
    schema: P11_EXTENSION_SCHEMA,
    provider: 'P11',
    fields: [...P11_PROGRESSION_STATE_FIELDS],
    ...snake,
  }
  return validateP11ProgressionSection(section)
}

export function freshProgressionSnapshot({ profileId, mode = { kind: 'open' }, registry }) {
  if (!isHex64(profileId)) fail('BAD_PROFILE')
  if (!registry || typeof registry !== 'object' || !registry.season || typeof registry.season.id !== 'string') {
    fail('BAD_EXTENSION_PAYLOAD', 'p11 content registry')
  }
  const projects = {}
  for (const project of registry.projects ?? []) {
    const stages = {}
    for (const stage of project.stages ?? []) {
      stages[stage.id] = {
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
    projects[project.id] = { stages }
  }
  return {
    version: 1,
    profileId,
    contentVersion: registry.content_version,
    mode: structuredClone(mode),
    seasonIndex: 0,
    baseSeasonId: registry.season.id,
    seasonId: registry.season.id,
    seasonObjectives: [],
    archivedSeasons: [],
    players: {},
    usedReceipts: {},
    cropCycles: {},
    projects,
    contributions: [],
    rewardClaims: {},
    epoch: null,
  }
}

export function freshP11ProgressionSection({ profileId, profileType = 'open', mode, registry }) {
  const resolvedMode = mode ?? (
    profileType === 'stewarded'
      ? { kind: 'stewarded', p05Enabled: false }
      : { kind: 'open' }
  )
  return buildP11ProgressionSection(freshProgressionSnapshot({ profileId, mode: resolvedMode, registry }))
}

export function emptyP10EncounterSection() {
  return buildP10EncounterSection({ encounters: {}, activeByActor: {} })
}

export function initialMigrationExtensions({ profileId, profileType = 'open', registry }) {
  return {
    [P10_EXTENSION_SECTION]: emptyP10EncounterSection(),
    [P11_EXTENSION_SECTION]: freshP11ProgressionSection({ profileId, profileType, registry }),
  }
}

export function validateExtensionPayload(id, value) {
  if (id === P10_EXTENSION_SECTION) return validateP10EncounterSection(value)
  if (id === P11_EXTENSION_SECTION) return validateP11ProgressionSection(value)
  return value
}

export function validateSnapshotExtensionSections(sections) {
  for (const [id, value] of Object.entries(sections ?? {})) {
    if (EXTENSION_PAYLOAD_SCHEMAS[id]) validateExtensionPayload(id, value)
  }
  return true
}

const FORBIDDEN_SECTION_WORDS = [
  'private', 'secret', 'signing', 'presence', 'avatar', 'personal', 'traveler', 'password',
]
const FORBIDDEN_KEYS = new Set([
  'privatekey', 'private_key', 'privatekeys', 'secret', 'secretkey', 'signingkey',
  'presence', 'avatar', 'transientavatar', 'transient_avatars', 'transientAvatars',
  'personalpreferences', 'personal_preferences', 'travelerfile', 'traveler', 'password',
])

export function defaultLimits(overrides = {}) {
  return {
    maxCompressedBytes: MAX_COMPRESSED_BYTES,
    maxDecodedBytes: MAX_DECODED_BYTES,
    maxHeaderBytes: MAX_HEADER_BYTES,
    maxSectionBytes: MAX_SECTION_BYTES,
    maxSections: MAX_SECTIONS,
    ...overrides,
  }
}

function u16be(value) {
  const b = Buffer.alloc(2)
  b.writeUInt16BE(value, 0)
  return b
}
function u32be(value) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(value, 0)
  return b
}
function readU16(buf, cursor) {
  if (cursor + 2 > buf.length) fail('TRUNCATED')
  return [buf.readUInt16BE(cursor), cursor + 2]
}
function readU32(buf, cursor) {
  if (cursor + 4 > buf.length) fail('TRUNCATED')
  return [buf.readUInt32BE(cursor), cursor + 4]
}
function checkSectionId(id) {
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) fail('BAD_SECTION_ID')
  const lower = id.toLowerCase()
  for (const word of FORBIDDEN_SECTION_WORDS) {
    if (lower.includes(word)) fail('FORBIDDEN_SECTION', id)
  }
  if (!CORE_SECTION_IDS.includes(id) && !EXTENSION_SECTION_RE.test(id)) {
    fail('UNKNOWN_SECTION', id)
  }
  return id
}
function checkForbiddenKeys(value, path = '$') {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => checkForbiddenKeys(entry, `${path}[${index}]`))
    return
  }
  if (!value || typeof value !== 'object') return
  for (const key of Object.keys(value)) {
    const lower = key.toLowerCase()
    if (FORBIDDEN_KEYS.has(lower) || FORBIDDEN_KEYS.has(key)) {
      fail('FORBIDDEN_FIELD', `${path}.${key}`)
    }
    checkForbiddenKeys(value[key], `${path}.${key}`)
  }
}

export function emptySections() {
  const out = {}
  for (const id of CORE_SECTION_IDS) out[id] = {}
  return out
}

function validateAnchorShape(anchor, { requireSignature = true } = {}) {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) fail('BAD_ANCHOR')
  const allowed = new Set([
    'profileId', 'epoch', 'coverage', 'baseRoot', 'endIndex', 'previousAnchor',
    'endRoot', 'rulesVersion', 'operator', 'signature',
  ])
  for (const key of Object.keys(anchor)) {
    if (!allowed.has(key)) fail('BAD_ANCHOR', `unexpected ${key}`)
  }
  if (!isHex64(anchor.profileId)) fail('BAD_ANCHOR')
  if (!Number.isSafeInteger(anchor.epoch) || anchor.epoch < 0) fail('BAD_ANCHOR')
  if (!anchor.coverage || typeof anchor.coverage !== 'object') fail('BAD_ANCHOR')
  for (const key of Object.keys(anchor.coverage)) {
    if (!['startIndex', 'endIndex'].includes(key)) fail('BAD_ANCHOR')
  }
  if (
    !Number.isSafeInteger(anchor.coverage.startIndex) ||
    !Number.isSafeInteger(anchor.coverage.endIndex) ||
    anchor.coverage.startIndex < 0 ||
    anchor.coverage.endIndex < anchor.coverage.startIndex
  ) fail('BAD_ANCHOR')
  if (!isHex64(anchor.baseRoot) || !isHex64(anchor.endRoot)) fail('BAD_ANCHOR')
  if (!Number.isSafeInteger(anchor.endIndex) || anchor.endIndex < anchor.coverage.endIndex) {
    fail('BAD_ANCHOR')
  }
  if (anchor.previousAnchor !== null && !isHex64(anchor.previousAnchor)) fail('BAD_ANCHOR')
  if (anchor.rulesVersion !== RULES_VERSION) fail('BAD_ANCHOR')
  if (!isHex64(anchor.operator)) fail('BAD_ANCHOR')
  if (requireSignature && !isHex128(anchor.signature)) fail('BAD_ANCHOR')
  if (!requireSignature && anchor.signature !== undefined && !isHex128(anchor.signature)) {
    fail('BAD_ANCHOR')
  }
  return anchor
}

export function stewardAnchorBody(anchor) {
  validateAnchorShape(anchor, { requireSignature: false })
  return canonicalJson([
    'freeworld-steward-base', 1, anchor.profileId, anchor.epoch,
    anchor.coverage.startIndex, anchor.coverage.endIndex, anchor.baseRoot,
    anchor.endIndex, anchor.previousAnchor, anchor.endRoot, anchor.rulesVersion,
  ])
}

export function verifyStewardAnchor(anchor, { profile, profileId, operatorKey } = {}) {
  validateAnchorShape(anchor)
  const expectedProfileId = profile ? profileIdOf(profile) : profileId
  if (expectedProfileId && anchor.profileId !== expectedProfileId) fail('WRONG_PROFILE')
  if (operatorKey && anchor.operator !== operatorKey) fail('BAD_OPERATOR')
  if (!verifyEd25519(anchor.operator, stewardAnchorBody(anchor), anchor.signature)) {
    fail('BAD_OPERATOR_SIGNATURE')
  }
  return true
}

export async function signStewardAnchor(identity, core) {
  const draft = { ...core, operator: identity.pk, signature: '0'.repeat(128) }
  validateAnchorShape(draft)
  const { signEd25519 } = await import('./canonical.mjs')
  const signature = await signEd25519(identity, stewardAnchorBody(draft))
  return { ...core, operator: identity.pk, signature }
}

function validateCoverage(coverage, prefixLength, profileType) {
  if (!coverage || typeof coverage !== 'object' || Array.isArray(coverage)) fail('BAD_COVERAGE')
  const allowed = new Set([
    'kind', 'startIndex', 'endIndex', 'recordCount', 'orderedIdsDigest',
    'coveredRecordDigest', 'suffixLimit',
  ])
  for (const key of Object.keys(coverage)) {
    if (!allowed.has(key)) fail('BAD_COVERAGE', `unexpected ${key}`)
  }
  if (!['open-checkpoint', 'stewarded-base'].includes(coverage.kind)) fail('BAD_COVERAGE')
  if (profileType === 'open' && coverage.kind !== 'open-checkpoint') fail('BAD_COVERAGE')
  if (profileType === 'stewarded' && coverage.kind !== 'stewarded-base') fail('BAD_COVERAGE')
  for (const key of ['startIndex', 'endIndex', 'recordCount']) {
    if (!Number.isSafeInteger(coverage[key]) || coverage[key] < 0) fail('BAD_COVERAGE')
  }
  if (coverage.startIndex !== 0) fail('BAD_COVERAGE')
  if (coverage.endIndex !== prefixLength || coverage.recordCount !== prefixLength) {
    fail('BAD_COVERAGE')
  }
  if (!isHex64(coverage.orderedIdsDigest)) fail('BAD_COVERAGE')
  if (coverage.coveredRecordDigest !== null && !isHex64(coverage.coveredRecordDigest)) {
    fail('BAD_COVERAGE')
  }
  const expectedSuffixLimit = profileType === 'stewarded' ? STEWARDED_SUFFIX_LIMIT : null
  if (coverage.suffixLimit !== expectedSuffixLimit) {
    // Allow callers to omit it before normalization; header always stores canonical value.
    if (!(coverage.suffixLimit === undefined && expectedSuffixLimit === null)) {
      fail('BAD_COVERAGE')
    }
  }
  return {
    kind: coverage.kind,
    startIndex: coverage.startIndex,
    endIndex: coverage.endIndex,
    recordCount: coverage.recordCount,
    orderedIdsDigest: coverage.orderedIdsDigest,
    coveredRecordDigest: coverage.coveredRecordDigest ?? null,
    suffixLimit: expectedSuffixLimit,
  }
}

function validateHeaderFields(header) {
  if (!header || typeof header !== 'object' || Array.isArray(header)) fail('BAD_HEADER')
  const required = [
    'schema', 'formatVersion', 'snapshotRevision', 'profileId', 'atlasNamespace',
    'profileType', 'atlasKey', 'reducerId', 'protocolFixtureVersion', 'terrainVersion',
    'sourceRelease', 'domain', 'epoch', 'prefixLength', 'prefixDigest', 'gameRoot',
    'protocolRoot', 'coverage', 'previousSnapshotDigest', 'anchor', 'sections', 'extensions',
  ]
  const allowed = new Set(required)
  for (const key of Object.keys(header)) {
    if (!allowed.has(key)) fail('BAD_HEADER', `unexpected ${key}`)
  }
  for (const key of required) {
    if (!Object.hasOwn(header, key)) fail('BAD_HEADER', `missing ${key}`)
  }
  if (header.schema !== SNAPSHOT_SCHEMA) fail('BAD_SCHEMA')
  if (header.formatVersion !== SNAPSHOT_FORMAT_VERSION) fail('BAD_VERSION')
  if (header.snapshotRevision !== SNAPSHOT_REVISION) fail('BAD_SCHEMA')
  if (!isHex64(header.profileId)) fail('BAD_PROFILE')
  if (typeof header.atlasNamespace !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/.test(header.atlasNamespace)) {
    fail('BAD_PROFILE')
  }
  if (!['open', 'stewarded'].includes(header.profileType)) fail('BAD_PROFILE')
  if (typeof header.atlasKey !== 'string' || !/^[A-Za-z0-9._:/-]{1,128}$/.test(header.atlasKey)) {
    fail('BAD_ATLAS')
  }
  if (header.reducerId !== REDUCER_ID) fail('WRONG_REDUCER')
  if (header.protocolFixtureVersion !== PROTOCOL_FIXTURE_VERSION) fail('WRONG_FIXTURE_VERSION')
  if (header.terrainVersion !== TERRAIN_VERSION) fail('WRONG_TERRAIN')
  if (typeof header.sourceRelease !== 'string' || header.sourceRelease.length === 0 || header.sourceRelease.length > 64) {
    fail('BAD_HEADER', 'sourceRelease')
  }
  if (typeof header.domain !== 'string' || header.domain !== `freeworld/v2/intent/${header.profileId}`) {
    fail('WRONG_DOMAIN')
  }
  if (!Number.isSafeInteger(header.epoch) || header.epoch < 0) fail('BAD_HEADER', 'epoch')
  if (!Number.isSafeInteger(header.prefixLength) || header.prefixLength < 0) fail('BAD_HEADER', 'prefixLength')
  if (!isHex64(header.prefixDigest)) fail('BAD_DIGEST')
  if (!isHex64(header.gameRoot)) fail('BAD_DIGEST')
  if (!isHex64(header.protocolRoot)) fail('BAD_DIGEST')
  validateCoverage(header.coverage, header.prefixLength, header.profileType)
  if (header.previousSnapshotDigest !== null && !isHex64(header.previousSnapshotDigest)) {
    fail('BAD_DIGEST')
  }
  if (header.anchor !== null) {
    validateAnchorShape(header.anchor)
    if (header.anchor.profileId !== header.profileId) fail('BAD_ANCHOR')
  }
  if (header.profileType === 'open' && header.anchor !== null) fail('BAD_ANCHOR')
  if (!Array.isArray(header.sections) || header.sections.length > MAX_SECTIONS) fail('BAD_SECTION')
  if (!Array.isArray(header.extensions)) fail('BAD_HEADER', 'extensions')
  for (let i = 0; i < header.sections.length; i++) {
    const entry = header.sections[i]
    if (!entry || typeof entry !== 'object') fail('BAD_SECTION')
    if (!['id', 'bytes', 'sha256'].every((k) => Object.hasOwn(entry, k))) fail('BAD_SECTION')
    if (Object.keys(entry).length !== 3) fail('BAD_SECTION')
    checkSectionId(entry.id)
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0) fail('BAD_SECTION')
    if (!isHex64(entry.sha256)) fail('BAD_SECTION')
    if (i > 0 && header.sections[i - 1].id >= entry.id) fail('BAD_SECTION_ORDER')
  }
  const seenExt = new Set(header.extensions)
  for (const id of header.extensions) {
    checkSectionId(id)
    if (!EXTENSION_SECTION_RE.test(id)) fail('BAD_EXTENSION', id)
  }
  const dirIds = new Set(header.sections.map((s) => s.id))
  for (const core of CORE_SECTION_IDS) {
    if (!dirIds.has(core)) fail('MISSING_SECTION', core)
  }
  for (const entry of header.sections) {
    if (EXTENSION_SECTION_RE.test(entry.id)) {
      if (!seenExt.has(entry.id)) fail('UNREGISTERED_EXTENSION', entry.id)
    } else if (seenExt.has(entry.id)) {
      fail('BAD_EXTENSION', entry.id)
    }
  }
  return header
}

function encodeSectionValue(id, value) {
  checkSectionId(id)
  checkForbiddenKeys(value, id)
  validateExtensionPayload(id, value)
  const bytes = Buffer.from(canonicalJson(value), 'utf8')
  if (bytes.length > MAX_SECTION_BYTES) fail('TOO_LARGE', `section ${id}`)
  return {
    id,
    bytes: bytes.length,
    sha256: sha256Hex(bytes),
    buffer: bytes,
  }
}

export function buildSnapshot(input) {
  const profile = input.profile
  validateProfile(profile)
  const profileId = profileIdOf(profile)
  const domain = intentDomain(profile)
  const profileType = input.profileType ?? profile.profile_type
  if (profileType !== profile.profile_type) fail('BAD_PROFILE')
  const atlasKey = input.atlasKey
  if (typeof atlasKey !== 'string' || !/^[A-Za-z0-9._:/-]{1,128}$/.test(atlasKey)) fail('BAD_ATLAS')
  const sourceRelease = input.sourceRelease ?? 'freeworld-v0.2-p09'
  if (typeof sourceRelease !== 'string' || sourceRelease.length === 0 || sourceRelease.length > 64) {
    fail('BAD_HEADER', 'sourceRelease')
  }
  if (!Number.isSafeInteger(input.prefixLength) || input.prefixLength < 0) fail('BAD_HEADER', 'prefixLength')
  if (!isHex64(input.prefixDigest)) fail('BAD_DIGEST')
  if (!isHex64(input.gameRoot) || !isHex64(input.protocolRoot)) fail('BAD_DIGEST')
  const epoch = input.epoch ?? 0
  if (!Number.isSafeInteger(epoch) || epoch < 0) fail('BAD_HEADER', 'epoch')
  const coverageIn = input.coverage ?? {
    kind: profileType === 'stewarded' ? 'stewarded-base' : 'open-checkpoint',
    startIndex: 0,
    endIndex: input.prefixLength,
    recordCount: input.prefixLength,
    orderedIdsDigest: input.prefixDigest,
    coveredRecordDigest: null,
    suffixLimit: profileType === 'stewarded' ? STEWARDED_SUFFIX_LIMIT : null,
  }
  if (!coverageIn.orderedIdsDigest) coverageIn.orderedIdsDigest = input.prefixDigest
  if (coverageIn.coveredRecordDigest === undefined) coverageIn.coveredRecordDigest = null
  if (profileType === 'open' && coverageIn.suffixLimit === undefined) coverageIn.suffixLimit = null
  if (profileType === 'stewarded' && coverageIn.suffixLimit === undefined) {
    coverageIn.suffixLimit = STEWARDED_SUFFIX_LIMIT
  }
  const coverage = validateCoverage(coverageIn, input.prefixLength, profileType)
  if (coverage.orderedIdsDigest !== input.prefixDigest) fail('BAD_COVERAGE')
  const previousSnapshotDigest = input.previousSnapshotDigest ?? null
  if (previousSnapshotDigest !== null && !isHex64(previousSnapshotDigest)) fail('BAD_DIGEST')
  const anchor = input.anchor ?? null
  if (anchor !== null) {
    validateAnchorShape(anchor)
    if (anchor.profileId !== profileId) fail('BAD_ANCHOR')
  }
  if (profileType === 'open' && anchor !== null) fail('BAD_ANCHOR')
  if (!input.sections || typeof input.sections !== 'object' || Array.isArray(input.sections)) {
    fail('BAD_SECTION')
  }
  const sectionIds = Object.keys(input.sections).sort()
  if (sectionIds.length > MAX_SECTIONS) fail('TOO_LARGE', 'sections')
  for (const core of CORE_SECTION_IDS) {
    if (!Object.hasOwn(input.sections, core)) fail('MISSING_SECTION', core)
  }
  const extensions = []
  const entries = []
  for (const id of sectionIds) {
    checkSectionId(id)
    if (EXTENSION_SECTION_RE.test(id)) extensions.push(id)
    entries.push(encodeSectionValue(id, input.sections[id]))
  }
  if (extensions.length > 0 && !input.extensions) {
    fail('BAD_EXTENSION', 'extension sections must be registered explicitly')
  }
  if (input.extensions) {
    const expected = [...extensions].sort()
    const given = [...input.extensions].sort()
    if (canonicalJson(expected) !== canonicalJson(given)) fail('BAD_EXTENSION')
  }
  const header = {
    schema: SNAPSHOT_SCHEMA,
    formatVersion: SNAPSHOT_FORMAT_VERSION,
    snapshotRevision: SNAPSHOT_REVISION,
    profileId,
    atlasNamespace: profile.atlas_namespace,
    profileType,
    atlasKey,
    reducerId: REDUCER_ID,
    protocolFixtureVersion: PROTOCOL_FIXTURE_VERSION,
    terrainVersion: TERRAIN_VERSION,
    sourceRelease,
    domain,
    epoch,
    prefixLength: input.prefixLength,
    prefixDigest: input.prefixDigest,
    gameRoot: input.gameRoot,
    protocolRoot: input.protocolRoot,
    coverage,
    previousSnapshotDigest,
    anchor,
    sections: entries.map(({ id, bytes, sha256 }) => ({ id, bytes, sha256 })),
    extensions: extensions.sort(),
  }
  validateHeaderFields(header)
  const headerBytes = Buffer.from(canonicalJson(header), 'utf8')
  if (headerBytes.length > MAX_HEADER_BYTES) fail('TOO_LARGE', 'header')
  const parts = [u32be(headerBytes.length), headerBytes, u32be(entries.length)]
  for (const entry of entries) {
    const idBytes = Buffer.from(entry.id, 'utf8')
    parts.push(u16be(idBytes.length), idBytes, u32be(entry.bytes))
    parts.push(Buffer.from(entry.sha256, 'hex'), entry.buffer)
  }
  const canonicalBytes = Buffer.concat(parts)
  if (canonicalBytes.length > MAX_DECODED_BYTES) fail('TOO_LARGE', 'canonical')
  const sections = {}
  for (const id of sectionIds) sections[id] = structuredClone(input.sections[id])
  return {
    header,
    sections,
    canonicalBytes,
    digest: sha256Hex(canonicalBytes),
  }
}

export function parseCanonicalSnapshot(bytes, limits = defaultLimits()) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes)
  if (bytes.length > limits.maxDecodedBytes) fail('DECODE_LIMIT')
  let cursor = 0
  let headerLen
  ;[headerLen, cursor] = readU32(bytes, cursor)
  if (headerLen > limits.maxHeaderBytes) fail('TOO_LARGE', 'header')
  if (cursor + headerLen > bytes.length) fail('TRUNCATED')
  const headerText = bytes.subarray(cursor, cursor + headerLen).toString('utf8')
  cursor += headerLen
  let header
  try {
    header = JSON.parse(headerText)
  } catch {
    fail('BAD_HEADER')
  }
  if (canonicalJson(header) !== headerText) fail('NON_CANONICAL_HEADER')
  validateHeaderFields(header)
  let count
  ;[count, cursor] = readU32(bytes, cursor)
  if (count !== header.sections.length) fail('BAD_SECTION')
  const directory = new Map(header.sections.map((entry) => [entry.id, entry]))
  const sections = {}
  let previousId = null
  for (let i = 0; i < count; i++) {
    let idLen
    ;[idLen, cursor] = readU16(bytes, cursor)
    if (idLen === 0 || idLen > 64 || cursor + idLen > bytes.length) fail('BAD_SECTION')
    const id = bytes.subarray(cursor, cursor + idLen).toString('utf8')
    cursor += idLen
    const dir = directory.get(id)
    if (!dir) fail('BAD_SECTION')
    if (previousId !== null && previousId >= id) fail('BAD_SECTION_ORDER')
    previousId = id
    let sectionLen
    ;[sectionLen, cursor] = readU32(bytes, cursor)
    if (sectionLen !== dir.bytes || sectionLen > limits.maxSectionBytes) fail('BAD_SECTION')
    if (cursor + 32 > bytes.length) fail('TRUNCATED')
    const declaredDigest = bytes.subarray(cursor, cursor + 32).toString('hex')
    cursor += 32
    if (declaredDigest !== dir.sha256) fail('BAD_SECTION_DIGEST')
    if (cursor + sectionLen > bytes.length) fail('TRUNCATED')
    const sectionBytes = bytes.subarray(cursor, cursor + sectionLen)
    cursor += sectionLen
    if (sha256Hex(sectionBytes) !== dir.sha256) fail('BAD_SECTION_DIGEST')
    const canonical = sectionBytes.toString('utf8')
    let value
    try {
      value = JSON.parse(canonical)
    } catch {
      fail('BAD_SECTION')
    }
    if (canonicalJson(value) !== canonical) fail('NON_CANONICAL_SECTION')
    validateExtensionPayload(id, value)
    sections[id] = value
  }
  if (cursor !== bytes.length) fail('TRAILING_BYTES')
  if (Object.keys(sections).length !== header.sections.length) fail('BAD_SECTION')
  return {
    header,
    sections,
    canonicalBytes: Buffer.from(bytes),
    digest: sha256Hex(bytes),
  }
}

export function snapshotFromParts(header, sections, limits = defaultLimits()) {
  const dir = Object.keys(sections).sort()
  const entries = dir.map((id) => encodeSectionValue(id, sections[id]))
  validateHeaderFields({
    ...header,
    sections: entries.map(({ id, bytes, sha256 }) => ({ id, bytes, sha256 })),
  })
  const expected = header.sections
  if (expected.length !== entries.length) fail('BAD_SECTION')
  for (let i = 0; i < entries.length; i++) {
    if (
      expected[i].id !== entries[i].id ||
      expected[i].bytes !== entries[i].bytes ||
      expected[i].sha256 !== entries[i].sha256
    ) fail('BAD_SECTION_DIGEST')
  }
  const headerBytes = Buffer.from(canonicalJson(header), 'utf8')
  if (headerBytes.length > limits.maxHeaderBytes) fail('TOO_LARGE', 'header')
  const parts = [u32be(headerBytes.length), headerBytes, u32be(entries.length)]
  for (const entry of entries) {
    const idBytes = Buffer.from(entry.id, 'utf8')
    parts.push(u16be(idBytes.length), idBytes, u32be(entry.bytes))
    parts.push(Buffer.from(entry.sha256, 'hex'), entry.buffer)
  }
  const canonicalBytes = Buffer.concat(parts)
  if (canonicalBytes.length > limits.maxDecodedBytes) fail('TOO_LARGE', 'canonical')
  return { header: structuredClone(header), sections: structuredClone(sections), canonicalBytes, digest: sha256Hex(canonicalBytes) }
}

export function verifySnapshot(snapshot, options = {}) {
  let parsed
  if (Buffer.isBuffer(snapshot) || snapshot instanceof Uint8Array) {
    parsed = parseCanonicalSnapshot(Buffer.from(snapshot), options.limits ?? defaultLimits())
  } else if (snapshot && snapshot.header && snapshot.sections) {
    parsed = snapshot.canonicalBytes
      ? parseCanonicalSnapshot(snapshot.canonicalBytes, options.limits ?? defaultLimits())
      : snapshotFromParts(snapshot.header, snapshot.sections, options.limits ?? defaultLimits())
  } else {
    fail('BAD_SNAPSHOT')
  }
  const h = parsed.header
  if (options.expectedProfileId && h.profileId !== options.expectedProfileId) fail('WRONG_PROFILE')
  if (options.expectedProfile) {
    validateProfile(options.expectedProfile)
    if (h.profileId !== profileIdOf(options.expectedProfile)) fail('WRONG_PROFILE')
    if (h.domain !== intentDomain(options.expectedProfile)) fail('WRONG_DOMAIN')
  }
  if (options.expectedProfileType && h.profileType !== options.expectedProfileType) fail('WRONG_PROFILE_TYPE')
  if (options.expectedAtlasKey && h.atlasKey !== options.expectedAtlasKey) fail('WRONG_ATLAS')
  if (options.expectedDomain && h.domain !== options.expectedDomain) fail('WRONG_DOMAIN')
  if (options.expectedFixtureVersion !== undefined && h.protocolFixtureVersion !== options.expectedFixtureVersion) {
    fail('WRONG_FIXTURE_VERSION')
  }
  if (options.expectedPrefixLength !== undefined && h.prefixLength !== options.expectedPrefixLength) {
    fail('WRONG_PREFIX_LENGTH')
  }
  if (options.expectedPrefixDigest && h.prefixDigest !== options.expectedPrefixDigest) fail('WRONG_PREFIX_DIGEST')
  if (options.expectedGameRoot && h.gameRoot !== options.expectedGameRoot) fail('WRONG_GAME_ROOT')
  if (options.expectedProtocolRoot && h.protocolRoot !== options.expectedProtocolRoot) {
    fail('WRONG_PROTOCOL_ROOT')
  }
  if (options.expectedPreviousDigest !== undefined && h.previousSnapshotDigest !== options.expectedPreviousDigest) {
    fail('BAD_PREVIOUS_DIGEST')
  }
  if (h.profileType === 'open' && h.anchor !== null) fail('BAD_ANCHOR')
  if (h.anchor !== null) {
    if (options.operatorKey) verifyStewardAnchor(h.anchor, { profileId: h.profileId, operatorKey: options.operatorKey })
    if (h.anchor.profileId !== h.profileId) fail('BAD_ANCHOR')
  }
  return parsed
}

export function encodeArchive(snapshot, options = {}) {
  const parsed = snapshot.header && snapshot.canonicalBytes
    ? verifySnapshot(snapshot, options)
    : verifySnapshot(snapshot, options)
  const limits = defaultLimits(options.limits)
  if (parsed.canonicalBytes.length > limits.maxDecodedBytes) fail('DECODE_LIMIT')
  const compression = options.compression ?? 'none'
  let codec
  let stored
  if (compression === 'none') {
    codec = COMPRESSION_NONE
    stored = parsed.canonicalBytes
  } else if (compression === 'gzip') {
    codec = COMPRESSION_GZIP
    stored = zlib.gzipSync(parsed.canonicalBytes, { level: 9 })
  } else {
    fail('BAD_CODEC')
  }
  if (stored.length > limits.maxCompressedBytes) fail('TOO_LARGE', 'compressed')
  const header = Buffer.alloc(CONTAINER_HEADER_BYTES)
  ARCHIVE_MAGIC.copy(header, 0)
  header[8] = ARCHIVE_CONTAINER_VERSION
  header[9] = codec
  header[10] = 0
  header[11] = 0
  header.writeUInt32BE(parsed.canonicalBytes.length, 12)
  header.writeUInt32BE(stored.length, 16)
  sha256Bytes(parsed.canonicalBytes).copy(header, 20)
  return Buffer.concat([header, stored])
}

export function decodeArchive(input, options = {}) {
  const limits = defaultLimits(options.limits)
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input)
  if (bytes.length < CONTAINER_HEADER_BYTES) fail('TRUNCATED')
  if (!bytes.subarray(0, 8).equals(ARCHIVE_MAGIC)) fail('BAD_MAGIC')
  if (bytes[8] !== ARCHIVE_CONTAINER_VERSION) fail('BAD_CONTAINER_VERSION')
  const codec = bytes[9]
  if (codec !== COMPRESSION_NONE && codec !== COMPRESSION_GZIP) fail('BAD_CODEC')
  if (bytes[10] !== 0 || bytes[11] !== 0) fail('BAD_FLAGS')
  const uncompressedLen = bytes.readUInt32BE(12)
  const storedLen = bytes.readUInt32BE(16)
  if (uncompressedLen > limits.maxDecodedBytes) fail('DECODE_LIMIT')
  if (storedLen > limits.maxCompressedBytes) fail('TOO_LARGE', 'compressed')
  if (bytes.length !== CONTAINER_HEADER_BYTES + storedLen) fail('TRAILING_BYTES')
  const expectedDigest = bytes.subarray(20, 52)
  const stored = bytes.subarray(CONTAINER_HEADER_BYTES)
  let canonical
  if (codec === COMPRESSION_NONE) {
    if (storedLen !== uncompressedLen) fail('BAD_LENGTH')
    canonical = Buffer.from(stored)
  } else {
    try {
      canonical = zlib.gunzipSync(stored, { maxOutputLength: uncompressedLen + 1 })
    } catch (error) {
      if (error && (error.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength/i.test(String(error.message)))) {
        fail('DECODE_LIMIT')
      }
      fail('BAD_COMPRESSION')
    }
    if (canonical.length > limits.maxDecodedBytes) fail('DECODE_LIMIT')
    if (canonical.length !== uncompressedLen) fail('BAD_LENGTH')
  }
  if (!sha256Bytes(canonical).equals(expectedDigest)) fail('BAD_CANONICAL_DIGEST')
  const snapshot = parseCanonicalSnapshot(canonical, limits)
  verifySnapshot(snapshot, options)
  snapshot.archive = {
    compression: codec === COMPRESSION_NONE ? 'none' : 'gzip',
    storedBytes: storedLen,
    decodedBytes: uncompressedLen,
  }
  return snapshot
}

export function readArchiveFile(file, options = {}) {
  const limits = defaultLimits(options.limits)
  const maxFileBytes = CONTAINER_HEADER_BYTES + limits.maxCompressedBytes
  const fd = fs.openSync(file, 'r')
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) fail('BAD_ARCHIVE', 'not a regular file')
    if (stat.size < CONTAINER_HEADER_BYTES) fail('TRUNCATED')
    if (stat.size > maxFileBytes) fail('TOO_LARGE', 'compressed file')
    const chunks = []
    let total = 0
    const chunk = Buffer.alloc(64 * 1024)
    while (total < stat.size) {
      const want = Math.min(chunk.length, stat.size - total)
      const read = fs.readSync(fd, chunk, 0, want, total)
      if (read <= 0) fail('TRUNCATED')
      chunks.push(Buffer.from(chunk.subarray(0, read)))
      total += read
    }
    const probe = Buffer.alloc(1)
    if (fs.readSync(fd, probe, 0, 1, total) > 0) fail('TRAILING_BYTES')
    return Buffer.concat(chunks, total)
  } finally {
    fs.closeSync(fd)
  }
}

export function readAndVerifyArchiveFile(file, options = {}) {
  return decodeArchive(readArchiveFile(file, options), options)
}

// --- Open checkpoint acceleration rules (original signed log is never pruned) ---

export function prefixDigest(profileId, ids) {
  return sha256Hex(canonicalJson(['freeworld-prefix', 1, profileId, ids]))
}

export function openCheckpointDecision(snapshot, { profileId, currentOrder }) {
  const parsed = verifySnapshot(snapshot)
  const h = parsed.header
  if (h.profileType !== 'open') fail('WRONG_PROFILE_TYPE')
  if (profileId && h.profileId !== profileId) fail('WRONG_PROFILE')
  if (!Array.isArray(currentOrder)) fail('BAD_ORDER')
  if (h.prefixLength > currentOrder.length) {
    return {
      valid: false, action: 'replay_from_genesis', invalidated: true,
      reason: 'PREFIX_LENGTH_CHANGED', prefixLength: h.prefixLength,
      orderLength: currentOrder.length, originalLogRetained: true,
    }
  }
  const prefix = currentOrder.slice(0, h.prefixLength)
  const digest = prefixDigest(h.profileId, prefix)
  if (digest !== h.prefixDigest) {
    return {
      valid: false, action: 'replay_from_earliest_changed_suffix', invalidated: true,
      reason: 'PREFIX_MISMATCH', prefixLength: h.prefixLength,
      orderLength: currentOrder.length, originalLogRetained: true,
    }
  }
  return {
    valid: true, action: 'reuse_checkpoint', invalidated: false,
    reason: null, prefixLength: h.prefixLength, orderLength: currentOrder.length,
    originalLogRetained: true,
  }
}

export function createSuccessorAtlas({
  profile,
  oldSnapshotDigest,
  newProfile,
  genesisDigest,
  provenance,
  preservedArchiveDigest,
  acceptedGenesisDigest = null,
  operatorKey = null,
  signature = null,
}) {
  validateProfile(profile)
  validateProfile(newProfile)
  if (!isHex64(oldSnapshotDigest)) fail('BAD_DIGEST')
  if (!isHex64(genesisDigest)) fail('BAD_DIGEST')
  if (!isHex64(preservedArchiveDigest)) fail('BAD_DIGEST')
  if (typeof provenance !== 'string' || provenance.length === 0 || provenance.length > 512) {
    fail('BAD_PROVENANCE')
  }
  const body = canonicalJson([
    'freeworld-successor-genesis', 1, profileIdOf(profile), oldSnapshotDigest,
    profileIdOf(newProfile), newProfile.atlas_namespace, genesisDigest, provenance,
  ])
  let acceptedBy
  if (acceptedGenesisDigest === genesisDigest) {
    acceptedBy = 'explicit'
  } else if (operatorKey && signature && verifyEd25519(operatorKey, body, signature)) {
    acceptedBy = 'signature'
  } else {
    fail('GENESIS_NOT_ACCEPTED')
  }
  return {
    schema: 'freeworld.successor-atlas.v1',
    oldProfileId: profileIdOf(profile),
    oldSnapshotDigest,
    newProfileId: profileIdOf(newProfile),
    newAtlasNamespace: newProfile.atlas_namespace,
    genesisDigest,
    provenance,
    preservedArchiveDigest,
    acceptedBy,
    automaticMerge: false,
    oldAtlasIndependent: true,
    unlimitedOpenHistorySupported: OPEN_UNLIMITED_HISTORY_SUPPORTED,
    releaseBlocker: 'OPEN_UNLIMITED_HISTORY_UNSUPPORTED',
  }
}

export function mergeSuccessorWrites() {
  fail('NO_AUTOMATIC_MERGE')
}

// --- Stewarded certified base + bounded suffix (P05 optional / disabled) ---

export function resolveStewardedMode(profile, options = {}) {
  validateProfile(profile)
  if (profile.profile_type !== 'stewarded') {
    return {
      profileType: profile.profile_type,
      stewardAvailable: false,
      code: null,
      fallback: 'open',
      localOnly: true,
      networkConsensus: false,
    }
  }
  const p05Enabled = options.p05Enabled ?? true
  const operatorKey = options.operatorKey ?? null
  if (!p05Enabled || !operatorKey || !isHex64(operatorKey)) {
    return {
      profileType: 'stewarded',
      stewardAvailable: false,
      code: 'STEWARDED_UNSUPPORTED',
      fallback: 'open',
      localOnly: true,
      networkConsensus: false,
    }
  }
  return {
    profileType: 'stewarded',
    stewardAvailable: true,
    code: null,
    fallback: null,
    localOnly: false,
    networkConsensus: false,
    operatorKey,
  }
}

function validateSuffixRecord(profileId, entry, expectedIndex) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('BAD_SUFFIX')
  const allowed = new Set(['index', 'id', 'kind', 'record', 'digest'])
  for (const key of Object.keys(entry)) {
    if (!allowed.has(key)) fail('BAD_SUFFIX', `unexpected ${key}`)
  }
  if (entry.index !== expectedIndex) fail('BAD_SUFFIX_ORDER')
  if (typeof entry.id !== 'string' || entry.id.length === 0 || entry.id.length > 160) fail('BAD_SUFFIX')
  if (!['receipt', 'intent', 'order', 'claim', 'record'].includes(entry.kind)) fail('BAD_SUFFIX')
  if (!Object.hasOwn(entry, 'record')) fail('BAD_SUFFIX')
  if (!isHex64(entry.digest)) fail('BAD_SUFFIX')
  const expected = sha256Hex(canonicalJson([
    'freeworld-steward-suffix-record', 1, profileId,
    entry.index, entry.id, entry.kind, entry.record,
  ]))
  if (entry.digest !== expected) fail('BAD_SUFFIX_DIGEST')
  return entry
}

export function suffixRecordDigest(profileId, entry) {
  return sha256Hex(canonicalJson([
    'freeworld-steward-suffix-record', 1, profileId,
    entry.index, entry.id, entry.kind, entry.record,
  ]))
}

export function makeSuffixRecord(profileId, { index, id, kind = 'record', record }) {
  const base = { index, id, kind, record }
  const digest = suffixRecordDigest(profileId, base)
  return { ...base, digest }
}

function bundleIdOf(profileId, bundle) {
  const core = {
    schema: bundle.schema,
    formatVersion: bundle.formatVersion,
    profileId: bundle.profileId,
    profileType: bundle.profileType,
    epoch: bundle.epoch,
    coverage: bundle.coverage,
    baseRoot: bundle.baseRoot,
    endIndex: bundle.endIndex,
    previousAnchor: bundle.previousAnchor,
    endRoot: bundle.endRoot,
    rulesVersion: bundle.rulesVersion,
    snapshotDigest: bundle.snapshotDigest,
    snapshot: bundle.snapshot,
    anchor: bundle.anchor,
    suffix: bundle.suffix,
    coveredReceiptIds: bundle.coveredReceiptIds,
    closedClaims: bundle.closedClaims,
    sequenceFences: bundle.sequenceFences,
  }
  return sha256Hex(canonicalJson(core))
}

export async function createStewardedBundle({
  profile,
  identity,
  operatorKey,
  epoch,
  snapshot,
  suffix = [],
  previousAnchor = null,
  endRoot,
  coveredReceiptIds = [],
  closedClaims = [],
  sequenceFences = [],
}) {
  validateProfile(profile)
  if (profile.profile_type !== 'stewarded') fail('STEWARDED_UNSUPPORTED')
  const key = identity?.pk ?? operatorKey
  if (!key || !isHex64(key)) fail('STEWARDED_UNSUPPORTED')
  const parsed = verifySnapshot(snapshot, {
    expectedProfile: profile,
    expectedProfileType: 'stewarded',
    expectedAtlasKey: snapshot.header?.atlasKey,
  })
  if (parsed.header.coverage.kind !== 'stewarded-base') fail('BAD_COVERAGE')
  const baseIndex = parsed.header.prefixLength
  if (!Number.isSafeInteger(epoch) || epoch < 0) fail('BAD_ANCHOR')
  if (!isHex64(endRoot)) fail('BAD_ANCHOR')
  if (previousAnchor !== null && !isHex64(previousAnchor)) fail('BAD_ANCHOR')
  const checkedSuffix = suffix.map((entry, i) => {
    if (entry.digest && entry.digest !== suffixRecordDigest(parsed.header.profileId, entry)) {
      fail('BAD_SUFFIX_DIGEST')
    }
    const normalized = entry.digest
      ? entry
      : makeSuffixRecord(parsed.header.profileId, entry)
    return validateSuffixRecord(parsed.header.profileId, normalized, baseIndex + i)
  })
  const endIndex = baseIndex + checkedSuffix.length
  const covered = new Set(coveredReceiptIds)
  for (const entry of checkedSuffix) {
    if (entry.kind === 'receipt' || entry.kind === 'order' || entry.kind === 'claim') covered.add(entry.id)
  }
  const claims = new Set(closedClaims)
  for (const entry of checkedSuffix) {
    if (entry.kind === 'order' || entry.kind === 'claim') claims.add(entry.id)
  }
  const fences = sequenceFences.map((f) => {
    if (!f || typeof f.author !== 'string' || !Number.isSafeInteger(f.seq) || f.seq < 0) fail('BAD_SUFFIX')
    if (typeof f.headId !== 'string' || f.headId.length === 0) fail('BAD_SUFFIX')
    return { author: f.author, seq: f.seq, headId: f.headId }
  })
  fences.sort((a, b) => (a.author < b.author ? -1 : a.author > b.author ? 1 : a.seq - b.seq))
  const anchorCore = {
    profileId: parsed.header.profileId,
    epoch,
    coverage: {
      startIndex: parsed.header.coverage.startIndex,
      endIndex: parsed.header.coverage.endIndex,
    },
    baseRoot: parsed.header.protocolRoot,
    endIndex,
    previousAnchor,
    endRoot,
    rulesVersion: RULES_VERSION,
  }
  let anchor
  if (identity) {
    anchor = await signStewardAnchor(identity, anchorCore)
  } else {
    fail('STEWARDED_UNSUPPORTED')
  }
  if (anchor.operator !== key) fail('BAD_OPERATOR')
  const bundle = {
    schema: 'freeworld.steward-bundle.v1',
    formatVersion: 1,
    profileId: parsed.header.profileId,
    profileType: 'stewarded',
    epoch,
    coverage: anchorCore.coverage,
    baseRoot: anchorCore.baseRoot,
    endIndex,
    previousAnchor,
    endRoot,
    rulesVersion: RULES_VERSION,
    snapshotDigest: parsed.digest,
    snapshot: { header: parsed.header, sections: parsed.sections },
    anchor,
    suffix: checkedSuffix,
    coveredReceiptIds: [...covered].sort(),
    closedClaims: [...claims].sort(),
    sequenceFences: fences,
  }
  bundle.bundleId = bundleIdOf(parsed.header.profileId, bundle)
  return bundle
}

export function verifyStewardedBundle(bundle, options = {}) {
  const { profile, operatorKey, seenEpoch = null, expectedEndRoot = null } = options
  validateProfile(profile)
  if (profile.profile_type !== 'stewarded') fail('STEWARDED_UNSUPPORTED')
  if (!operatorKey || options.p05Enabled === false) fail('STEWARDED_UNSUPPORTED')
  if (!isHex64(operatorKey)) fail('BAD_OPERATOR')
  if (!bundle || typeof bundle !== 'object') fail('BAD_BUNDLE')
  if (bundle.schema !== 'freeworld.steward-bundle.v1' || bundle.formatVersion !== 1) fail('BAD_BUNDLE')
  if (bundle.profileId !== profileIdOf(profile)) fail('WRONG_PROFILE')
  if (bundle.profileType !== 'stewarded') fail('WRONG_PROFILE_TYPE')
  if (bundle.rulesVersion !== RULES_VERSION) fail('BAD_BUNDLE')
  if (!Number.isSafeInteger(bundle.epoch) || bundle.epoch < 0) fail('BAD_BUNDLE')
  if (seenEpoch !== null && bundle.epoch < seenEpoch) fail('STALE_EPOCH')
  verifyStewardAnchor(bundle.anchor, { profile, operatorKey })
  if (
    bundle.anchor.profileId !== bundle.profileId ||
    bundle.anchor.epoch !== bundle.epoch ||
    bundle.anchor.baseRoot !== bundle.baseRoot ||
    bundle.anchor.endIndex !== bundle.endIndex ||
    bundle.anchor.previousAnchor !== bundle.previousAnchor ||
    bundle.anchor.endRoot !== bundle.endRoot ||
    bundle.anchor.rulesVersion !== bundle.rulesVersion ||
    canonicalJson(bundle.anchor.coverage) !== canonicalJson(bundle.coverage)
  ) fail('BAD_ANCHOR')
  if (!bundle.snapshot || !bundle.snapshot.header || !bundle.snapshot.sections) fail('MISSING_ARCHIVE')
  const snapshot = snapshotFromParts(bundle.snapshot.header, bundle.snapshot.sections)
  verifySnapshot(snapshot, {
    expectedProfile: profile,
    expectedProfileType: 'stewarded',
    expectedPrefixLength: bundle.coverage.endIndex,
    expectedProtocolRoot: bundle.baseRoot,
  })
  if (snapshot.digest !== bundle.snapshotDigest) fail('BAD_DIGEST')
  if (snapshot.header.coverage.kind !== 'stewarded-base') fail('BAD_COVERAGE')
  if (
    bundle.coverage.startIndex !== snapshot.header.coverage.startIndex ||
    bundle.coverage.endIndex !== snapshot.header.coverage.endIndex
  ) fail('BAD_COVERAGE')
  if (bundle.endIndex < bundle.coverage.endIndex) fail('BAD_SUFFIX_ORDER')
  if (bundle.suffix.length !== bundle.endIndex - bundle.coverage.endIndex) fail('BAD_SUFFIX')
  const seenIds = new Set()
  for (let i = 0; i < bundle.suffix.length; i++) {
    const entry = validateSuffixRecord(bundle.profileId, bundle.suffix[i], bundle.coverage.endIndex + i)
    if (seenIds.has(entry.id)) fail('DUPLICATE_SUFFIX')
    seenIds.add(entry.id)
  }
  if (!Array.isArray(bundle.coveredReceiptIds)) fail('BAD_BUNDLE')
  for (const id of bundle.coveredReceiptIds) {
    if (typeof id !== 'string' || id.length === 0) fail('BAD_BUNDLE')
  }
  for (const entry of bundle.suffix) {
    if (['receipt', 'order', 'claim'].includes(entry.kind) && !bundle.coveredReceiptIds.includes(entry.id)) {
      fail('COVERAGE_MISSING')
    }
  }
  if (!Array.isArray(bundle.closedClaims)) fail('BAD_BUNDLE')
  if (!Array.isArray(bundle.sequenceFences)) fail('BAD_BUNDLE')
  for (const fence of bundle.sequenceFences) {
    if (!fence || typeof fence.author !== 'string' || !Number.isSafeInteger(fence.seq) || fence.seq < 0) {
      fail('BAD_BUNDLE')
    }
  }
  if (expectedEndRoot && bundle.endRoot !== expectedEndRoot) fail('END_ROOT_MISMATCH')
  if (bundle.bundleId !== bundleIdOf(bundle.profileId, bundle)) fail('BAD_BUNDLE_ID')
  return {
    verified: true,
    bundleId: bundle.bundleId,
    epoch: bundle.epoch,
    endIndex: bundle.endIndex,
    orderKey: [bundle.epoch, bundle.endIndex, bundle.bundleId],
    snapshot,
  }
}

export function selectMaxVerifiedBundle(bundles, options = {}) {
  if (!Array.isArray(bundles) || bundles.length === 0) fail('NO_BUNDLES')
  const verified = []
  const rejected = []
  for (let i = 0; i < bundles.length; i++) {
    try {
      const verification = verifyStewardedBundle(bundles[i], options)
      verified.push({ bundle: bundles[i], verification })
    } catch (error) {
      rejected.push({ index: i, code: error.code ?? 'BAD_BUNDLE' })
    }
  }
  if (verified.length === 0) fail('NO_VERIFIED_BUNDLE')
  verified.sort((a, b) => {
    const ka = a.verification.orderKey
    const kb = b.verification.orderKey
    if (ka[0] !== kb[0]) return ka[0] - kb[0]
    if (ka[1] !== kb[1]) return ka[1] - kb[1]
    return ka[2] < kb[2] ? -1 : ka[2] > kb[2] ? 1 : 0
  })
  const best = verified[verified.length - 1]
  return {
    bundle: best.bundle,
    verification: best.verification,
    orderKey: best.verification.orderKey,
    verifiedCount: verified.length,
    rejected,
  }
}

export function shouldSnapshotStewarded({ receiptCount, sizeBytes = 0, maxReceipts = STEWARDED_SUFFIX_LIMIT, maxBytes = null }) {
  if (!Number.isSafeInteger(receiptCount) || receiptCount < 0) fail('BAD_INPUT')
  if (receiptCount >= maxReceipts) return true
  if (maxBytes !== null && sizeBytes >= maxBytes) return true
  return false
}

export function verifyArchiveCopies(copies, expectedSnapshotDigest = null) {
  if (!Array.isArray(copies)) return { valid: false, count: 0, stores: [], code: 'MISSING_ARCHIVE' }
  const valid = []
  for (const copy of copies) {
    if (!copy || typeof copy !== 'object') continue
    if (copy.valid === false) continue
    if (!isHex64(copy.digest)) continue
    if (expectedSnapshotDigest && copy.digest !== expectedSnapshotDigest) continue
    if (copy.bytes) {
      try {
        const parsed = decodeArchive(copy.bytes, { expectedProfileId: copy.profileId })
        if (parsed.digest !== copy.digest) continue
        if (expectedSnapshotDigest && parsed.digest !== expectedSnapshotDigest) continue
      } catch {
        continue
      }
    }
    valid.push(copy)
  }
  const stores = new Set(valid.map((copy, index) => copy.store ?? `copy-${index}`))
  return {
    valid: valid.length >= 2 && stores.size >= 2,
    count: valid.length,
    stores: [...stores].sort(),
    code: valid.length >= 2 && stores.size >= 2 ? 'OK' : 'MISSING_ARCHIVE',
  }
}

export function canDeleteCoveredHotSegments({
  bundle,
  archiveCopies = [],
  freshRestoreVerified = false,
  signedBasePublished = false,
} = {}) {
  if (!bundle) fail('BAD_INPUT')
  const archiveCheck = verifyArchiveCopies(archiveCopies, bundle.snapshotDigest)
  if (!archiveCheck.valid) {
    return {
      delete: false, code: 'MISSING_ARCHIVE', archiveCopies: archiveCheck.count,
      stores: archiveCheck.stores, reason: 'two independently stored archive copies required',
    }
  }
  if (!freshRestoreVerified) {
    return { delete: false, code: 'FRESH_RESTORE_REQUIRED', archiveCopies: archiveCheck.count, stores: archiveCheck.stores }
  }
  if (!signedBasePublished) {
    return { delete: false, code: 'SIGNED_BASE_REQUIRED', archiveCopies: archiveCheck.count, stores: archiveCheck.stores }
  }
  return {
    delete: true, code: 'DELETE_ALLOWED', archiveCopies: archiveCheck.count,
    stores: archiveCheck.stores,
    coveredReceiptIds: [...(bundle.coveredReceiptIds ?? [])].sort(),
    keepPriorBundles: 2,
  }
}

export function rotateStewardedBundles(priorBundles, newBundle, options = {}) {
  const previous = Array.isArray(priorBundles) ? priorBundles : []
  const newKey = [newBundle.epoch, newBundle.endIndex, newBundle.bundleId]
  for (const old of previous) {
    const oldKey = [old.epoch, old.endIndex, old.bundleId]
    if (newKey[0] < oldKey[0]) fail('STALE_EPOCH')
    if (
      newKey[0] === oldKey[0] &&
      (newKey[1] < oldKey[1] || (newKey[1] === oldKey[1] && newKey[2] <= oldKey[2]))
    ) fail('STALE_BUNDLE')
  }
  const combined = [newBundle, ...previous].sort((a, b) => {
    if (a.epoch !== b.epoch) return b.epoch - a.epoch
    if (a.endIndex !== b.endIndex) return b.endIndex - a.endIndex
    return a.bundleId < b.bundleId ? 1 : a.bundleId > b.bundleId ? -1 : 0
  })
  const unique = []
  const seen = new Set()
  for (const bundle of combined) {
    if (seen.has(bundle.bundleId)) continue
    seen.add(bundle.bundleId)
    unique.push(bundle)
  }
  const keepPrior = options.keepPrior ?? 2
  return {
    current: unique[0],
    prior: unique.slice(1, 1 + keepPrior),
    all: unique.slice(0, 1 + keepPrior),
    retired: unique.slice(1 + keepPrior).map((b) => b.bundleId),
  }
}

export function createCoveredLedger(bundle) {
  const coveredReceiptIds = new Set(bundle.coveredReceiptIds ?? [])
  const closedClaims = new Set(bundle.closedClaims ?? [])
  const sequenceFences = new Map()
  for (const fence of bundle.sequenceFences ?? []) {
    const prev = sequenceFences.get(fence.author) ?? -1
    if (fence.seq > prev) sequenceFences.set(fence.author, fence.seq)
  }
  for (const entry of bundle.suffix ?? []) {
    if (['receipt', 'order', 'claim'].includes(entry.kind)) coveredReceiptIds.add(entry.id)
    if (['order', 'claim'].includes(entry.kind)) closedClaims.add(entry.id)
  }
  return {
    epoch: bundle.epoch,
    endIndex: bundle.endIndex,
    coveredReceiptIds,
    closedClaims,
    sequenceFences,
  }
}

export function deliverCoveredRecords(ledger, records, applyRecord = null) {
  const results = []
  let replayed = 0
  let totalPayout = 0
  for (const record of records) {
    if (!record || typeof record.id !== 'string') fail('BAD_RECORD')
    const fence = record.author ? ledger.sequenceFences.get(record.author) : undefined
    const covered =
      ledger.coveredReceiptIds.has(record.id) ||
      ledger.closedClaims.has(record.id) ||
      (fence !== undefined && Number.isSafeInteger(record.seq) && record.seq <= fence)
    if (covered) {
      replayed += 1
      results.push({ id: record.id, replayed: true, applied: false, payout: 0 })
      continue
    }
    let applied = { applied: true, payout: 0 }
    if (applyRecord) applied = applyRecord(record) ?? applied
    let payout = applied.payout ?? 0
    if (applied.applied === false) payout = 0
    if (applied.applied !== false) {
      ledger.coveredReceiptIds.add(record.id)
      if (record.kind === 'order' || record.kind === 'claim') ledger.closedClaims.add(record.id)
      if (record.author && Number.isSafeInteger(record.seq)) {
        const prev = ledger.sequenceFences.get(record.author) ?? -1
        if (record.seq > prev) ledger.sequenceFences.set(record.author, record.seq)
      }
    }
    totalPayout += payout
    results.push({ id: record.id, replayed: false, applied: applied.applied !== false, payout })
  }
  return {
    results,
    replayed,
    applied: results.filter((r) => r.applied).length,
    totalPayout,
  }
}

export function assertNoLegacyReimport(genesis, candidate) {
  const guard = genesis?.reimportGuard
  if (!guard || guard.refuseReimportAsActions !== true) fail('MISSING_REIMPORT_GUARD')
  if (guard.legacySourceDigest && candidate?.legacySourceDigest === guard.legacySourceDigest) {
    fail('LEGACY_REIMPORT_REFUSED')
  }
  return true
}

export { P09Error, fail, canonicalJson, sha256Hex, profileIdOf, intentDomain, validateProfile, RULES_VERSION, TERRAIN_VERSION }
