import { SPAWN_TILE, MotionError } from './constants.ts'
import { expandRoute, validateRoute } from './world.ts'

// Smooth client-side movement prediction. Durable authority is never here:
// a Here presence packet cannot move the committed anchor, and rejection
// reconciles prediction to the last committed anchor.
export const PREDICTION_SPEED_HUNDREDTHS_PER_SEC = 286

export class MotionPredictor {
  constructor(anchor = { x: SPAWN_TILE.x, z: SPAWN_TILE.z, revision: 0 }) {
    this.committed = { x: anchor.x, z: anchor.z, revision: anchor.revision }
    this.position = { x: anchor.x * 100, z: anchor.z * 100 }
    this.path = null
    this.pathIndex = 0
    this.accumulator = 0
    this.lastRejected = null
  }

  get tile() {
    return {
      x: Math.round(this.position.x / 100),
      z: Math.round(this.position.z / 100),
    }
  }

  // Predict a client route from the committed anchor. Route is expanded but
  // never becomes authoritative; the caller submits a separately signed intent.
  predictRoute(world, route) {
    validateRoute(world, this.committed, route)
    const directions = expandRoute(route)
    const points = []
    let cursor = { x: this.committed.x, z: this.committed.z }
    for (const dir of directions) {
      const delta = {
        N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0],
        NE: [1, -1], SE: [1, 1], SW: [-1, 1], NW: [-1, -1],
      }[dir]
      cursor = { x: cursor.x + delta[0], z: cursor.z + delta[1] }
      points.push({ x: cursor.x * 100, z: cursor.z * 100 })
    }
    this.position = { x: this.committed.x * 100, z: this.committed.z * 100 }
    this.path = points
    this.pathIndex = 0
    this.accumulator = 0
    return this.path
  }

  // Advance prediction by dtMs. Distance is rounded in integer hundredths; the
  // final waypoint snaps exactly, so 30 Hz and 120 Hz end identically.
  advance(dtMs, speed = PREDICTION_SPEED_HUNDREDTHS_PER_SEC) {
    if (!this.path || this.pathIndex >= this.path.length) {
      return { done: true, position: { ...this.position } }
    }
    if (!Number.isFinite(dtMs) || dtMs <= 0) {
      return { done: false, position: { ...this.position } }
    }
    this.accumulator += (dtMs * speed) / 1000
    let distance = Math.floor(this.accumulator)
    this.accumulator -= distance
    while (distance > 0 && this.pathIndex < this.path.length) {
      const target = this.path[this.pathIndex]
      const dx = target.x - this.position.x
      const dz = target.z - this.position.z
      const remaining = Math.abs(dx) + Math.abs(dz)
      if (remaining <= distance) {
        this.position = { x: target.x, z: target.z }
        distance -= remaining
        this.pathIndex += 1
      } else {
        const stepX = Math.sign(dx) * Math.min(Math.abs(dx), distance)
        const stepZ = Math.sign(dz) * Math.min(Math.abs(dz), distance - Math.abs(stepX))
        this.position = {
          x: this.position.x + stepX,
          z: this.position.z + stepZ,
        }
        distance = 0
      }
    }
    let done = this.pathIndex >= this.path.length
    if (done && this.path.length) {
      const end = this.path[this.path.length - 1]
      this.position = { x: end.x, z: end.z }
      this.path = null
    }
    return { done, position: { ...this.position } }
  }

  advanceUntilDone(hz = 60, maxFrames = 100000) {
    if (!this.path) return { done: true, position: { ...this.position } }
    const dt = 1000 / hz
    for (let i = 0; i < maxFrames; i++) {
      const result = this.advance(dt)
      if (result.done) return result
    }
    throw new MotionError('UNREACHABLE', 'prediction did not finish')
  }

  // Reconcile to the last committed anchor and discard uncommitted movement.
  reconcile(anchor) {
    if (anchor.revision < this.committed.revision) {
      throw new MotionError('STALE_ANCHOR')
    }
    this.committed = { x: anchor.x, z: anchor.z, revision: anchor.revision }
    this.position = { x: anchor.x * 100, z: anchor.z * 100 }
    this.path = null
    this.pathIndex = 0
    this.accumulator = 0
    return { ...this.position }
  }

  // Presence/Here packets are visual only; never move the authoritative avatar.
  onHere(_here) {
    return { authoritative: false, moved: false }
  }

  noteRejected(intent) {
    this.lastRejected = {
      key: JSON.stringify(intent),
      startRevision: intent?.startRevision ?? null,
      seq: intent?.seq ?? null,
    }
    this.reconcile(this.committed)
    return { ...this.position }
  }

  // Automatic retry is never allowed; only a new explicit user action based on
  // the current committed revision (different body/seq) may be queued.
  canRetry(intent, { explicit = false } = {}) {
    if (explicit !== true) return false
    if (intent?.startRevision !== this.committed.revision) return false
    if (!this.lastRejected) return true
    const key = JSON.stringify(intent)
    if (
      key === this.lastRejected.key &&
      (intent?.seq ?? null) === this.lastRejected.seq &&
      (intent?.startRevision ?? null) === this.lastRejected.startRevision
    ) {
      return false
    }
    return true
  }
}

export function simulatePrediction(route, hz, world, anchor) {
  const predictor = new MotionPredictor(anchor)
  predictor.predictRoute(world, route)
  return predictor.advanceUntilDone(hz)
}
