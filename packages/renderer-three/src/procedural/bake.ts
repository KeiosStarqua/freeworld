import * as T from 'three'
import type { Expansion, Shape, Transform } from './grammar.ts'

type Point = [number, number, number]
type Face = Point[]
const ring = (n: number, y: number, r: number, dx = 0, phase = 0): Point[] =>
  Array.from({ length: n }, (_, i) => {
    const a = phase + (i * Math.PI * 2) / n
    return [r * Math.cos(a) + dx, y, r * Math.sin(a)]
  })
const square = (y: number, r: number): Point[] => [
  [-r, y, -r],
  [r, y, -r],
  [r, y, r],
  [-r, y, r],
]
function connect(a: Point[], b: Point[]): Face[] {
  return a.map((p, i) => [p, a[(i + 1) % a.length], b[(i + 1) % a.length], b[i]])
}
function bevel(width: number, height: number, depth: number): Face[] {
  // Corner truncation is isotropic in tile units before parent transforms.
  const size = Math.min(0.055, 0.18 * Math.min(width, height, depth))
  const x = 0.5 - size / width,
    y = 0.5 - size / height,
    z = 0.5 - size / depth
  const oct = (h: number): Point[] => [
    [-x, h, -0.5],
    [x, h, -0.5],
    [0.5, h, -z],
    [0.5, h, z],
    [x, h, 0.5],
    [-x, h, 0.5],
    [-0.5, h, z],
    [-0.5, h, -z],
  ]
  const a = oct(-y),
    b = oct(y)
  const faces = connect(a, b)
  for (const [h, row] of [
    [-0.5, a],
    [0.5, b],
  ] as const) {
    const cap: Point[] = [
      [-x, h, -z],
      [x, h, -z],
      [x, h, z],
      [-x, h, z],
    ]
    faces.push(cap)
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      faces.push([cap[i], cap[j], row[2 * i + 1], row[2 * i]], [cap[j], row[2 * i + 1], row[2 * j]])
    }
  }
  return faces
}

function primitive(shape: Shape, dimensions: T.Vector3): Face[] {
  if (shape === 'bevel') return bevel(dimensions.x, dimensions.y, dimensions.z)
  if (shape === 'blade')
    return [
      [
        [0, 0.5, 0],
        [-0.5, -0.5, -0.5],
        [0.5, -0.5, -0.5],
      ],
      [
        [0, 0.5, 0],
        [0.5, -0.5, -0.5],
        [0, -0.5, 0.5],
      ],
      [
        [0, 0.5, 0],
        [0, -0.5, 0.5],
        [-0.5, -0.5, -0.5],
      ],
      [
        [0, -0.5, 0.5],
        [0.5, -0.5, -0.5],
        [-0.5, -0.5, -0.5],
      ],
    ]
  if (shape === 'wedge') {
    const edge = (z: number): Point[] => [
      [-0.5, -0.5, z],
      [0.5, -0.5, z],
      [0, 0.5, z],
    ]
    const a = edge(-0.5),
      b = edge(0.5)
    return [a, b, ...connect(a, b)]
  }
  if (shape === 'box' || shape === 'slab') {
    const a = square(-0.5, 0.5),
      b = square(0.5, 0.5)
    return [a, b, ...connect(a, b)]
  }
  const bottom = ring(6, -0.5, 0.5)
  const tip: Point = [0, 0.5, 0]
  if (shape === 'cone') return [bottom, ...bottom.map((p, i) => [p, bottom[(i + 1) % 6], tip])]
  if (shape === 'rock') {
    const a = ring(4, -0.5, 0.37, -0.04),
      b = ring(4, -0.1, 0.5),
      c = ring(4, 0.5, 0.31, 0.1)
    return [a, c, ...connect(a, b), ...connect(b, c)]
  }
  if (shape === 'crystal') {
    const a = ring(6, 0.19, 0.5)
    return [bottom, ...connect(bottom, a), ...a.map((p, i) => [p, a[(i + 1) % 6], tip])]
  }
  const top = ring(6, 0.5, shape === 'taper' ? 0.32 : 0.5)
  return [bottom, top, ...connect(bottom, top)]
}

function compose(chain: Transform[]) {
  const matrix = new T.Matrix4()
  for (const { at, rotate, scale, reflect } of chain) {
    const [x, y, z] = rotate ?? [0, 0, 0]
    const rad = Math.PI / 180
    const local = new T.Matrix4().makeRotationFromEuler(
      new T.Euler(x * rad, y * rad, z * rad, 'XYZ'),
    )
    const s = scale ? new T.Vector3(...scale) : new T.Vector3(1, 1, 1)
    if (reflect) s[reflect] *= -1
    local.scale(s)
    if (at) local.setPosition(...at)
    matrix.multiply(local)
  }
  return matrix
}

export function bake(expansion: Expansion): T.BufferGeometry {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const cross = new T.Vector3(),
    edge = new T.Vector3(),
    offset = new T.Vector3()
  const color = new T.Color()
  for (const part of expansion.parts) {
    const matrix = compose(part.transforms)
    const center = new T.Vector3().setFromMatrixPosition(matrix)
    const size = new T.Vector3().setFromMatrixScale(matrix)
    if (Math.min(size.x, size.y, size.z) < 0.0001 || Math.max(size.x, size.y, size.z) > 12)
      throw new Error(`Invalid dimensions ${part.path}`)
    color.set(part.color)
    for (const face of primitive(part.shape, size)) {
      const points = face.map((p) => new T.Vector3(...p).applyMatrix4(matrix))
      // All primitives are convex and contain their origin. This also handles mirrors.
      const [a, b, c] = points
      cross.crossVectors(edge.subVectors(b, a), offset.subVectors(c, a))
      if (cross.dot(offset.subVectors(a, center)) < 0) points.reverse()
      const base = positions.length / 3
      for (const p of points) {
        if (!(p.lengthSq() <= 256)) throw new Error(`Out of bounds ${part.path}`)
        positions.push(p.x, p.y, p.z)
        colors.push(color.r, color.g, color.b)
      }
      for (let j = 2; j < points.length; j++) indices.push(base, base + j - 1, base + j)
    }
  }
  if (!indices.length) throw new Error('Empty asset')
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  geometry.userData.sockets = Object.fromEntries(
    expansion.sockets.map((s) => [s.path, compose(s.transforms).toArray()]),
  )
  return geometry
}
