// Freenet node adapter for binary World Storage contracts (GET/PUT/UPDATE + optional subscribe).
import {
  ContractContainer,
  ContractKey,
  ContractType,
  DeltaUpdate,
  FreenetWsApi,
  GetRequest,
  PutRequest,
  SubscribeRequest,
  UpdateData,
  UpdateDataType,
  UpdateRequest,
  WasmContractV1,
} from '@freenetorg/freenet-stdlib'
import * as CR from '@freenetorg/freenet-stdlib/client-request'
import { ContractCodeT } from '@freenetorg/freenet-stdlib/common'
import { blake3 } from '@noble/hashes/blake3.js'
import { bytesConcat } from './codec.ts'
import { contractKey, codeHash } from './ids.ts'

export interface StorageNodeOptions {
  url: string
  timeoutMs?: number
  /** Keep one websocket open across requests with bounded in-flight work and reconnect backoff. */
  persistent?: boolean
  /** Maximum concurrent requests on the persistent socket (default 4). */
  maxInFlight?: number
  /** Maximum queued requests waiting for a slot (default 64); excess rejects immediately. */
  maxQueue?: number
  /** Bounded reconnect attempts per operation (default 2, includes the first try). */
  reconnectAttempts?: number
  reconnectBaseMs?: number
  reconnectMaxMs?: number
  /** Test/embedding hook; defaults to a real FreenetWsApi websocket. */
  openPersistentSocket?: PersistentSocketFactory
}

export interface NodeSubscribeOptions {
  timeoutMs?: number
}

export interface WorldStorageNodeLike {
  get(wasm: Uint8Array, params: Uint8Array): Promise<Uint8Array | null>
  put(wasm: Uint8Array, params: Uint8Array, state: Uint8Array): Promise<void>
  update(wasm: Uint8Array, params: Uint8Array, delta: Uint8Array): Promise<void>
  subscribe?(
    wasm: Uint8Array,
    params: Uint8Array,
    onNotify: () => void,
    options?: NodeSubscribeOptions,
  ): Promise<() => void | Promise<void>>
  close?(): void | Promise<void>
}

export interface PersistentNodeSocket {
  api: Pick<FreenetWsApi, 'get' | 'put' | 'update' | 'subscribe' | 'disconnect'>
  close(): void
  closeAsync(): Promise<void>
}

export interface PersistentSocketHandlers {
  onNotification(response: unknown): void
  onDisconnect(error: Error): void
}

export type PersistentSocketFactory = (
  url: string,
  handlers: PersistentSocketHandlers,
  timeoutMs: number,
) => Promise<PersistentNodeSocket>

interface Socket {
  api: FreenetWsApi
  close(): void
  closeAsync(): Promise<void>
}

interface OpenHooks {
  onContractUpdateNotification?: (response: unknown) => void
}

interface QueuedRequest {
  cancelled: boolean
  resolve(slot: { release(): void }): void
  reject(error: Error): void
}

const NOT_FOUND = /not found|missing contract/i
const REMOTE_OPERATION_ERROR = /Node error:|operation in the network/i
const TRANSPORT_ERROR = /timeout|timed out|closed|disconnect|offline|network|connection|websocket|ECONN|ENOTFOUND|EPIPE/i

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String((error as { cause?: unknown } | null)?.cause ?? error ?? '')
}

export function isRemoteOperationError(error: unknown): boolean {
  return REMOTE_OPERATION_ERROR.test(errorMessage(error))
}

function isTransportError(error: unknown): boolean {
  if (isRemoteOperationError(error)) return false
  return TRANSPORT_ERROR.test(errorMessage(error))
}

function delayMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return promise
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Error(message)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

/** Open one retained FreenetWsApi socket and surface later disconnect events. */
export async function openPersistentNodeSocket(
  url: string,
  handlers: PersistentSocketHandlers,
  timeoutMs: number,
): Promise<PersistentNodeSocket> {
  let api!: FreenetWsApi
  let opened = false
  let closedByUs = false
  let settled = false
  const openedPromise = new Promise<void>((resolve, reject) => {
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err)
    }
    const timer = setTimeout(() => fail(Error('Freenet connection timeout')), timeoutMs)
    const handler = {
      onOpen: () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        opened = true
        resolve()
      },
      onClose: (code: number, reason: string) => {
        const err = Error(`Freenet disconnected${reason ? `: ${reason}` : ` (${code})`}`)
        if (!opened) fail(err)
        else if (!closedByUs) handlers.onDisconnect(err)
      },
      onErr: (error: unknown) => {
        const err = Error(errorMessage(error))
        if (!opened) fail(err)
        else if (!closedByUs && !isRemoteOperationError(error)) handlers.onDisconnect(err)
      },
      onContractPut() {},
      onContractGet() {},
      onContractNotFound() {},
      onContractUpdate() {},
      onContractUpdateNotification: (response: unknown) => handlers.onNotification(response),
      onSubscribeResponse() {},
      onDelegateResponse() {},
    }
    try {
      api = new FreenetWsApi(new URL(url), handler as never, '')
    } catch (error) {
      fail(error instanceof Error ? error : Error(String(error)))
    }
  })
  try {
    await openedPromise
  } catch (error) {
    closedByUs = true
    try {
      void api?.disconnect(new CR.DisconnectT('Goodbye')).catch(() => {})
    } catch {}
    throw error
  }
  let closed = false
  const closeAsync = (): Promise<void> => {
    if (closed) return Promise.resolve()
    closed = true
    closedByUs = true
    try {
      return Promise.resolve(api.disconnect(new CR.DisconnectT('Goodbye'))).then(
        () => {},
        () => {},
      )
    } catch {
      return Promise.resolve()
    }
  }
  return { api, close: () => void closeAsync(), closeAsync }
}

export class WorldStorageNode implements WorldStorageNodeLike {
  private readonly url: string
  private readonly timeoutMs: number
  private readonly persistent: boolean
  private readonly maxInFlight: number
  private readonly maxQueue: number
  private readonly reconnectAttempts: number
  private readonly reconnectBaseMs: number
  private readonly reconnectMaxMs: number
  private readonly openPersistentSocket: PersistentSocketFactory

  private persistentSocket: PersistentNodeSocket | null = null
  private persistentOpen: Promise<PersistentNodeSocket> | null = null
  private connectionEpoch = 0
  private activeRequests = 0
  private waiters: QueuedRequest[] = []
  private subscriptions = new Map<
    string,
    { contractKey: ContractKey; listeners: Set<() => void> }
  >()
  private nextRequestId = 1
  private readonly inflightRequests = new Map<number, string>()
  private consecutiveFailures = 0
  private closed = false

  constructor(options: StorageNodeOptions) {
    if (!options?.url) throw Error('Freenet node URL required')
    this.url = options.url
    this.timeoutMs = options.timeoutMs ?? 15000
    this.persistent = options.persistent ?? false
    this.maxInFlight = Math.max(
      1,
      Math.floor(Number.isFinite(options.maxInFlight) ? (options.maxInFlight as number) : 4),
    )
    this.maxQueue = Math.max(
      0,
      Math.floor(Number.isFinite(options.maxQueue) ? (options.maxQueue as number) : 64),
    )
    this.reconnectAttempts = Math.max(
      1,
      Math.floor(
        Number.isFinite(options.reconnectAttempts) ? (options.reconnectAttempts as number) : 2,
      ),
    )
    this.reconnectBaseMs = Math.max(0, options.reconnectBaseMs ?? 250)
    this.reconnectMaxMs = Math.max(this.reconnectBaseMs, options.reconnectMaxMs ?? 5000)
    this.openPersistentSocket = options.openPersistentSocket ?? openPersistentNodeSocket
  }

  private async open(hooks: OpenHooks = {}, timeoutMs = this.timeoutMs): Promise<Socket> {
    let api!: FreenetWsApi
    let opened = false
    const openedPromise = new Promise<void>((resolve, reject) => {
      let settled = false
      const fail = (err: Error) => {
        if (settled || opened) return
        settled = true
        clearTimeout(timer)
        reject(err)
      }
      const timer = setTimeout(() => fail(Error('Freenet connection timeout')), timeoutMs)
      const handler = {
        onOpen: () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          opened = true
          resolve()
        },
        onClose: (code: number, reason: string) => {
          const err = Error(`Freenet disconnected${reason ? `: ${reason}` : ` (${code})`}`)
          fail(err)
        },
        onErr: (error: unknown) => {
          const err = Error(String((error as { cause?: unknown } | null)?.cause ?? error))
          fail(err)
        },
        onContractPut() {},
        onContractGet() {},
        onContractNotFound() {},
        onContractUpdate() {},
        onContractUpdateNotification: (response: unknown) =>
          hooks.onContractUpdateNotification?.(response),
        onSubscribeResponse() {},
        onDelegateResponse() {},
      }
      try {
        api = new FreenetWsApi(new URL(this.url), handler as never, '')
      } catch (error) {
        fail(error instanceof Error ? error : Error(String(error)))
      }
    })
    try {
      await openedPromise
    } catch (error) {
      try {
        void api?.disconnect(new CR.DisconnectT('Goodbye')).catch(() => {})
      } catch {}
      throw error
    }
    let closed = false
    const closeAsync = (): Promise<void> => {
      if (closed) return Promise.resolve()
      closed = true
      try {
        return Promise.resolve(api.disconnect(new CR.DisconnectT('Goodbye'))).then(
          () => {},
          () => {},
        )
      } catch {
        return Promise.resolve()
      }
    }
    return { api, close: () => void closeAsync(), closeAsync }
  }

  private async withSocket<T>(fn: (s: Socket) => Promise<T>): Promise<T> {
    const socket = await this.open()
    try {
      return await fn(socket)
    } finally {
      socket.close()
    }
  }

  private keyFor(wasm: Uint8Array, params: Uint8Array) {
    const code = codeHash(wasm)
    const key = contractKey(code, params)
    return { code, key }
  }

  private acquireSlot(timeoutMs: number): Promise<{ release(): void }> {
    if (this.closed) return Promise.reject(Error('Freenet node closed'))
    const makeSlot = () => {
      let released = false
      return {
        release: () => {
          if (released) return
          released = true
          this.releaseSlot()
        },
      }
    }
    if (this.activeRequests < this.maxInFlight) {
      this.activeRequests++
      return Promise.resolve(makeSlot())
    }
    if (this.waiters.length >= this.maxQueue)
      return Promise.reject(Error('Freenet request queue full'))
    return new Promise((resolve, reject) => {
      const waiter: QueuedRequest = {
        cancelled: false,
        resolve: (slot) => {
          clearTimeout(timer)
          resolve(slot)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      }
      const timer = setTimeout(() => {
        if (waiter.cancelled) return
        waiter.cancelled = true
        const index = this.waiters.indexOf(waiter)
        if (index >= 0) this.waiters.splice(index, 1)
        reject(Error('Freenet request queue timeout'))
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }

  private releaseSlot(): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1)
    while (this.waiters.length) {
      const waiter = this.waiters.shift()!
      if (waiter.cancelled) continue
      this.activeRequests++
      let released = false
      waiter.resolve({
        release: () => {
          if (released) return
          released = true
          this.releaseSlot()
        },
      })
      return
    }
  }

  private async openWithBackoff(): Promise<PersistentNodeSocket> {
    let lastError: Error | null = null
    for (let attempt = 0; attempt < this.reconnectAttempts; attempt++) {
      if (this.closed) throw Error('Freenet node closed')
      if (this.consecutiveFailures > 0 || attempt > 0) {
        const backoff = Math.min(
          this.reconnectMaxMs,
          this.reconnectBaseMs * 2 ** Math.min(Math.max(0, this.consecutiveFailures - 1), 8),
        )
        await delayMs(backoff)
      }
      if (this.closed) throw Error('Freenet node closed')
      const epoch = ++this.connectionEpoch
      try {
        const socket = await this.openPersistentSocket(
          this.url,
          {
            onNotification: (response) => this.dispatchNotification(response),
            onDisconnect: (error) => {
              if (epoch === this.connectionEpoch) this.dropPersistentSocket(error)
            },
          },
          this.timeoutMs,
        )
        if (this.closed || epoch !== this.connectionEpoch) {
          try {
            await socket.closeAsync()
          } catch {}
          throw Error('Freenet node closed')
        }
        this.consecutiveFailures = 0
        for (const sub of this.subscriptions.values()) {
          try {
            await withTimeout(
              socket.api.subscribe(new SubscribeRequest(sub.contractKey, [])),
              this.timeoutMs,
              'Freenet subscribe timeout',
            )
          } catch {}
        }
        return socket
      } catch (error) {
        lastError = error instanceof Error ? error : Error(String(error))
        this.consecutiveFailures++
      }
    }
    throw Error(
      `Freenet connection failed after ${this.reconnectAttempts} attempt(s): ${
        lastError?.message ?? 'unknown error'
      }`,
    )
  }

  private ensurePersistentSocket(): Promise<PersistentNodeSocket> {
    if (this.closed) return Promise.reject(Error('Freenet node closed'))
    if (this.persistentSocket) return Promise.resolve(this.persistentSocket)
    if (!this.persistentOpen) {
      this.persistentOpen = this.openWithBackoff()
        .then((socket) => {
          this.persistentSocket = socket
          return socket
        })
        .finally(() => {
          this.persistentOpen = null
        })
    }
    return this.persistentOpen
  }

  private dropPersistentSocket(error: Error): void {
    const socket = this.persistentSocket
    this.persistentSocket = null
    this.connectionEpoch++
    this.consecutiveFailures = Math.max(1, this.consecutiveFailures)
    if (socket) {
      try {
        socket.close()
      } catch {}
    }
    void error
  }

  private dispatchNotification(response: unknown): void {
    const notifiedKey = (response as { key?: { encode?: () => string } } | null)?.key
    const encoded =
      notifiedKey && typeof notifiedKey.encode === 'function' ? notifiedKey.encode() : null
    if (encoded) {
      const sub = this.subscriptions.get(encoded)
      if (!sub) return
      for (const listener of [...sub.listeners]) {
        try {
          listener()
        } catch {}
      }
      return
    }
    for (const sub of this.subscriptions.values())
      for (const listener of [...sub.listeners]) {
        try {
          listener()
        } catch {}
      }
  }

  private async runPersistent<T>(
    op: string,
    fn: (socket: PersistentNodeSocket, requestId: number) => Promise<T>,
  ): Promise<T> {
    if (this.closed) throw Error('Freenet node closed')
    const requestId = this.nextRequestId++
    this.inflightRequests.set(requestId, op)
    const slot = await this.acquireSlot(this.timeoutMs)
    try {
      const socket = await this.ensurePersistentSocket()
      try {
        return await fn(socket, requestId)
      } catch (error) {
        if (isTransportError(error)) {
          this.dropPersistentSocket(error instanceof Error ? error : Error(String(error)))
        }
        throw error
      }
    } finally {
      this.inflightRequests.delete(requestId)
      slot.release()
    }
  }

  async get(wasm: Uint8Array, params: Uint8Array): Promise<Uint8Array | null> {
    const { code, key } = this.keyFor(wasm, params)
    const contractKeyValue = new ContractKey(key.instance, code)
    if (!this.persistent) {
      return this.withSocket(async ({ api }) => {
        try {
          const reply = await withTimeout(
            api.get(new GetRequest(contractKeyValue, false, false)),
            this.timeoutMs,
            'Freenet get timeout',
          )
          return Uint8Array.from(reply?.state ?? [])
        } catch (error) {
          const msg = (error as { message?: string } | null)?.message ?? String(error ?? '')
          if (NOT_FOUND.test(msg)) return null
          throw error
        }
      })
    }
    try {
      return await this.runPersistent('get', async (socket) => {
        const reply = await withTimeout(
          socket.api.get(new GetRequest(contractKeyValue, false, false)),
          this.timeoutMs,
          'Freenet get timeout',
        )
        return Uint8Array.from(reply?.state ?? [])
      })
    } catch (error) {
      const msg = (error as { message?: string } | null)?.message ?? String(error ?? '')
      if (NOT_FOUND.test(msg)) return null
      throw error
    }
  }

  async put(wasm: Uint8Array, params: Uint8Array, state: Uint8Array): Promise<void> {
    const { code, key } = this.keyFor(wasm, params)
    const contractKeyValue = new ContractKey(key.instance, code)
    const ccode = new ContractCodeT(Array.from(wasm), Array.from(code))
    const contract = new WasmContractV1(ccode, Array.from(params), contractKeyValue)
    const container = new ContractContainer(ContractType.WasmContractV1, contract)
    const request = new PutRequest(
      container,
      Array.from(state),
      new CR.RelatedContractsT([]),
      true,
    )
    const check = (responseKey: string) => {
      if (responseKey !== contractKeyValue.encode())
        throw Error('Unexpected Freenet contract key')
    }
    if (!this.persistent) {
      return this.withSocket(async ({ api }) => {
        const response = await withTimeout(
          api.put(request),
          this.timeoutMs,
          'Freenet put timeout',
        )
        check(response.key.encode())
      })
    }
    await this.runPersistent('put', async (socket) => {
      const response = await withTimeout(
        socket.api.put(request),
        this.timeoutMs,
        'Freenet put timeout',
      )
      check(response.key.encode())
    })
  }

  async update(wasm: Uint8Array, params: Uint8Array, delta: Uint8Array): Promise<void> {
    const { code, key } = this.keyFor(wasm, params)
    const contractKeyValue = new ContractKey(key.instance, code)
    const request = new UpdateRequest(
      contractKeyValue,
      new UpdateData(UpdateDataType.DeltaUpdate, new DeltaUpdate(Array.from(delta))),
    )
    if (!this.persistent) {
      return this.withSocket(async ({ api }) => {
        await withTimeout(api.update(request), this.timeoutMs, 'Freenet update timeout')
      })
    }
    await this.runPersistent('update', async (socket) => {
      await withTimeout(socket.api.update(request), this.timeoutMs, 'Freenet update timeout')
    })
  }

  /**
   * Optional notification subscription. In one-shot mode this retains a dedicated
   * websocket and closing the returned handle disconnects it; in persistent mode it
   * shares the retained websocket and closing the handle only removes the listener.
   */
  async subscribe(
    wasm: Uint8Array,
    params: Uint8Array,
    onNotify: () => void,
    options: NodeSubscribeOptions = {},
  ): Promise<() => Promise<void>> {
    const { code, key } = this.keyFor(wasm, params)
    const contractKeyValue = new ContractKey(key.instance, code)
    const timeoutMs = options.timeoutMs ?? this.timeoutMs
    if (this.persistent) {
      const keyId = contractKeyValue.encode()
      let entry = this.subscriptions.get(keyId)
      if (!entry) {
        entry = { contractKey: contractKeyValue, listeners: new Set() }
        this.subscriptions.set(keyId, entry)
      }
      entry.listeners.add(onNotify)
      try {
        await this.runPersistent('subscribe', async (socket) => {
          await withTimeout(
            socket.api.subscribe(new SubscribeRequest(contractKeyValue, [])),
            timeoutMs,
            'Freenet subscribe timeout',
          )
        })
      } catch (error) {
        entry.listeners.delete(onNotify)
        if (!entry.listeners.size) this.subscriptions.delete(keyId)
        throw error
      }
      let active = true
      return async () => {
        if (!active) return
        active = false
        const sub = this.subscriptions.get(keyId)
        if (!sub) return
        sub.listeners.delete(onNotify)
        if (!sub.listeners.size) this.subscriptions.delete(keyId)
      }
    }
    let active = true
    const socket = await this.open(
      {
        onContractUpdateNotification: (response) => {
          if (!active) return
          const notifiedKey = (response as { key?: { encode?: () => string } } | null)?.key
          if (
            notifiedKey &&
            typeof notifiedKey.encode === 'function' &&
            notifiedKey.encode() !== contractKeyValue.encode()
          )
            return
          try {
            onNotify()
          } catch {}
        },
      },
      timeoutMs,
    )
    try {
      await withTimeout(
        socket.api.subscribe(new SubscribeRequest(contractKeyValue, [])),
        timeoutMs,
        'Freenet subscribe timeout',
      )
    } catch (error) {
      active = false
      socket.close()
      throw error
    }
    return async () => {
      if (!active) return
      active = false
      await socket.closeAsync()
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.connectionEpoch++
    this.subscriptions.clear()
    this.inflightRequests.clear()
    const waiters = this.waiters.splice(0)
    for (const waiter of waiters) {
      waiter.cancelled = true
      waiter.reject(Error('Freenet node closed'))
    }
    const pending = this.persistentOpen
    this.persistentOpen = null
    const socket = this.persistentSocket
    this.persistentSocket = null
    if (pending) {
      try {
        const opened = await pending.catch(() => null)
        if (opened) await opened.closeAsync()
      } catch {}
    }
    if (socket) await socket.closeAsync()
  }
}

export { bytesConcat, blake3 }
