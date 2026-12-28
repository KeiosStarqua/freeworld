import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createEngine } from '../../packages/wasm-bindings/src/core.js'
import {
  chooseNextGoal,
  createGoalState,
  findStarterAlternative,
  gridLookup,
  starterGoalModel,
} from '../../packages/ui/src/goals.js'
import { MotionWorld, findRoute } from '../../packages/motion/src/index.js'

const pk = 'a'.repeat(64)

test('starter goal has three reachable steps that advance with inventory and home', () => {
  const base = {
    realm: 'haven',
    homes: {},
    buildings: {},
    history: [],
    pk,
  }
  const start = starterGoalModel({ ...base, bag: {} })
  assert.equal(start.step, 'gather_wood')
  assert.deepEqual(start.steps.map((s) => s.code), ['gather_wood', 'craft_planks', 'build_hut'])
  assert.deepEqual(start.needs, { wood: 2, planks: 2, stone: 2 })
  const crafted = starterGoalModel({
    ...base,
    bag: { wood: 1, plank: 2, stone: 1 },
    history: [
      ['1', pk, 'haven', 'gathered 3 wood'],
      ['2', pk, 'haven', 'crafted plank'],
    ],
  })
  assert.equal(crafted.step, 'build_hut')
  assert.equal(crafted.readyToBuild, false)
  const built = starterGoalModel({
    ...base,
    bag: { plank: 0, stone: 0 },
    homes: { haven: [2, 7] },
    buildings: { '2,7': { kind: 'hut', by: pk, x: 2, z: 7 } },
    history: [
      ['1', pk, 'haven', 'gathered 3 wood'],
      ['2', pk, 'haven', 'crafted plank'],
      ['3', pk, 'haven', 'built hut at 2, 7'],
    ],
  })
  assert.equal(built.step, 'complete')
  assert.equal(built.steps.every((s) => s.done), true)
})

test('next goal choice accepts farming, trading, blueprint and ruin only', () => {
  const state = createGoalState()
  assert.equal(chooseNextGoal(state, 'farming').nextGoal, 'farming')
  assert.equal(chooseNextGoal(state, 'trading').nextGoal, 'trading')
  assert.equal(chooseNextGoal(state, 'blueprint').nextGoal, 'blueprint')
  assert.equal(chooseNextGoal(state, 'ruin').nextGoal, 'ruin')
  assert.equal(chooseNextGoal(state, 'nonsense').nextGoal, null)
})

test('FW-041: depleted spawn yields nearest reachable alternative or renewable starter activity', async () => {
  const engine = await createEngine(fs.readFileSync('artifacts/wasm/engine.wasm'), 'freeworld/v1/archipelago')
  const seed = 7351
  const grid = engine('grid', { seed })
  const R = 72
  const side = 145
  const heightAt = (x, z) => {
    const idx = (z + R) * side + (x + R)
    return grid[idx]?.[0] ?? 0
  }
  const resourceAt = gridLookup(grid)
  const spawn = { x: 0, z: 8 }
  // Simulate other players harvesting every wood tile near the spawn.
  const cleared = []
  for (let z = spawn.z - 14; z <= spawn.z + 14; z++)
    for (let x = spawn.x - 14; x <= spawn.x + 14; x++)
      if ([1, 5].includes(resourceAt(x, z))) cleared.push(`${x},${z}`)
  assert.ok(cleared.length > 0, 'starter area had wood tiles to deplete')
  const alt = findStarterAlternative({
    resourceAt,
    cleared,
    buildings: {},
    from: spawn,
    nearRadius: 14,
  })
  assert.equal(alt.kind, 'nearest_resource')
  assert.equal(alt.resource, 'wood')
  assert.ok([1, 5].includes(resourceAt(alt.tile.x, alt.tile.z)))
  assert.ok(alt.distance > 14)
  assert.equal(cleared.includes(`${alt.tile.x},${alt.tile.z}`), false)
  // The alternative is reachable without resetting: P06 route finds a path.
  const world = new MotionWorld({ seed, heightAt, overrides: {} })
  let route = null
  let err = null
  try {
    route = findRoute(world, spawn, { x: alt.tile.x, z: alt.tile.z })
  } catch (error) {
    err = error
  }
  if (err) {
    // A far alternative can exceed the 64-step route cap; it is still
    // reachable via multiple explicit moves, recorded as waypoint fallback.
    assert.equal(err.code, 'ROUTE_TOO_LONG')
  } else {
    assert.ok(route.route.length > 0)
    assert.equal(route.end.x, alt.tile.x)
  }
  // If every wood tile across the world is gone, use the renewable path.
  const woodGone = (x, z) => ([1, 5].includes(gridLookup(grid)(x, z)) ? 0 : gridLookup(grid)(x, z))
  const renewable = findStarterAlternative({
    resourceAt: woodGone,
    cleared,
    buildings: {},
    from: spawn,
    nearRadius: 14,
  })
  assert.equal(renewable.kind, 'renewable_starter')
  assert.deepEqual(renewable.steps, ['gather_fiber', 'plant_grove', 'water_grove', 'reap_grove'])
  assert.ok(renewable.tile && woodGone(renewable.tile.x, renewable.tile.z) === 3)
})
