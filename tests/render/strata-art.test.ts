import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import source from '../../packages/renderer-three/src/procedural/catalog.json' with { type: 'json' }
import {
  expand,
  validateCatalog,
  visualHash,
  buildings,
  styles,
  catalogFingerprint,
} from '../../packages/renderer-three/src/procedural/grammar.ts'
import { bake } from '../../packages/renderer-three/src/procedural/bake.ts'
import {
  catalogDigest,
  retainStrataModels,
  strataModel,
  strataResource,
  strataWildlife,
  strataBuilding,
} from '../../packages/renderer-three/src/procedural/index.ts'

test('ART-02 named streams, UTF-8 lengths, catalog and normalized expansion stay deterministic', () => {
  const data: unknown = source
  validateCatalog(data)
  assert.equal(visualHash([]), 1947474976)
  assert.equal(visualHash(['']), 3367137797)
  assert.equal(visualHash(['zero', '🪷', 'cây']), 3350748077)
  assert.notEqual(visualHash(['ab', 'c']), visualHash(['a', 'bc']))
  assert.equal(catalogDigest, '7de73ba4')
  assert.equal(
    catalogFingerprint({
      ...data,
      modules: Object.fromEntries(Object.entries(data.modules).reverse()),
    }),
    catalogDigest,
  )
  assert.equal(visualHash([JSON.stringify(expand(data, 'oak', 0))]), 104141183)
})

test('ART-01 every face survives baking and mirrors preserve outward normals', () => {
  const data: unknown = source
  validateCatalog(data)
  for (const name of Object.values(data.variants).flat())
    for (const lod of [0, 1, 2] as const) {
      const geometry = bake(expand(data, name, lod))
      const position = geometry.getAttribute('position')
      const normal = geometry.getAttribute('normal')
      const index = geometry.getIndex()
      assert.ok(index && index.count > 0 && index.count / 3 <= [12000, 4000, 500][lod])
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((offset) =>
          new Vector3().fromBufferAttribute(position, index.getX(i + offset)),
        )
        const n = new Vector3().fromBufferAttribute(normal, index.getX(i))
        assert.ok(Math.abs(n.length() - 1) < 1e-5 && b.sub(a).cross(c.sub(a)).dot(n) > 1e-10, name)
      }
      geometry.dispose()
    }
  const mirrored = bake(expand(data, 'fence', 0))
  const p = mirrored.getAttribute('position'),
    n = mirrored.getAttribute('normal')
  // Outermost sides of the two mirrored uprights, excluding horizontal rails.
  for (const sign of [-1, 1]) {
    const ends = Array.from({ length: p.count }, (_, i) => i).filter(
      (i) => p.getX(i) * sign > 0.46 && p.getY(i) > 0.6,
    )
    assert.ok(ends.length && ends.every((i) => n.getX(i) * sign > 0))
  }
  mirrored.dispose()
})

test('ART-03 reject malformed, cyclic and oversized recipes including unused branches', () => {
  const leaf = { id: 's', op: 'primitive', shape: 'box', color: 'leaf' }
  for (const nodes of [
    [leaf, leaf],
    [{ ...leaf, op: 'run' }],
    [{ ...leaf, color: 'https://example.invalid/' }],
    [{ ...leaf, shape: '__proto__' }],
    [{ ...leaf, scale: [-1, 2, 3] }],
    [{ ...leaf, at: [1, NaN, 0] }],
    [{ ...leaf, eval: 'anything' }],
    [{ id: 'x', op: 'module', ref: 'trap' }],
    [
      {
        id: 'x',
        op: 'choose',
        choices: [
          { weight: 1, ref: 'bare' },
          { weight: 1, ref: 'missing' },
        ],
      },
    ],
    [{ id: 'x', op: 'choose', choices: [{ weight: 1e15, ref: 'bare' }] }],
    [{ id: 'x', op: 'if', param: 'growth', equals: 1, children: [{ ...leaf, color: 'missing' }] }],
    [{ id: 'x', op: 'repeat', count: 33, children: [leaf] }],
    [
      {
        id: 'x',
        op: 'repeat',
        count: 32,
        children: [{ id: 'y', op: 'repeat', count: 32, children: [leaf] }],
      },
    ],
    [{ id: 'x', op: 'repeat', count: 32, children: [{ ...leaf, shape: 'rock' }] }],
    Array.from({ length: 9 }).reduce(
      (children) => [{ id: 'group', op: 'group', children }],
      [leaf],
    ),
  ])
    assert.throws(
      () => validateCatalog({ ...source, modules: { ...source.modules, trap: nodes } }),
      /Invalid Strata catalog/,
    )
  assert.throws(() =>
    validateCatalog({ ...source, variants: { ...source.variants, pine: ['spire'] } }),
  )
})

test('ART-04/05/06 cover all semantic IDs, stage changes, bounded variants and pooled ownership', () => {
  const a = retainStrataModels(),
    b = retainStrataModels()
  for (let i = 1; i <= 15; i++) assert.ok(strataModel(i, 'example', 0))
  for (let i = 1; i <= 5; i++) assert.ok(strataResource(i, 'resource', 1))
  for (const kind of ['rabbit', 'deer', 'boar', 'guardian']) {
    const models = new Set(Array.from({ length: 3 }, (_, lod) => strataWildlife(kind, kind, lod as 0 | 1 | 2)))
    assert.equal(models.size, 3)
    for (const model of models) assert.ok(model.userData.shared)
  }
  assert.equal(strataWildlife('unknown', 'unknown', 0), undefined)
  assert.equal(strataModel(65535, 'unknown', 0), undefined)
  for (const id of [2, 5, 6, 8]) {
    const models = new Set(Array.from({ length: 100 }, (_, i) => strataModel(id, String(i), 0)))
    assert.equal(models.size, 3)
  }
  for (const kind of buildings) {
    const heights = new Set()
    for (let growth = 0; growth <= 6; growth++) {
      const geometry = strataBuilding({ kind, x: 0, z: 0, growth }, {})
      const box = geometry.boundingBox
      assert.ok(
        box &&
          Math.abs(box.min.y) < 1 / 64 &&
          box.max.x <= 0.501 &&
          box.min.x >= -0.501 &&
          box.min.z >= -0.501 &&
          box.max.z <= 0.501,
        kind,
      )
      heights.add(box.max.y)
      geometry.dispose()
    }
    if (kind === 'farm' || kind === 'grove') assert.equal(heights.size, 3)
  }
  for (const [style, name] of styles.entries()) {
    const geometry = strataBuilding(
      { kind: 'sculpture', x: 0, z: 0, growth: 0 },
      { sculpture: { style } },
    )
    assert.equal(geometry.name, name)
    geometry.dispose()
  }
  const tree = strataModel(5, 'tree', 0)
  assert.ok(tree?.userData.shared)
  let releases = 0
  tree.addEventListener('dispose', () => releases++)
  a()
  a()
  assert.equal(strataModel(5, 'tree', 0), tree)
  assert.equal(releases, 0)
  b()
  assert.equal(releases, 1)
})
