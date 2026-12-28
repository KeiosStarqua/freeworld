import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { STRINGS } from '../../packages/ui/src/strings.ts'

const html = fs.readFileSync('apps/web/index.html', 'utf8')
const css = fs.readFileSync('apps/web/src/styles/world.css', 'utf8')
const main = fs.readFileSync('apps/web/src/main.js', 'utf8')
const adapter = fs.readFileSync('packages/ui/src/adapter.ts', 'utf8')

test('HTML/CSS surface carries P12/P13 accessibility hooks and preserves v1 selectors', () => {
  assert.ok(html.includes('tabindex="0"'))
  assert.ok(html.includes('aria-live="polite"'))
  assert.ok(!/user-scalable=no|maximum-scale=1/.test(html))
  assert.ok(html.includes('id="start"'))
  assert.ok(html.includes('id="correction"'))
  assert.ok(html.includes('id="live"'))
  for (const id of ['hud', 'act', 'bar', 'panel', 'passport', 'welcome', 'big', 'restore', 'passphrase'])
    assert.ok(html.includes('id="' + id + '"') || main.includes("'" + id + "'"), id)
  assert.match(css, /prefers-reduced-motion:\s*reduce/)
  assert.match(css, /max-width:\s*420px/)
  assert.match(css, /max-height:\s*490px/)
  assert.match(css, /min-height:\s*44px/)
  assert.ok(css.includes('#utilities button') && css.includes('width: 44px'))
  assert.ok(css.includes('.sr-only'))
})

test('main wires P04/P07/P12/P13 integrations through the single action adapter', () => {
  assert.ok(main.includes('createActionAdapter'))
  assert.ok(main.includes('loadKeymap'))
  assert.ok(main.includes('createPreferences'))
  assert.ok(main.includes('stageRestore') || main.includes('commitRestore'))
  assert.ok(main.includes('validateMapImport'))
  assert.ok(main.includes('conflicting') === false) // no debug text
  assert.ok(main.includes('sanitizeMapExport') || adapter.includes('sanitizeMapExport'))
  // P04 import confirmation patch applied: explicit confirmed option.
  assert.ok(adapter.includes('confirmed: true'))
  // Every literal tr(...) key used by main exists in the en string table.
  const missing = []
  for (const match of main.matchAll(/\btr\('([A-Za-z0-9_.]+)'/g)) {
    const key = match[1]
    if (key.endsWith('.')) continue
    if (!(key in STRINGS.en)) missing.push(key)
  }
  assert.deepEqual([...new Set(missing)], [])
  assert.ok(main.includes("--silent") === false)
})
