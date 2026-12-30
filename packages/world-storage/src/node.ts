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
}

export interface NodeSubscribeOptions {
  timeoutMs?: number
}

interface Socket {
  api: FreenetWsApi
  close(): void
  closeAsync(): Promise<void>
}

interface OpenHooks {
  onContractUpdateNotification?: (response: unknown) => void
}

const NOT_FOUND = /not found|missing contract/i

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

export class WorldStorageNode {
  private readonly url: string
  private readonly timeoutMs: number

  constructor(options: StorageNodeOptions) {
    if (!options?.url) throw Error('Freenet node URL required')
    this.url = options.url
    this.timeoutMs = options.timeoutMs ?? 15000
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

  async get(wasm: Uint8Array, params: Uint8Array): Promise<Uint8Array | null> {
    const { code, key } = this.keyFor(wasm, params)
    const contractKeyValue = new ContractKey(key.instance, code)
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

  async put(wasm: Uint8Array, params: Uint8Array, state: Uint8Array): Promise<void> {
    const { code, key } = this.keyFor(wasm, params)
    const contractKeyValue = new ContractKey(key.instance, code)
    return this.withSocket(async ({ api }) => {
      const ccode = new ContractCodeT(Array.from(wasm), Array.from(code))
      const contract = new WasmContractV1(ccode, Array.from(params), contractKeyValue)
      const container = new ContractContainer(ContractType.WasmContractV1, contract)
      const response = await withTimeout(
        api.put(
          new PutRequest(container, Array.from(state), new CR.RelatedContractsT([]), true),
        ),
        this.timeoutMs,
        'Freenet put timeout',
      )
      if (response.key.encode() !== contractKeyValue.encode())
        throw Error('Unexpected Freenet contract key')
    })
  }

  async update(wasm: Uint8Array, params: Uint8Array, delta: Uint8Array): Promise<void> {
    const { code, key } = this.keyFor(wasm, params)
    const contractKeyValue = new ContractKey(key.instance, code)
    return this.withSocket(async ({ api }) => {
      const body = new DeltaUpdate(Array.from(delta))
      await withTimeout(
        api.update(
          new UpdateRequest(contractKeyValue, new UpdateData(UpdateDataType.DeltaUpdate, body)),
        ),
        this.timeoutMs,
        'Freenet update timeout',
      )
    })
  }

  /**
   * Optional notification subscription over one retained websocket. The SDK has no
   * unsubscribe request, so closing the returned handle disconnects the socket.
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
}

export { bytesConcat, blake3 }
