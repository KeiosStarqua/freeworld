import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { MockContractWorld } from './mock-world.ts'
import { session } from '../../packages/world-client/src/store.ts'
import { testIdentities } from '../fixtures/identity.ts'
import {
  regionForPosition,
  signRegionalHereSample,
  type RegionalPresenceManager,
} from '../../packages/world-client/src/sync/regionalPresence.ts'

const WORLD_ID = 'ab'.repeat(8)
const EPOCH = 7
const DOMAIN = `freeworld/v1/ws1-${WORLD_ID}-e${EPOCH}`
const REALM = 'haven'
const BASE_TIME = 1_700_000_000_000
const engineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')

function makeWindow() {
  const target = new EventTarget()
  return {
    addEventListener: target.addEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  }
}

class FakeRegionalTransport {
  handlers = new Map<string, Set<(packet: unknown) => void>>()
  published: Array<{ regionKey: string; packet: { m: string; s: string } }> = []
  closed = false

  publish(regionKey: string, packet: { m: string; s: string }) {
    this.published.push({ regionKey, packet: { ...packet } })
    return Promise.resolve()
  }

  subscribe(regionKey: string, handler: (packet: unknown) => void) {
    let set = this.handlers.get(regionKey)
    if (!set) {
      set = new Set()
      this.handlers.set(regionKey, set)
    }
    set.add(handler)
    return () => {
      const current = this.handlers.get(regionKey)
      if (!current) return false
      current.delete(handler)
      if (!current.size) this.handlers.delete(regionKey)
      return true
    }
  }

  deliver(regionKey: string, packet: unknown): number {
    const set = this.handlers.get(regionKey)
    if (!set) return 0
    for (const handler of [...set]) handler(packet)
    return set.size
  }

  close() {
    this.closed = true
  }
}

function baseOptions(
  world: MockContractWorld,
  clock: { value: number },
  extra: Record<string, unknown> = {},
) {
  return {
    domain: DOMAIN,
    key: world.key,
    wasmBytes: engineWasm,
    location: {
      pathname: '/v1/contract/web/' + world.key,
      protocol: 'http:',
      host: '127.0.0.1:7510',
    },
    window: makeWindow(),
    BroadcastChannel: false,
    openTransport: world.openTransport,
    timeoutMs: 300,
    healthIntervalMs: 100000,
    minGetIntervalMs: 0,
    unrefTimers: true,
    skipLegacy: true,
    jitter: () => 0,
    now: () => clock.value,
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
    ...extra,
  }
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  label: string,
  timeoutMs = 5000,
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw Error('timed out waiting for ' + label)
}

test('WSv1 session publishes/hears regional presence via provided real transport (no game-log Here)', async () => {
  const world = new MockContractWorld()
  const clock = { value: BASE_TIME }
  const [alice, bob] = await testIdentities('regional-transport/real', 2)
  const fake = new FakeRegionalTransport()
  const store = await session(
    () => {},
    () => {},
    baseOptions(world, clock, { identity: alice, presence: { regionalTransport: fake } }),
  )
  try {
    await waitFor(() => store.mode.startsWith('Freenet'), 'connected')
    await store.heartbeat([10, 10], 40)
    await waitFor(() => fake.published.length >= 1, 'fake transport publish')
    const origin = regionForPosition(WORLD_ID, EPOCH, REALM, 10, 10)
    const first = fake.published[0]!
    assert.equal(first.regionKey, origin.key)
    assert.equal(JSON.parse(first.packet.m)[1], alice.pk)
    // Real transport does not use the shared game-log wire for presence.
    assert.equal(world.sends, 0)

    const manager = store.regionalPresence as RegionalPresenceManager
    assert.ok(manager)
    assert.equal(manager.activeRegions().length, 9)
    assert.ok(fake.handlers.has(origin.key))

    // Remote sample arrives through the transport subscription and updates visitors.
    const remote = await signRegionalHereSample(bob, {
      domain: DOMAIN,
      realm: REALM,
      seq: BASE_TIME + 100,
      x: 12,
      z: 12,
      yaw: 90,
    })
    assert.ok(fake.deliver(origin.key, remote.packet) > 0)
    await waitFor(() => Object.hasOwn(store.state.view.visitors, bob.pk), 'remote visitor')
    const entry = store.state.view.visitors[bob.pk] as unknown[]
    assert.equal(entry[1], REALM)
    assert.equal(entry[2], 1200)
    assert.equal(entry[3], 1200)

    // Game-log Here packets are ignored when a real transport is active.
    const stale = await signRegionalHereSample(bob, {
      domain: DOMAIN,
      realm: REALM,
      seq: BASE_TIME + 200,
      x: 13,
      z: 13,
      yaw: 90,
    })
    world.notify([stale.packet])
    await new Promise((resolve) => setTimeout(resolve, 30))
    const after = store.state.view.visitors[bob.pk] as unknown[]
    assert.equal(after[2], 1200)
  } finally {
    store.close()
  }
  // Store disposal closes its manager subscriptions but never the external transport.
  assert.equal(fake.closed, false)
  assert.equal(fake.handlers.size, 0)
})

test('WSv1 provided regional transport works while the game-log wire is offline', async () => {
  const world = new MockContractWorld()
  world.online = false
  const clock = { value: BASE_TIME }
  const [alice] = await testIdentities('regional-transport/offline-wire', 1)
  const fake = new FakeRegionalTransport()
  const store = await session(
    () => {},
    () => {},
    baseOptions(world, clock, { identity: alice, presence: { regionalTransport: fake } }),
  )
  try {
    await store.heartbeat([0, 0], 0)
    await waitFor(() => fake.published.length >= 1, 'publish without wire')
    const manager = store.regionalPresence as RegionalPresenceManager
    assert.ok(manager)
    assert.ok(manager.activeRegions().includes(regionForPosition(WORLD_ID, EPOCH, REALM, 0, 0).key))
  } finally {
    store.close()
  }
})
