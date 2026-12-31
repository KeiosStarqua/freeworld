import type { BufferGeometry } from 'three'
import type { StructureBuilding, StructureDesigns } from '../art.ts'
import { bake } from './bake.ts'
import source from './catalog.json' with { type: 'json' }
import {
  buildings,
  catalogFingerprint,
  expand,
  styles,
  templates,
  validateCatalog,
  visualHash,
  wildlife,
  type Lod,
} from './grammar.ts'

const catalog: unknown = source
validateCatalog(catalog)
const art = catalog
export const catalogDigest = catalogFingerprint(art)

const cache = new Map<string, BufferGeometry>()
let owners = 0
/** Only the final renderer may release pooled GPU geometries. */
export function retainStrataModels() {
  owners++
  let live = true
  return () => {
    if (!live) return
    live = false
    if (--owners === 0) {
      for (const geometry of cache.values()) geometry.dispose()
      cache.clear()
    }
  }
}

function pooled(name: string, id: string, lod: Lod) {
  const options = art.variants[name]
  if (!options || ![0, 1, 2].includes(lod)) return
  const variant =
    options.length === 1
      ? 0
      : visualHash(['freeworld/art/1', art.style, catalogDigest, id, name, 'silhouette']) %
        options.length
  const root = options[variant]
  const key = `${root}/${lod}`
  const cached = cache.get(key)
  if (cached) return cached
  const geometry = bake(expand(art, root, lod))
  const scale =
    name === 'hall'
      ? 2.4
      : name === 'hut' || name === 'mill'
        ? 1.9
        : name === 'pine' || name === 'broadleaf'
          ? 1.8
          : 1
  if (scale !== 1) {
    geometry.scale(scale, scale, scale)
    for (const matrix of Object.values(geometry.userData.sockets) as number[][]) {
      matrix[12] *= scale
      matrix[13] *= scale
      matrix[14] *= scale
    }
  }
  geometry.userData.shared = true
  geometry.name = key
  cache.set(key, geometry)
  return geometry
}

export function strataModel(template: number, id: string, lod: Lod) {
  if (!Number.isInteger(template) || template < 1 || template > 15) return
  const name =
    template <= templates.length
      ? templates[template - 1]
      : template === 10
        ? 'ore'
        : 'unknown'
  return pooled(name, id, lod)
}
const resources = ['pine', 'rock', 'grass', 'ore', 'broadleaf']
export function strataResource(kind: number, id: string, lod: Lod) {
  if (Number.isInteger(kind) && kind >= 1 && kind <= resources.length)
    return pooled(resources[kind - 1], id, lod)
}
/** Pooled Strata silhouette for a canonical wildlife kind. */
export function strataWildlife(kind: string, id: string, lod: Lod) {
  if (wildlife.includes(kind)) return pooled(kind, id, lod)
}

const siteVariants: Record<string, string> = {
  village: 'hall',
  abandoned_camp: 'tent',
  ore_deposit: 'ore',
  ruins: 'cairn',
  scenic_viewpoint: 'beacon',
  forest_grove: 'grove',
}
/** Pooled Strata model for a canonical site template; callers only scale/place it. */
export function strataSiteModel(templateId: string, id: string, lod: Lod) {
  if (!Object.hasOwn(siteVariants, templateId)) return
  return pooled(siteVariants[templateId]!, id, lod)
}

/** Contextual geometry belongs to the active realm. The caller pools by kind, style and growth. */
export function strataBuilding(building: StructureBuilding, designs: StructureDesigns) {
  const { kind, growth } = building
  const style = Object.hasOwn(designs, kind) ? designs[kind]?.style : undefined
  const name = buildings.includes(kind)
    ? kind
    : typeof style === 'number' && Number.isInteger(style) && style >= 0 && style < styles.length
      ? styles[style]
      : 'unknown'
  const root = art.variants[name][0]
  const stage = Number.isInteger(growth) && growth >= 0 && growth <= 255 ? growth : 0
  const geometry = bake(expand(art, root, 0, stage))
  geometry.name = name
  return geometry
}
