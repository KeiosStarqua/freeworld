// Ephemeral chat transports. Contract state only accepts durable signed
// events, so chat must not ride the contract wire; a relay transport can be
// injected through the same publish/subscribe/close interface.
export class LocalChatTransport {
  constructor() {
    this.kind = 'local'
    this.listeners = new Set()
  }
  async publish(packet) {
    for (const listener of [...this.listeners]) {
      try {
        listener(packet)
      } catch {}
    }
  }
  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  close() {
    this.listeners.clear()
  }
}

// Same-origin tabs on this device. BroadcastChannel never echoes to the
// sender, and receivers still verify every packet.
export class TabChatTransport {
  constructor(name, { BroadcastChannelCtor = globalThis.BroadcastChannel } = {}) {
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
  async publish(packet) {
    this.channel.postMessage({ m: packet.m, s: packet.s })
  }
  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  close() {
    this.listeners.clear()
    try {
      this.channel.close()
    } catch {}
  }
}

export function defaultChatTransport(name) {
  try {
    return new TabChatTransport(name)
  } catch {
    return new LocalChatTransport()
  }
}
