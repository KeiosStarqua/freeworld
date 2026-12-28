const encoder = new TextEncoder(),
  decoder = new TextDecoder()
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
export async function newIdentity() {
  const key = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])
  return {
    pk: hex(await crypto.subtle.exportKey('raw', key.publicKey)),
    key: key.privateKey,
  }
}
export async function sign(identity, domain, realm, parent, action) {
  const m = JSON.stringify([domain, identity.pk, realm, parent, action])
  const s = hex(
    await crypto.subtle.sign('Ed25519', identity.key, encoder.encode(m)),
  )
  return { m, s }
}
export async function createEngine(wasm, domain) {
  const {
    instance: { exports: w },
  } = await WebAssembly.instantiate(wasm, {})
  return (op, params = {}) => {
    const data = encoder.encode(JSON.stringify({ ...params, domain, op })),
      ptr = w.reserve(data.length)
    new Uint8Array(w.memory.buffer, ptr, data.length).set(data)
    const out = w.run(ptr, data.length)
    const result = JSON.parse(
      decoder.decode(new Uint8Array(w.memory.buffer, out, w.size())),
    )
    if (result.error) throw new Error(result.error)
    return result
  }
}
