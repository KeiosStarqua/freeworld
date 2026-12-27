// Regenerates tests/fixtures/v2/{profile,golden-intents}.json deterministically.
// Run: node tests/v2/make-fixtures.mjs
import fs from 'node:fs'
import path from 'node:path'
import { testIdentity } from '../fixtures/identity.mjs'
import {
  ACTION_TAGS, FORMAT_VERSION, MAX_BODY_BYTES, MAX_ROUTE_STEPS, MAX_SEQ,
  RULES_VERSION, SIGNING_CONTEXTS, TERRAIN_VERSION, encodeIntent, genesisDigest,
  intentDomain, profileId, sha256Hex, signIntent, signingDomain,
} from './codec.mjs'

const profile = {
  rules_version: RULES_VERSION,
  atlas_namespace: 'freeworld-v2-test',
  terrain_version: TERRAIN_VERSION,
  profile_type: 'open',
  seed: 7351,
  yield_rate: 1,
  grow: 2,
  commons: false,
}

const alice = await testIdentity('v2/alice')
const parentId = sha256Hex('freeworld-v2-fixture-parent')
const orderId = sha256Hex('freeworld-v2-fixture-order')

const actions = [
  ['name', { tag: 'name', text: 'Ada' }],
  ['gather', { tag: 'gather', x: 0, z: 7 }],
  ['craft', { tag: 'craft', item: 'plank' }],
  ['build', { tag: 'build', x: 0, z: 7, kind: 'hut', label: '' }],
  ['remove', { tag: 'remove', x: 0, z: 7 }],
  ['tend', { tag: 'tend', x: 1, z: 8 }],
  ['reap', { tag: 'reap', x: 1, z: 8 }],
  ['home', { tag: 'home', x: 0, z: 7 }],
  ['nation', { tag: 'nation', name: 'Dawn' }],
  ['join', { tag: 'join', owner: alice.pk }],
  ['law', { tag: 'law', closed: true }],
  ['leave', { tag: 'leave' }],
  ['offer', { tag: 'offer', give: 'wood', n: 2, want: 'stone', count: 1, title: 'Bring a stone' }],
  ['buy', { tag: 'buy', order: orderId }],
  ['cancel', { tag: 'cancel', order: orderId }],
  ['realm', { tag: 'realm', name: 'Azure', seed: 23876, yield_rate: 4, grow: 3, commons: true }],
  ['travel', { tag: 'travel', x: 1, z: 8 }],
  ['return', { tag: 'return' }],
  ['design', { tag: 'design', name: 'Sea Rose', style: 3, material: 'wood', amount: 2 }],
  ['note', { tag: 'note', x: 0, z: 8, text: 'Hello from Earth' }],
]

const golden = []
for (const [name, action] of actions) {
  const intent = {
    domain: intentDomain(profile),
    author: alice.pk,
    seq: 1,
    prev_author: null,
    basis: null,
    realm: 'haven',
    action,
  }
  const encoded = encodeIntent(profile, intent)
  const packet = await signIntent(alice, profile, intent)
  if (packet.m !== encoded.body) throw new Error('sign/encode mismatch')
  golden.push({
    name,
    action,
    seq: 1,
    prev_author: null,
    basis: null,
    realm: 'haven',
    author_label: 'v2/alice',
    author: alice.pk,
    expected_body: encoded.body,
    id: encoded.id,
    signature: packet.s,
  })
}

// A non-root chain vector with explicit prevAuthor and basis fields.
{
  const action = { tag: 'note', x: 2, z: 7, text: 'Second step' }
  const intent = {
    domain: intentDomain(profile),
    author: alice.pk,
    seq: 2,
    prev_author: parentId,
    basis: parentId,
    realm: 'haven',
    action,
  }
  const encoded = encodeIntent(profile, intent)
  const packet = await signIntent(alice, profile, intent)
  golden.push({
    name: 'seq2-note',
    action,
    seq: 2,
    prev_author: parentId,
    basis: parentId,
    realm: 'haven',
    author_label: 'v2/alice',
    author: alice.pk,
    expected_body: encoded.body,
    id: encoded.id,
    signature: packet.s,
  })
}

const decomposedAction = { tag: 'name', text: 'Cafe\u0301' }
const decomposedIntent = {
  domain: intentDomain(profile),
  author: alice.pk,
  seq: 1,
  prev_author: null,
  basis: null,
  realm: 'haven',
  action: decomposedAction,
}
const decomposedEncoded = encodeIntent(profile, decomposedIntent)
const composedBody = encodeIntent(profile, {
  ...decomposedIntent,
  action: { tag: 'name', text: 'Caf\u00e9' },
}).body
if (decomposedEncoded.body !== composedBody) throw new Error('NFC normalization failed')

const fixtureDir = path.resolve('tests/fixtures/v2')
fs.mkdirSync(fixtureDir, { recursive: true })
const profileFixture = {
  schema: 'freeworld.protocol.v2.profile',
  format_version: FORMAT_VERSION,
  constants: {
    max_body_bytes: MAX_BODY_BYTES,
    max_route_steps: MAX_ROUTE_STEPS,
    max_seq: MAX_SEQ,
    action_tags: ACTION_TAGS,
    signing_contexts: SIGNING_CONTEXTS,
  },
  profile: {
    ...profile,
    genesis_digest: genesisDigest(profile),
    profile_id: profileId(profile),
    domains: Object.fromEntries(
      SIGNING_CONTEXTS.map((context) => [context, signingDomain(profile, context)]),
    ),
    intent_domain: intentDomain(profile),
  },
}
const goldenFixture = {
  schema: 'freeworld.protocol.v2.golden-intents',
  format_version: FORMAT_VERSION,
  profile_reference: 'tests/fixtures/v2/profile.json',
  signer_note: 'Synthetic label-derived test-only Ed25519 identity; no private key is stored.',
  vectors: golden,
  normalization: {
    input: decomposedAction.text,
    normalized: 'Caf\u00e9',
    expected_body: decomposedEncoded.body,
    id: decomposedEncoded.id,
  },
}
fs.writeFileSync(
  path.join(fixtureDir, 'profile.json'),
  JSON.stringify(profileFixture, null, 2) + '\n',
)
fs.writeFileSync(
  path.join(fixtureDir, 'golden-intents.json'),
  JSON.stringify(goldenFixture, null, 2) + '\n',
)
console.log(JSON.stringify({
  profileId: profileFixture.profile.profile_id,
  genesisDigest: profileFixture.profile.genesis_digest,
  intentDomain: profileFixture.profile.intent_domain,
  vectors: golden.length,
  normalizationId: decomposedEncoded.id,
}, null, 2))
