// Compare old/new projection outcomes by stable action/order IDs and render
// corrections without repeating purchases or erasing drafts.

export function outcomeMap(view) {
  const map = new Map()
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

export function diffOutcomes(prevView, nextView) {
  const before = outcomeMap(prevView)
  const after = outcomeMap(nextView)
  const changes = []
  const ids = new Set([...before.keys(), ...after.keys()])
  for (const id of ids) {
    const old = before.get(id) || { status: 'absent' }
    const now = after.get(id) || { status: 'absent' }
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

function bagOf(view, pk) {
  return view?.game?.players?.[pk]?.bag || {}
}

export function bagChanges(prevView, nextView, pk) {
  const before = bagOf(prevView, pk)
  const after = bagOf(nextView, pk)
  const out = []
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of [...keys].sort()) {
    const from = before[key] || 0
    const to = after[key] || 0
    if (from !== to) out.push({ item: key, before: from, after: to, delta: to - from })
  }
  return out
}

function listingsOf(view, realm) {
  return view?.game?.realms?.[realm]?.trades || {}
}

function describeGatherCorrection(change, afterView, action, pk) {
  const reason = change.after.reason || ''
  const isGather =
    action?.Gather ||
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
export function detectCorrections(prevView, nextView, {
  pk = null,
  realm = 'haven',
  actionsById = new Map(),
  prevListings = null,
} = {}) {
  if (!prevView || !nextView) return []
  const corrections = []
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

function kilo(value) {
  return typeof value === 'string' && value.length > 0
}
