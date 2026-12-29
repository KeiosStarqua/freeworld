import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  buildStreamedChunkGroup,
  buildStreamTerrainMesh,
} from '../../packages/renderer-three/src/streamWorld.ts'
import { WorldGenerator, fromHex, resolveChunk } from '../../packages/world-storage/src/index.ts'

test('streamed chunk builds 33x33 terrain mesh and instanced entities from generated data', async () => {
  const gen = await WorldGenerator.fromBytes(fs.readFileSync('artifacts/wasm/worldgen.wasm'))
  const world = {
    worldId: new Uint8Array(32).fill(0xab),
    epoch: 1,
    seed: fromHex('00112233445566778899aabbccddeeff'),
  }
  const base = gen.chunk(world, -1, 2)
  const resolved = resolveChunk({
    key: '-1,2',
    cx: -1,
    cz: 2,
    base,
    records: [],
    status: 'generated',
  })
  const mesh = buildStreamTerrainMesh(resolved)
  assert.equal(mesh.geometry.getAttribute('position').count, 33 * 33)
  assert.equal(mesh.geometry.getIndex()?.count, 32 * 32 * 6)
  assert.equal(mesh.position.x, -32)
  assert.equal(mesh.position.z, 64)
  const group = buildStreamedChunkGroup(resolved)
  assert.equal(group.name, 'stream-chunk:-1,2')
  const instanced = group.children.filter((c) => 'isInstancedMesh' in c)
  assert.ok(instanced.length <= 10)
  // Changing a height override changes the mesh vertex deterministically.
  const a = resolved.heights[0]
  const resolved2 = resolveChunk({
    key: '-1,2',
    cx: -1,
    cz: 2,
    base,
    records: [
      {
        worldId: world.worldId,
        epoch: 1,
        cx: -1,
        cz: 2,
        page: 0,
        layer: 0,
        cell: 0,
        value: (a ?? 0) + 8,
        revision: 1n,
        writer: new Uint8Array(32),
        sig: new Uint8Array(64),
      },
    ],
    status: 'pending',
  })
  const mesh2 = buildStreamTerrainMesh(resolved2)
  const p1 = mesh.geometry.getAttribute('position').getY(0)
  const p2 = mesh2.geometry.getAttribute('position').getY(0)
  assert.equal(p2, p1 + 1)
})
