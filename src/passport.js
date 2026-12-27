// Private, password-protected identity files. These never enter the public map.
const { subtle } = crypto
const text = new TextEncoder()
const aad = text.encode('FreeWorld traveler v1')
const base64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
async function wrappingKey(password, salt) {
  if (password.length < 12)
    throw Error('Use a passphrase of at least 12 characters.')
  const material = await subtle.importKey(
    'raw',
    text.encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  )
}
export async function backup(identity, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await subtle.wrapKey(
    'jwk',
    identity.key,
    await wrappingKey(password, salt),
    { name: 'AES-GCM', iv, additionalData: aad },
  )
  return JSON.stringify({
    v: 1,
    salt: base64(salt),
    iv: base64(iv),
    data: base64(data),
  })
}
export async function restore(file, password) {
  if (file.length > 4096) throw Error('Choose a traveler file, not a map.')
  const packet = JSON.parse(file)
  if (packet.v !== 1) throw Error('Unrecognized traveler file')
  const key = await subtle.unwrapKey(
    'jwk',
    bytes(packet.data),
    await wrappingKey(password, bytes(packet.salt)),
    { name: 'AES-GCM', iv: bytes(packet.iv), additionalData: aad },
    { name: 'Ed25519' },
    true,
    ['sign'],
  )
  const jwk = await subtle.exportKey('jwk', key)
  const pk = Array.from(
    bytes(jwk.x.replaceAll('-', '+').replaceAll('_', '/')),
    (c) => c.toString(16).padStart(2, '0'),
  ).join('')
  return { pk, key }
}
