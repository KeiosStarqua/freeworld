// Sparse set with a key -> index lookup and swap-delete that updates the moved
// entry's index. Used per shape/material/chunk for tile-to-instance lookup.
export interface InstanceEntry<K, V> {
  key: K
  value: V
}
export interface InstanceRemoval<K, V> {
  removed: InstanceEntry<K, V>
  index: number
  movedKey: K | null
  movedIndex: number | null
  size: number
}

export class InstanceIndex<K = string, V = unknown> {
  entries: InstanceEntry<K, V>[]
  lookup: Map<K, number>
  constructor() {
    this.entries = []
    this.lookup = new Map()
  }
  get size() {
    return this.entries.length
  }
  has(key: K): boolean {
    return this.lookup.has(key)
  }
  getIndex(key: K): number {
    const i = this.lookup.get(key)
    return i === undefined ? -1 : i
  }
  get(key: K): V | undefined {
    const i = this.lookup.get(key)
    return i === undefined ? undefined : this.entries[i]?.value
  }
  set(key: K, value: V): number {
    const i = this.lookup.get(key)
    if (i !== undefined) {
      const entry = this.entries[i]
      if (entry) entry.value = value
      return i
    }
    return this.add(key, value)
  }
  add(key: K, value: V): number {
    if (this.lookup.has(key)) return this.set(key, value)
    const index = this.entries.length
    this.entries.push({ key, value })
    this.lookup.set(key, index)
    return index
  }
  remove(key: K): InstanceRemoval<K, V> | null {
    const index = this.lookup.get(key)
    if (index === undefined) return null
    const last = this.entries.length - 1
    const removed = this.entries[index] as InstanceEntry<K, V>
    let movedKey: K | null = null
    let movedIndex: number | null = null
    if (index !== last) {
      const moved = this.entries[last] as InstanceEntry<K, V>
      this.entries[index] = moved
      this.lookup.set(moved.key, index)
      movedKey = moved.key
      movedIndex = index
    }
    this.entries.pop()
    this.lookup.delete(key)
    return { removed, index, movedKey, movedIndex, size: this.entries.length }
  }
  clear(): void {
    this.entries.length = 0
    this.lookup.clear()
  }
  keys(): K[] {
    return this.entries.map((e) => e.key)
  }
  values(): V[] {
    return this.entries.map((e) => e.value)
  }
  [Symbol.iterator](): IterableIterator<InstanceEntry<K, V>> {
    return this.entries[Symbol.iterator]()
  }
}
