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
  /** Canonical terrain profile; defaults to `fw-geography-1` when omitted. */
  terrainProfile?: 'fw-geography-1' | 'strata-terrace-1'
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

export interface ResourceSpawn {
  resource_id: string
  min_count: number
  max_count: number
}

export interface SiteDescriptor {
  id: string
  template: number
  template_id: string
  name: string
  /** Canonical anchor tile and terrain height (raw eighth-tile units). */
  x: number
  y: number
  z: number
  anchor_ax: number
  anchor_az: number
  biome: string
  min_distance: number
  footprint_width: number
  footprint_depth: number
  footprint_radius: number
  discovery_radius: number
  safe_zone: boolean
  service_npc_templates: string[]
  resource_spawns: ResourceSpawn[]
  encounter_template_id: string | null
}

export interface WildlifeDescriptor {
  id: string
  template: number
  wildlife_id: string
  species: string
  behavior: string
  x: number
  y: number
  z: number
  chunk_x: number
  chunk_z: number
  hp: number
  damage_min: number
  damage_max: number
  encounter_template_id: string | null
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
