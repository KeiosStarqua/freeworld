// Region-filtered presence adapter for the current WSv1 client.
// The available Freenet node transport opens one game contract key per socket
// and this tree has no per-region presence contract/WASM, so `regionKey` is a
// logical routing key: `publish` sends the signed v1 Here packet on the shared
// game contract and `deliver` fans incoming packets out only to handlers
// subscribed to the packet's computed region. Region selection, hysteresis,
// caps, dedup and expiry stay in RegionalPresenceManager. Nothing here persists
// presence or alters durable game state.
import type { SignedPacket } from '../types.ts'
import type { RegionalPresenceTransport, RegionalUnsubscribe } from './regionalPresence.ts'

export interface SharedContractRegionalTransportOptions {
  publish: (regionKey: string, packet: SignedPacket) => unknown | PromiseLike<unknown>
}

export class SharedContractRegionalTransport implements RegionalPresenceTransport {
  publishFn: (regionKey: string, packet: SignedPacket) => unknown | PromiseLike<unknown>
  handlers: Map<string, Set<(packet: unknown) => void>>

  constructor(options: SharedContractRegionalTransportOptions) {
    if (!options || typeof options.publish !== 'function') {
      throw Error('BAD_TRANSPORT')
    }
    this.publishFn = options.publish
    this.handlers = new Map()
  }

  publish(regionKey: string, packet: SignedPacket): unknown | PromiseLike<unknown> {
    return this.publishFn(regionKey, packet)
  }

  subscribe(
    regionKey: string,
    handler: (packet: unknown) => void,
  ): RegionalUnsubscribe {
    let set = this.handlers.get(regionKey)
    if (!set) {
      set = new Set()
      this.handlers.set(regionKey, set)
    }
    set.add(handler)
    let active = true
    return () => {
      if (!active) return false
      active = false
      const current = this.handlers.get(regionKey)
      if (current) {
        current.delete(handler)
        if (!current.size) this.handlers.delete(regionKey)
      }
      return true
    }
  }

  /** Fan a packet out to subscribers of exactly one region. Returns deliveries. */
  deliver(regionKey: string, packet: unknown): number {
    const set = this.handlers.get(regionKey)
    if (!set || !set.size) return 0
    let delivered = 0
    for (const handler of [...set]) {
      try {
        handler(packet)
        delivered++
      } catch {}
    }
    return delivered
  }

  regions(): string[] {
    return [...this.handlers.keys()].sort()
  }

  close(): void {
    this.handlers.clear()
  }
}
