// Deterministic P09 snapshot vector generator (JS mirror). Run:
// node tests/migrations/make-fixtures.ts
import fs from 'node:fs'
import path from 'node:path'
import {
  canonicalJson, sha256Hex, profileIdOf, RULES_VERSION, TERRAIN_VERSION,
} from '../../tools/migration/canonical.ts'
import {
  buildSnapshot, encodeArchive, prefixDigest, emptySections,
} from '../../tools/migration/snapshot-format.ts'

export const P09_VECTOR_PROFILE = {
  rules_version: RULES_VERSION,
  atlas_namespace: 'p09-snapshot-vector',
  terrain_version: TERRAIN_VERSION,
  profile_type: 'open',
  seed: 7351,
  yield_rate: 1,
  grow: 2,
  commons: false,
}

export async function generateVector() {
  const profile = P09_VECTOR_PROFILE
  const pid = profileIdOf(profile)
  const ids = ['a'.repeat(64)]
  const sections = emptySections()
  sections.actor_sequence_heads = [{ author: 'b'.repeat(64), seq: 1, headId: ids[0] }]
  sections.game_projection = { players: {}, realms: {}, designs: {}, history: [] }
  sections.ordered_records = { order: ids, ordered: [[1, ids[0]]], records: [] }
  sections.land = { cleared: ['0,0'], notes: [] }
  sections.buildings = { count: 0 }
  sections.open_escrow = { orders: {}, balances: {} }
  sections.economy_tombstones = { terminalOrders: {}, usedReceipts: [], harvestReceipts: {} }
  sections.moderation_policy = { revised: false }
  sections.unresolved_dependencies = []
  const prefix = prefixDigest(pid, ids)
  const snapshot = buildSnapshot({
    profile,
    atlasKey: 'p09-vector-atlas',
    sourceRelease: 'freeworld-v0.2-p09',
    epoch: 7,
    prefixLength: 1,
    prefixDigest: prefix,
    gameRoot: sha256Hex(canonicalJson(['p09-vector-game', 1])),
    protocolRoot: sha256Hex(canonicalJson(['p09-vector-protocol', 1])),
    previousSnapshotDigest: sha256Hex('p09-vector-previous'),
    sections,
  })
  const archive = encodeArchive(snapshot, { compression: 'none' })
  return {
    schema: 'freeworld.p09.snapshot-vector.v1',
    profile,
    atlasKey: 'p09-vector-atlas',
    sourceRelease: 'freeworld-v0.2-p09',
    epoch: 7,
    prefixLength: 1,
    prefixDigest: prefix,
    gameRoot: snapshot.header.gameRoot,
    protocolRoot: snapshot.header.protocolRoot,
    previousSnapshotDigest: snapshot.header.previousSnapshotDigest,
    sections,
    snapshotDigest: snapshot.digest,
    canonicalBytes: snapshot.canonicalBytes.length,
    sectionDirectory: snapshot.header.sections.map(({ id, bytes, sha256 }) => ({ id, bytes, sha256 })),
    archiveSha256: sha256Hex(archive),
    archiveBytes: archive.length,
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)
if (isMain) {
  const vector = await generateVector()
  const outDir = path.resolve('tests/migrations/fixtures')
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'p09-snapshot-vector.json'), JSON.stringify(vector, null, 2) + '\n')
  process.stdout.write(JSON.stringify({
    wrote: 'tests/migrations/fixtures/p09-snapshot-vector.json',
    snapshotDigest: vector.snapshotDigest,
    canonicalBytes: vector.canonicalBytes,
    archiveBytes: vector.archiveBytes,
  }, null, 2) + '\n')
}
