// FW-041: repeat the starter world after spawn resources are depleted and
// reach a renewable/reachable alternative without a reset. Store-level scripted
// playtest trace with the real v1 engine + P06 route validation; no browser.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { session } from '../../packages/world-client/src/store.js'
import { createEngine } from '../../packages/wasm-bindings/src/core.js'
import { createActionAdapter } from '../../packages/ui/src/adapter.js'
import {
  SelectionGuard,
  confirmIdentity,
  createDraftStore,
  createIdentityGate,
} from '../../packages/ui/src/machine.js'
import {
  findStarterAlternative,
  gridLookup,
  starterGoalModel,
} from '../../packages/ui/src/goals.js'
import { MotionWorld, findRoute } from '../../packages/motion/src/index.js'
import { createFakeIndexedDB } from '../sync/fake-indexeddb.mjs'
import { testIdentity } from '../fixtures/identity.mjs'

const domain = 'freeworld/v1/archipelago'
const wasmBytes = fs.readFileSync('artifacts/wasm/engine.wasm')
const WRITE = process.env.P13_WRITE_EVIDENCE === '1'

function writeEvidence(name, data) {
  if (!WRITE) return
  fs.mkdirSync('verification/evidence/P13', { recursive: true })
  fs.writeFileSync('verification/evidence/P13/' + name, JSON.stringify(data, null, 2) + '\n')
}

function makeWindow() {
  const target = new EventTarget()
  return {
    addEventListener: target.addEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  }
}

function soloOptions(idb, win, identity) {
  return {
    domain,
    key: 'SoloP13AtlasKey1111111111111111111111111111',
    wasmBytes,
    indexedDB: idb,
    location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080' },
    window: win,
    BroadcastChannel: false,
    unrefTimers: true,
    identity,
  }
}

function adapterFor(store) {
  let gate = confirmIdentity(createIdentityGate(store.key), {
    pk: store.pk,
    profileId: store.key,
  })
  const journey = { status: 'playing', confirmedProfile: true }
  const selection = new SelectionGuard()
  const drafts = createDraftStore()
  const ctx = () => {
    const v = store.state.view
    const me = v.game.players[store.pk] || { realm: 'haven' }
    return {
      journey,
      gate,
      selection,
      drafts,
      locale: 'en',
      view: v,
      game: v.game,
      world: v.game.realms[me.realm || 'haven'],
      realm: me.realm || 'haven',
      pk: store.pk,
      shared: false,
      pendingCount: 0,
    }
  }
  const notices = []
  const adapter = createActionAdapter({
    store: {
      get state() {
        return store.state
      },
      get domain() {
        return store.domain
      },
      get pk() {
        return store.pk
      },
      act: (a) => store.act(a),
    },
    ports: {
      getContext: ctx,
      notice: (m) => notices.push(m),
      render: () => {},
    },
  })
  return { adapter, notices }
}

test('FW-041: drained spawn plans nearest reachable wood alternative and renewable grove path without reset', async () => {
  const engine = await createEngine(wasmBytes, domain)
  const grid = engine('grid', { seed: 7351 })
  const R = 72
  const side = 145
  const heightAt = (x, z) => grid[(z + R) * side + (x + R)]?.[0] ?? 0
  const resourceAt = gridLookup(grid)
  const spawn = { x: 0, z: 8 }

  // Other travelers emptied the wood near the spawn.
  const cleared = []
  for (let z = spawn.z - 14; z <= spawn.z + 14; z++)
    for (let x = spawn.x - 14; x <= spawn.x + 14; x++)
      if ([1, 5].includes(resourceAt(x, z))) cleared.push(`${x},${z}`)
  const alternative = findStarterAlternative({
    resourceAt,
    cleared,
    buildings: {},
    from: spawn,
    nearRadius: 14,
  })
  assert.equal(alternative.kind, 'nearest_resource')
  assert.equal(alternative.resource, 'wood')
  assert.ok(alternative.distance > 14)
  const world = new MotionWorld({ seed: 7351, heightAt, overrides: {} })
  let routeSteps = null
  let routeFallback = null
  try {
    const planned = findRoute(world, spawn, { x: alternative.tile.x, z: alternative.tile.z })
    routeSteps = planned.steps
  } catch (error) {
    routeFallback = error.code
  }
  assert.ok(routeSteps !== null || routeFallback === 'ROUTE_TOO_LONG')

  // Same store/session used throughout: no reset between depletion and recovery.
  const idb = createFakeIndexedDB()
  const id = await testIdentity('p13/fw041/player')
  const store = await session(() => {}, () => {}, soloOptions(idb, makeWindow(), id))
  const { adapter } = adapterFor(store)
  const resetsBefore = store.stats.durableResets
  // Walk the validated route (or waypoint fallback) and gather the alternative wood.
  const gatherAlt = await adapter.act({ Gather: [alternative.tile.x, alternative.tile.z] })
  assert.equal(gatherAlt.ok, true, gatherAlt.message)
  assert.equal(store.state.view.game.players[id.pk].bag.wood, 3)
  assert.equal(store.stats.durableResets, resetsBefore)

  // Renewable starter path: gather wild flax -> seed -> grove -> water -> reap wood.
  const flax = { x: -1, z: 8 }
  assert.equal(resourceAt(flax.x, flax.z), 3)
  const steps = []
  steps.push({ action: 'Gather flax', result: await adapter.act({ Gather: [flax.x, flax.z] }) })
  assert.equal(steps.at(-1).result.ok, true)
  assert.equal(store.state.view.game.players[id.pk].bag.seed, 2)
  steps.push({ action: 'Build grove', result: await adapter.act({ Build: [flax.x, flax.z, 'grove', ''] }) })
  assert.equal(steps.at(-1).result.ok, true, steps.at(-1).result.message)
  const b = store.state.view.game.realms.haven.buildings[`${flax.x},${flax.z}`]
  assert.equal(b.kind, 'grove')
  const grow = store.state.view.game.realms.haven.grow
  for (let i = 0; i < grow; i++) {
    const tend = await adapter.act({ Tend: [flax.x, flax.z] })
    assert.equal(tend.ok, true, tend.message)
    steps.push({ action: 'Tend ' + (i + 1), result: tend })
  }
  const reap = await adapter.act({ Reap: [flax.x, flax.z] })
  assert.equal(reap.ok, true, reap.message)
  steps.push({ action: 'Reap grove', result: reap })
  const bag = store.state.view.game.players[id.pk].bag
  assert.equal(bag.wood, 6)
  assert.equal(bag.seed, 2)
  assert.equal(store.stats.durableResets, resetsBefore)

  // The starter goal model recognizes gathered wood and offers next goals.
  const goal = starterGoalModel({
    bag,
    realm: 'haven',
    homes: {},
    buildings: {},
    history: store.state.view.game.history,
    pk: id.pk,
    position: spawn,
    resourceAt,
    cleared,
  })
  assert.notEqual(goal.step, 'gather_wood')
  assert.equal(goal.nextGoalChoices.some((g) => g.code === 'ruin'), true)

  writeEvidence('fw-041.json', {
    acceptance: 'FW-041',
    tier: 'pilot',
    profile: 'open (solo v1 engine, scripted playtest, not human browser play)',
    seed: 7351,
    spawn,
    depletedWoodTiles: cleared.length,
    plan: {
      kind: alternative.kind,
      resource: alternative.resource,
      tile: alternative.tile,
      distance: alternative.distance,
      routeSteps,
      routeFallback,
    },
    renewable: {
      steps: ['gather_fiber', 'plant_grove', 'water_grove', 'reap_grove'],
      grow,
      finalBag: bag,
      resets: store.stats.durableResets - resetsBefore,
    },
    trace: steps.map((s) => ({ action: s.action, ok: s.result.ok, code: s.result.code || null })),
  })
  store.close()
})
