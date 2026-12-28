import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ListenerRegistry } from '../../packages/renderer-three/src/render/lifecycle.ts'
import { createScene, createWorldRenderer } from '../../packages/renderer-three/src/index.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test('listener registry removes every listener once', () => {
  const calls = []
  const target = {
    addEventListener(type, listener, options) {
      calls.push(['add', type, options])
    },
    removeEventListener(type, listener, options) {
      calls.push(['remove', type, options])
    },
  }
  const registry = new ListenerRegistry()
  const handler = () => {}
  registry.on(target, 'pointerdown', handler)
  registry.on(target, 'wheel', handler, { passive: true })
  registry.on(null, 'resize', handler)
  assert.equal(registry.entries.length, 2)
  registry.dispose()
  assert.deepEqual(
    calls.filter(([kind]) => kind === 'remove').map(([, type]) => type),
    ['pointerdown', 'wheel'],
  )
  registry.dispose()
  assert.equal(calls.filter(([kind]) => kind === 'remove').length, 2)
  assert.equal(registry.entries.length, 0)
})

test('renderer dispose releases loop, listeners, GPU resources and is idempotent', () => {
  const scene = fs.readFileSync(
    path.join(root, 'packages/renderer-three/src/scene.ts'),
    'utf8',
  )
  assert.equal(scene.includes('.addEventListener('), false)
  assert.equal(scene.includes('listeners.on('), true)
  const disposeStart = scene.indexOf('dispose: () => {')
  assert.ok(disposeStart > 0)
  const disposeBody = scene.slice(disposeStart, scene.indexOf('\n    },', disposeStart))
  for (const call of [
    'if (disposed) return',
    'renderer.setAnimationLoop(null)',
    'listeners.dispose()',
    'scheduler.clear()',
    'disposeRealmGraphics()',
    'realmResources.disposeAll()',
    'renderer.dispose()',
  ])
    assert.ok(disposeBody.includes(call), `dispose() should call ${call}`)
})

test('renderer public factory is exported and validates its host', () => {
  assert.equal(typeof createScene, 'function')
  assert.equal(typeof createWorldRenderer, 'function')
  const engine = () => null
  assert.throws(
    () => createWorldRenderer({ runtime: { engine } }),
    TypeError,
  )
})
