import assert from 'node:assert/strict'
import test from 'node:test'
import * as codec from '../../packages/world-storage/src/codec.ts'
import * as ids from '../../packages/world-storage/src/ids.ts'
import * as protocol from '../../packages/world-storage/src/protocol.ts'

const h = (s: string) => codec.fromHex(s)
const toHex = (b: Uint8Array) => codec.toHex(b)
const WORLD_ID = Uint8Array.from({ length: 32 }, (_, i) => i)
const OWNER = h('ab'.repeat(32))

test('params kind 6 (game) encodes exactly and round-trips', () => {
  const worldHex = toHex(WORLD_ID)
  for (const epoch of [0, 1, 0x12345678, 0xffffffff]) {
    const params = ids.gameParams(WORLD_ID, epoch, OWNER)
    const bytes = protocol.encodeParams(params)
    assert.equal(bytes.length, 74)
    const epochHex = epoch.toString(16).padStart(8, '0')
    assert.equal(
      toHex(bytes),
      `4657575331` + `06` + worldHex + epochHex + toHex(OWNER),
      `params kind 6 epoch ${epoch}`,
    )
    assert.deepEqual(protocol.decodeParams(bytes), params)
  }
  const bytes = protocol.encodeParams(ids.gameParams(WORLD_ID, 0x12345678, OWNER))
  assert.equal(toHex(bytes.slice(0, 6)), '465757533106')
  assert.equal(toHex(bytes.slice(38, 42)), '12345678')
  assert.equal(toHex(bytes.slice(42)), toHex(OWNER))
  const bad = bytes.slice()
  bad[5] = 7
  assert.throws(() => protocol.decodeParams(bad), /Unknown params kind/)
})

test('gameDomain matches the legacy v1 ws1 domain prefix', () => {
  assert.equal(ids.gameDomain(WORLD_ID, 1), 'freeworld/v1/ws1-0001020304050607-e1')
  assert.equal(ids.gameDomain(toHex(WORLD_ID), 42), 'freeworld/v1/ws1-0001020304050607-e42')
  assert.equal(
    ids.gameDomain(toHex(WORLD_ID).toUpperCase(), 1),
    'freeworld/v1/ws1-0001020304050607-e1',
  )
  assert.ok(ids.gameDomain(WORLD_ID, 1).startsWith('freeworld/v1/'))
})

test('base58Encode and contractKeyBase58 match documented vectors', () => {
  assert.equal(ids.base58Encode(new Uint8Array()), '')
  assert.equal(ids.base58Encode(new Uint8Array([0])), '1')
  assert.equal(ids.base58Encode(new Uint8Array([0, 0, 1])), '112')
  // Standard Bitcoin base58 vector (address payload).
  assert.equal(
    ids.base58Encode(h('00010966776006953d5567439e5e39f86a0d273beed61967f6')),
    '16UwLL9Risc3QfPqBUvKofHmBQ7wMtjvM',
  )
  // BLAKE3(fill(3, 32) || fill(4, 32)) = 40d5c4c16a75b6309eecf249a2fa410f71b1bf15ede197ee453432b284fec456
  const codeHash = new Uint8Array(32).fill(3)
  const params = new Uint8Array(32).fill(4)
  assert.equal(
    ids.contractKeyBase58(codeHash, params),
    '5N69jrP9mpag5UEK5PFtfN1A8GYAnv9QvkMFGf3vHHqf',
  )
  assert.equal(
    ids.contractKeyBase58(codeHash, params),
    ids.base58Encode(ids.contractKey(codeHash, params).instance),
  )
})

test('deriveWorldForIdentity is deterministic and returns fixed-shape world params', () => {
  const pk = h('11'.repeat(32))
  const a = ids.deriveWorldForIdentity(pk)
  const b = ids.deriveWorldForIdentity(toHex(pk))
  assert.deepEqual(a, b)
  assert.equal(a.epoch, 1)
  assert.equal(a.seed.length, 16)
  assert.equal(a.worldId.length, 32)
  assert.equal(a.owner.length, 32)
  assert.deepEqual(a.owner, pk)
  assert.deepEqual(
    a.seed,
    ids.hashDomain('freeworld/world-storage/1/ui-seed', [pk]).slice(0, 16),
  )
  const nonce = ids.hashDomain('freeworld/world-storage/1/ui-nonce', [pk])
  assert.deepEqual(a.worldId, ids.worldId(pk, nonce))
  assert.equal(protocol.encodeParams(ids.gameParams(a.worldId, a.epoch, a.owner)).length, 74)
  const other = ids.deriveWorldForIdentity(h('22'.repeat(32)))
  assert.notDeepEqual(other.worldId, a.worldId)
  assert.notDeepEqual(other.seed, a.seed)
})

test('defaultWorld is a deterministic fixed-shape shared world', () => {
  const a = ids.defaultWorld()
  const b = ids.defaultWorld()
  assert.deepEqual(a, b)
  assert.equal(a.epoch, 1)
  assert.equal(a.worldId.length, 32)
  assert.equal(a.seed.length, 16)
  assert.equal(a.owner.length, 32)
  assert.equal(protocol.encodeParams(ids.gameParams(a.worldId, a.epoch, a.owner)).length, 74)
  assert.deepEqual(a.owner, ids.hashDomain('freeworld/world-storage/1/default-owner', []))
  assert.deepEqual(
    a.seed,
    ids.hashDomain('freeworld/world-storage/1/default-seed', []).slice(0, 16),
  )
  // Fresh arrays on every call so callers cannot mutate the shared constants.
  assert.notEqual(a.worldId, b.worldId)
  assert.notEqual(a.seed, b.seed)
  assert.notEqual(a.owner, b.owner)
  a.worldId[0]! ^= 0xff
  a.seed[0]! ^= 0xff
  a.owner[0]! ^= 0xff
  assert.deepEqual(ids.defaultWorld(), b)
})

test('resolveWorld shares one world across identities when identity worlds are disabled', () => {
  assert.equal(ids.IDENTITY_WORLDS_ENABLED, false)
  const shared = ids.defaultWorld()
  assert.deepEqual(ids.resolveWorld(h('11'.repeat(32))), shared)
  assert.deepEqual(ids.resolveWorld(h('22'.repeat(32))), shared)
  assert.deepEqual(ids.resolveWorld(toHex(h('33'.repeat(32)))), shared)
  const privateWorld = ids.deriveWorldForIdentity(h('11'.repeat(32)))
  assert.notDeepEqual(privateWorld.worldId, shared.worldId)
  assert.notDeepEqual(privateWorld.seed, shared.seed)
  assert.notDeepEqual(privateWorld.owner, shared.owner)
})
