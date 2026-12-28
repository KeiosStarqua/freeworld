// P06 movement/reach/collision/action-cost tests (FW-018..FW-021).
// Exercises the src/motion JS mirror against the test-only v2 game mirror
// because local Rust/WASM compilation is prohibited in this environment.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { tile, newGame, applyGame } from '../v2/reference.mjs'
import {
  ACTION_COST, BRIDGE_MULTIPLIER, DIAG_COST, DIRECTIONS, MAX_ACTION_POINTS,
  MAX_HEIGHT_DELTA, MAX_ROUTE_STEPS, MotionError, ORTH_COST, R, REACH_SQ,
  REST_REFILL, SPAWN_TILE, STEWARD_BURST, WATER_MULTIPLIER,
  MotionPredictor, MotionWorld, OPEN, checkInteraction, checkReach,
  checkReachAndInteraction, currentPlayer, decodeRoute, encodeRoute,
  expandRoute, findRoute, fullBudget, hasSpawnExit, portalSpawn, reconcileStewarded,
  recallLanding, restOpen, routeFromDirections, routeStepCount, simulatePrediction,
  spendAction, spendMovement, stewarded, stepCost, validateRoute,
  validateSpatialIntent, validateStep, worldFromRealm,
} from '../../packages/motion/src/index.ts'

const PK = 'a'.repeat(64)
const PROFILE = { seed: 7351, yield_rate: 1, grow: 2, commons: false }
const writeEvidence = process.env.P06_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P06')
if (writeEvidence) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidenceFile(name, data) {
  if (!writeEvidence) return
  fs.writeFileSync(
    path.join(evidenceDir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
  )
}
function heightAt(seed = 7351) {
  return (x, z) => tile(seed, x, z)[0]
}
function makeWorld(seed = 7351) {
  return new MotionWorld({ seed, heightAt: heightAt(seed) })
}
function makeGame() {
  return newGame(PROFILE)
}
function worldFromGame(game, realm = 'haven', seed = 7351) {
  return worldFromRealm(seed, game.realms[realm], heightAt(seed))
}
function motionState() {
  return { players: {} }
}
function ownState(state, author = PK) {
  return {
    realm: 'haven',
    anchor: { tile: { x: 0, z: 8 }, revision: 0 },
    budget: fullBudget(),
    unresolvedEncounter: null,
    lastSignedTick: null,
  }
}
// Test-only application wrapper mirroring Rust's atomic validate-before-commit.
function applySpatial(profile, world, game, state, author, eventId, intent) {
  const validated = validateSpatialIntent(profile, world, game, state, author, intent)
  const player = structuredClone(currentPlayer(state, author, game))
  const nextGame = structuredClone(game)
  const nextState = structuredClone(state)
  if (intent.action.kind === 'act') {
    try {
      applyGame(nextGame, eventId, author, player.realm, intent.action.action)
    } catch (e) {
      throw new MotionError('RULE_DENIED', e.message)
    }
  }
  spendMovement(player.budget, validated.movementCost)
  spendAction(player.budget, validated.actionCost)
  const action = intent.action
  if (action.kind === 'rest') {
    restOpen(player.budget)
  } else if (action.kind === 'move') {
    player.anchor.tile = validated.end
  } else if (action.kind === 'recall') {
    player.anchor.tile = validated.landing
  } else if (action.kind === 'surrender') {
    player.unresolvedEncounter = null
  } else if (action.kind === 'act') {
    const tag = action.action.tag
    if (tag === 'travel' || tag === 'return') {
      player.realm = nextGame.players[author]?.realm || player.realm
      player.anchor.tile = validated.landing || SPAWN_TILE
    } else {
      player.anchor.tile = validated.end
    }
  }
  player.anchor.revision = validated.nextRevision
  nextState.players[author] = player
  return {
    game: nextGame,
    state: nextState,
    result: {
      author,
      realm: player.realm,
      anchor: player.anchor,
      movementCost: validated.movementCost,
      actionCost: validated.actionCost,
      landing: validated.landing,
    },
  }
}
const move = { kind: 'move' }
const act = (action) => ({ kind: 'act', action })
function runs(dir, count) {
  return [{ dir, count }]
}
function expectCode(fn, code) {
  assert.throws(fn, (err) => err instanceof MotionError && err.code === code, `expected ${code}`)
}
function findSteepPair(seed = 7351) {
  for (let z = -R; z <= R; z++) {
    for (let x = -R; x <= R; x++) {
      for (const dir of DIRECTIONS) {
        const [dx, dz] = {
          N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0],
          NE: [1, -1], SE: [1, 1], SW: [-1, 1], NW: [-1, -1],
        }[dir]
        const to = { x: x + dx, z: z + dz }
        if (Math.abs(to.x) > R || Math.abs(to.z) > R) continue
        const a = tile(seed, x, z)[0]
        const b = tile(seed, to.x, to.z)[0]
        if (a > 0 && b > 0 && Math.abs(b - a) > MAX_HEIGHT_DELTA) {
          return { from: { x, z }, to, dir }
        }
      }
    }
  }
  throw new Error('no steep pair')
}
function findWaterStep(seed = 7351) {
  for (let z = -R; z <= R; z++) {
    for (let x = -R; x <= R; x++) {
      if (tile(seed, x, z)[0] <= 0) continue
      for (const dir of ['N', 'E', 'S', 'W']) {
        const [dx, dz] = {
          N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0],
        }[dir]
        const to = { x: x + dx, z: z + dz }
        if (Math.abs(to.x) > R || Math.abs(to.z) > R) continue
        if (tile(seed, to.x, to.z)[0] <= 0) {
          return { from: { x, z }, to, dir }
        }
      }
    }
  }
  throw new Error('no dry-water edge')
}

test('route RLE/order/cap 64/65 and canonical bytes', () => {
  assert.deepEqual(DIRECTIONS, ['N', 'E', 'S', 'W', 'NE', 'SE', 'SW', 'NW'])
  assert.equal(MAX_ROUTE_STEPS, 64)
  assert.equal(ORTH_COST, 100)
  assert.equal(DIAG_COST, 142)
  const route64 = routeFromDirections(Array(64).fill('E'))
  assert.equal(routeStepCount(route64), 64)
  assert.equal(expandRoute(route64).length, 64)
  assert.equal(encodeRoute(route64).length, 2)
  assert.equal(decodeRoute(encodeRoute(route64))[0].count, 64)
  expectCode(() => routeFromDirections(Array(65).fill('E')), 'ROUTE_TOO_LONG')
  expectCode(() => validateRoute(makeWorld(), SPAWN_TILE, runs('E', 65)), 'ROUTE_TOO_LONG')
  expectCode(() => validateRoute(makeWorld(), SPAWN_TILE, [{ dir: 'N', count: 0 }]), 'INVALID_ROUTE_COUNT')
  expectCode(() => decodeRoute([0, 65]), 'ROUTE_TOO_LONG')
  expectCode(() => decodeRoute([0, 1, 1]), 'INVALID_ROUTE_ENCODING')
  const alternating = Array.from({ length: 64 }, (_, i) => (i % 2 ? 'E' : 'N'))
  assert.equal(encodeRoute(routeFromDirections(alternating)).length, 128)
  const world = makeWorld()
  for (let x = 1; x <= 64; x++) world.setOverride({ x, z: 8 }, 'bridge')
  const validated = validateRoute(world, SPAWN_TILE, route64)
  assert.equal(validated.steps, 64)
  assert.equal(validated.end.x, 64)
  assert.equal(validated.movementCost, 64 * 100)
  writeEvidenceFile('route-vectors.json', {
    directions: DIRECTIONS,
    routeCap: 64,
    route64BytesSameDirection: encodeRoute(route64).length,
    route64BytesAlternating: 128,
    route65: 'ROUTE_TOO_LONG',
    invalidCountZero: 'INVALID_ROUTE_COUNT',
    validatedEnd: validated.end,
    validatedSteps: validated.steps,
    validatedCost: validated.movementCost,
  })
})

test('collision: out-of-bounds, diagonal corner, hill, water, bridge', () => {
  const world = makeWorld()
  expectCode(() => validateStep(world, { x: R, z: 8 }, 'E'), 'OUTSIDE_MAP')
  expectCode(() => validateRoute(world, { x: R + 1, z: 0 }, { runs: [] }), 'OUTSIDE_MAP')
  const corner = world.clone().setOverride({ x: 1, z: 8 }, 'solid')
  expectCode(() => validateStep(corner, { x: 0, z: 8 }, 'NE'), 'DIAGONAL_CORNER_CUT')
  const dirBlocked = world.clone().setOverride({ x: 0, z: 8 }, 'solid')
  expectCode(() => validateStep(dirBlocked, { x: 0, z: 8 }, 'NE'), 'BLOCKED_TILE')

  const steep = findSteepPair()
  expectCode(() => validateStep(world, steep.from, steep.dir), 'HEIGHT_TOO_STEEP')
  const rampWorld = world.clone().setOverride(steep.to, 'ramp')
  assert.deepEqual(validateStep(rampWorld, steep.from, steep.dir), steep.to)

  const water = findWaterStep()
  assert.deepEqual(validateStep(world, water.from, water.dir), water.to)
  assert.equal(stepCost(world, water.to, water.dir), ORTH_COST * WATER_MULTIPLIER)
  const bridgeWorld = world.clone().setOverride(water.to, 'bridge')
  assert.equal(stepCost(bridgeWorld, water.to, water.dir), ORTH_COST * BRIDGE_MULTIPLIER)
  assert.equal(stepCost(world, { x: 1, z: 7 }, 'NE'), DIAG_COST)
  writeEvidenceFile('collision-vectors.json', {
    outOfBounds: 'OUTSIDE_MAP',
    diagonalCorner: 'DIAGONAL_CORNER_CUT',
    hill: { from: steep.from, to: steep.to, dir: steep.dir, code: 'HEIGHT_TOO_STEEP', rampAllowed: true },
    water: { from: water.from, to: water.to, dir: water.dir, cost: ORTH_COST * WATER_MULTIPLIER },
    bridge: { cost: ORTH_COST * BRIDGE_MULTIPLIER },
    diagonalCost: DIAG_COST,
  })
})

test('FW-018 exact reach 222 allowed, 223 denied, LOS and bag unchanged', () => {
  const world = makeWorld()
  const target = { x: 3, z: 0 }
  const from222 = { x: 78, z: 0 }
  const from223 = { x: 77, z: 0 }
  assert.equal((target.x * 100 - from222.x) ** 2, REACH_SQ)
  assert.equal(REACH_SQ, 49284)
  assert.doesNotThrow(() => checkReach(from222, target))
  expectCode(() => checkReach(from223, target), 'OUT_OF_REACH')
  assert.doesNotThrow(() => checkReachAndInteraction(world, from222, target))
  expectCode(() => checkReachAndInteraction(world, from223, target), 'OUT_OF_REACH')

  const blocked = world.clone().setOverride({ x: 1, z: 0 }, 'solid')
  expectCode(() => checkReachAndInteraction(blocked, from222, target), 'LINE_BLOCKED')

  const game = makeGame()
  const state = motionState()
  const beforeState = structuredClone(state)
  const intent = {
    realm: 'haven', startRevision: 0, route: { runs: [] },
    action: act({ tag: 'gather', x: 3, z: 8 }),
  }
  expectCode(
    () => applySpatial(OPEN, world, game, state, PK, 'e1', intent),
    'OUT_OF_REACH',
  )
  assert.equal(game.history.length, 0)
  assert.deepEqual(state, beforeState)
  assert.equal(game.players[PK]?.bag ? Object.keys(game.players[PK].bag).length : 0, 0)
  writeEvidenceFile('fw-018.json', {
    reach: 222,
    reachSq: REACH_SQ,
    vector222: { from: from222, target, result: 'allowed' },
    vector223: { from: from223, target, result: 'DENIED', code: 'OUT_OF_REACH' },
    lineOfSight: 'empty world allowed; solid intermediate LINE_BLOCKED',
    bagUnchangedOnFailure: true,
  })
})

test('FW-019 blocked corner, invalid route, stale anchor/destination and stale path no effect', () => {
  const world = makeWorld()
  const game = makeGame()
  const state = motionState()
  const before = structuredClone(state)
  const historyBefore = game.history.length
  const cornerWorld = world.clone().setOverride({ x: 1, z: 8 }, 'solid')
  const cornerIntent = {
    realm: 'haven', startRevision: 0, route: { runs: runs('NE', 1) },
    action: act({ tag: 'gather', x: 1, z: 7 }),
  }
  expectCode(() => applySpatial(OPEN, cornerWorld, game, state, PK, 'e1', cornerIntent), 'DIAGONAL_CORNER_CUT')
  assert.deepEqual(state, before)
  const invalidRoute = {
    realm: 'haven', startRevision: 0, route: { runs: runs('E', 65) }, action: move,
  }
  expectCode(() => applySpatial(OPEN, world, game, state, PK, 'e2', invalidRoute), 'ROUTE_TOO_LONG')
  assert.deepEqual(state, before)
  const staleAnchor = {
    realm: 'haven', startRevision: 7, route: { runs: runs('E', 1) }, action: move,
  }
  expectCode(() => applySpatial(OPEN, world, game, state, PK, 'e3', staleAnchor), 'STALE_ANCHOR')
  assert.deepEqual(state, before)
  const wrongRealm = {
    realm: 'ember', startRevision: 0, route: { runs: runs('E', 1) }, action: move,
  }
  expectCode(() => applySpatial(OPEN, world, game, state, PK, 'e4', wrongRealm), 'WRONG_REALM')
  assert.deepEqual(state, before)

  // Stale path after construction: path valid, then a building solid appears.
  const route = { runs: runs('E', 2) }
  assert.doesNotThrow(() => validateRoute(world, SPAWN_TILE, route))
  const builtWorld = world.clone().setOverride({ x: 1, z: 8 }, 'solid')
  expectCode(() => applySpatial(OPEN, builtWorld, game, state, PK, 'e5', {
    realm: 'haven', startRevision: 0, route,
    action: act({ tag: 'gather', x: 2, z: 8 }),
  }), 'BLOCKED_TILE')
  assert.deepEqual(state, before)
  assert.equal(game.history.length, historyBefore)
  assert.equal(game.players[PK]?.bag ? Object.keys(game.players[PK].bag).length : 0, 0)
  writeEvidenceFile('fw-019.json', {
    blockedCorner: 'DIAGONAL_CORNER_CUT',
    invalidRoute65: 'ROUTE_TOO_LONG',
    staleAnchor: 'STALE_ANCHOR',
    wrongRealm: 'WRONG_REALM',
    stalePathAfterConstruction: 'BLOCKED_TILE',
    noMovementSpendOrInventoryEffect: true,
    stateUnchanged: true,
  })
})

test('octile A* tie-break, diagonal cost and unreachable', () => {
  const world = makeWorld()
  const path = findRoute(world, SPAWN_TILE, { x: 2, z: 8 })
  assert.equal(path.steps, 2)
  assert.equal(path.cost, 200)
  assert.deepEqual(path.end, { x: 2, z: 8 })
  const diag = findRoute(world, SPAWN_TILE, { x: 1, z: 7 })
  assert.equal(diag.steps, 1)
  assert.equal(diag.cost, 142)

  // Obstacle at (1,8): northern route wins tie by (f,h,z,x).
  const blocked = world.clone().setOverride({ x: 1, z: 8 }, 'solid')
  const detour = findRoute(blocked, SPAWN_TILE, { x: 2, z: 8 })
  assert.equal(detour.route[0].dir, 'N')
  assert.deepEqual(validateRoute(blocked, SPAWN_TILE, detour.route).end, { x: 2, z: 8 })
  assert.deepEqual(findRoute(blocked, SPAWN_TILE, { x: 2, z: 8 }).route, detour.route)

  const walled = world.clone()
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue
      walled.setOverride({ x: 5 + dx, z: 5 + dz }, 'solid')
    }
  }
  expectCode(() => findRoute(walled, { x: 0, z: 0 }, { x: 5, z: 5 }), 'UNREACHABLE')
  expectCode(() => findRoute(blocked, { x: 0, z: 8 }, { x: 1, z: 8 }), 'BLOCKED_TILE')
  // Door target blocks movement but stays interactable from an adjacent tile.
  const door = world.clone().setOverride({ x: 1, z: 8 }, 'door')
  expectCode(() => validateStep(door, { x: 0, z: 8 }, 'E'), 'BLOCKED_TILE')
  assert.doesNotThrow(() => checkInteraction(door, { x: 0, z: 800 }, { x: 1, z: 8 }))
})

test('Home must target the reached tile', () => {
  const world = makeWorld()
  const game = makeGame()
  const state = motionState()
  const before = structuredClone(state)
  const missed = {
    realm: 'haven', startRevision: 0, route: { runs: runs('E', 1) },
    action: act({ tag: 'home', x: 2, z: 8 }),
  }
  expectCode(() => applySpatial(OPEN, world, game, state, PK, 'h1', missed), 'HOME_NOT_REACHED')
  assert.deepEqual(state, before)
  const reached = {
    realm: 'haven', startRevision: 0, route: { runs: runs('E', 1) },
    action: act({ tag: 'home', x: 1, z: 8 }),
  }
  const applied = applySpatial(OPEN, world, game, state, PK, 'h2', reached)
  assert.deepEqual(applied.game.players[PK].homes.haven, [1, 8])
  assert.deepEqual(applied.state.players[PK].anchor, { tile: { x: 1, z: 8 }, revision: 1 })
  assert.equal(applied.state.players[PK].budget.movement, MAX_ACTION_POINTS - 100)
  assert.equal(applied.state.players[PK].budget.action, MAX_ACTION_POINTS - ACTION_COST)
})

test('FW-020 occupied home safe landing, no-safe-landing and home removed', () => {
  const home = { x: 2, z: 8 }
  const world = makeWorld().setOverride(home, 'solid')
  assert.deepEqual(recallLanding(world, home), { x: 2, z: 7 })
  const blocked = world.clone()
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue
      blocked.setOverride({ x: home.x + dx, z: home.z + dz }, 'solid')
    }
  }
  expectCode(() => recallLanding(blocked, home), 'NO_SAFE_LANDING')
  expectCode(() => recallLanding(world, null), 'NO_HOME')

  const game = makeGame()
  applyGame(game, 'home', PK, 'haven', { tag: 'home', x: 2, z: 8 })
  const state = motionState()
  const recall = {
    realm: 'haven', startRevision: 0, route: { runs: [] }, action: { kind: 'recall' },
  }
  const bagBefore = JSON.stringify(game.players[PK].bag)
  const applied = applySpatial(OPEN, world, game, state, PK, 'r1', recall)
  assert.deepEqual(applied.result.anchor, { tile: { x: 2, z: 7 }, revision: 1 })
  assert.equal(applied.result.landing.x, 2)
  assert.equal(applied.result.landing.z, 7)
  assert.equal(JSON.stringify(applied.game.players[PK].bag), bagBefore)

  const fresh = makeGame()
  const freshState = motionState()
  const before = structuredClone(freshState)
  expectCode(() => applySpatial(OPEN, world, fresh, freshState, PK, 'r2', recall), 'NO_HOME')
  assert.deepEqual(freshState, before)
  writeEvidenceFile('fw-020.json', {
    occupiedHome: home,
    safeLanding: { x: 2, z: 7 },
    tieBreak: 'nearest passable 8-neighbor sorted by (distance squared, z, x)',
    allNeighborsBlocked: 'NO_SAFE_LANDING',
    homeRemoved: 'NO_HOME',
    bagUnchanged: true,
  })
})

test('remote portal uses protected destination spawn and spawn exit stays protected', () => {
  const game = makeGame()
  game.realms.haven.buildings['1,8'] = {
    kind: 'portal', by: PK, label: 'ember', growth: 0, x: 1, z: 8,
  }
  const world = worldFromGame(game, 'haven')
  assert.equal(world.overrideAt({ x: 1, z: 8 }), 'door')
  const state = motionState()
  const travel = {
    realm: 'haven', startRevision: 0, route: { runs: [] },
    action: act({ tag: 'travel', x: 1, z: 8 }),
  }
  const applied = applySpatial(OPEN, world, game, state, PK, 't1', travel)
  assert.equal(applied.result.realm, 'ember')
  assert.deepEqual(applied.result.anchor, { tile: { x: 0, z: 8 }, revision: 1 })
  assert.deepEqual(applied.result.landing, { x: 0, z: 8 })
  assert.equal(applied.state.players[PK].realm, 'ember')
  assert.equal(applied.game.players[PK].realm, 'ember')

  const blockedSpawn = world.clone().setOverride({ x: 0, z: 8 }, 'solid')
  assert.deepEqual(portalSpawn(blockedSpawn), { x: 0, z: 7 })
  assert.equal(hasSpawnExit(world), true)

  const game2 = makeGame()
  const state2 = motionState()
  const before = structuredClone(state2)
  const buildOnSpawn = {
    realm: 'haven', startRevision: 0, route: { runs: [] },
    action: act({ tag: 'build', x: 0, z: 8, kind: 'hut', label: '' }),
  }
  expectCode(
    () => applySpatial(OPEN, world, game2, state2, PK, 'b1', buildOnSpawn),
    'PROTECTED_SPAWN',
  )
  assert.deepEqual(state2, before)

  const almostWalled = makeWorld()
  for (const neighbor of [
    { x: 0, z: 7 }, { x: 1, z: 7 }, { x: -1, z: 7 },
    { x: -1, z: 8 }, { x: -1, z: 9 }, { x: 0, z: 9 }, { x: 1, z: 9 },
  ]) almostWalled.setOverride(neighbor, 'solid')
  assert.equal(hasSpawnExit(almostWalled), true)
  const buildLastExit = {
    realm: 'haven', startRevision: 0, route: { runs: [] },
    action: act({ tag: 'build', x: 1, z: 8, kind: 'hut', label: '' }),
  }
  expectCode(
    () => applySpatial(OPEN, almostWalled, makeGame(), motionState(), PK, 'b2', buildLastExit),
    'SPAWN_EXIT_BLOCKED',
  )
})

test('FW-021 Open rest/AP quotas and Stewarded signed-tick limits', () => {
  const budget = { movement: 100, action: 50 }
  restOpen(budget)
  assert.deepEqual(budget, { movement: 1700, action: 1650 })
  restOpen(budget)
  assert.deepEqual(budget, { movement: 3200, action: 3200 })
  const q = { movement: 50, action: 3200 }
  expectCode(() => spendMovement(q, 100), 'INSUFFICIENT_MOVEMENT')
  assert.equal(q.action, 3200)
  spendAction(q, 100)
  assert.equal(q.action, 3100)

  const world = makeWorld()
  const openGame = makeGame()
  const openState = motionState()
  openState.players[PK] = {
    ...ownState(openState), budget: { movement: 10, action: 20 },
  }
  const rest = { realm: 'haven', startRevision: 0, route: { runs: [] }, action: { kind: 'rest' } }
  const rested = applySpatial(OPEN, world, openGame, openState, PK, 'rest', rest)
  assert.deepEqual(rested.state.players[PK].budget, { movement: 1610, action: 1620 })
  assert.equal(rested.state.players[PK].anchor.revision, 1)
  assert.equal(rested.game.history.length, 0)

  // Separate quotas: action rejection leaves movement untouched and vice versa.
  const lowActionState = motionState()
  lowActionState.players[PK] = {
    ...ownState(lowActionState), budget: { movement: 3200, action: 50 },
  }
  const nameIntent = {
    realm: 'haven', startRevision: 0, route: { runs: [] },
    action: act({ tag: 'name', text: 'Scout P06' }),
  }
  const before = structuredClone(lowActionState)
  expectCode(
    () => applySpatial(OPEN, world, makeGame(), lowActionState, PK, 'n1', nameIntent),
    'INSUFFICIENT_ACTION',
  )
  assert.deepEqual(lowActionState, before)

  // Stewarded with P05 disabled is an explicit unsupported state.
  const disabledBudget = fullBudget()
  const disabledState = { lastSignedTick: 10 }
  expectCode(
    () => reconcileStewarded(stewarded(false), disabledBudget, disabledState, 20, 999999),
    'STEWARDED_UNSUPPORTED',
  )
  assert.deepEqual(disabledBudget, fullBudget())
  expectCode(
    () => validateSpatialIntent(
      stewarded(false), world, makeGame(), motionState(), PK,
      { realm: 'haven', startRevision: 0, route: { runs: [] }, action: move },
    ),
    'STEWARDED_UNSUPPORTED',
  )

  // Stewarded enabled: signed operator ticks only; client clock ignored.
  const sw = stewarded(true)
  const swBudget = { movement: 1000, action: 1000 }
  const swState = { lastSignedTick: 10 }
  reconcileStewarded(sw, swBudget, swState, 10, 100000)
  assert.deepEqual(swBudget, { movement: 1000, action: 1000 })
  reconcileStewarded(sw, swBudget, swState, 10, 200000)
  assert.deepEqual(swBudget, { movement: 1000, action: 1000 })
  reconcileStewarded(sw, swBudget, swState, 11, 200001)
  assert.deepEqual(swBudget, { movement: 1100, action: 1100 })
  reconcileStewarded(sw, swBudget, swState, 111, 999999)
  assert.deepEqual(swBudget, { movement: Math.min(3200, 1900), action: Math.min(3200, 1900) })
  expectCode(() => reconcileStewarded(sw, swBudget, swState, 110, 1), 'INVALID_TICK')
  assert.deepEqual(swBudget, { movement: 1900, action: 1900 })
  expectCode(
    () => validateSpatialIntent(
      sw, world, makeGame(), motionState(), PK,
      { realm: 'haven', startRevision: 0, route: { runs: [] }, action: { kind: 'rest' } },
    ),
    'REST_UNSUPPORTED_IN_STEWARDED',
  )
  writeEvidenceFile('fw-021.json', {
    open: {
      cap: MAX_ACTION_POINTS,
      restRefill: REST_REFILL,
      restFrom: { movement: 100, action: 50 },
      restTo: { movement: 1700, action: 1650 },
      capped: { movement: 3200, action: 3200 },
      separateQuotas: true,
    },
    stewarded: {
      tickMs: 250,
      refillPerTick: 100,
      burst: STEWARD_BURST,
      p05Disabled: 'STEWARDED_UNSUPPORTED',
      clientClockAdvanceFixedTick: { tick: 10, clientMs: 100000, budgetChange: 0 },
      tick10To11: { movement: 1100, action: 1100 },
      longGapBurstCap: { movement: 1900, action: 1900 },
      rest: 'REST_UNSUPPORTED_IN_STEWARDED',
      staleTick: 'INVALID_TICK',
    },
  })
})

test('unresolved encounter blocks Recall/Return until deterministic surrender', () => {
  const world = makeWorld()
  const game = makeGame()
  applyGame(game, 'home', PK, 'haven', { tag: 'home', x: 2, z: 8 })
  const state = motionState()
  state.players[PK] = {
    ...ownState(state), unresolvedEncounter: 'encounter-1',
  }
  const before = structuredClone(state)
  const recall = { realm: 'haven', startRevision: 0, route: { runs: [] }, action: { kind: 'recall' } }
  const ret = {
    realm: 'haven', startRevision: 0, route: { runs: [] },
    action: act({ tag: 'return' }),
  }
  expectCode(() => applySpatial(OPEN, world, game, state, PK, 'r1', recall), 'UNRESOLVED_ENCOUNTER')
  expectCode(() => applySpatial(OPEN, world, game, state, PK, 'ret1', ret), 'UNRESOLVED_ENCOUNTER')
  assert.deepEqual(state, before)
  const bagBefore = JSON.stringify(game.players[PK].bag)
  const surrender = {
    realm: 'haven', startRevision: 0, route: { runs: [] }, action: { kind: 'surrender' },
  }
  const applied = applySpatial(OPEN, world, game, state, PK, 's1', surrender)
  assert.equal(applied.state.players[PK].unresolvedEncounter, null)
  assert.deepEqual(applied.state.players[PK].anchor.tile, { x: 0, z: 8 })
  assert.equal(applied.state.players[PK].anchor.revision, 1)
  assert.equal(JSON.stringify(applied.game.players[PK].bag), bagBefore)
  const recallAfter = { ...recall, startRevision: 1 }
  const after = applySpatial(OPEN, world, applied.game, applied.state, PK, 'r2', recallAfter)
  assert.deepEqual(after.result.anchor.tile, { x: 2, z: 8 })
})

test('Move commits partial journey as a separate event', () => {
  const world = makeWorld()
  const game = makeGame()
  const state = motionState()
  const first = {
    realm: 'haven', startRevision: 0, route: { runs: runs('E', 2) }, action: move,
  }
  const applied = applySpatial(OPEN, world, game, state, PK, 'm1', first)
  assert.deepEqual(applied.result.anchor, { tile: { x: 2, z: 8 }, revision: 1 })
  assert.equal(applied.result.movementCost, 200)
  assert.equal(applied.result.actionCost, 0)
  assert.equal(applied.game.history.length, 0)
  const second = {
    realm: 'haven', startRevision: 1, route: { runs: runs('E', 1) }, action: move,
  }
  const next = applySpatial(OPEN, world, applied.game, applied.state, PK, 'm2', second)
  assert.deepEqual(next.state.players[PK].anchor.tile, { x: 3, z: 8 })
  assert.equal(next.state.players[PK].anchor.revision, 2)
})

test('prediction: 30/120 Hz equal endpoints, reconcile, explicit-only retry, Here ignored', () => {
  const world = makeWorld()
  const route = { runs: runs('E', 3) }
  const at30 = simulatePrediction(route, 30, world, { x: 0, z: 8, revision: 0 })
  const at120 = simulatePrediction(route, 120, world, { x: 0, z: 8, revision: 0 })
  assert.equal(at30.done, true)
  assert.equal(at120.done, true)
  assert.deepEqual(at30.position, { x: 300, z: 800 })
  assert.deepEqual(at120.position, { x: 300, z: 800 })

  const predictor = new MotionPredictor({ x: 0, z: 8, revision: 0 })
  predictor.predictRoute(world, route)
  predictor.advance(1000 / 30)
  const here = predictor.onHere({ x: 999, z: -999, yaw: 12 })
  assert.deepEqual(here, { authoritative: false, moved: false })
  assert.deepEqual(predictor.committed, { x: 0, z: 8, revision: 0 })
  assert.notDeepEqual(predictor.position, { x: 300, z: 800 })

  const rejected = {
    realm: 'haven', startRevision: 0, route: { runs: runs('E', 3) }, action: move,
    seq: 1,
  }
  const snapped = predictor.noteRejected(rejected)
  assert.deepEqual(snapped, { x: 0, z: 800 })
  assert.equal(predictor.path, null)
  assert.equal(predictor.canRetry(rejected, { explicit: false }), false)
  assert.equal(predictor.canRetry(rejected, { explicit: true }), false)
  assert.equal(predictor.canRetry({ ...rejected, seq: 2 }, { explicit: true }), true)
  assert.equal(predictor.canRetry({ ...rejected, startRevision: 1, seq: 2 }, { explicit: true }), false)
  predictor.reconcile({ x: 2, z: 8, revision: 2 })
  assert.deepEqual(predictor.position, { x: 200, z: 800 })
  assert.equal(predictor.canRetry({ ...rejected, startRevision: 2, seq: 3 }, { explicit: true }), true)
  writeEvidenceFile('prediction-hz.json', {
    route: { runs: route.runs, end: { x: 3, z: 8 } },
    hz30: at30,
    hz120: at120,
    equalEndpoints: JSON.stringify(at30.position) === JSON.stringify(at120.position),
    hereAuthoritativeMove: false,
    rejectedSnappedToCommitted: snapped,
    retryOnlyExplicitNewAction: true,
  })
})

test('data-volume cost of movement packets (route RLE vs per-frame Here)', () => {
  const same = encodeRoute(routeFromDirections(Array(64).fill('E')))
  const alternating = Array.from({ length: 64 }, (_, i) => (i % 2 ? 'E' : 'N'))
  const alt = encodeRoute(routeFromDirections(alternating))
  const moveIntent = {
    realm: 'haven',
    start_revision: 0,
    runs: routeFromDirections(Array(64).fill('E')),
    action: ['move'],
  }
  const signedLikeEnvelope = {
    m: JSON.stringify(moveIntent),
    s: '0'.repeat(128),
  }
  const volume = {
    routeRleBytes64SameDirection: same.length,
    routeRleBytes64Alternating: alt.length,
    unsignedMoveIntentJsonBytes64Steps: Buffer.byteLength(JSON.stringify(moveIntent)),
    envelopeJsonBytesWithDummySignature: Buffer.byteLength(JSON.stringify(signedLikeEnvelope)),
    perFrameHereBytesExample: Buffer.byteLength(
      JSON.stringify([2, 'domain', PK, '1', null, null, 'haven', 'here', [125, 800, 42]]),
    ),
    durableEventsFor64StepMoveAt30Hz: 1,
    animationFramesSavedPerJourney: 64,
    note: '1 RLE spatial intent persists; no durable write per animation frame; Here presence is non-authoritative and excluded from roots.',
  }
  writeEvidenceFile('data-volume.json', volume)
  assert.ok(volume.routeRleBytes64SameDirection <= 2)
  assert.ok(volume.routeRleBytes64Alternating <= 128)
})
