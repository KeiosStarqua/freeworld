// Freenet node adapter for binary World Storage contracts (GET/PUT/UPDATE).
import {
  ContractContainer,
  ContractKey,
  ContractType,
  DeltaUpdate,
  FreenetWsApi,
  GetRequest,
  PutRequest,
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

interface Socket {
  api: FreenetWsApi
  close(): void
}

const NOT_FOUND = /not found|missing contract/i

export class WorldStorageNode {
  private readonly url: string
  private readonly timeoutMs: number

  constructor(options: StorageNodeOptions) {
    if (!options?.url) throw Error('Freenet node URL required')
    this.url = options.url
    this.timeoutMs = options.timeoutMs ?? 15000
  }

  private async withSocket<T>(fn: (s: Socket) => Promise<T>): Promise<T> {
    let api!: FreenetWsApi
    let opened = false
    const openedPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Freenet connection timeout')), this.timeoutMs)
      const handler = {
        onOpen: () => {
          clearTimeout(timer)
          opened = true
          resolve()
        },
        onClose: (code: number, reason: string) => {
          clearTimeout(timer)
          const err = Error(`Freenet disconnected${reason ? `: ${reason}` : ` (${code})`}`)
          if (!opened) reject(err)
        },
        onErr: (error: unknown) => {
          clearTimeout(timer)
          const err = Error(String((error as { cause?: unknown } | null)?.cause ?? error))
          if (!opened) reject(err)
        },
        onContractPut() {},
        onContractGet() {},
        onContractNotFound() {},
        onContractUpdate() {},
        onDelegateResponse() {},
        onContractUpdateNotification() {},
      }
      try {
        api = new FreenetWsApi(new URL(this.url), handler as never, '')
      } catch (error) {
        clearTimeout(timer)
        reject(error instanceof Error ? error : Error(String(error)))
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
    const close = () => {
      try {
        api.disconnect(new CR.DisconnectT('Goodbye')).catch(() => {})
      } catch {}
    }
    try {
      return await fn({ api, close })
    } finally {
      close()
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
        const reply = await api.get(new GetRequest(contractKeyValue, false, false))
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
      const response = await api.put(
        new PutRequest(container, Array.from(state), new CR.RelatedContractsT([]), true),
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
      await api.update(
        new UpdateRequest(contractKeyValue, new UpdateData(UpdateDataType.DeltaUpdate, body)),
      )
    })
  }
}

export { bytesConcat, blake3 }
