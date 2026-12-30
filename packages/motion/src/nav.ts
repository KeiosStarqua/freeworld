// Phase 02 bounded octile A* over a supplied sparse/world query.
// Pure integer math, deterministic (f, h, z, x) tie-breaks, max 4096 expanded
// nodes, and structured failures instead of throwing on blocked or long paths.
import { DIAG_COST, ORTH_COST } from './constants.ts'
import type { Direction, Tile } from './constants.ts'
import { POSITION_MAX, POSITION_MIN, floorDiv } from './collision.ts'
import type { RouteRun } from './world.ts'

export const NAV_MAX_EXPANDED_NODES = 4096
export const NAV_DEFAULT_MAX_STEPS = 256
export const NAV_MAX_ROUTE_SEGMENTS = 32
export const NAV_MIN_TILE = floorDiv(POSITION_MIN, 100)
export const NAV_MAX_TILE = floorDiv(POSITION_MAX, 100)

export type NavCellState = 'walkable' | 'blocked' | 'unloaded'
export interface NavQuery {
  cellState(x: number, z: number): NavCellState
  extraCost?(x: number, z: number): number
}
export type NavErrorCode =
  | 'INVALID_TILE'
  | 'OUT_OF_BOUNDS'
  | 'BLOCKED_PATH'
  | 'UNLOADED_CHUNK'
  | 'BUDGET_EXHAUSTED'
  | 'ROUTE_TOO_LONG'
  | 'INVALID_COST'
export interface NavPathOptions {
  maxExpandedNodes?: number
  maxSteps?: number
  maxSegments?: number
}
export interface NavPathFound {
  ok: true
  path: Tile[]
  route: RouteRun[]
  steps: number
  cost: number
  expanded: number
}
export interface NavPathError {
  ok: false
  error: NavErrorCode
  expanded: number
  at?: Tile
}
export type NavPathResult = NavPathFound | NavPathError

const DIR_DELTAS: readonly (readonly [Direction, number, number])[] = [
  ['N', 0, -1],
  ['E', 1, 0],
  ['S', 0, 1],
  ['W', -1, 0],
  ['NE', 1, -1],
  ['SE', 1, 1],
  ['SW', -1, 1],
  ['NW', -1, -1],
]
const DELTA_DIR: Readonly<Record<string, Direction>> = Object.freeze({
  '0,-1': 'N',
  '1,0': 'E',
  '0,1': 'S',
  '-1,0': 'W',
  '1,-1': 'NE',
  '1,1': 'SE',
  '-1,1': 'SW',
  '-1,-1': 'NW',
})

interface HeapItem {
  x: number
  z: number
  f: number
  h: number
}

function heapLess(a: HeapItem, b: HeapItem): boolean {
  if (a.f !== b.f) return a.f < b.f
  if (a.h !== b.h) return a.h < b.h
  if (a.z !== b.z) return a.z < b.z
  return a.x < b.x
}

class MinHeap {
  items: HeapItem[] = []

  push(item: HeapItem): void {
    const items = this.items
    items.push(item)
    let i = items.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!heapLess(items[i], items[p])) break
      ;[items[i], items[p]] = [items[p], items[i]]
      i = p
    }
  }

  pop(): HeapItem | null {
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
        if (l < items.length && heapLess(items[l], items[m])) m = l
        if (r < items.length && heapLess(items[r], items[m])) m = r
        if (m === i) break
        ;[items[i], items[m]] = [items[m], items[i]]
        i = m
      }
    }
    return top
  }

  get size(): number {
    return this.items.length
  }
}

function tileKey(x: number, z: number): string {
  return `${x},${z}`
}

function octileHeuristic(x: number, z: number, goal: Tile): number {
  const dx = Math.abs(x - goal.x)
  const dz = Math.abs(z - goal.z)
  return ORTH_COST * Math.max(dx, dz) + (DIAG_COST - ORTH_COST) * Math.min(dx, dz)
}

function tileBoundsError(tile: Tile): NavErrorCode | null {
  if (
    !tile || !Number.isSafeInteger(tile.x) || !Number.isSafeInteger(tile.z)
  ) {
    return 'INVALID_TILE'
  }
  if (
    tile.x < NAV_MIN_TILE || tile.x > NAV_MAX_TILE ||
    tile.z < NAV_MIN_TILE || tile.z > NAV_MAX_TILE
  ) {
    return 'OUT_OF_BOUNDS'
  }
  return null
}

function positiveInt(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0
    ? value
    : fallback
}

function compressRuns(path: readonly Tile[]): RouteRun[] {
  const runs: RouteRun[] = []
  for (let i = 1; i < path.length; i++) {
    const dx = path[i].x - path[i - 1].x
    const dz = path[i].z - path[i - 1].z
    const dir = DELTA_DIR[tileKey(dx, dz)]
    if (!dir) throw new Error('unexpected nav step')
    const last = runs[runs.length - 1]
    if (last && last.dir === dir) last.count += 1
    else runs.push({ dir, count: 1 })
  }
  return runs
}

export function findNavPath(
  query: NavQuery,
  start: Tile,
  goal: Tile,
  options: NavPathOptions = {},
): NavPathResult {
  const startError = tileBoundsError(start)
  if (startError) return { ok: false, error: startError, expanded: 0 }
  const goalError = tileBoundsError(goal)
  if (goalError) return { ok: false, error: goalError, expanded: 0 }
  const startState = query.cellState(start.x, start.z)
  if (startState === 'unloaded') {
    return { ok: false, error: 'UNLOADED_CHUNK', expanded: 0, at: { x: start.x, z: start.z } }
  }
  if (startState === 'blocked') {
    return { ok: false, error: 'BLOCKED_PATH', expanded: 0, at: { x: start.x, z: start.z } }
  }
  const goalState = query.cellState(goal.x, goal.z)
  if (goalState === 'unloaded') {
    return { ok: false, error: 'UNLOADED_CHUNK', expanded: 0, at: { x: goal.x, z: goal.z } }
  }
  if (goalState === 'blocked') {
    return { ok: false, error: 'BLOCKED_PATH', expanded: 0, at: { x: goal.x, z: goal.z } }
  }

  const maxExpanded = Math.min(
    positiveInt(options.maxExpandedNodes, NAV_MAX_EXPANDED_NODES),
    NAV_MAX_EXPANDED_NODES,
  )
  const maxSteps = positiveInt(options.maxSteps, NAV_DEFAULT_MAX_STEPS)
  const maxSegments = positiveInt(options.maxSegments, NAV_MAX_ROUTE_SEGMENTS)

  if (start.x === goal.x && start.z === goal.z) {
    return {
      ok: true,
      path: [{ x: start.x, z: start.z }],
      route: [],
      steps: 0,
      cost: 0,
      expanded: 0,
    }
  }

  const open = new MinHeap()
  const gScore = new Map<string, number>()
  const parent = new Map<string, { fx: number; fz: number; dir: Direction }>()
  const startH = octileHeuristic(start.x, start.z, goal)
  gScore.set(tileKey(start.x, start.z), 0)
  open.push({ x: start.x, z: start.z, f: startH, h: startH })
  let expanded = 0

  while (open.size) {
    const item = open.pop() as HeapItem
    const key = tileKey(item.x, item.z)
    const gNow = gScore.get(key)
    if (gNow === undefined || item.f !== gNow + item.h) continue
    if (item.x === goal.x && item.z === goal.z) {
      const reversed: Tile[] = []
      let cx = goal.x
      let cz = goal.z
      let steps = 0
      for (;;) {
        reversed.push({ x: cx, z: cz })
        if (cx === start.x && cz === start.z) break
        const step = parent.get(tileKey(cx, cz))
        if (!step) return { ok: false, error: 'BLOCKED_PATH', expanded }
        steps += 1
        if (steps > maxSteps) {
          return { ok: false, error: 'ROUTE_TOO_LONG', expanded, at: { x: goal.x, z: goal.z } }
        }
        cx = step.fx
        cz = step.fz
      }
      const path = reversed.reverse()
      const route = compressRuns(path)
      if (route.length > maxSegments) {
        return { ok: false, error: 'ROUTE_TOO_LONG', expanded, at: { x: goal.x, z: goal.z } }
      }
      return {
        ok: true,
        path,
        route,
        steps: path.length - 1,
        cost: gNow,
        expanded,
      }
    }
    if (expanded >= maxExpanded) {
      return { ok: false, error: 'BUDGET_EXHAUSTED', expanded }
    }
    expanded += 1
    for (const [dir, dx, dz] of DIR_DELTAS) {
      const nx = item.x + dx
      const nz = item.z + dz
      if (
        nx < NAV_MIN_TILE || nx > NAV_MAX_TILE ||
        nz < NAV_MIN_TILE || nz > NAV_MAX_TILE
      ) {
        continue
      }
      const nextState = query.cellState(nx, nz)
      // Unloaded cells are never silently treated as ocean or land; they block.
      if (nextState !== 'walkable') continue
      if (dx !== 0 && dz !== 0) {
        if (
          query.cellState(item.x + dx, item.z) !== 'walkable' ||
          query.cellState(item.x, item.z + dz) !== 'walkable'
        ) {
          continue
        }
      }
      let extra = 0
      if (query.extraCost) {
        extra = query.extraCost(nx, nz)
        if (!Number.isSafeInteger(extra) || extra < 0) {
          return { ok: false, error: 'INVALID_COST', expanded, at: { x: nx, z: nz } }
        }
      }
      const base = dx !== 0 && dz !== 0 ? DIAG_COST : ORTH_COST
      const nextG = gNow + base + extra
      if (!Number.isSafeInteger(nextG)) {
        return { ok: false, error: 'INVALID_COST', expanded, at: { x: nx, z: nz } }
      }
      const nextKey = tileKey(nx, nz)
      const old = gScore.get(nextKey)
      if (old === undefined || nextG < old) {
        gScore.set(nextKey, nextG)
        parent.set(nextKey, { fx: item.x, fz: item.z, dir })
        const nextH = octileHeuristic(nx, nz, goal)
        open.push({ x: nx, z: nz, f: nextG + nextH, h: nextH })
      }
    }
  }
  return { ok: false, error: 'BLOCKED_PATH', expanded }
}

export class SparseNavGrid implements NavQuery {
  cells: Map<string, NavCellState> = new Map()
  costOverrides: Map<string, number> = new Map()
  defaultState: NavCellState

  constructor(defaultState: NavCellState = 'walkable') {
    this.defaultState = defaultState
  }

  setState(tile: Tile, state: NavCellState): this {
    const key = tileKey(tile.x, tile.z)
    if (state === this.defaultState) this.cells.delete(key)
    else this.cells.set(key, state)
    return this
  }

  setBlocked(tile: Tile): this {
    return this.setState(tile, 'blocked')
  }

  setUnloaded(tile: Tile): this {
    return this.setState(tile, 'unloaded')
  }

  clear(tile: Tile): this {
    this.cells.delete(tileKey(tile.x, tile.z))
    return this
  }

  setExtraCost(tile: Tile, cost: number): this {
    if (!Number.isSafeInteger(cost) || cost < 0) {
      throw new Error('INVALID_COST')
    }
    const key = tileKey(tile.x, tile.z)
    if (cost === 0) this.costOverrides.delete(key)
    else this.costOverrides.set(key, cost)
    return this
  }

  cellState(x: number, z: number): NavCellState {
    return this.cells.get(tileKey(x, z)) ?? this.defaultState
  }

  extraCost(x: number, z: number): number {
    return this.costOverrides.get(tileKey(x, z)) ?? 0
  }
}
