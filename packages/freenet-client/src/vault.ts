// Freenet node client for the FreeWorld identity vault contract + vault-token
// delegate. Uses one short-lived websocket per operation (through the website
// shell's proxy in the browser); the caller serializes saves.
import {
  ContractKey,
  ContractContainer,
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
import type { ResponseHandler } from '@freenetorg/freenet-stdlib'
import * as CR from '@freenetorg/freenet-stdlib/client-request'
import { ApplicationMessageT, ContractCodeT } from '@freenetorg/freenet-stdlib/common'
import { blake3 } from '@noble/hashes/blake3.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { validVaultToken, vaultParams } from '@freeworld/identity'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const NOT_FOUND = /not found|missing contract/i
const CIPHER = Array.from(blake3(encoder.encode('freeworld.vault.cipher.v1')))
const NONCE = Array.from(blake3(encoder.encode('freeworld.vault.nonce.v1')).slice(0, 24))

export class VaultContractNotFoundError extends Error {
  code = 'VAULT_NOT_FOUND'
  constructor() {
    super('Identity vault contract not found')
    this.name = 'VaultContractNotFoundError'
  }
}

export interface VaultNodeOptions {
  url: string
  contractWasm: Uint8Array
  delegateWasm: Uint8Array
  timeoutMs?: number
}

interface DelegateReply {
  values?: Array<{ inbound?: { payload?: ArrayLike<number> | null } | null }> | null
}

interface PendingDelegate {
  resolve: (response: DelegateReply) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface VaultSocket {
  api: FreenetWsApi
  requestDelegate(request: CR.DelegateRequestT): Promise<DelegateReply>
  close(): void
}

function contractKey(codeHash: Uint8Array, params: Uint8Array): ContractKey {
  const instance = blake3(concatBytes(codeHash, params))
  return new ContractKey(instance, codeHash)
}

function wrapNotFound(error: unknown): never {
  const message = (error as { message?: string } | null)?.message || String(error || '')
  if (NOT_FOUND.test(message)) throw new VaultContractNotFoundError()
  throw error instanceof Error ? error : Error(message)
}

/**
 * Node-side identity vault operations: encrypted vault state lives in a
 * capability-addressed contract, and the 43-char vault key is remembered per
 * calling website in the node's secret store via the vault-token delegate.
 */
export class VaultNodeClient {
  private readonly url: string
  private readonly contractCodeHash: Uint8Array
  private readonly contractWasm: Uint8Array
  private readonly delegateWasm: Uint8Array
  private readonly delegateKey: CR.DelegateKeyT
  private readonly timeoutMs: number

  constructor(options: VaultNodeOptions) {
    if (!options?.url) throw Error('Vault node URL required')
    this.url = options.url
    this.contractWasm = options.contractWasm
    this.delegateWasm = options.delegateWasm
    this.contractCodeHash = blake3(options.contractWasm)
    this.timeoutMs = options.timeoutMs ?? 15000
    const delegateCodeHash = blake3(options.delegateWasm)
    const emptyParams = new Uint8Array(0)
    this.delegateKey = new CR.DelegateKeyT(
      Array.from(blake3(concatBytes(delegateCodeHash, emptyParams))),
      Array.from(delegateCodeHash),
    )
  }

  private async withSocket<T>(fn: (socket: VaultSocket) => Promise<T>): Promise<T> {
    let api!: FreenetWsApi
    let pending: PendingDelegate | null = null
    let opened = false

    const rejectPending = (error: Error) => {
      if (!pending) return
      clearTimeout(pending.timer)
      const p = pending
      pending = null
      p.reject(error)
    }

    const openedPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        rejectPending(new Error('Freenet connection timeout'))
        reject(new Error('Freenet connection timeout'))
      }, this.timeoutMs)
      const handler: ResponseHandler = {
        onContractPut: () => {},
        onContractGet: () => {},
        onContractUpdate: () => {},
        onContractUpdateNotification: () => {},
        onContractNotFound: () => {},
        onDelegateResponse: (response) => {
          if (!pending) return
          clearTimeout(pending.timer)
          const p = pending
          pending = null
          p.resolve(response as unknown as DelegateReply)
        },
        onErr: (error) => {
          rejectPending(Error(error?.cause || 'Freenet error'))
        },
        onOpen: () => {
          clearTimeout(timer)
          opened = true
          resolve()
        },
        onClose: (code, reason) => {
          clearTimeout(timer)
          const error = Error('Freenet disconnected' + (reason ? `: ${reason}` : ` (${code})`))
          rejectPending(error)
          if (!opened) reject(error)
        },
      }
      try {
        api = new FreenetWsApi(new URL(this.url), handler, '')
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

    const socket: VaultSocket = {
      api,
      requestDelegate: (request: CR.DelegateRequestT) =>
        new Promise<DelegateReply>((resolve, reject) => {
          if (pending) {
            reject(Error('Vault delegate request already in flight'))
            return
          }
          const timer = setTimeout(() => {
            if (pending?.timer === timer) pending = null
            reject(Error('Vault delegate timeout'))
          }, this.timeoutMs)
          pending = { resolve, reject, timer }
          try {
            const raw = api as unknown as { sendRequest(req: unknown): void }
            raw.sendRequest(new CR.ClientRequestT(CR.ClientRequestType.DelegateRequest, request))
          } catch (error) {
            clearTimeout(timer)
            pending = null
            reject(error instanceof Error ? error : Error(String(error)))
          }
        }),
      close,
    }

    try {
      return await fn(socket)
    } finally {
      close()
    }
  }

  async get(ownerPk: string): Promise<string> {
    const params = encoder.encode(vaultParams(ownerPk))
    const key = contractKey(this.contractCodeHash, params)
    return this.withSocket(async ({ api }) => {
      try {
        const response = await api.get(new GetRequest(key, false, false))
        return decoder.decode(Uint8Array.from(response.state ?? []))
      } catch (error) {
        wrapNotFound(error)
      }
    })
  }

  async put(ownerPk: string, state: string): Promise<void> {
    const params = encoder.encode(vaultParams(ownerPk))
    const key = contractKey(this.contractCodeHash, params)
    return this.withSocket(async ({ api }) => {
      const code = new ContractCodeT(
        Array.from(this.contractWasm),
        Array.from(this.contractCodeHash),
      )
      const contract = new WasmContractV1(code, Array.from(params), key)
      const container = new ContractContainer(ContractType.WasmContractV1, contract)
      const body = encoder.encode(state)
      const response = await api.put(
        new PutRequest(container, Array.from(body), new CR.RelatedContractsT([]), true),
      )
      if (response.key.encode() !== key.encode()) throw Error('Unexpected Freenet vault key')
    })
  }

  async update(ownerPk: string, state: string): Promise<void> {
    const params = encoder.encode(vaultParams(ownerPk))
    const key = contractKey(this.contractCodeHash, params)
    return this.withSocket(async ({ api }) => {
      try {
        const body = new DeltaUpdate(Array.from(encoder.encode(state)))
        await api.update(new UpdateRequest(key, new UpdateData(UpdateDataType.DeltaUpdate, body)))
      } catch (error) {
        wrapNotFound(error)
      }
    })
  }

  private async delegateCall(
    socket: VaultSocket,
    request: { op: string; token?: string },
  ): Promise<unknown> {
    const code = new CR.DelegateCodeT(
      Array.from(this.delegateWasm),
      Array.from(blake3(this.delegateWasm)),
    )
    const wasm = new CR.WasmDelegateV1T([], code, this.delegateKey)
    const container = new CR.DelegateContainerT(CR.DelegateType.WasmDelegateV1, wasm)
    await socket.requestDelegate(
      new CR.DelegateRequestT(
        CR.DelegateRequestType.RegisterDelegate,
        new CR.RegisterDelegateT(container, CIPHER, NONCE),
      ),
    )
    const message = new CR.InboundDelegateMsgT(
      CR.InboundDelegateMsgType.common_ApplicationMessage,
      new ApplicationMessageT(Array.from(encoder.encode(JSON.stringify(request))), [], false),
    )
    const response = await socket.requestDelegate(
      new CR.DelegateRequestT(
        CR.DelegateRequestType.ApplicationMessages,
        new CR.ApplicationMessagesT(this.delegateKey, [], [message]),
      ),
    )
    for (const value of response.values ?? []) {
      const payload = value?.inbound?.payload
      if (!payload) continue
      try {
        return JSON.parse(decoder.decode(Uint8Array.from(payload)))
      } catch {}
    }
    throw Error('Vault delegate returned no reply')
  }

  async recallToken(): Promise<string> {
    return this.withSocket(async (socket) => {
      const reply = (await this.delegateCall(socket, { op: 'get' })) as {
        ok?: boolean
        token?: unknown
        error?: string
      }
      if (!reply?.ok) throw Error('Vault delegate refused: ' + (reply?.error || 'unknown'))
      return validVaultToken(reply.token) ? reply.token : ''
    })
  }

  async rememberToken(token: string): Promise<void> {
    if (!validVaultToken(token)) throw Error('Invalid identity vault key.')
    await this.withSocket(async (socket) => {
      const reply = (await this.delegateCall(socket, { op: 'set', token })) as {
        ok?: boolean
        error?: string
      }
      if (!reply?.ok) throw Error('Vault delegate refused: ' + (reply?.error || 'unknown'))
    })
  }

  async forgetToken(): Promise<void> {
    await this.withSocket(async (socket) => {
      const reply = (await this.delegateCall(socket, { op: 'clear' })) as {
        ok?: boolean
        error?: string
      }
      if (!reply?.ok) throw Error('Vault delegate refused: ' + (reply?.error || 'unknown'))
    })
  }
}
