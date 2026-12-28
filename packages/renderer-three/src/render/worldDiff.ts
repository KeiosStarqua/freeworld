// Tile-level world diff used instead of JSON.stringify of whole world collections.
// Revisions are stable across presence-only view updates.
import { parseTileKey, tileKey } from './chunks.ts'

/** Tile-keyed record values (building/note entries): arrays or plain objects. */
export type TileValue = unknown[] | Record<string, unknown>
export interface WorldLike {
  cleared?: Iterable<string> | null
  buildings?: Record<string, TileValue> | null
  notes?: Record<string, TileValue> | null
}
export interface WorldDiffResult {
  changedTiles: string[]
  revision: number
  clearedChanged: boolean
  buildingsChanged: boolean
  notesChanged: boolean
  homeChanged: boolean
}
interface WorldSnapshot {
  cleared: Set<string>
  buildings: Map<string, TileValue>
  notes: Map<string, TileValue>
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a == null || b == null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ao = a as Record<string, unknown>
    const bo = b as Record<string, unknown>
    const ak = Object.keys(ao),
      bk = Object.keys(bo)
    if (ak.length !== bk.length) return false
    for (const k of ak) {
      if (!Object.hasOwn(bo, k) || !sameValue(ao[k], bo[k])) return false
    }
    return true
  }
  return false
}

const cloneValue = (v: TileValue): TileValue => (Array.isArray(v) ? v.slice() : { ...v })
const homeKey = (home: unknown): string | null => {
  if (!Array.isArray(home) || home.length < 2) return null
  const x = Number(home[0]),
    z = Number(home[1])
  return Number.isFinite(x) && Number.isFinite(z) ? tileKey(x | 0, z | 0) : null
}

function snapshot(world: WorldLike | null | undefined): WorldSnapshot {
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
  initialized!: boolean
  revision!: number
  prev!: WorldSnapshot | null
  prevHomeKey!: string | null
  tileRevisions!: Map<string, number>
  lastChangedTiles!: string[]
  constructor() {
    this.reset()
  }
  reset(): void {
    this.initialized = false
    this.revision = 0
    this.prev = null
    this.prevHomeKey = null
    this.tileRevisions = new Map()
    this.lastChangedTiles = []
  }
  update(world: WorldLike | null | undefined, home?: unknown): WorldDiffResult {
    const next = snapshot(world)
    const nextHomeKey = homeKey(home)
    const changed = new Set<string>()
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
      const prev = this.prev as WorldSnapshot
      for (const k of prev.cleared)
        if (!next.cleared.has(k)) {
          changed.add(k)
          clearedChanged = true
        }
      for (const k of next.cleared)
        if (!prev.cleared.has(k)) {
          changed.add(k)
          clearedChanged = true
        }
      for (const [k, v] of next.buildings) {
        if (!prev.buildings.has(k) || !sameValue(prev.buildings.get(k), v)) {
          changed.add(k)
          buildingsChanged = true
        }
      }
      for (const k of prev.buildings.keys())
        if (!next.buildings.has(k)) {
          changed.add(k)
          buildingsChanged = true
        }
      for (const [k, v] of next.notes) {
        if (!prev.notes.has(k) || !sameValue(prev.notes.get(k), v)) {
          changed.add(k)
          notesChanged = true
        }
      }
      for (const k of prev.notes.keys())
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
  revisionForTile(tile: string): number {
    return this.tileRevisions.get(tile) ?? 0
  }
}
