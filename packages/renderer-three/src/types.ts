// Public typed surface of the imperative Three.js renderer.
import type { QualityGovernor } from './render/quality.ts'
import type { Keymap, KeymapJSON } from './render/accessibility.ts'
import type { StructureBuilding } from './art.ts'
import type { StreamChunkData } from './streamWorld.ts'
import type {
  SiteDescriptorLike,
  WildlifeDescriptorLike,
} from './render/landmarks.ts'

/** Terrain tile: `[heightEighths, resourceKind]` (kind 0 = none, 1..5 resources). */
export type GridTile = readonly [number, number]
/** Row-major (145 x 145) terrain grid produced by the WASM engine `grid` call. */
export type Grid = ArrayLike<GridTile>
/** Calls into the Rust/WASM rules engine (`store.engine`). */
export type WorldEngine = (op: string, args?: Record<string, unknown>) => unknown

/** Realm snapshot the renderer draws (subset of the game view). */
export interface RealmState {
  seed: number | string
  buildings: Record<string, StructureBuilding>
  notes: Record<string, Record<string, unknown> | unknown[]>
  cleared: Iterable<string>
  [key: string]: unknown
}
export interface ScenePlayer {
  name?: string
  homes: Record<string, readonly [number, number]>
  [key: string]: unknown
}
/** `[receivedAt, realmId, x*100, z*100, yawDegrees]` presence sample; receivedAt may be a `seq:id` stamp. */
export type VisitorSample = readonly [number | string, string, number, number, number]
/** Game view handed to `WorldRenderer.set`. */
export interface SceneView {
  game: {
    realms: Record<string, RealmState>
    players: Record<string, ScenePlayer>
    designs?: Record<string, { style?: number } | undefined>
    [key: string]: unknown
  }
  visitors: Record<string, VisitorSample>
  [key: string]: unknown
}

export type SunOffset = [number, number, number]
export type SunInput = readonly number[] | { x: number; y: number; z: number }
/** Keymap, keymap JSON, or a plain action -> codes bindings object. */
export type KeymapInput = Keymap | KeymapJSON | Record<string, readonly string[]>

export type QualityConfig = QualityGovernor['config']
export interface QualityState {
  level: number
  name: string
  config: QualityConfig
  manual: boolean
}
/** Result of a quality-governor evaluation (`null` when unchanged). */
export type QualityResult = ReturnType<QualityGovernor['setManual']>

export interface SceneInfo {
  target: [number, number]
  resource: number
  height: number
  /** Canonical resource code at an arbitrary tile (0 when unloaded/blocked). */
  resourceAt?: (x: number, z: number) => number
  pos: [number, number]
  dir: number
  yaw: number
  peers: string[]
  travelers: [string, number, number][]
  distance: number
  /** Rendered canonical site markers near the player (visual queries only). */
  sites?: readonly SiteDescriptorLike[]
  /** Decorative canonical wildlife anchors in loaded chunks (visual only). */
  wildlife?: readonly WildlifeDescriptorLike[]
}

export interface RenderStats {
  lighting?:import("./render/lighting.ts").LightPreset
  style?:"original"|"strata"
  catalogDigest?:string
  frame: unknown
  quality: QualityState & Record<string, unknown>
  chunks: unknown
  chunkStates: number
  pendingChunkRequests: number
  counters: Record<string, number>
  culling: { visible: number; culled: number }
  shadows: { refreshes: number; dirty: boolean; nearbyOnly: boolean }
  allocations: {
    frameBudgetUsed: number
    frameBudgetMax: number
    rejectedUnits: number
  }
  resources: Record<string, number>
  context: { lost: number; restored: number; active: boolean }
  scheduler: { runs: number; steps: number; busy: boolean }
  reducedMotion: boolean
  keys: unknown
}

/** Imperative handle returned by `createScene` / `createWorldRenderer`. */
export interface WorldRenderer {
  setLighting?(value:import("./render/lighting.ts").LightPreset):void
  setStyle?(style:"original"|"strata"):void
  set(view: SceneView, realmId: string, me: string, where?: readonly number[] | null): void
  start(): void
  /** Feed a keydown event (the caller owns the keydown listener). */
  moveKey(e: Pick<KeyboardEvent, 'code' | 'repeat'>): void
  /** Clear held keys, click-to-move path and virtual stick. */
  stop(): void
  /** Canonical POI descriptors within radius (clamped 0..1024); no state writes. */
  sitesNear?(x: number, z: number, r?: number): SiteDescriptorLike[]
  /** Canonical wildlife descriptors owned by the chunk at tile (x, z). */
  wildlifeNear?(x: number, z: number): WildlifeDescriptorLike[]
  /** Virtual joystick axes in [-1, 1]; mutate in place. */
  stick: { x: number; z: number }
  drawMap(canvas: HTMLCanvasElement, big?: boolean): void
  info(): SceneInfo
  goToPeer(key: string): boolean
  go(x: number, z: number): void
  zoom(step: number): void
  goHome(): boolean
  stats(): RenderStats
  getQuality(): QualityState
  setQuality(value: number | string | null): QualityState
  setKeymap(next: KeymapInput): KeymapJSON
  getKeymap(): KeymapJSON
  setReducedMotion(value: boolean): boolean
  setSun(offset: SunInput): SunOffset
  getSun(): SunOffset
  /** Stops RAF, removes every listener it added and frees GPU resources. Idempotent. */
  dispose(): void
}

/** Chunk source for the streamed World Storage v1 renderer. */
export interface RenderStream {
  subscribe?(receive:(chunk:StreamChunkData)=>void):()=>void
  loadChunk(cx: number, cz: number): Promise<StreamChunkData>
}

export interface WorldRendererOptions {
  /** Existing canvas to draw on. When omitted a canvas is created inside `container`. */
  canvas?: HTMLCanvasElement
  /** Host element for the created canvas (required when `canvas` is omitted). */
  container?: HTMLElement
  /** Rules runtime; only the WASM `engine` call is needed. */
  runtime: { engine: WorldEngine }
  /** Called when HUD-relevant state (target, minimap) changed. */
  onChange?: () => void
  /** World Storage v1 chunk stream; when set, uses the streamed renderer. */
  stream?: RenderStream
}
