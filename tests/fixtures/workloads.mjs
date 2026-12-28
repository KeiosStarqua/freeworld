// Deterministic synthetic workloads for P01. Packets are regenerated from fixed
// test-only identities and action recipes; no private key material is stored.
import fs from 'node:fs'
import { sign } from '../../packages/wasm-bindings/src/core.js'
import { testIdentities, packetId } from './identity.mjs'
import { sha256Hex } from './canonical.mjs'

export const DOMAIN = fs.readFileSync('artifacts/genesis/atlas', 'utf8')
export const WORKLOAD_KINDS = ['linear-name', 'branching-8', 'realistic-mix']
export const WORKLOAD_SIZES = [10, 100, 500, 2000, 10000]
export const MIX_PATTERN = [
  'gather-build',
  'farm-craft',
  'gather-build',
  'governance-creation',
  'gather-build',
  'trade',
  'farm-craft',
  'gather-build',
  'trade',
  'gather-build',
  'governance-creation',
  'farm-craft',
  'gather-build',
  'trade',
  'gather-build',
  'farm-craft',
  'trade',
  'gather-build',
  'governance-creation',
  'farm-craft',
]
export const MIX_COUNTS = {
  'gather-build': 8,
  'farm-craft': 5,
  trade: 4,
  'governance-creation': 3,
}

const resources = JSON.parse(
  fs.readFileSync(new URL('./terrain-7351-resources.json', import.meta.url), 'utf8'),
).resources

function makeSigner(identity) {
  return (realm, parent, action) =>
    sign(identity, DOMAIN, realm, parent, action)
}

async function emit(events, identity, tips, slot, action, realm = 'haven', parent) {
  const signer = makeSigner(identity)
  const actualParent = parent ?? tips[slot] ?? 'root'
  const packet = await signer(realm, actualParent, action)
  events.push(packet)
  tips[slot] = packetId(packet.m)
  return packet
}

export async function generateWorkload(kind, size, options = {}) {
  if (!WORKLOAD_KINDS.includes(kind)) throw Error(`Unknown workload: ${kind}`)
  if (!Number.isInteger(size) || size < 1) throw Error('size must be a positive integer')
  const events = []
  let actors
  if (kind === 'linear-name') {
    actors = await testIdentities('p01/linear-name/actor', 1)
    const tips = ['root']
    for (let i = 0; i < size; i++) {
      await emit(events, actors[0], tips, 0, { Name: `Linear ${i}` })
    }
  } else if (kind === 'branching-8') {
    actors = await testIdentities('p01/branching-8/actor', 8)
    const tips = Array(8).fill('root')
    const steps = Array(8).fill(0)
    let gatherIndex = 0
    const regular = Math.max(0, size - 1)
    for (let i = 0; i < regular; i++) {
      const slot = i % 8
      const step = steps[slot]++
      const coord = resources[gatherIndex % resources.length]
      let action
      if (step === 0) action = { Name: `Branch ${slot}` }
      else if (step % 8 === 1) {
        action = { Gather: [coord[0], coord[1]] }
        gatherIndex++
      } else if (step % 8 === 2) action = { Name: `Branch ${slot} step ${step}` }
      else if (step % 8 === 3) {
        action = {
          Design: [`Branch ${slot} item ${step}`, (step + slot) % 6, 'wood', 1],
        }
      } else if (step % 8 === 4) {
        action = { Gather: [coord[0], coord[1]] }
        gatherIndex++
      } else if (step % 8 === 5) action = { Craft: step % 2 ? 'plank' : 'cloth' }
      else if (step % 8 === 6) action = { Gather: [coord[0], coord[1]] }
      else action = { Note: [coord[0], coord[1], `Branch note ${slot}-${step}`] }
      if (step % 8 === 6) gatherIndex++
      await emit(events, actors[slot], tips, slot, action)
    }
    if (size > regular) {
      // One deliberately parentless packet records the pending/orphan count.
      const pending = await makeSigner(actors[0])(
        'haven',
        'deadbeefdeadbeefdeadbeefdeadbeef',
        { Name: `Pending ${size}` },
      )
      events.push(pending)
    }
  } else {
    actors = await testIdentities('p01/realistic-mix/actor', 8)
    const tips = Array(8).fill('root')
    let gatherIndex = 0,
      buildIndex = 1000,
      noteIndex = 2000,
      designIndex = 0,
      tradeIndex = 0,
      lawIndex = 0,
      realmIndex = 0
    const offers = []
    const kinds = ['hut', 'farm', 'tent', 'mill', 'beacon', 'grove']
    for (let i = 0; i < size; i++) {
      const slot = i % 8
      const category = MIX_PATTERN[i % MIX_PATTERN.length]
      let action
      if (category === 'gather-build') {
        if (i % 2 === 0) {
          const c = resources[gatherIndex++ % resources.length]
          action = { Gather: [c[0], c[1]] }
        } else {
          const c = resources[buildIndex++ % resources.length]
          action = { Build: [c[0], c[1], kinds[buildIndex % kinds.length], `Mix ${i}`] }
        }
      } else if (category === 'farm-craft') {
        const phase = i % 5
        if (phase === 0) action = { Craft: 'plank' }
        else if (phase === 1) action = { Craft: 'cloth' }
        else if (phase === 2) action = { Craft: 'bread' }
        else if (phase === 3) action = { Craft: 'lantern' }
        else action = { Craft: 'plank' }
      } else if (category === 'trade') {
        if (tradeIndex % 2 === 0) {
          const packet = await emit(events, actors[slot], tips, slot, {
            Offer: ['wood', 1, 'stone', 1, `Mix trade ${tradeIndex}`],
          })
          offers.push({ id: packetId(packet.m), by: slot })
        } else {
          const offer = offers.length ? offers[tradeIndex % offers.length] : null
          if (!offer) action = { Offer: ['wood', 1, 'stone', 1, `Mix trade ${tradeIndex}`] }
          else if (offer.by === slot) action = { Cancel: offer.id }
          else action = { Buy: offer.id }
        }
        tradeIndex++
      } else {
        const phase = i % 6
        if (phase === 0) action = { Name: `Mix ${slot}-${i}` }
        else if (phase === 1) {
          action = {
            Design: [`Mix item ${designIndex++}`, designIndex % 6, 'wood', 1],
          }
        } else if (phase === 2) {
          const c = resources[noteIndex++ % resources.length]
          action = { Note: [c[0], c[1], `Mix note ${i}`] }
        } else if (phase === 3) action = { Nation: `Nation ${slot}-${i}` }
        else if (phase === 4) {
          action = { Law: (lawIndex++ % 2) === 0 }
        } else {
          action = { Realm: [`Mix ${slot} ${realmIndex}`, 1000 + realmIndex, 2, 3, true] }
          realmIndex++
        }
      }
      if (!action) continue
      if (action.Offer) {
        // emit() already stored the offer packet in the offers branch path.
        const packet = await emit(events, actors[slot], tips, slot, action)
        offers[offers.length - 1].id = packetId(packet.m)
      } else {
        await emit(events, actors[slot], tips, slot, action)
      }
    }
    // Adjust events emitted by the Offer branch to exactly match requested size.
    if (events.length > size) events.length = size
  }
  return {
    kind,
    size,
    domain: DOMAIN,
    seed: options.seed ?? 7351,
    actors: actors.map((a) => a.pk),
    events,
    eventsDigest: sha256Hex(JSON.stringify(events)),
    meta: {
      synthetic: true,
      description:
        kind === 'linear-name'
          ? 'single author linear Name history'
          : kind === 'branching-8'
            ? '8 independent authors branching from root, plus one pending orphan'
            : '40% gather/build, 25% farm/craft, 20% trade, 15% governance/creation',
    },
  }
}
