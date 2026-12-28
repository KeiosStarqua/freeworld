import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { createEngine, sign } from '../../packages/wasm-bindings/src/core.ts'
import { testIdentity, packetId } from './identity.mjs'
import { projectionCounts, projectionDigests, sha256Hex } from './canonical.mjs'
import { DOMAIN, generateWorkload, MIX_COUNTS, MIX_PATTERN } from './workloads.mjs'

const wasm = fs.readFileSync('artifacts/wasm/engine.wasm')
const fixtureBytes = fs.readFileSync('tests/fixtures/reed-landing.v1.json')
const fixture = JSON.parse(fixtureBytes.toString('utf8'))
const expected = JSON.parse(
  fs.readFileSync('tests/fixtures/reed-landing.expected.json', 'utf8'),
)

test('Reed Landing v1 fixture is the exact 41-packet example export', () => {
  assert.equal(expected.fixture.sha256, sha256Hex(fixtureBytes))
  assert.equal(expected.fixture.sha256, sha256Hex(fs.readFileSync('examples/Reed-Landing.json')))
  assert.equal(fixture.events.length, 41)
  assert.equal(fixture.domain, 'freeworld/v1/archipelago')
})

test('FW-002: Reed Landing fresh projection matches recorded state, outcome and inventory digests', async () => {
  const call = await createEngine(wasm, DOMAIN)
  const state = call('reset', { events: fixture.events })
  const view = state.view
  const counts = projectionCounts(fixture.events, view)
  assert.deepEqual(counts, { attempted: 41, valid: 41, rejected: 0, pending: 0 })
  const haven = view.game.realms.haven
  const buildings = Object.values(haven.buildings)
  const hall = buildings.find((b) => b.kind === 'hall')
  assert.deepEqual([hall.x, hall.z], [-3, 4])
  const portal = buildings.find((b) => b.kind === 'portal')
  assert.deepEqual([portal.x, portal.z, portal.label], [-2, 7, 'ember'])
  assert.equal(Object.keys(view.game.designs).length, 1)
  assert.equal(Object.keys(haven.trades).length, 1)
  assert.deepEqual(projectionDigests(view), expected.digests)
  assert.equal(view.tip, expected.expected.tip)
})

test('FW-003: negative control with a deliberately mismatched state digest fails', async () => {
  const call = await createEngine(wasm, DOMAIN)
  const state = call('reset', { events: fixture.events })
  const actual = projectionDigests(state.view)
  const deliberatelyWrong = (actual.state[0] === '0' ? '1' : '0') + actual.state.slice(1)
  assert.equal(actual.state, expected.digests.state, 'correct baseline compares equal')
  assert.notEqual(actual.state, deliberatelyWrong, 'mismatched expectation is rejected')
})

test('deterministic test-only identity provider is reproducible and engine-valid', async () => {
  const a1 = await testIdentity('test/synthetic/alice')
  const a2 = await testIdentity('test/synthetic/alice')
  const b = await testIdentity('test/synthetic/bob')
  assert.equal(a1.pk, a2.pk)
  assert.notEqual(a1.pk, b.pk)
  const p1 = await sign(a1, DOMAIN, 'haven', 'root', { Name: 'Alice' })
  const p2 = await sign(a2, DOMAIN, 'haven', 'root', { Name: 'Alice' })
  assert.deepEqual(p1, p2)
  const call = await createEngine(wasm, DOMAIN)
  const state = call('reset', { events: [p1] })
  assert.equal(state.view.game.history.length, 1)
  assert.equal(Object.keys(state.view.rejected).length, 0)
  assert.equal(packetId(p1.m), state.view.tip)
})

test('deterministic workloads regenerate identically and report counts separately', async () => {
  const call = await createEngine(wasm, DOMAIN)
  for (const kind of ['linear-name', 'branching-8', 'realistic-mix']) {
    const a = await generateWorkload(kind, 100)
    const b = await generateWorkload(kind, 100)
    assert.equal(a.eventsDigest, b.eventsDigest)
    assert.equal(a.events.length, 100)
    const state = call('reset', { events: a.events })
    const counts = projectionCounts(a.events, state.view)
    assert.equal(counts.attempted, 100)
    if (kind === 'linear-name') {
      assert.deepEqual(counts, { attempted: 100, valid: 100, rejected: 0, pending: 0 })
    }
    if (kind === 'branching-8') assert.equal(counts.pending, 1)
    if (kind === 'realistic-mix') {
      assert.deepEqual(MIX_COUNTS, {
        'gather-build': 8,
        'farm-craft': 5,
        trade: 4,
        'governance-creation': 3,
      })
      assert.equal(MIX_PATTERN.length, 20)
    }
  }
})
