// Ephemeral chat transports. Contract state only accepts durable signed
// events, so chat must not ride the contract wire; a relay transport can be
// injected through the same publish/subscribe/close interface.
import type { SignedPacket } from '../../protocol-types/src/index.ts'

export interface ChatTransportMeta {
  history?: boolean
}

export type ChatPacketListener = (packet: SignedPacket, meta?: ChatTransportMeta) => void
export type ChatStatusListener = (status: string, error: unknown) => void

export interface ChatTransport {
  kind?: string
  status?: string
  canPublish?(): boolean
  publish(packet: SignedPacket): Promise<unknown> | unknown
  subscribe?(listener: ChatPacketListener): (() => unknown) | undefined
  close?(): void
  onStatus?(listener: ChatStatusListener): (() => unknown) | undefined
}

export class LocalChatTransport implements ChatTransport {
  kind: string
  listeners: Set<ChatPacketListener>

  constructor() {
    this.kind = 'local'
    this.listeners = new Set()
  }
  async publish(packet: SignedPacket): Promise<void> {
    for (const listener of [...this.listeners]) {
      try {
        listener(packet)
      } catch {}
    }
  }
  subscribe(listener: ChatPacketListener): () => boolean {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  close(): void {
    this.listeners.clear()
  }
}

export interface TabChatTransportOptions {
  BroadcastChannelCtor?: typeof BroadcastChannel
}

// Same-origin tabs on this device. BroadcastChannel never echoes to the
// sender, and receivers still verify every packet.
export class TabChatTransport implements ChatTransport {
  kind: string
  channel: BroadcastChannel
  listeners: Set<ChatPacketListener>

  constructor(
    name: string,
    { BroadcastChannelCtor = globalThis.BroadcastChannel }: TabChatTransportOptions = {},
  ) {
    if (typeof BroadcastChannelCtor !== 'function') throw new Error('NO_BROADCAST_CHANNEL')
    this.kind = 'tabs'
    this.channel = new BroadcastChannelCtor('freeworld-chat:' + name)
    this.listeners = new Set()
    this.channel.onmessage = (event) => {
      for (const listener of [...this.listeners]) {
        try {
          listener(event.data)
        } catch {}
      }
    }
  }
  async publish(packet: SignedPacket): Promise<void> {
    this.channel.postMessage({ m: packet.m, s: packet.s })
  }
  subscribe(listener: ChatPacketListener): () => boolean {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  close(): void {
    this.listeners.clear()
    try {
      this.channel.close()
    } catch {}
  }
}

export function defaultChatTransport(name: string): TabChatTransport | LocalChatTransport {
  try {
    return new TabChatTransport(name)
  } catch {
    return new LocalChatTransport()
  }
}
