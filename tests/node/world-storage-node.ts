// Live local-node World Storage v1 write-path integration: signed terrain/entity edits
// through WorldEditController + WorldPatchWriter/NodePatchReader on a real isolated node.
// Driven by scripts/freenet/test-world-storage-node.sh (FW_PORT points at the node).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  NodePatchReader,
  TEMPLATE,
  TERRAIN_LAYERS,
  WorldGenerator,
  WorldStorageNode,
  WorldStreamer,
  defaultWorld,
  fromHex,
  openBrowserWorldStorage,
  toHex,
  type WorldConfig,
} from '../../packages/world-storage/src/index.ts'
import {
  WorldEditError,
  canWrite,
  createWorldEditController,
} from '../../packages/world-storage/src/editor.ts'
import { testIdentity } from '../fixtures/identity.ts'

const port = process.env.FW_PORT
assert.ok(port, 'FW_PORT is required')
const url = `ws://127.0.0.1:${port}/v1/contract/command`
const terrainWasm = new Uint8Array(fs.readFileSync('artifacts/wasm/world-storage-terrain.wasm'))
const entityWasm = new Uint8Array(fs.readFileSync('artifacts/wasm/world-storage-entities.wasm'))
const worldgenWasm = new Uint8Array(fs.readFileSync('artifacts/wasm/worldgen.wasm'))

const identity = await testIdentity('world-storage-node/e2e')
const other = await testIdentity('world-storage-node/unauthorized')
const owner = fromHex(identity.pk)
const writers = [owner]
assert.equal(canWrite(writers, identity.pk), true)
assert.equal(canWrite(writers, other.pk), false)
console.log('OK: deterministic test identity is in the writers allowlist')

const baseWorld = defaultWorld()
const world: WorldConfig = {
  worldId: baseWorld.worldId,
  epoch: baseWorld.epoch,
  seed: baseWorld.seed,
}
const generator = await WorldGenerator.fromBytes(worldgenWasm)
const node = new WorldStorageNode({
  url,
  timeoutMs: 15000,
  persistent: true,
  maxInFlight: 4,
  maxQueue: 32,
})
let storage: Awaited<ReturnType<typeof openBrowserWorldStorage>> | null = null
let node2: WorldStorageNode | null = null
try {
  storage = await openBrowserWorldStorage({
    node,
    ownsNode: false,
    terrainWasm,
    entityWasm,
    world,
    owner,
    writers,
    timeoutMs: 15000,
    retries: 1,
    retryDelayMs: 100,
    maxEntityPages: 2,
    pollIntervalMs: 100000,
    maxPollIntervalMs: 100000,
    maxWatchedChunks: 1,
  })
  const streamer = new WorldStreamer({ generator, world })
  const controller = createWorldEditController({
    storage,
    streamer,
    world,
    writers,
    signer: identity,
    owner,
  })
  assert.equal(controller.authorized, true)

  // 1. Terrain height edit creates the page 0 layer 0 shard.
  const heightEdit = await controller.editable(
    0,
    0,
    TERRAIN_LAYERS.height,
    { lx: 5, lz: 3 },
    48,
  )
  assert.equal(heightEdit.record.page, 0)
  assert.equal(heightEdit.record.cell, 3 * 32 + 5)
  assert.equal(heightEdit.record.revision, 1n)
  assert.equal(heightEdit.result.status, 'created')
  assert.equal(controller.pendingStatus(0, 0).status, 'synced')
  assert.equal(streamer.resolved(0, 0)!.heights[3 * 33 + 5], 48)
  let terrainRead = await storage.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.equal(terrainRead.status, 'verified')
  assert.equal(terrainRead.records[0]!.value, 48)
  assert.equal(terrainRead.records[0]!.revision, 1n)
  console.log('OK: signed terrain edit PUT and verified remote read')

  // 2. Updating the same cell uses revision+1 and wins remotely.
  const updated = await controller.editable(
    0,
    0,
    TERRAIN_LAYERS.height,
    { lx: 5, lz: 3 },
    64,
  )
  assert.equal(updated.record.revision, 2n)
  assert.equal(updated.result.status, 'updated')
  terrainRead = await storage.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.equal(terrainRead.records[0]!.value, 64)
  assert.equal(terrainRead.records[0]!.revision, 2n)
  assert.equal(streamer.resolved(0, 0)!.heights[3 * 33 + 5], 64)
  console.log('OK: terrain revision+1 UPDATE wins remotely')

  // 3. Entity place then remove through the entities contract.
  const entityId = fromHex('00112233445566778899aabbccddeeff')
  const placed = await controller.editEntity({
    cx: 0,
    cz: 0,
    page: 0,
    slot: 4,
    template: TEMPLATE.pine,
    entityId,
    x: 5 * 8,
    y: 48,
    z: 3 * 8,
    rot: 0,
    scale: 1024,
    state: 1,
  })
  assert.equal(placed.record.revision, 1n)
  assert.equal(placed.result.status, 'created')
  let entityRead = await storage.readEntity(0, 0, 0)
  assert.equal(entityRead.status, 'verified')
  assert.equal(entityRead.records[0]!.slot, 4)
  assert.equal(entityRead.records[0]!.state, 1)
  let resolved = streamer.resolved(0, 0)!
  assert.ok(resolved.entities.some((e) => e.id === toHex(entityId)))
  console.log('OK: signed entity place PUT and verified remote read')

  const removed = await controller.editEntity({
    cx: 0,
    cz: 0,
    page: 0,
    slot: 4,
    template: TEMPLATE.pine,
    entityId,
    x: 5 * 8,
    y: 48,
    z: 3 * 8,
    rot: 0,
    scale: 1024,
    state: 0,
  })
  assert.equal(removed.record.revision, 2n)
  assert.equal(removed.result.status, 'updated')
  entityRead = await storage.readEntity(0, 0, 0)
  assert.equal(entityRead.records[0]!.state, 0)
  assert.equal(entityRead.records[0]!.revision, 2n)
  resolved = streamer.resolved(0, 0)!
  assert.ok(resolved.removedEntities.includes(toHex(entityId)))
  assert.equal(resolved.entities.some((e) => e.id === toHex(entityId)), false)
  assert.equal(controller.pendingStatus(0, 0).status, 'synced')
  console.log('OK: entity removal revision+1 UPDATE hides entity')

  // 4. Unauthorized signer is rejected before signing/mutation.
  const unauthorized = createWorldEditController({
    storage,
    streamer,
    world,
    writers,
    signer: other,
    owner,
  })
  assert.equal(unauthorized.authorized, false)
  const beforeTerrain = await storage.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  const beforeEntity = await storage.readEntity(0, 0, 0)
  await assert.rejects(
    () => unauthorized.editable(0, 0, TERRAIN_LAYERS.height, { lx: 6, lz: 4 }, 99),
    (error: unknown) => error instanceof WorldEditError && error.code === 'NOT_A_WRITER',
  )
  await assert.rejects(
    () =>
      unauthorized.editEntity({
        cx: 0,
        cz: 0,
        page: 0,
        slot: 5,
        template: TEMPLATE.pine,
        entityId: new Uint8Array(16).fill(0x77),
        x: 1,
        y: 1,
        z: 1,
        state: 1,
      }),
    (error: unknown) => error instanceof WorldEditError && error.code === 'NOT_A_WRITER',
  )
  const afterTerrain = await storage.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  const afterEntity = await storage.readEntity(0, 0, 0)
  assert.deepEqual(
    afterTerrain.records.map((r) => [r.cell, r.value, r.revision]),
    beforeTerrain.records.map((r) => [r.cell, r.value, r.revision]),
  )
  assert.deepEqual(
    afterEntity.records.map((r) => [r.slot, r.state, r.revision]),
    beforeEntity.records.map((r) => [r.slot, r.state, r.revision]),
  )
  assert.equal(streamer.chunk(0, 0)!.status, 'synced')
  console.log('OK: unauthorized signer rejected before mutation')

  // 5. Reload simulation: second node connection + fresh NodePatchReader/WorldStreamer.
  await storage.close()
  storage = null
  await node.close()
  node2 = new WorldStorageNode({
    url,
    timeoutMs: 15000,
    persistent: true,
    maxInFlight: 4,
    maxQueue: 32,
  })
  const reader2 = new NodePatchReader({
    node: node2,
    terrainWasm,
    entityWasm,
    world,
    owner,
    writers,
    retries: 1,
    timeoutMs: 15000,
    maxEntityPages: 2,
  })
  const terrain2 = await reader2.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.equal(terrain2.status, 'verified')
  assert.equal(terrain2.records[0]!.value, 64)
  assert.equal(terrain2.records[0]!.revision, 2n)
  const entity2 = await reader2.readEntity(0, 0, 0)
  assert.equal(entity2.status, 'verified')
  assert.equal(entity2.records[0]!.state, 0)
  assert.equal(entity2.records[0]!.revision, 2n)
  const streamer2 = new WorldStreamer({
    generator,
    world,
    patches: reader2,
    maxEntityPages: 2,
  })
  const chunk2 = await streamer2.loadChunk(0, 0)
  assert.equal(chunk2.patchStatus, 'verified')
  assert.equal(chunk2.entityPatchStatus, 'verified')
  const resolved2 = streamer2.resolved(0, 0)!
  assert.equal(resolved2.heights[3 * 33 + 5], 64)
  assert.equal(resolved2.heightOverrides.get(101), 64)
  assert.ok(resolved2.removedEntities.includes(toHex(entityId)))
  assert.equal(resolved2.entities.some((e) => e.id === toHex(entityId)), false)
  console.log('OK: fresh connection/streamer sees verified terrain override and entity removal')

  console.log('World Storage node integration passed')
} finally {
  if (storage) await storage.close().catch(() => {})
  await node.close().catch(() => {})
  if (node2) await node2.close().catch(() => {})
}
process.exit(0)
