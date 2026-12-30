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

interface Clock {
  value: number
}

function makeWindow() {
  const target = new EventTarget()
  return {
    addEventListener: target.addEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    fire(type: string, init: Record<string, unknown> = {}) {
      const event = new Event(type)
      for (const [k, v] of Object.entries(init)) {
        Object.defineProperty(event, k, { value: v })
      }
      target.dispatchEvent(event)
    },
  }
}

function baseOptions(
  world: MockContractWorld,
  clock: Clock,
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

async function openSession(
  world: MockContractWorld,
  clock: Clock,
  extra: Record<string, unknown> = {},
) {
  return session(() => {}, () => {}, baseOptions(world, clock, extra))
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

async function connected(store: { mode: string }, label: string): Promise<void> {
  await waitFor(() => store.mode.startsWith('Freenet'), label)
}

function hasVisitor(store: { state: { view: { visitors: Record<string, unknown> } } }, pk: string): boolean {
  return Object.hasOwn(store.state.view.visitors, pk)
}

interface SentHere {
  packet: { m: string; s: string }
  author: string
  domain: string
  realm: string
  seq: number
  x: number
  z: number
  yaw: number
}

function sentHere(world: MockContractWorld): SentHere[] {
  const out: SentHere[] = []
  for (const packet of world.packets.values()) {
    let body: unknown
    try {
      body = JSON.parse(packet.m)
    } catch {
      continue
    }
    if (
      !Array.isArray(body) ||
      body.length !== 5 ||
      !body[4] ||
      typeof body[4] !== 'object' ||
      !('Here' in (body[4] as Record<string, unknown>))
    ) {
      continue
    }
    const here = (body[4] as { Here: number[] }).Here
    if (!Array.isArray(here) || here.length !== 3) continue
    out.push({
      packet,
      domain: String(body[0]),
      author: String(body[1]),
      realm: String(body[2]),
      seq: Number(body[3]),
      x: here[0],
      z: here[1],
      yaw: here[2],
    })
  }
  return out
}

test('WSv1 heartbeat publishes region-scoped Here samples at moving 2Hz and idle 6s cadence', async () => {
  const world = new MockContractWorld()
  const clock: Clock = { value: BASE_TIME }
  const store = await openSession(world, clock)
  try {
    await connected(store, 'connected')
    assert.equal(store.regionalPresence, null)
    await store.heartbeat([0, 0], 0)
    await waitFor(() => world.sends === 1, 'first regional publish')
    const manager = store.regionalPresence as RegionalPresenceManager
    assert.ok(manager)
    assert.equal(manager.activeRegions().length, 9)
    assert.ok(
      manager.activeRegions().includes(
        regionForPosition(WORLD_ID, EPOCH, REALM, 0, 0).key,
      ),
    )
    const first = sentHere(world)[0]
    assert.equal(first.domain, DOMAIN)
    assert.equal(first.realm, REALM)
    assert.equal(first.x, 0)
    assert.equal(first.z, 0)
    assert.equal(String(first.seq).length, 13)

    // 20 caller updates over 2 seconds must stay <= 2 Hz (>= 500 ms apart).
    for (let i = 1; i <= 20; i++) {
      clock.value = BASE_TIME + i * 100
      await store.heartbeat([i * 0.25, 0], i)
    }
    await waitFor(() => !manager.publishPending, 'moving publish settle')
    const moving = sentHere(world)
      .filter((entry) => entry.author === store.pk)
      .sort((a, b) => a.seq - b.seq)
    assert.ok(moving.length >= 2 && moving.length <= 5, `moving publishes ${moving.length}`)
    for (let i = 1; i < moving.length; i++) {
      assert.ok(moving[i].seq - moving[i - 1].seq >= 500)
    }
    // Flush one known moving sample so the idle phase uses its exact position.
    clock.value += 1000
    await store.heartbeat([50, 50], 200)
    await waitFor(
      () =>
        !manager.publishPending &&
        manager.lastPublishedPosition?.x === 5000 &&
        manager.lastPublishedPosition?.z === 5000,
      'moving settle at 50,50',
    )
    const lastAt = manager.lastPublishedAt as number
    const sendsAfterMoving = world.sends

    // Idle samples stay quiet before 6 s and publish once at the 6 s mark.
    for (const delta of [100, 1000, 3000, 5000]) {
      clock.value = lastAt + delta
      await store.heartbeat([50, 50], 200)
    }
    await waitFor(() => !manager.publishPending, 'idle quiet settle')
    assert.equal(world.sends, sendsAfterMoving)
    clock.value = lastAt + 6000
    await store.heartbeat([50, 50], 200)
    await waitFor(() => world.sends === sendsAfterMoving + 1, 'idle heartbeat')
  } finally {
    store.close()
  }
})

test('presenceUpdate feeds moving regional samples at 2 Hz without local presence publish', async () => {
  const world = new MockContractWorld()
  const clock: Clock = { value: BASE_TIME }
  const store = await openSession(world, clock)
  try {
    await connected(store, 'connected')
    const localPublished = store.presence.stats.published
    for (let i = 1; i <= 8; i++) {
      clock.value = BASE_TIME + i * 250
      await store.presenceUpdate([i * 0.5, 0], i * 10)
    }
    const manager = store.regionalPresence as RegionalPresenceManager
    await waitFor(() => !manager.publishPending, 'presenceUpdate publish settle')
    const sent = sentHere(world).filter((entry) => entry.author === store.pk)
    assert.ok(sent.length >= 2 && sent.length <= 5, `moving publishes ${sent.length}`)
    for (let i = 1; i < sent.length; i++) {
      assert.ok(sent[i].seq - sent[i - 1].seq >= 500)
    }
    assert.equal(store.presence.stats.published, localPublished)
  } finally {
    store.close()
  }
})

test('WSv1 region interest adds new regions immediately and unsubscribes after hysteresis', async () => {
  const world = new MockContractWorld()
  const clock: Clock = { value: BASE_TIME }
  const store = await openSession(world, clock)
  try {
    await connected(store, 'connected')
    await store.heartbeat([0, 0], 0)
    const manager = store.regionalPresence as RegionalPresenceManager
    assert.ok(manager)
    const originRegion = regionForPosition(WORLD_ID, EPOCH, REALM, 0, 0).key
    const oldEdge = regionForPosition(WORLD_ID, EPOCH, REALM, -10, 0).key
    assert.ok(manager.activeRegions().includes(originRegion))
    assert.ok(manager.activeRegions().includes(oldEdge))
    const initialUnsubs = manager.stats.unsubscribed

    // Cross one region boundary: new regions subscribe, the dropped edge stays
    // held for the debounce window.
    clock.value += 100
    await store.heartbeat([1500, 0], 0)
    const movedRegion = regionForPosition(WORLD_ID, EPOCH, REALM, 1500, 0).key
    assert.ok(manager.activeRegions().includes(movedRegion))
    assert.ok(manager.activeRegions().includes(oldEdge))
    assert.equal(manager.stats.unsubscribed, initialUnsubs)

    // Return before the debounce expires: no churn/unsubscribe of the old edge.
    clock.value += 400
    await store.heartbeat([0, 0], 0)
    assert.ok(manager.activeRegions().includes(oldEdge))
    assert.equal(manager.stats.unsubscribed, initialUnsubs)

    // Leave again and wait past the debounce: the dropped edge unsubscribes.
    clock.value += 100
    await store.heartbeat([1500, 0], 0)
    clock.value += 1100
    await store.heartbeat([1500, 0], 0)
    await waitFor(() => !manager.activeRegions().includes(oldEdge), 'hysteresis unsubscribe')
    assert.ok(manager.stats.unsubscribed > initialUnsubs)
    assert.ok(manager.activeRegions().length <= manager.maxRegions)
  } finally {
    store.close()
  }
})

test('two WSv1 sessions converge visible visitors and hide across region transitions/expiry', async () => {
  const world = new MockContractWorld()
  const clock: Clock = { value: BASE_TIME }
  const [alice, bob] = await testIdentities('regional-store/converge', 2)
  const a = await openSession(world, clock, { identity: alice })
  const b = await openSession(world, clock, { identity: bob })
  try {
    await connected(a, 'a connected')
    await connected(b, 'b connected')
    await a.heartbeat([10, 10], 40)
    clock.value += 600
    await b.heartbeat([12, 12], 90)
    clock.value += 600
    await a.heartbeat([11, 11], 45)
    await waitFor(() => hasVisitor(a, bob.pk) && hasVisitor(b, alice.pk), 'mutual visitors')
    const bobEntry = a.state.view.visitors[bob.pk] as unknown[]
    assert.equal(bobEntry[1], REALM)
    assert.equal(bobEntry[2], 1200)
    assert.equal(bobEntry[3], 1200)
    const aliceEntry = b.state.view.visitors[alice.pk] as unknown[]
    assert.equal(aliceEntry[2], 1100)
    assert.equal(aliceEntry[3], 1100)

    // Alice moves far away: her view drops old-region visitors after leaving
    // the maintained region set.
    clock.value += 600
    await a.heartbeat([4000, 4000], 0)
    clock.value += 2000
    await a.heartbeat([4001, 4000], 0)
    await waitFor(() => !hasVisitor(a, bob.pk), 'alice hides bob across regions')
    const managerA = a.regionalPresence as RegionalPresenceManager
    assert.ok(!managerA.maintained.has(regionForPosition(WORLD_ID, EPOCH, REALM, 12, 12).key))

    // Bob still holds Alice's last sample until its 15 s UI-only expiry; a
    // heartbeat/tick after expiry hides it.
    clock.value = BASE_TIME + 20_000
    await b.heartbeat([12, 12], 90)
    await waitFor(() => !hasVisitor(b, alice.pk), 'bob hides expired alice')
    const managerB = b.regionalPresence as RegionalPresenceManager
    assert.ok(managerB.stats.expired >= 1)
  } finally {
    a.close()
    b.close()
  }
})

test('WSv1 reconnect replays dedup and a new session with the same identity replaces its sample', async () => {
  const world = new MockContractWorld()
  const clock: Clock = { value: BASE_TIME }
  const [alice, bob] = await testIdentities('regional-store/reconnect', 2)
  const a = await openSession(world, clock, { identity: alice })
  let b = await openSession(world, clock, { identity: bob })
  try {
    await connected(a, 'a connected')
    await connected(b, 'b connected')
    await a.heartbeat([10, 10], 40)
    clock.value += 600
    await b.heartbeat([12, 12], 90)
    clock.value += 600
    await a.heartbeat([11, 11], 45)
    await waitFor(() => {
      if (!hasVisitor(b, alice.pk)) return false
      const entry = b.state.view.visitors[alice.pk] as unknown[]
      return entry[2] === 1100
    }, 'bob sees alice latest')

    // Force Bob's socket offline and let it reconnect. Bootstrap GET presence
    // is not treated as fresh, so stale samples do not resurrect; a replayed
    // older sequence over the new connection is rejected as stale.
    const managerB = b.regionalPresence as RegionalPresenceManager
    const staleBefore = managerB.stats.stale
    const alicePackets = sentHere(world).filter((entry) => entry.author === alice.pk)
    const older = alicePackets[0]
    world.disconnectAll()
    await waitFor(() => b.mode.startsWith('Reconnecting') || b.mode.startsWith('Connecting'), 'bob reconnecting')
    await waitFor(() => b.mode.startsWith('Freenet'), 'bob reconnected')
    await waitFor(() => hasVisitor(b, alice.pk), 'bob still sees live alice after reconnect')
    const replay = await signRegionalHereSample(alice, {
      domain: DOMAIN,
      realm: REALM,
      seq: older.seq,
      x: older.x / 100,
      z: older.z / 100 + 0.5,
      yaw: older.yaw,
    })
    world.notify([replay.packet])
    await waitFor(() => managerB.stats.stale > staleBefore, 'old sequence replay deduped')

    // Close Bob and start a new session with the same identity and a newer
    // clock: Alice accepts the newer seq and updates the single visitor entry.
    b.close()
    clock.value += 5000
    b = await openSession(world, clock, { identity: bob })
    await connected(b, 'bob2 connected')
    await b.heartbeat([13, 13], 120)
    await waitFor(() => {
      if (!hasVisitor(a, bob.pk)) return false
      const entry = a.state.view.visitors[bob.pk] as unknown[]
      return entry[2] === 1300 && entry[3] === 1300
    }, 'new session sample replaces visitor')
    const managerA = a.regionalPresence as RegionalPresenceManager
    assert.ok(managerA.stats.handoffs >= 1 || managerA.stats.accepted >= 2)
  } finally {
    a.close()
    b.close()
  }
})

test('WSv1 opt-out stops publishing and caps bound visible regional visitors', async () => {
  const world = new MockContractWorld()
  const clock: Clock = { value: BASE_TIME }
  const [receiverId, s1Id, s2Id, s3Id] = await testIdentities('regional-store/caps', 4)
  const receiver = await openSession(world, clock, { identity: receiverId })
  const senders = [
    await openSession(world, clock, { identity: s1Id }),
    await openSession(world, clock, { identity: s2Id }),
    await openSession(world, clock, { identity: s3Id }),
  ]
  try {
    await connected(receiver, 'receiver connected')
    await receiver.heartbeat([100, 100], 0)
    const manager = receiver.regionalPresence as RegionalPresenceManager
    assert.ok(manager)
    manager.maxPerRegion = 2
    for (const sender of senders) await connected(sender, 'sender connected')
    for (const sender of senders) await sender.heartbeat([101, 101], 0)
    await waitFor(() => {
      const samples = manager.visibleSamples({ now: clock.value })
      return (
        samples.length === 2 &&
        manager.stats.overflowRejected + manager.stats.evicted >= 1
      )
    }, 'per-region cap overflow')
    const expected = senders
      .map((sender) => sender.pk)
      .sort()
      .slice(0, 2)
    assert.deepEqual(
      manager.visibleSamples({ now: clock.value }).map((sample) => sample.author).sort(),
      expected,
    )

    // Opting out stops regional publishing (including after opt-in resumes).
    for (const sender of senders) sender.close()
    receiver.presence.optOut()
    clock.value += 1000
    const sendsBeforeOptOut = sentHere(world).filter(
      (entry) => entry.author === receiver.pk,
    ).length
    await receiver.heartbeat([102, 102], 0)
    clock.value += 1000
    await receiver.heartbeat([103, 103], 0)
    const sendsDuringOptOut = sentHere(world).filter(
      (entry) => entry.author === receiver.pk,
    ).length
    assert.equal(sendsDuringOptOut, sendsBeforeOptOut)
    receiver.presence.optIn()
    receiver.presence.resumed = false
    clock.value += 1000
    await receiver.heartbeat([104, 104], 0)
    await waitFor(
      () => sentHere(world).filter((entry) => entry.author === receiver.pk).length === sendsBeforeOptOut + 1,
      'opt-in resumes publishing',
    )

    // Opted-out session option never publishes on heartbeat.
    const offWorld = new MockContractWorld()
    const offClock: Clock = { value: BASE_TIME }
    const off = await openSession(offWorld, offClock, {
      identity: receiverId,
      presence: { optedOut: true },
    })
    try {
      await connected(off, 'opted-out connected')
      await off.heartbeat([0, 0], 0)
      await new Promise((resolve) => setTimeout(resolve, 20))
      assert.equal(offWorld.sends, 0)
    } finally {
      off.close()
    }
  } finally {
    receiver.close()
    for (const sender of senders) sender.close()
  }
})
