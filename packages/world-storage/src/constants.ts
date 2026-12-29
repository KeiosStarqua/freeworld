export const PROTOCOL = 'freeworld/world-storage/1'
export const GENERATOR_ID = 'fw-geography-1'
export const CHUNK_SIZE = 32
export const REGION_SIZE_CHUNKS = 32
export const REGION_SIZE = CHUNK_SIZE * REGION_SIZE_CHUNKS
export const HALO = CHUNK_SIZE + 1
export const HALO_SAMPLES = HALO * HALO
export const HEIGHT_UNIT_DENOMINATOR = 8
export const MIN_COORD = -1_048_576
export const MAX_COORD = 1_048_575
export const SEA_LEVEL = 0
export const MIN_HEIGHT = -2048
export const MAX_HEIGHT = 8192
export const MAX_TERRAIN_CELLS = 256
export const MAX_ENTITY_PAGE_SLOTS = 64
export const MAX_TEMPLATE_ID = 15
export const MAX_MANIFEST_HASHES = 64
export const MAX_WRITERS = 16
export const NO_WATER = -2147483648

export const MAX_TERRAIN_PAGE = 3
export const TERRAIN_LAYERS = { height: 0, material: 1, water: 2, reset: 3 } as const

export const BIOME = {
  ocean: 0,
  coastal: 1,
  plains: 2,
  forest: 3,
  mountain: 4,
  wetland: 5,
  desert: 6,
  snow: 7,
} as const

export const MATERIAL = {
  water: 0,
  sand: 1,
  grass: 2,
  dirt: 3,
  stone: 4,
  snow: 5,
  mud: 6,
} as const

export const TEMPLATE = {
  hall: 1,
  house: 2,
  mill: 3,
  well: 4,
  pine: 5,
  broadleaf: 6,
  cactus: 7,
  rock: 8,
  reed: 9,
} as const

export const MAGIC = new TextEncoder().encode('FWWS1')
export const SIGN_PREFIX = new TextEncoder().encode('freeworld/world-storage/1/sign\0')
export const MAGIC_TERRAIN = new TextEncoder().encode('FWTS1')
export const MAGIC_ENTITY = new TextEncoder().encode('FWES1')
export const MAGIC_SUMMARY = new TextEncoder().encode('FWSU1')
export const RECORD_VERSION = 1
export const TERRAIN_RECORD_LEN = 159
export const ENTITY_RECORD_LEN = 221
export const HEAD_RECORD_LEN = 174
export const MAX_UPDATE_RECORDS = 64
export const MAX_STATE_RECORDS = 256
