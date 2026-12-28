// Injected browser/network/renderer ports. Node tests pass plain fakes; the
// browser app wires localStorage, location, clock, Web Audio and Three.js.
import type { DurableStorage, Identity, SessionOptions } from '@freeworld/world-client'
import type { EngineFn, GameRenderer, RendererFactoryOptions } from './types.ts'

export interface StoragePort {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

export interface LocationPort {
  pathname: string
  protocol: string
  host: string
  search: string
}

export interface ClockPort {
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (id: unknown) => void
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (id: unknown) => void
}

export interface CryptoPort {
  /** Fresh signing identity (tests inject deterministic identities). */
  newIdentity?: () => Promise<Identity>
  random?: () => number
}

export interface WebSocketPort {
  /** Session transport opener; passed through to `session()` options. */
  openTransport?: SessionOptions['openTransport']
  BroadcastChannel?: SessionOptions['BroadcastChannel']
}

export interface MatchMediaPort {
  (query: string): { matches: boolean } | null | undefined
}

export interface RuntimePorts {
  storage?: StoragePort | null
  clock?: ClockPort
  crypto?: CryptoPort
  websocket?: WebSocketPort
  location?: LocationPort
  window?: unknown
  matchMedia?: MatchMediaPort
  /** Extra `session()` options (indexedDB, transports, worldKey, timeouts...). */
  session?: Partial<SessionOptions> & {
    indexedDB?: unknown
    storage?: DurableStorage
    denyStorage?: boolean
  }
  /** Renderer factory: the app injects `@freeworld/renderer-three`. */
  createRenderer?: (options: RendererFactoryOptions) => GameRenderer
  /** Web Audio chime (browser port); receives note frequencies. */
  sound?: (notes: readonly number[]) => void
  /** Native confirmation dialog port used by restore/import/remove. */
  confirm?: (message: string) => boolean
  /** Save/download port used by traveler/map/report exports. */
  download?: (data: string, filename: string) => void
  /** Optional listener for toast notices (legacy DOM timers). */
  onNotice?: (notice: { message: string; hold: boolean; seq: number }) => void
}
