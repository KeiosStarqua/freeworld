import * as T from 'three'
import {
  Batch,
  plant,
  structure,
  traveller,
  random,
  type BatchLike,
} from './art.ts'
import { nameTag, playerLabel, type NameTag } from './nameTag.ts'
import type {
  Grid,
  RealmState,
  RenderStats,
  SceneView,
  SunOffset,
  WorldEngine,
  WorldRenderer,
} from './types.ts'
import {
  CHUNKS_PER_AXIS,
  chunkBounds,
  chunkDistanceToPoint,
  chunkId,
  invalidatedChunksForTiles,
  parseChunkId,
  parseTileKey,
  tileChunkId,
  tileKey,
} from './render/chunks.ts'
import { WorldDiffTracker } from './render/worldDiff.ts'
import {
  LOD_FULL,
  LOD_IMPOSTOR,
  LOD_SIMPLIFIED,
  lodForDistance,
  type LodTier,
} from './render/lod.ts'
import { ChunkRenderer } from './render/chunkRenderer.ts'
import { QualityGovernor } from './render/quality.ts'
import {
  FrameBudget,
  SliceScheduler,
  type SliceTask,
} from './render/scheduler.ts'
import { ResourceTracker } from './render/resources.ts'
import { FrameStats } from './render/stats.ts'
import {
  Keymap,
  prefersReducedMotion,
  type KeymapJSON,
} from './render/accessibility.ts'
import { ListenerRegistry } from './render/lifecycle.ts'

const R = 72,
  N = 145,
  TAU = Math.PI * 2
const clamp = (n: number, a: number, b: number): number =>
  Math.max(a, Math.min(b, n))
const $ = (id: string) => document.getElementById(id) as HTMLCanvasElement | null
const flagColor = 0xe14721
const LOAD_RADIUS = 52

type Vec2 = [number, number]
type ChunkReason = 'edit' | 'seam' | 'lod' | 'realm' | 'missing' | 'quality'
interface ChunkState {
  lod: LodTier
  cx: number
  cz: number
}
interface ChunkRequest {
  chunkId: number
  cx: number
  cz: number
  lod: LodTier
  reason: ChunkReason
  token: number
  epoch: number
  task?: SliceTask
}
type Proxy = [number, number, T.Box3]
type Walker = T.Group // userData.walk is a TravellerWalk (set by traveller())
const materialOf = (o: T.Object3D): T.Material | T.Material[] | undefined =>
  (o as T.Mesh).material
const disposeMaterial = (material: T.Material | T.Material[] | undefined): void => {
  if (Array.isArray(material)) return material.forEach((m) => disposeMaterial(m))
  if (!material) return
  const map = (material as T.SpriteMaterial).map
  if (map) map.dispose()
  material.dispose()
}

export function createScene(
  canvas: HTMLCanvasElement,
  engine: WorldEngine,
  change: () => void,
): WorldRenderer {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(48, 1, 0.055, 140)
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  renderer.shadowMap.type = T.PCFShadowMap
  const coarse =
    typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  const quality = new QualityGovernor({ budgetMs: coarse ? 33.3 : 20 })
  const frameStats = new FrameStats(240)
  let reducedMotion = prefersReducedMotion()
  const motionQuery =
    typeof matchMedia === 'function'
      ? matchMedia('(prefers-reduced-motion: reduce)')
      : null
  const listeners = new ListenerRegistry()
  const onMotionChange = () => {
    reducedMotion = !!motionQuery?.matches
  }
  if (motionQuery?.addEventListener)
    listeners.on(motionQuery, 'change', onMotionChange)
  const hero = traveller()
  const heroTag = nameTag()
  hero.add(heroTag)
  scene.add(hero)
  const sky = new T.Mesh(
    new T.SphereGeometry(88, 32, 16),
    new T.ShaderMaterial({
      side: T.DoubleSide,
      depthTest: false,
      depthWrite: false,
      vertexShader: `varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 v;void main(){vec3 d=normalize(v);
 vec3 a=mix(vec3(.96,.88,.68),vec3(.28,.71,.89),smoothstep(-.05,.235,d.y));
 float s=max(0.,dot(d,normalize(vec3(-.73,.26,-1.))));
 gl_FragColor=vec4(a+vec3(.6,.41,.18)*pow(s,32.)+vec3(.7)*smoothstep(.998,.999,s),1.);}`,
    }),
  )
  scene.background = new T.Color(0x8ed8f3)
  sky.frustumCulled = false
  sky.renderOrder = -10
  scene.add(sky)
  scene.fog = new T.FogExp2(0xe6e9d9, 0.022)
  const light = new T.DirectionalLight(0xffedc2, 2.15)
  light.castShadow = true
  light.shadow.mapSize.set(quality.config.shadowSize, quality.config.shadowSize)
  Object.assign(light.shadow.camera, {
    left: -13,
    right: 13,
    top: 13,
    bottom: -13,
    near: 0.2,
    far: 66,
  })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.bias = -0.00045
  light.shadow.normalBias = 0.021
  light.shadow.radius = 2
  scene.add(
    light,
    light.target,
    new T.HemisphereLight(0xfffaff, 0xc4d7db, 1.67),
  )
  const sea = new T.Mesh(
    new T.PlaneGeometry(195, 195),
    new T.MeshStandardMaterial({
      color: 0x2dbac1,
      roughness: 0.33,
      flatShading: true,
    }),
  )
  sea.rotation.x = -Math.PI / 2
  sea.receiveShadow = true
  scene.add(sea)
  const clouds = new T.Group(),
    nature = new T.Group(),
    village = new T.Group(),
    sparkles = new T.Group()
  scene.add(clouds, nature, village, sparkles)
  const cc = new Batch()
  for (let i = 0; i < 27; i++) {
    const a = i * 2.4,
      h = 7 + random(i, 45) * 9
    for (let j = -2; j <= 2; j++)
      cc.put(
        'rock',
        0xfffbef,
        Math.cos(a) * 48 + j * 2,
        h + random(j, i) * 1.2,
        Math.sin(a) * 48,
        5 + random(i, j) * 4,
        1 + random(j, i) * 1.7,
        3,
        0,
        0,
        0,
        'glow',
      )
  }
  cc.add(clouds, false)
  const cursor = new T.Group()
  scene.add(cursor)
  const mark = new T.Mesh(
    new T.RingGeometry(0.42, 0.46, 32),
    new T.MeshBasicMaterial({
      color: 0xfff1a1,
      side: T.DoubleSide,
      depthTest: false,
      transparent: true,
      opacity: 0.92,
    }),
  )
  mark.rotation.x = -Math.PI / 2
  mark.renderOrder = 5
  cursor.add(mark)
  const arrow = new T.Mesh(
    new T.OctahedronGeometry(0.083),
    new T.MeshBasicMaterial({
      color: 0xffde6d,
      depthTest: false,
      transparent: true,
    }),
  )
  arrow.scale.y = 1.5
  arrow.renderOrder = 6
  cursor.add(arrow)
  const realmResources = new ResourceTracker(),
    actorResources = new ResourceTracker()
  const trackActor = (group: T.Object3D): void => {
    group.traverse((o) => {
      const material = materialOf(o)
      for (const mat of Array.isArray(material) ? material : material ? [material] : []) {
        actorResources.track(mat)
        const map = (mat as T.SpriteMaterial).map
        if (map) actorResources.track(map)
      }
    })
  }
  const releaseActor = (group: T.Object3D): void => {
    group.traverse((o) => {
      const material = materialOf(o)
      for (const mat of Array.isArray(material) ? material : material ? [material] : []) {
        actorResources.release(mat)
        const map = (mat as T.SpriteMaterial).map
        if (map) actorResources.release(map)
      }
    })
  }
  const chunkRenderer = new ChunkRenderer({ parent: nature, shadows: true })
  const worldDiff = new WorldDiffTracker()
  const scheduler = new SliceScheduler({ maxSliceMs: 4 })
  const frameBudget = new FrameBudget({ maxUnits: 2048 })
  const frustum = new T.Frustum(),
    projScreen = new T.Matrix4(),
    chunkBox = new T.Box3(),
    chunkMin = new T.Vector3(),
    chunkMax = new T.Vector3(),
    peerTarget = new T.Vector3()
  let grid: Grid | undefined,
    world: RealmState | undefined,
    land: T.Mesh | null | undefined,
    cleared = new Set<string>(),
    topo: HTMLCanvasElement | undefined,
    worldId: string | undefined,
    designs: SceneView['game']['designs'] = {},
    peers: SceneView['visitors'] = {},
    others: Record<string, Walker> = {},
    names: SceneView['game']['players'] = {},
    peerSeen = new Map<string, { when: number; at: number }>(),
    home: Readonly<Vec2> | undefined,
    pk: string | undefined,
    turn = 0.42,
    tilt = 0.205,
    dist = 6.2,
    keys: Record<string, boolean> = {},
    keymap = new Keymap(),
    path: Vec2 | null = null,
    dir = 0,
    target: Vec2 = [0, 7],
    manual = false,
    pace = 0,
    lift = 0,
    vy = 0
  let chunkStates = new Map<number, ChunkState>(),
    pendingChunkRequests = new Map<number, ChunkRequest>(),
    chunkProxyKeys = new Map<number, string[]>(),
    proxies = new Map<string, Proxy>(),
    chunkTokens = 0,
    realmEpoch = 0,
    lastChunkRefresh: Vec2 = [Infinity, Infinity],
    shadowDirty = true,
    shadowRefreshes = 0,
    sunOffset: SunOffset = [-10, 18, 8],
    contextLost = false,
    contextLosses = 0,
    contextRestores = 0,
    started = false,
    wasStarted = false,
    disposed = false,
    frameCulling = { visible: 0, culled: 0 },
    statsCounters: Record<string, number> = {
      presenceUpdates: 0,
      staticSets: 0,
      realmSets: 0,
      edits: 0,
      editedTiles: 0,
      invalidatedChunks: 0,
      invalidatedLoadedChunks: 0,
      rebuiltByEdit: 0,
      rebuiltBySeam: 0,
      rebuiltByLod: 0,
      rebuiltByRealm: 0,
      rebuiltByMissing: 0,
      rebuiltByQuality: 0,
      unloadedChunks: 0,
      discardedJobs: 0,
      totalChunkRebuilds: 0,
      realmDisposals: 0,
      peerDisposals: 0,
    }
  const pos = hero.position,
    stick = { x: 0, z: 0 }
  const bounds = (v: number) => clamp(Math.round(v), -R, R)
  const at = (x: number, z: number): readonly [number, number] =>
    grid![(bounds(z) + R) * N + bounds(x) + R]!
  const height = (x: number, z: number) => at(x, z)[0] / 8
  const floor = (x: number, z: number) => {
    const i = Math.floor(x),
      j = Math.floor(z),
      a = x - i,
      b = z - j
    const h =
      (1 - a) * ((1 - b) * height(i, j) + b * height(i, j + 1)) +
      a * ((1 - b) * height(i + 1, j) + b * height(i + 1, j + 1))
    return Math.max(
      world!.buildings[tileKey(bounds(x), bounds(z))]?.kind === 'bridge'
        ? 0.205
        : -0.23,
      h,
    )
  }
  function markShadowDirty() {
    shadowDirty = true
  }
  function buildTerrain() {
    if (land) {
      scene.remove(land)
      realmResources.release(land.geometry)
      realmResources.release(land.material as T.Material)
      land = null
    }
    const geo = realmResources.track(new T.BufferGeometry()),
      coords: number[] = [],
      colors: number[] = [],
      idx: number[] = []
    const map = document.createElement('canvas')
    map.width = map.height = N
    topo = map
    const c = map.getContext('2d')!
    for (let z = -R; z <= R; z++)
      for (let x = -R; x <= R; x++) {
        const [h, k] = at(x, z),
          v = (z + R) * N + x + R
        coords.push(x, h / 8, z)
        const palette =
          h < -3
            ? 0x218f9c
            : h <= 0
              ? 0x58d1c0
              : h < 4
                ? 0xedd590
                : h > 68
                  ? 0xf1f3ee
                  : h > 44
                    ? 0x949a91
                    : h > 28
                      ? 0x719e5e
                      : 0x9abc4e
        const col = new T.Color(palette).offsetHSL(
          (random(x, z) - 0.5) * 0.028,
          0,
          (random(z, x, 3) - 0.5) * 0.068,
        )
        colors.push(col.r, col.g, col.b)
        if (x < R && z < R) idx.push(v, v + N, v + 1, v + 1, v + N, v + N + 1)
        c.fillStyle =
          k === 1 || k === 5
            ? '#3f8860'
            : k === 4
              ? '#9969db'
              : k === 2
                ? '#92988c'
                : '#' + col.getHexString()
        c.fillRect(x + R, z + R, 1, 1)
      }
    geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    geo.setIndex(idx)
    const mat = realmResources.track(
      new T.MeshStandardMaterial({
        vertexColors: true,
        flatShading: true,
        roughness: 1,
      }),
    )
    land = new T.Mesh(geo, mat)
    land.receiveShadow = true
    scene.add(land)
  }
  function putBanner(b: BatchLike, x: number, z: number, color: number) {
    const y = Math.max(0, height(x, z))
    b.put('round', 0x77442c, x, y + 0.65, z, 0.041, 1.38, 0.041)
    b.put('box', color, x + 0.195, y + 1.17, z, 0.39, 0.24, 0.04)
  }
  function buildTileIntoBatch(
    b: Batch,
    x: number,
    z: number,
    lod: LodTier,
    proxiesOut: Proxy[],
  ) {
    const key = tileKey(x, z)
    b.tile = key
    const y = height(x, z),
      k = at(x, z)[1],
      r = random(x, z)
    const building = world!.buildings[key]
    if (lod === LOD_IMPOSTOR) {
      if ((k === 1 || k === 5) && !cleared.has(key))
        b.put(
          'cone',
          k === 1 ? 0x247462 : 0x74a947,
          x,
          y + 0.65,
          z,
          1.44,
          1.9,
          1.44,
        )
    } else if (lod === LOD_SIMPLIFIED) {
      if ((k === 1 || k === 5) && !cleared.has(key)) {
        const scale = 0.8 + 0.41 * random(z, x)
        b.put(
          'round',
          0x75442c,
          x,
          y + 0.38 * scale,
          z,
          0.14 * scale,
          0.95 * scale,
          0.14 * scale,
        )
        b.put(
          'cone',
          k === 1 ? 0x247462 : 0x74a947,
          x,
          y + 0.83 * scale,
          z,
          1.1 * scale,
          1.05 * scale,
          1.1 * scale,
        )
      }
    } else {
      if (y <= 0) {
        if (r < 0.21)
          b.put(
            'box',
            r < 0.07 ? 0xf2ffed : 0x86dfd6,
            x,
            0.027,
            z,
            0.19 + random(z, x) * 0.73,
            0.008,
            0.018,
            0,
            0,
            0,
            'glow',
          )
      } else if (k && !cleared.has(key)) {
        const scale = 0.8 + 0.41 * random(z, x)
        plant(b, k, x, y - 0.025, z, scale)
        const high = [0, 2.1, 0.46, 0.64, 0.81, 1.64][k]! * scale
        proxiesOut.push([
          x,
          z,
          new T.Box3(
            new T.Vector3(x - 0.35, y, z - 0.35),
            new T.Vector3(x + 0.35, y + high, z + 0.35),
          ),
        ])
      }
      if (
        y > 0.4 &&
        y < 4 &&
        r < 0.69 * quality.config.foliage &&
        !building
      ) {
        const a = x + random(x, z, 6) * 0.64 - 0.32,
          d = z + random(z, x, 9) * 0.64 - 0.32,
          h = floor(a, d)
        for (let j = -1; j <= 1; j++)
          b.put(
            'cone',
            j == 0 ? 0x619538 : 0x83ae38,
            a + j * 0.067,
            h + 0.053,
            d + j * 0.033,
            0.071,
            0.19 + r * 0.095,
            0.078,
            0,
            -0.39 * j,
          )
        if (r < 0.15)
          b.put(
            'rock',
            r < 0.046 ? 0xff9c25 : 0xfff6cc,
            a,
            h + 0.183,
            d,
            0.103,
            0.082,
            0.11,
          )
      }
    }
    if (building) {
      b.tile = key
      structure(
        b,
        building,
        Math.max(0, height(building.x, building.z)),
        designs ?? {},
      )
    }
    if (home && home[0] === x && home[1] === z) putBanner(b, x, z, flagColor)
    if (world!.notes[key]) putBanner(b, x, z, 0xffefb4)
  }
  function* buildChunkJob(request: ChunkRequest): Generator<string, void> {
    const { chunkId: id, cx, cz, lod, token, reason, epoch } = request
    const b = new Batch()
    const chunkProxies: Proxy[] = []
    const boundsXY = chunkBounds(cx, cz)
    const stale = () =>
      epoch !== realmEpoch ||
      pendingChunkRequests.get(id)?.token !== token ||
      !world
    for (let z = boundsXY.minZ; z <= boundsXY.maxZ; z++) {
      if (stale()) {
        statsCounters.discardedJobs++
        return
      }
      for (let x = boundsXY.minX; x <= boundsXY.maxX; x++) {
        if (stale()) {
          statsCounters.discardedJobs++
          return
        }
        while (!frameBudget.charge(4)) yield 'budget'
        buildTileIntoBatch(b, x, z, lod, chunkProxies)
      }
      yield 'row'
    }
    if (stale()) {
      statsCounters.discardedJobs++
      return
    }
    pendingChunkRequests.delete(id)
    const oldKeys = chunkProxyKeys.get(id)
    if (oldKeys) for (const k of oldKeys) proxies.delete(k)
    const newKeys: string[] = []
    for (const [x, z, box] of chunkProxies) {
      const k = tileKey(x, z)
      proxies.set(k, [x, z, box])
      newKeys.push(k)
    }
    if (newKeys.length) chunkProxyKeys.set(id, newKeys)
    else chunkProxyKeys.delete(id)
    chunkRenderer.rebuildChunk(id, lod, b)
    chunkStates.set(id, { lod, cx, cz })
    statsCounters.totalChunkRebuilds++
    const reasonKey = {
      edit: 'rebuiltByEdit',
      seam: 'rebuiltBySeam',
      lod: 'rebuiltByLod',
      realm: 'rebuiltByRealm',
      missing: 'rebuiltByMissing',
      quality: 'rebuiltByQuality',
    }[reason]
    if (reasonKey) statsCounters[reasonKey]!++
    markShadowDirty()
  }
  function enqueueChunk(
    id: number,
    cx: number,
    cz: number,
    lod: LodTier,
    reason: ChunkReason,
    priority: number,
  ) {
    const previous = pendingChunkRequests.get(id)
    if (previous?.task) scheduler.cancel(previous.task)
    const token = ++chunkTokens
    const request: ChunkRequest = {
      chunkId: id,
      cx,
      cz,
      lod,
      reason,
      token,
      epoch: realmEpoch,
    }
    request.task = scheduler.schedule(() => buildChunkJob(request), {
      id,
      priority,
    })
    pendingChunkRequests.set(id, request)
  }
  function refreshChunkWindow(
    force = false,
    initialReason: ChunkReason = 'realm',
  ) {
    const px = pos.x,
      pz = pos.z
    for (const [id, state] of [...chunkStates]) {
      const d = chunkDistanceToPoint(state.cx, state.cz, px, pz)
      if (d > LOAD_RADIUS + 2) {
        const req = pendingChunkRequests.get(id)
        if (req?.task) scheduler.cancel(req.task)
        pendingChunkRequests.delete(id)
        const oldKeys = chunkProxyKeys.get(id)
        if (oldKeys) for (const k of oldKeys) proxies.delete(k)
        chunkProxyKeys.delete(id)
        chunkRenderer.removeChunk(id)
        chunkStates.delete(id)
        statsCounters.unloadedChunks++
      }
    }
    for (const [id, req] of [...pendingChunkRequests]) {
      const d = chunkDistanceToPoint(req.cx, req.cz, px, pz)
      if (d > LOAD_RADIUS + 2) {
        if (req.task) scheduler.cancel(req.task)
        pendingChunkRequests.delete(id)
      }
    }
    for (let cz = 0; cz < CHUNKS_PER_AXIS; cz++)
      for (let cx = 0; cx < CHUNKS_PER_AXIS; cx++) {
        const d = chunkDistanceToPoint(cx, cz, px, pz)
        if (d > LOAD_RADIUS) continue
        const id = chunkId(cx, cz)
        const state = chunkStates.get(id)
        if (!state) {
          if (!pendingChunkRequests.has(id)) {
            const reason = force ? initialReason : 'missing'
            enqueueChunk(
              id,
              cx,
              cz,
              lodForDistance(d, null),
              reason,
              1000 - d,
            )
          }
        } else {
          const lod = lodForDistance(d, state.lod)
          if (lod !== state.lod && !pendingChunkRequests.has(id)) {
            enqueueChunk(id, cx, cz, lod, 'lod', 1200 - d)
          }
        }
      }
    lastChunkRefresh = [px, pz]
  }
  function flushChunkWork() {
    frameBudget.reset()
    return scheduler.run({ shouldStop: () => frameBudget.exhausted })
  }
  function disposeRealmGraphics() {
    realmEpoch++
    chunkTokens++
    for (const req of pendingChunkRequests.values())
      if (req?.task) scheduler.cancel(req.task)
    pendingChunkRequests.clear()
    const beforeDisposed = chunkRenderer.disposedMeshes
    const removed = chunkRenderer.disposeAll()
    const bucketsDisposed = chunkRenderer.disposedMeshes - beforeDisposed
    chunkStates.clear()
    chunkProxyKeys.clear()
    proxies.clear()
    for (const key of Object.keys(others)) {
      const m = others[key]
      scene.remove(m)
      releaseActor(m)
      delete others[key]
    }
    const actorDisposed = actorResources.disposeAll()
    statsCounters.realmDisposals += removed
    statsCounters.peerDisposals += actorDisposed
    markShadowDirty()
    return { removedChunks: removed, disposedMeshes: bucketsDisposed, actorDisposed }
  }
  function applyWorldEdits(diff: ReturnType<typeof worldDiff.update>) {
    statsCounters.edits++
    statsCounters.editedTiles += diff.changedTiles.length
    if (diff.clearedChanged) cleared = new Set(world!.cleared)
    const ownChunks = new Set()
    for (const key of diff.changedTiles) {
      const [x, z] = parseTileKey(key)
      ownChunks.add(tileChunkId(x, z))
    }
    const invalidated = invalidatedChunksForTiles(diff.changedTiles)
    statsCounters.invalidatedChunks += invalidated.length
    for (const id of invalidated) {
      const { cx, cz } = parseChunkId(id)
      const d = chunkDistanceToPoint(cx, cz, pos.x, pos.z)
      if (d > LOAD_RADIUS) continue
      const state = chunkStates.get(id)
      const lod = state ? state.lod : lodForDistance(d, null)
      const reason = ownChunks.has(id) ? 'edit' : 'seam'
      statsCounters.invalidatedLoadedChunks++
      enqueueChunk(id, cx, cz, lod, reason, 2000 - d)
    }
    markShadowDirty()
  }
  function set(
    view: SceneView,
    id: string,
    me: string,
    where?: readonly number[] | null,
  ) {
    const w = view.game.realms[id]!,
      reseed = id !== worldId || world?.seed !== w.seed
    const realmChanged = id !== worldId || reseed
    if (id !== worldId) peerSeen.clear()
    world = w
    worldId = id
    names = view.game.players
    designs = view.game.designs || {}
    peers = view.visitors
    pk = me
    heroTag.userData.setLabel(playerLabel(me, names[me]?.name))
    home = view.game.players[me]?.homes[id]
    if (realmChanged) disposeRealmGraphics()
    if (reseed) {
      grid = engine('grid', { seed: w.seed }) as Grid
      buildTerrain()
      const [x, z] =
        Array.isArray(where) &&
        where.length === 2 &&
        where.every((n) => Number.isFinite(n) && Math.abs(n) <= R)
          ? where
          : [0, 8]
      pos.set(x, floor(x, z), z)
      target = [bounds(x), bounds(z - 1)]
      path = null
      manual = false
      vy = lift = dir = 0
    }
    if (realmChanged) {
      worldDiff.reset()
      cleared = new Set(w.cleared)
      worldDiff.update(w, home)
      statsCounters.staticSets++
      statsCounters.realmSets++
      refreshChunkWindow(true, 'realm')
      flushChunkWork()
    } else {
      const diff = worldDiff.update(w, home)
      if (diff.changedTiles.length) {
        statsCounters.staticSets++
        applyWorldEdits(diff)
        flushChunkWork()
      } else {
        statsCounters.presenceUpdates++
      }
    }
  }
  function resize() {
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(
      Math.min(
        quality.config.dprCap,
        devicePixelRatio || 1,
        Math.sqrt(2100000 / (innerWidth * innerHeight)),
      ),
    )
    renderer.setSize(innerWidth, innerHeight, false)
  }
  resize()
  listeners.on(window, 'resize', resize)
  function applyQualityLevel(result: ReturnType<QualityGovernor['setManual']>) {
    if (!result) return
    const cfg = quality.config
    const changed = result.changed || {
      shadow: true,
      dpr: true,
      foliage: true,
    }
    if (changed.shadow) {
      light.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize)
      if (light.shadow.map) {
        light.shadow.map.dispose()
        light.shadow.map = null
      }
      markShadowDirty()
    }
    if (changed.dpr) resize()
    if (changed.foliage) {
      for (const [id, state] of [...chunkStates])
        enqueueChunk(id, state.cx, state.cz, state.lod, 'quality', 1500)
      for (const [id, req] of [...pendingChunkRequests])
        if (req.reason !== 'quality')
          enqueueChunk(id, req.cx, req.cz, req.lod, req.reason, 1500)
    }
  }
  const ray = new T.Raycaster(),
    ndc = new T.Vector2()
  let drag: { x: number; y: number; len: number; id: number } | null = null
  listeners.on(canvas, 'pointerdown', (e) => {
    const ev = e as PointerEvent
    canvas.setPointerCapture(ev.pointerId)
    drag = { x: ev.clientX, y: ev.clientY, len: 0, id: ev.pointerId }
  })
  listeners.on(canvas, 'pointermove', (e) => {
    const ev = e as PointerEvent
    if (drag?.id !== ev.pointerId) return
    const x = ev.clientX - drag.x,
      y = ev.clientY - drag.y
    drag.len += Math.abs(x) + Math.abs(y)
    drag.x = ev.clientX
    drag.y = ev.clientY
    turn -= x * 0.006
    tilt = clamp(tilt + y * 0.005, 0.14, 1.25)
  })
  listeners.on(canvas, 'pointerup', (e) => {
    const ev = e as PointerEvent
    if (drag?.id !== ev.pointerId) return
    if (drag.len < 7) {
      ndc.set(
        (ev.clientX / innerWidth) * 2 - 1,
        1 - (ev.clientY / innerHeight) * 2,
      )
      ray.setFromCamera(ndc, camera)
      const hit = ray.intersectObjects([land!, sea])[0]?.point
      if (hit) {
        let nearest = ray.ray.origin.distanceTo(hit)
        target = [bounds(hit.x), bounds(hit.z)]
        const point = new T.Vector3()
        for (const [x, z, box] of proxies.values()) {
          if (ray.ray.intersectBox(box, point)) {
            const d = point.distanceTo(ray.ray.origin)
            if (d < nearest) {
              target = [x, z]
              nearest = d
            }
          }
        }
        for (const b of Object.values(world!.buildings)) {
          const y = Math.max(0, height(b.x, b.z)),
            h =
              { bridge: 0.18, path: 0.09, farm: 0.38, hall: 2.3 }[b.kind] ||
              1.28
          const box = new T.Box3(
            new T.Vector3(b.x - 0.43, y, b.z - 0.43),
            new T.Vector3(b.x + 0.43, y + h, b.z + 0.43),
          )
          if (ray.ray.intersectBox(box, point)) {
            const d = point.distanceTo(ray.ray.origin)
            if (d < nearest) {
              target = [b.x, b.z]
              nearest = d
            }
          }
        }
        path =
          Math.hypot(pos.x - target[0], pos.z - target[1]) > 2.1 ? target : null
        manual = true
        dir = Math.atan2(pos.x - target[0], pos.z - target[1])
        change()
      }
    }
    drag = null
  })
  listeners.on(canvas, 'pointercancel', () => (drag = null))
  listeners.on(
    canvas,
    'wheel',
    (e) => {
      dist = clamp(dist + 0.004 * (e as WheelEvent).deltaY, 3.2, 13)
    },
    { passive: true },
  )
  const moveKey = (e: Pick<KeyboardEvent, 'code' | 'repeat'>) => {
    const action = keymap.actionForCode(e.code)
    if (!action) return
    if (action === 'jump' && !e.repeat && lift <= 0) vy = 4.3
    keys[action] = true
  }
  listeners.on(window, 'keyup', (e) => {
    const code = (e as KeyboardEvent).code
    const action = keymap.actionForCode(code)
    if (action) delete keys[action]
    else delete keys[code]
  })
  const stop = () => {
    keys = {}
    path = null
    stick.x = stick.z = 0
  }
  listeners.on(window, 'blur', stop)
  function walk(dt: number, t: number) {
    const held = (a: string) => +!!keys[a]
    let u = held('strafeRight') - held('strafeLeft') + stick.x,
      v = held('moveBack') - held('moveForward') + stick.z
    turn += dt * 1.9 * (held('turnLeft') - held('turnRight'))
    let dx = u * Math.cos(turn) + v * Math.sin(turn),
      dz = v * Math.cos(turn) - u * Math.sin(turn)
    if (u || v) {
      path = null
      manual = false
    }
    if (path) {
      dx = path[0] - pos.x
      dz = path[1] - pos.z
      if (Math.hypot(dx, dz) < 1.06) {
        dx = dz = 0
        path = null
      }
    }
    const r = Math.hypot(dx, dz)
    const wet = floor(pos.x, pos.z) < 0
    if (r > 0.01) {
      markShadowDirty()
      const speed = wet ? 1.5 : held('run') ? 5.1 : 2.86
      pos.x = clamp(pos.x + (dx / r) * speed * dt, -R + 0.1, R - 0.1)
      pos.z = clamp(pos.z + (dz / r) * speed * dt, -R + 0.1, R - 0.1)
      dir = Math.atan2(-dx, -dz)
      pace += dt * speed * 4
      if (!manual)
        target = [bounds(pos.x - Math.sin(dir)), bounds(pos.z - Math.cos(dir))]
    }
    vy -= 11 * dt
    lift = Math.max(0, lift + vy * dt)
    if (!lift) vy = 0
    pos.y =
      floor(pos.x, pos.z) +
      lift +
      (wet && !reducedMotion ? 0.04 * Math.sin(t * 5) : 0)
    hero.rotation.y = dir
    if (lift > 0) markShadowDirty()
    hero.userData.walk(reducedMotion ? 0 : pace, r > 0.01 ? 1 : 0)
    const [x, z] = target
    cursor.position.set(x, Math.max(0, height(x, z)) + 0.058, z)
    arrow.position.y =
      (world!.buildings[String(target)]
        ? 1.8
        : cleared.has(String(target))
          ? 0.22
          : [0.22, 2.33, 0.68, 0.86, 1.04, 1.94][at(x, z)[1]]) +
      (reducedMotion ? 0 : 0.06 * Math.sin(t * 3))
    arrow.rotation.y = reducedMotion ? 0 : t * 2.3
    const hdist = dist * Math.cos(tilt),
      lookY = pos.y + 0.77 + 0.035 * dist
    const cx = pos.x + Math.sin(turn) * hdist,
      cz = pos.z + Math.cos(turn) * hdist
    camera.position.set(
      cx,
      Math.max(lookY + dist * Math.sin(tilt), floor(cx, cz) + 0.59),
      cz,
    )
    camera.lookAt(pos.x, lookY, pos.z)
    sky.position.copy(camera.position)
    light.position.set(
      pos.x + sunOffset[0],
      pos.y + sunOffset[1],
      pos.z + sunOffset[2],
    )
    light.target.position.set(pos.x, pos.y, pos.z)
    clouds.rotation.y = reducedMotion ? 0 : t * 0.003
    clouds.position.set(pos.x, 0, pos.z)
    sparkles.position.x = reducedMotion ? 0 : 0.21 * Math.sin(t * 1.3)
  }
  function drawMap(canvas: HTMLCanvasElement, big = false) {
    const c = canvas.getContext('2d')!,
      s = canvas.width,
      unit = s / (big ? N : 38)
    c.fillStyle = '#288d99'
    c.fillRect(0, 0, s, s)
    c.save()
    c.translate(s / 2, s / 2)
    c.scale(unit, unit)
    if (!big) c.translate(-pos.x, -pos.z)
    c.imageSmoothingEnabled = false
    c.drawImage(topo!, -R - 0.5, -R - 0.5)
    for (const key of cleared) {
      const [x, z] = key.split(',').map(Number) as Vec2
      c.fillStyle = '#a4b766'
      c.fillRect(x - 0.5, z - 0.5, 1, 1)
    }
    for (const b of Object.values(world!.buildings)) {
      if (b.kind === 'hall') {
        c.strokeStyle = '#fff2b1'
        c.lineWidth = 0.27
        c.strokeRect(b.x - 4.5, b.z - 4.5, 9, 9)
      }
      c.fillStyle = b.kind === 'portal' ? '#4120d9' : '#963923'
      c.fillRect(b.x - 0.68, b.z - 0.68, 1.36, 1.36)
    }
    for (const key of Object.keys(world!.notes)) {
      const [x, z] = key.split(',').map(Number)
      c.fillStyle = '#fff6dd'
      c.fillRect(x - 0.5, z - 0.5, 1, 1)
    }
    if (home) {
      c.fillStyle = '#fa5021'
      c.beginPath()
      c.arc(home[0], home[1], big ? 2 : 1, 0, TAU)
      c.fill()
      c.strokeStyle = 'white'
      c.lineWidth = 0.28
      c.stroke()
    }
    for (const [key, o] of Object.entries(others)) {
      c.fillStyle = '#58f8ff'
      c.strokeStyle = '#17373c'
      c.lineWidth = big ? 0.45 : 0.28
      c.beginPath()
      c.arc(o.position.x, o.position.z, big ? 1.8 : 0.83, 0, TAU)
      c.fill()
      c.stroke()
      if (big) {
        const label = playerLabel(key, names[key]?.name)
        c.font = '600 3.1px system-ui, sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'bottom'
        c.lineWidth = 0.9
        c.strokeStyle = 'rgba(23,55,60,.9)'
        c.strokeText(label, o.position.x, o.position.z - 2.5)
        c.fillStyle = '#eaffff'
        c.fillText(label, o.position.x, o.position.z - 2.5)
      }
    }
    c.translate(pos.x, pos.z)
    c.rotate(-turn)
    c.scale(big ? 2.8 : 1, big ? 2.8 : 1)
    c.fillStyle = '#fff6cc'
    c.strokeStyle = '#17373c'
    c.lineWidth = 0.37
    c.beginPath()
    c.moveTo(0, -2.5)
    c.lineTo(1.5, 1.5)
    c.lineTo(0, 0.8)
    c.lineTo(-1.5, 1.5)
    c.closePath()
    c.fill()
    c.stroke()
    c.restore()
  }
  // Age samples by local receipt so clock skew between browsers cannot hide peers.
  function visiblePeers() {
    const now = Date.now(),
      out: [string, number, number, number][] = []
    for (const [key, [stamp, id, a, b, yaw]] of Object.entries(peers)) {
      if (key === pk || worldId !== id) continue
      // Presence book stamps may be "seq:idPrefix" (or a bare numeric stamp).
      const rawWhen = typeof stamp === 'string' ? stamp.split(':')[0] : stamp
      const when = Number(rawWhen)
      let seen = peerSeen.get(key)
      if (!seen || seen.when !== when) {
        seen = { when, at: now }
        peerSeen.set(key, seen)
      }
      if (now - seen.at > 15000) continue
      out.push([key, a / 100, b / 100, yaw])
    }
    for (const key of peerSeen.keys())
      if (!Object.hasOwn(peers, key)) peerSeen.delete(key)
    return out
  }
  function displayPeers(dt: number, t: number) {
    const active = new Set<string>()
    let moved = false
    for (const [key, x, z, yaw] of visiblePeers()) {
      active.add(key)
      if (!others[key]) {
        const m = traveller(true)
        m.userData.tag = nameTag()
        m.add(m.userData.tag)
        scene.add(m)
        trackActor(m)
        others[key] = m
        m.position.set(x, 0, z)
        moved = true
      }
      const m = others[key],
        d = Math.hypot(x - m.position.x, z - m.position.z),
        nextYaw = (yaw * Math.PI) / 180
      const tag = m.userData.tag as NameTag
      tag.userData.setLabel(playerLabel(key, names[key]?.name))
      peerTarget.set(x, floor(x, z), z)
      m.position.lerp(peerTarget, Math.min(1, dt * 4))
      if (Math.abs(m.rotation.y - nextYaw) > 0.001) moved = true
      m.rotation.y = nextYaw
      m.userData.walk(
        reducedMotion ? 0 : t * 12,
        reducedMotion ? 0 : Math.min(d * 2, 1),
      )
      if (d > 0.002 || m.userData.walking) moved = true
      m.userData.walking = d > 0.002
    }
    for (const key of Object.keys(others))
      if (!active.has(key)) {
        const m = others[key]
        scene.remove(m)
        releaseActor(m)
        delete others[key]
        moved = true
      }
    if (moved) markShadowDirty()
    return moved
  }
  function cullChunks() {
    camera.updateMatrixWorld()
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(projScreen)
    let visible = 0,
      culled = 0
    for (const [id, chunk] of chunkRenderer.chunks) {
      const state = chunkStates.get(id)
      if (!state) continue
      const b = chunkBounds(state.cx, state.cz)
      chunkMin.set(b.minX - 0.5, -1.5, b.minZ - 0.5)
      chunkMax.set(b.maxX + 0.5, 13, b.maxZ + 0.5)
      chunkBox.set(chunkMin, chunkMax)
      const inside = frustum.intersectsBox(chunkBox)
      chunk.group.visible = inside
      if (inside) visible++
      else culled++
    }
    frameCulling.visible = visible
    frameCulling.culled = culled
  }
  function onContextLost(e: Event) {
    e.preventDefault()
    contextLosses++
    contextLost = true
    if (started) {
      wasStarted = true
      renderer.setAnimationLoop(null)
    }
  }
  function onContextRestored() {
    contextRestores++
    contextLost = false
    realmEpoch++
    chunkTokens++
    for (const req of pendingChunkRequests.values())
      if (req?.task) scheduler.cancel(req.task)
    pendingChunkRequests.clear()
    chunkStates.clear()
    chunkProxyKeys.clear()
    proxies.clear()
    chunkRenderer.disposeAll()
    if (grid) buildTerrain()
    refreshChunkWindow(true, 'realm')
    renderer.shadowMap.needsUpdate = true
    shadowDirty = true
    resize()
    flushChunkWork()
    if (wasStarted || started) {
      started = true
      wasStarted = false
      renderer.setAnimationLoop(draw)
    }
  }
  listeners.on(canvas, 'webglcontextlost', onContextLost, false)
  listeners.on(canvas, 'webglcontextrestored', onContextRestored, false)
  let last = 0,
    mapTime = 0,
    frame = 0
  function draw(time: number) {
    if (contextLost) return
    const busy =
      scheduler.busy ||
      pendingChunkRequests.size > 0 ||
      shadowDirty
    const active =
      Object.keys(keys).length > 0 ||
      !!path ||
      !!drag ||
      !!lift ||
      !!stick.x ||
      !!stick.z
    if (time - frame < 30 && !active && !busy) return
    const previous = last
    const frameMs = previous ? time - previous : 0
    const dt = previous ? Math.min(0.095, frameMs / 1000) : 0
    frame = time
    last = time
    walk(dt, time / 1000)
    if (
      Math.hypot(pos.x - lastChunkRefresh[0], pos.z - lastChunkRefresh[1]) > 1
    )
      refreshChunkWindow()
    flushChunkWork()
    displayPeers(dt, time / 1000)
    if (time - mapTime > 105) {
      drawMap($('mini')!)
      const big = $('big')
      if (big && big.getBoundingClientRect().width) drawMap(big, true)
      change()
      mapTime = time
    }
    cullChunks()
    if (shadowDirty) {
      renderer.shadowMap.needsUpdate = true
      shadowDirty = false
      shadowRefreshes++
    }
    renderer.render(scene, camera)
    if (previous && frameMs > 0 && frameMs < 250 && (active || busy)) {
      frameStats.add(frameMs)
      const result = quality.record(frameMs, time)
      if (result) applyQualityLevel(result)
    }
  }
  function renderStats() {
    return {
      frame: frameStats.summary(),
      quality: {
        level: quality.level,
        name: quality.config.name,
        config: { ...quality.config },
        manual: quality.manual,
        budgetMs: quality.budgetMs,
        windowCount: quality.windowCount,
        lastWindowAvg: quality.lastWindowAvg,
        lastChangeReason: quality.lastChangeReason,
      },
      chunks: chunkRenderer.stats,
      chunkStates: chunkStates.size,
      pendingChunkRequests: pendingChunkRequests.size,
      counters: { ...statsCounters },
      culling: { ...frameCulling },
      shadows: {
        refreshes: shadowRefreshes,
        dirty: shadowDirty,
        nearbyOnly: true,
      },
      allocations: {
        frameBudgetUsed: frameBudget.used,
        frameBudgetMax: frameBudget.maxUnits,
        rejectedUnits: frameBudget.rejected,
      },
      resources: {
        terrainTracked: realmResources.size,
        actorTracked: actorResources.size,
        disposedTerrain: realmResources.disposed,
        disposedActors: actorResources.disposed,
        chunkDisposed: chunkRenderer.disposedMeshes,
        chunkCreated: chunkRenderer.createdMeshes,
      },
      context: {
        lost: contextLosses,
        restored: contextRestores,
        active: contextLost,
      },
      scheduler: {
        runs: scheduler.runs,
        steps: scheduler.steps,
        busy: scheduler.busy,
      },
      reducedMotion,
      keys: keymap.toJSON().bindings,
    }
  }
  return {
    set,
    start: () => {
      if (disposed) return
      started = true
      renderer.setAnimationLoop(draw)
    },
    moveKey,
    stop,
    stick,
    drawMap,
    info: () => ({
      target,
      resource: cleared.has(String(target)) ? 0 : at(...target)[1],
      height: height(...target),
      pos: [pos.x, pos.z],
      dir: Math.round((dir * 180) / Math.PI),
      yaw: Math.round((360 - (T.MathUtils.radToDeg(turn) % 360)) % 360),
      peers: Object.keys(others),
      travelers: visiblePeers().map(([key, x, z]) => [key, x, z]),
      distance: Math.hypot(pos.x - target[0], pos.z - target[1]),
    }),
    goToPeer(key) {
      const peer = visiblePeers().find(([k]) => k === key)
      if (!peer) return false
      target = [bounds(Math.round(peer[1])), bounds(Math.round(peer[2]))]
      manual = true
      path = target
      change()
      return true
    },
    go(x, z) {
      target = [bounds(x), bounds(z)]
      manual = true
      path = target
      change()
    },
    zoom(step) {
      dist = clamp(dist + step, 3.2, 13)
    },
    goHome() {
      if (home) {
        markShadowDirty()
        pos.set(home[0], 0, home[1])
        stop()
        target = [home[0], bounds(home[1] - 1)]
      }
      return !!home
    },
    stats: renderStats,
    getQuality: () => ({
      level: quality.level,
      name: quality.config.name,
      config: { ...quality.config },
      manual: quality.manual,
    }),
    setQuality: (value) => {
      const result = quality.setManual(value, performance.now())
      applyQualityLevel(result)
      return renderStats().quality
    },
    setKeymap: (next) => {
      if (next instanceof Keymap) keymap = next
      else if (next && typeof next === 'object') {
        const candidate = next as {
          bindings?: KeymapJSON['bindings']
          toJSON?: () => KeymapJSON
        }
        keymap = Keymap.fromJSON(
          candidate.bindings
            ? next
            : candidate.toJSON
              ? candidate.toJSON()
              : { bindings: next as Record<string, readonly string[]> },
        )
      }
      keys = {}
      return keymap.toJSON()
    },
    getKeymap: () => keymap.toJSON(),
    setReducedMotion: (value) => {
      reducedMotion = !!value
      return reducedMotion
    },
    setSun: (offset) => {
      if (Array.isArray(offset) && offset.length === 3 && offset.every(Number.isFinite))
        sunOffset = [offset[0], offset[1], offset[2]]
      else if (!Array.isArray(offset) && offset) {
        const point = offset as { x: number; y: number; z: number }
        if ([point.x, point.y, point.z].every(Number.isFinite))
          sunOffset = [point.x, point.y, point.z]
      }
      markShadowDirty()
      return [sunOffset[0], sunOffset[1], sunOffset[2]]
    },
    getSun: () => [sunOffset[0], sunOffset[1], sunOffset[2]],
    dispose: () => {
      if (disposed) return
      disposed = true
      renderer.setAnimationLoop(null)
      listeners.dispose()
      scheduler.clear()
      disposeRealmGraphics()
      realmResources.disposeAll()
      light.shadow.map?.dispose()
      light.shadow.map = null
      sky.geometry.dispose()
      disposeMaterial(sky.material)
      sea.geometry.dispose()
      disposeMaterial(sea.material)
      mark.geometry.dispose()
      disposeMaterial(mark.material)
      arrow.geometry.dispose()
      disposeMaterial(arrow.material)
      hero.traverse((o) => disposeMaterial(materialOf(o)))
      scene.traverse((o) => {
        const mesh = o as T.InstancedMesh
        if (mesh.isInstancedMesh) mesh.dispose()
      })
      renderer.dispose()
    },
  }
}
