import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createEngine, newIdentity, sign } from '../../packages/wasm-bindings/src/core.ts'
import { authenticatedId } from '../../packages/freenet-client/src/packet.ts'
import { WorldGenerator } from '../../packages/world-storage/src/generator.ts'
import { defaultWorld, gameDomain } from '../../packages/world-storage/src/ids.ts'

const engineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const worldgenWasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')
const world = defaultWorld()
const domain = gameDomain(world.worldId, world.epoch)
const NO_WATER = -2147483648

test('ws1 tile query matches canonical worldgen heights and water', async () => {
  const engine = await createEngine(engineWasm, domain)
  const gen = await WorldGenerator.fromBytes(worldgenWasm)
  for (const [cx, cz] of [[0, 0], [-1, 0], [0, -1], [-1, -1]] as const) {
    const chunk = gen.chunk(world, cx, cz)
    for (const [lx, lz] of [[0, 0], [7, 12], [31, 31], [16, 4]] as const) {
      const x = cx * 32 + lx
      const z = cz * 32 + lz
      const rule = engine('tile', { x, z })
      assert.equal(rule.height, chunk.heights[lz * 33 + lx], `height ${x},${z}`)
      assert.equal(rule.water, chunk.water[lz * 32 + lx] !== NO_WATER, `water ${x},${z}`)
    }
  }
  const far = engine('tile', { x: 73, z: 0 })
  assert.equal(typeof far.height, 'number')
  assert.throws(() => engine('tile', { x: 1_048_576, z: 0 }), /Outside the map/)
  assert.throws(() => engine('tile', { x: 0, z: -1_048_577 }), /Outside the map/)
})

test('ws1 canonical gather, craft and build succeed outside the legacy 145x145 map', async () => {
  const engine = await createEngine(engineWasm, domain)
  engine('reset')
  type Surface = { x: number; z: number; resource: number; template: number; id: string }
  const surface: Surface[] = []
  for (let cx = 3; cx <= 10 && surface.length < 200; cx++) {
    for (const cz of [-2, -1, 0, 1, 2]) {
      surface.push(...engine('resources', { cx, cz }).resources)
    }
  }
  const gen = await WorldGenerator.fromBytes(worldgenWasm)
  let wood: { x: number; z: number } | null = null
  for (let cx = 3; cx <= 10 && !wood; cx++) {
    for (let cz = -2; cz <= 2 && !wood; cz++) {
      const chunk = gen.chunk(world, cx, cz)
      const e = chunk.entities.find((e) => e.template === 5 || e.template === 6)
      if (e) wood = { x: e.x / 8, z: e.z / 8 }
    }
  }
  const stone = surface.find((r) => r.resource === 2)
  assert.ok(wood, 'canonical wood beyond x=72')
  assert.ok(stone, 'canonical stone beyond x=72')
  assert.ok(wood.x > 72 && stone.x > 72)
  assert.ok([1, 5].includes(engine('tile', { x: wood.x, z: wood.z }).resource))
  assert.equal(engine('tile', { x: stone.x, z: stone.z }).resource, stone.resource)

  let site: [number, number] | null = null
  for (let x = 96; x < 160 && !site; x++) {
    for (let z = -32; z < 32; z++) {
      const t = engine('tile', { x, z })
      if (!t.water && !t.structure && t.resource === 0 && t.height > 0 && t.height < 64) {
        site = [x, z]
        break
      }
    }
  }
  assert.ok(site, 'dry build site beyond x=72')

  const identity = await newIdentity()
  const actions = [
    { Gather: [wood.x, wood.z] },
    { Craft: 'plank' },
    { Gather: [stone.x, stone.z] },
    { Build: [site[0], site[1], 'hut', ''] },
  ] as const
  let parent = 'root'
  const events = []
  for (const action of actions) {
    const packet = await sign(identity, domain, 'haven', parent, action as never)
    parent = await authenticatedId(packet)
    events.push(packet)
  }
  const result = engine('reset', { events })
  assert.deepEqual(result.view.rejected, {})
  const buildings = result.view.game.realms.haven.buildings
  assert.ok(buildings[`${site[0]},${site[1]}`], 'hut built beyond legacy bounds')
  assert.equal(result.view.game.players[identity.pk]?.homes?.haven?.[0], site[0])
})

test('ws1 contested far gather converges to one winner in any order', async () => {
  const engine = await createEngine(engineWasm, domain)
  engine('reset')
  const list = engine('resources', { cx: 4, cz: 0 }).resources
  const target = list[0] ?? engine('resources', { cx: 4, cz: 1 }).resources[0]
  assert.ok(target && target.x > 72)
  const a = await sign(await newIdentity(), domain, 'haven', 'root', { Gather: [target.x, target.z] })
  const b = await sign(await newIdentity(), domain, 'haven', 'root', { Gather: [target.x, target.z] })
  const forward = engine('reset', { events: [a, b, b] })
  assert.equal(Object.keys(forward.view.rejected).length, 1)
  assert.equal(Object.keys(forward.view.game.players).length, 1)
  const reverse = engine('reset', { events: [b, a] })
  assert.deepEqual(forward.view, reverse.view)
})

test('legacy domains keep their finite map and reject tile queries outside ±72', async () => {
  const legacy = await createEngine(engineWasm, 'freeworld/v1/test')
  assert.throws(() => legacy('tile', { x: 73, z: 0 }), /Outside the map/)
  assert.equal(legacy('tile', { x: 0, z: 7 }).resource, 1)
})
