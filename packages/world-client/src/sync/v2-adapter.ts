// Sync adapters. v1 adapter preserves old saves/contract JSON deltas. v2
// adapter is a thin seam over P03 sync format version 1 operations; in
// production those operations come from the Rust contract/WASM seam
// (`contract_summarize_state`, `contract_get_state_delta`,
// `contract_apply_update`). Tests inject tests/convergence/sync.mjs as an
// explicitly named mock while v2 contract build remains blocked.
import type { SignedPacket } from '../types.ts'

export interface V1Transport {
  read(): Promise<{ packets?: SignedPacket[] }>
  send(packets: SignedPacket[]): Promise<unknown>
}

export interface SyncExchangeResult {
  packets: SignedPacket[]
  missingSent: number
  usedFullGet: boolean
  summaryBytes?: number
  deltaBytes?: number
}

export interface V1SyncAdapter {
  version: 1
  usesFullGet: true
  readAll(): Promise<SignedPacket[]>
  sendPackets(packets: SignedPacket[]): Promise<unknown>
  exchange(args: { localPackets: SignedPacket[] }): Promise<SyncExchangeResult>
}

export function createV1SyncAdapter({ transport }: { transport: V1Transport }): V1SyncAdapter {
  return {
    version: 1,
    usesFullGet: true,
    async readAll() {
      const result = await transport.read()
      return result.packets ?? []
    },
    async sendPackets(packets) {
      if (!packets.length) return { skipped: true }
      return transport.send(packets)
    },
    async exchange({ localPackets }) {
      const remote = await this.readAll()
      const missing = localPackets.filter(
        (p) => !remote.some((r) => r.m === p.m),
      )
      if (missing.length) await this.sendPackets(missing)
      return { packets: remote, missingSent: missing.length, usedFullGet: true }
    },
  }
}

export class V2SyncUnavailableError extends Error {
  code: string
  constructor(message = 'v2 sync contract seam unavailable') {
    super(message)
    this.name = 'V2SyncUnavailableError'
    this.code = 'V2_SYNC_UNAVAILABLE'
  }
}

/** Sync-format v1 operations provided by the Rust contract/WASM seam (or a named mock). */
export interface V2SyncOps {
  encodeSummary(profile: unknown, packets: SignedPacket[]): Uint8Array
  computeDelta(profile: unknown, packets: SignedPacket[], peerSummary: Uint8Array): Uint8Array
  deltaPackets(profile: unknown, delta: Uint8Array): SignedPacket[]
  mergePacketSets(a: SignedPacket[], b: SignedPacket[]): SignedPacket[]
}

export interface V2ExchangeArgs {
  localPackets: SignedPacket[]
  readPeerSummary?: () => Promise<Uint8Array> | Uint8Array
  sendDelta?: (delta: Uint8Array) => Promise<unknown> | unknown
  readFullState?: () => Promise<SignedPacket[]>
}

export interface V2SyncAdapter {
  version: 2
  usesFullGet: false
  summary(localPackets: SignedPacket[]): Uint8Array
  delta(localPackets: SignedPacket[], peerSummaryBytes: Uint8Array): Uint8Array
  apply(localPackets: SignedPacket[], deltaBytes?: Uint8Array): SignedPacket[]
  exchange(args: V2ExchangeArgs): Promise<SyncExchangeResult>
}

export function createV2SyncAdapter({
  profile,
  syncOps,
}: {
  profile: unknown
  syncOps: V2SyncOps
}): V2SyncAdapter {
  if (!profile) throw new V2SyncUnavailableError('profile required')
  const required = ['encodeSummary', 'computeDelta', 'deltaPackets', 'mergePacketSets'] as const
  for (const name of required) {
    if (typeof syncOps?.[name] !== 'function') {
      throw new V2SyncUnavailableError('missing sync op ' + name)
    }
  }
  return {
    version: 2,
    usesFullGet: false,
    summary(localPackets: SignedPacket[]) {
      return syncOps.encodeSummary(profile, localPackets)
    },
    delta(localPackets: SignedPacket[], peerSummaryBytes: Uint8Array) {
      return syncOps.computeDelta(profile, localPackets, peerSummaryBytes)
    },
    apply(localPackets: SignedPacket[], deltaBytes?: Uint8Array) {
      if (!deltaBytes?.length) return localPackets
      return syncOps.mergePacketSets(
        localPackets,
        syncOps.deltaPackets(profile, deltaBytes),
      )
    },
    async exchange({ localPackets, readPeerSummary, sendDelta, readFullState }: V2ExchangeArgs) {
      if (typeof readPeerSummary !== 'function') {
        if (typeof readFullState !== 'function') {
          throw new V2SyncUnavailableError('no summary or full-state endpoint')
        }
        const remote = await readFullState()
        return {
          packets: syncOps.mergePacketSets(remote, localPackets),
          missingSent: localPackets.length,
          usedFullGet: true,
          summaryBytes: 0,
          deltaBytes: 0,
        }
      }
      const peerSummary = await readPeerSummary()
      const deltaBytes = this.delta(localPackets, peerSummary)
      if (!deltaBytes?.length) {
        return { packets: localPackets, missingSent: 0, usedFullGet: false, deltaBytes: 0 }
      }
      if (typeof sendDelta === 'function') await sendDelta(deltaBytes)
      return {
        packets: localPackets,
        missingSent: deltaBytes.length,
        usedFullGet: false,
        summaryBytes: peerSummary?.length ?? 0,
        deltaBytes: deltaBytes.length,
      }
    },
  }
}
