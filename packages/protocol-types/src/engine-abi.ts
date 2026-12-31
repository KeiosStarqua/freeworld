import type { SignedPacket } from './packet.ts'

/** Operations of the shipped `engine.wasm` JSON ABI (contracts/world/src/browser.rs). */
export type EngineOp = 'grid' | 'tile' | 'resources' | 'book' | 'merge' | 'try' | 'reset'

export interface EngineParams {
  /** Required by `grid` (legacy finite grid). */
  seed?: number
  /** Required by `tile`. */
  x?: number
  z?: number
  /** Required by `resources` (canonical chunk surface resources). */
  cx?: number
  cz?: number
  /** Packet batch for `merge`, `try`, `reset`. */
  events?: SignedPacket[]
}

export type EngineRequest = EngineParams & { domain: string; op: EngineOp }

/**
 * The rules view is owned by Rust; TypeScript only reads it. Kept loose on
 * purpose so TS never becomes a second rules definition.
 */
export type EngineView = Record<string, any> // eslint-disable-line -- Rust-owned JSON, narrowed by consumers

/** Response of `merge` / `try` / `reset`. */
export interface EngineMergeResult {
  view: EngineView
  events: SignedPacket[]
}

/** Response of `grid` (Rust-owned terrain grid JSON). */
export type EngineGridResult = any // Rust-owned JSON

/** Response of `tile`: canonical query for the active world rule profile. */
export interface EngineTileResult {
  /** Height in eighth-tile units. */
  height: number
  /** Tile is covered by canonical water. */
  water: boolean
  /** Resource code 0..5 (1 pine, 2 stone, 3 fiber, 4 crystal, 5 broadleaf). */
  resource: number
  /** A generated settlement structure occupies the tile. */
  structure: boolean
}

export interface EngineSurfaceResource {
  id: string
  template: number
  x: number
  z: number
  resource: number
}

/** Response of `resources` (canonical chunk surface resources). */
export interface EngineResourcesResult {
  resources: EngineSurfaceResource[]
}

/** Response of `book`. */
export interface EngineBookResult {
  craft: unknown
  build: unknown
  quests?: unknown
  skills?: unknown
}

export interface EngineResultMap {
  grid: EngineGridResult
  tile: EngineTileResult
  resources: EngineResourcesResult
  book: EngineBookResult
  merge: EngineMergeResult
  try: EngineMergeResult
  reset: EngineMergeResult
}

/** Error responses are JSON `{error}`; the wrapper throws them as `Error`. */
export interface EngineErrorResponse {
  error: string
}
