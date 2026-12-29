// Browser glue for the Freenet website identity vault: opens or creates the
// encrypted vault contract, remembers its token in the node delegate, and
// exposes a serialized save() for restored traveler identities.
import { VaultNodeClient } from '@freeworld/freenet-client'
import {
  deriveVaultKeys,
  hashForToken,
  newVaultToken,
  type VaultKeys,
  openSealedIdentity,
  parseVaultState,
  sealIdentity,
  signVaultState,
  tokenFromHash,
  verifyVaultState,
} from '@freeworld/identity'
import { newIdentity } from '@freeworld/wasm-bindings'
import type { Identity } from '@freeworld/world-client'

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error || 'unknown error')

function announceVaultHash(token: string): void {
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      window.parent.postMessage(
        { __freenet_shell__: true, type: 'hash', hash: hashForToken(token) },
        '*',
      )
    }
  } catch {}
}

export class IdentityVault {
  private readonly node: VaultNodeClient
  private readonly queue: { tail: Promise<void> }
  private readonly keys: VaultKeys
  private readonly token: string
  private rev: number
  private current: Identity

  constructor(
    node: VaultNodeClient,
    keys: VaultKeys,
    token: string,
    identity: Identity,
    rev: number,
  ) {
    this.node = node
    this.keys = keys
    this.token = token
    this.current = identity
    this.rev = rev
    this.queue = { tail: Promise.resolve() }
  }

  get identity(): Identity {
    return this.current
  }

  get vaultToken(): string {
    return this.token
  }

  async save(identity: Identity): Promise<void> {
    const run = async () => {
      const box = await sealIdentity(this.keys, identity)
      const rev = this.rev + 1
      const sig = await signVaultState(this.keys, rev, box)
      const state = JSON.stringify({ v: 1, rev, box, sig })
      await this.node.update(this.keys.ownerPk, state)
      this.rev = rev
      this.current = identity
      await this.node.rememberToken(this.token).catch((error) => {
        console.warn('vault delegate remember failed: ' + messageOf(error))
      })
      announceVaultHash(this.token)
    }
    const task = this.queue.tail.then(run, run)
    this.queue.tail = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }
}

export interface OpenVaultOptions {
  url: string
  contractWasm: Uint8Array
  delegateWasm: Uint8Array
  hash?: string
  timeoutMs?: number
}

export interface OpenVaultResult {
  vault: IdentityVault | null
  error: string | null
}

async function openExistingVault(node: VaultNodeClient, token: string): Promise<IdentityVault> {
  const keys = await deriveVaultKeys(token)
  const text = await node.get(keys.ownerPk)
  const state = parseVaultState(text)
  if (!(await verifyVaultState(keys, state))) throw Error('Invalid identity vault signature.')
  const identity = await openSealedIdentity(keys, state.box)
  await node.rememberToken(token).catch((error) => {
    console.warn('vault delegate remember failed: ' + messageOf(error))
  })
  announceVaultHash(token)
  return new IdentityVault(node, keys, token, identity, state.rev)
}

export async function openIdentityVault(options: OpenVaultOptions): Promise<OpenVaultResult> {
  const node = new VaultNodeClient({
    url: options.url,
    contractWasm: options.contractWasm,
    delegateWasm: options.delegateWasm,
    timeoutMs: options.timeoutMs,
  })

  let token = tokenFromHash(options.hash || '')
  if (!token) {
    try {
      token = await node.recallToken()
    } catch (error) {
      console.warn('vault delegate recall failed: ' + messageOf(error))
      token = ''
    }
  }
  if (token) {
    try {
      return { vault: await openExistingVault(node, token), error: null }
    } catch (error) {
      return { vault: null, error: 'Could not open your saved identity: ' + messageOf(error) }
    }
  }

  try {
    const identity = await newIdentity()
    const freshToken = newVaultToken()
    const keys = await deriveVaultKeys(freshToken)
    const box = await sealIdentity(keys, identity)
    const sig = await signVaultState(keys, 1, box)
    const state = JSON.stringify({ v: 1, rev: 1, box, sig })
    await node.put(keys.ownerPk, state)
    await node.rememberToken(freshToken).catch((error) => {
      console.warn('vault delegate remember failed: ' + messageOf(error))
    })
    announceVaultHash(freshToken)
    return { vault: new IdentityVault(node, keys, freshToken, identity, 1), error: null }
  } catch (error) {
    return { vault: null, error: 'Could not save your identity: ' + messageOf(error) }
  }
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export async function bootWebVault(): Promise<OpenVaultResult> {
  if (
    typeof location === 'undefined' ||
    !location.pathname.startsWith('/v1/contract/web/') ||
    typeof FW_VAULT_WASM === 'undefined' ||
    typeof FW_VAULT_DELEGATE_WASM === 'undefined' ||
    !FW_VAULT_WASM ||
    !FW_VAULT_DELEGATE_WASM
  ) {
    return { vault: null, error: null }
  }
  const url =
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/v1/contract/command'
  return openIdentityVault({
    url,
    contractWasm: fromBase64(FW_VAULT_WASM),
    delegateWasm: fromBase64(FW_VAULT_DELEGATE_WASM),
    hash: location.hash,
  })
}
