import test from 'node:test'
import assert from 'node:assert/strict'
import { detectCorrections, diffOutcomes } from '../../packages/ui/src/corrections.js'

const pk = 'a'.repeat(64)
const other = 'b'.repeat(64)
const realm = 'haven'

function makeView({ applied = [], rejected = {}, bag = {}, trades = {} } = {}) {
  return {
    rejected,
    game: {
      players: { [pk]: { bag } },
      realms: { [realm]: { trades } },
      history: applied.map(([id, label]) => [id, pk, realm, label]),
    },
  }
}

test('corrections compare old/new outcomes by ID and never repeat purchases', () => {
  const prev = makeView({
    applied: [['g1', 'gathered 3 wood']],
    bag: { wood: 3 },
    trades: { ord1: { by: pk, give: 'wood', n: 1, want: 'stone', count: 1, title: 'Wood for stone' } },
  })
  const next = makeView({
    applied: [],
    rejected: { g1: 'Already gathered' },
    bag: { wood: 3, plank: 0 },
    trades: {},
  })
  const actions = new Map([['g1', { Gather: [0, 7] }]])
  const diffs = diffOutcomes(prev, next)
  assert.equal(diffs.length, 1)
  assert.equal(diffs[0].id, 'g1')
  assert.equal(diffs[0].before.status, 'applied')
  assert.equal(diffs[0].after.status, 'rejected')
  const corrections = detectCorrections(prev, next, { pk, realm, actionsById: actions })
  const gather = corrections.find((c) => c.code === 'TREE_HARVESTED_FIRST')
  assert.ok(gather)
  assert.equal(gather.messageKey, 'correction.treeHarvested')
  assert.equal(gather.params.n, 2)
  assert.equal(gather.actionId, 'g1')
  assert.equal(gather.journal.actionId, 'g1')
  assert.deepEqual(gather.retry.action, { Gather: [0, 7] })
  assert.equal(gather.draftPreserved, true)
  const listing = corrections.find((c) => c.code === 'LISTING_CLOSED')
  assert.ok(listing)
  assert.equal(listing.actionId, 'ord1')
  assert.equal(listing.messageKey, 'correction.listingClosed')
  assert.equal(listing.settlementRef, undefined)
  // New action IDs from other players do not create our correction.
  const otherView = {
    ...next,
    rejected: { g1: 'Already gathered', foreign: 'Nope' },
    game: { ...next.game, history: [['foreign2', other, realm, 'gathered 3 stone']] },
  }
  const ours = detectCorrections(prev, otherView, { pk, realm, actionsById: actions })
  assert.equal(ours.some((c) => c.actionId === 'foreign'), false)
  assert.equal(ours.filter((c) => c.code === 'LISTING_CLOSED').length, 1)
})
