import {
  DIAGONALS, DIAG_COST, DIRECTION_DELTA, DIRECTION_INDEX, DIRECTIONS,
  MAX_HEIGHT_DELTA, MAX_ROUTE_STEPS, ORTH_COST, R, WATER_MULTIPLIER,
  BRIDGE_MULTIPLIER, MotionError, inBounds, tileKey,
} from './constants.js'

// Run-length route validation/encoding mirrors contracts/legacy-world/src/v2/motion.rs.
export function validateRuns(runs) {
  if (!Array.isArray(runs)) throw new MotionError('INVALID_ROUTE_COUNT')
  let total = 0
  for (const run of runs) {
    if (!run || !(run.dir in DIRECTION_INDEX)) {
      throw new MotionError('INVALID_ROUTE_ENCODING')
    }
    if (!Number.isInteger(run.count) || run.count < 1) {
      throw new MotionError('INVALID_ROUTE_COUNT')
    }
    if (run.count > MAX_ROUTE_STEPS) throw new MotionError('ROUTE_TOO_LONG')
    total += run.count
    if (total > MAX_ROUTE_STEPS) throw new MotionError('ROUTE_TOO_LONG')
  }
  return runs.map((run) => ({ dir: run.dir, count: run.count }))
}

export function normalizeRoute(route) {
  const runs = Array.isArray(route) ? route : route?.runs
  return validateRuns(runs)
}

export function routeStepCount(route) {
  return normalizeRoute(route).reduce((sum, run) => sum + run.count, 0)
}

export function expandRoute(route) {
  const runs = normalizeRoute(route)
  // Validate all counts before allocating the expanded direction array.
  const total = runs.reduce((sum, run) => sum + run.count, 0)
  const out = []
  if (total > MAX_ROUTE_STEPS) throw new MotionError('ROUTE_TOO_LONG')
  for (const run of runs) {
    for (let i = 0; i < run.count; i++) out.push(run.dir)
  }
  return out
}

export function routeFromDirections(directions) {
  if (!Array.isArray(directions)) throw new MotionError('INVALID_ROUTE_ENCODING')
  if (directions.length > MAX_ROUTE_STEPS) throw new MotionError('ROUTE_TOO_LONG')
  const runs = []
  for (const dir of directions) {
    if (!(dir in DIRECTION_INDEX)) throw new MotionError('INVALID_ROUTE_ENCODING')
    const last = runs[runs.length - 1]
    if (last && last.dir === dir && last.count < 255) last.count += 1
    else runs.push({ dir, count: 1 })
  }
  return validateRuns(runs)
}

// Canonical RLE bytes: [direction index, count] per run (2..=128 bytes).
export function encodeRoute(route) {
  const runs = normalizeRoute(route)
  const out = new Uint8Array(runs.length * 2)
  runs.forEach((run, i) => {
    out[i * 2] = DIRECTION_INDEX[run.dir]
    out[i * 2 + 1] = run.count
  })
  return out
}

export function decodeRoute(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)
  if (data.length % 2 !== 0 || data.length > MAX_ROUTE_STEPS * 2) {
    throw new MotionError('INVALID_ROUTE_ENCODING')
  }
  const runs = []
  for (let i = 0; i < data.length; i += 2) {
    const dir = DIRECTIONS[data[i]]
    if (!dir) throw new MotionError('INVALID_ROUTE_ENCODING')
    runs.push({ dir, count: data[i + 1] })
  }
  return validateRuns(runs)
}

export function buildingOverride(kind) {
  if (kind === 'bridge') return 'bridge'
  if (kind === 'path') return 'path'
  if (kind === 'ramp') return 'ramp'
  if (kind === 'portal') return 'door'
  return 'solid'
}

export class MotionWorld {
  constructor({ seed = 0, heightAt, overrides = {} } = {}) {
    if (typeof heightAt !== 'function') {
      throw new Error('MotionWorld requires heightAt(x, z) returning eighths')
    }
    this.seed = seed >>> 0
    this.heightAt = heightAt
    this.overrides = new Map()
    for (const [key, kind] of Object.entries(overrides)) {
      const [x, z] = key.split(',').map(Number)
      this.overrides.set(tileKey({ x, z }), kind)
    }
    this.cleared = new Set()
  }

  clone() {
    const copy = new MotionWorld({
      seed: this.seed,
      heightAt: this.heightAt,
      overrides: Object.fromEntries(this.overrides),
    })
    copy.cleared = new Set(this.cleared)
    return copy
  }

  setOverride(tile, kind) {
    this.overrides.set(tileKey(tile), kind)
    return this
  }

  overrideAt(tile) {
    return this.overrides.get(tileKey(tile))
  }

  height(tile) {
    return this.heightAt(tile.x, tile.z)
  }

  isWater(tile) {
    return this.height(tile) <= 0
  }

  isBlockedCell(tile) {
    const kind = this.overrideAt(tile)
    return kind === 'solid' || kind === 'door'
  }

  isPassableCell(tile) {
    return inBounds(tile) && !this.isBlockedCell(tile)
  }
}

export function worldFromRealm(seed, realm, heightAt) {
  const world = new MotionWorld({ seed, heightAt })
  if (realm?.buildings) {
    for (const building of Object.values(realm.buildings)) {
      world.setOverride(
        { x: building.x, z: building.z },
        buildingOverride(building.kind),
      )
    }
  }
  if (Array.isArray(realm?.cleared)) {
    for (const key of realm.cleared) {
      const [x, z] = key.split(',').map(Number)
      world.cleared.add(tileKey({ x, z }))
    }
  }
  return world
}

export function validateStep(world, from, dir) {
  if (!inBounds(from)) throw new MotionError('OUTSIDE_MAP')
  if (world.isBlockedCell(from)) throw new MotionError('BLOCKED_TILE')
  const delta = DIRECTION_DELTA[dir]
  if (!delta) throw new MotionError('INVALID_ROUTE_ENCODING')
  const [dx, dz] = delta
  const to = { x: from.x + dx, z: from.z + dz }
  if (!inBounds(to)) throw new MotionError('OUTSIDE_MAP')
  if (DIAGONALS.has(dir)) {
    const sideX = { x: from.x + dx, z: from.z }
    const sideZ = { x: from.x, z: from.z + dz }
    if (!inBounds(sideX) || !inBounds(sideZ)) {
      throw new MotionError('DIAGONAL_CORNER_CUT')
    }
    if (world.isBlockedCell(sideX) || world.isBlockedCell(sideZ)) {
      throw new MotionError('DIAGONAL_CORNER_CUT')
    }
  }
  if (world.isBlockedCell(to)) throw new MotionError('BLOCKED_TILE')
  const fromOverride = world.overrideAt(from)
  const toOverride = world.overrideAt(to)
  const traversable =
    toOverride === 'bridge' || toOverride === 'ramp' ||
    fromOverride === 'bridge' || fromOverride === 'ramp'
  const hTo = world.height(to)
  if (hTo > 0 && !traversable) {
    if (Math.abs(hTo - world.height(from)) > MAX_HEIGHT_DELTA) {
      throw new MotionError('HEIGHT_TOO_STEEP')
    }
  }
  return to
}

export function stepCost(world, to, dir) {
  const base = DIAGONALS.has(dir) ? DIAG_COST : ORTH_COST
  let multiplier = 1
  if (world.overrideAt(to) === 'bridge') multiplier = BRIDGE_MULTIPLIER
  else if (world.height(to) <= 0) multiplier = WATER_MULTIPLIER
  return base * multiplier
}

export function validateRoute(world, start, route) {
  if (!inBounds(start)) throw new MotionError('OUTSIDE_MAP')
  const directions = expandRoute(route)
  let current = { x: start.x, z: start.z }
  let movementCost = 0
  for (const dir of directions) {
    const next = validateStep(world, current, dir)
    movementCost += stepCost(world, next, dir)
    current = next
  }
  return { end: current, steps: directions.length, movementCost }
}

export function reachDeltaSq(from, target) {
  const dx = target.x * 100 - from.x
  const dz = target.z * 100 - from.z
  if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dz)) {
    throw new MotionError('OUT_OF_REACH')
  }
  return dx * dx + dz * dz
}

export function checkReach(from, target) {
  // JS mirror uses safe integers; the authoritative Rust path uses i128.
  if (reachDeltaSq(from, target) > 222 * 222) {
    throw new MotionError('OUT_OF_REACH')
  }
}

export function tileOfPos(pos) {
  return {
    x: Math.floor(pos.x / 100),
    z: Math.floor(pos.z / 100),
  }
}

export function lineCells(from, to) {
  if (from.x === to.x && from.z === to.z) return [{ ...from }]
  const dx = to.x - from.x
  const dz = to.z - from.z
  const nx = Math.abs(dx)
  const nz = Math.abs(dz)
  const sx = Math.sign(dx)
  const sz = Math.sign(dz)
  let x = from.x
  let z = from.z
  let ix = 0
  let iz = 0
  const cells = [{ x, z }]
  while (ix < nx || iz < nz) {
    const decision = nx === 0 ? 1 : nz === 0 ? -1 : (1 + 2 * ix) * nz - (1 + 2 * iz) * nx
    if (decision === 0) {
      cells.push({ x: x + sx, z })
      cells.push({ x, z: z + sz })
      x += sx
      z += sz
      ix += 1
      iz += 1
    } else if (decision < 0) {
      x += sx
      ix += 1
    } else {
      z += sz
      iz += 1
    }
    cells.push({ x, z })
  }
  return cells
}

export function lineBlocked(world, from, to) {
  const cells = lineCells(from, to)
  if (cells.length <= 2) return false
  for (let i = 1; i < cells.length - 1; i++) {
    if (world.isBlockedCell(cells[i])) return true
  }
  return false
}

export function checkLineOfInteraction(world, from, target) {
  if (!inBounds(target)) throw new MotionError('OUTSIDE_MAP')
  const fromTile = tileOfPos(from)
  if (!inBounds(fromTile)) throw new MotionError('OUTSIDE_MAP')
  if (lineBlocked(world, fromTile, target)) throw new MotionError('LINE_BLOCKED')
}

export function checkReachAndInteraction(world, from, target) {
  if (!inBounds(target)) throw new MotionError('OUTSIDE_MAP')
  checkReach(from, target)
  checkLineOfInteraction(world, from, target)
}

export function checkInteraction(world, from, target) {
  checkReachAndInteraction(world, from, target)
}

// Octile A*: h = 100*max(dx,dz) + 42*min(dx,dz); ties by (f,h,z,x);
// expansions capped at tile count (145^2). Returns UNREACHABLE otherwise.
class MinHeap {
  constructor() {
    this.items = []
  }
  less(a, b) {
    if (a.f !== b.f) return a.f < b.f
    if (a.h !== b.h) return a.h < b.h
    if (a.z !== b.z) return a.z < b.z
    return a.x < b.x
  }
  push(item) {
    const items = this.items
    items.push(item)
    let i = items.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!this.less(items[i], items[p])) break
      ;[items[i], items[p]] = [items[p], items[i]]
      i = p
    }
  }
  pop() {
    const items = this.items
    if (!items.length) return null
    const top = items[0]
    const last = items.pop()
    if (items.length && last) {
      items[0] = last
      let i = 0
      for (;;) {
        const l = i * 2 + 1
        const r = l + 1
        let m = i
        if (l < items.length && this.less(items[l], items[m])) m = l
        if (r < items.length && this.less(items[r], items[m])) m = r
        if (m === i) break
        ;[items[i], items[m]] = [items[m], items[i]]
        i = m
      }
    }
    return top
  }
  get size() {
    return this.items.length
  }
}

function octileHeuristic(from, goal) {
  const dx = Math.abs(from.x - goal.x)
  const dz = Math.abs(from.z - goal.z)
  return 100 * Math.max(dx, dz) + 42 * Math.min(dx, dz)
}

export function findRoute(world, start, goal) {
  if (!inBounds(start) || !inBounds(goal)) throw new MotionError('OUTSIDE_MAP')
  if (!world.isPassableCell(start) || !world.isPassableCell(goal)) {
    throw new MotionError('BLOCKED_TILE')
  }
  const maxExpansions = (2 * R + 1) * (2 * R + 1)
  const open = new MinHeap()
  const gScore = new Map()
  const parent = new Map()
  const startH = octileHeuristic(start, goal)
  gScore.set(tileKey(start), 0)
  open.push({ x: start.x, z: start.z, f: startH, h: startH })
  let expansions = 0
  while (open.size) {
    const item = open.pop()
    const key = tileKey(item)
    const gNow = gScore.get(key)
    if (gNow === undefined || item.f !== gNow + item.h) continue
    if (item.x === goal.x && item.z === goal.z) {
      const dirs = []
      let cursor = { x: goal.x, z: goal.z }
      while (cursor.x !== start.x || cursor.z !== start.z) {
        const step = parent.get(tileKey(cursor))
        if (!step) throw new MotionError('UNREACHABLE')
        dirs.push(step.dir)
        cursor = step.from
      }
      dirs.reverse()
      if (dirs.length > MAX_ROUTE_STEPS) throw new MotionError('ROUTE_TOO_LONG')
      return {
        route: routeFromDirections(dirs),
        end: { x: goal.x, z: goal.z },
        steps: dirs.length,
        cost: gNow,
      }
    }
    expansions += 1
    if (expansions > maxExpansions) throw new MotionError('UNREACHABLE')
    const current = { x: item.x, z: item.z }
    for (const dir of DIRECTIONS) {
      let next
      try {
        next = validateStep(world, current, dir)
      } catch {
        continue
      }
      const nextG = gNow + stepCost(world, next, dir)
      const old = gScore.get(tileKey(next))
      if (old === undefined || nextG < old) {
        gScore.set(tileKey(next), nextG)
        parent.set(tileKey(next), { from: current, dir })
        const nextH = octileHeuristic(next, goal)
        open.push({
          x: next.x,
          z: next.z,
          f: nextG + nextH,
          h: nextH,
        })
      }
    }
  }
  throw new MotionError('UNREACHABLE')
}

export function spawnExit(world, spawn) {
  for (const dir of DIRECTIONS) {
    try {
      return validateStep(world, spawn, dir)
    } catch {}
  }
  return null
}

export function hasSpawnExit(world) {
  return spawnExit(world, { x: 0, z: 8 }) !== null
}

export function portalSpawn(world) {
  const spawn = { x: 0, z: 8 }
  if (world.isPassableCell(spawn) && spawnExit(world, spawn)) return spawn
  const candidates = []
  for (let z = -R; z <= R; z++) {
    for (let x = -R; x <= R; x++) {
      const tile = { x, z }
      if (!world.isPassableCell(tile)) continue
      const dx = x - spawn.x
      const dz = z - spawn.z
      candidates.push({ tile, dist2: dx * dx + dz * dz, z, x })
    }
  }
  candidates.sort((a, b) =>
    a.dist2 - b.dist2 || a.z - b.z || a.x - b.x,
  )
  for (const entry of candidates) {
    if (spawnExit(world, entry.tile)) return entry.tile
  }
  throw new MotionError('NO_SAFE_LANDING')
}

export function recallLanding(world, home) {
  if (!home) throw new MotionError('NO_HOME')
  if (!inBounds(home)) throw new MotionError('OUTSIDE_MAP')
  if (world.isPassableCell(home)) return { x: home.x, z: home.z }
  const candidates = []
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue
      const tile = { x: home.x + dx, z: home.z + dz }
      if (!world.isPassableCell(tile)) continue
      candidates.push({
        tile,
        dist2: dx * dx + dz * dz,
        z: tile.z,
        x: tile.x,
      })
    }
  }
  candidates.sort((a, b) =>
    a.dist2 - b.dist2 || a.z - b.z || a.x - b.x,
  )
  if (!candidates.length) throw new MotionError('NO_SAFE_LANDING')
  return candidates[0].tile
}
