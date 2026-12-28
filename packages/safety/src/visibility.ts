// Render/search-time visibility projection. Hiding never deletes historical
// bytes and never changes settlement keys or game roots.
import { requireText, SafetyError, writeTextNode } from './text.ts'

export const PLACEHOLDER_TEXT = 'Hidden content'
export const SURFACES = Object.freeze([
  'miniplayer',
  'journal',
  'marketplace',
  'mapPreview',
  'notifications',
  'search',
])

export function assertSurface(surface) {
  if (!SURFACES.includes(surface)) throw new SafetyError('BAD_SURFACE', 'Unknown render surface')
  return surface
}

// Placeholder keeps only an opaque reference used by title-independent
// settlement/cancel flows; hidden titles/labels never reach the view model.
export function hiddenPlaceholder(kind, id, reason = 'hidden') {
  const ref = requireText(String(id ?? ''), { maxChars: 128, maxBytes: 256 })
  return {
    kind,
    id: ref,
    settlementRef: ref,
    hidden: true,
    hiddenReason: reason,
    placeholder: PLACEHOLDER_TEXT,
    deleted: false,
    historicalBytesPreserved: true,
  }
}

function itemIdentity(item) {
  const id = item.id ?? item.order ?? item.subjectId ?? item.pk
  if (typeof id !== 'string' || id.length === 0) throw new SafetyError('BAD_ITEM', 'Content needs an id')
  return id
}

function moderatorHides(moderatorHidden, subjectId, scope) {
  if (!moderatorHidden || typeof subjectId !== 'string' || !subjectId) return false
  if (typeof moderatorHidden.isHidden === 'function') {
    try {
      if (moderatorHidden.isHidden(subjectId, scope ? { scope } : undefined)) return true
    } catch {}
  }
  if (typeof moderatorHidden.has !== 'function') return false
  if (moderatorHidden.has(subjectId)) return true
  if (moderatorHidden.has('atlas::' + subjectId)) return true
  if (scope && scope.kind === 'nation' && scope.id) {
    return moderatorHidden.has(`nation:${scope.id}:${subjectId}`)
  }
  return false
}

export function projectItem(item, { surface, preferences = null, moderatorHidden = null, scope = null, kind = 'content' } = {}) {
  assertSurface(surface)
  if (!item || typeof item !== 'object') throw new SafetyError('BAD_ITEM', 'Expected content')
  const id = itemIdentity(item)
  if (
    moderatorHides(moderatorHidden, id, scope) ||
    (typeof item.subjectId === 'string' && moderatorHides(moderatorHidden, item.subjectId, scope))
  ) {
    return hiddenPlaceholder(kind, id, 'moderator')
  }
  const reason = preferences?.filterReason?.({
    author: item.author ?? item.by,
    category: item.category ?? item.kind,
  })
  if (reason) return hiddenPlaceholder(kind, id, reason)
  const out = { ...item, hidden: false, deleted: false, historicalBytesPreserved: true, settlementRef: id }
  if (typeof out.title === 'string') out.title = requireText(out.title, { maxChars: 48, maxBytes: 192, optional: true })
  if (typeof out.name === 'string') out.name = requireText(out.name, { maxChars: 64, maxBytes: 256, optional: true })
  if (typeof out.label === 'string') out.label = requireText(out.label, { maxChars: 64, maxBytes: 256, optional: true })
  return out
}

export function projectView(surface, items, options = {}) {
  assertSurface(surface)
  return [...items].map((item) => projectItem(item, { ...options, surface }))
}

export function filterVisible(items, options = {}) {
  return [...items].filter((item) => {
    const projected = projectItem(item, { surface: options.surface || 'search', ...options })
    return !projected.hidden
  })
}

export function searchItems(items, query, options = {}) {
  const q = requireText(query, { maxChars: 64, maxBytes: 256, optional: true }).toLowerCase()
  const visible = filterVisible(items, { ...options, surface: 'search' })
  if (!q) return visible
  return visible.filter((item) => {
    const haystack = [item.title, item.name, item.label, item.author, item.pk]
      .filter((v) => typeof v === 'string')
      .join(' ')
      .toLowerCase()
    return haystack.includes(q)
  })
}

// Two travelers with the same display name stay distinct because every label
// carries the public key suffix and filters key on pk, never on name.
export function travelerLabel(player) {
  const pk = typeof player?.pk === 'string' ? player.pk : ''
  if (!/^[0-9a-f]{64}$/.test(pk)) throw new SafetyError('BAD_ID', 'Traveler needs a public key')
  const name = typeof player.name === 'string' && player.name.trim()
    ? requireText(player.name, { maxChars: 20, maxBytes: 80 })
    : `Scout ${pk.slice(0, 5)}`
  return { pk, name, shortId: pk.slice(0, 8), label: `${name} · ${pk.slice(0, 8)}` }
}

// Hide is not delete: moderators can only change visibility; historical bytes
// and ownership remain, and no replicated record is rewritten.
export function visibilityDecisionKind(actor, { owner = false } = {}) {
  if (owner) return 'delete'
  return 'hide'
}

export function renderProjectedText(doc, item, options = {}) {
  const projected = projectItem(item, options)
  const text = projected.hidden ? PLACEHOLDER_TEXT : String(projected.title ?? projected.name ?? projected.label ?? '')
  return writeTextNode(doc, text)
}
