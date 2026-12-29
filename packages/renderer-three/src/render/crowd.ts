import * as T from 'three'
import { nameTag, playerLabel, type NameTag } from '../nameTag.ts'

type Peer = [id: string, x: number, z: number, yawDegrees: number]
type Tier = 'near' | 'medium' | 'far'
const FULL = 16
const LABELS = 8
const VISIBLE = 256
const TRACKED = 2048
const RANGE = 64
const BLEND_SECONDS = 0.18
const TELEPORT = 4
const CELL = 32
const cell = (x: number) => Math.floor(x / CELL)

// A six-sided rain mantle, spiral-brim cap, rolled map and field satchel.
// All poses share a hip and shoulder pivot. Forward is -Z in both renderers.
const hip = 0.32
const shoulder = 0.57
const sides = [-1, 1]
const boot = 0x503832
const honey = 0xffbf55
const skin = 0xf6bd8a
const slate = 0x2c4353

function costume(part: 'torso' | 'arm' | 'leg' | 'medium', coat: number) {
  const positions: number[] = []
  const colors: number[] = []
  const color = new T.Color()
  const box = new T.BoxGeometry()
  const prism = new T.CylinderGeometry(0.5, 0.5, 1, 8)
  const taper = new T.CylinderGeometry(0.32, 0.5, 1, 8)
  function add(
    shape: T.BufferGeometry,
    hex: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    color.setHex(hex)
    const p = shape.getAttribute('position')
    const index = shape.getIndex()
    if (!index) throw new Error('Costume primitive must have an index')
    for (let i = 0; i < index.count; i++) {
      const k = index.getX(i)
      positions.push(x + p.getX(k) * w, y + p.getY(k) * h, z + p.getZ(k) * d)
      colors.push(color.r, color.g, color.b)
    }
  }
  if (part === 'leg') {
    add(box, slate, 0, -0.12, 0, 0.125, 0.245, 0.125)
    add(box, boot, 0, -0.26, -0.03, 0.144, 0.12, 0.21)
  } else if (part === 'arm') {
    add(prism, coat, 0, -0.085, 0, 0.152, 0.25, 0.17)
    add(prism, skin, 0, -0.238, 0, 0.102, 0.107, 0.118)
    add(prism, honey, 0, -0.19, 0, 0.16, 0.04, 0.175)
  } else {
    add(taper, coat, 0, 0.45, 0, 0.46, 0.37, 0.35)
    add(prism, honey, 0, 0.617, 0, 0.44, 0.081, 0.35)
    add(prism, skin, 0, 0.748, 0, 0.366, 0.27, 0.36)
    add(prism, boot, 0, 0.886, 0, 0.62, 0.044, 0.62)
    add(taper, 0xcc793f, 0, 0.969, 0, 0.439, 0.144, 0.437)
    if (part === 'torso') {
      add(taper, slate, 0, 0.296, 0, 0.49, 0.072, 0.38)
      add(box, boot, 0, 0.48, 0.179, 0.31, 0.3, 0.148)
      add(box, 0xb57246, 0, 0.54, 0.245, 0.32, 0.13, 0.053)
      add(box, honey, 0, 0.491, 0.28, 0.055, 0.075, 0.03)
      add(prism, 0xeddfbc, 0.156, 0.503, 0.188, 0.09, 0.42, 0.09)
      add(prism, coat, 0, 0.921, 0, 0.45, 0.045, 0.45)
      add(box, boot, 0, 0.755, 0.107, 0.32, 0.2, 0.17)
      for (const side of sides) {
        add(box, slate, side * 0.069, 0.755, -0.157, 0.036, 0.061, 0.024)
        add(box, boot, side * 0.157, 0.795, 0, 0.06, 0.155, 0.17)
      }
    } else {
      for (const side of sides) add(box, coat, side * 0.198, 0.466, 0, 0.138, 0.286, 0.166)
    }
  }
  box.dispose()
  prism.dispose()
  taper.dispose()
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}

export function strataTraveller(): T.Group {
  const actor = new T.Group()
  const material = new T.MeshLambertMaterial({ vertexColors: true })
  const coat = 0xc95636
  const torso = costume('torso', coat)
  const arm = costume('arm', coat)
  const leg = costume('leg', coat)
  const limbs: T.Mesh[] = []
  actor.add(new T.Mesh(torso, material))
  for (const side of sides) {
    const foot = new T.Mesh(leg, material)
    const sleeve = new T.Mesh(arm, material)
    foot.position.set(side * 0.084, hip, 0)
    sleeve.position.set(side * 0.204, shoulder, 0)
    actor.add(foot, sleeve)
    limbs.push(foot, sleeve)
  }
  for (const mesh of actor.children) mesh.castShadow = true
  actor.userData.walk = (time: number, run: number) => {
    const swing = Math.sin(time) * run * 0.6
    limbs[0].rotation.x = limbs[3].rotation.x = swing
    limbs[1].rotation.x = limbs[2].rotation.x = -swing
  }
  let disposed = false
  actor.userData.dispose = () => {
    if (disposed) return
    disposed = true
    for (const geometry of [torso, arm, leg]) geometry.dispose()
    material.dispose()
  }
  return actor
}

function silhouette() {
  const shape = new T.Shape()
  shape.moveTo(-0.16, 0)
  for (const [x, y] of [
    [0.16, 0],
    [0.16, 0.24],
    [0.26, 0.29],
    [0.18, 0.62],
    [0.14, 0.82],
    [0.32, 0.88],
    [0.13, 1.04],
    [-0.13, 1.04],
    [-0.32, 0.88],
    [-0.14, 0.82],
    [-0.18, 0.62],
    [-0.26, 0.29],
    [-0.16, 0.24],
  ])
    shape.lineTo(x, y)
  return new T.ShapeGeometry(shape)
}

class Batch {
  readonly mesh: T.InstancedMesh
  readonly ids: string[] = []
  private matrixDirty = false
  private colorDirty = false
  private readonly colors: T.Color[] = []
  constructor(name: string, geometry: T.BufferGeometry, capacity: number, shadow = false) {
    const material = new T.MeshLambertMaterial({ vertexColors: geometry.hasAttribute('color') })
    this.mesh = new T.InstancedMesh(geometry, material, capacity)
    this.mesh.name = name
    this.mesh.count = 0
    this.mesh.castShadow = shadow
    this.mesh.frustumCulled = false // Already culled per actor before batching.
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  }
  add(actor: Actor, matrix: T.Matrix4) {
    const index = this.ids.length
    this.ids.push(actor.id)
    // Instance buffers contain float32 while Matrix4 uses doubles.
    const old = this.mesh.instanceMatrix.array
    for (let i = 0; i < 16; i++) {
      if (Math.fround(matrix.elements[i]) === old[index * 16 + i]) continue
      this.mesh.setMatrixAt(index, matrix)
      this.matrixDirty = true
      break
    }
    if (this.colors[index] !== actor.tint) {
      this.colors[index] = actor.tint
      this.mesh.setColorAt(index, actor.tint)
      this.colorDirty = true
    }
  }
  commit() {
    if (this.matrixDirty || this.mesh.count !== this.ids.length) this.mesh.boundingSphere = null
    this.mesh.count = this.ids.length
    this.mesh.visible = this.mesh.count > 0
    if (this.matrixDirty) this.mesh.instanceMatrix.needsUpdate = true
    if (this.colorDirty && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    this.matrixDirty = this.colorDirty = false
  }
  dispose() {
    this.mesh.dispose()
    this.mesh.geometry.dispose()
    const material = this.mesh.material as T.Material
    material.dispose()
  }
}

const tints = [0xffedd1, 0xc9fff7, 0xffcfb0, 0xd8ddff, 0xfffafa].map((c) => new T.Color(c))
class Actor {
  readonly id: string
  readonly tint: T.Color
  readonly phase: number
  x: number
  z: number
  y = 0
  yaw: number
  distance = 0
  tier?: Tier
  startX: number
  startZ: number
  targetX: number
  targetZ: number
  elapsed = BLEND_SECONDS

  constructor([id, x, z, yaw]: Peer) {
    this.id = id
    this.startX = this.x = this.targetX = x
    this.startZ = this.z = this.targetZ = z
    this.yaw = yaw
    let hash = 0
    for (const letter of id) hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) >>> 0
    this.tint = tints[hash % tints.length]
    this.phase = (hash % 628) * 0.01
  }

  move(x: number, z: number, yaw: number) {
    this.yaw = yaw
    if (this.targetX === x && this.targetZ === z) return
    const snap = Math.hypot(this.x - x, this.z - z) > TELEPORT
    this.startX = snap ? x : this.x
    this.startZ = snap ? z : this.z
    this.targetX = x
    this.targetZ = z
    this.elapsed = snap ? BLEND_SECONDS : 0
  }

  advance(dt: number) {
    this.elapsed = Math.min(BLEND_SECONDS, this.elapsed + dt)
    const mix = this.elapsed / BLEND_SECONDS
    this.x = this.startX + (this.targetX - this.startX) * mix
    this.z = this.startZ + (this.targetZ - this.startZ) * mix
  }
}

type Rect = { x: number; y: number; w: number; h: number }
function noActors() {
  return { visible: 0, culled: 0, near: 0, medium: 0, far: 0, labels: 0, shadows: 0 }
}

/** Input is an immutable, already authorized and TTL-filtered realm snapshot.
 * Retain its identity between changes to skip rebuilding the spatial index. */
export class StrataCrowd {
  readonly group = new T.Group()
  private readonly body = new Batch('mantle', costume('torso', 0x349997), FULL, true)
  private readonly arms = new Batch('sleeves', costume('arm', 0x349997), FULL * 2, true)
  private readonly legs = new Batch('boots', costume('leg', 0), FULL * 2, true)
  private readonly medium = new Batch('hikers', costume('medium', 0x349997), VISIBLE)
  private readonly strides = new Batch('strides', costume('leg', 0), VISIBLE * 2)
  private readonly far = new Batch('silhouettes', silhouette(), VISIBLE)
  private readonly batches = [this.body, this.arms, this.legs, this.medium, this.strides, this.far]
  private readonly labels: NameTag[] = []
  private readonly occupied: Rect[] = []
  private readonly clip = new T.Matrix4()
  private readonly frustum = new T.Frustum()
  private readonly bounds = new T.Sphere(new T.Vector3(), 0.64)
  private readonly root = new T.Matrix4()
  private readonly joint = new T.Matrix4()
  private readonly candidates: Actor[] = []
  private readonly cells = new Map<string, Actor[]>()
  private tracked = new Map<string, Actor>()
  private snapshot?: readonly Peer[]
  private counts = noActors()
  private disposed = false

  constructor() {
    this.group.name = 'strata-crowd'
    for (const batch of this.batches) this.group.add(batch.mesh)
    const material = this.far.mesh.material as T.MeshLambertMaterial
    material.color.setHex(0x336361)
    material.side = T.DoubleSide
  }

  stats() {
    return { ...this.counts }
  }

  actorAt(hit: T.Intersection): string | undefined {
    if (hit.instanceId === undefined) return
    return this.batches.find((batch) => batch.mesh === hit.object)?.ids[hit.instanceId]
  }

  private index(peers: readonly Peer[]) {
    this.snapshot = peers
    this.cells.clear()
    const next = new Map<string, Actor>()
    for (const peer of peers) {
      if (next.size >= TRACKED) break
      const [id, x, z, yaw] = peer
      if (
        typeof id !== 'string' ||
        !id ||
        id.length > 64 ||
        next.has(id) ||
        !Number.isFinite(x) ||
        !Number.isFinite(z) ||
        !Number.isFinite(yaw) ||
        x < -1048576 ||
        x > 1048575 ||
        z < -1048576 ||
        z > 1048575 ||
        Math.abs(yaw) > 360
      )
        continue
      const actor = this.tracked.get(id) ?? new Actor(peer)
      actor.move(x, z, yaw)
      next.set(id, actor)
      const key = `${cell(x)},${cell(z)}`
      const bucket = this.cells.get(key) ?? []
      bucket.push(actor)
      this.cells.set(key, bucket)
    }
    this.tracked = next
  }

  update(
    peers: readonly Peer[],
    names: Record<string, { name?: string }>,
    floorAt: (x: number, z: number) => number,
    camera: T.PerspectiveCamera,
    dt: number,
    t: number,
    reducedMotion: boolean,
  ) {
    if (this.disposed) return
    if (peers !== this.snapshot) this.index(peers)
    camera.updateMatrixWorld()
    this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.clip)
    const eye = camera.position
    const list = this.candidates
    list.length = 0
    const r = RANGE + TELEPORT
    for (let x = cell(eye.x - r); x <= cell(eye.x + r); x++) {
      for (let z = cell(eye.z - r); z <= cell(eye.z + r); z++) {
        const bucket = this.cells.get(`${x},${z}`)
        if (!bucket) continue
        for (const actor of bucket) {
          actor.advance(dt)
          actor.distance = Math.hypot(eye.x - actor.x, eye.z - actor.z)
          if (actor.distance > RANGE) continue
          actor.y = floorAt(actor.x, actor.z)
          if (!Number.isFinite(actor.y)) continue
          this.bounds.center.set(actor.x, actor.y + 0.52, actor.z)
          if (this.frustum.intersectsSphere(this.bounds)) list.push(actor)
        }
      }
    }
    list.sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : 1))
    if (list.length > VISIBLE) list.length = VISIBLE
    for (const batch of this.batches) batch.ids.length = 0
    this.occupied.length = 0
    const counts = noActors()
    this.counts = counts
    counts.visible = list.length
    counts.culled = peers.length - list.length
    for (const actor of list) {
      const nearLimit = actor.tier && actor.tier !== 'near' ? 10 : 12
      const mediumLimit = actor.tier === 'far' ? 30 : 32
      actor.tier =
        actor.distance <= nearLimit && counts.near < FULL
          ? 'near'
          : actor.distance <= mediumLimit
            ? 'medium'
            : 'far'
      counts[actor.tier]++
      this.pose(actor, eye, t, reducedMotion)
      if (actor.tier === 'near' && counts.labels < LABELS && typeof document !== 'undefined') {
        this.label(actor, names[actor.id]?.name, camera)
      }
    }
    counts.shadows = counts.near
    for (let i = counts.labels; i < this.labels.length; i++) this.labels[i].visible = false
    for (const batch of this.batches) batch.commit()
  }

  private pose(actor: Actor, eye: T.Vector3, time: number, reduced: boolean) {
    const { x, y, z, tier } = actor
    if (tier === 'far') {
      this.root.makeRotationY(Math.atan2(eye.x - x, eye.z - z)).setPosition(x, y, z)
      this.far.add(actor, this.root)
      return
    }
    this.root.makeRotationY((actor.yaw * Math.PI) / 180).setPosition(x, y, z)
    const near = tier === 'near'
    const torso = near ? this.body : this.medium
    const boots = near ? this.legs : this.strides
    torso.add(actor, this.root)
    const t = near ? time : Math.floor(time * 12) / 12
    const distance = Math.hypot(actor.targetX - x, actor.targetZ - z)
    const swing = reduced ? 0 : Math.sin(t * 12 + actor.phase) * Math.min(0.6, distance * 2)
    for (const side of sides) {
      this.joint
        .makeRotationX(side * swing)
        .setPosition(side * 0.084, hip, 0)
        .premultiply(this.root)
      boots.add(actor, this.joint)
      if (near) {
        this.joint
          .makeRotationX(-side * swing)
          .setPosition(side * 0.204, shoulder, 0)
          .premultiply(this.root)
        this.arms.add(actor, this.joint)
      }
    }
  }

  private label(actor: Actor, name: string | undefined, camera: T.PerspectiveCamera) {
    // Avoid repainting and resizing a canvas for a completely occluded label.
    const p = this.bounds.center
      .set(actor.x, actor.y + 1.22, actor.z)
      .applyMatrix4(camera.matrixWorldInverse)
    if (p.z >= -camera.near) return
    const sx = (-0.57 * camera.projectionMatrix.elements[0]) / p.z
    const sy = (-0.57 * camera.projectionMatrix.elements[5]) / p.z
    p.applyMatrix4(camera.projectionMatrix)
    if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return
    for (const box of this.occupied) {
      if (Math.abs(box.x - p.x) < box.w && Math.abs(box.y - p.y) < box.h) return
    }
    const slot = this.counts.labels
    let tag = this.labels[slot]
    if (!tag) {
      tag = nameTag()
      tag.raycast = () => {}
      this.group.add(tag)
      this.labels.push(tag)
    }
    tag.userData.setLabel(playerLabel(actor.id, name))
    tag.position.set(actor.x, actor.y + 1.22, actor.z)
    const w = sx * tag.scale.x
    const h = sy * tag.scale.y
    for (const box of this.occupied) {
      if (Math.abs(box.x - p.x) < box.w + w && Math.abs(box.y - p.y) < box.h + h) return
    }
    this.occupied.push({ x: p.x, y: p.y, w, h })
    tag.visible = true
    this.counts.labels++
  }

  reset() {
    this.snapshot = undefined
    this.cells.clear()
    this.tracked.clear()
    this.candidates.length = 0
    this.counts = noActors()
    for (const tag of this.labels) tag.visible = false
    for (const batch of this.batches) {
      batch.ids.length = 0
      batch.commit()
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.reset()
    for (const batch of this.batches) batch.dispose()
    for (const tag of this.labels) {
      tag.material.map?.dispose()
      tag.material.dispose()
    }
    this.labels.length = 0
    this.group.clear()
    this.group.removeFromParent()
  }
}
