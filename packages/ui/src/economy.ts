// P08 economy display projection: visible + parked inventory, confirmed vs
// predicted counts, stable order IDs and disabled purchase after a listing
// disappears. Pure functions only.
import balance from '../../../content/economy/trade.json' with { type: 'json' }
import { projectItem } from '../../safety/src/index.ts'

export const BALANCE = balance

export type Bag = Record<string, number>

export interface Trade {
  by?: string
  title?: string
  give: string
  n: number
  want: string
  count: number
  [key: string]: unknown
}

export interface TradeWorld {
  trades?: Record<string, Trade>
  [key: string]: unknown
}

export interface PlayerEconomy {
  bag?: Bag
  parked?: Bag
  realm?: string
  economyGroup?: string
  activeGroup?: string
  homeGroup?: string
}

export interface EconomyGame {
  players?: Record<string, PlayerEconomy | undefined>
}

export interface InventoryRow {
  item: string
  confirmed: number
  predicted: number
  differs: boolean
  parked: number
}

export interface InventoryProjection {
  bag: Bag
  parked: Bag
  confirmed: Bag
  predicted: Bag
  rows: InventoryRow[]
  parkedRows: { item: string; count: number }[]
  showPredicted: boolean
  pendingCount: number
  hasParked: boolean
}

export type PurchaseCode = 'LISTING_CLOSED' | 'OWN_LISTING' | 'SELLER_ONLY' | 'OPEN'
export interface ActionState {
  enabled: boolean
  code: PurchaseCode
}

export function inventoryProjection({
  game,
  pk,
  confirmedBag = null,
  pending = [],
  shared = false,
}: {
  game?: EconomyGame | null
  pk?: string
  confirmedBag?: Bag | null
  pending?: readonly unknown[] | null
  shared?: boolean
} = {}): InventoryProjection {
  const player: PlayerEconomy = (pk !== undefined && game?.players?.[pk]) || {}
  const bag = { ...(player.bag || {}) }
  const parked = { ...(player.parked || {}) }
  const pendingRecords = [...(pending || [])]
  const pendingCount = pendingRecords.length
  const showPredicted = shared && pendingCount > 0
  const confirmed: Bag = {}
  const predicted: Bag = {}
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

export function tradeExists(world: TradeWorld | null | undefined, id: unknown): boolean {
  return !!world?.trades && Object.hasOwn(world.trades, id as string)
}

// Buy button state is computed from the current projection at click/render
// time so a vanished listing can never keep an enabled purchase button.
export function buyState({ world, listingId, pk }: { world?: TradeWorld | null; listingId: string; pk?: string }): ActionState {
  if (!tradeExists(world, listingId))
    return { enabled: false, code: 'LISTING_CLOSED' }
  const trade = world!.trades![listingId]
  if (trade.by === pk) return { enabled: false, code: 'OWN_LISTING' }
  return { enabled: true, code: 'OPEN' }
}

export function cancelState({ world, listingId, pk }: { world?: TradeWorld | null; listingId: string; pk?: string }): ActionState {
  if (!tradeExists(world, listingId))
    return { enabled: false, code: 'LISTING_CLOSED' }
  const trade = world!.trades![listingId]
  if (trade.by !== pk) return { enabled: false, code: 'SELLER_ONLY' }
  return { enabled: true, code: 'OPEN' }
}

type ProjectOptions = NonNullable<Parameters<typeof projectItem>[1]>
type ListingOptions = {
  preferences?: ProjectOptions['preferences']
  moderatorHidden?: ProjectOptions['moderatorHidden']
}

function listingView(id: string, trade: Trade, { preferences = null, moderatorHidden = null }: ListingOptions = {}) {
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
}: ListingOptions & { world?: TradeWorld | null; selectedListingId?: string | null } = {}) {
  const trades = world?.trades || {}
  const ids = Object.keys(trades).sort()
  const listings = ids.map((id) => listingView(id, trades[id], { preferences, moderatorHidden }))
  const selected = selectedListingId && ids.includes(selectedListingId) ? selectedListingId : null
  return {
    listings,
    hasListing: (id: string) => ids.includes(id),
    selected,
    selectedGone: !!selectedListingId && !ids.includes(selectedListingId),
  }
}

export function marketPostingState({ world, listingId, pk, preferences, moderatorHidden }: ListingOptions & { world?: TradeWorld | null; listingId: string; pk?: string }) {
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
    const asset = (balance.assets as Record<string, { tool_bonus?: unknown; toolBonus?: unknown } | undefined>)[key]
    const bonus = asset?.tool_bonus || asset?.toolBonus || null
    return { item: key, asset, bonus }
  })
}

export function constructionCost(kind: string) {
  return (balance.construction_costs as Record<string, unknown>)[kind] || null
}

export function recipeBill(kind: string) {
  return (balance.recipes as Record<string, { bill?: unknown } | undefined>)[kind]?.bill || null
}

export function groupNotice(game: EconomyGame | null | undefined, pk: string | undefined) {
  const player: PlayerEconomy = (pk !== undefined && game?.players?.[pk]) || {}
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
