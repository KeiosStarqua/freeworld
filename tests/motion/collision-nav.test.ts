// Phase 02 deterministic spatial helpers: fixed-point bounds/floor division,
// player capsule collision, slope/water/build/reach/teleport validation and
// bounded octile A* over a sparse query interface.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BUILD_REACH, DEEP_WATER_DEPTH, GATHER_INTERACT_REACH, MAX_ROUTE_SEGMENTS,
  MAX_SEGMENT_DISTANCE, NAV_DEFAULT_MAX_STEPS, NAV_MAX_EXPANDED_NODES,
  NAV_MAX_TILE, NAV_MIN_TILE, PLAYER_RADIUS, POSITION_MAX, POSITION_MIN,
  SparseNavGrid, WORLD_BOUNDS, assertNotProtected, checkBuildReach,
  checkGatherReach, circleIntersectsFootprint, findNavPath, floorDiv,
  footprintAt, isDeepWaterHeight, positionToTile, rockFootprint, slopeAllowed,
  squaredDistance, tileToPosition, treeFootprint, validateBoundedRoute,
  validateBuildPlacement, validateRespawn, validateSweptSegment,
  validateTeleport, waterDepth,
} from '../../packages/motion/src/index.ts'
import type {
  Bounds, CollisionQuery, ObstacleFootprint, TeleportReason,
} from '../../packages/motion/src/index.ts'

function expectCode(fn: () => unknown, code: string): void {
  assert.throws(fn, (err: unknown) => {
    return err instanceof Error && (err as { code?: string }).code === code
  }, `expected ${code}`)
}

function world(options: {
  heights?: Record<string, number>
  blocked?: string[]
  overrides?: Record<string, string>
  obstacles?: ObstacleFootprint[]
} = {}): CollisionQuery {
  return {
    heightAt(x, z) {
      return options.heights?.[`${x},${z}`] ?? 8
    },
    isBlocked(tile) {
      return options.blocked?.includes(`${tile.x},${tile.z}`) ?? false
    },
    overrideAt(tile) {
      return options.overrides?.[`${tile.x},${tile.z}`] ?? null
    },
    obstacles() {
      return options.obstacles ?? []
    },
  }
}

test('fixed-point bounds, negative floor division and overflow-safe distances', () => {
  assert.equal(POSITION_MIN, -1048576)
  assert.equal(POSITION_MAX, 1048575)
  assert.equal(POSITION_MAX - POSITION_MIN + 1, 2097152)
  assert.equal(floorDiv(-1, 100), -1)
  assert.equal(floorDiv(-100, 100), -1)
  assert.equal(floorDiv(-101, 100), -2)
  assert.equal(positionToTile({ x: -1, z: -100 }).x, -1)
  assert.equal(positionToTile({ x: -1, z: -100 }).z, -1)
  assert.deepEqual(positionToTile(tileToPosition({ x: -72, z: 8 })), { x: -72, z: 8 })
  assert.equal(NAV_MIN_TILE, floorDiv(POSITION_MIN, 100))
  assert.equal(NAV_MAX_TILE, floorDiv(POSITION_MAX, 100))
  assert.deepEqual(WORLD_BOUNDS, {
    minX: POSITION_MIN, maxX: POSITION_MAX, minZ: POSITION_MIN, maxZ: POSITION_MAX,
  })

  expectCode(() => tileToPosition({ x: 10486, z: 0 }), 'OUT_OF_BOUNDS')
  expectCode(() => tileToPosition({ x: -10487, z: 0 }), 'OUT_OF_BOUNDS')
  expectCode(() => validateSweptSegment(world(), { x: POSITION_MAX + 1, z: 0 }, { x: 0, z: 0 }), 'OUT_OF_BOUNDS')
  expectCode(() => validateSweptSegment(world(), { x: 0, z: 0 }, { x: 1.5, z: 0 }), 'INVALID_POSITION')
  expectCode(() => squaredDistance(-1e9, 0, 1e9, 0), 'DISTANCE_OVERFLOW')
  assert.equal(squaredDistance(0, 0, 3, 4), 25)
  assert.equal(
    squaredDistance(POSITION_MIN, POSITION_MIN, POSITION_MAX, POSITION_MAX) <= Number.MAX_SAFE_INTEGER,
    true,
  )
})

test('slope 35 degree fixed rational, water level consistency and bridge override', () => {
  assert.equal(slopeAllowed(8, 13), true) // 5 eighths = 0.625 tile rise <= 0.70
  assert.equal(slopeAllowed(8, 14), false) // 6 eighths > 35deg threshold
  assert.equal(slopeAllowed(4, 0), true) // water transitions swim
  assert.equal(waterDepth(0), 0)
  assert.equal(waterDepth(-8), 8)
  assert.equal(isDeepWaterHeight(-DEEP_WATER_DEPTH), false)
  assert.equal(isDeepWaterHeight(-DEEP_WATER_DEPTH - 1), true)

  const okWorld = world({ heights: { '0,0': 8, '1,0': 13 } })
  assert.doesNotThrow(() => validateSweptSegment(okWorld, { x: 0, z: 0 }, { x: 100, z: 0 }))
  const steepWorld = world({ heights: { '0,0': 8, '1,0': 14 } })
  expectCode(
    () => validateSweptSegment(steepWorld, { x: 0, z: 0 }, { x: 100, z: 0 }),
    'HEIGHT_TOO_STEEP',
  )
  const rampWorld = world({
    heights: { '0,0': 8, '1,0': 14 },
    overrides: { '1,0': 'ramp' },
  })
  assert.doesNotThrow(() => validateSweptSegment(rampWorld, { x: 0, z: 0 }, { x: 100, z: 0 }))
  const bridgeWorld = world({
    heights: { '0,0': 8, '1,0': -40 },
    overrides: { '1,0': 'bridge' },
  })
  assert.doesNotThrow(() => validateSweptSegment(bridgeWorld, { x: 0, z: 0 }, { x: 100, z: 0 }))
  const deepWorld = world({ heights: { '0,0': 8, '1,0': -40 } })
  assert.doesNotThrow(() => validateSweptSegment(deepWorld, { x: 0, z: 0 }, { x: 100, z: 0 }))
})

test('player capsule versus footprints, tile blockers and diagonal corners', () => {
  const rect: ObstacleFootprint = {
    kind: 'building', minX: 100, maxX: 200, minZ: -50, maxZ: 50,
  }
  assert.equal(circleIntersectsFootprint(65, 0, PLAYER_RADIUS, rect), true)
  assert.equal(circleIntersectsFootprint(64, 0, PLAYER_RADIUS, rect), false)
  assert.equal(circleIntersectsFootprint(150, 0, PLAYER_RADIUS, rect), true)

  const tree = treeFootprint({ x: 1, z: 0 })
  assert.equal(circleIntersectsFootprint(40, 0, PLAYER_RADIUS, tree), true)
  assert.equal(circleIntersectsFootprint(0, 0, PLAYER_RADIUS, tree), false)
  assert.equal(circleIntersectsFootprint(0, 70, PLAYER_RADIUS, tree), false)
  const rock = rockFootprint({ x: 1, z: 0 })
  assert.equal(rock.kind, 'rock')
  assert.equal(circleIntersectsFootprint(30, 0, PLAYER_RADIUS, rock), true)
  assert.equal(circleIntersectsFootprint(0, 0, PLAYER_RADIUS, rock), false)

  const withTree = world({ obstacles: [tree] })
  expectCode(
    () => validateSweptSegment(withTree, { x: 0, z: 0 }, { x: 200, z: 0 }),
    'BLOCKED_OBSTACLE',
  )
  assert.doesNotThrow(
    () => validateSweptSegment(withTree, { x: 0, z: 70 }, { x: 200, z: 70 }),
  )
  assert.doesNotThrow(
    () => validateSweptSegment(withTree, { x: 0, z: 0 }, { x: 200, z: 0 }, { ignoreObstacles: true }),
  )
  const tileBlocked = world({ blocked: ['1,0'] })
  expectCode(
    () => validateSweptSegment(tileBlocked, { x: 0, z: 0 }, { x: 100, z: 0 }),
    'BLOCKED_TILE',
  )
  expectCode(
    () => validateSweptSegment(tileBlocked, { x: 0, z: 0 }, { x: 100, z: 100 }),
    'DIAGONAL_CORNER_CUT',
  )
  const nonBlocking = world({ obstacles: [{ ...footprintAt({ x: 1, z: 0 }, 'entity'), blocksMovement: false }] })
  assert.doesNotThrow(
    () => validateSweptSegment(nonBlocking, { x: 0, z: 0 }, { x: 200, z: 0 }),
  )
})

test('bounded quantized route: 32 segments, 16 tiles each, swept validation', () => {
  const flat = world()
  const segments = Array.from({ length: MAX_ROUTE_SEGMENTS }, () => ({ dx: 100, dz: 0 }))
  const ok = validateBoundedRoute(flat, { anchor: { x: 0, z: 0 }, segments })
  assert.deepEqual(ok.end, { x: 3200, z: 0 })
  assert.equal(ok.segmentCount, 32)
  assert.equal(ok.movementCost, 3200)
  expectCode(
    () => validateBoundedRoute(flat, {
      anchor: { x: 0, z: 0 },
      segments: [...segments, { dx: 100, dz: 0 }],
    }),
    'TOO_MANY_SEGMENTS',
  )
  assert.equal(MAX_SEGMENT_DISTANCE, 1600)
  assert.equal(
    validateBoundedRoute(flat, {
      anchor: { x: 0, z: 0 }, segments: [{ dx: 1600, dz: 0 }],
    }).end.x,
    1600,
  )
  expectCode(
    () => validateBoundedRoute(flat, {
      anchor: { x: 0, z: 0 }, segments: [{ dx: 1601, dz: 0 }],
    }),
    'ROUTE_TOO_LONG',
  )
  expectCode(
    () => validateBoundedRoute(flat, {
      anchor: { x: 0, z: 0 }, segments: [{ dx: 1600, dz: 1600 }],
    }),
    'ROUTE_TOO_LONG',
  )
  const mixed = validateBoundedRoute(flat, {
    anchor: { x: 0, z: 0 },
    segments: [{ dx: 100, dz: 0 }, { dx: 100, dz: 100 }],
  })
  assert.deepEqual(mixed.end, { x: 200, z: 100 })
  assert.equal(mixed.movementCost, 242)
  expectCode(
    () => validateBoundedRoute(flat, { anchor: { x: 0, z: 0 }, segments: [{ dx: 0, dz: 0 }] }),
    'INVALID_ROUTE_ENCODING',
  )
  expectCode(
    () => validateBoundedRoute(flat, {
      anchor: { x: 0, z: 0 }, segments: [{ dx: 100.5, dz: 0 }],
    }),
    'INVALID_ROUTE_ENCODING',
  )
  const wallWorld = world({ blocked: ['1,0'] })
  expectCode(
    () => validateBoundedRoute(wallWorld, {
      anchor: { x: 0, z: 0 }, segments: [{ dx: 100, dz: 0 }],
    }),
    'BLOCKED_TILE',
  )
})

test('reach checks: gather/interact 2.2 tiles, build 3.0 tiles, no player overlap', () => {
  const anchor = { x: 0, z: 0 }
  assert.equal(GATHER_INTERACT_REACH, 220)
  assert.equal(BUILD_REACH, 300)

  assert.doesNotThrow(() => checkGatherReach(anchor, { x: 220, z: 0 }))
  expectCode(() => checkGatherReach(anchor, { x: 221, z: 0 }), 'OUT_OF_REACH')
  const setTarget = {
    kind: 'entity' as const, minX: 220, maxX: 260, minZ: -20, maxZ: 20,
  }
  assert.doesNotThrow(() => checkGatherReach(anchor, setTarget))
  expectCode(
    () => checkGatherReach(anchor, { ...setTarget, minX: 221, maxX: 261 }),
    'OUT_OF_REACH',
  )

  assert.doesNotThrow(() => checkBuildReach(anchor, {
    kind: 'building', minX: 300, maxX: 400, minZ: -50, maxZ: 50,
  }))
  expectCode(() => checkBuildReach(anchor, {
    kind: 'building', minX: 301, maxX: 401, minZ: -50, maxZ: 50,
  }), 'OUT_OF_REACH')
  assert.doesNotThrow(() => validateBuildPlacement(world(), anchor, {
    kind: 'building', minX: 100, maxX: 199, minZ: 0, maxZ: 99,
  }))
  expectCode(
    () => validateBuildPlacement(world(), anchor, {
      kind: 'building', minX: 30, maxX: 130, minZ: -50, maxZ: 50,
    }),
    'PLAYER_OVERLAP',
  )
})

test('build placement: protected bounds, deep water, footprint slope, obstacles', () => {
  const anchor = { x: 0, z: 0 }
  const fp: ObstacleFootprint = { kind: 'building', minX: 100, maxX: 199, minZ: 0, maxZ: 99 }
  const protectedBounds: Bounds = { minX: 150, maxX: 250, minZ: -50, maxZ: 50 }

  assert.deepEqual(
    validateBuildPlacement(world(), anchor, fp).tiles,
    [{ x: 1, z: 0 }],
  )
  expectCode(
    () => validateBuildPlacement(world(), anchor, fp, { protectedBounds }),
    'PROTECTED_BOUNDS',
  )
  assertNotProtected(fp, { minX: 200, maxX: 300, minZ: 0, maxZ: 100 })

  const protectedFp: ObstacleFootprint = { kind: 'solid', minX: 200, maxX: 300, minZ: 0, maxZ: 100 }
  expectCode(() => assertNotProtected(protectedFp, protectedBounds), 'PROTECTED_BOUNDS')

  expectCode(
    () => validateBuildPlacement(world({ heights: { '1,0': -20 } }), anchor, fp),
    'DEEP_WATER',
  )
  assert.doesNotThrow(
    () => validateBuildPlacement(world({ heights: { '1,0': -8 } }), anchor, fp),
  )
  expectCode(
    () => validateBuildPlacement(world({ blocked: ['1,0'] }), anchor, fp),
    'BLOCKED_TILE',
  )
  expectCode(
    () => validateBuildPlacement(world({ obstacles: [treeFootprint({ x: 1, z: 0 })] }), anchor, fp),
    'BLOCKED_OBSTACLE',
  )
  const wide: ObstacleFootprint = { kind: 'building', minX: 100, maxX: 250, minZ: 0, maxZ: 99 }
  expectCode(
    () => validateBuildPlacement(world({ heights: { '1,0': 8, '2,0': 14 } }), anchor, wide),
    'HEIGHT_TOO_STEEP',
  )
})

test('protected bounds, authorized teleport reasons and respawn landing', () => {
  const flat = world()
  assert.deepEqual(
    validateTeleport(flat, { x: 250, z: 250 }, 'home'),
    { x: 2, z: 2 },
  )
  assert.deepEqual(
    validateTeleport(flat, { x: 0, z: 700 }, 'portal'),
    { x: 0, z: 7 },
  )
  expectCode(
    () => validateTeleport(flat, { x: 250, z: 250 }, 'walk' as TeleportReason),
    'TELEPORT_NOT_ALLOWED',
  )
  expectCode(
    () => validateTeleport(world({ blocked: ['2,2'] }), { x: 250, z: 250 }, 'home'),
    'NO_SAFE_LANDING',
  )
  expectCode(
    () => validateTeleport(world({ heights: { '2,2': -40 } }), { x: 250, z: 250 }, 'respawn'),
    'NO_SAFE_LANDING',
  )
  expectCode(
    () => validateTeleport(flat, { x: 250, z: 250 }, 'home', {
      bounds: { minX: 0, maxX: 200, minZ: 0, maxZ: 200 },
    }),
    'OUT_OF_BOUNDS',
  )

  const protectedBounds: Bounds = { minX: -100, maxX: 100, minZ: 500, maxZ: 900 }
  assert.deepEqual(
    validateRespawn(flat, { x: 0, z: 700 }, { protectedBounds }),
    { x: 0, z: 7 },
  )
  assert.deepEqual(validateRespawn(flat, { x: 0, z: 700 }), { x: 0, z: 7 })
  expectCode(
    () => validateRespawn(flat, { x: 300, z: 700 }, { protectedBounds }),
    'OUT_OF_BOUNDS',
  )
  expectCode(
    () => validateRespawn(world({ obstacles: [treeFootprint({ x: 0, z: 7 })] }), { x: 0, z: 700 }),
    'NO_SAFE_LANDING',
  )
})

test('bounded octile A*: deterministic tie-break, diagonal cost, negative coordinates', () => {
  const grid = new SparseNavGrid()
  grid.setBlocked({ x: 1, z: 0 })
  const first = findNavPath(grid, { x: 0, z: 0 }, { x: 2, z: 0 })
  const second = findNavPath(grid, { x: 0, z: 0 }, { x: 2, z: 0 })
  assert.deepEqual(first, second)
  assert.equal(first.ok, true)
  if (!first.ok) return
  assert.deepEqual(first.path[0], { x: 0, z: 0 })
  assert.deepEqual(first.path[1], { x: 0, z: -1 })
  assert.deepEqual(first.path[first.path.length - 1], { x: 2, z: 0 })
  assert.equal(first.steps, 4)
  assert.equal(first.cost, 400)
  assert.ok(first.expanded <= NAV_MAX_EXPANDED_NODES)
  assert.ok(first.route.length >= 1)

  const diag = findNavPath(new SparseNavGrid(), { x: 0, z: 0 }, { x: 1, z: 1 })
  assert.equal(diag.ok, true)
  if (diag.ok) {
    assert.equal(diag.steps, 1)
    assert.equal(diag.cost, 142)
    assert.deepEqual(diag.route, [{ dir: 'SE', count: 1 }])
  }

  // Negative start/goal crossing the chunk boundary at x=0, z=0.
  const neg = findNavPath(grid, { x: -3, z: -2 }, { x: 2, z: 1 })
  assert.equal(neg.ok, true)
  if (neg.ok) {
    assert.deepEqual(neg.path[0], { x: -3, z: -2 })
    assert.deepEqual(neg.path[neg.path.length - 1], { x: 2, z: 1 })
    for (let i = 1; i < neg.path.length; i++) {
      assert.ok(Math.abs(neg.path[i].x - neg.path[i - 1].x) <= 1)
      assert.ok(Math.abs(neg.path[i].z - neg.path[i - 1].z) <= 1)
    }
  }
  const same = findNavPath(grid, { x: 4, z: -4 }, { x: 4, z: -4 })
  assert.equal(same.ok, true)
  if (same.ok) {
    assert.equal(same.steps, 0)
    assert.equal(same.cost, 0)
    assert.deepEqual(same.route, [])
  }
})

test('bounded octile A*: structured errors, unloaded chunks, budget and extra cost', () => {
  const grid = new SparseNavGrid()
  grid.setBlocked({ x: 1, z: 0 })
  // Diagonal corner cutting around the blocked tile is rejected.
  const corner = findNavPath(grid, { x: 0, z: 1 }, { x: 1, z: 0 })
  assert.equal(corner.ok, false)
  if (!corner.ok) assert.equal(corner.error, 'BLOCKED_PATH')

  const blockedStart = findNavPath(grid, { x: 1, z: 0 }, { x: 0, z: 0 })
  assert.equal(blockedStart.ok, false)
  if (!blockedStart.ok) assert.equal(blockedStart.error, 'BLOCKED_PATH')

  const blockedWorld = new SparseNavGrid('blocked')
  blockedWorld.setState({ x: 0, z: 0 }, 'walkable')
  blockedWorld.setState({ x: 2, z: 0 }, 'walkable')
  const noPath = findNavPath(blockedWorld, { x: 0, z: 0 }, { x: 2, z: 0 })
  assert.equal(noPath.ok, false)
  if (!noPath.ok) assert.equal(noPath.error, 'BLOCKED_PATH')

  // Unloaded chunks are never sampled as land.
  const unloaded = new SparseNavGrid('blocked')
  unloaded.setState({ x: 0, z: 0 }, 'walkable')
  unloaded.setState({ x: 2, z: 0 }, 'walkable')
  unloaded.setState({ x: 1, z: 0 }, 'unloaded')
  const gap = findNavPath(unloaded, { x: 0, z: 0 }, { x: 2, z: 0 })
  assert.equal(gap.ok, false)
  if (!gap.ok) assert.equal(gap.error, 'BLOCKED_PATH')
  const goalUnloaded = findNavPath(unloaded, { x: 0, z: 0 }, { x: 1, z: 0 })
  assert.equal(goalUnloaded.ok, false)
  if (!goalUnloaded.ok) assert.equal(goalUnloaded.error, 'UNLOADED_CHUNK')
  const startUnloaded = findNavPath(unloaded, { x: 1, z: 0 }, { x: 0, z: 0 })
  assert.equal(startUnloaded.ok, false)
  if (!startUnloaded.ok) assert.equal(startUnloaded.error, 'UNLOADED_CHUNK')

  const far = new SparseNavGrid()
  const budget = findNavPath(far, { x: 0, z: 0 }, { x: 40, z: 40 }, { maxExpandedNodes: 2 })
  assert.equal(budget.ok, false)
  if (!budget.ok) {
    assert.equal(budget.error, 'BUDGET_EXHAUSTED')
    assert.equal(budget.expanded, 2)
  }
  const tooSteps = findNavPath(far, { x: 0, z: 0 }, { x: 5, z: 0 }, { maxSteps: 2 })
  assert.equal(tooSteps.ok, false)
  if (!tooSteps.ok) assert.equal(tooSteps.error, 'ROUTE_TOO_LONG')
  const tooSegments = findNavPath(far, { x: 0, z: 0 }, { x: 2, z: 1 }, { maxSegments: 1 })
  assert.equal(tooSegments.ok, false)
  if (!tooSegments.ok) assert.equal(tooSegments.error, 'ROUTE_TOO_LONG')
  assert.equal(NAV_DEFAULT_MAX_STEPS, 256)

  // Optional obstacle cost steers the route around an expensive tile.
  const costed = new SparseNavGrid()
  costed.setExtraCost({ x: 1, z: 0 }, 500)
  const detour = findNavPath(costed, { x: 0, z: 0 }, { x: 2, z: 0 })
  assert.equal(detour.ok, true)
  if (detour.ok) {
    assert.equal(detour.cost, 284)
    assert.equal(detour.path.some((tile) => tile.x === 1 && tile.z === 0), false)
  }
  const forced = new SparseNavGrid('blocked')
  for (const x of [0, 1, 2]) forced.setState({ x, z: 0 }, 'walkable')
  forced.setExtraCost({ x: 1, z: 0 }, 50)
  const through = findNavPath(forced, { x: 0, z: 0 }, { x: 2, z: 0 })
  assert.equal(through.ok, true)
  if (through.ok) assert.equal(through.cost, 250)

  const invalidCost = findNavPath({
    cellState: () => 'walkable',
    extraCost: () => -1,
  }, { x: 0, z: 0 }, { x: 1, z: 0 })
  assert.equal(invalidCost.ok, false)
  if (!invalidCost.ok) assert.equal(invalidCost.error, 'INVALID_COST')

  const outOfBounds = findNavPath(far, { x: NAV_MAX_TILE + 1, z: 0 }, { x: 0, z: 0 })
  assert.equal(outOfBounds.ok, false)
  if (!outOfBounds.ok) assert.equal(outOfBounds.error, 'OUT_OF_BOUNDS')
  const invalidTile = findNavPath(far, { x: 0.5, z: 0 }, { x: 0, z: 0 })
  assert.equal(invalidTile.ok, false)
  if (!invalidTile.ok) assert.equal(invalidTile.error, 'INVALID_TILE')
})
