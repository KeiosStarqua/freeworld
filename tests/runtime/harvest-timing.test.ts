import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createGameRuntime } from '../../packages/game-runtime/src/index.ts'
import * as selectors from '../../packages/game-runtime/src/selectors.ts'

const wasmBytes = fs.readFileSync('artifacts/wasm/engine.wasm')

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => map.set(key, String(value)),
    removeItem: (key: string) => map.delete(key),
  }
}

async function boot() {
  let now = 1_700_000_000_000
  let nextTimer = 1
  const timers = new Map<number, () => void>()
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
  const renderer = {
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
  const runtime = createGameRuntime({
    ports: {
      storage: memoryStorage(),
      clock: {
        now: () => now,
        setInterval: (fn) => {
          const id = nextTimer++
          timers.set(id, fn)
          return id
        },
        clearInterval: (id) => {
          timers.delete(Number(id))
        },
      },
      location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080', search: '' },
      createRenderer: () => renderer,
      session: {
        domain: 'freeworld/v1/archipelago',
        key: '4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3',
        wasmBytes,
        skipLegacy: true,
        unrefTimers: true,
        healthIntervalMs: 100000,
      },
    },
  })
  runtime.attachRenderer('canvas')
  await runtime.start()
  const wood = () => {
    const state = runtime.store.getState()
    return state.view?.game.players[runtime.session!.pk]?.bag?.wood ?? 0
  }
  const startHarvest = async () => {
    const before = new Set(timers.keys())
    const pending = runtime.commands.interact()
    const tick = [...timers.entries()].find(([id]) => !before.has(id))?.[1]
    assert.ok(tick, 'harvest schedules a timer tick')
    return { pending, tick }
  }
  const advance = (ms: number, tick: () => void) => {
    now += ms
    tick()
  }
  return { runtime, info, wood, startHarvest, advance }
}

test('tree harvesting takes two seconds, shows progress and cancels when moving', async () => {
  const { runtime, wood, startHarvest, advance } = await boot()
  try {
    const first = await startHarvest()
    let state = runtime.store.getState()
    assert.equal(state.harvest?.progress, 0)
    assert.equal(wood(), 0)
    assert.match(selectors.selectHud(state).promptLabel, /Harvesting pine/i)
    assert.equal(selectors.selectHud(state).harvest?.progress, 0)

    advance(1000, first.tick)
    state = runtime.store.getState()
    assert.ok((state.harvest?.progress ?? 0) > 0.45 && (state.harvest?.progress ?? 0) < 0.55)
    assert.equal(wood(), 0)

    runtime.commands.handleKeyDown({ key: 'w', code: 'KeyW' })
    const cancelled = await first.pending
    assert.equal(cancelled?.ok, false)
    assert.equal(cancelled?.code, 'HARVEST_CANCELLED')
    assert.equal(runtime.store.getState().harvest, null)
    assert.equal(wood(), 0)

    const second = await startHarvest()
    advance(1000, second.tick)
    assert.equal(wood(), 0)
    advance(1000, second.tick)
    const done = await second.pending
    assert.equal(done?.ok, true)
    assert.equal(runtime.store.getState().harvest, null)
    assert.ok(wood() >= 3)
  } finally {
    runtime.dispose()
  }
})
