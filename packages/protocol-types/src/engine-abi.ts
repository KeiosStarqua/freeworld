import type { SignedPacket } from './packet.ts'

/** Operations of the shipped `engine.wasm` JSON ABI (contracts/legacy-world/src/browser.rs). */
export type EngineOp = 'grid' | 'book' | 'merge' | 'try' | 'reset'

export interface EngineParams {
  /** Required by `grid`. */
  seed?: number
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

/** Response of `book`. */
export interface EngineBookResult {
  craft: unknown
  build: unknown
}

export interface EngineResultMap {
  grid: EngineGridResult
  book: EngineBookResult
  merge: EngineMergeResult
  try: EngineMergeResult
  reset: EngineMergeResult
}

/** Error responses are JSON `{error}`; the wrapper throws them as `Error`. */
export interface EngineErrorResponse {
  error: string
}
