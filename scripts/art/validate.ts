import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import {
  validateCatalog,
  expand,
  catalogFingerprint,
  buildings,
  templates,
  wildlife,
} from '../../packages/renderer-three/src/procedural/grammar.ts'
import { bake } from '../../packages/renderer-three/src/procedural/bake.ts'

const path = process.argv[2] ?? 'packages/renderer-three/src/procedural/catalog.json'
const file = readFileSync(path)
if (file.length > 1048576) throw new Error('Catalog is over 1 MiB')
const catalog: unknown = JSON.parse(file.toString())
validateCatalog(catalog)
const source = readFileSync('crates/worldgen/src/entities.rs', 'utf8')
for (const [, label, id] of source.matchAll(/pub const TEMPLATE_(\w+): u16 = (\d+);/g)) {
  const expected = label === 'HOUSE' ? 'hut' : label.toLowerCase()
  if (templates[Number(id) - 1] !== expected)
    throw new Error(`Missing generator template ${label} at ${id}`)
}
const costs = readFileSync('crates/world-game/src/game.rs', 'utf8')
  .split('pub fn costs()')[1]
  .split('fn known')[0]
for (const [, name] of costs.matchAll(/\("([a-z]+)", vec!/g)) {
  if (!buildings.includes(name)) throw new Error(`Missing building ${name}`)
}
const wildSource = readFileSync('crates/worldgen/src/entities.rs', 'utf8')
for (const [, label] of wildSource.matchAll(/pub const WILDLIFE_(\w+): u16 = \d+;/g)) {
  const expected = label === 'STONE_GUARDIAN' ? 'guardian' : label.toLowerCase()
  if (!wildlife.includes(expected)) throw new Error(`Missing wildlife ${label}`)
}
const contentBuildings = JSON.parse(
  readFileSync('content/gameplay-v1/buildings.json', 'utf8'),
) as { buildings?: { id?: unknown }[] }
for (const building of contentBuildings.buildings ?? []) {
  if (typeof building.id !== 'string' || !buildings.includes(building.id))
    throw new Error(`Missing content building ${String(building.id)}`)
}
const contentWildlife = JSON.parse(
  readFileSync('content/gameplay-v1/wildlife.json', 'utf8'),
) as { wildlife?: { id?: unknown }[] }
for (const creature of contentWildlife.wildlife ?? []) {
  const id = creature.id === 'stone_guardian' ? 'guardian' : creature.id
  if (typeof id !== 'string' || !wildlife.includes(id))
    throw new Error(`Missing content wildlife ${String(creature.id)}`)
}
const models = []
for (const [semantic, variants] of Object.entries(catalog.variants)) {
  for (const root of variants) {
    for (const growth of semantic === 'farm' || semantic === 'grove'
      ? [0, 1, 2, 3, 4, 5, 6]
      : [0]) {
      for (const lod of [0, 1, 2] as const) {
        const expansion = expand(catalog, root, lod, growth)
        const geometry = bake(expansion)
        const { index, boundingBox: box } = geometry
        if (!index || !box) throw new Error(`Empty geometry ${root}`)
        const { min, max } = box
        const extent = Math.max(Math.abs(min.x), Math.abs(min.z), max.x, max.z)
        if (
          Math.abs(min.y) > 1 / 64 ||
          max.y > 6 ||
          extent > (buildings.includes(semantic) ? 0.501 : 2)
        )
          throw new Error(`Bounds ${root} ${JSON.stringify(box)}`)
        const triangles = index.count / 3
        const limit = ['pine', 'broadleaf', 'cactus', 'reed', 'grass'].includes(semantic)
          ? [300, 250, 100]
          : [12000, 4000, 500]
        if (triangles > limit[lod]) throw new Error(`Triangle cap ${root}`)
        const bytes = Object.values(geometry.attributes).reduce(
          (n, a) => n + a.array.byteLength,
          index.array.byteLength,
        )
        models.push({
          semantic,
          root,
          lod,
          growth,
          parts: expansion.parts.length,
          triangles,
          bytes,
        })
        geometry.dispose()
      }
    }
  }
}
console.log(
  JSON.stringify(
    {
      catalog: catalogFingerprint(catalog),
      source: file.length,
      gzip: gzipSync(file).length,
      models,
    },
    null,
    2,
  ),
)
