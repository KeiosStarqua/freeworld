// Live local-node integration for the encrypted identity vault contract.
// Driven by scripts/freenet/test-vault-node.sh (FW_PORT points at an isolated node).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  deriveVaultKeys,
  newVaultToken,
  openSealedIdentity,
  sealIdentity,
  signVaultState,
} from '../../packages/identity/src/index.ts'
import { VaultNodeClient } from '../../packages/freenet-client/src/index.ts'
import { newIdentity } from '../../packages/wasm-bindings/src/index.ts'
import { openIdentityVault } from '../../apps/web/src/app/vault.ts'

const port = process.env.FW_PORT
assert.ok(port, 'FW_PORT is required')
const url = `ws://127.0.0.1:${port}/v1/contract/command`
const node = new VaultNodeClient({
  url,
  contractWasm: new Uint8Array(fs.readFileSync('artifacts/wasm/identity-vault.wasm')),
  delegateWasm: new Uint8Array(fs.readFileSync('artifacts/wasm/identity-vault-delegate.wasm')),
  timeoutMs: 15000,
})

const token = newVaultToken()
const keys = await deriveVaultKeys(token)
const identity = await newIdentity()
const box = await sealIdentity(keys, identity)
const sig = await signVaultState(keys, 1, box)
const state1 = JSON.stringify({ v: 1, rev: 1, box, sig })
await node.put(keys.ownerPk, state1)
assert.equal(await node.get(keys.ownerPk), state1)
console.log('OK: vault contract PUT + GET')

const second = await newIdentity()
const box2 = await sealIdentity(keys, second)
const sig2 = await signVaultState(keys, 2, box2)
const state2 = JSON.stringify({ v: 1, rev: 2, box: box2, sig: sig2 })
await node.update(keys.ownerPk, state2)
assert.equal(await node.get(keys.ownerPk), state2)
assert.equal(
  (await openSealedIdentity(keys, JSON.parse(await node.get(keys.ownerPk)).box)).pk,
  second.pk,
)
console.log('OK: vault contract UPDATE + decrypts the current identity')

await assert.rejects(node.update(keys.ownerPk, state1), undefined, 'rollback rejected')
assert.equal(await node.get(keys.ownerPk), state2)
console.log('OK: contract rejects rollback to an older revision')

const opened = await openIdentityVault({
  url,
  contractWasm: new Uint8Array(fs.readFileSync('artifacts/wasm/identity-vault.wasm')),
  delegateWasm: new Uint8Array(fs.readFileSync('artifacts/wasm/identity-vault-delegate.wasm')),
  hash: '#vault=k.' + token,
  timeoutMs: 15000,
})
assert.equal(opened.error, null)
assert.equal(opened.vault?.identity.pk, second.pk)
const third = await newIdentity()
await opened.vault?.save(third)
const reopened = await openIdentityVault({
  url,
  contractWasm: new Uint8Array(fs.readFileSync('artifacts/wasm/identity-vault.wasm')),
  delegateWasm: new Uint8Array(fs.readFileSync('artifacts/wasm/identity-vault-delegate.wasm')),
  hash: '#vault=k.' + token,
  timeoutMs: 15000,
})
assert.equal(reopened.vault?.identity.pk, third.pk)
console.log('OK: openIdentityVault + save persists a new identity')
process.exit(0)
