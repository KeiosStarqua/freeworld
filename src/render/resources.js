// Tracks owned GPU resources so replaced/realm-scoped objects are disposed once.
export class ResourceTracker {
  constructor() {
    this.items = new Set()
    this.disposed = 0
    this.released = 0
  }
  track(resource) {
    if (resource) this.items.add(resource)
    return resource
  }
  release(resource) {
    if (!resource || !this.items.delete(resource)) return false
    if (typeof resource.dispose === 'function') resource.dispose()
    this.disposed++
    this.released++
    return true
  }
  releaseMany(resources) {
    let n = 0
    for (const r of resources || []) if (this.release(r)) n++
    return n
  }
  disposeAll() {
    let n = 0
    for (const r of this.items) {
      if (typeof r.dispose === 'function') r.dispose()
      n++
    }
    this.items.clear()
    this.disposed += n
    return n
  }
  get size() {
    return this.items.size
  }
  has(resource) {
    return this.items.has(resource)
  }
}
