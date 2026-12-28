// Accessibility helpers: remappable keys, reduced motion preference, touch targets.
export const TOUCH_TARGET_MIN_CSS_PX = 44

export const DEFAULT_KEY_BINDINGS = Object.freeze({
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

const cloneBindings = (bindings) =>
  Object.fromEntries(
    Object.entries(bindings).map(([action, codes]) => [action, [...codes]]),
  )

export class Keymap {
  constructor(bindings = DEFAULT_KEY_BINDINGS) {
    this.bindings = cloneBindings(bindings)
  }
  actionForCode(code) {
    for (const [action, codes] of Object.entries(this.bindings))
      if (codes.includes(code)) return action
    return null
  }
  codesFor(action) {
    return [...(this.bindings[action] || [])]
  }
  bind(action, code, { replace = true } = {}) {
    if (!action || !code) throw Error('action and code are required')
    for (const other of Object.keys(this.bindings)) {
      if (other === action) continue
      this.bindings[other] = this.bindings[other].filter((c) => c !== code)
    }
    const current = this.bindings[action] || []
    if (replace) this.bindings[action] = [code]
    else if (!current.includes(code)) this.bindings[action] = [...current, code]
    else this.bindings[action] = current
    return this
  }
  reset() {
    this.bindings = cloneBindings(DEFAULT_KEY_BINDINGS)
    return this
  }
  toJSON() {
    return { bindings: cloneBindings(this.bindings) }
  }
  static fromJSON(value) {
    if (!value || typeof value !== 'object' || !value.bindings)
      return new Keymap()
    const bindings = {}
    for (const [action, codes] of Object.entries(value.bindings))
      if (Array.isArray(codes))
        bindings[action] = codes.filter((c) => typeof c === 'string')
    return new Keymap({ ...cloneBindings(DEFAULT_KEY_BINDINGS), ...bindings })
  }
}

export function createKeymap(bindings) {
  return new Keymap(bindings)
}

export function loadKeymap(storage, key = 'fw-keymap') {
  try {
    const raw = storage?.getItem?.(key)
    return raw ? Keymap.fromJSON(JSON.parse(raw)) : new Keymap()
  } catch {
    return new Keymap()
  }
}

export function saveKeymap(storage, keymap, key = 'fw-keymap') {
  try {
    storage?.setItem?.(key, JSON.stringify(keymap.toJSON()))
    return true
  } catch {
    return false
  }
}

export function prefersReducedMotion(
  matchMediaFn = typeof globalThis.matchMedia === 'function'
    ? globalThis.matchMedia.bind(globalThis)
    : null,
) {
  try {
    return !!matchMediaFn?.('(prefers-reduced-motion: reduce)')?.matches
  } catch {
    return false
  }
}

export function meetsTouchTarget(width, height, min = TOUCH_TARGET_MIN_CSS_PX) {
  return width >= min && height >= min
}
