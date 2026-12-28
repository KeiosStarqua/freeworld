// Test-only deterministic Ed25519 identities. Synthetic seeds are derived from
// labels; never use these keys outside tests or benchmarks, and never deploy them.
import crypto from 'node:crypto'

const SEED_DOMAIN = 'freeworld/test-only/ed25519/v1:'
const PKCS8_ED25519_PREFIX = Buffer.from(
  '302e020100300506032b657004220420',
  'hex',
)

export function testSeed(label) {
  return crypto
    .createHash('sha256')
    .update(SEED_DOMAIN + String(label))
    .digest()
}

export async function testIdentity(label) {
  const der = Buffer.concat([PKCS8_ED25519_PREFIX, testSeed(label)])
  const key = await crypto.webcrypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'Ed25519' },
    true,
    ['sign'],
  )
  const spki = crypto
    .createPublicKey(crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }))
    .export({ format: 'der', type: 'spki' })
  return { pk: Buffer.from(spki).subarray(-32).toString('hex'), key, label }
}

export async function testIdentities(prefix, count) {
  const out = []
  for (let i = 0; i < count; i++) out.push(await testIdentity(`${prefix}/${i}`))
  return out
}

export function packetId(message) {
  return crypto.createHash('sha256').update(message).digest('hex').slice(0, 32)
}
