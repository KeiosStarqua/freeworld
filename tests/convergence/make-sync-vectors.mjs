// Regenerates tests/fixtures/v2/p03-sync-vectors.json (P03 framing vectors).
// Synthetic packet bytes only; no signatures, keys or real identities.
import fs from 'node:fs'
import path from 'node:path'
import { profileId } from '../v2/codec.mjs'
import { prefixDigest } from './index.mjs'
import {
  computeDelta, decodeSummary, durableRoot, encodeContractState, encodeDelta,
  encodeSummary, normalizePackets,
} from './sync.mjs'

const profileFixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/v2/profile.json'), 'utf8'),
)
const p = profileFixture.profile
const profile = {
  rules_version: p.rules_version,
  atlas_namespace: p.atlas_namespace,
  terrain_version: p.terrain_version,
  profile_type: p.profile_type,
  seed: p.seed,
  yield_rate: p.yield_rate,
  grow: p.grow,
  commons: p.commons,
}
const packets = [
  { m: 'p03/vector/packet/1', s: 'a'.repeat(128) },
  { m: 'p03/vector/packet/2', s: 'b'.repeat(128) },
  { m: 'p03/vector/packet/3', s: 'c'.repeat(128) },
  { m: 'p03/vector/packet/2', s: '0'.repeat(128) },
]
const summary = encodeSummary(profile, packets)
const fullDelta = computeDelta(profile, packets, encodeSummary(profile, []))
const sparseDelta = computeDelta(profile, packets, encodeSummary(profile, packets.slice(1)))
const prefix = prefixDigest(profileId(profile), ['a'.repeat(64), 'b'.repeat(64)])
const out = {
  fixture_version: 1,
  profile_id: profileId(profile),
  durable_root: durableRoot(profile, packets),
  packets,
  summary_hex: summary.toString('hex'),
  summary_bytes: summary.length,
  summary_mode: decodeSummary(summary).mode,
  full_delta_hex: fullDelta.toString('hex'),
  full_delta_bytes: fullDelta.length,
  sparse_delta_hex: sparseDelta.toString('hex'),
  sparse_delta_bytes: sparseDelta.length,
  direct_full_delta_matches: encodeDelta(
    profile, 1, normalizePackets(packets).map(({ packet }) => packet),
  ).toString('hex') === fullDelta.toString('hex'),
  contract_state_hex: encodeContractState(profile, packets).toString('hex'),
  prefix_digest: prefix,
}
fs.writeFileSync(
  path.resolve('tests/fixtures/v2/p03-sync-vectors.json'),
  JSON.stringify(out, null, 2) + '\n',
)
console.log('wrote tests/fixtures/v2/p03-sync-vectors.json')
