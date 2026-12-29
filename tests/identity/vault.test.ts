import test from 'node:test'
import assert from 'node:assert/strict'
import {
  deriveVaultKeys,
  hashForToken,
  newVaultToken,
  openSealedIdentity,
  parseVaultState,
  sealIdentity,
  signVaultState,
  tokenFromHash,
  vaultParams,
  verifyVaultState,
} from '../../packages/identity/src/index.ts'
import { newIdentity } from '../../packages/wasm-bindings/src/index.ts'

test('vault tokens are 43-char capabilities round-tripped through the shell hash', () => {
  const token = newVaultToken()
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(token, newVaultToken())
  assert.equal(tokenFromHash(hashForToken(token)), token)
  assert.equal(tokenFromHash('#vault=k.short'), null)
  assert.equal(tokenFromHash('#join=abc'), null)
  assert.throws(() => hashForToken('short'), /Invalid identity vault key/)
})

test('vault key derivation is deterministic and seals/opens the traveler identity', async () => {
  const token = newVaultToken()
  const keys = await deriveVaultKeys(token)
  const again = await deriveVaultKeys(token)
  assert.equal(keys.ownerPk, again.ownerPk)
  assert.match(keys.ownerPk, /^[0-9a-f]{64}$/)
  assert.equal(vaultParams(keys.ownerPk), 'freeworld/vault/v1/' + keys.ownerPk)

  const identity = await newIdentity()
  const box = await sealIdentity(keys, identity)
  assert.match(box, /^[A-Za-z0-9_-]+$/)
  assert.ok(!box.includes(identity.pk))
  const opened = await openSealedIdentity(keys, box)
  assert.equal(opened.pk, identity.pk)
  const probe = new TextEncoder().encode('vault identity probe')
  const sig = await crypto.subtle.sign('Ed25519', opened.key, probe)
  const pub = Uint8Array.from(Buffer.from(opened.pk, 'hex'))
  const publicKey = await crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, [
    'verify',
  ])
  const ok = await crypto.subtle.verify('Ed25519', publicKey, sig, probe)
  assert.equal(ok, true)

  const other = await deriveVaultKeys(newVaultToken())
  await assert.rejects(
    openSealedIdentity(other, box),
    /Wrong identity vault key or corrupted vault/,
  )
  await assert.rejects(
    openSealedIdentity(keys, box.replace(/A/g, 'B')),
    /Wrong identity vault key|Invalid identity vault/,
  )
})

test('vault state signature verifies and rejects tampering or rollback fields', async () => {
  const keys = await deriveVaultKeys(newVaultToken())
  const identity = await newIdentity()
  const box = await sealIdentity(keys, identity)
  const sig = await signVaultState(keys, 1, box)
  const state = parseVaultState(JSON.stringify({ v: 1, rev: 1, box, sig }))
  assert.equal(await verifyVaultState(keys, state), true)

  assert.equal(await verifyVaultState(keys, { ...state, rev: 2 }), false)
  assert.equal(await verifyVaultState(keys, { ...state, box: box + 'A' }), false)
  assert.throws(
    () => parseVaultState(JSON.stringify({ v: 2, rev: 1, box, sig })),
    /Invalid identity vault state/,
  )
  assert.throws(
    () => parseVaultState(JSON.stringify({ v: 1, rev: 0, box, sig })),
    /Invalid identity vault/,
  )
  await assert.rejects(signVaultState(keys, 1.5, box), /Invalid identity vault revision/)
})
