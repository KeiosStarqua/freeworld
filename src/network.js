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
import { withTimeout } from './sync/transport.js'
import { authenticatedId } from './sync/packet.js'

const enc = new TextEncoder(),
  dec = new TextDecoder()

function decode(bytes) {
  if (!bytes?.length) return []
  const state = JSON.parse(dec.decode(Uint8Array.from(bytes)))
  if (Array.isArray(state)) return state
  if (state && Array.isArray(state.events)) return state.events
  if (state && typeof state === 'object') return state
  return []
}

// Low-level Freenet transport. The full ContractKey returned by the initial
// GET is preserved for subsequent GET/SUBSCRIBE/UPDATE requests.
export async function openTransport(url, keyString, handlers = {}, options = {}) {
  const timeoutMs = options.timeoutMs ?? 15000
  let key = ContractKey.fromInstanceId(keyString)
  let fullKey = null
  let api
  let opened = false
  let stopped = false
  const currentKey = () => fullKey || key
  const bounded = (promise, label) =>
    withTimeout(promise, timeoutMs, label || 'node')

  const readRaw = async () => {
    const reply = await bounded(
      api.get(new GetRequest(currentKey(), false, false)),
      'get',
    )
    if (reply?.key?.instance) fullKey = reply.key
    const bytes = Uint8Array.from(reply?.state ?? [])
    return { key: fullKey || key, bytes, packets: decode(bytes) }
  }

  try {
    await bounded(
      new Promise((resolve, reject) => {
        api = new FreenetWsApi(
          new URL(url),
          {
            onOpen() {
              opened = true
              resolve()
            },
            onClose(_, reason) {
              if (stopped) return
              if (!opened) reject(Error('Node unavailable'))
              else handlers.onClose?.(reason || 'closed')
            },
            onErr(e) {
              const error = Error(String(e?.cause ?? e))
              if (!opened) reject(error)
              else handlers.onError?.(error)
            },
            onContractGet() {},
            onContractPut() {},
            onContractNotFound() {},
            onContractUpdate() {},
            onDelegateResponse() {},
            onContractUpdateNotification(n) {
              if (stopped) return
              try {
                const data = n.update?.updateData
                const packets = []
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
    get key() {
      return currentKey()
    },
    get fullKey() {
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
        api.subscribe(new SubscribeRequest(currentKey(), [])),
        'subscribe',
      )
    },
    async send(payload) {
      const events = Array.isArray(payload) ? payload : payload?.packets ?? []
      const data = new DeltaUpdate(
        Array.from(enc.encode(JSON.stringify(events))),
      )
      return bounded(
        api.update(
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

// Backwards-compatible facade used by tests/node.mjs and scripts/host-map.mjs.
// Startup still does GET -> subscribe -> GET, buffers notifications during
// bootstrap, deduplicates by authenticated ID and fences stale generations.
export async function connect(url, keyString, receive, closed = () => {}) {
  let generation = 0
  let active = null
  let stopped = false
  let booting = true
  let buffer = []
  const seen = new Set()

  const dispatch = async (gen, packets) => {
    if (stopped || gen !== generation) return
    const fresh = []
    for (const packet of packets) {
      let id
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

  const boot = async () => {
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
