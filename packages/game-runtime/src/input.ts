// Remappable key bindings + reduced-motion helper owned by the runtime.
// Mirrors the renderer's accessibility contract (same storage key and default
// bindings) without importing renderer-three from the framework-agnostic layer.
export const TOUCH_TARGET_MIN_CSS_PX = 44

export const DEFAULT_KEY_BINDINGS: Readonly<Record<string, readonly string[]>> = Object.freeze({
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

export interface KeymapJSON {
  bindings: Record<string, string[]>
}

export interface KeymapStorage {
  getItem?(key: string): string | null
  setItem?(key: string, value: string): void
}

const cloneBindings = (bindings: Readonly<Record<string, readonly string[]>>): Record<string, string[]> =>
  Object.fromEntries(Object.entries(bindings).map(([action, codes]) => [action, [...codes]]))

export class RuntimeKeymap {
  bindings: Record<string, string[]>
  constructor(bindings: Readonly<Record<string, readonly string[]>> = DEFAULT_KEY_BINDINGS) {
    this.bindings = cloneBindings(bindings)
  }
  actionForCode(code: string): string | null {
    for (const [action, codes] of Object.entries(this.bindings)) if (codes.includes(code)) return action
    return null
  }
  codesFor(action: string): string[] {
    return [...(this.bindings[action] || [])]
  }
  bind(action: string, code: string, { replace = true }: { replace?: boolean } = {}): this {
    if (!action || !code) throw Error('action and code are required')
    for (const other of Object.keys(this.bindings)) {
      if (other === action) continue
      this.bindings[other] = (this.bindings[other] ?? []).filter((c) => c !== code)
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
  static fromJSON(value: unknown): RuntimeKeymap {
    const raw = value as KeymapJSON | null | undefined
    if (!raw || typeof raw !== 'object' || !raw.bindings) return new RuntimeKeymap()
    const bindings: Record<string, string[]> = {}
    for (const [action, codes] of Object.entries(raw.bindings as Record<string, unknown>))
      if (Array.isArray(codes)) bindings[action] = codes.filter((c): c is string => typeof c === 'string')
    return new RuntimeKeymap({ ...cloneBindings(DEFAULT_KEY_BINDINGS), ...bindings })
  }
}

export function loadKeymap(storage?: KeymapStorage | null, key = 'fw-keymap'): RuntimeKeymap {
  try {
    const raw = storage?.getItem?.(key)
    return raw ? RuntimeKeymap.fromJSON(JSON.parse(raw)) : new RuntimeKeymap()
  } catch {
    return new RuntimeKeymap()
  }
}

export function saveKeymap(storage: KeymapStorage | null | undefined, keymap: RuntimeKeymap, key = 'fw-keymap'): boolean {
  try {
    storage?.setItem?.(key, JSON.stringify(keymap.toJSON()))
    return true
  } catch {
    return false
  }
}

export function prefersReducedMotion(
  matchMediaFn: ((query: string) => { matches: boolean } | null | undefined) | null = null,
): boolean {
  try {
    return !!matchMediaFn?.('(prefers-reduced-motion: reduce)')?.matches
  } catch {
    return false
  }
}
