import { bytesConcat, toHex } from './codec.ts'
import { fromHex, type Hex } from './crypto.ts'
import {
  CHUNK_SIZE,
  HALO,
  HALO_SAMPLES,
  MAX_COORD,
  MIN_COORD,
  NO_WATER,
  PROTOCOL,
} from './constants.ts'
import type {
  BaseChunk,
  EntityDescriptor,
  MacroSample,
  RegionSummary,
  SiteDescriptor,
  WildlifeDescriptor,
  WorldConfig,
} from './types.ts'

const MAX_SITE_QUERY_RADIUS = 1024
const MIN_CHUNK_COORD = Math.floor(MIN_COORD / CHUNK_SIZE)
const MAX_CHUNK_COORD = Math.floor(MAX_COORD / CHUNK_SIZE)

function integerInRange(value: number, min: number, max: number, label: string): number {
  if (!Number.isInteger(value)) throw new RangeError(`${label} must be an integer`)
  if (value < min || value > max) throw new RangeError(`${label} out of range`)
  return value
}

interface WasmExports {
  memory: WebAssembly.Memory
  reserve(n: number): number
  run(ptr: number, n: number): number
  size(): number
}

function worldFields(world: WorldConfig): Record<string, unknown> {
  return {
    worldId: toHex(world.worldId),
    epoch: world.epoch,
    seed: toHex(world.seed),
    minX: world.bounds?.minX,
    maxX: world.bounds?.maxX,
    minZ: world.bounds?.minZ,
    maxZ: world.bounds?.maxZ,
    seaLevel: world.seaLevel,
    minHeight: world.minHeight,
    maxHeight: world.maxHeight,
    ...(world.terrainProfile ? { terrainProfile: world.terrainProfile } : {}),
  }
}

export class WorldGenerator {
  private readonly enc = new TextEncoder()
  private readonly dec = new TextDecoder()
  private readonly x: WasmExports

  private constructor(x: WasmExports) {
    this.x = x
  }

  static async fromBytes(wasm: BufferSource): Promise<WorldGenerator> {
    const { instance } = await WebAssembly.instantiate(wasm, {})
    return new WorldGenerator(instance.exports as unknown as WasmExports)
  }

  request<T = unknown>(req: Record<string, unknown>): T {
    const bytes = this.enc.encode(JSON.stringify(req))
    const ptr = this.x.reserve(bytes.length)
    new Uint8Array(this.x.memory.buffer, ptr, bytes.length).set(bytes)
    const out = this.x.run(ptr, bytes.length)
    const text = this.dec.decode(new Uint8Array(this.x.memory.buffer, out, this.x.size()))
    const decoded = JSON.parse(text) as T & { error?: string }
    if (decoded && typeof decoded === 'object' && 'error' in decoded && decoded.error) {
      throw Error(String(decoded.error))
    }
    return decoded
  }

  generatorInfo(): { protocol: string; generator: string; artifactHash: string } {
    return this.request({ op: 'generatorId' })
  }

  worldId(creatorPk: Hex | Uint8Array, nonce: Hex | Uint8Array): string {
    const pk = typeof creatorPk === 'string' ? creatorPk : toHex(creatorPk)
    const n = typeof nonce === 'string' ? nonce : toHex(nonce)
    return this.request<{ worldId: string }>({ op: 'worldId', creatorPk: pk, nonce: n }).worldId
  }

  macro(world: WorldConfig, x: number, z: number): MacroSample {
    return this.request({ op: 'macro', ...worldFields(world), x, z })
  }

  height(world: WorldConfig, x: number, z: number): number {
    return this.request<{ height: number }>({ op: 'height', ...worldFields(world), x, z }).height
  }

  region(world: WorldConfig, rx: number, rz: number): RegionSummary {
    return this.request({ op: 'region', ...worldFields(world), rx, rz })
  }

  chunk(world: WorldConfig, cx: number, cz: number): BaseChunk {
    const raw = this.request<{
      cx: number
      cz: number
      halo: number
      size: number
      heights: number[]
      biomes: number[]
      materials: number[]
      water: number[]
      noWater: number
      entities: EntityDescriptor[]
    }>({ op: 'chunk', ...worldFields(world), cx, cz })
    if (
      raw.heights.length !== HALO_SAMPLES ||
      raw.biomes.length !== CHUNK_SIZE * CHUNK_SIZE ||
      raw.materials.length !== CHUNK_SIZE * CHUNK_SIZE ||
      raw.water.length !== CHUNK_SIZE * CHUNK_SIZE
    ) {
      throw Error('Generator returned malformed chunk arrays')
    }
    return {
      cx: raw.cx,
      cz: raw.cz,
      halo: HALO,
      size: CHUNK_SIZE,
      heights: Int32Array.from(raw.heights),
      biomes: Uint8Array.from(raw.biomes),
      materials: Uint8Array.from(raw.materials),
      water: Int32Array.from(raw.water.map((v) => (v === raw.noWater ? NO_WATER : v))),
      entities: raw.entities,
    }
  }

  spawn(world: WorldConfig, cx: number, cz: number): EntityDescriptor[] {
    return this.request<{ entities: EntityDescriptor[] }>({
      op: 'spawn',
      ...worldFields(world),
      cx,
      cz,
    }).entities
  }

  /** Canonical POIs within `r` tiles (clamped 0..1024), nearest first. */
  sites(world: WorldConfig, x: number, z: number, r = 64): SiteDescriptor[] {
    integerInRange(x, MIN_COORD, MAX_COORD, 'Site x')
    integerInRange(z, MIN_COORD, MAX_COORD, 'Site z')
    if (typeof r !== 'number' || !Number.isFinite(r)) {
      throw new RangeError('Site radius must be a finite number')
    }
    const radius = Math.max(0, Math.min(MAX_SITE_QUERY_RADIUS, Math.trunc(r)))
    const raw = this.request<{ sites: SiteDescriptor[] }>({
      op: 'sites',
      ...worldFields(world),
      x,
      z,
      r: radius,
    })
    if (!Array.isArray(raw.sites)) throw Error('Generator returned malformed sites')
    return raw.sites
  }

  /** Canonical wildlife anchors owned by chunk `(cx, cz)`, sorted by stable ID. */
  wildlife(world: WorldConfig, cx: number, cz: number): WildlifeDescriptor[] {
    integerInRange(cx, MIN_CHUNK_COORD, MAX_CHUNK_COORD, 'Wildlife chunk x')
    integerInRange(cz, MIN_CHUNK_COORD, MAX_CHUNK_COORD, 'Wildlife chunk z')
    const raw = this.request<{ wildlife: WildlifeDescriptor[] }>({
      op: 'wildlife',
      ...worldFields(world),
      cx,
      cz,
    })
    if (!Array.isArray(raw.wildlife)) throw Error('Generator returned malformed wildlife')
    return raw.wildlife
  }
}

export function hexToBytes(hex: string): Uint8Array {
  return fromHex(hex)
}

export function bytesToHex(b: Uint8Array): string {
  return toHex(b)
}

/** Canonical encoding of the request object used by the generator JSON ABI (for tests). */
export function generatorProtocolTag(): string {
  return PROTOCOL
}

export function encodeWorldRequest(
  world: WorldConfig,
  op: string,
  extra: Record<string, unknown> = {},
) {
  return bytesConcat([
    new TextEncoder().encode(JSON.stringify({ op, ...worldFields(world), ...extra })),
  ])
}
