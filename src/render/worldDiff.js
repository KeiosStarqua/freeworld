// Tile-level world diff used instead of JSON.stringify of whole world collections.
// Revisions are stable across presence-only view updates.
import { parseTileKey, tileKey } from './chunks.js'

function sameValue(a, b) {
  if (a === b) return true
  if (a == null || b == null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ak = Object.keys(a),
      bk = Object.keys(b)
    if (ak.length !== bk.length) return false
    for (const k of ak) {
      if (!Object.hasOwn(b, k) || !sameValue(a[k], b[k])) return false
    }
    return true
  }
  return false
}

const cloneValue = (v) => (Array.isArray(v) ? v.slice() : { ...v })
const homeKey = (home) => {
  if (!Array.isArray(home) || home.length < 2) return null
  const x = Number(home[0]),
    z = Number(home[1])
  return Number.isFinite(x) && Number.isFinite(z) ? tileKey(x | 0, z | 0) : null
}

function snapshot(world) {
  return {
    cleared: new Set(world?.cleared || []),
    buildings: new Map(
      Object.entries(world?.buildings || {}).map(([k, v]) => [k, cloneValue(v)]),
    ),
    notes: new Map(
      Object.entries(world?.notes || {}).map(([k, v]) => [k, cloneValue(v)]),
    ),
  }
}

export class WorldDiffTracker {
  constructor() {
    this.reset()
  }
  reset() {
    this.initialized = false
    this.revision = 0
    this.prev = null
    this.prevHomeKey = null
    this.tileRevisions = new Map()
    this.lastChangedTiles = []
  }
  update(world, home) {
    const next = snapshot(world)
    const nextHomeKey = homeKey(home)
    const changed = new Set()
    let clearedChanged = false,
      buildingsChanged = false,
      notesChanged = false,
      homeChanged = false
    if (!this.initialized) {
      for (const k of next.cleared) changed.add(k)
      for (const k of next.buildings.keys()) changed.add(k)
      for (const k of next.notes.keys()) changed.add(k)
      if (nextHomeKey) changed.add(nextHomeKey)
      clearedChanged = next.cleared.size > 0
      buildingsChanged = next.buildings.size > 0
      notesChanged = next.notes.size > 0
      homeChanged = nextHomeKey !== null
      this.initialized = true
    } else {
      for (const k of this.prev.cleared)
        if (!next.cleared.has(k)) {
          changed.add(k)
          clearedChanged = true
        }
      for (const k of next.cleared)
        if (!this.prev.cleared.has(k)) {
          changed.add(k)
          clearedChanged = true
        }
      for (const [k, v] of next.buildings) {
        if (!this.prev.buildings.has(k) || !sameValue(this.prev.buildings.get(k), v)) {
          changed.add(k)
          buildingsChanged = true
        }
      }
      for (const k of this.prev.buildings.keys())
        if (!next.buildings.has(k)) {
          changed.add(k)
          buildingsChanged = true
        }
      for (const [k, v] of next.notes) {
        if (!this.prev.notes.has(k) || !sameValue(this.prev.notes.get(k), v)) {
          changed.add(k)
          notesChanged = true
        }
      }
      for (const k of this.prev.notes.keys())
        if (!next.notes.has(k)) {
          changed.add(k)
          notesChanged = true
        }
      if (this.prevHomeKey !== nextHomeKey) {
        homeChanged = true
        if (this.prevHomeKey) changed.add(this.prevHomeKey)
        if (nextHomeKey) changed.add(nextHomeKey)
      }
    }
    const any = changed.size > 0
    if (any) {
      this.revision++
      for (const k of changed) this.tileRevisions.set(k, this.revision)
    }
    const changedTiles = [...changed].sort((a, b) => {
      const [ax, az] = parseTileKey(a),
        [bx, bz] = parseTileKey(b)
      return ax - bx || az - bz
    })
    this.prev = next
    this.prevHomeKey = nextHomeKey
    this.lastChangedTiles = changedTiles
    return {
      changedTiles,
      revision: this.revision,
      clearedChanged,
      buildingsChanged,
      notesChanged,
      homeChanged,
    }
  }
  revisionForTile(tile) {
    return this.tileRevisions.get(tile) ?? 0
  }
}
