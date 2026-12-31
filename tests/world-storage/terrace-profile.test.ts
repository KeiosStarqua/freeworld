import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createEngine, newIdentity, sign } from '../../packages/wasm-bindings/src/core.ts'
import { authenticatedId } from '../../packages/freenet-client/src/packet.ts'
import { WorldGenerator } from '../../packages/world-storage/src/generator.ts'
import {
  defaultWorld,
  gameDomain,
  terraceGameDomain,
  terraceWorld,
} from '../../packages/world-storage/src/ids.ts'
import { NO_WATER } from '../../packages/world-storage/src/constants.ts'
import { MotionWorld, validateStep } from '../../packages/motion/src/world.ts'

const defaultWasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')
const terraceWasm = fs.readFileSync('artifacts/wasm/worldgen-terrace.wasm')
const defaultEngineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const terraceEngineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine-terrace.wasm')
const world = defaultWorld()
const terrace = terraceWorld()
const defaultDomain = gameDomain(world.worldId, world.epoch)
const terraceDomain = terraceGameDomain(terrace.worldId, terrace.epoch)

test('terrace profile quantizes dry vertices, preserves water and shares halo seams', async () => {
  const plain = await WorldGenerator.fromBytes(defaultWasm)
  const terraced = await WorldGenerator.fromBytes(terraceWasm)
  let dryChanged = 0
  for (const [cx, cz] of [
    [0, 0],
    [-1, -1],
    [1, 2],
    [10, 10],
  ] as const) {
    const before = plain.chunk(world, cx, cz)
    const after = terraced.chunk(terrace, cx, cz)
    assert.deepEqual(Array.from(after.water), Array.from(before.water))
    for (let lz = 0; lz < 32; lz++) {
      for (let lx = 0; lx < 32; lx++) {
        const cell = lz * 32 + lx
        const wet = after.water[cell] !== NO_WATER
        if (wet) {
          assert.equal(after.heights[lz * 33 + lx], before.heights[lz * 33 + lx])
        } else {
          const h = after.heights[lz * 33 + lx]!
          assert.equal(h % 4, 0, `terrace height ${lx},${lz} = ${h}`)
          if (before.heights[lz * 33 + lx] !== h) dryChanged++
        }
      }
    }
    const east = terraced.chunk(terrace, cx + 1, cz)
    const south = terraced.chunk(terrace, cx, cz + 1)
    for (let i = 0; i <= 32; i++) {
      assert.equal(after.heights[i * 33 + 32], east.heights[i * 33])
      assert.equal(after.heights[32 * 33 + i], south.heights[i])
    }
  }
  assert.ok(dryChanged > 0, 'terrace profile changes dry terrain')
})

test('terrace engine tiles, sites and wildlife match canonical generator data', async () => {
  const generator = await WorldGenerator.fromBytes(terraceWasm)
  const engine = await createEngine(terraceEngineWasm, terraceDomain)
  engine('reset')
  for (const [cx, cz] of [
    [0, 0],
    [-1, -1],
  ] as const) {
    const chunk = generator.chunk(terrace, cx, cz)
    for (let lz = 0; lz < 32; lz++) {
      for (let lx = 0; lx < 32; lx++) {
        const x = cx * 32 + lx
        const z = cz * 32 + lz
        const rule = engine('tile', { x, z })
        assert.equal(rule.height, chunk.heights[lz * 33 + lx], `height ${x},${z}`)
        assert.equal(rule.water, chunk.water[lz * 32 + lx] !== NO_WATER, `water ${x},${z}`)
      }
    }
  }
  const engineSites = engine('sites', { x: 0, z: 0, r: 1024 }).sites
  const genSites = generator.sites(terrace, 0, 0, 1024)
  assert.ok(genSites.length > 0)
  assert.deepEqual(
    engineSites.map((s: { id: string; y: number }) => [s.id, s.y]),
    genSites.map((s) => [s.id, s.y]),
  )
  const engineWild = engine('wildlife', { cx: 5, cz: 0 }).wildlife
  const genWild = generator.wildlife(terrace, 5, 0)
  assert.ok(genWild.length > 0)
  assert.deepEqual(
    engineWild.map((w: { id: string; y: number }) => [w.id, w.y]),
    genWild.map((w) => [w.id, w.y]),
  )
})

test('terrace canonical actions use terrace heights and water', async () => {
  const generator = await WorldGenerator.fromBytes(terraceWasm)
  const engine = await createEngine(terraceEngineWasm, terraceDomain)
  engine('reset')
  const chunk = generator.chunk(terrace, 0, 0)
  let wood: [number, number] | null = null
  for (const e of chunk.entities) {
    if (e.template === 5 || e.template === 6) {
      wood = [e.x / 8, e.z / 8]
      break
    }
  }
  assert.ok(wood, 'terrace world has wood')
  let stone: [number, number] | null = null
  for (let x = -64; x <= 64 && !stone; x++) {
    for (let z = -64; z <= 64 && !stone; z++) {
      const rule = engine('tile', { x, z })
      if (!rule.water && rule.resource === 2) stone = [x, z]
    }
  }
  assert.ok(stone, 'terrace world has stone')
  let site: [number, number] | null = null
  for (let x = -64; x <= 64 && !site; x++) {
    for (let z = -64; z <= 64 && !site; z++) {
      const rule = engine('tile', { x, z })
      if (!rule.water && rule.resource === 0 && !rule.structure && rule.height > 0 && rule.height < 64)
        site = [x, z]
    }
  }
  assert.ok(site, 'terrace world has a dry build tile')
  const identity = await newIdentity()
  let parent = 'root'
  const events = []
  for (const action of [
    { Gather: wood },
    { Craft: 'plank' },
    { Gather: stone },
    { Build: [site[0], site[1], 'hut', ''] },
    { Home: site },
  ] as const) {
    const packet = await sign(identity, terraceDomain, 'haven', parent, action as never)
    parent = await authenticatedId(packet)
    events.push(packet)
  }
  const result = engine('reset', { events })
  assert.deepEqual(result.view.rejected, {})
  assert.ok(result.view.game.realms.haven.buildings[`${site[0]},${site[1]}`])
  assert.deepEqual(result.view.game.players[identity.pk]?.homes.haven, site)
})

test('terrace steps are traversable while taller cliffs stay blocked', async () => {
  const generator = await WorldGenerator.fromBytes(terraceWasm)
  const engine = await createEngine(terraceEngineWasm, terraceDomain)
  let stepOk = false
  for (const [cx, cz] of [
    [0, 0],
    [-1, -1],
    [-9, -52],
    [-20, 30],
  ] as const) {
    const chunk = generator.chunk(terrace, cx, cz)
    const heightAt = (x: number, z: number) => {
      const lx = ((x % 32) + 32) % 32
      const lz = ((z % 32) + 32) % 32
      return chunk.heights[lz * 33 + lx]!
    }
    const motion = new MotionWorld({ heightAt })
    for (let lz = 0; lz < 31 && !stepOk; lz++) {
      for (let lx = 0; lx < 31 && !stepOk; lx++) {
        const x = cx * 32 + lx
        const z = cz * 32 + lz
        const a = engine('tile', { x, z })
        const b = engine('tile', { x: x + 1, z })
        if (a.water || b.water) continue
        const delta = Math.abs(a.height - b.height)
        if (delta === 0 || delta === 4) {
          const to = validateStep(motion, { x: lx, z: lz }, 'E') as { x: number }
          assert.equal(to.x, lx + 1)
          if (delta === 4) stepOk = true
        }
      }
    }
    if (stepOk) break
  }
  assert.ok(stepOk, 'found a traversable 0.5-tile terrace step')
  // A taller quantized riser remains a blocked cliff under the same motion rule.
  const cliff = new MotionWorld({
    heightAt: (x, z) => (x === 1 && z === 0 ? 12 : 4),
  })
  assert.throws(() => validateStep(cliff, { x: 0, z: 0 }, 'E'), /HEIGHT_TOO_STEEP/)
})

test('default engine still targets the ws1 canonical world, not the wst terrace domain', async () => {
  const defaultEngine = await createEngine(defaultEngineWasm, defaultDomain)
  const terraceEngine = await createEngine(terraceEngineWasm, terraceDomain)
  const plain = defaultEngine('tile', { x: 2, z: 7 })
  const stepped = terraceEngine('tile', { x: 2, z: 7 })
  assert.equal(plain.height, 9)
  assert.equal(stepped.height, 8)
  assert.equal(defaultDomain, 'freeworld/v1/ws1-9bce1b77a739275f-e4')
  assert.equal(terraceDomain, 'freeworld/v1/wst-9bce1b77a739275f-e4')
})
