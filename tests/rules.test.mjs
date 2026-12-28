import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { createEngine, newIdentity, sign } from '../packages/wasm-bindings/src/core.js'
import { backup, restore } from '../packages/identity/src/passport.js'
const domain = fs.readFileSync('artifacts/genesis/atlas', 'utf8')
const wasm = fs.readFileSync('artifacts/wasm/engine.wasm')
const alice = await newIdentity(),
  bob = await newIdentity(),
  cara = await newIdentity()
async function setup() {
  const call = await createEngine(wasm, domain)
  let state = call('reset')
  const act = async (command, person = alice) => {
    const realm = state.view.game.players[person.pk]?.realm || 'haven'
    const p = await sign(person, domain, realm, state.view.tip, command)
    state = call('try', { events: [p] })
    return state.view.tip
  }
  return {
    call,
    act,
    get game() {
      return state.view.game
    },
    get events() {
      return state.events
    },
    get a() {
      return state.view.game.players[alice.pk]
    },
    get w() {
      return state.view.game.realms.haven
    },
  }
}
test('terrain is stable per seed, differs across seeds and contains all resources', async () => {
  const { call } = await setup(),
    grid = call('grid', { seed: 7351 })
  assert.equal(grid.length, 145 ** 2)
  assert.deepEqual(call('grid', { seed: 7351 }), grid)
  assert.notDeepEqual(grid, call('grid', { seed: 7 }))
  assert.equal(new Set(grid.map((t) => t[1])).size, 6)
  assert(grid.some(([h]) => h < 0) && grid.some(([h]) => h > 68))
})
test('resource, crafting, hut and owner-only removal', async () => {
  const c = await setup()
  await c.act({ Gather: [0, 7] })
  await assert.rejects(c.act({ Gather: [0, 7] }, bob), /Already gathered/)
  await c.act({ Gather: [2, 7] })
  await c.act({ Craft: 'plank' })
  assert.equal(c.a.bag.plank, 2)
  await c.act({ Build: [0, 7, 'hut', ''] })
  assert.deepEqual(c.a.homes.haven, [0, 7])
  await assert.rejects(c.act({ Remove: [0, 7] }, bob), /owners/)
  await c.act({ Remove: [0, 7] })
  await assert.rejects(c.act({ Build: [0, 7, 'hut', ''] }), /materials/)
  assert.equal(c.a.bag.stone, 1)
})
test('water, harvest and reuse a field without a wall clock', async () => {
  const c = await setup()
  await c.act({ Gather: [0, 7] })
  await c.act({ Build: [1, 8, 'farm', ''] })
  await assert.rejects(c.act({ Reap: [1, 8] }), /Water/)
  await assert.rejects(c.act({ Tend: [1, 8] }, bob), /own/)
  for (let i = 0; i < 2; i++) await c.act({ Tend: [1, 8] })
  await c.act({ Reap: [1, 8] })
  await c.act({ Craft: 'bread' })
  assert.equal(c.a.bag.bread, 1)
  assert.equal(c.a.bag.grain, 1)
  await assert.rejects(c.act({ Reap: [1, 8] }), /Water/)
})
test('territory, membership, field notes and changes to the law', async () => {
  const c = await setup()
  for (const pos of [
    [0, 7],
    [3, 4],
    [2, 7],
    [-1, 8],
  ])
    await c.act({ Gather: pos })
  for (const k of ['plank', 'plank', 'cloth']) await c.act({ Craft: k })
  await c.act({ Build: [1, 8, 'hall', 'Sun City'] })
  await c.act({ Nation: 'Dawn' })
  await assert.rejects(c.act({ Gather: [-3, 9] }, bob), /members/)
  await c.act({ Join: alice.pk }, bob)
  await c.act({ Gather: [-3, 9] }, bob)
  await c.act('Leave', bob)
  await assert.rejects(c.act({ Law: false }, bob), /founders/)
  await c.act({ Law: false })
  await c.act({ Note: [0, 8, 'Hello from Earth'] }, bob)
  assert.equal(c.w.notes['0,8'][1], 'Hello from Earth')
  await assert.rejects(c.act({ Note: [0, 8, 'overwrite'] }), /traveler/)
})
test('escrow, refunds, two offline buyers and reordered duplicates', async () => {
  const c = await setup()
  await c.act({ Gather: [0, 7] })
  await c.act({ Gather: [2, 7] }, bob)
  await c.act({ Gather: [-3, 9] }, cara)
  const order = { Offer: ['wood', 2, 'stone', 1, 'Bring a stone'] }
  const first = await c.act(order)
  assert.equal(c.a.bag.wood, 1)
  await assert.rejects(c.act(order), /materials/)
  await assert.rejects(c.act({ Cancel: first }, bob), /seller/)
  await c.act({ Cancel: first })
  assert.equal(c.a.bag.wood, 3)
  const id = await c.act(order)
  const bids = await Promise.all(
    [bob, cara].map((p) => sign(p, domain, 'haven', id, { Buy: id })),
  )
  const events = [...c.events, ...bids]
  const left = c.call('reset', { events })
  const right = c.call('reset', { events: events.concat(events).reverse() })
  assert.deepEqual(left, right)
  assert.equal(Object.keys(left.view.rejected).length, 1)
  const p = left.view.game.players
  assert.equal(p[alice.pk].bag.stone, 1)
  assert.equal((p[bob.pk].bag.wood || 0) + (p[cara.pk].bag.wood || 0), 2)
  assert.equal(p[bob.pk].bag.stone + p[cara.pk].bag.stone, 5)
})
test('world creation, portal, shared inventory, custom yield and return', async () => {
  const c = await setup(),
    id = await c.act({ Realm: ['Azure', 23876, 4, 3, true] })
  await c.act({ Gather: [2, 7] })
  await c.act({ Gather: [4, 9] })
  await c.act({ Build: [1, 8, 'portal', id] })
  await c.act({ Travel: [1, 8] })
  await c.act({ Gather: [0, 7] })
  assert.equal(c.a.bag.wood, 12)
  assert.equal(c.a.realm, id)
  await assert.rejects(c.act({ Build: [1, 8, 'hall', 'X'] }), /common/)
  await c.act('Return')
  assert.equal(c.a.realm, 'haven')
  await c.act({ Gather: [0, 7] })
  assert.equal(c.a.bag.wood, 15)
})
test('community items require a bounded recipe and can be crafted, traded and placed', async () => {
  const c = await setup()
  await assert.rejects(c.act({ Design: ['Test', 0, 'wood', 0] }), /design/)
  await assert.rejects(c.act({ Design: ['<b>hi', 0, 'wood', 1] }), /letters/)
  const id = await c.act({ Design: ['Sea Rose', 3, 'wood', 2] })
  await assert.rejects(c.act({ Craft: id }), /materials/)
  await c.act({ Gather: [0, 7] })
  await c.act({ Craft: id })
  const order = await c.act({ Offer: [id, 1, 'stone', 1, ''] })
  await c.act({ Gather: [2, 7] }, bob)
  await c.act({ Buy: order }, bob)
  await c.act({ Build: [1, 8, id, ''] }, bob)
  assert.equal(c.w.buildings['1,8'].kind, id)
  assert.equal(c.game.players[bob.pk].bag[id], 0)
})
test('reject wrong atlas, altered signatures, spoofed authors and invalid commands', async () => {
  const c = await setup()
  await c.act({ Name: 'Sam' })
  const p = c.events[0]
  for (const bad of [
    { ...p, m: p.m.replace('Sam', 'Ben') },
    { ...p, m: p.m.replace(alice.pk, bob.pk) },
    await sign(bob, domain + 'x', 'haven', 'root', { Gather: [0, 7] }),
  ]) {
    assert.throws(() => c.call('merge', { events: [bad] }))
  }
  const mint = await sign(bob, domain, 'haven', 'root', { Mint: ['wood', 100] })
  assert.throws(() => c.call('merge', { events: [mint] }))
  await assert.rejects(c.act({ Gather: [-2147483648, 0] }), /Outside/)
  await assert.rejects(c.act({ Realm: ['Huge', 1, 200, 2, false] }), /Yield/)
  await assert.rejects(
    c.act({ Offer: ['wood', 1, 'stone', 0, ''] }),
    /different/,
  )
})
test('a missing ancestor can arrive later and presence remains independent', async () => {
  const c = await setup()
  const parent = await c.act({ Gather: [0, 7] })
  const child = await sign(alice, domain, 'haven', parent, { Craft: 'plank' })
  const orphans = c.call('reset', { events: [child] })
  assert.equal(orphans.view.game.history.length, 0)
  const merged = c.call('merge', { events: c.events })
  assert.equal(merged.view.game.history.length, 2)
  const h = await sign(alice, domain, 'haven', '1790000000000', {
    Here: [120, 730, 30],
  })
  const h2 = await sign(alice, domain, 'haven', '1790000000001', {
    Here: [240, 730, 30],
  })
  const update = c.call('merge', { events: [h2, h, h] })
  assert.equal(update.events.length, 3)
  assert.equal(update.view.tip, merged.view.tip)
  assert.equal(update.view.visitors[alice.pk][2], 240)
})
test('traveler file round trip and incorrect password', async () => {
  const file = await backup(alice, 'simulated long password')
  const who = await restore(file, 'simulated long password')
  assert.equal(who.pk, alice.pk)
  const c = await setup()
  await c.act({ Name: 'Restored' }, who)
  assert.equal(c.a.name, 'Restored')
  await assert.rejects(restore(file, 'wrong passphrase'))
})
test('atlas parameters change the contract rules and reject an invalid profile', async () => {
  const call = await createEngine(wasm, 'freeworld/v1/mist/21454/3/6/open')
  const h = call('reset').view.game.realms.haven
  assert.deepEqual(
    [h.seed, h.yield_rate, h.grow, h.commons],
    [21454, 3, 6, true],
  )
  const bad = await createEngine(wasm, 'freeworld/v1/x/5/200/6/open')
  assert.throws(() => bad('reset'))
})
