// Accessibility helpers: remappable keys, reduced motion preference, touch targets.
export const TOUCH_TARGET_MIN_CSS_PX = 44

export type KeyBindings = Record<string, readonly string[]>
export type KeymapJSON = { bindings: Record<string, string[]> }
/** Minimal Storage subset used for persistence. */
export interface KeymapStorage {
  getItem?(key: string): string | null
  setItem?(key: string, value: string): void
}
export type MatchMediaFn = (query: string) => { matches: boolean } | null | undefined

export const DEFAULT_KEY_BINDINGS: Readonly<KeyBindings> = Object.freeze({
  moveForward: Object.freeze(['KeyW', 'ArrowUp']),
  moveBack: Object.freeze(['KeyS', 'ArrowDown']),
  strafeLeft: Object.freeze(['KeyA']),
  strafeRight: Object.freeze(['KeyD']),
  turnLeft: Object.freeze(['ArrowLeft']),
  turnRight: Object.freeze(['ArrowRight']),
  run: Object.freeze(['ShiftLeft', 'ShiftRight']),
  jump: Object.freeze(['Space']),
  interact: Object.freeze(['KeyE']),
})

const cloneBindings = (bindings: Readonly<KeyBindings>): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(bindings).map(([action, codes]) => [action, [...codes]]),
  )

export class Keymap {
  bindings: Record<string, string[]>
  constructor(bindings: Readonly<KeyBindings> = DEFAULT_KEY_BINDINGS) {
    this.bindings = cloneBindings(bindings)
  }
  actionForCode(code: string): string | null {
    for (const [action, codes] of Object.entries(this.bindings))
      if (codes.includes(code)) return action
    return null
  }
  codesFor(action: string): string[] {
    return [...(this.bindings[action] || [])]
  }
  bind(action: string, code: string, { replace = true }: { replace?: boolean } = {}): this {
    if (!action || !code) throw Error('action and code are required')
    for (const other of Object.keys(this.bindings)) {
      if (other === action) continue
      this.bindings[other] = (this.bindings[other] ?? []).filter((c: string) => c !== code)
    }
    const current = this.bindings[action] || []
    if (replace) this.bindings[action] = [code]
    else if (!current.includes(code)) this.bindings[action] = [...current, code]
    else this.bindings[action] = current
    return this
  }
  reset(): this {
    this.bindings = cloneBindings(DEFAULT_KEY_BINDINGS)
    return this
  }
  toJSON(): KeymapJSON {
    return { bindings: cloneBindings(this.bindings) }
  }
  static fromJSON(value: unknown): Keymap {
    const raw = value as KeymapJSON | null | undefined
    if (!raw || typeof raw !== 'object' || !raw.bindings) return new Keymap()
    const bindings: Record<string, string[]> = {}
    for (const [action, codes] of Object.entries(raw.bindings as Record<string, unknown>))
      if (Array.isArray(codes))
        bindings[action] = codes.filter((c): c is string => typeof c === 'string')
    return new Keymap({ ...cloneBindings(DEFAULT_KEY_BINDINGS), ...bindings })
  }
}

export function createKeymap(bindings?: Readonly<KeyBindings>): Keymap {
  return new Keymap(bindings)
}

export function loadKeymap(storage?: KeymapStorage | null, key = 'fw-keymap'): Keymap {
  try {
    const raw = storage?.getItem?.(key)
    return raw ? Keymap.fromJSON(JSON.parse(raw)) : new Keymap()
  } catch {
    return new Keymap()
  }
}

export function saveKeymap(storage: KeymapStorage | null | undefined, keymap: Keymap, key = 'fw-keymap'): boolean {
  try {
    storage?.setItem?.(key, JSON.stringify(keymap.toJSON()))
    return true
  } catch {
    return false
  }
}

export function prefersReducedMotion(
  matchMediaFn: MatchMediaFn | null = typeof globalThis.matchMedia === 'function'
    ? (globalThis.matchMedia.bind(globalThis) as MatchMediaFn)
    : null,
): boolean {
  try {
    return !!matchMediaFn?.('(prefers-reduced-motion: reduce)')?.matches
  } catch {
    return false
  }
}

export function meetsTouchTarget(width: number, height: number, min = TOUCH_TARGET_MIN_CSS_PX): boolean {
  return width >= min && height >= min
}
