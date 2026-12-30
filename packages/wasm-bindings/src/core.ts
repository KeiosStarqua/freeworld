import type {
  EngineParams,
  EngineResultMap,
  EngineOp,
  SigningIdentity,
  SignedPacket,
  V1Action,
} from '../../protocol-types/src/index.ts'

const encoder = new TextEncoder(),
  decoder = new TextDecoder()
const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')

export async function newIdentity(): Promise<SigningIdentity> {
  const key = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  return {
    pk: hex(await crypto.subtle.exportKey('raw', key.publicKey)),
    key: key.privateKey,
  }
}

/** Sign arbitrary message bytes with the traveler key; returns 128 lowercase hex chars. */
export async function signMessage(
  identity: Pick<SigningIdentity, 'key'>,
  message: Uint8Array,
): Promise<string> {
  return hex(await crypto.subtle.sign('Ed25519', identity.key, message as BufferSource))
}

export async function sign(
  identity: SigningIdentity,
  domain: string,
  realm: string,
  parent: string | null,
  action: V1Action,
): Promise<SignedPacket> {
  const m = JSON.stringify([domain, identity.pk, realm, parent, action])
  const s = hex(
    await crypto.subtle.sign('Ed25519', identity.key, encoder.encode(m)),
  )
  return { m, s }
}

interface EngineExports {
  memory: WebAssembly.Memory
  reserve(n: number): number
  run(ptr: number, n: number): number
  size(): number
}

export type Engine = <Op extends EngineOp>(
  op: Op,
  params?: EngineParams,
) => EngineResultMap[Op]

export async function createEngine(
  wasm: BufferSource,
  domain: string,
): Promise<Engine> {
  const {
    instance: { exports },
  } = await WebAssembly.instantiate(wasm, {})
  const w = exports as unknown as EngineExports
  return <Op extends EngineOp>(op: Op, params: EngineParams = {}) => {
    const data = encoder.encode(JSON.stringify({ ...params, domain, op })),
      ptr = w.reserve(data.length)
    new Uint8Array(w.memory.buffer, ptr, data.length).set(data)
    const out = w.run(ptr, data.length)
    const result = JSON.parse(
      decoder.decode(new Uint8Array(w.memory.buffer, out, w.size())),
    ) as EngineResultMap[Op] | { error?: string }
    if ('error' in result && result.error) throw new Error(result.error)
    return result as EngineResultMap[Op]
  }
}
