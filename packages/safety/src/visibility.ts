// Render/search-time visibility projection. Hiding never deletes historical
// bytes and never changes settlement keys or game roots.
import { requireText, SafetyError, writeTextNode } from './text.ts'
import type { TextNodeDocument } from './text.ts'
import type { LocalPreferences } from './preferences.ts'

export const PLACEHOLDER_TEXT = 'Hidden content'
export type Surface = 'miniplayer' | 'journal' | 'marketplace' | 'mapPreview' | 'notifications' | 'search'

/** Content item shape; extra fields pass through projection untouched. */
export interface ContentItem {
  id?: string
  order?: string
  subjectId?: string
  pk?: string
  author?: string
  by?: string
  category?: string
  kind?: string
  title?: unknown
  name?: unknown
  label?: unknown
  [key: string]: unknown
}

export interface HiddenPlaceholder {
  kind: string
  id: string
  settlementRef: string
  hidden: true
  hiddenReason: string
  placeholder: string
  deleted: false
  historicalBytesPreserved: true
}

export type VisibleItem<T extends ContentItem = ContentItem> = T & {
  hidden: false
  deleted: false
  historicalBytesPreserved: true
  settlementRef: string
}

export type ProjectedItem<T extends ContentItem = ContentItem> = HiddenPlaceholder | VisibleItem<T>

export interface ModeratorHiddenSource {
  isHidden?(subjectId: string, options?: { scope: ProjectionScope }): boolean
  has?(key: string): boolean
}

export interface ProjectionScope {
  kind: string
  id?: string
}

export interface ProjectionOptions {
  surface?: Surface
  preferences?: Pick<LocalPreferences, 'filterReason'> | null
  moderatorHidden?: ModeratorHiddenSource | null
  scope?: ProjectionScope | null
  kind?: string
}

export const SURFACES: readonly Surface[] = Object.freeze([
  'miniplayer',
  'journal',
  'marketplace',
  'mapPreview',
  'notifications',
  'search',
])

export function assertSurface(surface: unknown): Surface {
  if (!SURFACES.includes(surface as Surface)) throw new SafetyError('BAD_SURFACE', 'Unknown render surface')
  return surface as Surface
}

// Placeholder keeps only an opaque reference used by title-independent
// settlement/cancel flows; hidden titles/labels never reach the view model.
export function hiddenPlaceholder(kind: string, id: unknown, reason = 'hidden'): HiddenPlaceholder {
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

function itemIdentity(item: ContentItem): string {
  const id = item.id ?? item.order ?? item.subjectId ?? item.pk
  if (typeof id !== 'string' || id.length === 0) throw new SafetyError('BAD_ITEM', 'Content needs an id')
  return id
}

function moderatorHides(
  moderatorHidden: ModeratorHiddenSource | null | undefined,
  subjectId: unknown,
  scope: ProjectionScope | null | undefined,
): boolean {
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

export function projectItem<T extends ContentItem = ContentItem>(
  item: T,
  { surface, preferences = null, moderatorHidden = null, scope = null, kind = 'content' }: ProjectionOptions = {},
): ProjectedItem<T> {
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
  const out: ContentItem = { ...item, hidden: false, deleted: false, historicalBytesPreserved: true, settlementRef: id }
  if (typeof out.title === 'string') out.title = requireText(out.title, { maxChars: 48, maxBytes: 192, optional: true })
  if (typeof out.name === 'string') out.name = requireText(out.name, { maxChars: 64, maxBytes: 256, optional: true })
  if (typeof out.label === 'string') out.label = requireText(out.label, { maxChars: 64, maxBytes: 256, optional: true })
  return out as ProjectedItem<T>
}

export function projectView<T extends ContentItem = ContentItem>(
  surface: Surface,
  items: Iterable<T>,
  options: ProjectionOptions = {},
): ProjectedItem<T>[] {
  assertSurface(surface)
  return [...items].map((item) => projectItem(item, { ...options, surface }))
}

export function filterVisible<T extends ContentItem = ContentItem>(items: Iterable<T>, options: ProjectionOptions = {}): T[] {
  return [...items].filter((item) => {
    const projected = projectItem(item, { surface: options.surface || 'search', ...options })
    return !projected.hidden
  })
}

export function searchItems<T extends ContentItem = ContentItem>(
  items: Iterable<T>,
  query: unknown,
  options: ProjectionOptions = {},
): T[] {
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
export function travelerLabel(player: { pk?: unknown; name?: unknown } | null | undefined): {
  pk: string
  name: string
  shortId: string
  label: string
} {
  const pk = typeof player?.pk === 'string' ? player.pk : ''
  if (!/^[0-9a-f]{64}$/.test(pk)) throw new SafetyError('BAD_ID', 'Traveler needs a public key')
  const name = typeof player?.name === 'string' && player.name.trim()
    ? requireText(player.name, { maxChars: 20, maxBytes: 80 })
    : `Scout ${pk.slice(0, 5)}`
  return { pk, name, shortId: pk.slice(0, 8), label: `${name} · ${pk.slice(0, 8)}` }
}

// Hide is not delete: moderators can only change visibility; historical bytes
// and ownership remain, and no replicated record is rewritten.
export function visibilityDecisionKind(_actor?: unknown, { owner = false }: { owner?: boolean } = {}): 'delete' | 'hide' {
  if (owner) return 'delete'
  return 'hide'
}

export function renderProjectedText<N = unknown>(
  doc: TextNodeDocument<N> | null | undefined,
  item: ContentItem,
  options: ProjectionOptions = {},
): N {
  const projected = projectItem(item, options)
  const text = projected.hidden ? PLACEHOLDER_TEXT : String(projected.title ?? projected.name ?? projected.label ?? '')
  return writeTextNode(doc, text)
}
