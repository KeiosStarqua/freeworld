import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import * as codec from '../../packages/world-storage/src/codec.ts'
import * as crypto from '../../packages/world-storage/src/crypto.ts'
import * as ids from '../../packages/world-storage/src/ids.ts'
import * as protocol from '../../packages/world-storage/src/protocol.ts'
import * as state from '../../packages/world-storage/src/state.ts'

const fx = JSON.parse(fs.readFileSync('tests/fixtures/world-storage/v1/codec-vectors.json', 'utf8'))
const h = (s: string) => crypto.fromHex(s)
const toHex = (b: Uint8Array) => codec.toHex(b)

test('params and record encodings match Rust golden vectors', () => {
  const byName = new Map(fx.params.map((p: { name: string; hex: string }) => [p.name, p.hex]))
  const pk = h(fx.pk)
  const build = (name: string): protocol.Params => {
    if (name === 'head') return { kind: 1, worldId: new Uint8Array(32).fill(1), owner: pk }
    if (name === 'epoch') {
      return {
        kind: 2,
        worldId: new Uint8Array(32).fill(8),
        epoch: 1,
        owner: pk,
        configDigest: new Uint8Array(32).fill(9),
      }
    }
    if (name === 'terrain') {
      return {
        kind: 3,
        worldId: new Uint8Array(32).fill(1),
        epoch: 2,
        cx: -1,
        cz: 0,
        page: 1,
        layer: 0,
        owner: pk,
        writers: [pk],
      }
    }
    if (name === 'entities') {
      return {
        kind: 4,
        worldId: new Uint8Array(32).fill(2),
        epoch: 1,
        cx: -1,
        cz: 3,
        page: 0,
        owner: pk,
        writers: [pk],
      }
    }
    return { kind: 5, worldId: new Uint8Array(32).fill(5), author: pk, slot: 4 }
  }
  for (const [name, expected] of byName) {
    const p = build(name as string)
    assert.equal(toHex(protocol.encodeParams(p)), expected, `params ${name}`)
    assert.deepEqual(protocol.decodeParams(h(expected as string)), p)
  }

  const tp = protocol.decodeParams(h(byName.get('terrain')!))
  const r0 = protocol.decodeTerrainRecord(h(fx.terrain.record0))
  assert.equal(toHex(protocol.encodeTerrainRecord(r0)), fx.terrain.record0)
  assert.equal(r0.revision, 1n)
  assert.equal(r0.cell, 1)
  assert.equal(r0.value, 10)
  // Rust-signed record must verify in WebCrypto.
  return crypto
    .verifyBytes(fx.pk, protocol.signingMessage(protocol.terrainSignedBytes(r0)), r0.sig)
    .then((ok) => assert.equal(ok, true))
    .then(() => state.validateTerrainRecord(r0, tp))
    .then(() => {
      const bad = { ...r0, value: 11 }
      return assert.rejects(() => state.validateTerrainRecord(bad, tp))
    })
})

test('Rust states/summaries/deltas match TS merge and delta', async () => {
  const pk = h(fx.pk)
  const tp: protocol.Params = {
    kind: 3,
    worldId: new Uint8Array(32).fill(1),
    epoch: 2,
    cx: -1,
    cz: 0,
    page: 1,
    layer: 0,
    owner: pk,
    writers: [pk],
  }
  const stateA = state.decodeTerrainState(h(fx.terrain.stateA))
  const stateB = state.decodeTerrainState(h(fx.terrain.stateB))
  assert.equal(toHex(state.encodeTerrainState(stateA)), fx.terrain.stateA)
  assert.equal(toHex(state.encodeTerrainState(stateB)), fx.terrain.stateB)
  assert.equal(toHex(state.summarizeTerrain(stateA)), fx.terrain.summaryA)
  assert.equal(toHex(state.terrainDelta(stateB, h(fx.terrain.summaryA))), fx.terrain.deltaB)
  const delta = state.decodeTerrainState(h(fx.terrain.deltaB), 64, false)
  const merged = state.mergeTerrain(stateA, delta)
  assert.equal(toHex(state.encodeTerrainState(merged)), fx.terrain.merged)
  // independent of arrival order and validation passes for each record
  const reversed = state.mergeTerrain(state.mergeTerrain([], [...delta].reverse()), stateA)
  assert.equal(toHex(state.encodeTerrainState(reversed)), fx.terrain.merged)
  for (const r of [...stateA, ...stateB]) await state.validateTerrainRecord(r, tp)
  assert.equal(protocol.decodeSummary(h(fx.terrain.summaryA)).entries.length, 2)
})

test('head, manifest, entity and epoch fixtures round-trip and verify', async () => {
  const pk = h(fx.pk)
  const head = protocol.decodeHeadRecord(h(fx.head.record))
  assert.equal(toHex(protocol.encodeHeadRecord(head)), fx.head.record)
  await state.validateHeadRecord(head, { kind: 1, worldId: new Uint8Array(32).fill(1), owner: pk })
  assert.equal(toHex(state.headSummary(head)), fx.head.summary)

  const manifest = protocol.decodeManifestRecord(h(fx.manifest.record))
  assert.equal(toHex(protocol.encodeManifestRecord(manifest)), fx.manifest.record)
  await state.validateManifestRecord(manifest, {
    kind: 5,
    worldId: new Uint8Array(32).fill(5),
    author: pk,
    slot: 4,
  })
  assert.equal(toHex(state.manifestSummary(manifest)), fx.manifest.summary)

  const entity = protocol.decodeEntityRecord(h(fx.entity.record))
  assert.equal(toHex(protocol.encodeEntityRecord(entity)), fx.entity.record)
  assert.equal(toHex(state.encodeEntityState([entity])), fx.entity.state)
  assert.equal(toHex(state.summarizeEntity([entity])), fx.entity.summary)
  await state.validateEntityRecord(entity, {
    kind: 4,
    worldId: new Uint8Array(32).fill(2),
    epoch: 1,
    cx: -1,
    cz: 3,
    page: 0,
    owner: pk,
    writers: [pk],
  })

  const payload = h(fx.epoch.payload)
  const cfg = protocol.decodeEpochPayload(payload)
  assert.equal(toHex(protocol.encodeEpochPayload(cfg)), fx.epoch.payload)
  assert.equal(toHex(protocol.epochDigest(cfg)), fx.epoch.digest)
  await state.validateEpochStateBlob(
    h(fx.epoch.state),
    {
      kind: 2,
      worldId: new Uint8Array(32).fill(8),
      epoch: 1,
      owner: pk,
      configDigest: h(fx.epoch.digest),
    },
    protocol.encodeEpochPayload,
    protocol.decodeEpochPayload,
  )
  assert.equal(ids.worldId(new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)).length, 32)
  // Contract id = BLAKE3(code hash || params) per Freenet key derivation.
  const key = ids.contractKey(new Uint8Array(32).fill(3), new Uint8Array(32).fill(4))
  assert.equal(key.instance.length, 32)
})
