// Compare old/new projection outcomes by stable action/order IDs and render
// corrections without repeating purchases or erasing drafts.

import type { StringKey } from './strings.ts'

/** Accepted-history row: [actionId, by, world, label]. */
export type HistoryEntry = readonly [id: string, by: string, world: unknown, label: string]

/** Minimal projection view the correction diffing reads. */
export interface OutcomeView {
  rejected?: Record<string, string>
  game?: {
    history?: readonly HistoryEntry[]
    players?: Record<string, { bag?: Record<string, number> } | undefined>
    realms?: Record<string, { trades?: Record<string, TradeLike> } | undefined>
  }
}

export interface TradeLike {
  by?: string
  [key: string]: unknown
}

export type Outcome =
  | { status: 'rejected'; reason: string; by?: undefined }
  | { status: 'applied'; by: string; world: unknown; label: string; reason?: undefined }
  | { status: 'absent'; by?: undefined; reason?: undefined }

export interface OutcomeChange {
  id: string
  before: Outcome
  after: Outcome
  reverted: boolean
  rejected: boolean
  applied: boolean
}

export interface BagChange {
  item: string
  before: number
  after: number
  delta: number
}

export interface Correction {
  id: string
  code: 'TREE_HARVESTED_FIRST' | 'LISTING_CLOSED'
  messageKey: StringKey
  params: Record<string, unknown>
  actionId: string
  outcomeBefore: string
  outcomeAfter: string
  reason: string
  changes: BagChange[]
  journal: { tab: 'Journal'; actionId?: string; listingId?: string }
  retry: { action: unknown; actionId: string } | null
  draftPreserved: boolean
}

export function outcomeMap(view: OutcomeView | null | undefined): Map<string, Outcome> {
  const map = new Map<string, Outcome>()
  const rejected = view?.rejected || {}
  for (const [id, reason] of Object.entries(rejected)) {
    map.set(id, { status: 'rejected', reason })
  }
  for (const entry of view?.game?.history || []) {
    const [id, by, world, label] = entry
    map.set(id, { status: 'applied', by, world, label })
  }
  return map
}

export function diffOutcomes(prevView: OutcomeView | null | undefined, nextView: OutcomeView | null | undefined): OutcomeChange[] {
  const before = outcomeMap(prevView)
  const after = outcomeMap(nextView)
  const changes: OutcomeChange[] = []
  const ids = new Set([...before.keys(), ...after.keys()])
  for (const id of ids) {
    const old: Outcome = before.get(id) || { status: 'absent' }
    const now: Outcome = after.get(id) || { status: 'absent' }
    if (old.status !== now.status || old.reason !== now.reason) {
      changes.push({
        id,
        before: old,
        after: now,
        reverted: old.status === 'applied' && now.status === 'rejected',
        rejected: old.status !== 'rejected' && now.status === 'rejected',
        applied: old.status !== 'applied' && now.status === 'applied',
      })
    }
  }
  changes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return changes
}

function bagOf(view: OutcomeView | null | undefined, pk: string | null | undefined): Record<string, number> {
  return (pk != null && view?.game?.players?.[pk]?.bag) || {}
}

export function bagChanges(prevView: OutcomeView | null | undefined, nextView: OutcomeView | null | undefined, pk: string | null | undefined): BagChange[] {
  const before = bagOf(prevView, pk)
  const after = bagOf(nextView, pk)
  const out: BagChange[] = []
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of [...keys].sort()) {
    const from = before[key] || 0
    const to = after[key] || 0
    if (from !== to) out.push({ item: key, before: from, after: to, delta: to - from })
  }
  return out
}

function listingsOf(view: OutcomeView | null | undefined, realm: string): Record<string, TradeLike> {
  return view?.game?.realms?.[realm]?.trades || {}
}

function describeGatherCorrection(
  change: OutcomeChange,
  afterView: OutcomeView,
  action: unknown,
  pk: string | null | undefined,
): { code: 'TREE_HARVESTED_FIRST'; messageKey: StringKey; params: Record<string, unknown> } | null {
  const reason = change.after.reason || ''
  const isGather =
    (action as { Gather?: unknown } | null)?.Gather ||
    /gather/i.test(change.after.reason || '') ||
    /tree|pine|oak/i.test(change.after.reason || '')
  if (isGather || /Already gathered/i.test(reason)) {
    const bag = bagOf(afterView, pk)
    const planks = bag.plank || 0
    const need = Math.max(0, 2 - planks)
    if (need === 2) return { code: 'TREE_HARVESTED_FIRST', messageKey: 'correction.treeHarvested', params: { n: 2 } }
    return {
      code: 'TREE_HARVESTED_FIRST',
      messageKey: 'correction.treeHarvested',
      params: { n: need },
    }
  }
  return null
}

// Returns a list of correction records. Each record carries a stable machine
// code, localized message key, before/after outcome IDs, journal link and an
// optional retry action that is never auto-executed.
export function detectCorrections(prevView: OutcomeView | null | undefined, nextView: OutcomeView | null | undefined, {
  pk = null,
  realm = 'haven',
  actionsById = new Map(),
  prevListings = null,
}: {
  pk?: string | null
  realm?: string
  actionsById?: { get?: (id: string) => unknown }
  prevListings?: Record<string, TradeLike> | null
} = {}): Correction[] {
  if (!prevView || !nextView) return []
  const corrections: Correction[] = []
  const changes = diffOutcomes(prevView, nextView)
  for (const change of changes) {
    if (!change.reverted && !change.rejected) continue
    const action = actionsById.get?.(change.id) || null
    const owner = change.before.by || change.after.by
    const own = !pk || !owner || owner === pk
    if (!own) continue
    const gather = describeGatherCorrection(change, nextView, action, pk)
    if (!gather) continue
    corrections.push({
      id: `corr:${change.id}`,
      code: gather.code,
      messageKey: gather.messageKey,
      params: gather.params,
      actionId: change.id,
      outcomeBefore: change.before.status,
      outcomeAfter: change.after.status,
      reason: change.after.reason || '',
      changes: bagChanges(prevView, nextView, pk),
      journal: { tab: 'Journal', actionId: change.id },
      retry: action ? { action, actionId: change.id } : null,
      draftPreserved: true,
    })
  }
  // Listings that disappeared between views (another buyer or seller cancel)
  // produce a correction with a stable listing ID, never a list index.
  const beforeTrades = prevListings ?? listingsOf(prevView, realm)
  const afterTrades = listingsOf(nextView, realm)
  for (const id of Object.keys(beforeTrades)) {
    if (Object.hasOwn(afterTrades, id)) continue
    const previous = beforeTrades[id]
    if (pk && previous.by !== pk) continue
    corrections.push({
      id: `corr:listing:${id}`,
      code: 'LISTING_CLOSED',
      messageKey: 'correction.listingClosed',
      params: {},
      actionId: id,
      outcomeBefore: 'open',
      outcomeAfter: 'closed',
      reason: 'listing gone',
      changes: bagChanges(prevView, nextView, pk),
      journal: { tab: 'Journal', listingId: id },
      retry: null,
      draftPreserved: true,
    })
  }
  return corrections
}

function kilo(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0
}
