// Personal mute/block/filter preferences. These are local-only and are never
// written into replicated events, atlas exports, or gameplay roots.
import { isPlainObject, requireText, SafetyError } from './text.ts'

export const SAFETY_STORAGE_KEY = 'freeworld.safety.v1'
const PUBLIC_ID = /^[0-9a-f]{64}$/

/** Storage subset used for persistence (DOM `Storage` satisfies it). */
export interface PreferencesStorage {
  getItem?(key: string): string | null
  setItem?(key: string, value: string): void
}

export interface PreferencesSnapshot {
  version: 1
  muted: string[]
  blocked: string[]
  hiddenCategories: string[]
}

export interface LocalPreferencesOptions {
  storage?: PreferencesStorage | null
  key?: string
  initial?: unknown
}

const defaultStorage = (): PreferencesStorage | null => {
  try {
    return globalThis.localStorage || null
  } catch {
    return null
  }
}

function checkId(value: unknown, code = 'BAD_ID'): string {
  if (typeof value !== 'string' || !PUBLIC_ID.test(value)) {
    throw new SafetyError(code, 'Expected a lowercase 64-hex public ID')
  }
  return value
}

export function validatePreferences(raw: unknown): PreferencesSnapshot {
  if (!isPlainObject(raw)) throw new SafetyError('BAD_PREFS', 'Expected a preferences object')
  for (const key of Object.keys(raw)) {
    if (!['version', 'muted', 'blocked', 'hiddenCategories'].includes(key)) {
      throw new SafetyError('BAD_PREFS', 'Unexpected preference field')
    }
  }
  if (raw.version !== undefined && raw.version !== 1) {
    throw new SafetyError('BAD_PREFS', 'Unsupported preferences version')
  }
  const idList = (value: unknown): string[] => {
    if (value === undefined) return []
    if (!Array.isArray(value)) throw new SafetyError('BAD_PREFS', 'Expected an ID list')
    return [...new Set(value.map((id) => checkId(id)))]
  }
  const catList = (value: unknown): string[] => {
    if (value === undefined) return []
    if (!Array.isArray(value)) throw new SafetyError('BAD_PREFS', 'Expected a category list')
    return [...new Set(value.map((c) => requireText(c, { maxChars: 32, maxBytes: 64 })))]
  }
  return {
    version: 1,
    muted: idList(raw.muted),
    blocked: idList(raw.blocked),
    hiddenCategories: catList(raw.hiddenCategories),
  }
}

export class LocalPreferences {
  storage: PreferencesStorage | null
  key: string
  muted: Set<string>
  blocked: Set<string>
  hiddenCategories: Set<string>

  constructor({ storage = defaultStorage(), key = SAFETY_STORAGE_KEY, initial = null }: LocalPreferencesOptions = {}) {
    this.storage = storage
    this.key = key
    const loaded = initial ?? this._read()
    const safe = validatePreferences(loaded || { version: 1 })
    this.muted = new Set(safe.muted)
    this.blocked = new Set(safe.blocked)
    this.hiddenCategories = new Set(safe.hiddenCategories)
  }

  _read(): unknown {
    try {
      const text = this.storage?.getItem?.(this.key)
      return text ? JSON.parse(text) : null
    } catch {
      return null
    }
  }

  _write(): boolean {
    if (!this.storage?.setItem) return false
    try {
      this.storage.setItem(this.key, JSON.stringify(this.snapshot()))
      return true
    } catch {
      return false
    }
  }

  snapshot(): PreferencesSnapshot {
    return {
      version: 1,
      muted: [...this.muted].sort(),
      blocked: [...this.blocked].sort(),
      hiddenCategories: [...this.hiddenCategories].sort(),
    }
  }

  // Explicitly excluded from replicated saves/roots. Merging a remote save
  // must ignore this namespace rather than importing another user's blocks.
  replicatedState(): null {
    return null
  }

  mute(pk: unknown): this {
    this.muted.add(checkId(pk))
    this._write()
    return this
  }

  unmute(pk: unknown): this {
    this.muted.delete(checkId(pk))
    this._write()
    return this
  }

  block(pk: unknown): this {
    this.blocked.add(checkId(pk))
    this._write()
    return this
  }

  unblock(pk: unknown): this {
    this.blocked.delete(checkId(pk))
    this._write()
    return this
  }

  hideCategory(category: unknown): this {
    this.hiddenCategories.add(requireText(category, { maxChars: 32, maxBytes: 64 }))
    this._write()
    return this
  }

  unhideCategory(category: unknown): this {
    this.hiddenCategories.delete(requireText(category, { maxChars: 32, maxBytes: 64 }))
    this._write()
    return this
  }

  isMuted(pk: unknown): boolean {
    return typeof pk === 'string' && this.muted.has(pk)
  }

  isBlocked(pk: unknown): boolean {
    return typeof pk === 'string' && this.blocked.has(pk)
  }

  isCategoryHidden(category: unknown): boolean {
    return typeof category === 'string' && this.hiddenCategories.has(category)
  }

  filterReason({ author, category }: { author?: unknown; category?: unknown } = {}): 'blocked' | 'muted' | 'category' | null {
    if (this.isBlocked(author)) return 'blocked'
    if (this.isMuted(author)) return 'muted'
    if (this.isCategoryHidden(category)) return 'category'
    return null
  }
}

export function createPreferences(options?: LocalPreferencesOptions): LocalPreferences {
  return new LocalPreferences(options)
}

export const PERSONAL_FIELDS = Object.freeze([
  'safety',
  'personalPreferences',
  'preferences',
  'muted',
  'blocked',
  'hiddenCategories',
  'localBlock',
  'localMute',
  'report',
  'reports',
  'telemetry',
])

export function stripPersonalFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripPersonalFields)
  if (!isPlainObject(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (PERSONAL_FIELDS.includes(key)) continue
    out[key] = stripPersonalFields(item)
  }
  return out
}
