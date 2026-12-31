import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { authenticatedId } from '../../packages/freenet-client/src/packet.ts'
import { createEngine, newIdentity, sign } from '../../packages/wasm-bindings/src/core.ts'
import {
  codeHash,
  contractKeyBase58,
  defaultWorld,
  encodeParams,
  gameDomain,
  gameParams,
  toHex,
} from '../../packages/world-storage/src/index.ts'

const engineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const gameWasm = fs.readFileSync('artifacts/wasm/world-storage-game.wasm')
const world = defaultWorld()
const epoch1Domain = gameDomain(world.worldId, 1)
const epoch2Domain = gameDomain(world.worldId, 2)
const epoch3Domain = gameDomain(world.worldId, 3)
const epoch4Domain = gameDomain(world.worldId, world.epoch)
const params1 = encodeParams(gameParams(world.worldId, 1, world.owner))
const params2 = encodeParams(gameParams(world.worldId, 2, world.owner))
const params3 = encodeParams(gameParams(world.worldId, 3, world.owner))
const params4 = encodeParams(gameParams(world.worldId, world.epoch, world.owner))
const encoder = new TextEncoder()

const u32 = (n: number) => {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, n, true)
  return b
}
const u64 = (n: number) => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true)
  return b
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

// Minimal host emulation of the Freenet contract ABI for the real game contract WASM.
class GameContractHost {
  private readonly exports: Record<string, (...args: any[]) => any>

  constructor(wasm: Uint8Array) {
    const module = new WebAssembly.Module(wasm)
    const instance = new WebAssembly.Instance(module, {
      freenet_contract_io: { __frnt__fill_buffer: () => 0 },
    })
    this.exports = instance.exports as Record<string, (...args: any[]) => any>
  }

  private putStream(payload: Uint8Array): bigint {
    const total = payload.length + 4
    const ptr = this.exports.__frnt__initiate_buffer(total) as bigint
    const memory = this.exports.memory.buffer as ArrayBuffer
    const view = new Uint8Array(memory)
    const dv = new DataView(memory)
    const p = Number(ptr)
    const start = Number(dv.getBigUint64(p, true))
    dv.setUint32(start, payload.length, true)
    view.set(payload, start + 4)
    const lastWritePtr = Number(dv.getBigUint64(p + 24, true))
    dv.setUint32(lastWritePtr, total, true)
    return ptr
  }

  private readResult(ptr: bigint): { kind: number; data: Uint8Array } {
    const memory = this.exports.memory.buffer as ArrayBuffer
    const view = new Uint8Array(memory)
    const dv = new DataView(memory)
    const p = Number(ptr)
    const dataPtr = Number(dv.getBigInt64(p, true))
    const kind = dv.getInt32(p + 8, true)
    const size = dv.getUint32(p + 12, true)
    return { kind, data: view.slice(dataPtr, dataPtr + size) }
  }

  validateState(params: Uint8Array, state: Uint8Array): void {
    const p = this.putStream(params)
    const s = this.putStream(state)
    const rel = this.putStream(new Uint8Array(8))
    const result = this.readResult(this.exports.validate_state(p, s, rel))
    const view = new DataView(result.data.buffer, result.data.byteOffset, result.data.byteLength)
    if (
      result.kind !== 0 ||
      result.data.length !== 8 ||
      view.getUint32(0, true) !== 0 ||
      view.getUint32(4, true) !== 0
    )
      throw Error('contract validate_state rejected state: ' + toHex(result.data))
  }

  updateState(params: Uint8Array, current: Uint8Array, delta: Uint8Array): Uint8Array {
    const updates = concat(u64(1), u32(1), u64(delta.length), delta)
    const p = this.putStream(params)
    const s = this.putStream(current)
    const u = this.putStream(updates)
    const result = this.readResult(this.exports.update_state(p, s, u))
    if (result.kind !== 2) throw Error('contract update_state failed: ' + toHex(result.data))
    const dv = new DataView(result.data.buffer, result.data.byteOffset, result.data.byteLength)
    if (dv.getUint32(0, true) !== 0) throw Error('contract update_state returned error')
    if (result.data[4] !== 1) throw Error('contract update_state returned no state')
    const len = Number(dv.getBigUint64(5, true))
    return result.data.slice(13, 13 + len)
  }
}

test('epoch 4 gameplay profile changes default domain/key but keeps the shared world identity', () => {
  assert.equal(world.epoch, 4)
  assert.equal(epoch4Domain, 'freeworld/v1/ws1-9bce1b77a739275f-e4')
  assert.equal(epoch3Domain, 'freeworld/v1/ws1-9bce1b77a739275f-e3')
  assert.equal(epoch2Domain, 'freeworld/v1/ws1-9bce1b77a739275f-e2')
  assert.equal(epoch1Domain, 'freeworld/v1/ws1-9bce1b77a739275f-e1')
  assert.equal(toHex(world.worldId), '9bce1b77a739275f0635d5f7da7221dc911adb1ac56f7e8aa45d9d87cf0a60af')
  assert.equal(toHex(world.seed), 'd56b7daf01ec5e1b588878362a2cc47c')
  assert.equal(toHex(world.owner), 'dc1bed87b749a7e14c2b865823113fe22c40d92fae481ece730bd6200f32e324')
  assert.equal(gameParams(world.worldId, world.epoch, world.owner).epoch, 4)
  const hash = codeHash(new Uint8Array(gameWasm))
  const key3 = contractKeyBase58(hash, params3)
  const key4 = contractKeyBase58(hash, params4)
  assert.notEqual(key3, key4)
  assert.equal(key4, contractKeyBase58(hash, encodeParams(gameParams(world.worldId, 4, world.owner))))
})

test('epoch-1/2/3 packets and state are rejected by the epoch-4 engine and game contract', async () => {
  const identity = await newIdentity()
  const legacy1 = await sign(identity, epoch1Domain, 'haven', 'root', { Gather: [2, 7] })
  const legacy2 = await sign(identity, epoch2Domain, 'haven', 'root', { Gather: [2, 7] })
  const legacy3 = await sign(identity, epoch3Domain, 'haven', 'root', { Gather: [2, 7] })
  const current = await sign(identity, epoch4Domain, 'haven', 'root', { Gather: [2, 7] })

  const engine = await createEngine(engineWasm, epoch4Domain)
  assert.throws(() => engine('reset', { events: [legacy1] }), /Wrong atlas|Malformed action/)
  assert.throws(() => engine('reset', { events: [legacy2] }), /Wrong atlas|Malformed action/)
  assert.throws(() => engine('reset', { events: [legacy3] }), /Wrong atlas|Malformed action/)
  const accepted = engine('reset', { events: [current] })
  assert.deepEqual(accepted.view.rejected, {})
  assert.ok(accepted.view.game.players[identity.pk]?.inventory)

  const contract = new GameContractHost(new Uint8Array(gameWasm))
  const legacy1State = encoder.encode(JSON.stringify([legacy1]))
  const legacy2State = encoder.encode(JSON.stringify([legacy2]))
  const legacy3State = encoder.encode(JSON.stringify([legacy3]))
  const currentState = encoder.encode(JSON.stringify([current]))
  assert.throws(() => contract.validateState(params4, legacy1State), /validate_state rejected/)
  assert.throws(() => contract.validateState(params4, legacy2State), /validate_state rejected/)
  assert.throws(() => contract.validateState(params4, legacy3State), /validate_state rejected/)
  const legacy3Next = contract.updateState(params3, encoder.encode('[]'), legacy3State)
  contract.validateState(params3, legacy3Next)
  assert.throws(() => contract.validateState(params4, legacy3Next), /validate_state rejected/)
  assert.throws(
    () => contract.updateState(params4, encoder.encode('[]'), legacy3State),
    /update_state (failed|returned error)/,
  )
  const next = contract.updateState(params4, encoder.encode('[]'), currentState)
  contract.validateState(params4, next)
  assert.throws(() => contract.validateState(params3, next), /validate_state rejected/)
})

// The browser engine ABI accepts signed packet logs, not pre-projected state JSON;
// legacy bag-only Player/Game JSON migration is covered by the Rust
// migrate_legacy_bag and gameplay_integration tests.
test('epoch-4 canonical inventory and bag stay synced with deterministic unique instances on replay', async () => {
  const identity = await newIdentity()
  const actions = [
    { Name: 'Scout' },
    { Gather: [-16, -15] },
    { Gather: [20, 26] },
    { Craft: 'axe' },
  ] as const
  let parent = 'root'
  const events = []
  for (const action of actions) {
    const packet = await sign(identity, epoch4Domain, 'haven', parent, action as never)
    parent = await authenticatedId(packet)
    events.push(packet)
  }
  const engine = await createEngine(engineWasm, epoch4Domain)
  const first = engine('reset', { events })
  const second = engine('reset', { events })
  assert.deepEqual(first, second)
  assert.deepEqual(first.view.rejected, {})
  const player = first.view.game.players[identity.pk]
  assert.equal(player.inventory.owner, identity.pk)
  assert.deepEqual(player.bag, { axe: 1, seed: 1, stone: 1, wood: 1 })
  const totals: Record<string, number> = {}
  for (const slot of Object.values(player.inventory.slots) as Array<{ item_id: string; qty: number }>) {
    totals[slot.item_id] = (totals[slot.item_id] ?? 0) + slot.qty
  }
  assert.deepEqual(totals, player.bag)
  const axe = Object.values(player.inventory.unique_items) as Array<{ instance_id: string; item_id: string }>
  assert.equal(axe.length, 1)
  assert.equal(axe[0].item_id, 'axe')
  assert.match(axe[0].instance_id, /^ui:craft:/)
  assert.ok(player.inventory.weight_100 > 0)
  assert.equal(player.inventory.weight_limit_100, 4000)
})
