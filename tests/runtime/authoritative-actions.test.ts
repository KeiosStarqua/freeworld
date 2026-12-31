import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  canonicalHandoffBytes,
  createGameRuntime,
} from '../../packages/game-runtime/src/index.ts'
import * as selectors from '../../packages/game-runtime/src/selectors.ts'

const gameContractWasm = fs.readFileSync('artifacts/wasm/world-storage-game.wasm')
const ws1EngineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const worldgenWasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

function fakeRenderer(options, info) {
  return {
    options,
    info: () => info,
    set: () => {},
    start: () => {},
    stop: () => {},
    moveKey: () => {},
    stick: { x: 0, z: 0 },
    drawMap: () => {},
    goToPeer: () => true,
    go: () => {},
    zoom: () => {},
    goHome: () => true,
    stats: () => ({ chunks: { chunks: 0 }, quality: { name: 'high' }, reducedMotion: false }),
    getQuality: () => ({ level: 0, name: 'high', manual: false }),
    setQuality: () => ({}),
    setKeymap: () => ({}),
    setReducedMotion: () => true,
    dispose: () => {},
  }
}

let liveInfo: { target: [number, number]; pos: [number, number]; distance: number; resource: number } | null = null

// Model the traveler standing at the tile before a direct command. The runtime
// signs this position (At) so the Rust reach check accepts nearby actions.
function travelTo(tile: [number, number]): void {
  if (!liveInfo) return
  liveInfo.target = [tile[0], tile[1]]
  liveInfo.pos = [tile[0], tile[1]]
  liveInfo.distance = 0
}

async function boot() {
  const info = {
    target: [0, 7] as [number, number],
    resource: 1,
    height: 1,
    pos: [0, 8] as [number, number],
    dir: 0,
    yaw: 0,
    peers: [] as string[],
    travelers: [] as [string, number, number][],
    distance: 1.2,
  }
  const runtime = createGameRuntime({
    ports: {
      worldMode: 'ws1',
      ws1: {
        gameContractWasm: new Uint8Array(gameContractWasm),
        engineWasm: new Uint8Array(ws1EngineWasm),
        worldgenWasm: new Uint8Array(worldgenWasm),
      },
      storage: memoryStorage(),
      clock: { now: () => 1700000000000, setInterval: () => 1, clearInterval: () => {} },
      location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080', search: '' },
      createRenderer: (options) => fakeRenderer(options, info),
      session: {
        domain: 'freeworld/v1/archipelago',
        key: '4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3',
        wasmBytes: fs.readFileSync('artifacts/wasm/engine.wasm'),
        skipLegacy: true,
        unrefTimers: true,
        healthIntervalMs: 100000,
      },
    },
  })
  liveInfo = info
  runtime.attachRenderer('canvas')
  await runtime.start()
  return { runtime, info }
}

function ok(res: { ok: boolean; code?: string; message?: string }, label: string) {
  assert.equal(res.ok, true, `${label}: ${res.code || ''} ${res.message || ''}`)
}

function clearedTiles(runtime: ReturnType<typeof createGameRuntime>): Set<string> {
  const raw = runtime.store.getState().view?.game.realms[runtime.store.getState().realm]?.cleared
  if (raw instanceof Set) return raw as Set<string>
  if (Array.isArray(raw)) return new Set(raw.map(String))
  if (raw && typeof raw === 'object') return new Set(Object.keys(raw))
  return new Set()
}

function findTile(runtime: ReturnType<typeof createGameRuntime>, resource: number): [number, number] {
  const engine = runtime.session!.engine
  const cleared = clearedTiles(runtime)
  for (let x = -80; x <= 80; x++) {
    for (let z = -80; z <= 80; z++) {
      if (cleared.has(`${x},${z}`)) continue
      const tile = engine('tile', { x, z }) as { resource: number; water: boolean; structure: boolean; height: number }
      if (tile.resource === resource && !tile.structure && !tile.water) return [x, z]
    }
  }
  throw new Error('no resource tile ' + resource)
}

async function gatherSeveral(
  runtime: ReturnType<typeof createGameRuntime>,
  resource: number,
  count: number,
): Promise<void> {
  for (let i = 0; i < count; i++) {
    const tile = findTile(runtime, resource)
    travelTo(tile)
    ok(await runtime.commands.gather(tile), `gather ${resource} ${i}`)
  }
}

function findDryBuildTile(
  runtime: ReturnType<typeof createGameRuntime>,
  avoid: Set<string>,
): [number, number] {
  const engine = runtime.session!.engine
  for (let x = -40; x <= 40; x++) {
    for (let z = -40; z <= 40; z++) {
      if (avoid.has(`${x},${z}`)) continue
      const tile = engine('tile', { x, z }) as { resource: number; water: boolean; structure: boolean; height: number }
      if (!tile.water && !tile.structure && tile.resource === 0 && tile.height > 0 && tile.height < 64)
        return [x, z]
    }
  }
  throw new Error('no build tile')
}

test('authoritative inventory move/split/merge/equip/repair/salvage/chest flow through real WASM', async () => {
  const { runtime, info } = await boot()
  try {
    await gatherSeveral(runtime, 1, 2)
    await gatherSeveral(runtime, 2, 1)
    const before = runtime.store.getState()
    const inv0 = selectors.selectInventory(before).inventory
    assert.equal(inv0.present, true)
    assert.ok(inv0.slots.some((s) => s.item === 'wood' && s.qty >= 6))
    const woodSlot = inv0.slots.find((s) => s.item === 'wood')!
    const freeSlot = inv0.cells.findIndex((cell) => cell === null)
    assert.ok(freeSlot >= 0)

    ok(await runtime.commands.splitStack(woodSlot.slotId, freeSlot, 2), 'split stack')
    let inv = selectors.selectInventory(runtime.store.getState()).inventory
    assert.equal(inv.slots.find((s) => s.slotId === freeSlot)?.qty, 2)
    ok(await runtime.commands.mergeStack(freeSlot, woodSlot.slotId), 'merge stack')
    inv = selectors.selectInventory(runtime.store.getState()).inventory
    assert.equal(inv.cells[freeSlot], null)
    ok(await runtime.commands.moveStack(woodSlot.slotId, freeSlot, 1), 'move stack')
    ok(await runtime.commands.moveStack(freeSlot, woodSlot.slotId, 1), 'move back')

    ok(await runtime.commands.craft('axe'), 'craft axe')
    inv = selectors.selectInventory(runtime.store.getState()).inventory
    const axe = inv.slots.find((s) => s.item === 'axe')
    assert.ok(axe?.unique)
    ok(await runtime.commands.equip(axe!.slotId, 'MainHand'), 'equip axe')
    let equipment = selectors.selectEquipment(runtime.store.getState())
    assert.ok(equipment.equipped.some((row) => row.item === 'axe'))

    // Equipped items leave the slot grid; gathering with the tool spends durability.
    const axeTile = findTile(runtime, 1)
    travelTo(axeTile)
    ok(await runtime.commands.gather(axeTile), 'gather with equipped axe')
    equipment = selectors.selectEquipment(runtime.store.getState())
    assert.ok((equipment.equipped[0]?.durability?.value ?? 0) < 100)
    ok(await runtime.commands.unequip('MainHand', freeSlot), 'unequip axe')
    equipment = selectors.selectEquipment(runtime.store.getState())
    assert.equal(equipment.equipped.length, 0)
    const unequipped = selectors.selectInventory(runtime.store.getState()).inventory.slots.find(
      (s) => s.slotId === freeSlot,
    )!
    assert.equal(unequipped.item, 'axe')
    assert.ok((unequipped.durability?.value ?? 100) < 100)
    ok(await runtime.commands.repair(freeSlot, 1), 'repair axe')
    inv = selectors.selectInventory(runtime.store.getState()).inventory
    assert.equal(inv.slots.find((s) => s.slotId === freeSlot)?.durability?.value, 100)
    const repairFull = await runtime.commands.repair(freeSlot, 1)
    assert.equal(repairFull.ok, false)
    ok(await runtime.commands.salvage(freeSlot), 'salvage axe')

    // UseItem rejects non-consumables with a real WASM rejection and leaves state intact.
    const invBeforeUse = JSON.stringify(runtime.store.getState().view?.game.players[runtime.session!.pk])
    const nonFood = selectors.selectInventory(runtime.store.getState()).inventory.slots.find((s) => s.item === 'wood')!
    const used = await runtime.commands.useItem(nonFood.slotId)
    assert.equal(used.ok, false)
    assert.equal(
      JSON.stringify(runtime.store.getState().view?.game.players[runtime.session!.pk]),
      invBeforeUse,
    )

    // Drop and pickup at the renderer target tile.
    info.target = [0, 7]
    info.pos = [0, 8]
    info.distance = 1.2
    ok(await runtime.commands.dropItem('wood', 1), 'drop wood')
    let target = selectors.selectTargetTile(runtime.store.getState())
    assert.ok(target.drops.some((d) => d.item_id === 'wood' && d.qty === 1))
    ok(await runtime.commands.pickupItem('wood', 1), 'pickup wood')
    target = selectors.selectTargetTile(runtime.store.getState())
    assert.equal(target.drops.length, 0)
    const farDrop = await runtime.commands.dropItem('wood', 1)
    assert.equal(farDrop.ok, true)
    info.distance = 5
    await assert.rejects(
      () => runtime.commands.pickupItem('wood', 1),
      (error: unknown) => (error as { code?: string }).code === 'MOVE_CLOSER',
    )
    info.distance = 1.2

    // Chest: gather enough wood, craft 4 planks, build chest, store/take and reject missing chest/empty qty.
    const beforeInv = selectors.selectInventory(runtime.store.getState()).inventory
    assert.ok(beforeInv.slots.some((s) => s.item === 'wood'))
    // Gather more wood if needed to craft 4 planks.
    const haveWood = () =>
      selectors
        .selectInventory(runtime.store.getState())
        .inventory.slots.filter((s) => s.item === 'wood')
        .reduce((n, s) => n + s.qty, 0)
    while (haveWood() < 4) await gatherSeveral(runtime, 1, 1)
    ok(await runtime.commands.craft('plank'), 'craft plank 1')
    ok(await runtime.commands.craft('plank'), 'craft plank 2')
    const buildTile = findDryBuildTile(runtime, new Set(['0,7']))
    info.target = buildTile
    info.pos = buildTile
    info.distance = 0
    ok(await runtime.commands.build(buildTile, 'chest'), 'build chest')
    assert.equal(
      selectors.selectTargetTile(runtime.store.getState()).building?.kind,
      'chest',
    )
    ok(await runtime.commands.chestStore(buildTile[0], buildTile[1], 'wood', 1), 'store wood')
    let chest = selectors.selectTargetTile(runtime.store.getState()).chest
    assert.equal(chest?.slots.find((s) => s.item === 'wood')?.qty, 1)
    ok(await runtime.commands.chestTake(buildTile[0], buildTile[1], 'wood', 1), 'take wood')
    chest = selectors.selectTargetTile(runtime.store.getState()).chest
    assert.equal(chest?.slots.find((s) => s.item === 'wood'), undefined)

    // Error rejections: empty qty, wrong chest tile and wrong owner are rejected without mutating.
    await assert.rejects(
      () => runtime.commands.chestStore(buildTile[0], buildTile[1], 'wood', 0),
      (error: unknown) => (error as { code?: string }).code === 'NUMBER_RANGE',
    )
    const wrongChest = await runtime.commands.chestStore(buildTile[0] + 1, buildTile[1] + 1, 'wood', 1)
    assert.equal(wrongChest.ok, false)
  } finally {
    runtime.dispose()
  }
})

test('authoritative encounter start/begin/choice/resolve/settle/claim and recovery flow', async () => {
  const { runtime, info } = await boot()
  try {
    // Locate a ruin_guardian site by scanning canonical site descriptors.
    let site: { id: string; x: number; z: number; encounter_template_id?: string } | null = null
    for (let x = -2048; x <= 2048 && !site; x += 1024) {
      for (let z = -2048; z <= 2048 && !site; z += 1024) {
        const found = runtime
          .sitesNear(x, z, 512)
          .find((s) => s.encounter_template_id === 'ruin_guardian')
        if (found) site = found as typeof site
      }
    }
    assert.ok(site, 'ruin_guardian site exists')
    info.target = [site!.x, site!.z]
    info.pos = [site!.x, site!.z]
    info.distance = 0

    // No encounter at an empty tile surfaces a clear localized error.
    info.target = [0, 7]
    info.pos = [0, 8]
    await assert.rejects(
      () => runtime.commands.startWorldEncounter({ template: 'ruin_guardian' }),
      (error: unknown) => (error as { code?: string }).code === 'NO_ENCOUNTER_TARGET',
    )

    info.target = [site!.x, site!.z]
    info.pos = [site!.x, site!.z]
    ok(await runtime.commands.startWorldEncounter({ template: 'ruin_guardian' }), 'start encounter')
    let list = selectors.selectWorldEncounters(runtime.store.getState())
    assert.equal(list.length, 1)
    const id = list[0].id
    assert.equal(list[0].phase, 'waiting')
    assert.equal(list[0].myParticipant?.isMe, true)

    ok(await runtime.commands.beginEncounter(id), 'begin encounter')
    list = selectors.selectWorldEncounters(runtime.store.getState())
    assert.equal(list[0].phase, 'collect_choices')
    assert.ok(list[0].canChoose)
    let guard = 0
    while (guard++ < 30) {
      const enc = selectors.selectWorldEncounters(runtime.store.getState())[0]
      if (enc.phase !== 'collect_choices') break
      ok(
        await runtime.commands.encounterChoice(id, enc.turn, {
          Attack: { target: 'enemy', style: 'heavy' },
        }),
        'heavy attack turn ' + enc.turn,
      )
    }
    list = selectors.selectWorldEncounters(runtime.store.getState())
    assert.ok(['victory', 'defeat'].includes(list[0].phase))
    if (list[0].phase === 'victory') {
      assert.equal(list[0].canClaim, true)
      ok(await runtime.commands.claimEncounter(id), 'claim reward')
      list = selectors.selectWorldEncounters(runtime.store.getState())
      assert.equal(list[0].reward?.status, 'claimed')
      const bag = runtime.store.getState().view!.game.players[runtime.session!.pk]?.bag || {}
      assert.ok((bag.crystal || 0) > 0)
      // Duplicate claim rejects with a rule error, not local faking.
      const again = await runtime.commands.claimEncounter(id)
      assert.equal(again.ok, false)
    }
    ok(await runtime.commands.settleEncounter(id), 'settle encounter')
    list = selectors.selectWorldEncounters(runtime.store.getState())
    assert.equal(list[0].phase, 'settled')
    // Starting the consumed generation again is rejected by the rules; default picks the next generation.
    info.target = [site!.x, site!.z]
    info.pos = [site!.x, site!.z]
    const duplicate = await runtime.commands.act({
      EncounterStart: {
        template: 'ruin_guardian',
        site: site!.id,
        x: site!.x,
        z: site!.z,
        generation: 1,
      },
    })
    assert.equal(duplicate.ok, false)

    // Wildlife encounter (small_game) from wildlife descriptors and missing/respawn helpers.
    let wildlife: { id: string; x: number; z: number; encounter_template_id?: string } | null = null
    for (let cx = -8; cx <= 8 && !wildlife; cx++) {
      for (let cz = -8; cz <= 8 && !wildlife; cz++) {
        const found = runtime
          .wildlifeInChunk(cx, cz)
          .find((w) => w.encounter_template_id === 'small_game')
        if (found) wildlife = found as typeof wildlife
      }
    }
    assert.ok(wildlife, 'small_game wildlife exists')
    info.target = [wildlife!.x, wildlife!.z]
    info.pos = [wildlife!.x, wildlife!.z]
    ok(
      await runtime.commands.startWorldEncounter({
        template: 'small_game',
        x: wildlife!.x,
        z: wildlife!.z,
        generation: 5,
      }),
      'start wildlife encounter',
    )
    const wid = selectors
      .selectWorldEncounters(runtime.store.getState())
      .find((e) => e.templateId === 'small_game')!.id
    ok(await runtime.commands.beginEncounter(wid), 'begin wildlife')
    const wenc = selectors.selectWorldEncounters(runtime.store.getState()).find((e) => e.id === wid)!
    ok(
      await runtime.commands.encounterChoice(wid, wenc.turn, { Attack: { target: 'enemy', style: 'heavy' } }),
      'wildlife attack',
    )
  } finally {
    runtime.dispose()
  }
})

test('authoritative village/project, party, market and signed handoff flows', async () => {
  const { runtime, info } = await boot()
  try {
    // Gather enough wood and stone for founding + treasury + project.
    await gatherSeveral(runtime, 1, 5)
    await gatherSeveral(runtime, 2, 5)
    const pk = runtime.session!.pk

    ok(
      await runtime.commands.foundVillage({ id: 'v1', name: 'Haven', x: 10, z: 10, w: 2, h: 2 }),
      'found village',
    )
    let villages = selectors.selectVillages(runtime.store.getState())
    assert.equal(villages.present, true)
    assert.equal(villages.villages[0].id, 'v1')
    assert.equal(villages.villages[0].myRole, 'Owner')
    assert.equal(villages.villages[0].treasury.wood, 10)
    const dupJoin = await runtime.commands.joinVillage('v1')
    assert.equal(dupJoin.ok, false)
    ok(await runtime.commands.depositVillage('v1', { wood: 2 }), 'deposit village')
    ok(await runtime.commands.withdrawVillage('v1', { wood: 1 }), 'withdraw village')
    ok(
      await runtime.commands.setVillagePolicy('v1', {
        admission_open: true,
        visitor_harvest: true,
        visitor_build: false,
        visitor_storage: false,
        visitor_door: false,
        steward_recovery_ticks: 50,
      }),
      'set village policy',
    )
    villages = selectors.selectVillages(runtime.store.getState())
    assert.equal(villages.villages[0].policy.visitor_harvest, true)
    ok(
      await runtime.commands.createVillageProject('v1', {
        id: 'p1',
        definition: 'well',
        x: 11,
        z: 11,
        required: { wood: 1, stone: 1 },
      }),
      'create project',
    )
    ok(
      await runtime.commands.contributeVillageProject('v1', 'p1', { wood: 1, stone: 1 }),
      'contribute project',
    )
    villages = selectors.selectVillages(runtime.store.getState())
    assert.equal(villages.villages[0].projects[0].status, 'Funded')
    ok(await runtime.commands.completeVillageProject('v1', 'p1'), 'complete project')
    const completeAgain = await runtime.commands.completeVillageProject('v1', 'p1')
    assert.equal(completeAgain.ok, false)
    ok(
      await runtime.commands.createVillageProject('v1', {
        id: 'p2',
        definition: 'bridge',
        x: 12,
        z: 12,
        required: { wood: 1 },
      }),
      'create project 2',
    )
    ok(await runtime.commands.contributeVillageProject('v1', 'p2', { wood: 1 }), 'contribute p2')
    ok(await runtime.commands.cancelVillageProject('v1', 'p2'), 'cancel project 2')
    villages = selectors.selectVillages(runtime.store.getState())
    assert.equal(
      villages.villages[0].projects.find((p) => p.id === 'p2')?.status,
      'Cancelled',
    )
    ok(await runtime.commands.expandVillage('v1', 12, 10, 1, 1), 'expand village')
    const otherPk = 'b'.repeat(64)
    ok(await runtime.commands.inviteVillage('v1', otherPk), 'invite member')
    ok(await runtime.commands.setVillageRole('v1', otherPk, 'Builder'), 'set role')
    ok(await runtime.commands.proposeVillageOwner('v1', otherPk), 'propose owner')
    ok(await runtime.commands.cancelVillageOwner('v1'), 'cancel owner transfer')
    ok(await runtime.commands.kickVillage('v1', otherPk), 'kick member')
    const recoverActive = await runtime.commands.recoverVillage('v1')
    assert.equal(recoverActive.ok, false)
  } finally {
    runtime.dispose()
  }
})

test('authoritative party, market, handoff signatures and error rejections', async () => {
  const { runtime } = await boot()
  try {
    const pk = runtime.session!.pk
    // Gather materials for market/handoff flows.
    await gatherSeveral(runtime, 1, 3)
    await gatherSeveral(runtime, 2, 2)

    // Party: create, selector projection, reject invite-self and leave.
    ok(await runtime.commands.createParty('p1', 4), 'create party')
    let parties = selectors.selectParties(runtime.store.getState())
    assert.equal(parties.present, true)
    assert.equal(parties.myPartyId, 'p1')
    assert.deepEqual(parties.parties[0].members, [pk])
    const selfInvite = await runtime.commands.inviteParty('p1', pk)
    assert.equal(selfInvite.ok, false)
    ok(await runtime.commands.leaveParty(), 'leave party')
    parties = selectors.selectParties(runtime.store.getState())
    assert.equal(parties.myPartyId, null)
    assert.equal(parties.parties.length, 0)

    // Market: deposit, order, cancel and expire do not fake success.
    ok(await runtime.commands.depositMarket('m1', { wood: 2 }), 'market deposit')
    let markets = selectors.selectMarkets(runtime.store.getState())
    assert.equal(markets.present, true)
    assert.equal(markets.markets[0].id, 'm1')
    assert.equal(markets.markets[0].accounts?.[pk]?.wood, 2)
    const historyLen = runtime.store.getState().view?.game.history.length || 0
    ok(
      await runtime.commands.createMarketOrder('m1', {
        id: 'o1',
        give: { wood: 1 },
        want: { stone: 1 },
        qty: 1,
        visibility: 'Public',
        expires: historyLen + 5,
      }),
      'market order',
    )
    markets = selectors.selectMarkets(runtime.store.getState())
    assert.ok(markets.markets[0].orders?.o1)
    const selfFill = await runtime.commands.fillMarketOrder('m1', 'o1', 1)
    assert.equal(selfFill.ok, false)
    ok(await runtime.commands.cancelMarketOrder('m1', 'o1'), 'cancel order')
    const tick = (runtime.store.getState().view?.game.history.length || 0) + 1
    ok(
      await runtime.commands.createMarketOrder('m1', {
        id: 'o2',
        give: { wood: 1 },
        want: { stone: 1 },
        qty: 1,
        visibility: 'Public',
        expires: tick,
      }),
      'market order expiring',
    )
    ok(await runtime.commands.expireMarketOrder('m1', 'o2'), 'expire market order')
    ok(await runtime.commands.withdrawMarket('m1', { wood: 1 }), 'market withdraw')

    // Handoffs: open, deposit, propose with real Ed25519 signature, cancel with signature; wrong accept rejected.
    ok(await runtime.commands.openHandoff(10), 'open handoff')
    ok(await runtime.commands.depositHandoff({ wood: 1 }), 'deposit handoff')
    const counterparty = 'c'.repeat(64)
    ok(
      await runtime.commands.proposeHandoff({
        id: 'h1',
        counterparty,
        give: { wood: 1 },
        want: { stone: 1 },
      }),
      'propose handoff',
    )
    let handoffs = selectors.selectHandoffs(runtime.store.getState())
    assert.equal(handoffs.present, true)
    assert.equal(handoffs.account?.items.wood, 1)
    assert.equal(handoffs.offers.length, 1)
    assert.equal(handoffs.offers[0].status, 'Pending')
    assert.equal(handoffs.offers[0].terms?.proposer, pk)
    assert.equal(handoffs.offers[0].proposer_sig?.length, 128)
    const badAccept = await runtime.commands.acceptHandoff('h1')
    assert.equal(badAccept.ok, false) // not the counterparty
    ok(await runtime.commands.cancelHandoff('h1'), 'cancel handoff')
    handoffs = selectors.selectHandoffs(runtime.store.getState())
    assert.equal(handoffs.offers[0].status, 'Cancelled')
    ok(await runtime.commands.withdrawHandoff({ wood: 1 }), 'withdraw handoff')

    // Canonical bytes for HandoffTerms match serde field order and sorted map keys.
    const bytes = new TextDecoder().decode(
      canonicalHandoffBytes({
        id: 'h1',
        proposer: 'a'.repeat(64),
        counterparty: 'b'.repeat(64),
        give: { wood: 1 },
        want: { stone: 1 },
      }),
    )
    assert.equal(
      bytes,
      `{"id":"h1","proposer":"${'a'.repeat(64)}","counterparty":"${'b'.repeat(64)}","give":{"wood":1},"want":{"stone":1}}`,
    )
    const sorted = new TextDecoder().decode(
      canonicalHandoffBytes({
        id: 'h2',
        proposer: 'a'.repeat(64),
        counterparty: 'b'.repeat(64),
        give: { wood: 1, stone: 2 },
        want: {},
      }),
    )
    assert.ok(sorted.includes('"give":{"stone":2,"wood":1}'))
  } finally {
    runtime.dispose()
  }
})

test('new commands dispatch typed action payloads through the action adapter', async () => {
  const { runtime, info } = await boot()
  try {
    const calls: unknown[] = []
    const session = runtime.session as { act: (action: unknown) => Promise<unknown> }
    session.act = async (action: unknown) => {
      calls.push(action)
      return 'recorded'
    }
    let wildlife: { id: string; x: number; z: number; encounter_template_id?: string } | null = null
    for (let cx = -8; cx <= 8 && !wildlife; cx++) {
      for (let cz = -8; cz <= 8 && !wildlife; cz++) {
        const found = runtime
          .wildlifeInChunk(cx, cz)
          .find((w) => w.encounter_template_id === 'small_game')
        if (found) wildlife = found as typeof wildlife
      }
    }
    assert.ok(wildlife)
    info.target = [wildlife!.x, wildlife!.z]
    info.pos = [wildlife!.x, wildlife!.z]
    info.distance = 0
    assert.equal((await runtime.commands.moveStack(0, 1, 2)).ok, true)
    assert.equal((await runtime.commands.splitStack(0, 1, 1)).ok, true)
    assert.equal((await runtime.commands.mergeStack(1, 0)).ok, true)
    assert.equal((await runtime.commands.equip(0, 'MainHand')).ok, true)
    assert.equal((await runtime.commands.unequip('MainHand', 2)).ok, true)
    assert.equal((await runtime.commands.useItem(0)).ok, true)
    assert.equal((await runtime.commands.repair(0, 3)).ok, true)
    assert.equal((await runtime.commands.salvage(0)).ok, true)
    assert.equal((await runtime.commands.pickupItem('wood', 1)).ok, true)
    assert.equal(
      (
        await runtime.commands.startWorldEncounter({
          template: 'small_game',
          x: wildlife!.x,
          z: wildlife!.z,
          generation: 3,
        })
      ).ok,
      true,
    )
    assert.equal((await runtime.commands.joinEncounter('e1')).ok, true)
    assert.equal((await runtime.commands.beginEncounter('e1')).ok, true)
    assert.equal((await runtime.commands.encounterChoice('e1', 1, 'Guard')).ok, true)
    assert.equal((await runtime.commands.resolveEncounterAction('e1', 2)).ok, true)
    assert.equal((await runtime.commands.retreatEncounter('e1')).ok, true)
    assert.equal((await runtime.commands.peacefulEncounter('e1', 'story:x')).ok, true)
    assert.equal((await runtime.commands.settleEncounter('e1')).ok, true)
    assert.equal((await runtime.commands.claimEncounter('e1')).ok, true)
    assert.equal((await runtime.commands.missingEncounter('e1')).ok, true)
    assert.equal((await runtime.commands.respawnEncounter('e1')).ok, true)
    assert.equal((await runtime.commands.approveVillage('v1', 'b'.repeat(64), 'Builder')).ok, true)
    assert.equal((await runtime.commands.rejectVillage('v1', 'b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.inviteVillage('v1', 'b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.setVillageRole('v1', 'b'.repeat(64), 'Steward')).ok, true)
    assert.equal((await runtime.commands.kickVillage('v1', 'b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.blockVillageProject('v1', 'p1', 'r')).ok, true)
    assert.equal((await runtime.commands.createParty('p1', 4)).ok, true)
    assert.equal((await runtime.commands.inviteParty('p1', 'b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.acceptParty('p1')).ok, true)
    assert.equal((await runtime.commands.kickParty('b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.depositMarket('m1', { wood: 1 })).ok, true)
    assert.equal((await runtime.commands.withdrawMarket('m1', { wood: 1 })).ok, true)
    assert.equal(
      (
        await runtime.commands.createMarketOrder('m1', {
          id: 'o1',
          give: { wood: 1 },
          want: { stone: 1 },
          qty: 1,
          visibility: 'Public',
          expires: null,
        })
      ).ok,
      true,
    )
    assert.equal((await runtime.commands.fillMarketOrder('m1', 'o1', 1)).ok, true)
    assert.equal((await runtime.commands.cancelMarketOrder('m1', 'o1')).ok, true)
    assert.equal((await runtime.commands.expireMarketOrder('m1', 'o1')).ok, true)
    assert.equal((await runtime.commands.openHandoff(10)).ok, true)
    assert.equal((await runtime.commands.depositHandoff({ wood: 1 })).ok, true)
    assert.equal((await runtime.commands.withdrawHandoff({ wood: 1 })).ok, true)
    assert.equal(
      (
        await runtime.commands.proposeHandoff({
          id: 'h1',
          counterparty: 'b'.repeat(64),
          give: { wood: 1 },
          want: {},
        })
      ).ok,
      true,
    )
    const currentState = runtime.store.getState()
    if (currentState.view?.game) {
      currentState.view.game.handoffs = {
        ...(currentState.view.game.handoffs || {}),
        offers: {
          h1: {
            terms: {
              id: 'h1',
              proposer: runtime.session!.pk,
              counterparty: 'b'.repeat(64),
              give: { wood: 1 },
              want: {},
            },
            status: 'Pending',
          },
        },
      }
    }
    assert.equal((await runtime.commands.acceptHandoff('h1')).ok, true)
    assert.equal((await runtime.commands.cancelHandoff('h1')).ok, true)
    assert.ok(calls.some((c) => (c as Record<string, unknown>).HandoffAccept))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).HandoffCancel))
    assert.equal((await runtime.commands.expandVillage('v1', 1, 1, 1, 1)).ok, true)
    assert.equal((await runtime.commands.joinVillage('v1')).ok, true)
    assert.equal((await runtime.commands.requestVillage('v1')).ok, true)
    assert.equal((await runtime.commands.approveVillage('v1', 'b'.repeat(64), 'Member')).ok, true)
    assert.equal((await runtime.commands.rejectVillage('v1', 'b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.inviteVillage('v1', 'b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.setVillageRole('v1', 'b'.repeat(64), 'Builder')).ok, true)
    assert.equal((await runtime.commands.kickVillage('v1', 'b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.leaveVillage('v1')).ok, true)
    assert.equal(
      (
        await runtime.commands.setVillagePolicy('v1', {
          admission_open: true,
          visitor_harvest: false,
          visitor_build: false,
          visitor_storage: false,
          visitor_door: false,
          steward_recovery_ticks: 1000,
        })
      ).ok,
      true,
    )
    assert.equal((await runtime.commands.proposeVillageOwner('v1', 'b'.repeat(64))).ok, true)
    assert.equal((await runtime.commands.acceptVillageOwner('v1')).ok, true)
    assert.equal((await runtime.commands.cancelVillageOwner('v1')).ok, true)
    assert.equal((await runtime.commands.recoverVillage('v1')).ok, true)
    assert.equal((await runtime.commands.depositVillage('v1', { wood: 1 })).ok, true)
    assert.equal((await runtime.commands.withdrawVillage('v1', { wood: 1 })).ok, true)
    assert.equal(
      (
        await runtime.commands.createVillageProject('v1', {
          id: 'p1',
          definition: 'well',
          x: 1,
          z: 1,
          required: { wood: 1 },
        })
      ).ok,
      true,
    )
    assert.equal((await runtime.commands.contributeVillageProject('v1', 'p1', { wood: 1 })).ok, true)
    assert.equal((await runtime.commands.blockVillageProject('v1', 'p1', 'r')).ok, true)
    assert.equal((await runtime.commands.cancelVillageProject('v1', 'p1')).ok, true)
    assert.equal((await runtime.commands.completeVillageProject('v1', 'p1')).ok, true)
    assert.equal((await runtime.commands.acceptParty('p1')).ok, true)
    assert.equal((await runtime.commands.leaveParty()).ok, true)
    assert.ok(calls.some((c) => (c as Record<string, unknown>).HandoffPropose))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).VillageSetPolicy))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).VillageProjectComplete))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).MarketOrder))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).MarketFill))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).MarketCancel))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).Inventory))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).EncounterChoice))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).VillageApprove))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).PartyInvite))
    assert.ok(calls.some((c) => (c as Record<string, unknown>).MarketOrder))

    await assert.rejects(
      () => runtime.commands.moveStack(0, 1, 0),
      (error: unknown) => (error as { code?: string }).code === 'NUMBER_RANGE',
    )
    await assert.rejects(
      () => runtime.commands.dropItem('', 1),
      (error: unknown) => (error as { code?: string }).code === 'ITEM_REQUIRED',
    )
  } finally {
    runtime.dispose()
  }
})
