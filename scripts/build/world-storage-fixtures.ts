// Generates deterministic golden vectors from artifacts/wasm/worldgen.wasm.
// Native Rust tests assert the same vectors, proving native/WASM parity.
import fs from 'node:fs'
import { WorldGenerator } from '../../packages/world-storage/src/generator.ts'
import { fromHex } from '../../packages/world-storage/src/crypto.ts'

const wasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')
const gen = await WorldGenerator.fromBytes(wasm)
const world = {
  worldId: fromHex('a'.repeat(64)),
  epoch: 1,
  seed: fromHex('0123456789abcdef0123456789abcdef'),
}
const out: Record<string, unknown> = {
  schema: 'freeworld.world-storage.v1.golden',
  generator: gen.generatorInfo(),
  world: { worldId: 'a'.repeat(64), epoch: 1, seed: '0123456789abcdef0123456789abcdef' },
  macros: [
    [0, 0],
    [-1, -1],
    [1048575, -1048576],
  ].map(([x, z]) => ({ x, z, ...gen.macro(world, x!, z!) })),
  region: gen.region(world, 0, 0),
  chunks: [] as unknown[],
}
const t0 = performance.now()
for (const [cx, cz] of [
  [0, 0],
  [-1, -1],
  [32767, -32768],
] as const) {
  const start = performance.now()
  const c = gen.chunk(world, cx, cz)
  const ms = performance.now() - start
  out.chunks.push({
    cx,
    cz,
    heights: Array.from(c.heights),
    biomes: Array.from(c.biomes),
    materials: Array.from(c.materials),
    water: Array.from(c.water),
    entities: c.entities,
    generationMs: Math.round(ms),
  })
}
out.totalMs = Math.round(performance.now() - t0)
fs.mkdirSync('tests/fixtures/world-storage/v1', { recursive: true })
fs.writeFileSync(
  'tests/fixtures/world-storage/v1/worldgen-golden.json',
  JSON.stringify(out, null, 1) + '\n',
)
console.log('wrote worldgen golden', out.totalMs, 'ms')
