// P06 deterministic movement/reach constants shared by client prediction and
// the test mirror of contracts/legacy-world/src/v2/motion.rs. Durable anchors are integer tiles;
// rendered positions use integer hundredths of a tile.
export const R = 72
export const MAX_ROUTE_STEPS = 64
export const ORTH_COST = 100
export const DIAG_COST = 142
export const WATER_MULTIPLIER = 2
export const BRIDGE_MULTIPLIER = 1
export const MAX_HEIGHT_DELTA = 4
export const REACH_UNITS = 222
export const REACH_SQ = 222 * 222
export const MAX_ACTION_POINTS = 3200
export const ACTION_COST = 100
export const REST_REFILL = 1600
export const STEWARD_TICK_MS = 250
export const STEWARD_REFILL_PER_TICK = 100
export const STEWARD_BURST = 800
export const SPAWN_X = 0
export const SPAWN_Z = 8

export interface Tile {
  x: number
  z: number
}

export type Direction = 'N' | 'E' | 'S' | 'W' | 'NE' | 'SE' | 'SW' | 'NW'

export const SPAWN_TILE: Readonly<Tile> = Object.freeze({ x: SPAWN_X, z: SPAWN_Z })

// Fixed direction order: N, E, S, W, NE, SE, SW, NW. +x east, +z south.
export const DIRECTIONS: readonly Direction[] = ['N', 'E', 'S', 'W', 'NE', 'SE', 'SW', 'NW']
export const DIRECTION_INDEX: Readonly<Record<Direction, number>> = Object.freeze(
  Object.fromEntries(DIRECTIONS.map((name, index) => [name, index])) as Record<Direction, number>,
)
export const DIRECTION_DELTA: Readonly<Record<Direction, readonly [number, number]>> = Object.freeze({
  N: [0, -1],
  E: [1, 0],
  S: [0, 1],
  W: [-1, 0],
  NE: [1, -1],
  SE: [1, 1],
  SW: [-1, 1],
  NW: [-1, -1],
})
export const DIAGONALS: ReadonlySet<string> = new Set(['NE', 'SE', 'SW', 'NW'])

export class MotionError extends Error {
  code: string

  constructor(code: string, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'MotionError'
    this.code = code
  }
}

export function assertInteger(value: unknown, code = 'BAD_ARGS'): void {
  if (!Number.isSafeInteger(value)) throw new MotionError(code)
}

export function inBounds(tile: Tile): boolean {
  return (
    Number.isInteger(tile.x) &&
    Number.isInteger(tile.z) &&
    tile.x >= -R &&
    tile.x <= R &&
    tile.z >= -R &&
    tile.z <= R
  )
}

export function tileKey(tile: Tile): string {
  return `${tile.x},${tile.z}`
}
