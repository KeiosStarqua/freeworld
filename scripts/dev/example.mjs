// Generate a public, optional village from real signed actions with a disposable builder.
import fs from 'node:fs'
import { createEngine, newIdentity, sign } from '../../packages/wasm-bindings/src/core.js'
const domain = fs.readFileSync('artifacts/genesis/atlas', 'utf8')
const call = await createEngine(fs.readFileSync('artifacts/wasm/engine.wasm'), domain)
const builder = await newIdentity()
let state = call('reset')
async function act(action) {
  const p = await sign(builder, domain, 'haven', state.view.tip, action)
  state = call('try', { events: [p] })
  return state.view.tip
}
const grid = call('grid', { seed: state.view.game.realms.haven.seed })
await act({ Name: 'Mira' })
const used = new Set()
for (const [k, needed] of [
  [1, 7],
  [2, 5],
  [3, 3],
  [4, 3],
]) {
  let found = 0
  for (let x = 7; x < 22 && found < needed; x++)
    for (let z = 3; z < 29 && found < needed; z++) {
      if (grid[(z + 72) * 145 + 72 + x][1] !== k) continue
      await act({ Gather: [x, z] })
      found++
      used.add(x + ',' + z)
    }
  if (found !== needed) throw Error('Not enough materials on this seed')
}
for (const k of [
  'plank',
  'plank',
  'plank',
  'plank',
  'cloth',
  'cloth',
  'cloth',
  'lantern',
])
  await act({ Craft: k })
async function place(x, z, k, label = '') {
  if (grid[(z + 72) * 145 + 72 + x][1] && !used.has(x + ',' + z))
    await act({ Gather: [x, z] })
  await act({ Build: [x, z, k, label] })
}
await place(-3, 4, 'hall', 'Reed Landing')
await act({ Nation: 'Isles of Morning' })
await act({ Law: false })
await place(2, 5, 'hut')
await place(-1, 4, 'mill')
await place(-2, 5, 'farm')
await act({ Tend: [-2, 5] })
await act({ Tend: [-2, 5] })
await place(-2, 7, 'portal', 'ember')
await place(1, 5, 'beacon')
await place(2, 4, 'tent')
await act({
  Note: [-2, 7, 'The blue gate leads to Ember Reach. Return via Worlds.'],
})
await act({ Design: ['Sea Glass Totem', 0, 'crystal', 1] })
await act({ Offer: ['crystal', 1, 'wood', 1, 'A log for the ferryman'] })
fs.mkdirSync('examples', { recursive: true })
fs.writeFileSync(
  'examples/Reed-Landing.json',
  JSON.stringify({ domain, events: state.events }, null, 2),
)
console.log(
  'Verified village export with',
  state.events.length,
  'signed actions',
)
