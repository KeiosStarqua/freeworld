// Tracks owned GPU resources so replaced/realm-scoped objects are disposed once.
export interface Disposable {
  dispose?: () => void
}

export class ResourceTracker<T extends Disposable = Disposable> {
  items: Set<T>
  disposed: number
  released: number
  constructor() {
    this.items = new Set()
    this.disposed = 0
    this.released = 0
  }
  track<R extends T | null | undefined>(resource: R): R {
    if (resource) this.items.add(resource as T)
    return resource
  }
  release(resource: T | null | undefined): boolean {
    if (!resource || !this.items.delete(resource)) return false
    if (typeof resource.dispose === 'function') resource.dispose()
    this.disposed++
    this.released++
    return true
  }
  releaseMany(resources?: Iterable<T> | null): number {
    let n = 0
    for (const r of resources || []) if (this.release(r)) n++
    return n
  }
  disposeAll(): number {
    let n = 0
    for (const r of this.items) {
      if (typeof r.dispose === 'function') r.dispose()
      n++
    }
    this.items.clear()
    this.disposed += n
    return n
  }
  get size(): number {
    return this.items.size
  }
  has(resource: T): boolean {
    return this.items.has(resource)
  }
}
