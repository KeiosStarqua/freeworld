export interface Bounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export interface WorldConfig {
  worldId: Uint8Array
  epoch: number
  seed: Uint8Array
  bounds?: Bounds
  seaLevel?: number
  minHeight?: number
  maxHeight?: number
}

export interface EntityDescriptor {
  id: string
  template: number
  x: number
  y: number
  z: number
  rot: number
  scale: number
}

export interface BaseChunk {
  cx: number
  cz: number
  halo: number
  size: number
  heights: Int32Array
  biomes: Uint8Array
  materials: Uint8Array
  water: Int32Array
  entities: EntityDescriptor[]
}

export interface MacroSample {
  continentalness: number
  elevation: number
  temperature: number
  moisture: number
  height: number
}

export interface RegionSummary {
  rx: number
  rz: number
  digest: string
  riverCells: number
  lakeCells: number
  portals: number
  cellCount: number
  chunkGrid: number
}

export const DEFAULT_BOUNDS: Bounds = {
  minX: -1_048_576,
  maxX: 1_048_575,
  minZ: -1_048_576,
  maxZ: 1_048_575,
}
