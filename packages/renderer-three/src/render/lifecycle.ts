// Tracks DOM listeners added by an imperative view so dispose() removes them all once.
export interface ListenerEntry {
  target: EventTarget
  type: string
  listener: EventListenerOrEventListenerObject
  options?: boolean | AddEventListenerOptions
}

export class ListenerRegistry {
  entries: ListenerEntry[]
  constructor() {
    this.entries = []
  }
  on(
    target: EventTarget | null | undefined,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (!target) return
    target.addEventListener(type, listener, options)
    this.entries.push({ target, type, listener, options })
  }
  dispose(): void {
    for (const { target, type, listener, options } of this.entries)
      target.removeEventListener(type, listener, options)
    this.entries.length = 0
  }
}
