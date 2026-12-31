// Template numbers match crates/worldgen/src/entities.rs. Keep the root at the
// sampled terrain height and bake all parts into one draw per template per chunk.
import * as T from 'three'
import {
  Batch,
  geometries,
  plant,
  structure,
  type ShapeName,
  type StructureBuilding,
  type StructureDesigns,
} from './art.ts'

const models = new Map<number, T.BufferGeometry>()
// Wild trees read as full-size forest trees next to the ~1-unit traveler.
export const TREE_SCALE = 1.8

function bake(parts: Batch, scale: number): T.BufferGeometry {
  const positions: number[] = []
  const colors: number[] = []
  const point = new T.Vector3()
  for (const [key, entries] of parts.batches) {
    const shape = geometries[key.split(' ')[0] as ShapeName]
    const vertices = shape.getAttribute('position')
    const index = shape.index
    for (const { matrix, color } of entries) {
      for (let i = 0; i < (index?.count ?? vertices.count); i++) {
        point
          .fromBufferAttribute(vertices, index ? index.getX(i) : i)
          .applyMatrix4(matrix)
          .multiplyScalar(scale)
        positions.push(point.x, point.y, point.z)
        colors.push(color.r, color.g, color.b)
      }
    }
  }
  const model = new T.BufferGeometry()
  model.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  model.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  model.computeVertexNormals()
  model.computeBoundingSphere()
  return model
}

function tree(b: Batch, pine: boolean) {
  b.put('round', 0x824832, 0, 0.55, 0, 0.2, 1.22, 0.2)
  b.put('cone', 0x603629, 0, 0.24, 0, 0.41, 0.57, 0.37)
  if (pine) {
    // Offset the tips and stagger the facets around the trunk.
    b.put('cone', 0x155448, 0, 1.21, 0, 1.5, 1.23, 1.39)
    b.put('cone', 0x237760, -0.04, 1.63, 0.04, 1.25, 1.26, 1.19, 0.42)
    b.put('cone', 0x439967, 0.02, 2.04, 0, 0.98, 1.11, 0.92, 0.79)
    b.put('cone', 0x80b960, 0, 2.39, -0.02, 0.61, 0.94, 0.63, 0.23)
  } else {
    for (const side of [-1, 1]) {
      b.put('box', 0x77452c, side * 0.21, 0.92, 0, 0.12, 0.71, 0.12, 0, -side * 0.76)
    }
    b.put('rock', 0x286445, 0, 1.38, 0, 1.56, 1.07, 1.48, 0.4)
    b.put('rock', 0x4c903f, -0.44, 1.58, 0.09, 1.15, 1.09, 1.17, 0.89)
    b.put('rock', 0x79ad3f, 0.43, 1.66, 0.13, 1.14, 1.1, 1.12, 0.22)
    b.put('rock', 0x5ca249, 0.12, 1.77, -0.39, 1.33, 1.15, 1.14, 0.66)
    b.put('rock', 0xa3c94e, -0.08, 2.01, 0, 1.22, 1.07, 1.23, 0.12, 0.4)
  }
}

function well(b: Batch) {
  b.put('round', 0x78746b, 0, 0.21, 0, 1.35, 0.5, 1.35)
  b.put('round', 0x246b80, 0, 0.46, 0, 1.15, 0.04, 1.15)
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5
    b.put(
      'box',
      i % 2 ? 0xbfb8a4 : 0xdcd2b5,
      Math.sin(a) * 0.6,
      0.53,
      Math.cos(a) * 0.6,
      0.38,
      0.18,
      0.25,
      a,
    )
  }
  for (const side of [-1, 1]) {
    b.put('box', 0x854e35, side * 0.55, 1, 0, 0.11, 1.34, 0.11)
    b.put('box', 0xc65332, 0, 1.56, side * 0.31, 1.68, 0.11, 0.76, 0, 0, side * 0.55)
  }
  b.put('box', 0x633c32, 0, 1.19, 0, 1.5, 0.1, 0.1)
  b.put('box', 0xc59d63, 0, 0.84, 0, 0.03, 0.72, 0.03)
}

function cactus(b: Batch) {
  b.put('round', 0x408957, 0, 0.66, 0, 0.28, 1.38, 0.28)
  b.put('rock', 0x65a653, 0, 1.34, 0, 0.31, 0.32, 0.31)
  b.put('gem', 0xff7255, 0.04, 1.53, 0, 0.17, 0.2, 0.17)
  for (const side of [-1, 1]) {
    const y = 0.65 + side * 0.15
    b.put('round', 0x387e54, side * 0.2, y, 0, 0.17, 0.43, 0.17, 0, -side * 1.06)
    b.put('round', 0x569a55, side * 0.36, y + 0.27, 0, 0.17, 0.42, 0.17)
  }
}

export function streamModel(template: number): T.BufferGeometry | undefined {
  const existing = models.get(template)
  if (existing) return existing
  const parts = new Batch()
  let scale = 1
  switch (template) {
    case 1:
    case 2:
    case 3: {
      const kind = template === 1 ? 'hall' : template === 2 ? 'hut' : 'mill'
      structure(parts, { kind, x: 0, z: 0, growth: 0 }, 0, {})
      scale = template === 1 ? 2.4 : 1.9
      break
    }
    case 4:
      well(parts)
      break
    case 5:
    case 6:
      tree(parts, template === 5)
      scale = TREE_SCALE
      break
    case 7:
      cactus(parts)
      break
    case 8:
    case 9:
      plant(parts, template === 8 ? 2 : 3, 0, 0, 0, 1.35)
      break
    case 10:
      parts.put('gem', 0x55c0ad, 0, 0.48, 0, 0.42, 0.95, 0.42)
      parts.put('gem', 0x9fe3d8, -0.18, 0.28, 0.08, 0.24, 0.56, 0.24, 0.3, 0, 0.2)
      parts.put('gem', 0xe9ad50, 0.18, 0.24, -0.08, 0.2, 0.46, 0.2, 0.1, 0, 0.2)
      break
    default:
      return undefined
  }
  const model = bake(parts, scale)
  models.set(template, model)
  return model
}

// These meshes belong to the active realm, unlike the fixed template cache.
export function buildingModel(building: StructureBuilding, designs: StructureDesigns) {
  const parts = new Batch()
  structure(parts, { ...building, x: 0, z: 0, growth: building.growth ?? 0 }, 0, designs)
  return bake(parts, 1)
}
