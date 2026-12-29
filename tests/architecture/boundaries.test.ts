// Architectural boundary checks for the polyglot monorepo (ADR 0011).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const root = process.cwd()
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')
const walk = (dir) =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(dir, e.name)
    return e.isDirectory() ? walk(rel) : [rel]
  })

const allowed = {
  'freenet-client': [],
  identity: [],
  safety: [],
  motion: [],
  'wasm-bindings': [],
  'renderer-three': [],
  'chat-client': ['freenet-client', 'safety'],
  encounters: ['safety', 'motion'],
  ui: ['safety', 'encounters'],
  'world-client': ['freenet-client', 'wasm-bindings', 'identity', 'chat-client', 'safety'],
}
const pkgOf = (rel) => {
  const m = /^packages\/([^/]+)\/src\//.exec(rel)
  return m ? m[1] : null
}
const imports = (text) =>
  [...text.matchAll(/(?:from|import)\s*\(?['"]([^'"]+)['"]/g)].map((m) => m[1])

test('package dependency graph follows documented boundaries', () => {
  for (const rel of walk('packages')) {
    if (!rel.endsWith('.js')) continue
    const from = pkgOf(rel)
    if (!from) continue
    for (const spec of imports(read(rel))) {
      let target = null
      if (spec.startsWith('.')) {
        target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec))
      } else if (spec.startsWith('@freeworld/')) {
        const name = spec.split('/')[1]
        const pkg = Object.keys(allowed).find(
          (p) => `@freeworld/${p}` === `@freeworld/${name}`,
        )
        target = pkg ? `packages/${pkg}/src/index.js` : null
      } else continue
      const to = pkgOf(target)
      if (!to || to === from) continue
      assert.ok(
        allowed[from].includes(to),
        `${rel} imports ${spec} (package ${to} not allowed for ${from})`,
      )
    }
  }
})

test('packages never import apps, contracts source, or Node-only state into renderer', () => {
  for (const rel of walk('packages')) {
    if (!rel.endsWith('.js')) continue
    for (const spec of imports(read(rel))) {
      if (spec.startsWith('.')) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec))
        assert.ok(!target.startsWith('apps/'), `${rel} imports app code ${spec}`)
        assert.ok(!target.startsWith('contracts/'), `${rel} imports contract source ${spec}`)
        if (rel.startsWith('packages/renderer-three/')) {
          assert.ok(!/packages\/(world-client|freenet-client|chat-client)\//.test(target), `${rel} crosses into ${target}`)
        }
        if (rel.startsWith('packages/freenet-client/')) {
          assert.ok(!/packages\/(world-client|chat-client|renderer-three)\//.test(target), `${rel} crosses into ${target}`)
        }
      }
      assert.ok(!spec.startsWith('@freeworld/world'), `${rel} must not import world rules`)
    }
  }
})

test('content is plain data and rust contracts stay independent', () => {
  for (const rel of walk('content')) {
    assert.ok(rel.endsWith('.json') || rel.endsWith('.md'), `content file must be data/docs: ${rel}`)
  }
  for (const rel of walk('contracts/world-chat/src')) {
    assert.ok(!read(rel).includes('contracts/world'), `${rel} must not reference the world contract`)
  }
  for (const rel of walk('contracts/world/src')) {
    assert.ok(!read(rel).includes('world-chat'), `${rel} must not reference world-chat`)
    assert.ok(!read(rel).includes('apps/'), `${rel} must not reference apps/`)
    assert.ok(!read(rel).includes('packages/'), `${rel} must not reference packages/`)
  }
})

test('artifacts are generated, not imported as source', () => {
  for (const rel of walk('apps')) {
    if (!rel.endsWith('.js')) continue
    for (const spec of imports(read(rel))) {
      assert.ok(!spec.includes('artifacts/web'), `${rel} imports generated web artifact`)
    }
  }
})
