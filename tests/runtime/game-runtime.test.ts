import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createGameRuntime } from '../../packages/game-runtime/src/index.ts'

const domain = 'freeworld/v1/archipelago'
const key = '4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3'
const wasmBytes = fs.readFileSync('artifacts/wasm/engine.wasm')

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  }
}

function fakeRenderer(onChange) {
  const info = {
    target: [0, 7],
    resource: 1,
    height: 1,
    pos: [0, 8],
    dir: 0,
    yaw: 0,
    peers: [],
    travelers: [],
    distance: 1.2,
  }
  const calls = { set: 0, start: 0, dispose: 0, stopped: 0, go: [], keymap: null, reduced: null }
  const renderer = {
    calls,
    info: () => info,
    set: (view, realm, pk) => {
      calls.set++
      calls.lastSet = { view, realm, pk }
    },
    start: () => calls.start++,
    stop: () => calls.stopped++,
    moveKey: () => {},
    stick: { x: 0, z: 0 },
    drawMap: () => {},
    goToPeer: () => true,
    go: (x, z) => calls.go.push([x, z]),
    zoom: () => {},
    goHome: () => true,
    stats: () => ({ chunks: { chunks: 1, meshCount: 2 }, quality: { name: 'high' }, reducedMotion: false }),
    getQuality: () => ({ level: 0, name: 'high', manual: false }),
    setQuality: () => ({}),
    setKeymap: (k) => (calls.keymap = k),
    setReducedMotion: (v) => ((calls.reduced = v), v),
    dispose: () => calls.dispose++,
  }
  info.trigger = onChange
  return renderer
}

async function boot(overrides = {}) {
  const storage = memoryStorage()
  const intervals = []
  const rendererRef = { current: null }
  const runtime = createGameRuntime({
    ports: {
      storage,
      clock: {
        now: () => 1700000000000,
        setInterval: (fn, ms) => {
          intervals.push({ fn, ms })
          return intervals.length
        },
        clearInterval: () => {},
      },
      location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080', search: '' },
      createRenderer: ({ onChange }) => {
        rendererRef.current = fakeRenderer(onChange)
        return rendererRef.current
      },
      session: {
        domain,
        key,
        wasmBytes,
        skipLegacy: true,
        unrefTimers: true,
        healthIntervalMs: 100000,
        ...(overrides.session || {}),
      },
      ...overrides.ports,
    },
  })
  runtime.attachRenderer('canvas')
  return { runtime, storage, intervals, rendererRef }
}

test('runtime boots headless solo, exposes store/selectors and disposes cleanly', async () => {
  const { runtime, storage, intervals, rendererRef } = await boot()
  try {
    await runtime.start()
    const state = runtime.store.getState()
    assert.equal(state.status, 'ready')
    assert.equal(state.session.active, true)
    assert.equal(state.session.shared, false)
    assert.match(state.session.pk, /^[0-9a-f]{64}$/)
    assert.equal(state.realm, 'haven')
    assert.ok(state.view?.game?.realms?.haven)
    assert.ok(state.book?.craft)
    assert.equal(rendererRef.current.calls.start, 1)
    assert.equal(state.startOpen, false, 'auto-starts straight into the world')
    assert.ok(runtime.selectors.selectHud(state).realmName)
    assert.ok(runtime.selectors.selectWorld(state))
    assert.equal(intervals[0]?.ms, 1800)
    assert.equal(intervals[1]?.ms, 250)
    assert.ok(!state.notice?.message?.includes('Play multiplayer'), 'no solo nag toast')

    const nameRes = await runtime.commands.setName('Test Traveler')
    assert.equal(nameRes.ok, true)
    assert.equal(runtime.store.getState().view.game.players[state.session.pk].name, 'Test Traveler')
    assert.equal(runtime.selectors.selectMe(runtime.store.getState()).name, 'Test Traveler')
    await assert.rejects(() => runtime.commands.setName('  '), /Enter a name first/)
  } finally {
    runtime.dispose()
  }
  assert.equal(rendererRef.current.calls.dispose, 1)
})

test('runtime commands validate reach, safety prefs, locale and notices', async () => {
  const { runtime, storage } = await boot()
  try {
    await runtime.start()
    const renderer = runtime.getRenderer()
    renderer.info = () => ({
      target: [3, 4],
      resource: 0,
      height: 1,
      pos: [0, 0],
      dir: 0,
      yaw: 0,
      peers: [],
      travelers: [],
      distance: 5,
    })
    assert.throws(() => runtime.commands.checkReach(), (error) => error.code === 'MOVE_CLOSER')

    const pk = 'a'.repeat(64)
    runtime.commands.mute(pk)
    assert.deepEqual(runtime.store.getState().prefs.muted, [pk])
    assert.match(runtime.store.getState().notice.message, /Muted/)
    runtime.commands.unmute(pk)
    assert.deepEqual(runtime.store.getState().prefs.muted, [])
    runtime.commands.block(pk)
    assert.deepEqual(runtime.store.getState().prefs.blocked, [pk])
    runtime.commands.unblock(pk)
    assert.deepEqual(runtime.store.getState().prefs.blocked, [])

    runtime.commands.setLocale('vi')
    assert.equal(runtime.store.getState().locale, 'vi')
    assert.equal(storage.getItem('fw-locale'), 'vi')
    assert.ok(runtime.store.getState().journey.locale === 'vi')

    runtime.commands.toggleSound()
    assert.equal(runtime.store.getState().sound, true)
    runtime.commands.setReducedMotion(true)
    assert.equal(runtime.store.getState().reducedMotion, true)
    assert.equal(storage.getItem('fw-reduced-motion'), 'on')

    assert.equal(runtime.store.getState().startOpen, false)
    const res = runtime.commands.handleKeyDown({ key: '2', code: 'Digit2' })
    assert.equal(res.handled, true)
    assert.equal(runtime.store.getState().activePanel, 'Craft')
    const esc = runtime.commands.handleKeyDown({ key: 'Escape', code: 'Escape' })
    assert.equal(esc.handled, true)
    assert.equal(runtime.store.getState().activePanel, '')
    runtime.commands.openStart()
    assert.equal(runtime.store.getState().startOpen, true)
    runtime.commands.closeStart()
    assert.equal(runtime.store.getState().startOpen, false)
  } finally {
    runtime.dispose()
  }
})

test('dismissCorrection clears queued corrections through the runtime store', async () => {
  const { runtime } = await boot()
  try {
    await runtime.start()
    await runtime.commands.chooseStart('solo')
    await runtime.commands.act({ Gather: [0, 7] })
    await runtime.commands.act({ Gather: [0, 7] }).catch(() => {})
    await runtime.commands.act({ Gather: [0, 7] }).catch(() => {})
    const state = runtime.store.getState()
    assert.ok(state.corrections.length >= 1)
    assert.ok(runtime.selectors.selectCorrections(state).length >= 1)
    runtime.commands.dismissCorrection()
    const after = runtime.store.getState()
    assert.equal(runtime.selectors.selectCorrections(after).length, 0)
  } finally {
    runtime.dispose()
  }
})

test('runtime opens panels, starts local encounter preview and keeps chat device snapshot', async () => {
  const { runtime } = await boot()
  try {
    await runtime.start()
    runtime.commands.openPanel('Map')
    const state = runtime.store.getState()
    assert.equal(state.activePanel, 'Map')
    assert.ok(state.renderEpoch > 0)
    const encounters = runtime.selectors.selectEncounters(state)
    assert.ok(encounters.registry)
    assert.ok(encounters.list.length >= 0)
    if (encounters.list.length) {
      runtime.commands.startEncounter(encounters.list[0].id)
      assert.equal(runtime.store.getState().encounter.activeId !== null, true)
      runtime.commands.closeEncounter()
    }
    // Solo chat device tab has a snapshot and cannot publish.
    const chat = runtime.store.getState().chat
    assert.equal(chat.device.canSend, false)
    assert.equal(chat.tab, 'device')
    runtime.commands.setChatOpen(true)
    assert.equal(runtime.store.getState().chat.open, true)
    runtime.commands.setChatTab('world')
    assert.equal(runtime.store.getState().chat.tab, 'world')
  } finally {
    runtime.dispose()
  }
})
