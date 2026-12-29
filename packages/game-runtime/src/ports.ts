import type {WorldConfig,BaseChunk} from '@freeworld/world-storage'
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

export interface Ws1Ports {
  /** World Storage Protocol v1 game contract WASM (for contract key derivation / publishing). */
  gameContractWasm: Uint8Array
  /** Browser rules engine WASM compiled from the same ported game rules. */
  engineWasm: Uint8Array
  /** Deterministic worldgen WASM (`worldgen.wasm`). */
  worldgenWasm: Uint8Array
  worker?:{generate(world:WorldConfig,cx:number,cz:number):Promise<BaseChunk|undefined>;dispose():void}
}

export interface RuntimePorts {
  /** Default world backend; browser app selects 'ws1', headless tests default 'v1'. */
  worldMode?: 'ws1' | 'v1'
  ws1?: Ws1Ports
  storage?: StoragePort | null
  clock?: ClockPort
  crypto?: CryptoPort
  websocket?: WebSocketPort
  location?: LocationPort
  window?: unknown
  matchMedia?: MatchMediaPort
  /** Extra `session()` options (transports, worldKey, timeouts...). */
  session?: Partial<SessionOptions> & {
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
