import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { StrataCrowd, strataTraveller } from '../../packages/renderer-three/src/render/crowd.ts'

type Peer = [string, number, number, number]

function plaza() {
  const crowd = new StrataCrowd()
  const camera = new T.PerspectiveCamera(74, 1.5, 0.05, 200)
  camera.position.set(0, 2, 8)
  camera.lookAt(0, 0, 0)
  const draw = (peers: Peer[], dt = 0.1, reduced = false) =>
    crowd.update(peers, {}, (x) => x * 0.1, camera, dt, dt, reduced)
  const batch = (name: string) => crowd.group.getObjectByName(name) as T.InstancedMesh
  return { crowd, camera, draw, batch }
}

test('ACT-01 rejects malformed, duplicate and out-of-bounds inputs, culls behind camera', () => {
  const { crowd, draw } = plaza()
  draw([
    ['a', 0, 0, 0],
    ['a', 0, 0, 0],
    ['', 0, 0, 0],
    ['b', Infinity, 0, 0],
    ['c', 1e7, 0, 0],
    ['d', 1, 0, NaN],
    ['x'.repeat(65), 0, 0, 0],
    ['e', 0, 10, 0],
  ])
  assert.equal(crowd.stats().visible, 1)
  assert.equal(crowd.stats().culled, 7)
  draw([])
  assert.equal(crowd.stats().visible, 0)
  crowd.dispose()
})

test('ACT-02 packs all 100 travelers in six bounded batches with stable identity and shadow cap', () => {
  const { crowd, draw, batch } = plaza()
  const peers: Peer[] = Array.from({ length: 100 }, (_, i) => [
    `traveler-${i}`,
    (i % 10) - 4.5,
    -Math.floor(i / 10) * 3,
    0,
  ])
  draw(peers)
  const stats = crowd.stats()
  assert.equal(stats.visible, 100)
  assert.equal(stats.near, 16)
  assert.ok(stats.medium > 0 && stats.far > 0 && stats.shadows <= 16)
  assert.equal(crowd.group.children.length, 6)
  const ids = () =>
    ['mantle', 'hikers', 'silhouettes'].flatMap((name) => {
      const object = batch(name)
      return Array.from({ length: object.count }, (_, instanceId) =>
        crowd.actorAt({ object, instanceId } as T.Intersection),
      )
    })
  const first = ids()
  assert.deepEqual(new Set(first), new Set(peers.map((p) => p[0])))
  draw([...peers].reverse())
  assert.deepEqual(ids(), first)
  const geometry = batch('mantle').geometry
  let releases = 0
  geometry.addEventListener('dispose', () => releases++)
  crowd.reset()
  assert.deepEqual(ids(), [])
  draw(peers)
  assert.equal(batch('mantle').geometry, geometry)
  crowd.dispose()
  crowd.dispose()
  assert.equal(releases, 1)
})

test('ACT-02 interpolates on terrain, snaps teleports, resets across realms and picks moving instances', () => {
  const { crowd, draw, batch, camera } = plaza()
  const position = () => {
    const m = new T.Matrix4()
    batch('mantle').getMatrixAt(0, m)
    return new T.Vector3().setFromMatrixPosition(m)
  }
  draw([['peer', -1, 0, 0]])
  const snapshot: Peer[] = [['peer', 1, 0, 90]]
  draw(snapshot, 0.09, true)
  assert.equal(position().x, 0)
  const ray = new T.Raycaster(
    camera.position,
    new T.Vector3(0, 0.5, 0).sub(camera.position).normalize(),
  )
  const hit = ray.intersectObject(crowd.group)[0]
  assert.equal(crowd.actorAt(hit), 'peer')
  draw(snapshot, 0.09)
  assert.ok(Math.abs(position().y - 0.1) < 1e-5)
  draw([['peer', -4, 0, 0]], 0.01)
  assert.equal(position().x, -4)
  crowd.reset()
  draw([['peer', -3, 0, 0]], 0.01)
  assert.equal(position().x, -3)
  crowd.dispose()
})

test('local traveler keeps walk contract, opposing gait and ground anchor', () => {
  const actor = strataTraveller()
  const box = new T.Box3().setFromObject(actor)
  assert.ok(Math.abs(box.min.y) < 1e-5 && box.max.y < 1.22)
  actor.userData.walk(Math.PI / 2, 1)
  assert.equal(actor.children[1].rotation.x, -actor.children[3].rotation.x)
  actor.userData.walk(0, 0)
  assert.ok(actor.children.every((part) => !part.rotation.x))
  actor.userData.dispose()
  actor.userData.dispose()
})

test('ACT-02 applies a two-tile LOD hysteresis and skips unchanged GPU uploads', () => {
  const { crowd, draw, batch, camera } = plaza()
  const peer: Peer[] = [['walker', 0, 0, 0]]
  draw(peer)
  const uploaded = batch('mantle').instanceMatrix.version
  draw(peer)
  assert.equal(batch('mantle').instanceMatrix.version, uploaded)
  camera.position.z = 13
  draw(peer)
  assert.equal(crowd.stats().medium, 1)
  camera.position.z = 11
  draw(peer)
  assert.equal(crowd.stats().medium, 1)
  camera.position.z = 10
  draw(peer)
  assert.equal(crowd.stats().near, 1)
  camera.position.z = 70
  draw(peer)
  assert.equal(crowd.stats().visible, 0)
  crowd.dispose()
})

test('ACT-02 bounds dense crowds by nearest distance then ID, preserving reduced-motion pose', () => {
  const { crowd, draw, batch } = plaza()
  const dense: Peer[] = Array.from({ length: 300 }, (_, i) => [String(299 - i), 0, 0, 0])
  draw(dense)
  assert.equal(crowd.stats().visible, 256)
  assert.equal(crowd.stats().culled, 44)
  assert.equal(crowd.actorAt({ object: batch('mantle'), instanceId: 0 } as T.Intersection), '0')
  draw([['0', 0, -0.6, 0]], 0.04, true)
  const m = new T.Matrix4()
  batch('boots').getMatrixAt(0, m)
  assert.equal(m.elements[5], 1)
  assert.ok(m.elements[14] < 0)
  crowd.dispose()
})
