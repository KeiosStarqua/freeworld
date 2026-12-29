// FW-040 at store + UI-adapter level: solo and signed shared sessions in two
// independent profiles, harvest, home, barter, concurrent purchase, quest,
// portal, custom item, traveler recovery, consent flows and persisted conflict
// across reload. No browser/Playwright is available in this environment; DOM
// rendering and Playwright remain UNTESTED (see verification/reports/P13.md).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { session } from '../../packages/world-client/src/store.ts'
import { openDurableStorage } from '../../packages/world-client/src/sync/storage.ts'
import { createActionAdapter } from '../../packages/ui/src/adapter.ts'
import {
  SelectionGuard,
  confirmIdentity,
  createDraftStore,
  createIdentityGate,
} from '../../packages/ui/src/machine.ts'
import { MockContractWorld } from '../sync/mock-world.ts'
import { testIdentity } from '../fixtures/identity.ts'
import { sign } from '../../packages/wasm-bindings/src/core.ts'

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

function sharedOptions(storage, world, win, extra = {}) {
  return {
    domain,
    key: world.key,
    wasmBytes,
    ...(storage ? { storage } : {}),
    location: {
      pathname: '/v1/contract/web/' + world.key,
      protocol: 'http:',
      host: '127.0.0.1:7510',
    },
    window: win,
    BroadcastChannel: false,
    openTransport: world.openTransport,
    timeoutMs: 400,
    healthIntervalMs: 100000,
    minGetIntervalMs: 0,
    unrefTimers: true,
    ...extra,
  }
}

function soloOptions(storage, win, extra = {}) {
  return {
    domain,
    key: 'SoloP13AtlasKey1111111111111111111111111111',
    wasmBytes,
    ...(storage ? { storage } : {}),
    location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080' },
    window: win,
    BroadcastChannel: false,
    unrefTimers: true,
    ...extra,
  }
}

async function waitFor(predicate, label, timeoutMs = 8000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise((r) => setTimeout(r, 8))
  }
  throw Error('timed out waiting for ' + label)
}

async function waitSynced(store) {
  await store.flush()
  await waitFor(() => store.outbox.outstanding().length === 0, 'outbox observed')
}

function uiAdapter(store, { shared, notices = [], announced = [] } = {}) {
  const selection = new SelectionGuard()
  const drafts = createDraftStore()
  let gate = confirmIdentity(createIdentityGate(store.key), {
    pk: store.pk,
    profileId: store.key,
  })
  const journey = { status: 'playing', confirmedProfile: true }
  let serverView
  const context = () => {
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
      shared,
      pendingCount: store.outbox.outstanding().length,
    }
  }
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
      backup: (pw) => store.backup(pw),
      stageRestore: (text, pw) => store.stageRestore(text, pw),
      commitRestore: (staged, opts) => store.commitRestore(staged, opts),
      cancelRestore: (staged) => store.cancelRestore(staged),
      export: () => store.export(),
      previewImport: (text, opts) => store.previewImport(text, opts),
      import: (text, opts) => store.import(text, opts),
    },
    ports: {
      getContext: context,
      notice: (m) => notices.push(m),
      announce: (m) => announced.push(m),
      render: () => {},
      confirm: () => true,
    },
  })
  return { adapter, context, notices, announced }
}

test('FW-040 solo: harvest, craft, home, custom item through the UI adapter', async () => {
  const idb = null
  const win = makeWindow()
  const id = await testIdentity('p13/fw040/solo')
  const store = await session(() => {}, () => {}, soloOptions(idb, win, { identity: id }))
  const { adapter, notices } = uiAdapter(store, { shared: false })
  assert.equal((await adapter.act({ Gather: [0, 7] })).ok, true)
  assert.equal(store.state.view.game.players[id.pk].bag.wood, 3)
  assert.equal((await adapter.act({ Craft: 'plank' })).ok, true)
  assert.equal(store.state.view.game.players[id.pk].bag.plank, 2)
  assert.equal((await adapter.act({ Gather: [2, 7] })).ok, true)
  assert.equal((await adapter.act({ Build: [0, 7, 'hut', ''] })).ok, true)
  assert.deepEqual(store.state.view.game.players[id.pk].homes.haven, [0, 7])
  // Custom recipe + placeable item.
  assert.equal((await adapter.act({ Design: ['Sun Pearl', 0, 'wood', 1] })).ok, true)
  const designId = Object.keys(store.state.view.game.designs)[0]
  assert.equal((await adapter.act({ Craft: designId })).ok, true)
  assert.equal((await adapter.act({ Gather: [4, 9] })).ok, true)
  assert.equal((await adapter.act({ Build: [4, 9, designId, ''] })).ok, true)
  assert.equal(store.state.view.game.realms.haven.buildings['4,9'].kind, designId)
  const exported = adapter.exportMap()
  assert.equal(exported.ok, true)
  assert.ok(JSON.parse(exported.text).events.length >= 8)
  assert.ok(notices.some((m) => /built/.test(m)))
  writeEvidence('fw-040-solo.json', {
    acceptance: 'FW-040',
    lane: 'solo',
    tier: 'local-store-ui-adapter',
    actionsApplied: store.state.view.game.history.length,
    inventory: store.state.view.game.players[id.pk].bag,
    home: store.state.view.game.players[id.pk].homes,
    exportedMapBytes: exported.text.length,
    notices,
    browserDom: 'UNTESTED (Playwright absent)',
  })
  store.close()
})

test('FW-040 shared: two profiles see harvest/home/barter/quest/portal; concurrent purchase closes once', async () => {
  const world = new MockContractWorld()
  const idA = await testIdentity('p13/fw040/a')
  const idB = await testIdentity('p13/fw040/b')
  const idC = await testIdentity('p13/fw040/c')
  const sA = await session(
    () => {},
    () => {},
    sharedOptions(null, world, makeWindow(), { identity: idA }),
  )
  const sB = await session(
    () => {},
    () => {},
    sharedOptions(null, world, makeWindow(), { identity: idB }),
  )
  const sC = await session(
    () => {},
    () => {},
    sharedOptions(null, world, makeWindow(), { identity: idC }),
  )
  await waitFor(
    () =>
      sA.mode.startsWith('Freenet') &&
      sB.mode.startsWith('Freenet') &&
      sC.mode.startsWith('Freenet'),
    'three clients connected',
  )
  await waitFor(() => world.subscribers.size >= 3, 'three subscriptions')
  const a = uiAdapter(sA, { shared: true })
  const b = uiAdapter(sB, { shared: true })
  const c = uiAdapter(sC, { shared: true })

  // Harvest observed by B.
  let res = await a.adapter.act({ Gather: [0, 7] })
  assert.equal(res.ok, true, res.message)
  await waitSynced(sA)
  await waitFor(
    () => sB.state.view.game.realms.haven.cleared.includes('0,7'),
    'B observes harvest',
  )
  assert.equal(sA.state.view.game.players[idA.pk].bag.wood, 3)

  // Home: craft planks, gather stone, build hut marks home.
  assert.equal((await a.adapter.act({ Craft: 'plank' })).ok, true)
  assert.equal((await a.adapter.act({ Gather: [2, 7] })).ok, true)
  assert.equal((await a.adapter.act({ Build: [0, 7, 'hut', ''] })).ok, true)
  assert.deepEqual(sA.state.view.game.players[idA.pk].homes.haven, [0, 7])
  await waitSynced(sA)
  await waitFor(() => sB.state.view.game.realms.haven.buildings['0,7']?.kind === 'hut', 'B sees hut')

  // Barter: A offers wood 1 for stone 1; B gathers stone and buys.
  res = await a.adapter.act({ Offer: ['wood', 1, 'stone', 1, ''] })
  assert.equal(res.ok, true, res.message)
  const tradeId = res.id
  await waitSynced(sA)
  await waitFor(() => Object.hasOwn(sB.state.view.game.realms.haven.trades, tradeId), 'B sees listing')
  assert.equal((await b.adapter.act({ Gather: [-3, 9] })).ok, true)
  await waitSynced(sB)
  const bought = await b.adapter.buy(tradeId)
  assert.equal(bought.ok, true, bought.message)
  await waitSynced(sB)
  await waitFor(() => sA.state.view.game.players[idA.pk].bag.stone === 2, 'A receives stone')
  assert.equal(sB.state.view.game.players[idB.pk].bag.wood, 1)
  const again = await b.adapter.buy(tradeId)
  assert.equal(again.ok, false)
  assert.equal(again.code, 'LISTING_CLOSED')

  // A gathers another tree, then posts a titled delivery quest that B completes.
  res = await a.adapter.act({ Gather: [-4, 5] })
  assert.equal(res.ok, true, res.message)
  await waitSynced(sA)
  res = await a.adapter.act({ Offer: ['wood', 1, 'stone', 1, 'Harbor quest'] })
  assert.equal(res.ok, true, res.message)
  const questId = res.id
  await waitSynced(sA)
  await waitFor(() => Object.hasOwn(sB.state.view.game.realms.haven.trades, questId), 'B sees quest')
  const questDone = await b.adapter.buy(questId)
  assert.equal(questDone.ok, true, questDone.message)
  await waitSynced(sB)
  await waitFor(
    () =>
      sA.state.view.game.history.some(([, , , label]) => label.includes('posted a quest')),
    'quest posted in history',
  )
  assert.ok(
    sB.state.view.game.history.some(([, , , label]) => label.includes('completed an exchange')),
  )

  // Concurrent purchase closes once: B and C race for A's listing.
  res = await a.adapter.act({ Offer: ['wood', 1, 'stone', 1, 'Race'] })
  assert.equal(res.ok, true, res.message)
  const raceId = res.id
  await waitSynced(sA)
  await waitFor(() => Object.hasOwn(sB.state.view.game.realms.haven.trades, raceId), 'race listing synced')
  assert.equal((await c.adapter.act({ Gather: [1, 0] })).ok, true)
  await waitSynced(sC)
  const [rB, rC] = await Promise.all([b.adapter.buy(raceId), c.adapter.buy(raceId)])
  assert.ok(rB.ok || rC.ok)
  // Local optimistic views may both show the buy until the signed intents
  // converge; after convergence exactly one purchase applies and the other is
  // kept as a rejected intent with no effect.
  await waitFor(() => {
    const views = [sA, sB, sC].map((s) => s.state.view)
    return views.every(
      (v) =>
        !Object.hasOwn(v.game.realms.haven.trades || {}, raceId) &&
        v.game.history.filter(([, , , label]) => label === 'completed an exchange').length === 3 &&
        Object.keys(v.rejected || {}).length === 1,
    )
  }, 'race converged to one close')
  const finalHistory = sA.state.view.game.history
  assert.equal(
    finalHistory.filter(([, , , label]) => label === 'completed an exchange').length,
    3,
  )
  await waitSynced(sB)
  await waitSynced(sC)

  // Portal: create a realm, gather crystal, build portal and travel there/back.
  assert.equal((await a.adapter.act({ Realm: ['Ember', 4242, 1, 2, false] })).ok, true)
  await waitSynced(sA)
  const destRealm = Object.keys(sA.state.view.game.realms).find((r) => r !== 'haven')
  assert.ok(destRealm)
  assert.equal((await a.adapter.act({ Gather: [4, 9] })).ok, true)
  await waitSynced(sA)
  assert.ok((sA.state.view.game.players[idA.pk].bag.stone || 0) >= 2)
  const portalRes = await a.adapter.act({ Build: [4, 9, 'portal', destRealm] })
  assert.equal(portalRes.ok, true, portalRes.message)
  await waitSynced(sA)
  assert.equal(sA.state.view.game.realms.haven.buildings['4,9'].kind, 'portal')
  const travel = await a.adapter.act({ Travel: [4, 9] })
  assert.equal(travel.ok, true, travel.message)
  await waitSynced(sA)
  assert.equal(sA.state.view.game.players[idA.pk].realm, destRealm)
  const back = await a.adapter.act('Return')
  assert.equal(back.ok, true, back.message)
  await waitSynced(sA)
  assert.equal(sA.state.view.game.players[idA.pk].realm, 'haven')

  // Traveler backup / staged restore in a fresh profile: consent + independence.
  const password = 'p13-test-passphrase-123'
  const backupFile = await sA.backup(password)
  const freshIdb = null
  const sD = await session(
    () => {},
    () => {},
    soloOptions(freshIdb, makeWindow(), { identity: await testIdentity('p13/fw040/d') }),
  )
  const originalPk = sD.pk
  await assert.rejects(() => sD.stageRestore(backupFile, 'wrong-passphrase-123456'))
  assert.equal(sD.pk, originalPk)
  const staged = await sD.stageRestore(backupFile, password)
  assert.equal(staged.newPk, idA.pk)
  assert.equal(staged.currentPk, originalPk)
  assert.equal(staged.confirmationRequired, true)
  const notConfirmed = await sD.commitRestore(staged, { confirmed: false })
  assert.equal(notConfirmed.committed, false)
  assert.equal(sD.pk, originalPk)
  const committed = await sD.commitRestore(staged, { confirmed: true })
  assert.equal(committed.committed, true)
  assert.equal(sD.pk, idA.pk)
  // Restoring identity did not merge the shared map into this solo session.
  assert.equal(sD.state.view.game.history.length, 0)
  const d = uiAdapter(sD, { shared: false })
  const exported = a.adapter.exportMap()
  const stagedImport = await d.adapter.stageImport(exported.text)
  assert.equal(stagedImport.ok, true, stagedImport.message)
  assert.ok(stagedImport.preview.eventCount > 0)
  const unconfirmed = await d.adapter.confirmImport({ confirmed: false })
  assert.equal(unconfirmed.ok, false)
  assert.equal(sD.state.view.game.history.length, 0)
  const imported = await d.adapter.confirmImport({ confirmFn: () => true })
  assert.equal(imported.ok, true, imported.message)
  assert.ok(sD.state.view.game.history.length > 0)
  writeEvidence('fw-040-shared.json', {
    acceptance: 'FW-040',
    lane: 'shared-two-independent-profiles',
    tier: 'local-store-mock-contract-ui-adapter (no live node/browser)',
    profiles: { A: idA.pk.slice(0, 8), B: idB.pk.slice(0, 8), C: idC.pk.slice(0, 8) },
    events: sA.state.view.game.history.length,
    rejected: Object.keys(sA.state.view.rejected).length,
    raceClosedOnce: true,
    portalTraveled: true,
    travelerRestore: {
      wrongPassphrasePreservedIdentity: true,
      unconfirmedDidNotCommit: true,
      restoredPkMatches: sD.pk === idA.pk,
      mapStayedIndependentUntilConfirmed: true,
      importCommittedAfterConsent: true,
    },
    browserDom: 'UNTESTED (Playwright absent)',
  })
  sD.close()
  sA.close()
  sB.close()
  sC.close()
})

test('FW-040 persisted conflict across reload', async () => {
  const world = new MockContractWorld()
  const idA = await testIdentity('p13/fw040/conflictA')
  const idB = await testIdentity('p13/fw040/conflictB')
  const pA = await sign(idA, domain, 'haven', 'root', { Gather: [0, 7] })
  const pB = await sign(idB, domain, 'haven', 'root', { Gather: [0, 7] })
  world.addPacket(pA)
  world.addPacket(pB)
  const storage = await openDurableStorage({ scope: 'fw040-conflict-reload' })
  const first = await session(
    () => {},
    () => {},
    sharedOptions(storage, world, makeWindow(), { identity: idA }),
  )
  await waitFor(() => first.mode.startsWith('Freenet'), 'conflict client connected')
  await waitFor(
    () => Object.keys(first.state.view.rejected).length === 1,
    'one conflicting packet rejected',
  )
  const rejectedId = Object.keys(first.state.view.rejected)[0]
  const historyBefore = first.state.view.game.history.length
  const rejectedBefore = JSON.stringify(first.state.view.rejected)
  first.close()
  const reloaded = await session(
    () => {},
    () => {},
    sharedOptions(storage, world, makeWindow(), { identity: idA }),
  )
  await waitFor(() => reloaded.mode.startsWith('Freenet'), 'reloaded conflict client connected')
  await waitFor(() => reloaded.state.view.game.history.length === historyBefore, 'history persisted')
  assert.equal(Object.hasOwn(reloaded.state.view.rejected, rejectedId), true)
  assert.equal(JSON.stringify(reloaded.state.view.rejected), rejectedBefore)
  writeEvidence('fw-040-conflict-reload.json', {
    acceptance: 'FW-040',
    lane: 'persisted-conflict-across-reload',
    rejectedId,
    historyBefore,
    rejectedAfterReload: reloaded.state.view.rejected,
  })
  reloaded.close()
})

test('Try Reed Landing isolation options: shared override + skipLegacy stay solo without opening transport', async () => {
  const world = new MockContractWorld()
  let opened = 0
  const opts = sharedOptions(null, world, makeWindow(), {
    identity: await testIdentity('p13/fw040/reed'),
    shared: false,
    skipLegacy: true,
    openTransport: (...args) => {
      opened++
      return world.openTransport(...args)
    },
  })
  const store = await session(() => {}, () => {}, opts)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(store.shared, false)
  assert.equal(store.mode, 'Solo')
  assert.equal(opened, 0)
  assert.equal(world.connections.size, 0)
  store.close()
})
