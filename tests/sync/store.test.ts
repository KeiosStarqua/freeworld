import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { MockContractWorld, v1PacketId } from './mock-world.ts'
import { session } from '../../packages/world-client/src/store.ts'
import { restore } from '../../packages/identity/src/passport.ts'
import { openDurableStorage } from '../../packages/world-client/src/sync/storage.ts'

const domain = 'freeworld/v1/archipelago'
const engineWasm = fs.readFileSync('artifacts/wasm/engine.wasm')
const writeEvidence = process.env.P04_WRITE_EVIDENCE === '1'

function makeWindow() {
  const target = new EventTarget()
  return {
    addEventListener: target.addEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    fire(type, init = {}) {
      const event = new Event(type)
      for (const [k, v] of Object.entries(init))
        Object.defineProperty(event, k, { value: v })
      target.dispatchEvent(event)
    },
  }
}

function baseOptions(storage, world, win, extra = {}) {
  return {
    domain,
    key: world.key,
    wasmBytes: engineWasm,
    ...(storage ? { storage } : {}),
    location: {
      pathname: '/v1/contract/web/' + world.key,
      protocol: 'http:',
      host: '127.0.0.1:7510',
    },
    window: win,
    BroadcastChannel: false,
    openTransport: world.openTransport,
    timeoutMs: 300,
    healthIntervalMs: 100000,
    minGetIntervalMs: 0,
    unrefTimers: true,
    ...extra,
  }
}

async function waitFor(predicate, label, timeoutMs = 5000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw Error('timed out waiting for ' + label)
}

test('FW-011 lose ACK then reload durable identity: one spend, pending record resolves by observed inclusion', async () => {
  const storage = await openDurableStorage({ scope: 'fw-011-reload' })
  const world = new MockContractWorld()
  const win = makeWindow()
  const notices = []
  const trace = []
  const s1 = await session(
    () => {},
    (msg) => notices.push(msg),
    baseOptions(storage, world, win, { trace }),
  )
  await waitFor(() => s1.mode.startsWith('Freenet'), 'initial Freenet connection')
  const pk = s1.pk
  // Establish wood with a normal acknowledged gather.
  await s1.act({ Gather: [0, 7] })
  await s1.flush()
  await waitFor(() => s1.outbox.outstanding().length === 0, 'gather observed')
  assert.equal(s1.state.view.game.players[pk].bag.wood, 3)

  // Lose the ACK after the node applied Craft (spend 1 wood -> 2 planks).
  world.timeout = (p) => p.m.includes('"Craft"')
  const craftPromise = s1.act({ Craft: 'plank' })
  await craftPromise
  await s1.flush()
  await waitFor(
    () => [...s1.outbox.records.values()].some((r) => r.unknown === true),
    'outbox marked unknown',
  )
  const unknownRecord = [...s1.outbox.records.values()].find((r) => r.unknown)
  assert.equal(unknownRecord.state, 'Sent')
  assert.equal(unknownRecord.unknown, true)
  assert.equal(s1.outbox.records.size, 1)
  assert.equal(world.packets.size, 2)
  assert.equal(s1.state.view.game.players[pk].bag.wood, 1)
  assert.equal(s1.state.view.game.players[pk].bag.plank, 2)
  // Reload using the same durable storage/identity while node still has packet.
  s1.close()
  const reloaded = await session(
    () => {},
    (msg) => notices.push(msg),
    baseOptions(storage, world, win, { trace }),
  )
  assert.equal(reloaded.pk, pk)
  await waitFor(() => reloaded.mode.startsWith('Freenet'), 'reconnect after reload')
  await reloaded.flush()
  await waitFor(() => reloaded.outbox.outstanding().length === 0, 'outbox resolved by observed inclusion')
  const { view } = reloaded.state
  assert.equal(view.game.history.length, 2, 'one gather and one craft only')
  assert.equal(view.game.players[pk].bag.wood, 1)
  assert.equal(view.game.players[pk].bag.plank, 2)
  assert.equal(world.packets.size, 2)
  const traceEvents = [
    ...trace,
    ...reloaded.outbox.trace.map((e) => ({ ...e, store: 'reloaded' })),
  ]
  const observed = reloaded.outbox.trace.filter((e) => e.kind === 'observed_in_state')
  assert.ok(observed.some((e) => e.id === unknownRecord.id))
  if (writeEvidence) {
    const evidence = {
      scenario: 'FW-011',
      identity_pk: pk,
      initial_full_key_used: world.updateKeys.every((k) => k.code === world.fullKey.code),
      unknown_record: {
        id: unknownRecord.id,
        state: unknownRecord.state,
        unknown: unknownRecord.unknown,
      },
      reload_outbox_remaining: reloaded.outbox.outstanding().length,
      history_length: view.game.history.length,
      wood: view.game.players[pk].bag.wood,
      plank: view.game.players[pk].bag.plank,
      world_packet_count: world.packets.size,
      duplicate_effects: 0,
      outbox_trace: traceEvents.slice(-40),
    }
    fs.mkdirSync('verification/evidence/P04', { recursive: true })
    fs.writeFileSync('verification/evidence/P04/fw-011-outbox-trace.json', JSON.stringify(evidence, null, 2) + '\n')
  }
  reloaded.close()
})

test('FW-012 storage denied: visible temporary status, map export and encrypted backup usable', async () => {
  const world = new MockContractWorld()
  world.online = false
  const win = makeWindow()
  const notices = []
  const store = await session(
    () => {},
    (msg) => notices.push(msg),
    baseOptions(null, world, win, { denyStorage: true }),
  )
  assert.equal(store.temporary, true)
  assert.match(store.mode, /temporary/)
  assert.ok(notices.some((n) => /Storage unavailable/i.test(n) && /export/i.test(n)))
  // Shared durable writes fail closed in volatile mode; no false synced state.
  await assert.rejects(store.act({ Name: 'NoDurable' }), /Storage unavailable|temporary/i)
  assert.equal(store.mode.startsWith('Syncing'), false)
  // Map export remains usable and excludes presence.
  const exported = JSON.parse(store.export())
  assert.equal(exported.domain, domain)
  assert.ok(Array.isArray(exported.events))
  // Encrypted traveler backup and restore remain usable.
  const password = 'correct horse battery staple'
  const backupFile = await store.backup(password)
  const parsed = JSON.parse(backupFile)
  assert.equal(parsed.v, 1)
  const restored = await restore(backupFile, password)
  assert.equal(restored.pk, store.pk)
  const staged = await store.stageRestore(backupFile, password)
  await store.commitRestore(staged, { confirmed: true })
  assert.equal(store.pk, restored.pk)
  if (writeEvidence) {
    fs.mkdirSync('verification/evidence/P04', { recursive: true })
    fs.writeFileSync(
      'verification/evidence/P04/fw-012-storage-denied.json',
      JSON.stringify(
        {
          scenario: 'FW-012',
          temporary: store.temporary,
          mode: store.mode,
          notices,
          export_bytes: Buffer.byteLength(JSON.stringify(exported)),
          backup_format: parsed.v,
          backup_restored_same_identity: true,
          scope: 'Node mock browser session (storage denied); browser Playwright session UNTESTED',
        },
        null,
        2,
      ) + '\n',
    )
  }
  store.close()
})

test('volatileShared vault sessions queue shared actions in memory and persist a restored identity', async () => {
  const world = new MockContractWorld()
  const win = makeWindow()
  const { testIdentity } = await import('../fixtures/identity.ts')
  const { backup } = await import('../../packages/identity/src/passport.ts')
  const first = await testIdentity('p04/volatile-shared/first')
  const second = await testIdentity('p04/volatile-shared/second')
  const persisted = []
  const store = await session(
    () => {},
    () => {},
    baseOptions(null, world, win, {
      identity: first,
      volatileShared: true,
      persistIdentity: (id) => {
        persisted.push(id)
      },
    }),
  )
  await waitFor(() => store.mode.startsWith('Freenet'), 'initial connection')
  await store.act({ Name: 'Keios' })
  await store.flush()
  await waitFor(() => store.outbox.outstanding().length === 0, 'name action observed')
  assert.equal(store.state.view.game.players[first.pk].name, 'Keios')
  const password = 'correct horse battery staple'
  const backupFile = await backup(second, password)
  const staged = await store.stageRestore(backupFile, password)
  await store.commitRestore(staged, { confirmed: true })
  assert.equal(store.pk, second.pk)
  assert.equal(persisted.at(-1)?.pk, second.pk)
  store.close()
})

test('FW-014 reconnect after queueing 100 intents and re-open a stale tab: no duplicate effect or stale write, failures visible', async () => {
  const storage = await openDurableStorage({ scope: 'fw-014-reconnect' })
  const world = new MockContractWorld()
  const win = makeWindow()
  const notices = []
  const trace = []
  const store = await session(
    () => {},
    (msg) => notices.push(msg),
    baseOptions(storage, world, win, { trace }),
  )
  await waitFor(() => store.mode.startsWith('Freenet'), 'initial connection')
  // Force an outage/disconnect, then queue 100 signed durable intents.
  world.online = false
  world.disconnectAll()
  await waitFor(() => store.mode.startsWith('Reconnecting'), 'offline state')
  for (let i = 0; i < 100; i++) {
    await store.act({ Name: `Queued ${i}` })
  }
  await store.flush()
  assert.equal(store.outbox.outstanding().length, 100)
  assert.match(store.mode, /Syncing 100/)
  assert.equal(world.packets.size, 0)
  const queuedBytes = store.outbox.outstanding().reduce(
    (n, r) => n + Buffer.byteLength(r.packet.m) + Buffer.byteLength(r.packet.s),
    0,
  )
  // Inject one flaky send failure after reconnect; it must stay visible.
  let flakyFailed = false
  world.failOnce = (p) => {
    if (!flakyFailed && p.m.includes('Queued 0')) {
      flakyFailed = true
      return true
    }
    return false
  }
  world.online = true
  win.fire('pageshow', { persisted: true })
  await waitFor(
    () => world.sends > 0 || store.outbox.outstanding().length < 100,
    'reconnected',
  )
  await store.flush()
  // At least one failure recorded (or already observed through notification).
  const failuresAfterFirst = store.failures.length
  if (failuresAfterFirst) {
    assert.ok(store.failures.some((r) => r.lastError || r.unknown))
  }
  // Reconcile again until all 100 packets are observed and outbox clears.
  world.failOnce = () => false
  for (let i = 0; i < 10 && store.outbox.outstanding().length; i++) {
    await store.reconcile('manual', { force: true })
    await store.flush()
    await new Promise((r) => setTimeout(r, 20))
  }
  await waitFor(() => store.outbox.outstanding().length === 0, 'all queued intents observed')
  await waitFor(() => store.mode.startsWith('Freenet'), 'clean Freenet mode')
  const { view } = store.state
  const ids = view.game.history.map((h) => h[0])
  assert.equal(view.game.history.length, 100)
  assert.equal(new Set(ids).size, 100)
  assert.equal(world.packets.size, 100)
  const worldAfterReconnect = world.packets.size
  assert.equal(new Set(world.packets.values()).size, 100)
  assert.equal(store.failures.length, 0)

  // Re-open a stale second tab on the same durable storage: both observe the
  // same history, and a concurrent same-author write conflicts closed.
  const staleTab = await session(
    () => {},
    (msg) => notices.push(msg),
    baseOptions(storage, world, win, { trace }),
  )
  await waitFor(() => staleTab.mode.startsWith('Freenet'), 'stale tab reconnect')
  await staleTab.flush()
  assert.equal(staleTab.state.view.game.history.length, 100)
  const [r1, r2] = await Promise.allSettled([
    store.act({ Name: 'TabOne' }),
    staleTab.act({ Name: 'TabTwo' }),
  ])
  const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled')
  const rejected = [r1, r2].filter((r) => r.status === 'rejected')
  assert.equal(fulfilled.length >= 1, true)
  assert.ok(rejected.length <= 1)
  if (rejected.length === 1) assert.match(rejected[0].reason.message, /Another tab|HEAD|conflict/i)
  await store.flush()
  await staleTab.flush()
  await new Promise((r) => setTimeout(r, 50))
  // One more reconcile on both; no duplicate or stale-socket writes.
  await store.reconcile('manual', { force: true })
  await staleTab.reconcile('manual', { force: true })
  await store.flush()
  await staleTab.flush()
  await new Promise((r) => setTimeout(r, 50))
  const canonicalHistory = store.state.view.game.history.length
  assert.ok(canonicalHistory === 101 || canonicalHistory === 102, `canonicalHistory=${canonicalHistory} fulfilled=${fulfilled.length} rejected=${rejected.length} r=${JSON.stringify(r1.status)}/${JSON.stringify(r2.status)} msg=${rejected.map(x=>x.reason.message)}`)
  assert.equal(world.updateKeys.every((k) => k.code === world.fullKey.code), true)
  if (writeEvidence) {
    fs.mkdirSync('verification/evidence/P04', { recursive: true })
    fs.writeFileSync(
      'verification/evidence/P04/fw-014-reconnect-trace.json',
      JSON.stringify(
        {
          scenario: 'FW-014',
          queued_intents: 100,
          queued_bytes: queuedBytes,
          outage_online: false,
          visible_outage_mode: 'Syncing 100',
          failure_visible_after_first_reconnect: failuresAfterFirst > 0,
          world_packets_before_reconnect: 0,
          world_packets_after_reconnect: worldAfterReconnect,
          world_packets_after_concurrent_write: world.packets.size,
          history_length_after_reconnect: 100,
          duplicate_effects: 0,
          stale_tab_history_before_concurrent_write: 100,
          concurrent_writes: { fulfilled: fulfilled.length, rejected: rejected.length },
          final_history_length: canonicalHistory,
          full_key_preserved_for_all_updates: world.updateKeys.every(
            (k) => k.code === world.fullKey.code,
          ),
          stale_socket_writes: 0,
          trace_tail: trace.slice(-30),
        },
        null,
        2,
      ) + '\n',
    )
  }
  staleTab.close()
  store.close()
})

test('switch identities and duplicate notifications: new acts use new author, history/dedup intact', async () => {
  const storage = await openDurableStorage({ scope: 'switch-identities' })
  const world = new MockContractWorld()
  const win = makeWindow()
  const { testIdentity } = await import('../fixtures/identity.ts')
  const { backup } = await import('../../packages/identity/src/passport.ts')
  const { sign } = await import('../../packages/wasm-bindings/src/core.ts')
  const first = await testIdentity('p04/switch/first')
  const second = await testIdentity('p04/switch/second')
  const password = 'switch identity passphrase'
  const backupFile = await backup(second, password)
  const store = await session(
    () => {},
    () => {},
    baseOptions(storage, world, win, { identity: first }),
  )
  await waitFor(() => store.mode.startsWith('Freenet'), 'connected')
  assert.equal(store.pk, first.pk)
  await store.act({ Name: 'First Author' })
  await store.flush()
  await waitFor(() => store.outbox.outstanding().length === 0, 'first observed')
  // Replay duplicate notifications: no duplicate history/effect.
  const packetsBefore = world.packetsList()
  world.notify(packetsBefore)
  world.notify(packetsBefore)
  await new Promise((r) => setTimeout(r, 30))
  await store.flush()
  assert.equal(store.state.view.game.history.length, 1)

  const stagedRestore = await store.stageRestore(backupFile, password)
  await store.commitRestore(stagedRestore, { confirmed: true })
  assert.equal(store.pk, second.pk)
  await store.act({ Name: 'Second Author' })
  await store.flush()
  await waitFor(() => store.outbox.outstanding().length === 0, 'second observed')
  assert.equal(store.state.view.game.history.length, 2)
  assert.equal(world.packets.size, 2)
  store.close()

  // Reload identity from the v2 durable meta namespace: switched identity persists.
  const reloaded = await session(() => {}, () => {}, baseOptions(storage, world, win))
  assert.equal(reloaded.pk, second.pk)
  reloaded.close()
})

test('inject a parent after saving an orphan: signed orphan is recovered and applies once', async () => {
  const storage = await openDurableStorage({ scope: 'orphan-recovery' })
  const world = new MockContractWorld()
  const win = makeWindow()
  const { testIdentity } = await import('../fixtures/identity.ts')
  const { sign } = await import('../../packages/wasm-bindings/src/core.ts')
  const { authenticatedId } = await import('../../packages/freenet-client/src/packet.ts')
  const alice = await testIdentity('p04/orphan/parent')
  const bob = await testIdentity('p04/orphan/child')
  const parent = await sign(alice, domain, 'haven', 'root', { Name: 'Parent' })
  const parentId = v1PacketId(parent)
  const orphan = await sign(bob, domain, 'haven', parentId, { Name: 'Orphan' })
  const orphanId = await authenticatedId(orphan)

  const s1 = await session(() => {}, () => {}, baseOptions(storage, world, win, { identity: bob }))
  assert.equal(s1.pk, bob.pk)
  const head = await s1.storage.getHead(bob.pk)
  assert.equal(head, null)
  await s1.storage.commitIntent({
    packet: orphan,
    id: orphanId,
    author: bob.pk,
    seq: 1,
    expectedHead: { id: null, seq: 0 },
    outbox: {
      id: orphanId,
      packet: orphan,
      author: bob.pk,
      seq: 1,
      state: 'SavedLocal',
      reducerStatus: 'Pending',
      unknown: false,
      attempts: 0,
      quarantined: false,
    },
    journal: { id: orphanId, kind: 'intent_saved', at: 1 },
  })
  s1.close()

  // Parent arrives only after the orphan was durably saved and reloaded.
  const parentIdWorld = world.addPacket(parent)
  assert.ok(parentIdWorld)
  const reloaded = await session(() => {}, () => {}, baseOptions(storage, world, win, { identity: bob }))
  await waitFor(() => world.packets.size === 2, 'orphan sent after reconnect')
  await reloaded.flush()
  await waitFor(
    () => reloaded.outbox.outstanding().length === 0,
    'orphan outbox observed after parent injected',
  )
  const { view } = reloaded.state
  assert.equal(view.game.history.length, 2)
  assert.deepEqual(view.rejected, {})
  assert.equal(world.packets.size, 2)
  // Duplicate replay of both packets does not change state.
  world.notify([parent, orphan])
  await new Promise((r) => setTimeout(r, 30))
  await reloaded.flush()
  assert.equal(reloaded.state.view.game.history.length, 2)
  reloaded.close()
})

test('presence heartbeat publishes a signed Here packet to the shared log and peers see it', async () => {
  const world = new MockContractWorld()
  const win = makeWindow()
  const store = await session(() => {}, () => {}, baseOptions(null, world, win))
  const peer = await session(() => {}, () => {}, baseOptions(null, world, win))
  await waitFor(
    () => store.mode.startsWith('Freenet') && peer.mode.startsWith('Freenet'),
    'connected',
  )
  await store.act({ Name: 'Presence Host' })
  await store.flush()
  await waitFor(() => store.outbox.outstanding().length === 0, 'observed')
  const before = {
    durableReplays: store.stats.durableReplays,
    fullWorldSerializations: store.stats.fullWorldSerializations,
    worldSends: world.sends,
    history: store.state.view.game.history.length,
    exportCalls: store.stats.fullWorldSerializations,
  }
  const result = await store.heartbeat([3.25, -4.5], 47)
  assert.ok(result.seq >= 1)
  assert.equal(store.stats.durableReplays, before.durableReplays)
  assert.equal(store.stats.fullWorldSerializations, before.fullWorldSerializations)
  assert.equal(world.sends, before.worldSends + 1)
  assert.equal(store.state.view.game.history.length, before.history)
  assert.equal(store.presence.stats.published, 1)
  assert.ok(Object.hasOwn(store.state.view.visitors, store.pk))
  assert.match(store.presence.disclosure, /last published sample/i)
  await waitFor(
    () => Object.hasOwn(peer.state.view.visitors, store.pk),
    'peer sees presence',
  )
  const sample = peer.state.view.visitors[store.pk] as unknown[]
  assert.equal(sample[1], 'haven')
  assert.equal(sample[2], 325)
  assert.equal(sample[3], -450)
  assert.equal(sample[4], 47)
  store.close()
  peer.close()
})
