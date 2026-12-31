import assert from 'node:assert/strict'
import test from 'node:test'
import { strataModel } from '../../packages/renderer-three/src/procedural/index.ts'
import { streamModel, TREE_SCALE } from '../../packages/renderer-three/src/streamModels.ts'

function height(geometry: {
  computeBoundingBox(): void
  boundingBox: { min: { y: number }; max: { y: number } } | null
}) {
  geometry.computeBoundingBox()
  assert.ok(geometry.boundingBox)
  return geometry.boundingBox.max.y - geometry.boundingBox.min.y
}

test('wild trees render at full forest scale in Original and Strata styles', () => {
  assert.equal(TREE_SCALE, 1.8)
  for (const template of [5, 6]) {
    const original = streamModel(template)
    assert.ok(original)
    assert.ok(height(original) > 4.5)
    for (const lod of [0, 1, 2] as const) {
      const strata = strataModel(template, 'scale-check', lod)
      assert.ok(strata)
      assert.ok(height(strata) > 5.5)
    }
  }
})
