// Per shape/material/chunk instanced buffers with reuse and swap-delete indices.
import * as T from 'three'
import { geometries, materials } from '../art.js'
import { InstanceIndex } from './instanceIndex.js'

const nextCapacity = (n) => {
  let c = 4
  while (c < n) c *= 2
  return c
}

export class ChunkBucket {
  constructor(group, key) {
    this.key = key
    const [shape, type] = key.split(' ')
    this.shape = shape
    this.type = type
    this.geometry = geometries[shape]
    this.material = materials[type]
    if (!this.geometry || !this.material)
      throw Error('Unknown batch bucket: ' + key)
    this.group = group
    this.mesh = null
    this.capacity = 0
    this.index = new InstanceIndex()
    this.count = 0
    this.reuses = 0
    this.creations = 0
    this.disposals = 0
  }
  _ensureCapacity(size) {
    if (this.mesh && this.capacity >= size) return
    const capacity = nextCapacity(size)
    if (this.mesh) {
      this.group.remove(this.mesh)
      this.mesh.dispose()
      this.disposals++
    }
    const mesh = new T.InstancedMesh(this.geometry, this.material, capacity)
    mesh.count = 0
    mesh.visible = false
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.frustumCulled = true
    this.mesh = mesh
    this.capacity = capacity
    this.creations++
    this.group.add(mesh)
  }
  update(entries = []) {
    const desired = new Map()
    const perTile = new Map()
    for (const e of entries) {
      const base = e.tile ?? 'any'
      const n = perTile.get(base) || 0
      perTile.set(base, n + 1)
      desired.set(base + '#' + n, e)
    }
    // Remove stale instance keys with swap-delete (moved lookup indices update).
    for (const key of this.index.keys())
      if (!desired.has(key)) this.index.remove(key)
    for (const [key, entry] of desired) this.index.set(key, entry)
    const size = this.index.size
    if (!size) {
      if (this.mesh) {
        this.mesh.count = 0
        this.mesh.visible = false
      }
      this.count = 0
      return { size: 0, reused: false }
    }
    const existed = !!this.mesh && this.capacity >= size
    this._ensureCapacity(size)
    const mesh = this.mesh
    let i = 0
    for (const entry of this.index) {
      const e = entry.value
      mesh.setMatrixAt(i, e.matrix)
      mesh.setColorAt(i, e.color)
      i++
    }
    mesh.count = size
    mesh.visible = true
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere?.()
    this.count = size
    if (existed) this.reuses++
    return { size, reused: existed }
  }
  setShadows(enabled) {
    if (!this.mesh) return
    const cast = !!enabled && this.type === 'normal'
    this.mesh.castShadow = cast
    this.mesh.receiveShadow = cast
  }
  clear() {
    for (const key of this.index.keys()) this.index.remove(key)
    if (this.mesh) {
      this.mesh.count = 0
      this.mesh.visible = false
    }
    this.count = 0
  }
  dispose() {
    this.clear()
    if (this.mesh) {
      this.group.remove(this.mesh)
      this.mesh.dispose()
      this.disposals++
      this.mesh = null
      this.capacity = 0
    }
  }
}

export class ChunkRenderer {
  constructor({ parent, shadows = true } = {}) {
    this.parent = parent
    this.shadows = shadows
    this.chunks = new Map()
    this.disposedMeshes = 0
    this.createdMeshes = 0
    this.reusedBuffers = 0
    this.rebuilds = 0
  }
  rebuildChunk(chunkId, lod, batch) {
    let chunk = this.chunks.get(chunkId)
    if (!chunk) {
      const group = new T.Group()
      group.name = 'chunk:' + chunkId
      group.userData.chunkId = chunkId
      this.parent?.add(group)
      chunk = { id: chunkId, group, buckets: new Map(), lod, instances: 0 }
      this.chunks.set(chunkId, chunk)
    }
    chunk.lod = lod
    const incoming = batch?.batches || new Map()
    for (const [key, entries] of incoming) {
      let bucket = chunk.buckets.get(key)
      if (!bucket) {
        bucket = new ChunkBucket(chunk.group, key)
        chunk.buckets.set(key, bucket)
      }
      const beforeCreate = bucket.creations,
        beforeDispose = bucket.disposals
      const result = bucket.update(entries)
      this.createdMeshes += bucket.creations - beforeCreate
      this.disposedMeshes += bucket.disposals - beforeDispose
      if (result.size === 0) {
        const d = bucket.disposals
        bucket.dispose()
        this.disposedMeshes += bucket.disposals - d
        chunk.buckets.delete(key)
        continue
      }
      if (result.reused) this.reusedBuffers++
      bucket.setShadows(this.shadows && lod === 0)
    }
    for (const [key, bucket] of [...chunk.buckets]) {
      if (!incoming.has(key)) {
        const d = bucket.disposals
        bucket.dispose()
        this.disposedMeshes += bucket.disposals - d
        chunk.buckets.delete(key)
      }
    }
    chunk.instances = 0
    for (const bucket of chunk.buckets.values()) chunk.instances += bucket.count
    this.rebuilds++
    return chunk
  }
  setLodShadows(chunkId, lod) {
    const chunk = this.chunks.get(chunkId)
    if (!chunk) return
    chunk.lod = lod
    for (const bucket of chunk.buckets.values())
      bucket.setShadows(this.shadows && lod === 0)
  }
  setShadowsEnabled(enabled) {
    this.shadows = !!enabled
    for (const chunk of this.chunks.values())
      for (const bucket of chunk.buckets.values())
        bucket.setShadows(this.shadows && chunk.lod === 0)
  }
  removeChunk(chunkId) {
    const chunk = this.chunks.get(chunkId)
    if (!chunk) return false
    for (const bucket of chunk.buckets.values()) {
      const d = bucket.disposals
      bucket.dispose()
      this.disposedMeshes += bucket.disposals - d
    }
    chunk.buckets.clear()
    this.parent?.remove(chunk.group)
    chunk.group.clear()
    this.chunks.delete(chunkId)
    return true
  }
  disposeAll() {
    let n = 0
    for (const id of [...this.chunks.keys()]) if (this.removeChunk(id)) n++
    return n
  }
  get stats() {
    let buckets = 0,
      instances = 0,
      capacity = 0,
      meshCount = 0
    for (const chunk of this.chunks.values()) {
      buckets += chunk.buckets.size
      for (const bucket of chunk.buckets.values()) {
        instances += bucket.count
        capacity += bucket.capacity
        meshCount += bucket.mesh ? 1 : 0
      }
    }
    return {
      chunks: this.chunks.size,
      buckets,
      meshCount,
      instances,
      capacity,
      rebuilds: this.rebuilds,
      reusedBuffers: this.reusedBuffers,
      disposedMeshes: this.disposedMeshes,
      createdMeshes: this.createdMeshes,
    }
  }
}
