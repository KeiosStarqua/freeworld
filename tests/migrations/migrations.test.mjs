// P09 checkpoints, archiving and migration tests (FW-028..FW-031).
// Runs the Node JS mirror because local Rust/WASM compilation is prohibited in
// this environment. Synthetic identities only; no network or publication.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import zlib from 'node:zlib'
import { testIdentity } from '../fixtures/identity.mjs'
import { sign as signV1 } from '../../packages/wasm-bindings/src/core.ts'
import {
  canonicalJson, sha256Hex, intentDomain, profileIdOf,
  validateProfile, P09Error,
} from '../../tools/migrate/canonical.mjs'
import { encodeIntent, signIntent } from '../v2/codec.mjs'
import {
  SNAPSHOT_SCHEMA, SNAPSHOT_FORMAT_VERSION, SNAPSHOT_REVISION, REDUCER_ID,
  PROTOCOL_FIXTURE_VERSION, TERRAIN_VERSION, CORE_SECTION_IDS, ARCHIVE_MAGIC,
  CONTAINER_HEADER_BYTES, MAX_SECTION_BYTES, MAX_COMPRESSED_BYTES, MAX_DECODED_BYTES,
  buildSnapshot, parseCanonicalSnapshot, snapshotFromParts, verifySnapshot,
  encodeArchive, decodeArchive, readArchiveFile, readAndVerifyArchiveFile,
  prefixDigest, openCheckpointDecision, createSuccessorAtlas, mergeSuccessorWrites,
  stewardAnchorBody, signStewardAnchor, verifyStewardAnchor, createStewardedBundle,
  verifyStewardedBundle, selectMaxVerifiedBundle, shouldSnapshotStewarded,
  verifyArchiveCopies, canDeleteCoveredHotSegments, rotateStewardedBundles,
  createCoveredLedger, deliverCoveredRecords, resolveStewardedMode,
  emptySections, suffixRecordDigest, makeSuffixRecord, assertNoLegacyReimport,
  OPEN_UNLIMITED_HISTORY_SUPPORTED, P10_EXTENSION_SECTION, P10_EXTENSION_SCHEMA,
  P11_EXTENSION_SECTION, P11_EXTENSION_SCHEMA, P10_ENCOUNTER_STATE_FIELDS,
  P11_PROGRESSION_STATE_FIELDS, buildP10EncounterSection, validateP10EncounterSection,
  buildP11ProgressionSection, validateP11ProgressionSection, freshProgressionSnapshot,
  freshP11ProgressionSection, emptyP10EncounterSection, initialMigrationExtensions,
  toCanonicalSnake,
} from '../../tools/migrate/snapshot-format.mjs'
import {
  writeFileAtomic, activateSnapshot, statusStore, recoverStore, markNewWrites,
  rollbackToPredecessor, readPointerSnapshot, archiveRelativePath, ACTIVE_SCHEMA,
} from '../../tools/migrate/archive-store.mjs'
import {
  verifyLegacyExport, replayLegacyExport, buildMigration, dryRunMigration,
  cutoverMigration, verifyMigrationArtifacts, LEGACY_DOMAIN, LEGACY_ENGINE_PATH,
  LEGACY_ENGINE_SHA256, MIGRATION_REPORT_SCHEMA, MIGRATION_REPORT_REVISION, MIGRATION_OWNER,
} from '../../tools/migrate/legacy-migration.mjs'
import {
  ReplayIndex, makeCheckpoint, validateCheckpoint, outcomeJson, prefixDigest as p03PrefixDigest,
} from '../convergence/index.mjs'
import { referenceReplay, stateRoots } from '../v2/reference.mjs'
import {
  newEconomy, ensurePlayer, mintGenesis, offer, buy, cancel, grantSourceReward,
  sourceReceiptBody, accountBalance, ACCOUNT, balanceReport, assertConservation,
  visibleInventory, groupInternalSupply, setOrderHidden, operatorTickBody,
} from '../economy/economy.mjs'
import {
  EncounterBook, validateRegistry as validateEncounterRegistry, snapshotEncounter,
  restoreEncounter, journalEntry as encounterJournalEntry, snapshotFields as encounterSnapshotFields,
} from '../../packages/encounters/src/index.ts'
import {
  PROGRESSION_STATE_FIELDS, createProgression, validateContent as validateProgressionContent,
  snapshotProgression, restoreProgression, applyEffect, applyEncounterOutcome,
  contributeProject, advanceSeason, getPlayerProgress, rewardReceiptFor, claimReward,
  progressionSnapshotFields,
} from '../progression/progression.mjs'

const WRITE = process.env.P09_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P09')
if (WRITE) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidence(name, data) {
  if (!WRITE) return
  const body = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'
  fs.writeFileSync(path.join(evidenceDir, name), body)
}

const profileFixture = JSON.parse(fs.readFileSync('tests/fixtures/v2/profile.json', 'utf8')).profile
const OPEN_PROFILE = {
  rules_version: profileFixture.rules_version,
  atlas_namespace: profileFixture.atlas_namespace,
  terrain_version: profileFixture.terrain_version,
  profile_type: 'open',
  seed: profileFixture.seed,
  yield_rate: profileFixture.yield_rate,
  grow: profileFixture.grow,
  commons: profileFixture.commons,
}
const STEWARDED_PROFILE = {
  ...OPEN_PROFILE,
  atlas_namespace: 'p09-steward-test',
  profile_type: 'stewarded',
}
const alice = await testIdentity('p09/alice')
const bob = await testIdentity('p09/bob')
const operator = await testIdentity('p09/operator')
const otherOperator = await testIdentity('p09/other-operator')
const rewardAuthority = await testIdentity('p09/reward-authority')
const legacyExtra = await testIdentity('p09/legacy-extra')

function tempDir(prefix = 'p09-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function protocolRootAt(profileId, gameRoot, order, records, heads) {
  const recordsValue = Object.entries(records)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, outcome]) => [id, outcome])
  const headsValue = Object.entries(heads)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([author, head]) => [author, String(head.seq), head.id])
  return sha256Hex(canonicalJson([
    'protocol-root', 2, profileId, gameRoot, order, recordsValue, headsValue,
  ]))
}

function snapshotFromCheckpoint(profile, cp, options = {}) {
  const pid = profileIdOf(profile)
  const gameRoot = sha256Hex(canonicalJson(cp.game))
  const records = {}
  for (const [id, outcome] of cp.records) records[id] = outcomeJson(outcome)
  const heads = {}
  for (const [author, head] of cp.heads) heads[author] = { seq: head.seq, id: head.id }
  const protocolRoot = protocolRootAt(pid, gameRoot, cp.order, records, heads)
  const sections = emptySections()
  sections.game_projection = structuredClone(cp.game)
  sections.ordered_records = {
    order: [...cp.order],
    ordered: cp.ordered.map(([depth, id]) => [depth, id]),
    records: Object.entries(records).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  }
  sections.actor_sequence_heads = Object.entries(heads)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([author, head]) => ({ author, seq: head.seq, headId: head.id }))
  sections.unresolved_dependencies = {}
  for (const [id, value] of Object.entries(options.sections ?? {})) sections[id] = value
  return buildSnapshot({
    profile,
    atlasKey: options.atlasKey ?? 'atlas-p09-test',
    sourceRelease: options.sourceRelease ?? 'freeworld-v0.2-p09',
    epoch: options.epoch ?? 0,
    prefixLength: cp.length,
    prefixDigest: cp.prefix_digest,
    gameRoot,
    protocolRoot,
    previousSnapshotDigest: options.previousSnapshotDigest ?? null,
    coverage: options.coverage ?? undefined,
    anchor: options.anchor ?? null,
    sections,
  })
}

function snapshotFromState(profile, index, options = {}) {
  const pid = profileIdOf(profile)
  const gameRoot = sha256Hex(canonicalJson(index.state.game))
  const records = {}
  for (const [id, outcome] of index.state.records) records[id] = outcomeJson(outcome)
  const heads = {}
  for (const [author, head] of index.state.heads) heads[author] = { seq: head.seq, id: head.id }
  const protocolRoot = protocolRootAt(pid, gameRoot, index.state.order, records, heads)
  const sections = emptySections()
  sections.game_projection = structuredClone(index.state.game)
  sections.ordered_records = {
    order: [...index.state.order],
    ordered: index.index.ordered.map(([depth, id]) => [depth, id]),
    records: Object.entries(records).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  }
  sections.actor_sequence_heads = Object.entries(heads)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([author, head]) => ({ author, seq: head.seq, headId: head.id }))
  sections.unresolved_dependencies = Object.fromEntries(
    [...index.index.missing.entries()].map(([id, missing]) => [id, [...missing].sort()]),
  )
  for (const [id, value] of Object.entries(options.sections ?? {})) sections[id] = value
  return buildSnapshot({
    profile,
    atlasKey: options.atlasKey ?? 'atlas-p09-test',
    sourceRelease: options.sourceRelease ?? 'freeworld-v0.2-p09',
    epoch: options.epoch ?? 0,
    prefixLength: index.state.order.length,
    prefixDigest: prefixDigest(pid, index.state.order),
    gameRoot,
    protocolRoot,
    previousSnapshotDigest: options.previousSnapshotDigest ?? null,
    coverage: options.coverage ?? {
      kind: profile.profile_type === 'stewarded' ? 'stewarded-base' : 'open-checkpoint',
      startIndex: 0,
      endIndex: index.state.order.length,
      recordCount: index.state.order.length,
      orderedIdsDigest: prefixDigest(pid, index.state.order),
      coveredRecordDigest: null,
      suffixLimit: profile.profile_type === 'stewarded' ? 256 : null,
    },
    anchor: options.anchor ?? null,
    sections,
  })
}

function checkpointFromSnapshot(snapshot, profile) {
  const sec = snapshot.sections
  const game = structuredClone(sec.game_projection)
  const orderedRecords = sec.ordered_records ?? { order: [], ordered: [], records: [] }
  const records = new Map()
  for (const [id, encoded] of orderedRecords.records ?? []) {
    if (encoded[0] === 'applied') records.set(id, { kind: 'applied', effects: [...encoded[1]] })
    else if (encoded[0] === 'rejected') records.set(id, { kind: 'rejected', code: encoded[1] })
    else records.set(id, { kind: 'pending', missing: [...encoded[1]] })
  }
  const heads = new Map()
  for (const entry of sec.actor_sequence_heads ?? []) {
    heads.set(entry.author, { seq: entry.seq, id: entry.headId })
  }
  return makeCheckpoint(
    profile,
    snapshot.header.prefixLength,
    snapshot.header.prefixDigest,
    orderedRecords.order ?? [],
    orderedRecords.ordered ?? [],
    game,
    heads,
    records,
  )
}

async function signV2(identity, profile, fields) {
  const intent = {
    domain: intentDomain(profile),
    author: identity.pk,
    seq: fields.seq,
    prev_author: fields.prev_author ?? null,
    basis: fields.basis ?? null,
    realm: fields.realm ?? 'haven',
    action: fields.action,
  }
  const encoded = encodeIntent(profile, intent)
  const packet = await signIntent(identity, profile, intent)
  return { packet, id: encoded.id, intent }
}

async function signMessage(identity, message) {
  const sig = await crypto.webcrypto.subtle.sign(
    'Ed25519', identity.key, new TextEncoder().encode(message),
  )
  return Buffer.from(sig).toString('hex')
}

function seedEconomics(profileType = 'open', extra = {}) {
  const profile = { ...OPEN_PROFILE, profile_type: profileType }
  const state = newEconomy(profile, extra)
  ensurePlayer(state, alice.pk, 'haven')
  ensurePlayer(state, bob.pk, 'haven')
  return state
}

function economySections(state) {
  const ordersOpen = {}
  const ordersClosed = {}
  const escrow = {}
  for (const [id, order] of Object.entries(state.orders)) {
    if (order.status === 'open') ordersOpen[id] = structuredClone(order)
    else ordersClosed[id] = structuredClone(order)
  }
  for (const [group, accounts] of Object.entries(state.balances)) {
    for (const [account, bag] of Object.entries(accounts)) {
      if (account.startsWith('escrow:')) {
        if (!escrow[group]) escrow[group] = {}
        escrow[group][account] = structuredClone(bag)
      }
    }
  }
  return {
    inventory_groups: {
      mode: structuredClone(state.mode),
      manifest: structuredClone(state.manifest),
      operatorKey: state.operatorKey,
      rewardAuthority: state.rewardAuthority,
      openWaterCost: state.openWaterCost,
      assets: structuredClone(state.assets),
      groups: structuredClone(state.groups),
      realms: structuredClone(state.realms),
      players: structuredClone(state.players),
      balances: structuredClone(state.balances),
      opening: structuredClone(state.opening),
      metrics: structuredClone(state.metrics),
    },
    open_escrow: { orders: ordersOpen, balances: escrow },
    closed_orders: {
      orders: ordersClosed,
      terminalOrders: structuredClone(state.terminalOrders),
    },
    economy_tombstones: {
      terminalOrders: structuredClone(state.terminalOrders),
      usedReceipts: structuredClone(state.usedReceipts),
      harvestReceipts: structuredClone(state.harvestReceipts),
      gathered: structuredClone(state.gathered),
    },
    crops_cleared_generations: {
      plants: structuredClone(state.plants),
      structures: structuredClone(state.structures),
      gathered: structuredClone(state.gathered),
      harvestReceipts: structuredClone(state.harvestReceipts),
      realmGenerations: Object.fromEntries(
        Object.entries(state.realms).map(([id, realm]) => [id, realm.generation]),
      ),
    },
    custom_definitions: { designs: structuredClone(state.designs) },
    project_receipts: {},
  }
}

function economyFromSections(sections) {
  const inv = sections.inventory_groups
  const state = {
    version: 1,
    mode: structuredClone(inv.mode),
    manifest: structuredClone(inv.manifest),
    operatorKey: inv.operatorKey,
    rewardAuthority: inv.rewardAuthority,
    openWaterCost: inv.openWaterCost,
    assets: structuredClone(inv.assets),
    groups: structuredClone(inv.groups),
    realms: structuredClone(inv.realms),
    players: structuredClone(inv.players),
    balances: structuredClone(inv.balances),
    opening: structuredClone(inv.opening),
    metrics: structuredClone(inv.metrics),
    orders: {
      ...structuredClone(sections.open_escrow.orders),
      ...structuredClone(sections.closed_orders.orders ?? {}),
    },
    terminalOrders: structuredClone(sections.economy_tombstones.terminalOrders),
    plants: structuredClone(sections.crops_cleared_generations.plants),
    structures: structuredClone(sections.crops_cleared_generations.structures),
    gathered: structuredClone(sections.crops_cleared_generations.gathered),
    harvestReceipts: structuredClone(sections.crops_cleared_generations.harvestReceipts),
    usedReceipts: structuredClone(sections.economy_tombstones.usedReceipts),
    designs: structuredClone(sections.custom_definitions.designs),
  }
  return state
}

function sumInventory(state, group) {
  const out = {}
  for (const accounts of Object.values(state.balances[group] ?? {})) {
    for (const [asset, amount] of Object.entries(accounts)) {
      out[asset] = (out[asset] || 0) + amount
    }
  }
  return Object.fromEntries(Object.entries(out).sort())
}

function escrowTotals(state, group) {
  const out = {}
  for (const [account, bag] of Object.entries(state.balances[group] ?? {})) {
    if (!account.startsWith('escrow:')) continue
    for (const [asset, amount] of Object.entries(bag)) out[asset] = (out[asset] || 0) + amount
  }
  return Object.fromEntries(Object.entries(out).sort())
}

// --- Snapshot format & archive corruption/limits ---------------------------

test('P09 snapshot format: canonical sections, compression, bounds and forbidden fields', () => {
  const sections = emptySections()
  sections.ordered_records = { order: [], ordered: [], records: [] }
  sections.game_projection = { players: {}, realms: {}, designs: {}, history: [] }
  sections.actor_sequence_heads = []
  sections.land = { note: 'canonical' }
  const pid = profileIdOf(OPEN_PROFILE)
  const pd = p03PrefixDigest(pid, [])
  const baseInput = {
    profile: OPEN_PROFILE,
    atlasKey: 'AtlasKey-P09',
    sourceRelease: 'freeworld-v0.2-p09',
    epoch: 0,
    prefixLength: 0,
    prefixDigest: pd,
    gameRoot: sha256Hex('game-root-empty'),
    protocolRoot: sha256Hex('protocol-root-empty'),
    sections,
  }
  const snapA = buildSnapshot(baseInput)
  const snapB = buildSnapshot(baseInput)
  assert.equal(snapA.digest, snapB.digest)
  assert.equal(snapA.digest, sha256Hex(snapA.canonicalBytes))
  assert.equal(snapA.header.schema, SNAPSHOT_SCHEMA)
  assert.equal(snapA.header.formatVersion, SNAPSHOT_FORMAT_VERSION)
  assert.equal(snapA.header.snapshotRevision, SNAPSHOT_REVISION)
  assert.equal(snapA.header.reducerId, REDUCER_ID)
  assert.equal(snapA.header.protocolFixtureVersion, PROTOCOL_FIXTURE_VERSION)
  assert.equal(snapA.header.terrainVersion, TERRAIN_VERSION)
  assert.equal(snapA.header.domain, intentDomain(OPEN_PROFILE))
  assert.deepEqual(snapA.header.sections.map((s) => s.id), [...CORE_SECTION_IDS].sort())
  assert.equal(snapA.header.coverage.kind, 'open-checkpoint')
  assert.equal(snapA.header.previousSnapshotDigest, null)
  assert.equal(OPEN_UNLIMITED_HISTORY_SUPPORTED, false)

  // Deterministic previous snapshot chain.
  const snapChained = buildSnapshot({
    ...baseInput,
    prefixLength: 1,
    prefixDigest: p03PrefixDigest(pid, ['a'.repeat(64)]),
    coverage: {
      kind: 'open-checkpoint', startIndex: 0, endIndex: 1, recordCount: 1,
      orderedIdsDigest: p03PrefixDigest(pid, ['a'.repeat(64)]),
      coveredRecordDigest: null, suffixLimit: null,
    },
    previousSnapshotDigest: snapA.digest,
  })
  assert.equal(verifySnapshot(snapChained, { expectedPreviousDigest: snapA.digest }).header.previousSnapshotDigest, snapA.digest)
  assert.throws(() => verifySnapshot(snapChained, { expectedPreviousDigest: snapA.digest.replace(/^./, '0') }), (e) => e.code === 'BAD_PREVIOUS_DIGEST')

  // Forbidden state: private keys / presence / personal prefs are rejected.
  const badKey = { ...sections, land: { privateKey: 'x' } }
  assert.throws(() => buildSnapshot({ ...baseInput, sections: badKey }), (e) => e.code === 'FORBIDDEN_FIELD')
  const badSection = { ...sections, presence: {} }
  assert.throws(() => buildSnapshot({ ...baseInput, sections: badSection }), (e) => e.code === 'FORBIDDEN_SECTION' || e.code === 'UNKNOWN_SECTION')
  const { land: _land, ...missingCore } = sections
  assert.throws(() => buildSnapshot({ ...baseInput, sections: missingCore }), (e) => e.code === 'MISSING_SECTION')

  // Extension hooks for P10/P11 are explicit, sorted and schema-validated.
  const progressionRegistry = JSON.parse(fs.readFileSync('content/seasons/registry.json', 'utf8'))
  const p10Empty = emptyP10EncounterSection()
  const p11Empty = freshP11ProgressionSection({ profileId: pid, profileType: 'open', registry: progressionRegistry })
  validateP10EncounterSection(p10Empty)
  validateP11ProgressionSection(p11Empty)
  assert.equal(p10Empty.schema, P10_EXTENSION_SCHEMA)
  assert.equal(p11Empty.schema, P11_EXTENSION_SCHEMA)
  assert.deepEqual(p10Empty.fields, [...P10_ENCOUNTER_STATE_FIELDS])
  assert.deepEqual(p11Empty.fields, [...P11_PROGRESSION_STATE_FIELDS])
  assert.equal(p11Empty.profile_id, pid)
  const extSections = { ...sections, [P10_EXTENSION_SECTION]: p10Empty, [P11_EXTENSION_SECTION]: p11Empty }
  const extSnap = buildSnapshot({
    ...baseInput,
    sections: extSections,
    extensions: [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION],
  })
  assert.deepEqual(extSnap.header.extensions, [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION])
  assert.throws(() => buildSnapshot({ ...baseInput, sections: extSections }), (e) => e.code === 'BAD_EXTENSION')
  assert.throws(
    () => buildSnapshot({
      ...baseInput,
      sections: { ...sections, [P10_EXTENSION_SECTION]: p10Empty },
      extensions: [P10_EXTENSION_SECTION, 'ext.p11.extra'],
    }),
    (e) => e.code === 'BAD_EXTENSION',
  )
  // Missing/unknown P10/P11 extension fields are rejected before encoding.
  assert.throws(
    () => buildP10EncounterSection({ encounters: { ['a'.repeat(64)]: { id: 'a'.repeat(64) } }, activeByActor: {} }),
    (e) => e.code === 'BAD_EXTENSION_PAYLOAD',
  )
  assert.throws(
    () => buildSnapshot({
      ...baseInput,
      sections: { ...extSections, [P10_EXTENSION_SECTION]: { ...p10Empty, encounters: { ['a'.repeat(64)]: { id: 'a'.repeat(64) } } } },
      extensions: [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION],
    }),
    (e) => e.code === 'BAD_EXTENSION_PAYLOAD',
  )
  assert.throws(
    () => buildP11ProgressionSection({ ...freshProgressionSnapshot({ profileId: pid, registry: progressionRegistry }), extra: true }),
    (e) => e.code === 'BAD_EXTENSION_PAYLOAD',
  )
  const missingSeason = freshProgressionSnapshot({ profileId: pid, registry: progressionRegistry })
  delete missingSeason.seasonId
  assert.throws(
    () => buildP11ProgressionSection(missingSeason),
    (e) => e.code === 'BAD_EXTENSION_PAYLOAD',
  )
  assert.equal(canonicalJson(toCanonicalSnake({ seasonIndex: 1, mode: { p05Enabled: true } })),
    canonicalJson({ season_index: 1, mode: { p05_enabled: true } }))

  // Compression is only a file container: canonical digest is unchanged.
  const rawArchive = encodeArchive(snapA, { compression: 'none' })
  const gzipArchive = encodeArchive(snapA, { compression: 'gzip' })
  const decodedRaw = decodeArchive(rawArchive)
  const decodedGzip = decodeArchive(gzipArchive)
  assert.equal(decodedRaw.digest, snapA.digest)
  assert.equal(decodedGzip.digest, snapA.digest)
  assert.equal(decodedGzip.archive.compression, 'gzip')
  assert.equal(decodedRaw.canonicalBytes.equals(decodedGzip.canonicalBytes), true)
  assert.equal(rawArchive.subarray(0, 8).equals(ARCHIVE_MAGIC), true)
  assert.equal(rawArchive.length >= CONTAINER_HEADER_BYTES, true)

  // Truncation / trailing bytes / bad magic / corrupted canonical digest.
  assert.throws(() => decodeArchive(rawArchive.subarray(0, 10)), (e) => e.code === 'TRUNCATED')
  assert.throws(() => decodeArchive(rawArchive.subarray(0, rawArchive.length - 3)), (e) => e.code === 'TRAILING_BYTES')
  const magicBad = Buffer.from(rawArchive)
  magicBad[0] ^= 0xff
  assert.throws(() => decodeArchive(magicBad), (e) => e.code === 'BAD_MAGIC')
  const digestBad = Buffer.from(rawArchive)
  digestBad[20] ^= 0xff
  assert.throws(() => decodeArchive(digestBad), (e) => e.code === 'BAD_CANONICAL_DIGEST')

  // Corrupted section bytes inside canonical framing is caught by section digest.
  const parsed = parseCanonicalSnapshot(snapA.canonicalBytes)
  assert.equal(parsed.digest, snapA.digest)
  const mutated = Buffer.from(snapA.canonicalBytes)
  const pos = mutated.lastIndexOf(Buffer.from('"canonical"'))
  assert.ok(pos > 0)
  mutated[pos + 1] = '_'.charCodeAt(0)
  assert.throws(() => parseCanonicalSnapshot(mutated), (e) => e.code === 'BAD_SECTION_DIGEST')

  // Wrong atlas/profile/type/fixture checks.
  assert.throws(() => verifySnapshot(snapA, { expectedAtlasKey: 'other-atlas' }), (e) => e.code === 'WRONG_ATLAS')
  assert.throws(() => verifySnapshot(snapA, { expectedProfileId: 'f'.repeat(64) }), (e) => e.code === 'WRONG_PROFILE')
  assert.throws(() => verifySnapshot(snapA, { expectedProfileType: 'stewarded' }), (e) => e.code === 'WRONG_PROFILE_TYPE')
  assert.throws(() => verifySnapshot(snapA, { expectedFixtureVersion: 2 }), (e) => e.code === 'WRONG_FIXTURE_VERSION')

  // Decompression limit: never allocate/decode beyond declared limit.
  const bigSections = { ...sections, land: { blob: 'a'.repeat(300_000) } }
  const bigSnap = buildSnapshot({ ...baseInput, sections: bigSections })
  const bigGzip = encodeArchive(bigSnap, { compression: 'gzip' })
  assert.throws(
    () => decodeArchive(bigGzip, { limits: { maxDecodedBytes: 1024 } }),
    (e) => e.code === 'DECODE_LIMIT',
  )
  assert.throws(
    () => decodeArchive(bigGzip, { limits: { maxCompressedBytes: 16 } }),
    (e) => e.code === 'TOO_LARGE',
  )
  assert.throws(
    () => buildSnapshot({ ...baseInput, sections: { ...sections, land: { blob: 'a'.repeat(MAX_SECTION_BYTES + 1) } } }),
    (e) => e.code === 'TOO_LARGE',
  )
  const crafted = Buffer.from(bigGzip)
  crafted.writeUInt32BE(MAX_DECODED_BYTES + 1, 12)
  assert.throws(() => decodeArchive(crafted), (e) => e.code === 'DECODE_LIMIT')

  // Bounded file reads: archive file roundtrip and truncated file.
  const dir = tempDir('p09-format-')
  const file = path.join(dir, 'test.snapshot')
  fs.writeFileSync(file, gzipArchive)
  const fromFile = readAndVerifyArchiveFile(file)
  assert.equal(fromFile.digest, snapA.digest)
  assert.equal(readArchiveFile(file).length, gzipArchive.length)
  assert.throws(() => readArchiveFile(file, { limits: { maxCompressedBytes: 1 } }), (e) => e.code === 'TOO_LARGE')
  fs.writeFileSync(file, gzipArchive.subarray(0, 20))
  assert.throws(() => readAndVerifyArchiveFile(file), (e) => e.code === 'TRUNCATED')

  // snapshotFromParts roundtrips JSON-friendly bundle snapshot parts.
  const partsSnap = snapshotFromParts(parsed.header, parsed.sections)
  assert.equal(partsSnap.digest, snappedDigest(snapA))

  writeEvidence('snapshot-format-checks.json', {
    snapshotDigest: snapA.digest,
    canonicalBytes: snapA.canonicalBytes.length,
    rawArchiveBytes: rawArchive.length,
    gzipArchiveBytes: gzipArchive.length,
    sectionCount: snapA.header.sections.length,
    coreSections: CORE_SECTION_IDS.length,
    errorsChecked: [
      'TRUNCATED', 'TRAILING_BYTES', 'BAD_MAGIC', 'BAD_CANONICAL_DIGEST',
      'BAD_SECTION_DIGEST', 'WRONG_ATLAS', 'WRONG_PROFILE', 'WRONG_PROFILE_TYPE',
      'WRONG_FIXTURE_VERSION', 'DECODE_LIMIT', 'TOO_LARGE', 'FORBIDDEN_FIELD',
      'FORBIDDEN_SECTION', 'MISSING_SECTION', 'BAD_EXTENSION', 'BAD_EXTENSION_PAYLOAD',
      'BAD_PREVIOUS_DIGEST',
    ],
  })
})

function snappedDigest(s) {
  return s.digest ?? sha256Hex(s.canonicalBytes)
}

// --- FW-028: legacy map migration ------------------------------------------

test('FW-028 migrate legacy map twice including open offer; identical genesis, claims reconciled, legacy unchanged', async () => {
  const legacyPath = path.resolve('examples/Reed-Landing.json')
  const legacyBefore = fs.readFileSync(legacyPath)
  const legacySha = sha256Hex(legacyBefore)

  // Pinned legacy engine verify/classification: all 41 applied, open offer present.
  const exportData = verifyLegacyExport(legacyBefore, { expectedDomain: LEGACY_DOMAIN })
  assert.equal(exportData.eventCount, 41)
  assert.equal(exportData.presenceExcluded, 0)
  const replay = await replayLegacyExport(exportData)
  assert.equal(sha256Hex(fs.readFileSync(LEGACY_ENGINE_PATH)), LEGACY_ENGINE_SHA256)
  assert.equal(replay.classification.appliedCount, 41)
  assert.equal(replay.classification.rejectedCount, 0)
  assert.equal(replay.classification.pendingCount, 0)
  assert.equal(Object.keys(replay.view.rejected).length, 0)
  assert.equal(replay.view.game.history.length, 41)
  const legacyTrades = Object.values(replay.view.game.realms.haven.trades)
  assert.equal(legacyTrades.length, 1)
  assert.deepEqual(
    [legacyTrades[0].give, legacyTrades[0].n, legacyTrades[0].want, legacyTrades[0].count, legacyTrades[0].title],
    ['crystal', 1, 'wood', 1, 'A log for the ferryman'],
  )

  // Dry-run twice: deterministic report/genesis/diff, no writes.
  const dry1 = await dryRunMigration({ legacyFile: legacyPath, profileType: 'open', sourceRelease: 'freeworld-v0.2-p09' })
  const dry2 = await dryRunMigration({ legacyFile: legacyPath, profileType: 'open', sourceRelease: 'freeworld-v0.2-p09' })
  assert.equal(dry1.dryRun, true)
  assert.deepEqual(dry1.writes, [])
  assert.equal(canonicalJson(dry1.report), canonicalJson(dry2.report))
  assert.equal(canonicalJson(dry1.genesis), canonicalJson(dry2.genesis))
  assert.equal(dry1.report.reportDigest, dry2.report.reportDigest)
  assert.equal(dry1.report.genesisRoot, dry2.report.genesisRoot)
  assert.equal(dry1.report.schema, MIGRATION_REPORT_SCHEMA)
  assert.equal(dry1.report.revision, MIGRATION_REPORT_REVISION)
  assert.equal(dry1.report.owner, MIGRATION_OWNER)
  assert.deepEqual(
    dry1.report.extensionHooks.sections.map((entry) => entry.id),
    [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION],
  )
  validateP10EncounterSection(dry1.genesis.state.extensions[P10_EXTENSION_SECTION])
  validateP11ProgressionSection(dry1.genesis.state.extensions[P11_EXTENSION_SECTION])
  assert.equal(dry1.genesis.state.extensions[P11_EXTENSION_SECTION].profile_id, dry1.report.target.profileId)
  assert.equal(dry1.report.mapping.extensionSections.length, 2)
  assert.equal(dry1.report.legacy.sha256, legacySha)
  assert.equal(dry1.report.claims.appliedEvents, 41)
  assert.equal(dry1.report.claims.claimsReconciled, true)
  assert.equal(dry1.report.claims.bagReconciled, true)
  assert.equal(dry1.report.claims.escrowReconciled, true)
  assert.equal(dry1.report.claims.openOfferPresent, true)
  assert.equal(dry1.report.claims.ownerCounts.openOrders, 1)
  assert.equal(dry1.report.mapping.openOrderTitlePreservation, true)
  assert.equal(dry1.report.mapping.reSignsLegacyIntents, false)
  assert.equal(dry1.report.mapping.silentMintPerRealm, false)
  assert.equal(dry1.genesis.state.openOrders.length, 1)
  const openOrder = dry1.genesis.state.openOrders[0]
  assert.equal(openOrder.give, 'crystal')
  assert.equal(openOrder.n, 1)
  assert.equal(openOrder.want, 'wood')
  assert.equal(openOrder.count, 1)
  assert.equal(openOrder.title, 'A log for the ferryman')
  assert.equal(openOrder.id, `legacy:v1:order:${openOrder.legacyId}`)
  assert.equal(dry1.genesis.state.openEscrow[openOrder.id].asset, 'crystal')
  assert.equal(dry1.genesis.state.openEscrow[openOrder.id].amount, 1)
  assert.equal(dry1.genesis.state.mapping?.reSignsLegacyIntents, undefined)
  assert.equal(dry1.genesis.reimportGuard.refuseReimportAsActions, true)
  assert.throws(
    () => assertNoLegacyReimport(dry1.genesis, { legacySourceDigest: legacySha }),
    (e) => e.code === 'LEGACY_REIMPORT_REFUSED',
  )

  // Cutover twice: first writes new v2 namespace only; second is idempotent.
  const outDir = tempDir('p09-migrate-open-')
  const cut1 = await cutoverMigration({
    legacyFile: legacyPath, outDir, profileType: 'open',
    sourceRelease: 'freeworld-v0.2-p09', confirmCutover: true,
  })
  assert.equal(cut1.cutover, true)
  assert.equal(cut1.alreadyMigrated, false)
  assert.equal(cut1.writes.length, 3)
  assert.equal(cut1.legacyUnchanged, true)
  assert.equal(cut1.publicDeployment, false)
  const expectTargetDir = path.join(outDir, dry1.report.target.profileId)
  assert.equal(cut1.targetDir, expectTargetDir)
  const reportAfter1 = fs.readFileSync(path.join(expectTargetDir, 'report.json'))
  const genesisAfter1 = fs.readFileSync(path.join(expectTargetDir, 'genesis.json'))
  const cut2 = await cutoverMigration({
    legacyFile: legacyPath, outDir, profileType: 'open',
    sourceRelease: 'freeworld-v0.2-p09', confirmCutover: true,
  })
  assert.equal(cut2.alreadyMigrated, true)
  assert.deepEqual(cut2.writes, [])
  assert.equal(cut2.reportDigest, cut1.reportDigest)
  assert.equal(cut2.genesisRoot, cut1.genesisRoot)
  assert.equal(fs.readFileSync(path.join(expectTargetDir, 'report.json')).equals(reportAfter1), true)
  assert.equal(fs.readFileSync(path.join(expectTargetDir, 'genesis.json')).equals(genesisAfter1), true)
  const verified = verifyMigrationArtifacts(expectTargetDir, { legacyFile: legacyPath })
  assert.equal(verified.verified, true)
  assert.equal(verified.reportDigest, dry1.report.reportDigest)
  assert.equal(verified.genesisRoot, dry1.report.genesisRoot)
  assert.equal(verified.active.publicDeployment, false)
  assert.equal(fs.readFileSync(legacyPath).equals(legacyBefore), true)
  assert.equal(sha256Hex(fs.readFileSync(legacyPath)), legacySha)

  // Clean refusal: unresolved pending input / bad signature / wrong domain write nothing.
  const orphanParent = 'f'.repeat(32)
  const orphan = await signV1(legacyExtra, LEGACY_DOMAIN, 'haven', orphanParent, { Name: 'Orphan' })
  const orphanFile = path.join(outDir, 'orphan.json')
  fs.writeFileSync(orphanFile, JSON.stringify({ domain: LEGACY_DOMAIN, events: [...JSON.parse(legacyBefore.toString()).events, orphan] }))
  const orphanBefore = fs.readFileSync(orphanFile)
  await assert.rejects(
    dryRunMigration({ legacyFile: orphanFile, profileType: 'open' }),
    (e) => e.code === 'UNRESOLVED_INPUTS',
  )
  await assert.rejects(
    cutoverMigration({ legacyFile: orphanFile, outDir: tempDir('p09-refuse-'), profileType: 'open', confirmCutover: true }),
    (e) => e.code === 'UNRESOLVED_INPUTS',
  )
  assert.equal(fs.readFileSync(orphanFile).equals(orphanBefore), true)
  const badSigFile = path.join(outDir, 'bad-sig.json')
  const legacyData = JSON.parse(legacyBefore.toString())
  const badEvents = structuredClone(legacyData.events)
  badEvents[0].s = badEvents[0].s.replace(/^./, badEvents[0].s[0] === '0' ? '1' : '0')
  fs.writeFileSync(badSigFile, JSON.stringify({ ...legacyData, events: badEvents }))
  await assert.rejects(
    dryRunMigration({ legacyFile: badSigFile, profileType: 'open' }),
    (e) => e.code === 'BAD_LEGACY_SIGNATURE',
  )
  await assert.rejects(
    dryRunMigration({ legacyFile: path.join(outDir, 'missing.json'), profileType: 'open' }),
    (e) => e.code === 'BAD_LEGACY_EXPORT',
  )

  // Double migration conflict: same target profile with different legacy content fails before writing.
  const extraParent = replay.view.tip
  const extra = await signV1(legacyExtra, LEGACY_DOMAIN, 'haven', extraParent, { Name: 'Extra' })
  const conflictFile = path.join(outDir, 'conflict.json')
  fs.writeFileSync(conflictFile, JSON.stringify({ domain: LEGACY_DOMAIN, events: [...legacyData.events, extra] }))
  await assert.rejects(
    cutoverMigration({ legacyFile: conflictFile, outDir, profileType: 'open', sourceRelease: 'freeworld-v0.2-p09', confirmCutover: true }),
    (e) => e.code === 'MIGRATION_CONFLICT',
  )
  assert.equal(fs.readFileSync(path.join(expectTargetDir, 'report.json')).equals(reportAfter1), true)
  assert.equal(fs.readFileSync(path.join(expectTargetDir, 'genesis.json')).equals(genesisAfter1), true)
  await assert.rejects(
    cutoverMigration({ legacyFile: legacyPath, outDir: tempDir('p09-noconfirm-'), profileType: 'open', confirmCutover: false }),
    (e) => e.code === 'CONFIRM_REQUIRED',
  )

  // Both profiles: Stewarded migration is explicit, not an automatic upgrade.
  const stewDir = tempDir('p09-migrate-stew-')
  const stewDry = await dryRunMigration({ legacyFile: legacyPath, profileType: 'stewarded' })
  assert.equal(stewDry.report.target.profileType, 'stewarded')
  assert.notEqual(stewDry.report.target.profileId, dry1.report.target.profileId)
  assert.equal(stewDry.report.claims.claimsReconciled, true)
  const stewCut = await cutoverMigration({ legacyFile: legacyPath, outDir: stewDir, profileType: 'stewarded', confirmCutover: true })
  assert.equal(stewCut.legacyUnchanged, true)
  assert.equal(fs.readFileSync(legacyPath).equals(legacyBefore), true)

  writeEvidence('fw-028.json', {
    status: 'PASS',
    profile: ['open', 'stewarded'],
    legacy: {
      path: 'examples/Reed-Landing.json', sha256: legacySha,
      events: 41, applied: 41, rejected: 0, pending: 0,
      openOffer: {
        id: openOrder.id, give: openOrder.give, n: openOrder.n,
        want: openOrder.want, count: openOrder.count, title: openOrder.title,
        escrow: dry1.genesis.state.openEscrow[openOrder.id],
      },
    },
    openProfileId: dry1.report.target.profileId,
    stewardedProfileId: stewDry.report.target.profileId,
    openGenesisRoot: dry1.report.genesisRoot,
    openReportDigest: dry1.report.reportDigest,
    stewardedGenesisRoot: stewDry.report.genesisRoot,
    claims: dry1.report.claims,
    migrationDiff: dry1.diff,
    identicalRepeat: true,
    idempotentCutover: cut2.alreadyMigrated,
    doubleMigrationConflict: 'MIGRATION_CONFLICT',
    cleanRefusals: ['UNRESOLVED_INPUTS', 'BAD_LEGACY_SIGNATURE', 'BAD_LEGACY_EXPORT', 'CONFIRM_REQUIRED'],
    legacyUnchanged: fs.readFileSync(legacyPath).equals(legacyBefore),
    writes: cut1.writes.map((p) => path.relative(outDir, p)),
  })
})

// --- FW-029: archive truncation/interrupted replacement/recovery/rollback --

test('FW-029 truncate archive and interrupt atomic replacement: no invalid activation, good predecessor retained', () => {
  const pid = profileIdOf(OPEN_PROFILE)
  const mk = (prefixLength, epoch, prev, landValue) => {
    const ids = Array.from({ length: prefixLength }, (_, i) => (i + 1).toString(16).padStart(64, '0'))
    const sections = emptySections()
    sections.land = { label: landValue }
    sections.game_projection = { players: {}, realms: {}, designs: {}, history: [] }
    sections.ordered_records = { order: ids, ordered: ids.map((id) => [1, id]), records: [] }
    sections.actor_sequence_heads = []
    return buildSnapshot({
      profile: OPEN_PROFILE,
      atlasKey: 'atlas-p09-store',
      epoch,
      prefixLength,
      prefixDigest: p03PrefixDigest(pid, ids),
      gameRoot: sha256Hex(canonicalJson(['game', epoch, prefixLength])),
      protocolRoot: sha256Hex(canonicalJson(['proto', epoch, prefixLength])),
      previousSnapshotDigest: prev,
      sections,
    })
  }
  const snapA = mk(1, 0, null, 'A')
  const snapB = mk(2, 1, snapA.digest, 'B')
  const snapC = mk(3, 2, snapB.digest, 'C')
  const archiveA = encodeArchive(snapA, { compression: 'none' })
  const archiveB = encodeArchive(snapB, { compression: 'gzip' })
  const archiveC = encodeArchive(snapC, { compression: 'none' })

  const dir = tempDir('p09-restore-')
  const actA = activateSnapshot(dir, archiveA, { expectedProfileId: pid, expectedAtlasKey: 'atlas-p09-store' })
  assert.equal(actA.activated, true)
  assert.equal(actA.digest, snapA.digest)
  assert.equal(statusStore(dir).activeDigest, snapA.digest)

  const actB = activateSnapshot(dir, archiveB, { expectedProfileId: pid })
  assert.equal(actB.digest, snapB.digest)
  let status = statusStore(dir)
  assert.equal(status.activeDigest, snapB.digest)
  assert.equal(status.predecessorDigest, snapA.digest)
  assert.equal(status.activeValid, true)
  assert.equal(status.predecessorValid, true)

  // Truncate active archive B: never activates invalid bytes; recover good predecessor A.
  const archiveBPath = path.join(dir, archiveRelativePath(snapB.digest))
  const goodBBytes = fs.readFileSync(archiveBPath)
  fs.writeFileSync(archiveBPath, goodBBytes.subarray(0, 17))
  assert.throws(() => decodeArchive(fs.readFileSync(archiveBPath)), (e) => e.code === 'TRUNCATED')
  status = statusStore(dir)
  assert.equal(status.activeValid, false)
  const recovered = recoverStore(dir)
  assert.equal(recovered.activeValid, true)
  assert.equal(recovered.promotedPredecessor, true)
  assert.equal(recovered.active.pointer.snapshotDigest, snapA.digest)
  assert.equal(statusStore(dir).activeDigest, snapA.digest)
  // Restore truncated B through API is rejected and leaves A active.
  assert.throws(() => activateSnapshot(dir, goodBBytes.subarray(0, 20)), (e) => e.code === 'TRUNCATED')
  assert.equal(statusStore(dir).activeDigest, snapA.digest)

  // Interrupted replacement before pointer rename: previous active remains good.
  const dir2 = tempDir('p09-interrupt-')
  activateSnapshot(dir2, archiveA)
  const aStatus = statusStore(dir2)
  assert.throws(
    () => activateSnapshot(dir2, archiveB, { faultAt: 'beforePointerRename' }),
    (e) => e.code === 'INTERRUPTED_REPLACE',
  )
  assert.equal(statusStore(dir2).activeDigest, snapA.digest)
  const rec2 = recoverStore(dir2)
  assert.equal(rec2.activeValid, true)
  assert.equal(rec2.recovered, false)
  assert.equal(rec2.active.pointer.snapshotDigest, snapA.digest)
  assert.ok(rec2.cleanedTemps.length >= 1)

  // Interrupted replacement that leaves partial pointer: predecessor restored, never C.
  assert.throws(
    () => activateSnapshot(dir2, archiveC, { faultAt: 'duringPointerReplace' }),
    (e) => e.code === 'INTERRUPTED_REPLACE',
  )
  assert.equal(statusStore(dir2).activeValid, false)
  const rec3 = recoverStore(dir2)
  assert.equal(rec3.activeValid, true)
  assert.equal(rec3.promotedPredecessor, true)
  assert.equal(rec3.active.pointer.snapshotDigest, snapA.digest)
  assert.notEqual(rec3.active.pointer.snapshotDigest, snapC.digest)

  // Stale backup is rejected and never replaces a valid newer active on recovery.
  const dir3 = tempDir('p09-stale-')
  activateSnapshot(dir3, archiveB)
  assert.throws(() => activateSnapshot(dir3, archiveA), (e) => e.code === 'STALE_SNAPSHOT')
  const recStale = recoverStore(dir3)
  assert.equal(recStale.activeValid, true)
  assert.equal(recStale.promotedPredecessor, false)
  assert.equal(recStale.active.pointer.snapshotDigest, snapB.digest)
  // Create a fresh stale predecessor pointer deliberately; valid active still wins.
  writeFileAtomic(path.join(dir3, 'predecessor.json'), JSON.stringify({
    schema: 'freeworld.restore.predecessor.v1',
    snapshotDigest: snapA.digest,
    archiveFile: archiveRelativePath(snapA.digest),
    profileId: snapA.header.profileId,
    atlasKey: snapA.header.atlasKey,
    epoch: snapA.header.epoch,
    prefixLength: snapA.header.prefixLength,
    protocolRoot: snapA.header.protocolRoot,
    activationSeq: 1,
  }, null, 2) + '\n')
  const recStale2 = recoverStore(dir3)
  assert.equal(recStale2.active.pointer.snapshotDigest, snapB.digest)
  assert.equal(recStale2.promotedPredecessor, false)

  // Rollback after new writes requires reconciliation report; both branches retained.
  const dir4 = tempDir('p09-rollback-')
  activateSnapshot(dir4, archiveA)
  activateSnapshot(dir4, archiveB)
  markNewWrites(dir4, 3)
  assert.throws(
    () => rollbackToPredecessor(dir4, {}),
    (e) => e.code === 'RECONCILIATION_REQUIRED',
  )
  assert.equal(statusStore(dir4).activeDigest, snapB.digest)
  assert.throws(
    () => rollbackToPredecessor(dir4, {
      reconciliationReport: {
        schema: 'freeworld.rollback-reconciliation.v1',
        currentDigest: snapB.digest, restoreDigest: snapA.digest,
        currentWrites: 3, newBranchRetained: false, owner: 'test', reason: 'x',
      },
    }),
    (e) => e.code === 'RECONCILIATION_REQUIRED',
  )
  const rolled = rollbackToPredecessor(dir4, {
    reconciliationReport: {
      schema: 'freeworld.rollback-reconciliation.v1',
      currentDigest: snapB.digest, restoreDigest: snapA.digest,
      currentWrites: 3, newBranchRetained: true, owner: 'p09-test',
      reason: 'rehearsal rollback after new writes',
    },
  })
  assert.equal(rolled.rolledBack, true)
  assert.equal(rolled.toDigest, snapA.digest)
  assert.equal(rolled.bothBranchesRetained, true)
  assert.ok(rolled.reportDigest)
  assert.ok(fs.existsSync(path.join(dir4, archiveRelativePath(snapA.digest))))
  assert.ok(fs.existsSync(path.join(dir4, archiveRelativePath(snapB.digest))))
  assert.equal(statusStore(dir4).activeDigest, snapA.digest)

  // Wrong atlas / missing archive / no good archive.
  assert.throws(() => activateSnapshot(tempDir('p09-atlas-'), archiveA, { expectedAtlasKey: 'wrong-atlas' }), (e) => e.code === 'WRONG_ATLAS')
  const emptyDir = tempDir('p09-empty-')
  const recEmpty = recoverStore(emptyDir)
  assert.equal(recEmpty.activeValid, false)
  assert.equal(recEmpty.code, 'NO_GOOD_ARCHIVE')
  assert.equal(statusStore(emptyDir).activeValid, false)
  // Missing archive file for active pointer is not activation.
  const dir5 = tempDir('p09-missing-')
  activateSnapshot(dir5, archiveA)
  fs.unlinkSync(path.join(dir5, archiveRelativePath(snapA.digest)))
  const stMissing = statusStore(dir5)
  assert.equal(stMissing.activeValid, false)
  assert.equal(stMissing.activeCode, 'MISSING_ARCHIVE')
  const recMissing = recoverStore(dir5)
  assert.equal(recMissing.activeValid, false)

  writeEvidence('fw-029.json', {
    status: 'PASS',
    store: 'Open snapshot store (Node mirror)',
    activeA: snapA.digest,
    activeB: snapB.digest,
    activeC: snapC.digest,
    truncationRejected: 'TRUNCATED',
    interruptedReplacement: ['beforePointerRename', 'duringPointerReplace'],
    interruptedOutcome: {
      activeRemainedValid: true,
      promotedPredecessorDigest: snapA.digest,
      invalidActivated: false,
    },
    staleBackupRejected: 'STALE_SNAPSHOT',
    staleBackupOnRecovery: 'not-promoted',
    missingArchiveActiveValid: false,
    recoveryWithoutGoodArchive: 'NO_GOOD_ARCHIVE',
    rollback: {
      requiredReportWithoutWrites: 'RECONCILIATION_REQUIRED',
      rolledBackTo: snapA.digest,
      reportDigest: rolled.reportDigest,
      bothBranchesRetained: rolled.bothBranchesRetained,
    },
    errorsCovered: [
      'TRUNCATED', 'WRONG_ATLAS', 'STALE_SNAPSHOT', 'INTERRUPTED_REPLACE',
      'RECONCILIATION_REQUIRED', 'MISSING_ARCHIVE', 'NO_GOOD_ARCHIVE',
    ],
  })
})

// --- FW-030: Open old branch after acceleration cache ----------------------

test('FW-030 receive old branch after acceleration cache: original log recoverable, reference equal, no blind pruning', async () => {
  const profile = OPEN_PROFILE
  const pid = profileIdOf(profile)
  const events = []
  const alice1 = await signV2(alice, profile, { seq: 1, action: { tag: 'name', text: 'Alice' } })
  events.push(alice1)
  const alice2 = await signV2(alice, profile, {
    seq: 2, prev_author: alice1.id, basis: alice1.id,
    action: { tag: 'note', x: 0, z: 0, text: 'first note' },
  })
  events.push(alice2)

  const index = new ReplayIndex(profile, { checkpointInterval: 2, maxCheckpoints: 4 })
  await index.ingest(events.map((e) => e.packet))
  assert.deepEqual(index.checkpointLengths(), [2])
  const cp = index.cache.getExact(2)
  assert.equal(validateCheckpoint(profile, cp, index.state.order.slice(0, 2)), true)
  const snapshot = snapshotFromCheckpoint(profile, cp, { epoch: 0, atlasKey: 'atlas-p09-open' })
  assert.equal(snapshot.header.profileType, 'open')
  assert.equal(snapshot.header.prefixLength, 2)
  assert.equal(snapshot.header.prefixDigest, p03PrefixDigest(pid, index.state.order.slice(0, 2)))

  // Receive a late earlier branch after snapshot creation (new root inserted before suffix).
  const bob1 = await signV2(bob, profile, { seq: 1, action: { tag: 'name', text: 'Bob' } })
  const allPackets = [...events.map((e) => e.packet), bob1.packet]
  const reportLate = await index.ingest([bob1.packet])
  const referenceLate = await referenceReplay(profile, allPackets)
  const referenceLateRoots = stateRoots(profile, referenceLate.state)
  assert.equal(reportLate.roots.game_root, referenceLateRoots.game_root)
  assert.equal(reportLate.roots.protocol_root, referenceLateRoots.protocol_root)
  assert.ok(reportLate.common_prefix < 2)
  assert.ok(reportLate.counters.cache_invalidations >= 1)
  assert.equal(index.state.packets.size, 3)
  for (const p of allPackets) {
    const id = sha256Hex(p.m)
    assert.ok(index.state.packets.has(id), 'original signed log retained')
  }
  assert.equal(index.state.order.length, referenceLate.state.order.length)
  assert.deepEqual(index.state.order, referenceLate.state.order)
  const decisionLate = openCheckpointDecision(snapshot, { profileId: pid, currentOrder: index.state.order })
  assert.equal(decisionLate.valid, false)
  assert.equal(decisionLate.invalidated, true)
  assert.equal(decisionLate.originalLogRetained, true)

  // Fresh restore from snapshot checkpoint + all packets: cache invalidated and replay equals reference.
  const restored = new ReplayIndex(profile, { checkpointInterval: 2, maxCheckpoints: 4 })
  const cpRestored = checkpointFromSnapshot(snapshot, profile)
  assert.equal(cpRestored.prefix_digest, snapshot.header.prefixDigest)
  restored.cache.insert(cpRestored)
  const reportRestore = await restored.ingest(allPackets)
  assert.equal(reportRestore.used_checkpoint_length, 0)
  assert.ok(reportRestore.counters.cache_invalidations >= 1)
  assert.equal(reportRestore.roots.game_root, referenceLateRoots.game_root)
  assert.equal(reportRestore.roots.protocol_root, referenceLateRoots.protocol_root)
  assert.equal(restored.state.packets.size, 3)
  assert.equal(restored.state.order.length, referenceLate.state.order.length)

  // Tail extension (matching prefix): restore-plus-suffix agrees with reference.
  const suffixAlice3 = await signV2(alice, profile, {
    seq: 3, prev_author: alice2.id, basis: alice2.id,
    action: { tag: 'note', x: 1, z: 0, text: 'suffix note' },
  })
  const tailPackets = [...events.map((e) => e.packet), suffixAlice3.packet]
  const tailRef = await referenceReplay(profile, tailPackets)
  const tailRefRoots = stateRoots(profile, tailRef.state)
  const tailIndex = new ReplayIndex(profile, { checkpointInterval: 10, maxCheckpoints: 4 })
  hydrateIndexFromSnapshot(tailIndex, snapshot, profile)
  tailIndex.cache.insert(checkpointFromSnapshot(snapshot, profile))
  const tailReport = await tailIndex.ingest(tailPackets)
  assert.equal(tailReport.cache_hit, true)
  assert.equal(tailReport.used_checkpoint_length, 2)
  assert.equal(tailReport.roots.game_root, tailRefRoots.game_root)
  assert.equal(tailReport.roots.protocol_root, tailRefRoots.protocol_root)

  // Late parent: child arrives before parent, then parent resolves; roots equal reference.
  const childEvents = await signV2(alice, profile, {
    seq: 2, prev_author: alice1.id, basis: alice1.id,
    action: { tag: 'note', x: 2, z: 0, text: 'late parent child' },
  })
  const pendingIndex = new ReplayIndex(profile, { checkpointInterval: 100, maxCheckpoints: 2 })
  const pendingReport = await pendingIndex.ingest([childEvents.packet])
  assert.equal(pendingReport.roots.protocol_root, stateRoots(profile, (await referenceReplay(profile, [childEvents.packet])).state).protocol_root)
  const parentReport = await pendingIndex.ingest([alice1.packet])
  const lateParentRef = await referenceReplay(profile, [childEvents.packet, alice1.packet])
  const lateParentRoots = stateRoots(profile, lateParentRef.state)
  assert.equal(parentReport.roots.game_root, lateParentRoots.game_root)
  assert.equal(parentReport.roots.protocol_root, lateParentRoots.protocol_root)
  assert.equal(pendingIndex.state.order.length, 2)

  // Restore-plus-suffix agrees on economy roots/owner counts/total supply/escrow.
  const econ = seedEconomics('open')
  mintGenesis(econ, alice.pk, 'wood', 10)
  mintGenesis(econ, bob.pk, 'stone', 6)
  const order1 = '1'.repeat(64)
  const order2 = '2'.repeat(64)
  offer(econ, order1, alice.pk, 'wood', 3, 'stone', 2, 'supply offer 1')
  offer(econ, order2, alice.pk, 'wood', 2, 'stone', 1, 'supply offer 2')
  const econSections = economySections(econ)
  const econSnap = buildSnapshot({
    profile,
    atlasKey: 'atlas-p09-economy',
    epoch: 0,
    prefixLength: 2,
    prefixDigest: p03PrefixDigest(pid, index.state.order.slice(0, 2)),
    gameRoot: sha256Hex(canonicalJson(cp.game)),
    protocolRoot: openSnapshotProtocolRoot(profile, cp),
    sections: { ...emptySections(), ...econSections, game_projection: cp.game },
  })
  const restoredEcon = economyFromSections(structuredClone(econSnap.sections))
  // Apply suffix to both direct state and restored state.
  buy(econ, bob.pk, order1)
  cancel(econ, alice.pk, order2)
  buy(restoredEcon, bob.pk, order1)
  cancel(restoredEcon, alice.pk, order2)
  assertConservation(econ)
  assertConservation(restoredEcon)
  const reportDirect = balanceReport(econ)
  const reportRestored = balanceReport(restoredEcon)
  assert.equal(canonicalJson(reportDirect), canonicalJson(reportRestored))
  assert.equal(canonicalJson(sumInventory(econ, 'atlas-core')), canonicalJson(sumInventory(restoredEcon, 'atlas-core')))
  assert.equal(canonicalJson(escrowTotals(econ, 'atlas-core')), canonicalJson(escrowTotals(restoredEcon, 'atlas-core')))
  assert.deepEqual(escrowTotals(restoredEcon, 'atlas-core'), {})
  assert.equal(visibleInventory(restoredEcon, alice.pk).wood, 7)
  assert.equal(visibleInventory(restoredEcon, alice.pk).stone, 2)
  assert.equal(visibleInventory(restoredEcon, bob.pk).wood, 3)
  assert.equal(visibleInventory(restoredEcon, bob.pk).stone, 4)
  assert.equal(
    canonicalJson(groupInternalSupply(restoredEcon, 'atlas-core')),
    canonicalJson(groupInternalSupply(econ, 'atlas-core')),
  )
  assert.equal(Object.keys(restoredEcon.terminalOrders).length, 2)

  // Successor atlas is explicit/signed; old atlas stays independent; no automatic merge.
  const successorProfile = { ...profile, atlas_namespace: 'p09-successor' }
  const successor = createSuccessorAtlas({
    profile,
    oldSnapshotDigest: snapshot.digest,
    newProfile: successorProfile,
    genesisDigest: sha256Hex('successor-genesis'),
    provenance: 'deliberate capacity successor; preserved archive ' + snapshot.digest,
    preservedArchiveDigest: sha256Hex('preserved-archive'),
    acceptedGenesisDigest: sha256Hex('successor-genesis'),
  })
  assert.equal(successor.automaticMerge, false)
  assert.equal(successor.oldAtlasIndependent, true)
  assert.equal(successor.unlimitedOpenHistorySupported, false)
  assert.equal(successor.acceptedBy, 'explicit')
  assert.throws(() => createSuccessorAtlas({
    profile,
    oldSnapshotDigest: snapshot.digest,
    newProfile: successorProfile,
    genesisDigest: sha256Hex('successor-genesis'),
    provenance: 'unaccepted',
    preservedArchiveDigest: sha256Hex('preserved-archive'),
    acceptedGenesisDigest: sha256Hex('other'),
  }), (e) => e.code === 'GENESIS_NOT_ACCEPTED')
  assert.throws(() => mergeSuccessorWrites(), (e) => e.code === 'NO_AUTOMATIC_MERGE')

  writeEvidence('fw-030.json', {
    status: 'PASS',
    profile: 'open',
    snapshotDigest: snapshot.digest,
    snapshotPrefixLength: snapshot.header.prefixLength,
    snapshotPrefixDigest: snapshot.header.prefixDigest,
    lateBranch: {
      newRoot: bob1.id,
      commonPrefix: reportLate.common_prefix,
      cacheInvalidations: reportLate.counters.cache_invalidations,
      originalPacketCount: index.state.packets.size,
      expectedPacketCount: allPackets.length,
      orderLength: index.state.order.length,
      referenceGameRoot: referenceLateRoots.game_root,
      referenceProtocolRoot: referenceLateRoots.protocol_root,
      restoredGameRoot: reportRestore.roots.game_root,
      restoredProtocolRoot: reportRestore.roots.protocol_root,
      blindPruning: false,
      decision: decisionLate,
    },
    tailExtension: {
      cacheHit: tailReport.cache_hit,
      usedCheckpointLength: tailReport.used_checkpoint_length,
      replayedRecords: tailReport.replayed_records,
      gameRoot: tailReport.roots.game_root,
      protocolRoot: tailReport.roots.protocol_root,
    },
    lateParent: {
      pendingOutcome: 'pending',
      finalOrderLength: pendingIndex.state.order.length,
      gameRoot: parentReport.roots.game_root,
      protocolRoot: parentReport.roots.protocol_root,
      equalsReference: true,
    },
    economyRestorePlusSuffix: {
      ownerCounts: { players: Object.keys(restoredEcon.players).length },
      totalSupply: sumInventory(restoredEcon, 'atlas-core'),
      escrow: escrowTotals(restoredEcon, 'atlas-core'),
      balances: {
        alice: visibleInventory(restoredEcon, alice.pk),
        bob: visibleInventory(restoredEcon, bob.pk),
      },
      balanceReportEqual: true,
      terminalOrders: Object.keys(restoredEcon.terminalOrders).sort(),
    },
    successorAtlas: {
      oldAtlasIndependent: successor.oldAtlasIndependent,
      automaticMerge: successor.automaticMerge,
      releaseBlocker: successor.releaseBlocker,
    },
  })
})

function hydrateIndexFromSnapshot(index, snapshot, profile) {
  const sec = snapshot.sections
  const ordered = sec.ordered_records ?? { order: [], ordered: [], records: [] }
  const records = new Map()
  for (const [id, encoded] of ordered.records ?? []) {
    if (encoded[0] === 'applied') records.set(id, { kind: 'applied', effects: [...encoded[1]] })
    else if (encoded[0] === 'rejected') records.set(id, { kind: 'rejected', code: encoded[1] })
    else records.set(id, { kind: 'pending', missing: [...encoded[1]] })
  }
  const heads = new Map()
  for (const entry of sec.actor_sequence_heads ?? []) heads.set(entry.author, { seq: entry.seq, id: entry.headId })
  index.state = {
    profile: structuredClone(profile),
    game: structuredClone(sec.game_projection),
    intents: new Map(),
    packets: new Map(),
    records,
    order: [...(ordered.order ?? [])],
    heads,
  }
  return index
}

function openSnapshotProtocolRoot(profile, cp) {
  const pid = profileIdOf(profile)
  const gameRoot = sha256Hex(canonicalJson(cp.game))
  const records = {}
  for (const [id, outcome] of cp.records) records[id] = outcomeJson(outcome)
  const heads = {}
  for (const [author, head] of cp.heads) heads[author] = { seq: head.seq, id: head.id }
  return protocolRootAt(pid, gameRoot, cp.order, records, heads)
}

// --- FW-031: Stewarded certified bundle, covered replay, missing archive ----

test('FW-031 restore certified bundle and deliver covered records again: zero replayed payouts, missing archive blocks deletion', async () => {
  const profile = STEWARDED_PROFILE
  validateProfile(profile)
  const operatorKey = operator.pk
  const pid = profileIdOf(profile)
  assert.equal(pid, profileIdOf(STEWARDED_PROFILE))

  // Lost service / P05 disabled: explicit unsupported state, Open fallback, no network consensus.
  const unsupported = resolveStewardedMode(profile, { p05Enabled: false, operatorKey })
  assert.equal(unsupported.stewardAvailable, false)
  assert.equal(unsupported.code, 'STEWARDED_UNSUPPORTED')
  assert.equal(unsupported.fallback, 'open')
  assert.equal(unsupported.localOnly, true)
  assert.equal(unsupported.networkConsensus, false)
  const available = resolveStewardedMode(profile, { p05Enabled: true, operatorKey })
  assert.equal(available.stewardAvailable, true)
  assert.equal(available.networkConsensus, false)
  const openMode = resolveStewardedMode(OPEN_PROFILE, {})
  assert.equal(openMode.fallback, 'open')

  // Base state: v2 replay + economy mirror with closed order + source reward receipt.
  const alice1 = await signV2(alice, profile, { seq: 1, action: { tag: 'name', text: 'Steward Alice' } })
  const baseIndex = new ReplayIndex(profile, { checkpointInterval: 1, maxCheckpoints: 2 })
  await baseIndex.ingest([alice1.packet])
  const cp = baseIndex.cache.getExact(1)
  assert.ok(cp)

  const econ = seedEconomics('stewarded', {
    profileType: 'stewarded',
    p05Enabled: true,
    operatorKey,
    rewardAuthority: rewardAuthority.pk,
  })
  mintGenesis(econ, alice.pk, 'wood', 8)
  mintGenesis(econ, bob.pk, 'stone', 5)
  const orderId = 'a'.repeat(64)
  offer(econ, orderId, alice.pk, 'wood', 3, 'stone', 2, 'certified offer')
  buy(econ, bob.pk, orderId)
  const receipt = {
    source: 'loot', receiptId: 'b'.repeat(64), group: 'atlas-core', realm: 'haven',
    actor: alice.pk, asset: 'wood', amount: 2,
  }
  receipt.issuer = rewardAuthority.pk
  receipt.signature = await signMessage(rewardAuthority, sourceReceiptBody(receipt))
  grantSourceReward(econ, receipt)
  const econSections = economySections(econ)
  const baseSnapshot = snapshotFromCheckpoint(profile, cp, {
    epoch: 1,
    atlasKey: 'atlas-p09-steward',
    coverage: {
      kind: 'stewarded-base', startIndex: 0, endIndex: 1, recordCount: 1,
      orderedIdsDigest: cp.prefix_digest, coveredRecordDigest: null, suffixLimit: 256,
    },
    sections: econSections,
  })
  assert.equal(baseSnapshot.header.coverage.kind, 'stewarded-base')

  // Suffix: exact index-order covered records (receive index 2/3 after base prefix 1).
  const suffixEvents = await signV2(alice, profile, {
    seq: 2, prev_author: alice1.id, basis: alice1.id,
    action: { tag: 'note', x: 0, z: 0, text: 'covered suffix' },
  })
  const suffixIndex = new ReplayIndex(profile, { checkpointInterval: 10, maxCheckpoints: 2 })
  await suffixIndex.ingest([alice1.packet])
  const suffixReport = await suffixIndex.ingest([suffixEvents.packet])
  const endRoot = suffixReport.roots.protocol_root
  assert.equal(suffixIndex.state.order.length, 2)
  const suffix = [
    makeSuffixRecord(pid, { index: 1, id: receipt.receiptId, kind: 'receipt', record: { receiptId: receipt.receiptId, amount: receipt.amount } }),
    makeSuffixRecord(pid, { index: 2, id: orderId, kind: 'order', record: { orderId, status: 'filled' } }),
  ]
  assert.equal(suffix[0].digest, suffixRecordDigest(pid, suffix[0]))
  const bundle = await createStewardedBundle({
    profile,
    identity: operator,
    epoch: 1,
    snapshot: baseSnapshot,
    suffix,
    previousAnchor: null,
    endRoot,
    coveredReceiptIds: [receipt.receiptId, orderId],
    closedClaims: [orderId],
    sequenceFences: [{ author: alice.pk, seq: 2, headId: suffixEvents.id }],
  })
  assert.equal(bundle.profileId, pid)
  assert.equal(bundle.anchor.epoch, 1)
  assert.equal(bundle.anchor.baseRoot, baseSnapshot.header.protocolRoot)
  assert.equal(bundle.anchor.endIndex, 3)
  assert.equal(bundle.coverage.endIndex, 1)
  assert.ok(bundle.bundleId)
  assert.equal(verifyStewardAnchor(bundle.anchor, { profile, operatorKey }), true)
  assert.throws(
    () => verifyStewardAnchor(bundle.anchor, { profile, operatorKey: otherOperator.pk }),
    (e) => e.code === 'BAD_OPERATOR',
  )
  assert.equal(stewardAnchorBody(bundle.anchor).includes('freeworld-steward-base'), true)

  // Restore certified bundle: verify signature, suffix order/root, snapshot and base state.
  const verification = verifyStewardedBundle(bundle, { profile, operatorKey, expectedEndRoot: endRoot })
  assert.equal(verification.verified, true)
  assert.deepEqual(verification.orderKey, [1, 3, bundle.bundleId])
  assert.equal(verification.snapshot.digest, baseSnapshot.digest)
  const restoredSnapshot = snapshotFromParts(bundle.snapshot.header, bundle.snapshot.sections)
  assert.equal(restoredSnapshot.digest, baseSnapshot.digest)
  const ledger = createCoveredLedger(bundle)
  assert.equal(ledger.coveredReceiptIds.has(receipt.receiptId), true)
  assert.equal(ledger.coveredReceiptIds.has(orderId), true)
  assert.equal(ledger.closedClaims.has(orderId), true)
  assert.equal(ledger.sequenceFences.get(alice.pk), 2)

  // Restore economy state from certified base sections, then replay covered records.
  const restoredEconomy = economyFromSections(restoredSnapshot.sections)
  const balancesBefore = structuredClone(restoredEconomy.balances)
  const reportBefore = balanceReport(restoredEconomy)
  assert.throws(() => grantSourceReward(restoredEconomy, receipt), (e) => e.code === 'RECEIPT_REUSED')
  assert.throws(() => buy(restoredEconomy, alice.pk, orderId), (e) => ['ORDER_CLOSED', 'SELF_TRADE', 'ORDER_ID_EXISTS'].includes(e.code))
  assert.throws(() => cancel(restoredEconomy, alice.pk, orderId), (e) => e.code === 'ORDER_CLOSED')
  // Re-deliver covered receipt/order/intent and a fresh record.
  let appliedNew = 0
  const delivery = deliverCoveredRecords(ledger, [
    { id: receipt.receiptId, kind: 'receipt' },
    { id: orderId, kind: 'order' },
    { id: 'covered-intent', kind: 'intent', author: alice.pk, seq: 2 },
    { id: 'fresh-receipt', kind: 'receipt' },
  ], () => {
    appliedNew += 1
    return { applied: true, payout: 1 }
  })
  assert.equal(delivery.replayed, 3)
  assert.equal(delivery.applied, 1)
  assert.equal(delivery.totalPayout, 1)
  assert.equal(appliedNew, 1)
  const replayedEntries = delivery.results.filter((r) => r.replayed)
  assert.equal(replayedEntries.every((r) => r.applied === false && r.payout === 0), true)
  assert.equal(canonicalJson(restoredEconomy.balances), canonicalJson(balancesBefore))
  assert.equal(canonicalJson(balanceReport(restoredEconomy)), canonicalJson(reportBefore))
  assertConservation(restoredEconomy)

  // Max verified total order on (epoch, endIndex, bundleId), stale epoch rejected.
  const bundleSameEpoch = await createStewardedBundle({
    profile,
    identity: operator,
    epoch: 1,
    snapshot: baseSnapshot,
    suffix,
    previousAnchor: null,
    endRoot: sha256Hex('alternate-end-root'),
    coveredReceiptIds: [receipt.receiptId, orderId],
    closedClaims: [orderId],
    sequenceFences: [{ author: alice.pk, seq: 2, headId: suffixEvents.id }],
  })
  assert.notEqual(bundleSameEpoch.bundleId, bundle.bundleId)
  const bundleEpoch2 = await createStewardedBundle({
    profile,
    identity: operator,
    epoch: 2,
    snapshot: baseSnapshot,
    suffix,
    previousAnchor: sha256Hex('previous-anchor-ref'),
    endRoot: sha256Hex('epoch-2-root'),
    coveredReceiptIds: [receipt.receiptId, orderId],
    closedClaims: [orderId],
    sequenceFences: [{ author: alice.pk, seq: 2, headId: suffixEvents.id }],
  })
  assert.equal(bundleEpoch2.anchor.epoch, 2)
  const selected = selectMaxVerifiedBundle([bundle, bundleSameEpoch, bundleEpoch2], { profile, operatorKey })
  assert.equal(selected.bundle.bundleId, bundleEpoch2.bundleId)
  assert.deepEqual(selected.orderKey, [2, 3, bundleEpoch2.bundleId])
  assert.equal(selected.verifiedCount, 3)
  const sameEpochMax = selectMaxVerifiedBundle([bundle, bundleSameEpoch], { profile, operatorKey })
  const expectedMaxId = bundle.bundleId > bundleSameEpoch.bundleId ? bundle.bundleId : bundleSameEpoch.bundleId
  assert.equal(sameEpochMax.bundle.bundleId, expectedMaxId)
  assert.throws(() => verifyStewardedBundle(bundle, { profile, operatorKey, seenEpoch: 2 }), (e) => e.code === 'STALE_EPOCH')
  const staleSelection = selectMaxVerifiedBundle([bundle, bundleEpoch2], { profile, operatorKey, seenEpoch: 2 })
  assert.equal(staleSelection.bundle.bundleId, bundleEpoch2.bundleId)
  assert.ok(staleSelection.rejected.some((r) => r.code === 'STALE_EPOCH'))
  // Invalid signature / wrong operator / tampered suffix rejected.
  const badSig = structuredClone(bundle)
  badSig.anchor.signature = badSig.anchor.signature.replace(/^./, badSig.anchor.signature[0] === '0' ? '1' : '0')
  badSig.bundleId = bundle.bundleId // leave id; verification must reject before/at anchor
  assert.throws(() => verifyStewardedBundle(badSig, { profile, operatorKey }), (e) => e.code === 'BAD_OPERATOR_SIGNATURE' || e.code === 'BAD_BUNDLE_ID')
  assert.throws(() => verifyStewardedBundle(bundle, { profile, operatorKey: otherOperator.pk }), (e) => e.code === 'BAD_OPERATOR' || e.code === 'BAD_OPERATOR_SIGNATURE')
  const tamperedSuffix = structuredClone(bundle)
  tamperedSuffix.suffix[0].record.amount = 999
  assert.throws(() => verifyStewardedBundle(tamperedSuffix, { profile, operatorKey }), (e) => e.code === 'BAD_SUFFIX_DIGEST')
  const reordered = structuredClone(bundle)
  reordered.suffix.reverse()
  assert.throws(() => verifyStewardedBundle(reordered, { profile, operatorKey }), (e) => e.code === 'BAD_SUFFIX_ORDER' || e.code === 'BAD_SUFFIX_DIGEST')
  // Missing trusted operator/P05 disabled: unsupported, no fake consensus.
  assert.throws(() => verifyStewardedBundle(bundle, { profile }), (e) => e.code === 'STEWARDED_UNSUPPORTED')
  assert.throws(() => verifyStewardedBundle(bundle, { profile, operatorKey, p05Enabled: false }), (e) => e.code === 'STEWARDED_UNSUPPORTED')

  // Snapshot and archive rotation: threshold, deletion guard, keep two prior bundles.
  assert.equal(shouldSnapshotStewarded({ receiptCount: 256 }), true)
  assert.equal(shouldSnapshotStewarded({ receiptCount: 255 }), false)
  assert.equal(shouldSnapshotStewarded({ receiptCount: 1, sizeBytes: 100, maxBytes: 50 }), true)
  const copiesGood = [
    { store: 'local-a', digest: baseSnapshot.digest },
    { store: 'remote-b', digest: baseSnapshot.digest },
  ]
  assert.equal(verifyArchiveCopies(copiesGood, baseSnapshot.digest).valid, true)
  assert.equal(verifyArchiveCopies([copiesGood[0]], baseSnapshot.digest).valid, false)
  assert.equal(verifyArchiveCopies([
    { store: 'same', digest: baseSnapshot.digest },
    { store: 'same', digest: baseSnapshot.digest },
  ], baseSnapshot.digest).valid, false)
  assert.equal(verifyArchiveCopies([
    { store: 'local-a', digest: baseSnapshot.digest },
    { store: 'remote-b', digest: sha256Hex('wrong') },
  ], baseSnapshot.digest).valid, false)
  const missingArchiveDecision = canDeleteCoveredHotSegments({
    bundle, archiveCopies: [], freshRestoreVerified: true, signedBasePublished: true,
  })
  assert.equal(missingArchiveDecision.delete, false)
  assert.equal(missingArchiveDecision.code, 'MISSING_ARCHIVE')
  const oneCopyDecision = canDeleteCoveredHotSegments({
    bundle, archiveCopies: [copiesGood[0]], freshRestoreVerified: true, signedBasePublished: true,
  })
  assert.equal(oneCopyDecision.delete, false)
  assert.equal(oneCopyDecision.code, 'MISSING_ARCHIVE')
  assert.equal(canDeleteCoveredHotSegments({
    bundle, archiveCopies: copiesGood, freshRestoreVerified: false, signedBasePublished: true,
  }).code, 'FRESH_RESTORE_REQUIRED')
  assert.equal(canDeleteCoveredHotSegments({
    bundle, archiveCopies: copiesGood, freshRestoreVerified: true, signedBasePublished: false,
  }).code, 'SIGNED_BASE_REQUIRED')
  const deleteAllowed = canDeleteCoveredHotSegments({
    bundle, archiveCopies: copiesGood, freshRestoreVerified: true, signedBasePublished: true,
  })
  assert.equal(deleteAllowed.delete, true)
  assert.equal(deleteAllowed.code, 'DELETE_ALLOWED')
  assert.equal(deleteAllowed.keepPriorBundles, 2)
  assert.deepEqual(deleteAllowed.coveredReceiptIds, [orderId, receipt.receiptId].sort())

  const lowerSame = bundle.bundleId < bundleSameEpoch.bundleId ? bundle : bundleSameEpoch
  const higherSame = lowerSame.bundleId === bundle.bundleId ? bundleSameEpoch : bundle
  let rotation = rotateStewardedBundles([], lowerSame)
  assert.equal(rotation.current.bundleId, lowerSame.bundleId)
  assert.equal(rotation.prior.length, 0)
  rotation = rotateStewardedBundles(rotation.all, higherSame)
  assert.equal(rotation.current.bundleId, expectedMaxId)
  assert.equal(rotation.prior.length, 1)
  rotation = rotateStewardedBundles(rotation.all, bundleEpoch2)
  assert.equal(rotation.current.bundleId, bundleEpoch2.bundleId)
  assert.equal(rotation.prior.length, 2)
  const bundleEpoch3 = await createStewardedBundle({
    profile,
    identity: operator,
    epoch: 3,
    snapshot: baseSnapshot,
    suffix,
    previousAnchor: sha256Hex('previous-anchor-ref-3'),
    endRoot: sha256Hex('epoch-3-root'),
    coveredReceiptIds: [receipt.receiptId, orderId],
    closedClaims: [orderId],
    sequenceFences: [{ author: alice.pk, seq: 2, headId: suffixEvents.id }],
  })
  rotation = rotateStewardedBundles(rotation.all, bundleEpoch3)
  assert.equal(rotation.current.bundleId, bundleEpoch3.bundleId)
  assert.equal(rotation.prior.length, 2)
  assert.equal(rotation.all.length, 3)
  assert.ok(rotation.retired.length >= 1)
  assert.throws(() => rotateStewardedBundles(rotation.all, bundle), (e) => e.code === 'STALE_EPOCH')
  // Missing archive in bundle itself prevents verification/restore.
  const noArchive = structuredClone(bundle)
  delete noArchive.snapshot
  assert.throws(() => verifyStewardedBundle(noArchive, { profile, operatorKey }), (e) => e.code === 'MISSING_ARCHIVE')

  writeEvidence('fw-031.json', {
    status: 'PASS',
    profile: 'stewarded',
    operatorKey,
    profileId: pid,
    bundleId: bundle.bundleId,
    bundleEpoch: bundle.epoch,
    bundleEndIndex: bundle.endIndex,
    anchorSignatureVerified: true,
    anchorBaseRoot: bundle.anchor.baseRoot,
    anchorEndRoot: bundle.anchor.endRoot,
    snapshotDigest: baseSnapshot.digest,
    suffixIndices: bundle.suffix.map((r) => r.index),
    coveredReceiptIds: bundle.coveredReceiptIds,
    closedClaims: bundle.closedClaims,
    sequenceFences: bundle.sequenceFences,
    coveredReplay: {
      replayed: delivery.replayed,
      appliedNew: delivery.applied,
      totalPayout: delivery.totalPayout,
      replayedPayout: 0,
      economyBalanceUnchanged: canonicalJson(restoredEconomy.balances) === canonicalJson(balancesBefore),
      receiptReplayRejected: 'RECEIPT_REUSED',
      closedOrderReplayRejected: 'ORDER_CLOSED',
    },
    totalOrder: {
      compared: [bundle.bundleId, bundleSameEpoch.bundleId, bundleEpoch2.bundleId],
      selectedEpoch2: selected.bundle.bundleId,
      selectedKey: selected.orderKey,
      staleEpochRejected: true,
    },
    rotation: {
      current: rotation.current.bundleId,
      priorCount: rotation.prior.length,
      allCount: rotation.all.length,
      retiredCount: rotation.retired.length,
    },
    deletionGuard: {
      missingArchive: missingArchiveDecision,
      oneCopy: oneCopyDecision,
      deleteAllowed,
      threshold256: true,
    },
    stewardedUnsupported: unsupported,
    noFakeNetworkConsensus: true,
  })
})

// --- P09 re-run with populated P10/P11 extension fields ----------------------

test('P09 re-run with P10 encounter and P11 progression/season/project fields populated', async () => {
  const legacyPath = path.resolve('examples/Reed-Landing.json')
  const legacyBefore = fs.readFileSync(legacyPath)
  const encReg = validateEncounterRegistry(fs.readFileSync('content/encounters/registry.json', 'utf8'))
  const progReg = validateProgressionContent(fs.readFileSync('content/seasons/registry.json', 'utf8'))
  const authority = await testIdentity('p09-p10p11-authority')
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  const C = 'c'.repeat(64)
  assert.deepEqual(progressionSnapshotFields(), [...PROGRESSION_STATE_FIELDS])
  assert.equal(P10_ENCOUNTER_STATE_FIELDS.length, 26)
  assert.equal(P11_PROGRESSION_STATE_FIELDS.length, 16)
  const profileRuns = []
  for (const profileType of ['open', 'stewarded']) {
    const outDir = tempDir(`p09-p10p11-${profileType}-`)
    const cut = await cutoverMigration({
      legacyFile: legacyPath, outDir, profileType, confirmCutover: true,
    })
    assert.equal(cut.legacyUnchanged, true)
    const report = JSON.parse(fs.readFileSync(path.join(cut.targetDir, 'report.json'), 'utf8'))
    const genesis = JSON.parse(fs.readFileSync(path.join(cut.targetDir, 'genesis.json'), 'utf8'))
    assert.equal(report.revision, MIGRATION_REPORT_REVISION)
    assert.equal(report.mapping.extensionSections.length, 2)
    assert.deepEqual(
      report.extensionHooks.sections.map((entry) => entry.id),
      [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION],
    )
    const genP10 = validateP10EncounterSection(genesis.state.extensions[P10_EXTENSION_SECTION])
    const genP11 = validateP11ProgressionSection(genesis.state.extensions[P11_EXTENSION_SECTION])
    assert.deepEqual(genP10.encounters, {})
    assert.equal(genP11.profile_id, report.target.profileId)
    assert.equal(genP11.content_version, progReg.content_version)
    const migrationVerified = verifyMigrationArtifacts(cut.targetDir, { legacyFile: legacyPath })
    assert.equal(migrationVerified.verified, true)
    assert.equal(migrationVerified.extensionHooks.sections.length, 2)
    const targetProfile = report.target.profile
    const pid = report.target.profileId

    // Populated P10 encounter state (winning turn 3, reward phase, story access).
    const book = new EncounterBook()
    const def = encReg.encounters.thornmere_bramble
    const encId = book.start(encReg, {
      profileId: pid, seed: targetProfile.seed, realm: def.realm, site: def.site,
      generation: 0, encounterDef: 'thornmere_bramble', participants: [A, B], profileType,
    })
    const tele = book.enter(encId, encReg)
    assert.equal(tele.code, 'THORN_LASH')
    book.beginCollect(encId)
    book.submitChoice(encId, A, 1, 'guard')
    book.submitChoice(encId, B, 1, 'guard')
    book.resolveTurn(encId, 1, encReg)
    book.beginCollect(encId)
    book.submitChoice(encId, A, 2, 'strike')
    book.submitChoice(encId, B, 2, 'strike')
    book.resolveTurn(encId, 2, encReg)
    book.beginCollect(encId)
    book.submitChoice(encId, A, 3, 'strike')
    book.submitChoice(encId, B, 3, 'strike')
    const win = book.resolveTurn(encId, 3, encReg)
    assert.equal(win.won, true)
    const encState = book.get(encId)
    assert.equal(encState.phase, 'reward')
    const p10Section = buildP10EncounterSection({
      encounters: { [encId]: snapshotEncounter(encState) },
      activeByActor: book.activeByActor,
    })
    validateP10EncounterSection(p10Section)
    assert.equal(p10Section.encounters[encId].phase, 'reward')
    assert.equal(p10Section.encounters[encId].turn, 3)
    assert.equal(p10Section.encounters[encId].won, true)
    assert.equal(p10Section.encounters[encId].story_granted, true)
    assert.equal(p10Section.encounters[encId].enemy_hp, 0)
    assert.equal(p10Section.encounters[encId].profile_id, pid)
    assert.equal(p10Section.encounters[encId].members[A].hp, encState.members[A].hp)
    assert.equal(p10Section.active_by_actor[A], encId)

    // Populated P11 progression/season/project/receipt state.
    const mode = profileType === 'open'
      ? { kind: 'open' }
      : { kind: 'stewarded', p05Enabled: true }
    const prog = createProgression(progReg, { profileId: pid, mode })
    const applyEv = (type, actor, detail, source) =>
      applyEffect(prog, progReg, { type, actor, detail, sourceId: source, commandStatus: 'applied' })
    applyEv('gather', A, 'wood', 'g1')
    applyEv('gather', A, 'wood', 'g2')
    applyEv('gather', A, 'fiber', 'f1')
    applyEv('gather', A, 'fiber', 'f2')
    applyEv('craft', A, 'plank', 'c1')
    applyEv('building_complete', A, 'hut', 'b1')
    applyEv('landmark_discover', A, 'harbor_light', 'l1')
    applyEv('crop_cycle', A, 'farm_haven', 'cyc-1')
    applyEv('story_grant', A, 'story.tidewash', 'story.tidewash')
    applyEv('expedition_complete', A, 'tidewash_loop', 'run-1')
    const journal = encounterJournalEntry(encState, encReg)
    const outcome = applyEncounterOutcome(prog, progReg, B, journal)
    assert.equal(outcome.accepted, true)
    const economy = newEconomy(targetProfile, {
      profileType,
      ...(profileType === 'stewarded' ? { p05Enabled: true, operatorKey: operator.pk } : {}),
      rewardAuthority: authority.pk,
    })
    for (const actor of [A, B, C]) ensurePlayer(economy, actor, 'haven')
    mintGenesis(economy, A, 'wood', 50)
    mintGenesis(economy, A, 'stone', 20)
    mintGenesis(economy, C, 'wood', 5)
    const contribution = contributeProject(prog, progReg, economy, 'p_harbor_beacon', 's1', [
      { actor: A, asset: 'wood', requested: 30 },
      { actor: A, asset: 'stone', requested: 15 },
      { actor: C, asset: 'wood', requested: 5 },
    ])
    assert.equal(contribution.stageCompleted, true)
    assert.equal(contribution.debited.wood, 30)
    assert.equal(contribution.debited.stone, 15)
    assert.ok(prog.seasonObjectives.length >= progReg.season.objectives_required)
    const trigger = profileType === 'open'
      ? { kind: 'explicit' }
      : {
          kind: 'certified_epoch',
          tick: {
            operator: operator.pk,
            index: 1,
            signature: await signMessage(operator, operatorTickBody(operator.pk, 1)),
          },
        }
    const adv = advanceSeason(prog, progReg, {
      mode, trigger, ...(profileType === 'stewarded' ? { economy } : {}),
    })
    assert.equal(adv.advanced, true)
    assert.equal(prog.archivedSeasons.length, 1)
    applyEv('landmark_discover', A, 'tidewash_lantern', 'l-s1')
    applyEv('crop_cycle', A, 'farm_haven', 'cyc-s1')
    const rewardId = 'reward.first_landing'
    const rewardFields = rewardReceiptFor(prog, progReg, {
      rewardId, actor: A, group: 'atlas-core', realm: 'haven',
    })
    const signed = { ...rewardFields, issuer: authority.pk }
    signed.signature = await signMessage(authority, sourceReceiptBody(signed))
    const claim = claimReward(prog, progReg, economy, rewardId, signed)
    assert.equal(claim.duplicate, false)
    const progSnap = snapshotProgression(prog)
    const restoredProg = restoreProgression(structuredClone(progSnap))
    assert.equal(restoredProg.seasonId, prog.seasonId)
    assert.equal(restoredProg.archivedSeasons.length, 1)
    assert.equal(restoredProg.players[A].level, prog.players[A].level)
    const p11Section = buildP11ProgressionSection(progSnap)
    validateP11ProgressionSection(p11Section)
    assert.equal(p11Section.profile_id, pid)
    assert.equal(p11Section.content_version, progReg.content_version)
    assert.equal(p11Section.mode.kind, mode.kind)
    assert.equal(p11Section.season_index, 1)
    assert.equal(p11Section.archived_seasons.length, 1)
    assert.ok(p11Section.season_objectives.length > 0)
    assert.ok(Object.keys(p11Section.used_receipts).length > 0)
    assert.ok(Object.keys(p11Section.crop_cycles).length > 0)
    assert.ok(Object.keys(p11Section.projects).length >= 3)
    assert.equal(p11Section.projects.p_harbor_beacon.stages.s1.completed, true)
    assert.ok(p11Section.contributions.length > 0)
    assert.ok(Object.keys(p11Section.reward_claims).length > 0)
    assert.ok(p11Section.players[A].level >= 1)
    if (profileType === 'stewarded') assert.equal(p11Section.epoch, 1)
    assert.equal(canonicalJson(Object.keys(toCanonicalSnake(progSnap)).sort()),
      canonicalJson([...P11_PROGRESSION_STATE_FIELDS].sort()))

    // Snapshot chain: migrated initial extension state -> populated P10/P11 state.
    const atlasKey = `atlas-p09-p10p11-${profileType}`
    const coverage = {
      kind: profileType === 'stewarded' ? 'stewarded-base' : 'open-checkpoint',
      startIndex: 0, endIndex: 0, recordCount: 0,
      orderedIdsDigest: prefixDigest(pid, []),
      coveredRecordDigest: null,
      suffixLimit: profileType === 'stewarded' ? 256 : null,
    }
    const initialSections = {
      ...emptySections(),
      [P10_EXTENSION_SECTION]: genesis.state.extensions[P10_EXTENSION_SECTION],
      [P11_EXTENSION_SECTION]: genesis.state.extensions[P11_EXTENSION_SECTION],
    }
    const initialSnap = buildSnapshot({
      profile: targetProfile,
      atlasKey,
      sourceRelease: 'freeworld-v0.2-p09-p10p11',
      epoch: 0,
      prefixLength: 0,
      prefixDigest: prefixDigest(pid, []),
      gameRoot: sha256Hex(canonicalJson(['p09-p10p11-genesis-game', pid])),
      protocolRoot: report.genesisRoot,
      previousSnapshotDigest: null,
      coverage,
      sections: initialSections,
      extensions: [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION],
    })
    const populatedSections = {
      ...emptySections(),
      ...economySections(economy),
      [P10_EXTENSION_SECTION]: p10Section,
      [P11_EXTENSION_SECTION]: p11Section,
    }
    populatedSections.game_projection = { players: {}, realms: {}, designs: {}, history: [] }
    populatedSections.ordered_records = { order: [], ordered: [], records: [] }
    populatedSections.actor_sequence_heads = []
    populatedSections.unresolved_dependencies = {}
    const populated = buildSnapshot({
      profile: targetProfile,
      atlasKey,
      sourceRelease: 'freeworld-v0.2-p09-p10p11',
      epoch: 1,
      prefixLength: 0,
      prefixDigest: prefixDigest(pid, []),
      gameRoot: sha256Hex(canonicalJson(['p09-p10p11-populated-game', pid])),
      protocolRoot: sha256Hex(canonicalJson(['p09-p10p11-populated-protocol', pid])),
      previousSnapshotDigest: initialSnap.digest,
      coverage,
      sections: populatedSections,
      extensions: [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION],
    })
    const verifiedSnap = verifySnapshot(populated, {
      expectedProfile: targetProfile,
      expectedProfileType: profileType,
      expectedProfileId: pid,
      expectedAtlasKey: atlasKey,
      expectedPreviousDigest: initialSnap.digest,
    })
    assert.deepEqual(verifiedSnap.header.extensions, [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION])
    for (const sectionId of [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION]) {
      assert.ok(verifiedSnap.header.sections.some((entry) => entry.id === sectionId))
    }
    assert.equal(canonicalJson(verifiedSnap.sections[P10_EXTENSION_SECTION]), canonicalJson(p10Section))
    assert.equal(canonicalJson(verifiedSnap.sections[P11_EXTENSION_SECTION]), canonicalJson(p11Section))
    const archiveBytes = encodeArchive(populated, { compression: 'gzip' })
    const restored = decodeArchive(archiveBytes, {
      expectedProfile: targetProfile,
      expectedProfileType: profileType,
      expectedAtlasKey: atlasKey,
    })
    assert.equal(restored.digest, populated.digest)
    assert.equal(canonicalJson(restored.sections[P10_EXTENSION_SECTION]), canonicalJson(p10Section))
    assert.equal(canonicalJson(restored.sections[P11_EXTENSION_SECTION]), canonicalJson(p11Section))
    assert.equal(restored.sections[P11_EXTENSION_SECTION].archived_seasons[0].season_id, progSnap.archivedSeasons[0].seasonId)
    assert.equal(restored.sections[P11_EXTENSION_SECTION].projects.p_harbor_beacon.stages.s1.completed, true)
    assert.equal(restored.sections[P10_EXTENSION_SECTION].encounters[encId].members[A].hp, encState.members[A].hp)
    const storeDir = tempDir(`p09-p10p11-store-${profileType}-`)
    const activation = activateSnapshot(storeDir, archiveBytes, {
      expectedProfile: targetProfile,
      expectedProfileId: pid,
      expectedAtlasKey: atlasKey,
    })
    assert.equal(activation.activated, true)
    assert.equal(statusStore(storeDir).activeValid, true)
    assert.equal(statusStore(storeDir).activeDigest, populated.digest)
    profileRuns.push({
      profileType,
      profileId: pid,
      encounterId: encId,
      encounterPhase: p10Section.encounters[encId].phase,
      encounterTurn: p10Section.encounters[encId].turn,
      encounterWon: p10Section.encounters[encId].won,
      encounterStoryGranted: p10Section.encounters[encId].story_granted,
      progressionContentVersion: p11Section.content_version,
      progressionMode: p11Section.mode,
      seasonIndex: p11Section.season_index,
      seasonId: p11Section.season_id,
      archivedSeasons: p11Section.archived_seasons.length,
      seasonObjectiveCount: p11Section.season_objectives.length,
      projectCount: Object.keys(p11Section.projects).length,
      projectStageCompleted: p11Section.projects.p_harbor_beacon.stages.s1.completed,
      contributionCount: p11Section.contributions.length,
      usedReceiptCount: Object.keys(p11Section.used_receipts).length,
      cropCycleCount: Object.keys(p11Section.crop_cycles).length,
      rewardClaimCount: Object.keys(p11Section.reward_claims).length,
      playerLevel: p11Section.players[A].level,
      epoch: p11Section.epoch,
      initialSnapshotDigest: initialSnap.digest,
      populatedSnapshotDigest: populated.digest,
      archiveBytes: archiveBytes.length,
      p10SectionSha256: verifiedSnap.header.sections.find((entry) => entry.id === P10_EXTENSION_SECTION).sha256,
      p11SectionSha256: verifiedSnap.header.sections.find((entry) => entry.id === P11_EXTENSION_SECTION).sha256,
      migrationReportDigest: report.reportDigest,
      migrationGenesisRoot: report.genesisRoot,
      legacyUnchanged: fs.readFileSync(legacyPath).equals(legacyBefore),
    })
  }
  writeEvidence('p10-p11-rerun.json', {
    schema: 'freeworld.p09.p10-p11-rerun.v1',
    status: 'PASS',
    migrationReportRevision: MIGRATION_REPORT_REVISION,
    snapshotRevision: SNAPSHOT_REVISION,
    extensionSections: [P10_EXTENSION_SECTION, P11_EXTENSION_SECTION],
    extensionSchemas: {
      [P10_EXTENSION_SECTION]: P10_EXTENSION_SCHEMA,
      [P11_EXTENSION_SECTION]: P11_EXTENSION_SCHEMA,
    },
    profileRuns,
  })
})

// --- Fixture vector parity check (if generated) -----------------------------

test('P09 pinned snapshot vector matches canonical format', () => {
  const vectorPath = path.resolve('tests/migrations/fixtures/p09-snapshot-vector.json')
  if (!fs.existsSync(vectorPath)) return
  const vector = JSON.parse(fs.readFileSync(vectorPath, 'utf8'))
  const sections = emptySections()
  for (const [id, value] of Object.entries(vector.sections)) sections[id] = value
  const snap = buildSnapshot({
    profile: vector.profile,
    atlasKey: vector.atlasKey,
    sourceRelease: vector.sourceRelease,
    epoch: vector.epoch,
    prefixLength: vector.prefixLength,
    prefixDigest: vector.prefixDigest,
    gameRoot: vector.gameRoot,
    protocolRoot: vector.protocolRoot,
    previousSnapshotDigest: vector.previousSnapshotDigest,
    sections,
  })
  assert.equal(snap.digest, vector.snapshotDigest)
  assert.equal(snap.canonicalBytes.length, vector.canonicalBytes)
  assert.deepEqual(
    snap.header.sections.map(({ id, bytes, sha256 }) => ({ id, bytes, sha256 })),
    vector.sectionDirectory,
  )
  const archive = encodeArchive(snap, { compression: 'none' })
  assert.equal(sha256Hex(archive), vector.archiveSha256)
  assert.equal(archive.length, vector.archiveBytes)
  const decoded = decodeArchive(archive)
  assert.equal(decoded.digest, vector.snapshotDigest)
})
