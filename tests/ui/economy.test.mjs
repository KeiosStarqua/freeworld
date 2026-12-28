import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buyState,
  inventoryProjection,
  marketPostingState,
  projectListings,
} from '../../packages/ui/src/economy.ts'
import { createPreferences } from '../../packages/safety/src/index.ts'

const pk = 'a'.repeat(64)
const other = 'b'.repeat(64)

test('inventory projection separates predicted counts from confirmed availability', () => {
  const game = { players: { [pk]: { bag: { wood: 3, plank: 2 }, parked: { grain: 4 } } } }
  const live = inventoryProjection({
    game,
    pk,
    confirmedBag: { wood: 1, plank: 2 },
    pending: [{ id: 'x', state: 'SavedLocal' }],
    shared: true,
  })
  assert.equal(live.showPredicted, true)
  const wood = live.rows.find((r) => r.item === 'wood')
  assert.deepEqual({ confirmed: wood.confirmed, predicted: wood.predicted, differs: wood.differs }, {
    confirmed: 1,
    predicted: 3,
    differs: true,
  })
  assert.equal(live.hasParked, true)
  assert.deepEqual(live.parkedRows, [{ item: 'grain', count: 4 }])
  const solo = inventoryProjection({ game, pk, confirmedBag: { wood: 0 }, pending: [], shared: false })
  assert.equal(solo.showPredicted, false)
  assert.equal(solo.rows.find((r) => r.item === 'wood').confirmed, 3)
})

test('buy button disables as soon as its listing disappears; selection uses stable IDs', () => {
  const world = {
    trades: {
      orderA: { by: other, give: 'plank', n: 2, want: 'wood', count: 1, title: 'Trade A' },
      orderB: { by: pk, give: 'stone', n: 1, want: 'wood', count: 1, title: 'My quest' },
    },
  }
  const first = projectListings({ world, selectedListingId: 'orderA' })
  assert.equal(first.selected, 'orderA')
  assert.equal(first.selectedGone, false)
  assert.equal(buyState({ world, listingId: 'orderA', pk }).enabled, true)
  // Listing disappears: no rendered row and buy is disabled, not silently re-indexed.
  delete world.trades.orderA
  const after = projectListings({ world, selectedListingId: 'orderA' })
  assert.equal(after.listings.some((l) => l.id === 'orderA'), false)
  assert.equal(after.selected, null)
  assert.equal(after.selectedGone, true)
  assert.equal(after.listings[0].id, 'orderB')
  assert.deepEqual(buyState({ world, listingId: 'orderA', pk }), { enabled: false, code: 'LISTING_CLOSED' })
  assert.deepEqual(buyState({ world, listingId: 'orderB', pk }), { enabled: false, code: 'OWN_LISTING' })
})

test('P07 visibility hides listing titles but preserves settlementRef for cancel', () => {
  const prefs = createPreferences({ storage: null })
  prefs.block(other)
  const world = {
    trades: {
      orderA: { by: other, give: 'plank', n: 2, want: 'wood', count: 1, title: 'Secret stall' },
    },
  }
  const view = projectListings({ world, preferences: prefs, selectedListingId: 'orderA' })
  const listing = view.listings[0]
  assert.equal(listing.hidden, true)
  assert.equal(listing.title, undefined)
  assert.equal(listing.settlementRef, 'orderA')
  assert.equal(JSON.stringify(listing).includes('Secret stall'), false)
  const state = marketPostingState({ world, listingId: 'orderA', pk, preferences: prefs })
  assert.equal(state.exists, true)
  assert.equal(state.cancel.enabled, false)
})
