// Map import preview/validation/confirmation with atomic commit or recovery.
// No partial merge is committed when validation or persistence fails.
import { authenticatedId, isDurablePacket, packetAuthor } from '../../../freenet-client/src/packet.ts'
import type {
  DurableStorage,
  Engine,
  EngineState,
  JournalEntry,
  MapImportPreview,
  OutboxRecord,
  SignedPacket,
  StoredPacket,
} from '../types.ts'

export const MAX_MAP_IMPORT_BYTES = 8_000_000
export const MAX_MAP_EVENTS = 100_000

export class MapImportError extends Error {
  code: string
  constructor(code: string, message: string = code) {
    super(message)
    this.name = 'MapImportError'
    this.code = code
  }
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

export interface MapValidateOptions {
  maxBytes?: number
  maxEvents?: number
  domain?: string
}

export interface ValidatedMap {
  data: { domain?: unknown; events: SignedPacket[] }
  durable: SignedPacket[]
  presence: number
}

export function validateMapExport(text: unknown, options: MapValidateOptions = {}): ValidatedMap {
  const maxBytes = options.maxBytes ?? MAX_MAP_IMPORT_BYTES
  if (typeof text !== 'string') throw new MapImportError('BAD_INPUT', 'Map is not text')
  if (byteLength(text) > maxBytes) throw new MapImportError('TOO_LARGE', 'Map too large')
  let data: { domain?: unknown; events?: unknown } | null
  try {
    data = JSON.parse(text)
  } catch {
    throw new MapImportError('BAD_JSON', 'Map is not valid JSON')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new MapImportError('BAD_SHAPE', 'Map must be an object')
  }
  if (options.domain && data.domain !== options.domain) {
    throw new MapImportError('BAD_DOMAIN', 'Choose an atlas with matching rules')
  }
  if (!Array.isArray(data.events)) {
    throw new MapImportError('BAD_EVENTS', 'Map has no signed event list')
  }
  if (data.events.length > (options.maxEvents ?? MAX_MAP_EVENTS)) {
    throw new MapImportError('TOO_MANY_EVENTS', 'Too many map events')
  }
  const events = data.events as Array<Partial<SignedPacket> | null>
  for (let i = 0; i < events.length; i++) {
    const p = events[i]
    if (
      !p ||
      typeof p !== 'object' ||
      typeof p.m !== 'string' ||
      typeof p.s !== 'string' ||
      p.m.length > 2048 ||
      !/^[0-9a-f]{128}$/.test(p.s)
    ) {
      throw new MapImportError('BAD_PACKET', `Malformed packet at ${i}`)
    }
  }
  const durable: SignedPacket[] = []
  let presence = 0
  for (const p of data.events as SignedPacket[]) {
    let keep = true
    try {
      keep = isDurablePacket(p)
    } catch {
      throw new MapImportError('BAD_BODY', 'Malformed signed body')
    }
    if (keep) durable.push(p)
    else presence++
  }
  return { data: data as ValidatedMap['data'], durable, presence }
}

export interface MapImportOptions extends MapValidateOptions {
  baselineEvents?: SignedPacket[]
  baselineHistory?: number
  baselineRejected?: number
  replay?: (events: SignedPacket[]) => Partial<EngineState>
  engine?: Engine
  shared?: boolean
  confirmed?: boolean
  confirmation?: string
  signal?: { aborted?: boolean }
  now?: () => number
  storage?: DurableStorage | null
  requireDurable?: boolean
  onCommit?: (packets: StoredPacket[], info: { shared: boolean; preview: MapImportPreview }) => unknown
}

export async function previewMapImport(text: unknown, options: MapImportOptions = {}): Promise<MapImportPreview> {
  const { data, durable, presence } = validateMapExport(text, options)
  const before = options.baselineEvents ?? []
  const engine = options.engine
  const replay: (events: SignedPacket[]) => Partial<EngineState> =
    options.replay ??
    (engine
      ? (events) => engine('merge', { events })
      : (events) => ({
          events,
          view: { game: { players: {}, history: [] }, rejected: {}, tip: '', visitors: {} },
        }))
  const result = replay([...before, ...durable])
  const view = result.view
  const history = view?.game?.history?.length ?? 0
  const rejected = Object.keys(view?.rejected ?? {}).length
  const baselineHistory = options.baselineHistory ?? 0
  const baselineRejected = options.baselineRejected ?? 0
  const ids: string[] = []
  for (const p of durable) {
    try {
      ids.push(await authenticatedId(p))
    } catch {
      throw new MapImportError('BAD_BODY', 'Malformed signed body')
    }
  }
  const preview: MapImportPreview = {
    domain: data.domain,
    eventCount: data.events.length,
    durableCount: durable.length,
    presenceExcluded: presence,
    estimatedChanges: {
      appliedDelta: Math.max(0, history - baselineHistory),
      rejectedDelta: Math.max(0, rejected - baselineRejected),
    },
    ids,
    durable,
  }
  return preview
}

export interface PreparedMapImport {
  preview: MapImportPreview
  commit(): Promise<
    | { committed: false; duplicate: true }
    | { committed: true; packets: StoredPacket[]; outbox: OutboxRecord[] }
  >
}

export async function prepareMapImport(text: unknown, options: MapImportOptions = {}): Promise<PreparedMapImport> {
  const preview = await previewMapImport(text, options)
  const shared = options.shared === true
  const confirmed =
    options.confirmed === true ||
    options.confirmation === 'MERGE_SHARED'
  let committed = false
  return {
    preview,
    async commit() {
      if (committed) return { committed: false, duplicate: true }
      if (shared && !confirmed) {
        throw new MapImportError(
          'CONFIRM_REQUIRED',
          'Confirm shared publication before merging this map',
        )
      }
      if (options.signal?.aborted) throw new MapImportError('ABORTED')
      const packets: StoredPacket[] = []
      for (let i = 0; i < preview.durable.length; i++) {
        const p = preview.durable[i]
        packets.push({
          id: preview.ids[i],
          m: p.m,
          s: p.s,
          author: packetAuthor(p) as string | null,
        })
      }
      const outbox: OutboxRecord[] = shared
        ? packets.map((p) => ({
            id: p.id,
            packet: { m: p.m, s: p.s },
            author: p.author as string,
            seq: null,
            state: 'SavedLocal' as const,
            reducerStatus: 'Pending' as const,
            unknown: false,
            attempts: 0,
            quarantined: false,
            fromImport: true,
          }))
        : []
      const journal: JournalEntry[] = [
        {
          id: 'map-import',
          kind: 'map_import',
          count: packets.length,
          shared,
          confirmed,
          at: options.now?.() ?? Date.now(),
        },
      ]
      if (options.storage?.available) {
        try {
          await options.storage.commitImport({ packets, outbox, journal })
        } catch (error) {
          throw new MapImportError(
            'COMMIT_FAILED',
            (error as Error | undefined)?.message || 'Map commit failed; nothing was merged',
          )
        }
      } else if (options.requireDurable) {
        throw new MapImportError(
          'STORAGE_UNAVAILABLE',
          'Storage unavailable; export your map instead',
        )
      }
      await options.onCommit?.(packets, { shared, preview })
      committed = true
      return { committed: true, packets, outbox }
    },
  }
}
