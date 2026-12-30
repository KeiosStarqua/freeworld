// Automated long-loop gameplay soak against the real browser rules engine (WASM):
// scans canonical resources, gathers, crafts, builds, farms, eats, rests, uses
// chests and advances starter quests over hundreds of signed actions. Writes a
// sanitized JSON summary to verification/evidence/gameplay-v1/loop-soak.json.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createEngine, sign } from '../../packages/wasm-bindings/src/core.ts'
import { defaultWorld, gameDomain } from '../../packages/world-storage/src/index.ts'
import { testIdentity } from '../fixtures/identity.ts'

const wasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const world = defaultWorld()
const domain = gameDomain(world.worldId, world.epoch)
const identity = await testIdentity('gameplay-loop/soak')
const engine = await createEngine(wasm, domain)

let state = engine('reset', {})
let actions = 0
let rejected = 0
const rejectionReasons = new Map<string, number>()
const rejections: string[] = []
const latencies: number[] = []
const started = performance.now()

async function act(action: unknown, expect = true): Promise<boolean> {
  const parent = state.view.tip || 'root'
  const packet = await sign(identity, domain, 'haven', parent, action)
  const t0 = performance.now()
  try {
    const next = engine('try', { events: [packet] })
    latencies.push(performance.now() - t0)
    state = next
    actions++
    return true
  } catch (error) {
    latencies.push(performance.now() - t0)
    rejected++
    const reason = String(error)
    rejectionReasons.set(reason, (rejectionReasons.get(reason) || 0) + 1)
    const message = `${JSON.stringify(action)}: ${reason}`
    rejections.push(message)
    if (expect) throw Error(message)
    return false
  }
}

const me = () => state.view.game.players[identity.pk]
const bag = () => me()?.bag || {}
const survival = () => me()?.survival as { stamina?: number; hunger?: number } | undefined

await act({ Name: 'Loop Tester' })

// Scan canonical resources near spawn.
const resources: Record<number, Array<[number, number]>> = { 1: [], 2: [], 3: [], 4: [], 5: [] }
const dry: Array<[number, number]> = []
for (let x = -48; x <= 48; x++) {
  for (let z = -48; z <= 48; z++) {
    const tile = engine('tile', { x, z })
    if (resources[tile.resource]) resources[tile.resource]!.push([x, z])
    if (!tile.water && tile.height > 0 && tile.height < 64 && !tile.structure && !tile.resource)
      dry.push([x, z])
  }
}
// Fiber (cactus/reed vegetation) is sparse near spawn: find the nearest tiles by
// expanding the search ring (deterministic exploration step).
for (let r = 48; r <= 320 && resources[3]!.length < 4; r += 16) {
  for (let x = -r; x <= r; x++) {
    for (const z of [-r, r]) {
      const tile = engine('tile', { x, z })
      if (tile.resource === 3) resources[3]!.push([x, z])
    }
  }
  for (let z = -r + 1; z < r; z++) {
    for (const x of [-r, r]) {
      const tile = engine('tile', { x, z })
      if (tile.resource === 3) resources[3]!.push([x, z])
    }
  }
}
assert.ok(resources[1]!.length > 100 && resources[2]!.length > 50 && resources[5]!.length > 100)
assert.ok(resources[3]!.length >= 2, 'nearby fiber resource exists for cloth')
assert.ok(dry.length > 50)

const used = new Set<string>()
async function gather(code: number, expect = true): Promise<boolean> {
  const list = resources[code] || resources[1] || resources[5] || []
  for (const [x, z] of list) {
    const key = `${x},${z}`
    if (used.has(key)) continue
    used.add(key)
    return act({ Gather: [x, z] }, expect)
  }
  return false
}

// Early camp: wood/fiber -> cloth -> tent + farm -> bread -> rest restores stamina.
for (let i = 0; i < 5; i++) await gather(1)
for (let i = 0; i < 2; i++) await gather(3)
await act({ Craft: 'cloth' })
const [tentX, tentZ] = dry[0]!
await act({ Build: [tentX, tentZ, 'tent', ''] })
const [farmX, farmZ] = dry[1]!
await act({ Build: [farmX, farmZ, 'farm', ''] })
async function farmCycle(craftBread = true): Promise<void> {
  await act({ Tend: [farmX, farmZ] })
  await act({ Tend: [farmX, farmZ] })
  await act({ Reap: [farmX, farmZ] })
  if (craftBread && (bag().grain || 0) >= 2) await act({ Craft: 'bread' })
}
async function ensureStamina(min = 50): Promise<void> {
  for (let guard = 0; guard < 4; guard++) {
    if ((survival()?.stamina ?? 0) >= min) return
    if ((bag().bread || 0) < 1) {
      if ((survival()?.stamina ?? 0) < 8) return
      await farmCycle(false)
      while ((bag().grain || 0) >= 2 && (survival()?.stamina ?? 0) >= 2)
        await act({ Craft: 'bread' }, false)
    }
    if ((bag().bread || 0) >= 1) await act({ Rest: [tentX, tentZ] }, false)
  }
}
await farmCycle()
await act({ Rest: [tentX, tentZ] })

// Now tools, chest, quests and a longer loop.
for (let i = 0; i < 8; i++) await gather(1)
await ensureStamina(60)
for (let i = 0; i < 6; i++) await gather(2)
await ensureStamina(40)
await act({ Craft: 'axe' })
await act({ Craft: 'pick' })
await act({ Craft: 'plank' })
await act({ Craft: 'plank' })
const [chestX, chestZ] = dry[2]!
await act({ Build: [chestX, chestZ, 'chest', ''] })
await act({ ChestStore: { x: chestX, z: chestZ, item_id: 'wood', qty: 3 } })
await act({ ChestTake: { x: chestX, z: chestZ, item_id: 'wood', qty: 2 } })
const chestInv = state.view.game.realms.haven.containers[`${chestX},${chestZ}`]
const chestWood = Object.values(chestInv.slots || {}).reduce(
  (n: number, s: { item_id?: string; qty?: number }) =>
    n + (s.item_id === 'wood' ? s.qty || 0 : 0),
  0,
)
assert.equal(chestWood, 1, 'chest keeps the one un-taken wood')

const questIds = [
  'welcome_to_the_frontier',
  'first_tools',
  'a_place_to_rest',
  'food_for_tomorrow',
  'a_workshop',
]
for (const id of questIds) await act({ QuestAccept: id }, false)

// Long loop: gather, craft, farm, eat and rest across canonical resource tiles.
for (let cycle = 0; cycle < 24; cycle++) {
  // One farm cycle (6 stamina -> 3 grain -> 1.5 bread), craft breads, then
  // eat/rest as needed before the gather shift.
  if ((survival()?.stamina ?? 0) >= 8) await farmCycle(false)
  while ((bag().grain || 0) >= 2 && (survival()?.stamina ?? 0) >= 2)
    await act({ Craft: 'bread' }, false)
  if ((survival()?.hunger ?? 100) < 60 && (bag().bread || 0) >= 2)
    await act({ Eat: 'bread' })
  await ensureStamina(60)
  for (const code of [1, 2, 5, 3, 2, 1]) await gather(code, false)
  if ((bag().wood || 0) >= 2) await act({ Craft: 'plank' }, false)
  if ((me()?.inventory?.weight_100 ?? 0) > 2200 && (bag().plank || 0) > 0)
    await act(
      { ChestStore: { x: chestX, z: chestZ, item_id: 'plank', qty: bag().plank } },
      false,
    )
  if ((me()?.inventory?.weight_100 ?? 0) > 2200 && (bag().wood || 0) > 4)
    await act(
      { ChestStore: { x: chestX, z: chestZ, item_id: 'wood', qty: (bag().wood || 0) - 4 } },
      false,
    )
  if ((me()?.inventory?.weight_100 ?? 0) > 2200 && (bag().stone || 0) > 10)
    await act(
      { ChestStore: { x: chestX, z: chestZ, item_id: 'stone', qty: (bag().stone || 0) - 10 } },
      false,
    )
  if ((me()?.inventory?.weight_100 ?? 0) > 2200 && (bag().fiber || 0) > 4)
    await act(
      { ChestStore: { x: chestX, z: chestZ, item_id: 'fiber', qty: (bag().fiber || 0) - 4 } },
      false,
    )
  while ((bag().grain || 0) >= 2 && (survival()?.stamina ?? 0) >= 2)
    await act({ Craft: 'bread' }, false)
}
for (const id of questIds) await act({ QuestClaim: id }, false)

const elapsedMs = performance.now() - started
latencies.sort((a, b) => a - b)
const pct = (p: number) =>
  latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * p) - 1)] ?? 0

assert.equal(me()?.name, 'Loop Tester')
assert.ok(me()?.inventory, 'canonical inventory present')
assert.ok(me()?.progress, 'progress present')
assert.ok(actions >= 150, 'ran a substantial action loop')

const summary = {
  schema: 'freeworld.gameplay.v1.loop-soak',
  timestamp: new Date().toISOString(),
  domain,
  epoch: world.epoch,
  actions,
  rejected,
  rejectionReasons: Object.fromEntries([...rejectionReasons.entries()].sort()),
  resourceTilesTouched: used.size,
  elapsedMs: Math.round(elapsedMs),
  actionP50Ms: Math.round(pct(0.5) * 1000) / 1000,
  actionP95Ms: Math.round(pct(0.95) * 1000) / 1000,
  finalBag: bag(),
  finalSurvival: survival(),
  skills: me()?.progress?.skills,
  activeQuests: Object.keys(me()?.progress?.active_quests || {}),
  completedQuests: me()?.progress?.completed_quests,
  world: {
    cleared: (state.view.game.realms.haven.cleared as unknown as string[])?.length ?? 0,
    buildings: Object.keys(state.view.game.realms.haven.buildings || {}),
    containers: Object.keys(state.view.game.realms.haven.containers || {}),
  },
}
fs.mkdirSync('verification/evidence/gameplay-v1', { recursive: true })
fs.writeFileSync(
  'verification/evidence/gameplay-v1/loop-soak.json',
  JSON.stringify(summary, null, 2) + '\n',
)
console.log(JSON.stringify(summary, null, 2))
