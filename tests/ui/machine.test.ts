import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SelectionGuard,
  canSpend,
  confirmIdentity,
  createDraftStore,
  createIdentityGate,
  createJourneyState,
  journeyReduce,
  resetIdentityGate,
  resetProfileScopedUi,
  spendingAllowed,
} from '../../packages/ui/src/machine.ts'
import { createActionAdapter } from '../../packages/ui/src/adapter.ts'

test('journey machine requires profile selection and confirmation before spending', () => {
  let s = createJourneyState({ profileKind: 'solo' })
  assert.equal(s.status, 'choosing')
  assert.equal(canSpend(s), false)
  s = journeyReduce(s, { type: 'SELECT_PROFILE', profileKind: 'shared' })
  assert.equal(s.status, 'confirming')
  assert.equal(s.visibility, 'public')
  assert.equal(canSpend(s), false)
  s = journeyReduce(s, { type: 'CONFIRM_PROFILE' })
  assert.equal(s.status, 'playing')
  assert.equal(canSpend(s), true)
  const reopened = journeyReduce(s, { type: 'REOPEN' })
  assert.equal(reopened.status, 'choosing')
  assert.equal(canSpend(reopened), false)
})

test('identity gate requires explicit restored identity confirmation and resets on profile change', () => {
  let gate = createIdentityGate('profile-a')
  assert.equal(gate.status, 'unconfirmed')
  assert.equal(
    spendingAllowed(gate, { status: 'playing', confirmedProfile: true }),
    false,
  )
  assert.equal(confirmIdentity(gate, { pk: 'b'.repeat(64), profileId: 'profile-b' }).status, 'mismatch')
  gate = confirmIdentity(gate, { pk: 'a'.repeat(64), profileId: 'profile-a' })
  assert.equal(gate.status, 'confirmed')
  assert.equal(
    spendingAllowed(gate, { status: 'playing', confirmedProfile: true }),
    true,
  )
  gate = resetIdentityGate(gate, 'profile-b')
  assert.equal(gate.status, 'unconfirmed')
})

test('stale click targets are cancelled after teleport and profile reset clears scoped UI', () => {
  const guard = new SelectionGuard()
  const token = guard.token('tile', { x: 1, z: 2 })
  assert.equal(guard.isCurrent(token), true)
  guard.teleport()
  assert.equal(guard.isCurrent(token), false)

  const drafts = createDraftStore()
  drafts.set('form:quest', 'Stone for the harbor')
  drafts.set('form:give', 'wood')
  const state = {
    drafts,
    selection: guard,
    pendingCamera: { x: 1, z: 2 },
    peerLabels: new Map([['a', 'A']]),
    draftOffer: { give: 'wood' },
    selectedListingId: 'abc',
    corrections: [{ id: 'c' }],
    stagedRestore: { newPk: 'a' },
    pendingImport: { text: '{}' },
  }
  const fresh = resetProfileScopedUi(state)
  assert.equal(drafts.size, 0)
  assert.equal(fresh.pendingCamera, null)
  assert.equal(fresh.peerLabels.size, 0)
  assert.equal(fresh.draftOffer.give, '')
  assert.equal(fresh.selectedListingId, null)
  assert.deepEqual(fresh.corrections, [])
  assert.equal(fresh.stagedRestore, null)
})

test('action adapter enforces spend consent and cancels stale selection tokens', async () => {
  const calls = []
  const notices = []
  const selection = new SelectionGuard()
  const gate = confirmIdentity(createIdentityGate('p'), { pk: 'a'.repeat(64), profileId: 'p' })
  const journey = { status: 'playing', confirmedProfile: true }
  const token = selection.token('tile', { x: 0, z: 7 })
  const adapter = createActionAdapter({
    store: {
      async act(action) {
        calls.push(action)
        return 'gathered 3 wood'
      },
      state: { view: { game: { history: [] }, rejected: {} } },
    },
    ports: {
      getContext: () => ({
        journey,
        gate,
        selection,
        locale: 'en',
        world: { trades: {} },
        pk: 'a'.repeat(64),
        shared: false,
        pendingCount: 0,
      }),
      notice: (m) => notices.push(m),
      render: () => {},
    },
  })
  const blocked = await adapter.act({ Gather: [0, 7] }, { requireConsent: true })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, 'CONSENT')
  assert.equal(calls.length, 0)
  selection.teleport()
  const stale = await adapter.act({ Gather: [0, 7] }, { selectionToken: token })
  assert.equal(stale.ok, false)
  assert.equal(stale.code, 'STALE_TARGET')
  assert.equal(calls.length, 0)
  const ok = await adapter.act({ Gather: [0, 7] })
  assert.equal(ok.ok, true)
  assert.equal(calls.length, 1)
  assert.ok(notices.some((m) => /selected tile changed/i.test(m)))
})
