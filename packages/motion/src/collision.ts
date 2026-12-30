// Phase 02 fixed-point spatial collision, reach and placement helpers.
// Positions are integer hundredths of a tile in [-1048576, 1048575] with
// floor division to tiles so negative coordinates never drift. Durable
// authority remains Rust; this module is deterministic validation scaffolding.
import { MotionError } from './constants.ts'
import type { Tile } from './constants.ts'

export const POSITION_SCALE = 100
export const POSITION_MIN = -1048576
export const POSITION_MAX = 1048575
export const PLAYER_RADIUS = 35
export const PLAYER_HEIGHT = 170
export const WATER_LEVEL = 0
export const HEIGHT_UNITS_PER_TILE = 8
// Fixed rational tan(35deg) bound: |dh|/8 <= 70/100 -> |dh| <= 5.6 units.
export const SLOPE_LIMIT_NUMERATOR = 70
export const SLOPE_LIMIT_DENOMINATOR = 100
export const DEEP_WATER_DEPTH = 16
export const MAX_ROUTE_SEGMENTS = 32
export const MAX_SEGMENT_DISTANCE = 1600
export const MAX_SEGMENT_DISTANCE_SQ = MAX_SEGMENT_DISTANCE * MAX_SEGMENT_DISTANCE
export const GATHER_INTERACT_REACH = 220
export const BUILD_REACH = 300
export const GATHER_INTERACT_REACH_SQ = GATHER_INTERACT_REACH * GATHER_INTERACT_REACH
export const BUILD_REACH_SQ = BUILD_REACH * BUILD_REACH
export const SWEPT_SAMPLE_STEP = 25
export const TREE_HALF_EXTENT = 30
export const ROCK_HALF_EXTENT = 40

export interface QuantizedPosition {
  x: number
  z: number
}
export interface Bounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}
export const WORLD_BOUNDS: Readonly<Bounds> = Object.freeze({
  minX: POSITION_MIN,
  maxX: POSITION_MAX,
  minZ: POSITION_MIN,
  maxZ: POSITION_MAX,
})
export type ObstacleKind = 'tree' | 'rock' | 'building' | 'entity' | 'wall' | 'solid'
export interface ObstacleFootprint {
  id?: string
  kind: ObstacleKind
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  height?: number
  blocksMovement?: boolean
}
export interface CollisionQuery {
  heightAt(x: number, z: number): number
  isBlocked?(tile: Tile): boolean
  overrideAt?(tile: Tile): string | null | undefined
  obstacles?(): readonly ObstacleFootprint[]
}
export interface QuantizedSegment {
  dx: number
  dz: number
}
export interface BoundedRoute {
  anchor: QuantizedPosition
  segments: readonly QuantizedSegment[]
}
export interface BoundedRouteValidation {
  end: QuantizedPosition
  segmentCount: number
  movementCost: number
}
export interface SweptMoveOptions {
  bounds?: Bounds
  ignoreObstacles?: boolean
}
export interface BuildPlacementOptions {
  bounds?: Bounds
  protectedBounds?: Bounds
}
export interface TeleportOptions {
  bounds?: Bounds
}
export interface RespawnOptions {
  bounds?: Bounds
  protectedBounds?: Bounds
}
export type TeleportReason = 'spawn' | 'home' | 'portal' | 'respawn' | 'death'
export const AUTHORIZED_TELEPORT_REASONS: ReadonlySet<string> = new Set([
  'spawn', 'home', 'portal', 'respawn', 'death',
])

export function floorDiv(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || b === 0) {
    throw new MotionError('BAD_ARGS')
  }
  const q = (a - (a % b)) / b
  if (a % b !== 0 && (a < 0) !== (b < 0)) return q - 1
  return q
}

export function assertQuantizedPosition(
  pos: QuantizedPosition,
  bounds: Bounds = WORLD_BOUNDS,
): QuantizedPosition {
  if (
    !pos || !Number.isSafeInteger(pos.x) || !Number.isSafeInteger(pos.z)
  ) {
    throw new MotionError('INVALID_POSITION')
  }
  if (
    pos.x < bounds.minX || pos.x > bounds.maxX ||
    pos.z < bounds.minZ || pos.z > bounds.maxZ
  ) {
    throw new MotionError('OUT_OF_BOUNDS')
  }
  return { x: pos.x, z: pos.z }
}

export function tileToPosition(tile: Tile): QuantizedPosition {
  if (!tile || !Number.isSafeInteger(tile.x) || !Number.isSafeInteger(tile.z)) {
    throw new MotionError('INVALID_POSITION')
  }
  const pos = { x: tile.x * POSITION_SCALE, z: tile.z * POSITION_SCALE }
  return assertQuantizedPosition(pos)
}

export function positionToTile(pos: QuantizedPosition): Tile {
  if (!pos || !Number.isSafeInteger(pos.x) || !Number.isSafeInteger(pos.z)) {
    throw new MotionError('INVALID_POSITION')
  }
  return {
    x: floorDiv(pos.x, POSITION_SCALE),
    z: floorDiv(pos.z, POSITION_SCALE),
  }
}

export function assertHeightUnit(height: number): number {
  if (!Number.isSafeInteger(height)) throw new MotionError('INVALID_HEIGHT')
  return height
}

export function isWaterHeight(height: number): boolean {
  return assertHeightUnit(height) <= WATER_LEVEL
}

export function waterDepth(height: number): number {
  const h = assertHeightUnit(height)
  return h < WATER_LEVEL ? WATER_LEVEL - h : 0
}

export function isDeepWaterHeight(height: number): boolean {
  return waterDepth(height) > DEEP_WATER_DEPTH
}

export function slopeAllowed(fromHeight: number, toHeight: number): boolean {
  const a = assertHeightUnit(fromHeight)
  const b = assertHeightUnit(toHeight)
  if (a <= WATER_LEVEL || b <= WATER_LEVEL) return true
  return (
    Math.abs(b - a) * SLOPE_LIMIT_DENOMINATOR <=
    HEIGHT_UNITS_PER_TILE * SLOPE_LIMIT_NUMERATOR
  )
}

export function squaredDistance(
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  for (const value of [ax, az, bx, bz]) {
    if (!Number.isSafeInteger(value)) throw new MotionError('INVALID_POSITION')
  }
  const dx = ax - bx
  const dz = az - bz
  if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dz)) {
    throw new MotionError('DISTANCE_OVERFLOW')
  }
  const sx = dx * dx
  const sz = dz * dz
  const total = sx + sz
  if (
    !Number.isSafeInteger(sx) || !Number.isSafeInteger(sz) ||
    !Number.isSafeInteger(total)
  ) {
    throw new MotionError('DISTANCE_OVERFLOW')
  }
  return total
}

export function positionDistanceSq(a: QuantizedPosition, b: QuantizedPosition): number {
  return squaredDistance(a.x, a.z, b.x, b.z)
}

function assertFootprint(fp: ObstacleFootprint): void {
  if (!fp || typeof fp !== 'object') throw new MotionError('INVALID_FOOTPRINT')
  for (const value of [fp.minX, fp.maxX, fp.minZ, fp.maxZ]) {
    if (!Number.isSafeInteger(value)) throw new MotionError('INVALID_FOOTPRINT')
    if (value < POSITION_MIN || value > POSITION_MAX) {
      throw new MotionError('OUT_OF_BOUNDS')
    }
  }
  if (fp.minX > fp.maxX || fp.minZ > fp.maxZ) {
    throw new MotionError('INVALID_FOOTPRINT')
  }
  if (fp.height !== undefined) {
    if (!Number.isSafeInteger(fp.height) || fp.height < 0) {
      throw new MotionError('INVALID_FOOTPRINT')
    }
  }
}

export function footprintAt(
  tile: Tile,
  kind: ObstacleKind,
  halfWidth = 50,
  halfDepth = 50,
  id?: string,
): ObstacleFootprint {
  if (
    !tile || !Number.isSafeInteger(tile.x) || !Number.isSafeInteger(tile.z) ||
    !Number.isSafeInteger(halfWidth) || !Number.isSafeInteger(halfDepth) ||
    halfWidth < 0 || halfDepth < 0
  ) {
    throw new MotionError('INVALID_FOOTPRINT')
  }
  const cx = tile.x * POSITION_SCALE
  const cz = tile.z * POSITION_SCALE
  const fp: ObstacleFootprint = {
    kind,
    minX: cx - halfWidth,
    maxX: cx + halfWidth,
    minZ: cz - halfDepth,
    maxZ: cz + halfDepth,
  }
  if (id !== undefined) fp.id = id
  assertFootprint(fp)
  return fp
}

export function treeFootprint(tile: Tile): ObstacleFootprint {
  return footprintAt(tile, 'tree', TREE_HALF_EXTENT, TREE_HALF_EXTENT)
}

export function rockFootprint(tile: Tile): ObstacleFootprint {
  return footprintAt(tile, 'rock', ROCK_HALF_EXTENT, ROCK_HALF_EXTENT)
}

export function footprintBlocksMovement(fp: ObstacleFootprint): boolean {
  return fp.blocksMovement !== false
}

export function circleIntersectsFootprint(
  cx: number,
  cz: number,
  radius: number,
  fp: ObstacleFootprint,
): boolean {
  if (
    !Number.isSafeInteger(cx) || !Number.isSafeInteger(cz) ||
    !Number.isSafeInteger(radius) || radius < 0
  ) {
    throw new MotionError('INVALID_POSITION')
  }
  assertFootprint(fp)
  const nx = cx < fp.minX ? fp.minX : cx > fp.maxX ? fp.maxX : cx
  const nz = cz < fp.minZ ? fp.minZ : cz > fp.maxZ ? fp.maxZ : cz
  const dSq = squaredDistance(cx, cz, nx, nz)
  const rSq = radius * radius
  if (!Number.isSafeInteger(rSq)) throw new MotionError('DISTANCE_OVERFLOW')
  return dSq <= rSq
}

export function distanceSqPointToFootprint(
  pos: QuantizedPosition,
  fp: ObstacleFootprint,
): number {
  if (!pos || !Number.isSafeInteger(pos.x) || !Number.isSafeInteger(pos.z)) {
    throw new MotionError('INVALID_POSITION')
  }
  assertFootprint(fp)
  const nx = pos.x < fp.minX ? fp.minX : pos.x > fp.maxX ? fp.maxX : pos.x
  const nz = pos.z < fp.minZ ? fp.minZ : pos.z > fp.maxZ ? fp.maxZ : pos.z
  return squaredDistance(pos.x, pos.z, nx, nz)
}

export type ReachTarget = QuantizedPosition | ObstacleFootprint

function isFootprint(target: ReachTarget): target is ObstacleFootprint {
  return 'minX' in target
}

export function distanceSqToTarget(pos: QuantizedPosition, target: ReachTarget): number {
  return isFootprint(target)
    ? distanceSqPointToFootprint(pos, target)
    : positionDistanceSq(pos, target)
}

export function checkGatherReach(pos: QuantizedPosition, target: ReachTarget): void {
  if (distanceSqToTarget(pos, target) > GATHER_INTERACT_REACH_SQ) {
    throw new MotionError('OUT_OF_REACH')
  }
}

export function checkBuildReach(pos: QuantizedPosition, footprint: ObstacleFootprint): void {
  if (distanceSqPointToFootprint(pos, footprint) > BUILD_REACH_SQ) {
    throw new MotionError('OUT_OF_REACH')
  }
}

export function checkPlayerFootprintClear(
  pos: QuantizedPosition,
  footprint: ObstacleFootprint,
): void {
  if (circleIntersectsFootprint(pos.x, pos.z, PLAYER_RADIUS, footprint)) {
    throw new MotionError('PLAYER_OVERLAP')
  }
}

export function footprintsOverlap(a: ObstacleFootprint, b: ObstacleFootprint): boolean {
  assertFootprint(a)
  assertFootprint(b)
  return (
    a.minX <= b.maxX && a.maxX >= b.minX &&
    a.minZ <= b.maxZ && a.maxZ >= b.minZ
  )
}

export function pointInBounds(pos: QuantizedPosition, bounds: Bounds): boolean {
  return (
    Number.isSafeInteger(pos.x) && Number.isSafeInteger(pos.z) &&
    pos.x >= bounds.minX && pos.x <= bounds.maxX &&
    pos.z >= bounds.minZ && pos.z <= bounds.maxZ
  )
}

export function assertNotProtected(
  footprint: ObstacleFootprint,
  bounds: Bounds,
): void {
  assertFootprint(footprint)
  const protectedFp: ObstacleFootprint = {
    kind: 'solid',
    minX: bounds.minX,
    maxX: bounds.maxX,
    minZ: bounds.minZ,
    maxZ: bounds.maxZ,
  }
  if (footprintsOverlap(footprint, protectedFp)) {
    throw new MotionError('PROTECTED_BOUNDS')
  }
}

function isTraverseOverride(kind: string | null | undefined): boolean {
  return kind === 'bridge' || kind === 'ramp'
}

function tileBlocked(world: CollisionQuery, tile: Tile): boolean {
  return world.isBlocked?.(tile) === true
}

function checkTileTransition(world: CollisionQuery, from: Tile, to: Tile): void {
  if (tileBlocked(world, to)) throw new MotionError('BLOCKED_TILE')
  const dx = to.x - from.x
  const dz = to.z - from.z
  if (dx === 0 && dz === 0) return
  if (dx !== 0 && dz !== 0) {
    const sideX = { x: from.x + dx, z: from.z }
    const sideZ = { x: from.x, z: from.z + dz }
    if (tileBlocked(world, sideX) || tileBlocked(world, sideZ)) {
      throw new MotionError('DIAGONAL_CORNER_CUT')
    }
  }
  if (
    isTraverseOverride(world.overrideAt?.(from)) ||
    isTraverseOverride(world.overrideAt?.(to))
  ) {
    return
  }
  const fromH = assertHeightUnit(world.heightAt(from.x, from.z))
  const toH = assertHeightUnit(world.heightAt(to.x, to.z))
  if (fromH > WATER_LEVEL && toH > WATER_LEVEL && !slopeAllowed(fromH, toH)) {
    throw new MotionError('HEIGHT_TOO_STEEP')
  }
}

function checkObstacleAt(
  world: CollisionQuery,
  pos: QuantizedPosition,
  ignoreObstacles: boolean,
): void {
  if (ignoreObstacles || !world.obstacles) return
  for (const fp of world.obstacles()) {
    if (!footprintBlocksMovement(fp)) continue
    if (circleIntersectsFootprint(pos.x, pos.z, PLAYER_RADIUS, fp)) {
      throw new MotionError('BLOCKED_OBSTACLE')
    }
  }
}

export function octileCostHundredths(dx: number, dz: number): number {
  if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dz)) {
    throw new MotionError('INVALID_POSITION')
  }
  const ax = Math.abs(dx)
  const az = Math.abs(dz)
  const high = Math.max(ax, az)
  const low = Math.min(ax, az)
  return (high - low) + floorDiv(142 * low, 100)
}

export function validateSweptSegment(
  world: CollisionQuery,
  from: QuantizedPosition,
  to: QuantizedPosition,
  options: SweptMoveOptions = {},
): { end: QuantizedPosition; movementCost: number; samples: number } {
  const bounds = options.bounds ?? WORLD_BOUNDS
  const a = assertQuantizedPosition(from, bounds)
  const b = assertQuantizedPosition(to, bounds)
  return validateSweptResolved(
    world,
    a,
    b,
    bounds,
    options.ignoreObstacles === true,
  )
}

function validateSweptResolved(
  world: CollisionQuery,
  a: QuantizedPosition,
  b: QuantizedPosition,
  bounds: Bounds,
  ignoreObstacles: boolean,
): { end: QuantizedPosition; movementCost: number; samples: number } {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const distSq = positionDistanceSq(a, b)
  if (distSq > MAX_SEGMENT_DISTANCE_SQ) throw new MotionError('ROUTE_TOO_LONG')
  const maxDelta = Math.max(Math.abs(dx), Math.abs(dz))
  const samples = maxDelta === 0
    ? 1
    : floorDiv(maxDelta + SWEPT_SAMPLE_STEP - 1, SWEPT_SAMPLE_STEP)
  let prevTile = positionToTile(a)
  for (let i = 0; i <= samples; i++) {
    const point = i === 0
      ? a
      : i === samples
        ? b
        : {
            x: a.x + floorDiv(dx * i, samples),
            z: a.z + floorDiv(dz * i, samples),
          }
    assertQuantizedPosition(point, bounds)
    const tile = positionToTile(point)
    if (i === 0) {
      if (tileBlocked(world, tile)) throw new MotionError('BLOCKED_TILE')
    } else if (tile.x !== prevTile.x || tile.z !== prevTile.z) {
      checkTileTransition(world, prevTile, tile)
    }
    checkObstacleAt(world, point, ignoreObstacles)
    prevTile = tile
  }
  return {
    end: b,
    movementCost: octileCostHundredths(dx, dz),
    samples,
  }
}

export function validateBoundedRoute(
  world: CollisionQuery,
  route: BoundedRoute,
  options: SweptMoveOptions = {},
): BoundedRouteValidation {
  if (!route || !Array.isArray(route.segments)) {
    throw new MotionError('INVALID_ROUTE_ENCODING')
  }
  const bounds = options.bounds ?? WORLD_BOUNDS
  let cursor = assertQuantizedPosition(route.anchor, bounds)
  if (route.segments.length > MAX_ROUTE_SEGMENTS) {
    throw new MotionError('TOO_MANY_SEGMENTS')
  }
  let movementCost = 0
  for (const segment of route.segments) {
    if (
      !segment || !Number.isSafeInteger(segment.dx) || !Number.isSafeInteger(segment.dz)
    ) {
      throw new MotionError('INVALID_ROUTE_ENCODING')
    }
    if (segment.dx === 0 && segment.dz === 0) {
      throw new MotionError('INVALID_ROUTE_ENCODING')
    }
    const next = {
      x: cursor.x + segment.dx,
      z: cursor.z + segment.dz,
    }
    assertQuantizedPosition(next, bounds)
    const step = validateSweptResolved(
      world,
      cursor,
      next,
      bounds,
      options.ignoreObstacles === true,
    )
    movementCost += step.movementCost
    cursor = next
  }
  return {
    end: cursor,
    segmentCount: route.segments.length,
    movementCost,
  }
}

export function validateBuildPlacement(
  world: CollisionQuery,
  anchor: QuantizedPosition,
  footprint: ObstacleFootprint,
  options: BuildPlacementOptions = {},
): { tiles: Tile[] } {
  const bounds = options.bounds ?? WORLD_BOUNDS
  const pos = assertQuantizedPosition(anchor, bounds)
  assertFootprint(footprint)
  if (options.protectedBounds) {
    assertNotProtected(footprint, options.protectedBounds)
  }
  checkBuildReach(pos, footprint)
  checkPlayerFootprintClear(pos, footprint)
  if (world.obstacles) {
    for (const fp of world.obstacles()) {
      if (footprintBlocksMovement(fp) && footprintsOverlap(footprint, fp)) {
        throw new MotionError('BLOCKED_OBSTACLE')
      }
    }
  }
  const minTile = positionToTile({ x: footprint.minX, z: footprint.minZ })
  const maxTile = positionToTile({ x: footprint.maxX, z: footprint.maxZ })
  const tiles: Tile[] = []
  const heights = new Map<string, number>()
  for (let z = minTile.z; z <= maxTile.z; z++) {
    for (let x = minTile.x; x <= maxTile.x; x++) {
      const tile = { x, z }
      if (tileBlocked(world, tile)) throw new MotionError('BLOCKED_TILE')
      const h = assertHeightUnit(world.heightAt(x, z))
      if (isDeepWaterHeight(h)) throw new MotionError('DEEP_WATER')
      heights.set(`${x},${z}`, h)
      tiles.push(tile)
    }
  }
  for (const tile of tiles) {
    const h = heights.get(`${tile.x},${tile.z}`) as number
    for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
      const neighbor = heights.get(`${tile.x + dx},${tile.z + dz}`)
      if (neighbor !== undefined && !slopeAllowed(h, neighbor)) {
        throw new MotionError('HEIGHT_TOO_STEEP')
      }
    }
  }
  return { tiles }
}

export function isSafeStandingPosition(
  world: CollisionQuery,
  pos: QuantizedPosition,
  bounds: Bounds = WORLD_BOUNDS,
): boolean {
  if (!pos || !pointInBounds(pos, bounds)) return false
  const tile = positionToTile(pos)
  if (tileBlocked(world, tile)) return false
  const height = world.heightAt(tile.x, tile.z)
  if (!Number.isSafeInteger(height)) return false
  if (isDeepWaterHeight(height)) return false
  if (world.obstacles) {
    for (const fp of world.obstacles()) {
      if (
        footprintBlocksMovement(fp) &&
        circleIntersectsFootprint(pos.x, pos.z, PLAYER_RADIUS, fp)
      ) {
        return false
      }
    }
  }
  return true
}

export function validateTeleport(
  world: CollisionQuery,
  destination: QuantizedPosition,
  reason: TeleportReason,
  options: TeleportOptions = {},
): Tile {
  if (!AUTHORIZED_TELEPORT_REASONS.has(reason)) {
    throw new MotionError('TELEPORT_NOT_ALLOWED')
  }
  const bounds = options.bounds ?? WORLD_BOUNDS
  const pos = assertQuantizedPosition(destination, bounds)
  if (!isSafeStandingPosition(world, pos, bounds)) {
    throw new MotionError('NO_SAFE_LANDING')
  }
  return positionToTile(pos)
}

export function validateRespawn(
  world: CollisionQuery,
  spawn: QuantizedPosition,
  options: RespawnOptions = {},
): Tile {
  const bounds = options.bounds ?? WORLD_BOUNDS
  const pos = assertQuantizedPosition(spawn, bounds)
  if (options.protectedBounds && !pointInBounds(pos, options.protectedBounds)) {
    throw new MotionError('OUT_OF_BOUNDS')
  }
  if (!isSafeStandingPosition(world, pos, bounds)) {
    throw new MotionError('NO_SAFE_LANDING')
  }
  return positionToTile(pos)
}
