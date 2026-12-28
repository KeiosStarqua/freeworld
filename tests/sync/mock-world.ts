// Mock Freenet contract/world for P04 store tests. It models durable packet
// storage, subscriptions, ACK loss, offline outages and batch rejection; no
// real node or network is opened.
import crypto from 'node:crypto'

export function v1PacketId(packet) {
  return crypto.createHash('sha256').update(packet.m).digest('hex').slice(0, 32)
}

export class MockContractWorld {
  constructor({ key = 'MockAtlasKey1111111111111111111111111111111' } = {}) {
    this.key = key
    this.fullKey = { instance: 'mock-instance', code: 'mock-full-code' }
    this.packets = new Map()
    this.subscribers = new Set()
    this.connections = new Set()
    this.online = true
    this.timeout = () => false
    this.failOnce = () => false
    this.bad = () => false
    this.suppressNotifications = 0
    this.deliveries = []
    this.reads = 0
    this.updateKeys = []
    this.sends = 0
  }

  addPacket(packet) {
    const id = v1PacketId(packet)
    if (!this.packets.has(id)) this.packets.set(id, { m: packet.m, s: packet.s })
    return id
  }

  packetsList() {
    return [...this.packets.values()].map((p) => ({ ...p }))
  }

  disconnectAll() {
    for (const conn of [...this.connections]) {
      conn.closed = true
      try {
        conn.handlers.onClose?.('mock-disconnect')
      } catch {}
      this.connections.delete(conn)
      this.subscribers.delete(conn)
    }
  }

  notify(packets) {
    if (this.suppressNotifications > 0) {
      this.suppressNotifications--
      return
    }
    this.deliveries.push(packets.map((p) => v1PacketId(p)))
    for (const conn of [...this.subscribers]) {
      if (conn.closed) continue
      setTimeout(() => {
        if (!conn.closed && this.online)
          conn.handlers.onNotification?.(packets.map((p) => ({ ...p })))
      }, 0)
    }
  }

  openTransport = (url, keyString, handlers = {}) => {
    const world = this
    const conn = {
      closed: false,
      handlers,
      fullKey: null,
      async read() {
        if (!world.online) throw Error('node offline')
        world.reads++
        conn.fullKey = world.fullKey
        return { key: world.fullKey, packets: world.packetsList() }
      },
      async subscribe() {
        if (!world.online) throw Error('node offline')
        if (conn.closed) throw Error('closed')
        world.subscribers.add(conn)
      },
      async send(payload) {
        if (!world.online || conn.closed) throw Error('node offline')
        if (!conn.fullKey) throw Error('update before initial GET full key')
        world.updateKeys.push(conn.fullKey)
        world.sends++
        const packets = Array.isArray(payload) ? payload : payload?.packets ?? []
        if (packets.some((p) => world.bad(p))) {
          const e = Error('invalid batch')
          e.code = 'INVALID_BATCH'
          e.invalidBatch = true
          throw e
        }
        const timeout = packets.some((p) => world.timeout(p))
        const fail = packets.some((p) => world.failOnce(p))
        for (const p of packets) world.addPacket(p)
        if (timeout) {
          const e = Error('update timeout')
          e.code = 'TIMEOUT'
          throw e
        }
        if (fail) throw Error('transient send failure')
        world.notify(packets)
        return { ok: true }
      },
      close() {
        conn.closed = true
        world.subscribers.delete(conn)
        world.connections.delete(conn)
      },
    }
    world.connections.add(conn)
    return conn
  }
}
