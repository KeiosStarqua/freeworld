// P08 economy display projection: visible + parked inventory, confirmed vs
// predicted counts, stable order IDs and disabled purchase after a listing
// disappears. Pure functions only.
import balance from '../../../content/economy/trade.json' with { type: 'json' }
import { projectItem } from '../../safety/src/index.js'

export const BALANCE = balance

export function inventoryProjection({
  game,
  pk,
  confirmedBag = null,
  pending = [],
  shared = false,
} = {}) {
  const player = game?.players?.[pk] || {}
  const bag = { ...(player.bag || {}) }
  const parked = { ...(player.parked || {}) }
  const pendingRecords = [...(pending || [])]
  const pendingCount = pendingRecords.length
  const showPredicted = shared && pendingCount > 0
  const confirmed = {}
  const predicted = {}
  const keys = new Set([
    ...Object.keys(bag),
    ...Object.keys(confirmedBag || {}),
  ])
  for (const key of keys) {
    const local = bag[key] || 0
    const base = showPredicted ? (confirmedBag?.[key] ?? 0) : local
    confirmed[key] = base
    predicted[key] = local
  }
  const rows = [...keys]
    .filter((k) => (confirmed[k] || 0) > 0 || (predicted[k] || 0) > 0 || (bag[k] || 0) > 0)
    .sort()
    .map((k) => ({
      item: k,
      confirmed: confirmed[k] || 0,
      predicted: predicted[k] || 0,
      differs: showPredicted && (confirmed[k] || 0) !== (predicted[k] || 0),
      parked: parked[k] || 0,
    }))
  const parkedRows = Object.keys(parked)
    .filter((k) => parked[k] > 0)
    .sort()
    .map((k) => ({ item: k, count: parked[k] }))
  return {
    bag,
    parked,
    confirmed,
    predicted,
    rows,
    parkedRows,
    showPredicted,
    pendingCount,
    hasParked: parkedRows.length > 0,
  }
}

export function tradeExists(world, id) {
  return !!world?.trades && Object.hasOwn(world.trades, id)
}

// Buy button state is computed from the current projection at click/render
// time so a vanished listing can never keep an enabled purchase button.
export function buyState({ world, listingId, pk }) {
  if (!tradeExists(world, listingId))
    return { enabled: false, code: 'LISTING_CLOSED' }
  const trade = world.trades[listingId]
  if (trade.by === pk) return { enabled: false, code: 'OWN_LISTING' }
  return { enabled: true, code: 'OPEN' }
}

export function cancelState({ world, listingId, pk }) {
  if (!tradeExists(world, listingId))
    return { enabled: false, code: 'LISTING_CLOSED' }
  const trade = world.trades[listingId]
  if (trade.by !== pk) return { enabled: false, code: 'SELLER_ONLY' }
  return { enabled: true, code: 'OPEN' }
}

function listingView(id, trade, { preferences = null, moderatorHidden = null } = {}) {
  const projected = projectItem(
    {
      id,
      title: trade.title || '',
      by: trade.by,
      category: 'trade',
      give: trade.give,
      n: trade.n,
      want: trade.want,
      count: trade.count,
    },
    { surface: 'marketplace', preferences, moderatorHidden, kind: 'listing' },
  )
  return {
    ...projected,
    id,
    settlementRef: id,
    status: 'open',
    give: trade.give,
    n: trade.n,
    want: trade.want,
    count: trade.count,
  }
}

export function projectListings({
  world,
  preferences = null,
  moderatorHidden = null,
  selectedListingId = null,
} = {}) {
  const trades = world?.trades || {}
  const ids = Object.keys(trades).sort()
  const listings = ids.map((id) => listingView(id, trades[id], { preferences, moderatorHidden }))
  const selected = selectedListingId && ids.includes(selectedListingId) ? selectedListingId : null
  return {
    listings,
    hasListing: (id) => ids.includes(id),
    selected,
    selectedGone: !!selectedListingId && !ids.includes(selectedListingId),
  }
}

export function marketPostingState({ world, listingId, pk, preferences, moderatorHidden }) {
  const view = projectListings({ world, preferences, moderatorHidden, selectedListingId: listingId })
  const listing = view.listings.find((item) => item.id === listingId) || null
  if (!listing)
    return {
      exists: false,
      listing: null,
      buy: { enabled: false, code: 'LISTING_CLOSED' },
      cancel: { enabled: false, code: 'LISTING_CLOSED' },
    }
  return {
    exists: true,
    listing,
    buy: buyState({ world, listingId, pk }),
    cancel: cancelState({ world, listingId, pk }),
  }
}

const TOOL_KEYS = ['axe', 'pick']
export function toolSummaries() {
  return TOOL_KEYS.map((key) => {
    const asset = balance.assets[key]
    const bonus = asset?.tool_bonus || asset?.toolBonus || null
    return { item: key, asset, bonus }
  })
}

export function constructionCost(kind) {
  return balance.construction_costs[kind] || null
}

export function recipeBill(kind) {
  return balance.recipes[kind]?.bill || null
}

export function groupNotice(game, pk) {
  const player = game?.players?.[pk] || {}
  return {
    realm: player.realm || 'haven',
    parked: player.parked || null,
    activeGroup:
      player.economyGroup ||
      player.activeGroup ||
      `realm:${player.realm || 'haven'}`,
    homeGroup: player.homeGroup || null,
  }
}
