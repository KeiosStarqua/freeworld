import fs from 'node:fs'
import assert from 'node:assert/strict'
import { connect } from '../packages/freenet-client/src/network.ts'
import { newIdentity, sign, createEngine } from '../packages/wasm-bindings/src/core.ts'
const domain = fs.readFileSync('artifacts/genesis/atlas', 'utf8'),
  key = fs.readFileSync('artifacts/keys/key', 'utf8').trim()
const url = 'ws://127.0.0.1:' + process.env.FW_PORT + '/v1/contract/command'
const received = []
const a = await connect(url, key, () => {}),
  b = await connect(url, key, (events) => received.push(...events))
const alice = await newIdentity(),
  bob = await newIdentity()
const p = await sign(alice, domain, 'haven', 'root', { Gather: [0, 7] })
const q = await sign(bob, domain, 'haven', 'root', { Gather: [2, 7] })
const engine = await createEngine(fs.readFileSync('artifacts/wasm/engine.wasm'), domain)
const capture = async (name) =>
  fs.writeFileSync(process.env.FW_NODE_DIR + '/' + name, await b.read())
await a.send([p])
await capture('one')
await b.send([q])
await a.send([p])
await capture('two')
const state = await a.pull()
assert.equal(state.length, 2)
const view = engine('reset', { events: state }).view
assert.equal(view.game.players[bob.pk].bag.stone, 3)
assert.equal(view.game.players[alice.pk].bag.wood, 3)
for (let i = 0; i < 40 && !received.some((e) => e.s === p.s); i++)
  await new Promise((r) => setTimeout(r, 100))
assert(
  received.some((e) => e.s === p.s),
  'subscription notification missing',
)
console.log(
  'OK: two Freenet connections, signed writes, notification, replay and idempotence',
)
await assert.rejects(a.send([{ ...p, s: '0'.repeat(128) }]))
assert.equal((await b.pull()).length, 2)
console.log('OK: invalid signature rejected by node')
// Send concurrent purchases as one delta. Both browser and node must
// project exactly one winner. Save the actual network result for fdev.
const group = []
let current = view
const issue = async (person, cmd, parent = current.tip) => {
  const packet = await sign(person, domain, 'haven', parent, cmd)
  current = engine('merge', { events: [packet] }).view
  group.push(packet)
  return current.tip
}
const cara = await newIdentity()
await issue(cara, { Gather: [-3, 9] })
const offer = await issue(alice, {
  Offer: ['wood', 2, 'stone', 1, 'A dry dock'],
})
await issue(bob, { Buy: offer })
await issue(cara, { Buy: offer }, offer)
await issue(cara, { Realm: ['Foam', 1248, 2, 3, false] })
await issue(alice, { Design: ['Ruby Tower', 2, 'wood', 1] })
await issue(bob, { Here: [220, 830, 45] }, String(Date.now()))
await a.send(group.reverse())
await capture('three')
const final = JSON.parse(new TextDecoder().decode(await b.read()))
const result = engine('reset', { events: final.events }).view
assert.deepEqual(result, current)
assert.equal(Object.keys(result.rejected).length, 1)
assert.equal(result.game.players[alice.pk].bag.stone, 1)
assert.equal(Object.keys(result.game.realms).length, 3)
assert.equal(Object.keys(result.visitors).length, 1)
console.log(
  'OK: concurrent buyers, one settlement, one rejection, presence and community creations',
)
a.close()
b.close()
process.exit(0)
