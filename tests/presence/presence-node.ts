// Live local-node integration for the per-region presence contract
// (not part of `node --test`). Driven by scripts/freenet/test-presence-node.sh.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  PresenceContractTransport,
  WorldStorageNode,
  encodePresenceParams,
} from '../../packages/world-storage/src/index.ts'
import {
  regionKeyFor,
  signRegionalHereSample,
} from '../../packages/world-client/src/sync/regionalPresence.ts'
import { testIdentities } from '../fixtures/identity.ts'

const PORT = process.env.FW_PORT
assert.ok(PORT, 'FW_PORT required')
const url = `ws://127.0.0.1:${PORT}/v1/contract/command`
const wasm = new Uint8Array(fs.readFileSync('artifacts/wasm/world-presence.wasm'))
const WORLD = 'ab'.repeat(8)
const EPOCH = 7
const REALM = 'haven'
const DOMAIN = `freeworld/v1/ws1-${WORLD}-e${EPOCH}`
const decoder = new TextDecoder()
const T0 = 1_800_000_000_000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(predicate: () => boolean | Promise<boolean>, label: string, timeoutMs = 20000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await sleep(100)
  }
  throw Error('timed out: ' + label)
}

function makeNode() {
  return new WorldStorageNode({
    url,
    persistent: true,
    timeoutMs: 15000,
    maxInFlight: 4,
    maxQueue: 64,
    reconnectAttempts: 2,
    reconnectBaseMs: 100,
    reconnectMaxMs: 2000,
  })
}

async function readEvents(node: WorldStorageNode, params: Uint8Array) {
  const bytes = await node.get(wasm, params)
  if (!bytes || !bytes.length) return [] as Array<{ m: string; s: string }>
  try {
    const parsed = JSON.parse(decoder.decode(bytes))
    return Array.isArray(parsed?.events) ? parsed.events : []
  } catch {
    return []
  }
}

const nodeA = makeNode()
const nodeB = makeNode()
const a = new PresenceContractTransport({ node: nodeA, wasm, worldId: WORLD, epoch: EPOCH })
const b = new PresenceContractTransport({ node: nodeB, wasm, worldId: WORLD, epoch: EPOCH })
const [alice, bob] = await testIdentities('presence/node', 2)
const r1 = regionKeyFor(WORLD, EPOCH, REALM, 0, 0)
const r2 = regionKeyFor(WORLD, EPOCH, REALM, 1, 0)
const p1 = encodePresenceParams({ worldIdPrefix16: WORLD, epoch: EPOCH, realm: REALM, rx: 0, rz: 0 })
const p2 = encodePresenceParams({ worldIdPrefix16: WORLD, epoch: EPOCH, realm: REALM, rx: 1, rz: 0 })
const offs: Array<() => boolean> = []

try {
  const sample = async (
    identity: typeof alice,
    seq: number,
    x: number,
    z: number,
    yaw: number,
  ) =>
    (
      await signRegionalHereSample(identity, {
        domain: DOMAIN,
        realm: REALM,
        seq,
        x,
        z,
        yaw,
      })
    ).packet

  const alice1 = await sample(alice, T0, 0, 0, 0)
  await a.publish(r1, alice1)
  await until(async () => (await readEvents(nodeB, p1)).some((e) => e.m === alice1.m), 'p1 persisted')
  console.log('OK: publish created region contract via PUT')

  // Subscriber baseline must not deliver the already-persisted sample.
  const got1: Array<{ m: string; s: string }> = []
  offs.push(await b.subscribe(r1, (packet) => got1.push(packet as { m: string; s: string })))
  await sleep(500)
  assert.equal(got1.length, 0, 'baseline did not deliver persisted sample')
  console.log('OK: subscribe baseline suppresses persisted sample')

  const alice2 = await sample(alice, T0 + 1000, 1, 1, 45)
  await a.publish(r1, alice2)
  await until(() => got1.some((e) => e.m === alice2.m), 'newer sample delivered')
  assert.ok(!got1.some((e) => e.m === alice1.m), 'old sample not delivered')
  const state1 = await readEvents(nodeB, p1)
  assert.equal(state1.length, 1, 'newer sample overrides same author')
  assert.equal(state1[0]!.m, alice2.m)
  console.log('OK: newer sample delivered and overrides old state')

  // Second region is an independent contract with its own subscription.
  // Create it first (matching the contract-per-region lifecycle), then subscribe.
  const aliceR2Seed = await sample(alice, T0 + 1900, 1500, 0, 80)
  await a.publish(r2, aliceR2Seed)
  await until(async () => (await readEvents(nodeB, p2)).some((e) => e.m === aliceR2Seed.m), 'region2 seeded')
  const got2: Array<{ m: string; s: string }> = []
  offs.push(await b.subscribe(r2, (packet) => got2.push(packet as { m: string; s: string })))
  await sleep(500)
  assert.equal(got2.length, 0, 'region2 baseline suppresses seed')
  const aliceR2 = await sample(alice, T0 + 2000, 1501, 0, 90)
  await a.publish(r2, aliceR2)
  await until(() => got2.some((e) => e.m === aliceR2.m), 'region2 delivery')
  assert.ok(!got1.some((e) => e.m === aliceR2.m), 'region1 handler did not receive region2 packet')
  assert.ok((await readEvents(nodeB, p1)).every((e) => e.m !== aliceR2.m && e.m !== aliceR2Seed.m))
  assert.ok((await readEvents(nodeB, p2)).some((e) => e.m === aliceR2.m))
  console.log('OK: second region contract is independent')

  // Second author joins region1; state holds both authors.
  const bob1 = await sample(bob, T0 + 3000, 2, 2, 180)
  await a.publish(r1, bob1)
  await until(() => got1.some((e) => e.m === bob1.m), 'second author delivered')
  const stateBoth = await readEvents(nodeB, p1)
  assert.equal(stateBoth.length, 2)
  assert.ok(stateBoth.some((e) => e.m === alice2.m))
  assert.ok(stateBoth.some((e) => e.m === bob1.m))
  console.log('OK: second author delivered; state holds both authors')

  for (const off of offs.splice(0)) off()
  console.log('Presence node integration passed')
} finally {
  for (const off of offs.splice(0)) {
    try {
      off()
    } catch {}
  }
  await Promise.allSettled([a.close(), b.close()])
  await Promise.allSettled([nodeA.close(), nodeB.close()])
}
process.exit(0)
