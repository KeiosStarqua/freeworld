import test from 'node:test'
import assert from 'node:assert/strict'
import { createActionAdapter } from '../../packages/ui/src/adapter.ts'
import { confirmIdentity, createIdentityGate, SelectionGuard } from '../../packages/ui/src/machine.ts'

const pk = 'a'.repeat(64)
const other = 'b'.repeat(64)

function setup(overrides = {}) {
  const calls = []
  const notices = []
  const announced = []
  const map = new Map()
  const world = {
    trades: {
      ord1: { by: other, give: 'plank', n: 2, want: 'wood', count: 1, title: 'Planks' },
    },
  }
  const ctx = {
    journey: { status: 'playing', confirmedProfile: true },
    gate: confirmIdentity(createIdentityGate('p'), { pk, profileId: 'p' }),
    selection: new SelectionGuard(),
    locale: 'en',
    world,
    pk,
    shared: false,
    pendingCount: 0,
    ...overrides.ctx,
  }
  const store = {
    domain: 'freeworld/v1/archipelago',
    async act(action) {
      if (overrides.act) return overrides.act(action)
      calls.push(action)
      return 'completed an exchange'
    },
    export() {
      return JSON.stringify({
        domain: 'freeworld/v1/archipelago',
        events: [],
      })
    },
    async previewImport(text) {
      return {
        preview: {
          eventCount: 2,
          durableCount: 2,
          presenceExcluded: 0,
          estimatedChanges: { appliedDelta: 2, rejectedDelta: 0 },
        },
      }
    },
    async import(text, opts) {
      calls.push({ import: true, text, opts })
      return { committed: true, count: 2 }
    },
  }
  const adapter = createActionAdapter({
    store,
    ports: {
      getContext: () => ctx,
      notice: (m) => notices.push(m),
      announce: (m) => announced.push(m),
      render: () => {},
      confirm: () => true,
    },
  })
  return { adapter, ctx, world, calls, notices, announced, map }
}

test('adapter buy checks listing existence before calling store and reports localized reason', async () => {
  const { adapter, world, calls, notices } = setup()
  const ok = await adapter.buy('ord1')
  assert.equal(ok.ok, true)
  assert.deepEqual(calls, [{ Buy: 'ord1' }])
  delete world.trades.ord1
  const gone = await adapter.buy('ord1')
  assert.equal(gone.ok, false)
  assert.equal(gone.code, 'LISTING_CLOSED')
  assert.equal(calls.length, 1)
  assert.ok(notices.some((m) => /already closed/i.test(m)))
})

test('adapter blocks spending while identity is unconfirmed', async () => {
  const { adapter, ctx, calls, notices } = setup()
  ctx.gate = createIdentityGate('p')
  const res = await adapter.act({ Gather: [0, 7] })
  assert.equal(res.ok, false)
  assert.equal(res.code, 'PROFILE_CONFIRM')
  assert.equal(calls.length, 0)
  assert.ok(notices.some((m) => /Confirm the restored traveler/i.test(m)))
})

test('adapter retry requires explicit consent and announces unsent actions', async () => {
  const { adapter, ctx, calls, announced } = setup()
  ctx.shared = true
  ctx.pendingCount = 3
  const correction = {
    id: 'c1',
    actionId: 'id1',
    retry: { action: { Gather: [0, 7] } },
  }
  const noConsent = await adapter.retry(correction, { consent: false })
  assert.equal(noConsent.ok, false)
  assert.equal(noConsent.code, 'CONSENT_REQUIRED')
  assert.equal(calls.length, 0)
  const ok = await adapter.retry(correction, { consent: true })
  assert.equal(ok.ok, true)
  assert.deepEqual(calls, [{ Gather: [0, 7] }])
  assert.ok(announced.some((m) => /3 action/.test(m)))
})

test('adapter map export sanitizes and import preview needs explicit confirmation', async () => {
  const { adapter, ctx, calls, notices } = setup()
  const exported = adapter.exportMap()
  assert.equal(exported.ok, true)
  assert.deepEqual(JSON.parse(exported.text).events, [])
  const bad = await adapter.stageImport('{"domain":"wrong","events":[]}')
  assert.equal(bad.ok, false)
  assert.ok(notices.some((m) => /invalid|Wrong|invalid/i.test(m)))
  const staged = await adapter.stageImport(
    JSON.stringify({ domain: 'freeworld/v1/archipelago', events: [] }),
  )
  assert.equal(staged.ok, true)
  assert.equal(staged.preview.eventCount, 2)
  assert.equal(calls.length, 0)
  const cancelled = await adapter.confirmImport({ confirmed: false })
  assert.equal(cancelled.ok, false)
  assert.equal(cancelled.code, 'CONSENT_REQUIRED')
  assert.equal(calls.length, 0)
  ctx.shared = true
  const committed = await adapter.confirmImport({ confirmFn: () => true })
  assert.equal(committed.ok, true)
  assert.equal(committed.committed, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].opts.confirmed, true)
})
