import {
  FreenetWsApi,
  ContractKey,
  GetRequest,
  SubscribeRequest,
  UpdateRequest,
  UpdateData,
  DeltaUpdate,
  UpdateDataType,
  DisconnectRequest,
} from '@freenetorg/freenet-stdlib'
import type { SignedPacket } from '../../protocol-types/src/index.ts'
import { withTimeout } from './transport.ts'
import { authenticatedId } from './packet.ts'

export interface TransportHandlers {
  onNotification?(packets: SignedPacket[]): void
  onClose?(reason: string): void
  onError?(error: unknown): void
}

export interface OpenTransportOptions {
  timeoutMs?: number
}

export interface RawRead {
  key: ContractKey
  bytes: Uint8Array
  packets: SignedPacket[]
}

/** The transport object returned by `openTransport`. */
export interface NodeTransport {
  readonly key: ContractKey
  readonly fullKey: ContractKey | null
  read(): Promise<{ key: ContractKey; packets: SignedPacket[] }>
  readRaw(): Promise<RawRead>
  subscribe(): Promise<void>
  send(payload: SignedPacket[] | { packets?: SignedPacket[] }): Promise<unknown>
  close(): void
  _markStopped(): void
}

/** Subset of the stdlib update payload that we read. */
interface UpdatePayload {
  state?: ArrayLike<number>
  delta?: ArrayLike<number>
}

const enc = new TextEncoder(),
  dec = new TextDecoder()

/** Decode contract state/delta bytes into packets (or the raw object for unknown shapes). */
function decode(bytes: ArrayLike<number> | null | undefined): SignedPacket[] {
  if (!bytes?.length) return []
  const state: unknown = JSON.parse(dec.decode(Uint8Array.from(bytes)))
  if (Array.isArray(state)) return state as SignedPacket[]
  const events = (state as { events?: unknown } | null)?.events
  if (state && Array.isArray(events)) return events as SignedPacket[]
  // Legacy shape: a non-array object is passed through unchanged.
  if (state && typeof state === 'object') return state as unknown as SignedPacket[]
  return []
}

// Low-level Freenet transport. The full ContractKey returned by the initial
// GET is preserved for subsequent GET/SUBSCRIBE/UPDATE requests.
export async function openTransport(
  url: string | URL,
  keyString: string,
  handlers: TransportHandlers = {},
  options: OpenTransportOptions = {},
): Promise<NodeTransport> {
  const timeoutMs = options.timeoutMs ?? 15000
  let key = ContractKey.fromInstanceId(keyString)
  let fullKey: ContractKey | null = null
  let api: FreenetWsApi | undefined
  const node = (): FreenetWsApi => {
    if (!api) throw Error('Node unavailable')
    return api
  }
  let opened = false
  let stopped = false
  const currentKey = () => fullKey || key
  const bounded = <T>(promise: Promise<T>, label?: string): Promise<T> =>
    withTimeout(promise, timeoutMs, label || 'node')

  const readRaw = async (): Promise<RawRead> => {
    const reply = await bounded(
      node().get(new GetRequest(currentKey(), false, false)),
      'get',
    )
    if (reply?.key?.instance) fullKey = reply.key
    const bytes = Uint8Array.from(reply?.state ?? [])
    return { key: fullKey || key, bytes, packets: decode(bytes) }
  }

  try {
    await bounded(
      new Promise<void>((resolve, reject) => {
        api = new FreenetWsApi(
          new URL(url),
          {
            onOpen() {
              opened = true
              resolve()
            },
            onClose(_code: number, reason: string) {
              if (stopped) return
              if (!opened) reject(Error('Node unavailable'))
              else handlers.onClose?.(reason || 'closed')
            },
            onErr(e: unknown) {
              const error = Error(String((e as { cause?: unknown } | null)?.cause ?? e))
              if (!opened) reject(error)
              else handlers.onError?.(error)
            },
            onContractGet() {},
            onContractPut() {},
            onContractNotFound() {},
            onContractUpdate() {},
            onDelegateResponse() {},
            onContractUpdateNotification(n: { update?: { updateData?: unknown } | null }) {
              if (stopped) return
              try {
                const data = n.update?.updateData as UpdatePayload | null | undefined
                const packets: SignedPacket[] = []
                if (data?.state?.length) packets.push(...decode(data.state))
                if (data?.delta?.length) packets.push(...decode(data.delta))
                if (!data?.state?.length && !data?.delta?.length) {
                  readRaw()
                    .then((r) => handlers.onNotification?.(r.packets))
                    .catch((error) => {
                      if (!stopped) handlers.onError?.(error)
                    })
                } else {
                  handlers.onNotification?.(packets)
                }
              } catch (error) {
                console.warn(error)
                if (!stopped) handlers.onError?.(error)
              }
            },
          },
          '',
        )
      }),
      'open',
    )
  } catch (error) {
    stopped = true
    try {
      api?.disconnect(new DisconnectRequest('Goodbye')).catch(() => {})
    } catch {}
    throw error
  }

  return {
    get key(): ContractKey {
      return currentKey()
    },
    get fullKey(): ContractKey | null {
      return fullKey
    },
    async read() {
      const r = await readRaw()
      return { key: r.key, packets: r.packets }
    },
    async readRaw() {
      return readRaw()
    },
    async subscribe() {
      await bounded(
        node().subscribe(new SubscribeRequest(currentKey(), [])),
        'subscribe',
      )
    },
    async send(payload: SignedPacket[] | { packets?: SignedPacket[] }) {
      const events = Array.isArray(payload) ? payload : payload?.packets ?? []
      const data = new DeltaUpdate(
        Array.from(enc.encode(JSON.stringify(events))),
      )
      return bounded(
        node().update(
          new UpdateRequest(
            currentKey(),
            new UpdateData(UpdateDataType.DeltaUpdate, data),
          ),
        ),
        'update',
      )
    },
    close() {
      if (stopped) return
      stopped = true
      try {
        api?.disconnect(new DisconnectRequest('Goodbye')).catch(() => {})
      } catch {}
    },
    _markStopped() {
      stopped = true
    },
  }
}

// Backwards-compatible facade used by tests/node.mjs and scripts/freenet/host-map.mjs.
// Startup still does GET -> subscribe -> GET, buffers notifications during
// bootstrap, deduplicates by authenticated ID and fences stale generations.
export interface ConnectedNode {
  read(): Promise<Uint8Array>
  pull(): Promise<SignedPacket[]>
  subscribe(): Promise<void>
  send(events: SignedPacket[] | { packets?: SignedPacket[] }): Promise<unknown>
  close(): void
  reconnect(): Promise<ConnectedNode>
  readonly generation: number
  readonly key: ContractKey
}

export async function connect(
  url: string | URL,
  keyString: string,
  receive: (packets: SignedPacket[]) => void,
  closed: () => void = () => {},
): Promise<ConnectedNode> {
  let generation = 0
  let active: NodeTransport | null = null
  let stopped = false
  let booting = true
  let buffer: SignedPacket[] = []
  const seen = new Set<string>()

  const dispatch = async (gen: number, packets: SignedPacket[]): Promise<void> => {
    if (stopped || gen !== generation) return
    const fresh: SignedPacket[] = []
    for (const packet of packets) {
      let id: string
      try {
        id = await authenticatedId(packet)
      } catch {
        continue
      }
      if (stopped || gen !== generation) return
      if (seen.has(id)) continue
      seen.add(id)
      fresh.push(packet)
    }
    if (fresh.length && !stopped && gen === generation) receive(fresh)
  }

  const boot = async (): Promise<ConnectedNode> => {
    const gen = ++generation
    if (active) {
      try {
        active.close()
      } catch {}
      active = null
    }
    booting = true
    buffer = []
    const transport = await openTransport(url, keyString, {
      onNotification(packets) {
        if (stopped || gen !== generation) return
        if (booting) buffer.push(...(packets ?? []))
        else dispatch(gen, packets ?? [])
      },
      onClose() {
        if (stopped || gen !== generation) return
        closed()
      },
      onError() {},
    })
    if (stopped || gen !== generation) {
      transport.close()
      throw Error('stale connection generation')
    }
    active = transport
    try {
      const first = await transport.readRaw()
      if (stopped || gen !== generation) throw Error('stale connection generation')
      await transport.subscribe()
      if (stopped || gen !== generation) throw Error('stale connection generation')
      const second = await transport.readRaw()
      if (stopped || gen !== generation) throw Error('stale connection generation')
      const buffered = buffer
      buffer = []
      booting = false
      await dispatch(gen, [
        ...first.packets,
        ...second.packets,
        ...buffered,
      ])
    } catch (error) {
      if (gen === generation) {
        try {
          transport.close()
        } catch {}
        active = null
        stopped = true
      }
      throw error
    }
    return {
      read: async () => {
        const genAtCall = generation
        const r = await transport.readRaw()
        if (stopped || genAtCall !== generation)
          throw Error('stale connection generation')
        return r.bytes
      },
      pull: async () => {
        const genAtCall = generation
        const r = await transport.readRaw()
        if (stopped || genAtCall !== generation)
          throw Error('stale connection generation')
        return r.packets
      },
      subscribe: async () => {
        const genAtCall = generation
        await transport.subscribe()
        if (stopped || genAtCall !== generation)
          throw Error('stale connection generation')
      },
      send: async (events) => {
        const genAtCall = generation
        const result = await transport.send(events)
        if (stopped || genAtCall !== generation)
          throw Error('stale connection generation')
        return result
      },
      close: () => {
        stopped = true
        generation++
        try {
          transport.close()
        } catch {}
        if (active === transport) active = null
      },
      reconnect: async () => {
        stopped = false
        return boot()
      },
      get generation() {
        return gen
      },
      get key() {
        return transport.key
      },
    }
  }
  return boot()
}
