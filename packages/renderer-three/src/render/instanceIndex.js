// Sparse set with a key -> index lookup and swap-delete that updates the moved
// entry's index. Used per shape/material/chunk for tile-to-instance lookup.
export class InstanceIndex {
  constructor() {
    this.entries = []
    this.lookup = new Map()
  }
  get size() {
    return this.entries.length
  }
  has(key) {
    return this.lookup.has(key)
  }
  getIndex(key) {
    const i = this.lookup.get(key)
    return i === undefined ? -1 : i
  }
  get(key) {
    const i = this.lookup.get(key)
    return i === undefined ? undefined : this.entries[i].value
  }
  set(key, value) {
    const i = this.lookup.get(key)
    if (i !== undefined) {
      this.entries[i].value = value
      return i
    }
    return this.add(key, value)
  }
  add(key, value) {
    if (this.lookup.has(key)) return this.set(key, value)
    const index = this.entries.length
    this.entries.push({ key, value })
    this.lookup.set(key, index)
    return index
  }
  remove(key) {
    const index = this.lookup.get(key)
    if (index === undefined) return null
    const last = this.entries.length - 1
    const removed = this.entries[index]
    let movedKey = null
    let movedIndex = null
    if (index !== last) {
      const moved = this.entries[last]
      this.entries[index] = moved
      this.lookup.set(moved.key, index)
      movedKey = moved.key
      movedIndex = index
    }
    this.entries.pop()
    this.lookup.delete(key)
    return { removed, index, movedKey, movedIndex, size: this.entries.length }
  }
  clear() {
    this.entries.length = 0
    this.lookup.clear()
  }
  keys() {
    return this.entries.map((e) => e.key)
  }
  values() {
    return this.entries.map((e) => e.value)
  }
  [Symbol.iterator]() {
    return this.entries[Symbol.iterator]()
  }
}
