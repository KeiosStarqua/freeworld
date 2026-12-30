// Cosmetic Three.js builders for canonical POI markers and decorative wildlife.
// All positions/colors are derived from canonical descriptors; nothing here
// writes state or claims authoritative gameplay position/health.
import * as T from 'three'
import { Batch, geometries, type ShapeName } from './art.ts'
import { strataSiteModel, strataWildlife } from './procedural/index.ts'
import {
  anchorYaw,
  planWildlife,
  siteVisual,
  wildlifePose,
  wildlifeVisual,
  type SiteDescriptorLike,
  type SiteVisual,
  type WildlifeDescriptorLike,
  type WildlifeKind,
  type WildlifeVisual,
} from './render/landmarks.ts'
import type { StreamChunkData } from './streamWorld.ts'
import type { Detail } from './render/surfaceQueue.ts'

export type LandmarkStyle = 'original' | 'strata'

const temp = new T.Vector3()

function bakeBatch(parts: Batch): T.BufferGeometry {
  const positions: number[] = []
  const colors: number[] = []
  for (const [key, entries] of parts.batches) {
    const [shapeName] = key.split(' ') as [ShapeName]
    const shape = geometries[shapeName]
    const vertices = shape.getAttribute('position')
    const index = shape.index
    for (const entry of entries) {
      const count = index?.count ?? vertices.count
      for (let i = 0; i < count; i++) {
        const vi = index ? index.getX(i) : i
        temp.fromBufferAttribute(vertices, vi).applyMatrix4(entry.matrix)
        positions.push(temp.x, temp.y, temp.z)
        colors.push(entry.color.r, entry.color.g, entry.color.b)
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  geometry.userData.shared = true
  return geometry
}

function buildOriginalSite(visual: SiteVisual): T.BufferGeometry {
  const b = new Batch()
  switch (visual.id) {
    case 'village':
      b.put('box', 0xe5d7bb, 0, 0.62, 0, 2.2, 1.24, 1.8)
      b.put('pyramid', 0xb76c54, 0, 1.62, 0, 2.6, 1.12, 2.2)
      b.put('box', 0x9a6c49, 0, 0.45, 0.93, 0.52, 0.9, 0.12)
      b.put('box', 0x674e3b, 1.4, 1.15, -0.72, 0.16, 2.3, 0.16)
      b.put('gem', 0xe9ad50, 1.4, 2.36, -0.72, 0.46, 0.52, 0.46)
      b.put('box', 0xe5d7bb, -1.5, 0.48, 0.35, 1.1, 0.96, 1.1)
      b.put('pyramid', 0xb76c54, -1.5, 1.18, 0.35, 1.3, 0.58, 1.3)
      break
    case 'abandoned_camp':
      b.put('cone', 0xb76c54, 0, 0.72, 0, 1.65, 1.44, 1.5)
      b.put('box', 0x9a6c49, 0, 0.32, 0.62, 0.42, 0.64, 0.2)
      b.put('cone', 0x8a5a45, 1.05, 0.5, 0.3, 1.0, 1.0, 0.95)
      for (const [x, z] of [
        [-1.0, 0.2],
        [-1.5, 0.55],
        [-0.85, 0.75],
      ] as const)
        b.put('rock', 0x57636a, x, 0.13, z, 0.25, 0.18, 0.25)
      b.put('gem', 0xe9ad50, -1.1, 0.34, 0.48, 0.24, 0.5, 0.24)
      break
    case 'ore_deposit':
      b.put('rock', 0x8f9694, 0, 0.42, 0, 1.85, 1.0, 1.65, 0.35)
      b.put('gem', 0x55c0ad, -0.42, 0.95, 0.1, 0.42, 1.18, 0.42, 0, 0.18)
      b.put('gem', 0xe9ad50, 0.45, 0.74, -0.22, 0.28, 0.82, 0.28, 0, -0.22)
      b.put('rock', 0x57636a, 0.85, 0.24, 0.55, 0.58, 0.48, 0.58)
      break
    case 'ruins':
      for (const [x, h] of [
        [-0.95, 1.5],
        [0.95, 1.15],
      ] as const)
        b.put('box', 0x8f9694, x, h / 2, -0.65, 0.4, h, 0.4)
      b.put('box', 0x8f9694, 0, 1.32, -0.65, 2.35, 0.26, 0.44)
      b.put('box', 0x7a8482, 0, 0.36, 0.72, 0.36, 0.72, 0.36, 0.2)
      b.put('rock', 0x57636a, 0.55, 0.22, 0.85, 0.7, 0.44, 0.65)
      b.put('gem', 0xe9ad50, -0.1, 0.58, 0.78, 0.24, 0.42, 0.24)
      break
    case 'scenic_viewpoint':
      b.put('box', 0x8f9694, 0, 0.16, 0, 1.25, 0.32, 1.25)
      b.put('round', 0x674e3b, 0, 1.25, 0, 0.18, 2.0, 0.18)
      b.put('gem', 0xfff0b8, 0, 2.48, 0, 0.52, 0.78, 0.52)
      b.put('gem', 0xe9ad50, 0.28, 2.16, 0.12, 0.22, 0.42, 0.22)
      break
    case 'forest_grove':
      for (const [x, z, s, c] of [
        [-0.75, 0.25, 1.0, 0x2f6559],
        [0.72, -0.35, 0.85, 0x527e4f],
        [0.25, 0.82, 0.7, 0x91aa68],
      ] as const) {
        b.put('round', 0x674e3b, x, 0.42 * s, z, 0.2 * s, 0.84 * s, 0.2 * s)
        b.put('cone', c, x, 1.18 * s, z, 1.12 * s, 1.35 * s, 1.05 * s)
        b.put('cone', c, x, 1.7 * s, z, 0.72 * s, 1.02 * s, 0.68 * s)
      }
      break
    default:
      b.put('box', 0x8f9694, 0, 0.55, 0, 0.7, 1.1, 0.7)
      b.put('gem', 0xe9ad50, 0, 1.38, 0, 0.42, 0.55, 0.42)
      break
  }
  return bakeBatch(b)
}

function buildWildlifeGeometry(visual: WildlifeVisual): T.BufferGeometry {
  const b = new Batch()
  const { color, accent } = visual
  switch (visual.kind) {
    case 'rabbit':
      b.put('rock', color, 0, 0.22, 0, 0.42, 0.34, 0.36)
      b.put('round', accent, 0, 0.4, 0.2, 0.24, 0.24, 0.24)
      b.put('cone', accent, -0.08, 0.66, 0.2, 0.08, 0.32, 0.08)
      b.put('cone', accent, 0.08, 0.66, 0.2, 0.08, 0.32, 0.08)
      b.put('gem', accent, 0, 0.24, -0.24, 0.12, 0.12, 0.12)
      break
    case 'deer':
      b.put('rock', color, 0, 0.86, 0, 0.46, 0.46, 0.98)
      b.put('box', color, 0, 1.18, -0.46, 0.2, 0.55, 0.22)
      b.put('box', accent, 0, 1.46, -0.55, 0.26, 0.28, 0.34)
      b.put('cone', accent, -0.13, 1.7, -0.54, 0.08, 0.24, 0.08)
      b.put('cone', accent, 0.13, 1.7, -0.54, 0.08, 0.24, 0.08)
      b.put('box', accent, -0.18, 1.82, -0.54, 0.05, 0.34, 0.05, 0, 0.25)
      b.put('box', accent, 0.18, 1.82, -0.54, 0.05, 0.34, 0.05, 0, -0.25)
      for (const x of [-0.16, 0.16])
        for (const z of [-0.32, 0.32])
          b.put('box', 0x674e3b, x, 0.29, z, 0.1, 0.58, 0.1)
      b.put('gem', accent, 0, 0.98, 0.5, 0.14, 0.17, 0.14)
      break
    case 'boar':
      b.put('rock', color, 0, 0.48, 0, 0.74, 0.66, 1.02)
      b.put('rock', color, 0, 0.5, -0.58, 0.52, 0.52, 0.48)
      b.put('box', accent, 0, 0.43, -0.84, 0.26, 0.22, 0.2)
      b.put('cone', accent, -0.2, 0.55, -0.72, 0.09, 0.24, 0.09, 0, -0.35)
      b.put('cone', accent, 0.2, 0.55, -0.72, 0.09, 0.24, 0.09, 0, 0.35)
      b.put('cone', color, -0.2, 0.82, -0.46, 0.12, 0.22, 0.1)
      b.put('cone', color, 0.2, 0.82, -0.46, 0.12, 0.22, 0.1)
      for (const x of [-0.22, 0.22])
        for (const z of [-0.3, 0.32])
          b.put('box', 0x3d2c25, x, 0.16, z, 0.14, 0.34, 0.14)
      break
    case 'guardian':
      b.put('rock', 0x57636a, 0, 0.28, 0, 0.86, 0.56, 0.72)
      b.put('rock', color, 0, 1.08, 0, 0.9, 1.02, 0.62)
      b.put('rock', color, 0, 1.74, -0.04, 0.48, 0.42, 0.44)
      b.put('box', 0x57636a, -0.56, 1.16, 0, 0.24, 0.82, 0.28, 0, 0.12)
      b.put('box', 0x57636a, 0.56, 1.16, 0, 0.24, 0.82, 0.28, 0, -0.12)
      b.put('gem', accent, -0.34, 1.48, 0.18, 0.26, 0.6, 0.26, 0, 0.2)
      b.put('gem', accent, 0.35, 1.42, 0.16, 0.22, 0.48, 0.22, 0, -0.2)
      b.put('gem', 0x9fe3d8, 0, 1.3, 0.33, 0.2, 0.34, 0.12)
      break
  }
  return bakeBatch(b)
}

/** Renderer-owned geometry/material cache for sites and wildlife. */
export class LandmarkModelStore {
  private readonly geometries = new Map<
    string,
    { geometry: T.BufferGeometry; owned: boolean }
  >()
  private readonly materials = new Map<LandmarkStyle, T.Material>()

  siteGeometry(
    site: SiteDescriptorLike,
    style: LandmarkStyle,
    lod: Detail = 0,
  ): T.BufferGeometry {
    const visual = siteVisual(site.template_id, site.template)
    if (style === 'strata') {
      const pooled = strataSiteModel(visual.id, site.id, lod)
      if (pooled) return pooled
    }
    const key = `site:${style}:${visual.id}`
    const cached = this.geometries.get(key)
    if (cached) return cached.geometry
    const geometry = buildOriginalSite(visual)
    this.geometries.set(key, { geometry, owned: true })
    return geometry
  }

  wildlifeGeometry(
    visual: WildlifeVisual,
    style: LandmarkStyle,
    lod: Detail = 0,
  ): T.BufferGeometry {
    if (style === 'strata') {
      const pooled = strataWildlife(visual.kind, visual.kind, lod)
      if (pooled) return pooled
    }
    const key = `wildlife:${style}:${visual.kind}`
    const cached = this.geometries.get(key)
    if (cached) return cached.geometry
    const geometry = buildWildlifeGeometry(visual)
    this.geometries.set(key, { geometry, owned: true })
    return geometry
  }

  siteMaterial(style: LandmarkStyle): T.Material {
    const cached = this.materials.get(style)
    if (cached) return cached
    const material =
      style === 'strata'
        ? new T.MeshLambertMaterial({ vertexColors: true })
        : new T.MeshStandardMaterial({
            vertexColors: true,
            roughness: 1,
            flatShading: true,
          })
    this.materials.set(style, material)
    return material
  }

  dispose(): void {
    for (const { geometry, owned } of this.geometries.values()) {
      if (owned) geometry.dispose()
    }
    this.geometries.clear()
    for (const material of this.materials.values()) material.dispose()
    this.materials.clear()
  }
}

/** Build one distinct POI marker mesh. Stable IDs yield deterministic yaw/scale. */
export function buildSiteMarker(
  site: SiteDescriptorLike,
  store: LandmarkModelStore,
  style: LandmarkStyle,
  lod: Detail = 0,
): T.Mesh {
  const visual = siteVisual(site.template_id, site.template)
  const geometry = store.siteGeometry(site, style, lod)
  const mesh = new T.Mesh(geometry, store.siteMaterial(style))
  const radius =
    typeof site.footprint_radius === 'number' &&
    Number.isFinite(site.footprint_radius)
      ? site.footprint_radius
      : 2
  const scale = Math.max(0.75, Math.min(1.35, radius / 2)) * visual.scale
  mesh.position.set(site.x, site.y / 8, site.z)
  mesh.rotation.y = anchorYaw(site.id)
  mesh.scale.setScalar(scale)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.name = `site:${site.id}`
  mesh.userData.siteId = site.id
  mesh.userData.templateId = visual.id
  mesh.userData.label = site.name ?? visual.label
  return mesh
}

interface WildlifeItem {
  id: string
  x: number
  y: number
  z: number
}

interface WildlifeRig {
  mesh: T.InstancedMesh
  visual: WildlifeVisual
  items: WildlifeItem[]
}

const dummy = new T.Object3D()

function writeWildlifeMatrices(
  mesh: T.InstancedMesh,
  visual: WildlifeVisual,
  items: readonly WildlifeItem[],
  time: number,
  reducedMotion: boolean,
): void {
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    const pose = wildlifePose(item.id, time, reducedMotion)
    dummy.position.set(item.x + pose.x, item.y + pose.bob, item.z + pose.z)
    dummy.rotation.set(0, anchorYaw(item.id) + pose.yaw, 0)
    dummy.scale.setScalar(visual.scale)
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
}

/** Build bounded decorative wildlife instances for one chunk. */
export function buildWildlifeGroup(
  chunk: StreamChunkData,
  blocked: ReadonlySet<string> | undefined,
  descriptors: readonly WildlifeDescriptorLike[],
  style: LandmarkStyle,
  store: LandmarkModelStore,
  lod: Detail = 0,
): T.Group {
  const group = new T.Group()
  group.name = `wildlife:${chunk.cx},${chunk.cz}`
  const rigs: WildlifeRig[] = []
  group.userData.wildlife = rigs
  const planned = planWildlife(descriptors, chunk.cx, chunk.cz)
  if (!planned.length) return group
  const ox = chunk.cx * chunk.size
  const oz = chunk.cz * chunk.size
  const buckets = new Map<
    WildlifeKind,
    { visual: WildlifeVisual; items: WildlifeItem[] }
  >()
  for (const creature of planned) {
    if (blocked?.has(creature.x + ',' + creature.z)) continue
    const visual = wildlifeVisual(creature)
    const bucket = buckets.get(visual.kind) ?? { visual, items: [] }
    bucket.items.push({
      id: creature.id,
      x: creature.x - ox,
      y: creature.y / 8,
      z: creature.z - oz,
    })
    buckets.set(visual.kind, bucket)
  }
  group.position.set(ox, 0, oz)
  for (const { visual, items } of buckets.values()) {
    const material =
      style === 'strata'
        ? new T.MeshLambertMaterial({ vertexColors: true })
        : new T.MeshStandardMaterial({
            vertexColors: true,
            roughness: 1,
            flatShading: true,
          })
    const mesh = new T.InstancedMesh(
      store.wildlifeGeometry(visual, style, lod),
      material,
      items.length,
    )
    mesh.name = `wildlife:${visual.kind}`
    mesh.castShadow = lod === 0
    mesh.receiveShadow = true
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.userData.ids = items.map((item) => item.id)
    writeWildlifeMatrices(mesh, visual, items, 0, false)
    mesh.computeBoundingSphere()
    if (mesh.boundingSphere) mesh.boundingSphere.radius += 0.4
    group.add(mesh)
    rigs.push({ mesh, visual, items })
  }
  return group
}

/** Cosmetic idle/wander; canonical descriptor positions remain authoritative. */
export function animateWildlifeGroup(
  group: T.Object3D,
  time: number,
  reducedMotion: boolean,
): void {
  const rigs = group.userData.wildlife as WildlifeRig[] | undefined
  if (!Array.isArray(rigs)) return
  for (const rig of rigs)
    writeWildlifeMatrices(
      rig.mesh,
      rig.visual,
      rig.items,
      reducedMotion ? 0 : time,
      reducedMotion,
    )
}
