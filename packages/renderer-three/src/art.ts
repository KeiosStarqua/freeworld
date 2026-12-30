// Original geometry palette shared by the wilderness, towns and player models.
import * as T from 'three'
const shapes = {
  box: new T.BoxGeometry(1, 1, 1),
  round: new T.CylinderGeometry(0.5, 0.5, 1, 9),
  cone: new T.ConeGeometry(0.5, 1, 7),
  rock: new T.IcosahedronGeometry(0.5),
  gem: new T.OctahedronGeometry(0.5),
  pyramid: new T.ConeGeometry(0.71, 1, 4),
  ring: new T.TorusGeometry(0.43, 0.069, 5, 16),
  disk: new T.CircleGeometry(0.5, 10),
}
const mats = {
  normal: new T.MeshStandardMaterial({ flatShading: true, roughness: 1 }),
  glow: new T.MeshBasicMaterial(),
  shade: new T.MeshBasicMaterial({
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  }),
}
export const geometries = shapes
export const materials = mats
const dummy = new T.Object3D()
export type ShapeName = keyof typeof shapes
export type MaterialName = keyof typeof mats
export type ColorInput = ConstructorParameters<typeof T.Color>[0]
/** One queued instance awaiting `Batch.add`. */
export interface BatchEntry {
  matrix: T.Matrix4
  color: T.Color
  tile: string | null
}
/** Structure description consumed by `structure()` (realm building). */
export interface StructureBuilding {
  x: number
  z: number
  kind: string
  growth: number
  [key: string]: unknown
}
export type StructureDesigns = Record<string, { style?: number } | undefined>
/** Subset of Batch used by the plant/structure builders. */
export interface BatchLike {
  put(
    shape: ShapeName,
    color: ColorInput,
    x: number,
    y: number,
    z: number,
    w: number,
    h?: number,
    d?: number,
    ry?: number,
    rz?: number,
    rx?: number,
    type?: MaterialName,
  ): void
}
export class Batch implements BatchLike {
  batches: Map<string, BatchEntry[]>
  tile: string | null
  constructor() {
    this.batches = new Map()
    this.tile = null
  }
  put(
    shape: ShapeName,
    color: ColorInput,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number = w,
    d: number = w,
    ry = 0,
    rz = 0,
    rx = 0,
    type: MaterialName = 'normal',
  ): void {
    const k = shape + ' ' + type
    let list = this.batches.get(k)
    if (!list) this.batches.set(k, (list = []))
    dummy.position.set(x, y, z)
    dummy.scale.set(w, h, d)
    dummy.rotation.set(rx, ry, rz)
    dummy.updateMatrix()
    list.push({
      matrix: dummy.matrix.clone(),
      color: new T.Color(color),
      tile: this.tile,
    })
  }
  add(group: T.Object3D, shadows = true): void {
    for (const [k, a] of this.batches) {
      if (!a.length) continue
      const [shape, type] = k.split(' ') as [ShapeName, MaterialName],
        mesh = new T.InstancedMesh(shapes[shape], mats[type], a.length)
      a.forEach((e, i) => {
        mesh.setMatrixAt(i, e.matrix)
        mesh.setColorAt(i, e.color)
      })
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.castShadow = shadows && type === 'normal'
      mesh.receiveShadow = type === 'normal'
      mesh.computeBoundingSphere?.()
      group.add(mesh)
    }
    this.batches.clear()
  }
}
export function clear(g: T.Object3D): void {
  g.traverse((m) => {
    if ((m as T.InstancedMesh).isInstancedMesh) (m as T.InstancedMesh).dispose()
  })
  g.clear()
}
export function random(x: number, z: number, i = 0): number {
  let v =
    Math.imul(x + 39, 374761393) +
    Math.imul(z - 16, 668265263) +
    Math.imul(i, 1442695041)
  v = Math.imul(v ^ (v >>> 13), 1274126177)
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296
}
export function plant(
  batch: BatchLike,
  k: number,
  x: number,
  y: number,
  z: number,
  scale = 1,
): void {
  const put = (
    g: ShapeName,
    c: ColorInput,
    a: number,
    b: number,
    d: number,
    w: number,
    h: number = w,
    l: number = w,
    r = 0,
    t = 0,
    rx = 0,
    m?: MaterialName,
  ) =>
    batch.put(
      g,
      c,
      x + a * scale,
      y + b * scale,
      z + d * scale,
      w * scale,
      h * scale,
      l * scale,
      r,
      t,
      rx,
      m,
    )
  const rand = random(x * 10, z * 10),
    rot = rand * 6.28
  if (k === 1 || k === 5) {
    put('round', 0x75442c, 0, 0.38, 0, 0.14, 0.95, 0.14)
    if (k === 1) {
      const colors =
        rand > 0.47
          ? [0x164f46, 0x287258, 0x489559]
          : [0x205955, 0x297966, 0x4c9a76]
      for (let j = 0; j < 3; j++)
        put(
          'cone',
          colors[j],
          0,
          0.83 + j * 0.4,
          0,
          1.1 - j * 0.21,
          1.05 - j * 0.08,
          1.1 - j * 0.21,
          rot + j,
        )
    } else {
      const colors =
        rand > 0.84
          ? [0xbc6527, 0xe99534, 0xffc350]
          : rand > 0.35
            ? [0x387741, 0x69a23e, 0x9fbf44]
            : [0x286653, 0x50955a, 0x82b94c]
      put('round', 0x805132, 0.13, 0.72, 0, 0.085, 0.6, 0.08, 0, -0.65)
      put('rock', colors[0], 0, 0.96, 0, 1.22, 1.03, 1.08, rot)
      put('rock', colors[1], -0.19, 1.19, 0.05, 1.08, 0.9, 1, rot + 1)
      put('rock', colors[2], 0.21, 1.31, -0.09, 0.79, 0.77, 0.8, rot)
    }
  } else if (k === 2) {
    put('rock', 0x8e9292, 0, 0.16, 0, 0.88, 0.72, 0.74, rot, 0.23)
    put('rock', 0xbac0b2, 0.31, 0.08, 0.2, 0.46, 0.37, 0.43, rot + 0.5)
  } else if (k === 3) {
    for (let j = -2; j <= 2; j++) {
      const a = j * 0.118
      put(
        'cone',
        0x7c9c29,
        a,
        0.21,
        Math.sin(j) * 0.13,
        0.13,
        0.65,
        0.12,
        rot,
        -0.2 * j,
      )
      put(
        'rock',
        0xffbe48,
        a * 1.36,
        0.49 - Math.abs(a) * 0.48,
        Math.sin(j) * 0.13,
        0.106,
        0.23,
        0.106,
        0,
        -0.2 * j,
      )
    }
  } else if (k === 4) {
    put('rock', 0x655684, 0, 0.09, 0, 0.75, 0.4, 0.61, rot)
    for (let j = -1; j <= 1; j++)
      put(
        'gem',
        [0x4dcdd7, 0xa87efe, 0x98ffff][j + 1],
        j * 0.17,
        0.37,
        j * 0.077,
        0.26,
        0.89 - 0.29 * Math.abs(j),
        0.22,
        0,
        -j * 0.43,
        0,
        'glow',
      )
  }
}
export const styles = [
  'Jade spire',
  'Sun idol',
  'Blue arch',
  'Rose tree',
  'Fire bowl',
  'Amber cairn',
]
export function structure(
  batch: BatchLike,
  b: StructureBuilding,
  y: number,
  designs: StructureDesigns,
): void {
  const { x, z, kind: k } = b
  const put = (
    g: ShapeName,
    c: ColorInput,
    a: number,
    h: number,
    d: number,
    w: number,
    l: number = w,
    f: number = w,
    r = 0,
    t = 0,
    rx = 0,
    m?: MaterialName,
  ) => batch.put(g, c, x + a, y + h, z + d, w, l, f, r, t, rx, m)
  const box = (
      c: ColorInput,
      a: number,
      h: number,
      d: number,
      w: number,
      l?: number,
      f?: number,
      r?: number,
      t?: number,
      rx?: number,
      m?: MaterialName,
    ) => put('box', c, a, h, d, w, l, f, r, t, rx, m),
    timber = 0x774332,
    brass = 0xffbe56
  if (k === 'hut' || k === 'hall') {
    const big = k === 'hall',
      height = big ? 1.28 : 0.78
    box(0xefc491, 0, height / 2, 0, 0.91, height, 0.82)
    for (const i of [-1, 1]) {
      box(timber, i * 0.43, height / 2, 0.4, 0.085, height, 0.085)
      box(0x423638, i * 0.304, 0.46, 0.412, 0.16, 0.21, 0.04)
      box(0xffd986, i * 0.304, 0.46, 0.437, 0.115, 0.161, 0.02)
      box(
        big ? 0x237674 : 0xb8432a,
        i * 0.289,
        height + 0.19,
        0,
        0.78,
        0.11,
        1.1,
        0,
        -i * 0.65,
      )
    }
    box(timber, 0, 0.29, 0.416, 0.28, 0.58, 0.04)
    box(0x673225, 0, height + 0.416, 0, 0.09, 0.1, 1.14)
    box(0x83533c, 0.31, height + 0.33, -0.26, 0.16, 0.5, 0.16)
    if (big) {
      box(timber, 0, 2, 0, 0.033, 0.81, 0.033)
      box(brass, 0.17, 2.28, 0, 0.35, 0.2, 0.04)
    }
  } else if (k === 'grove' || k === 'farm') {
    box(0x7b4726, 0, 0.05, 0, 0.92, 0.11, 0.92)
    for (let i = -1; i <= 1; i++)
      box(0x9a582f, i * 0.29, 0.12, 0, 0.22, 0.07, 0.91)
    if (k === 'grove') plant(batch, 5, x, y + 0.12, z, 0.19 + b.growth * 0.14)
    else
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          put(
            'cone',
            b.growth > 1 ? 0xf4b62a : 0x77bd4b,
            i * 0.29,
            0.2 + b.growth * 0.04,
            j * 0.26,
            0.16,
            0.19 + 0.1 * b.growth,
            0.18,
          )
  } else if (k === 'portal') {
    box(0x544766, 0, 0.082, 0, 0.95, 0.18, 0.73)
    put('ring', 0x454259, 0, 0.66, 0, 1.19, 1.19, 1.19)
    put('ring', 0x77fff9, 0, 0.66, 0.01, 0.98, 0.98, 0.98, 0, 0, 0, 'glow')
    put('gem', 0xcbb7ff, 0, 0.68, 0, 0.22, 0.45, 0.2, 0, 0, 0, 'glow')
  } else if (k === 'bridge') {
    for (let j = -2; j <= 2; j++)
      box(j % 2 ? 0xbc774a : 0xa9683c, 0, 0.12, j * 0.207, 1.02, 0.15, 0.19)
  } else if (k === 'path') {
    for (let i = -1; i <= 1; i++)
      box(0xbeb6a5, i * 0.308, 0.04, 0, 0.28, 0.08, 0.89)
  } else if (k === 'mill') {
    put('round', 0xf5ddac, 0, 0.72, 0, 0.75, 1.5, 0.75)
    put('cone', 0xc25033, 0, 1.63, 0, 1, 0.56, 1)
    for (let i = 0; i < 4; i++) {
      let a = 0.56 + (i * Math.PI) / 2
      box(timber, 0, 1.24, 0.42, 0.065, 1.44, 0.051, 0, a)
      box(
        0xf9e7ba,
        -Math.sin(a) * 0.49,
        1.24 + Math.cos(a) * 0.49,
        0.43,
        0.18,
        0.47,
        0.051,
        0,
        a,
      )
    }
  } else if (k === 'beacon') {
    box(timber, 0, 0.62, 0, 0.11, 1.3, 0.11)
    put('gem', 0xffef99, 0, 1.34, 0, 0.35, 0.56, 0.35, 0, 0, 0, 'glow')
  } else if (k === 'tent') {
    put('pyramid', 0xdf733f, 0, 0.44, 0, 1, 0.99, 1, Math.PI / 4)
    box(0x573c36, 0, 0.158, 0.438, 0.26, 0.36, 0.092)
  } else if (k === 'chest') {
    box(timber, 0, 0.2, 0, 0.62, 0.4, 0.44)
    box(0x573c36, 0, 0.44, 0, 0.66, 0.09, 0.48)
    box(brass, 0, 0.34, 0.235, 0.12, 0.14, 0.04)
  } else if (k === 'fence') {
    for (const i of [-1, 1]) box(timber, i * 0.41, 0.29, 0, 0.1, 0.62, 0.12)
    for (const h of [0.22, 0.45]) box(0xcd8650, 0, h, 0, 1, 0.081, 0.09)
  } else {
    box(0x605a62, 0, 0.11, 0, 0.72, 0.22, 0.72)
    switch (designs[k]?.style) {
      case 0:
        put('gem', 0x46d7ab, 0, 0.93, 0, 0.65, 1.5, 0.65)
        break
      case 1:
        put('round', brass, 0, 0.9, 0, 0.19, 1.4, 0.19)
        put('ring', brass, 0, 1.4, 0, 1, 1, 1)
        break
      case 2:
        put('ring', 0x328ad1, 0, 0.62, 0, 1.2)
        break
      case 3:
        box(timber, 0, 0.55, 0, 0.15, 1, 0.15)
        put('rock', 0xef7799, 0, 1.1, 0, 1.1)
        break
      case 4:
        put('cone', timber, 0, 0.46, 0, 0.62, 0.5, 0.62, 0, Math.PI)
        put('gem', 0xff872a, 0, 0.88, 0, 0.54, 0.85, 0.5, 0, 0, 0, 'glow')
        break
      default:
        for (let i = 0; i < 4; i++)
          put(
            'rock',
            brass,
            0,
            0.37 + i * 0.223,
            0,
            0.69 - 0.11 * i,
            0.34,
            0.62 - 0.1 * i,
            i,
          )
    }
  }
}
export type TravellerWalk = (time: number, run: number) => void
export function traveller(other = false): T.Group {
  const g = new T.Group(),
    body = new T.Group(),
    limbs: T.Group[] = [],
    part = (
      parent: T.Object3D,
      shape: ShapeName,
      c: ColorInput,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number = w,
      d: number = w,
    ) => {
      const m = new T.Mesh(
        shapes[shape],
        new T.MeshStandardMaterial({ color: c, flatShading: true }),
      )
      m.position.set(x, y, z)
      m.scale.set(w, h, d)
      m.castShadow = true
      parent.add(m)
      return m
    }
  g.add(body)
  const coat = other ? 0x327da1 : 0xdd4b27,
    boot = 0x442e29,
    skin = 0xffc188
  part(body, 'box', coat, 0, 0.44, 0, 0.325, 0.346, 0.235)
  part(body, 'box', 0x333243, 0, 0.3, 0, 0.32, 0.09, 0.252)
  part(body, 'box', skin, 0, 0.733, 0, 0.344, 0.31, 0.31)
  part(body, 'box', boot, 0, 0.78, 0.12, 0.375, 0.29, 0.15)
  part(body, 'box', 0xffbd3d, 0, 0.61, 0, 0.4, 0.103, 0.327)
  part(body, 'round', 0x79432a, 0, 0.88, 0, 0.642, 0.059, 0.608)
  part(body, 'round', 0xc47b37, 0, 0.966, 0, 0.415, 0.158, 0.41)
  part(body, 'round', 0x6e3924, 0, 0.919, 0, 0.425, 0.048, 0.42)
  part(body, 'box', 0x653723, 0, 0.46, 0.179, 0.306, 0.33, 0.154)
  part(body, 'box', 0xb16e3e, 0, 0.49, 0.251, 0.29, 0.18, 0.055)
  part(body, 'box', 0xffc463, 0, 0.43, 0.28, 0.058, 0.07, 0.012)
  part(
    body,
    'round',
    0x578b7a,
    0,
    0.651,
    0.209,
    0.125,
    0.42,
    0.125,
  ).rotation.z = Math.PI / 2
  for (let s of [-1, 1]) {
    part(body, 'box', boot, s * 0.08, 0.739, -0.159, 0.036, 0.064, 0.014)
    part(body, 'box', 0x453327, s * 0.176, 0.78, 0.028, 0.047, 0.145, 0.18)
    part(body, 'box', 0x392c2c, s * 0.107, 0.65, 0.217, 0.035, 0.15, 0.142)
    const leg = new T.Group(),
      arm = new T.Group()
    body.add(leg, arm)
    limbs.push(leg, arm)
    leg.position.set(s * 0.086, 0.305, 0)
    arm.position.set(s * 0.207, 0.55, 0)
    part(leg, 'box', 0x334452, 0, -0.122, 0, 0.124, 0.214, 0.142)
    part(leg, 'box', boot, 0, -0.24, -0.025, 0.137, 0.133, 0.204)
    part(arm, 'box', coat, 0, -0.071, 0, 0.121, 0.201, 0.193)
    part(arm, 'box', skin, 0, -0.219, 0, 0.111, 0.124, 0.14)
  }
  g.userData.walk = ((time: number, run: number) => {
    limbs.forEach(
      (l, i) =>
        (l.rotation.x = Math.sin(time) * [1, -1, -1, 1][i] * run * 0.64),
    )
    body.position.y = Math.abs(Math.sin(time)) * run * 0.051
  }) satisfies TravellerWalk
  return g
}
