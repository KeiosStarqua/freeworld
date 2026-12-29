import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  TERRAIN_LAYERS,
  WorldGenerator,
  WorldStreamer,
  decodeTerrainState,
  encodeTerrainState,
  encodeParams,
  toHex,
  fromHex,
  mergeTerrain,
  newIdentity,
  openWorldCache,
  signTerrainRecord,
  syncTerrainShard,
  validateTerrainRecord,
} from '../../packages/world-storage/src/index.ts'
import type { Params, TerrainRecord } from '../../packages/world-storage/src/index.ts'

const wasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')
const world = {
  worldId: new Uint8Array(32).fill(0xab),
  epoch: 1,
  seed: fromHex('00112233445566778899aabbccddeeff'),
}

test('streamer caches base chunks, resolves overrides and reset markers', async () => {
  const gen = await WorldGenerator.fromBytes(wasm)
  const cache = await openWorldCache()
  assert.equal(cache.available, true)
  const streamer = new WorldStreamer({ generator: gen, world, cache })
  const chunk = await streamer.loadChunk(2, -2)
  assert.equal(chunk.status, 'generated')
  const cached = await cache.getBase(world.worldId, 1, 2, -2)
  assert.ok(cached)
  assert.deepEqual(Array.from(cached.chunk.heights), Array.from(chunk.base.heights))
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const params: Params = {
    kind: 3,
    worldId: world.worldId,
    epoch: 1,
    cx: 2,
    cz: -2,
    page: 0,
    layer: TERRAIN_LAYERS.height,
    owner: pk,
    writers: [pk],
  }
  const baseVal = chunk.base.heights[0]
  const height = await signTerrainRecord(
    {
      worldId: world.worldId,
      epoch: 1,
      cx: 2,
      cz: -2,
      page: 0,
      layer: TERRAIN_LAYERS.height,
      cell: 0,
      value: baseVal + 8,
      revision: 1n,
    },
    id,
  )
  await validateTerrainRecord(height, params)
  const changes=[]
  const unsubscribe=streamer.subscribe(data=>changes.push([data.status,data.heights[0]]))
  await streamer.applyTerrainEdit(height)
  let resolved = streamer.resolved(2, -2)!
  assert.equal(resolved.heights[0], baseVal + 8)
  assert.equal(resolved.status, 'pending')
  assert.equal((await cache.listPending()).length, 1)
  const reset = await signTerrainRecord(
    {
      worldId: world.worldId,
      epoch: 1,
      cx: 2,
      cz: -2,
      page: 0,
      layer: TERRAIN_LAYERS.reset,
      cell: 0,
      value: 0,
      revision: 2n,
    },
    id,
  )
  await streamer.applyTerrainEdit(reset)
  unsubscribe()
  streamer.markSynced(2,-2)
  assert.deepEqual(changes,[["pending",baseVal+8],["pending",baseVal]])
  resolved = streamer.resolved(2, -2)!
  assert.equal(resolved.heights[0], baseVal)
})

test('openWorldCache keeps verified chunks in session memory without IndexedDB', async () => {
  const cache = await openWorldCache()
  assert.equal(cache.available, true)
  assert.equal(await cache.getBase(world.worldId, 1, 9, 9), null)
  const gen = await WorldGenerator.fromBytes(wasm)
  const streamer = new WorldStreamer({ generator: gen, world, cache })
  const chunk = await streamer.loadChunk(0, 0)
  assert.equal(chunk.status, 'generated')
  assert.ok(await cache.getBase(world.worldId, 1, 0, 0))
  await cache.putPending({
    id: 'p1',
    kind: 'terrain',
    worldId: toHex(world.worldId),
    epoch: 1,
    cx: 0,
    cz: 0,
    paramsKey: 'k',
    bytes: new Uint8Array([1]),
    createdAt: 1,
  })
  assert.equal((await cache.listPending()).length, 1)
  await cache.deletePending('p1')
  assert.equal((await cache.listPending()).length, 0)
})

test('syncTerrainShard PUTs missing shard, reconciles with max register and validates remote', async () => {
  const store = new Map<string, Uint8Array>()
  let puts = 0
  let updates = 0
  const keyOf = (paramsBytes: Uint8Array) => toHex(paramsBytes)
  const node = {
    async get(_wasm: Uint8Array, paramBytes: Uint8Array) {
      return store.get(keyOf(paramBytes)) ?? null
    },
    async put(_wasm: Uint8Array, paramBytes: Uint8Array, state: Uint8Array) {
      puts++
      store.set(keyOf(paramBytes), state)
    },
    async update(_wasm: Uint8Array, paramBytes: Uint8Array, delta: Uint8Array) {
      updates++
      const remote = store.get(keyOf(paramBytes)) ?? new Uint8Array()
      const merged = mergeTerrain(decodeTerrainState(remote), decodeTerrainState(delta, 64, false))
      store.set(keyOf(paramBytes), encodeTerrainState(merged))
    },
  }
  const gen = await WorldGenerator.fromBytes(wasm)
  const streamer = new WorldStreamer({ generator: gen, world })
  await streamer.loadChunk(0, 0)
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const params: Params = {
    kind: 3,
    worldId: world.worldId,
    epoch: 1,
    cx: 0,
    cz: 0,
    page: 0,
    layer: TERRAIN_LAYERS.height,
    owner: pk,
    writers: [pk],
  }
  const rec = (rev: bigint, value: number) =>
    signTerrainRecord(
      {
        worldId: world.worldId,
        epoch: 1,
        cx: 0,
        cz: 0,
        page: 0,
        layer: TERRAIN_LAYERS.height,
        cell: 7,
        value,
        revision: rev,
      },
      id,
    )
  const r1 = await rec(1n, 10)
  let res = await syncTerrainShard({ node, wasm, params, localRecords: [r1] })
  assert.equal(res.status, 'created')
  assert.equal(puts, 1)
  assert.equal(decodeTerrainState(store.get(keyOf(encodeParams(params)))!)[0]!.value, 10)

  // No local changes: remote is unchanged -> synced, no network write.
  res = await syncTerrainShard({ node, wasm, params, localRecords: [] })
  assert.equal(res.status, 'synced')
  assert.equal(puts, 1)
  assert.equal(updates, 0)

  // Newer revision sends only the differing slot via UPDATE.
  const r2 = await rec(2n, 20)
  res = await syncTerrainShard({ node, wasm, params, localRecords: [r2] })
  assert.equal(res.status, 'updated')
  assert.equal(updates, 1)
  assert.equal(decodeTerrainState(store.get(keyOf(encodeParams(params)))!)[0]!.value, 20)

  // Older local pending must not overwrite remote newer record.
  res = await syncTerrainShard({ node, wasm, params, localRecords: [r1] })
  assert.equal(res.status, 'synced')
  assert.equal(decodeTerrainState(store.get(keyOf(encodeParams(params)))!)[0]!.value, 20)

  // Tampered remote state is rejected by client verification.
  const bad = await rec(1n, 11)
  const badState = encodeTerrainState([{ ...bad, sig: new Uint8Array(64).fill(1) }])
  store.set(keyOf(encodeParams(params)), badState)
  await assert.rejects(() => syncTerrainShard({ node, wasm, params, localRecords: [] }))
  void (rec as unknown as TerrainRecord)
})
