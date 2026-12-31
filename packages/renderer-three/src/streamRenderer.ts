// Infinite streamed terrain renderer for World Storage v1 chunks.
import {sunlight,type LightPreset} from './render/lighting.ts'
import {StrataCrowd,strataTraveller} from './render/crowd.ts'
import {SurfaceQueue,type Detail} from './render/surfaceQueue.ts'
import {reconcileEntities,entityResource} from './render/strataEntities.ts'
import {
  LandmarkQueries,
  MAX_SITE_MARKERS,
  MAX_WILDLIFE_TOTAL,
  SITE_RENDER_RADIUS,
  mergeWildlife,
  planSites,
  siteVisual,
  type SiteDescriptorLike,
  type WildlifeDescriptorLike,
} from './render/landmarks.ts'
import {
  LandmarkModelStore,
  animateWildlifeGroup,
  buildSiteMarker,
  buildWildlifeGroup,
} from './streamLandmarks.ts'
import {
  validateSweptSegment,
  positionToTile,
  findNavPath,
  type CollisionQuery,
  type NavQuery,
} from '../../motion/src/index.ts'
import {maskCover,buildSurface,surfaceAt,withHalo,validateSurface} from './terrain/index.ts'
import {retainStrataModels,strataBuilding,catalogDigest} from './procedural/index.ts'
import type {RenderStream} from './types.ts'
import * as T from 'three'
import { geometries, materials, traveller } from './art.ts'
import { nameTag, playerLabel, type NameTag } from './nameTag.ts'
import { buildingModel, streamModel } from './streamModels.ts'
import {
  buildStreamedChunkGroup,
  type StreamChunkData,
  type StreamEntity,
} from './streamWorld.ts'
import type {
  KeymapInput,
  QualityState,
  RenderStats,
  SceneInfo,
  SceneView,
  SunInput,
  SunOffset,
  WorldEngine,
  WorldRenderer,
} from './types.ts'
import {
  Keymap,
  prefersReducedMotion,
  type KeymapJSON,
} from './render/accessibility.ts'
import { ListenerRegistry } from './render/lifecycle.ts'
import { QualityGovernor } from './render/quality.ts'
import { FrameStats } from './render/stats.ts'

export const CHUNK_SIZE = 32
export const STREAM_LOAD_RADIUS = 2
export const STREAM_KEEP_RADIUS = 3

const TAU = Math.PI * 2
const NO_WATER = -2147483648
const MAX_CONCURRENT_LOADS = 4
const RETRY_MS = 5000
const MAP_COLORS = [
  '#2d9fc4',
  '#e4d39a',
  '#8fbd5a',
  '#9a7b54',
  '#8b918d',
  '#f1f3ee',
  '#6c8c5a',
]
const clamp = (n: number, a: number, b: number): number =>
  Math.max(a, Math.min(b, n))
const sharedGeometries = new Set<T.BufferGeometry>(
  Object.values(geometries) as T.BufferGeometry[],
)
for (let template = 1; template <= 9; template++) {
  const model = streamModel(template)
  if (model) sharedGeometries.add(model)
}
const sharedMaterials = new Set<T.Material>(
  Object.values(materials) as T.Material[],
)
const disposeMaterial = (material: T.Material | T.Material[] | undefined): void => {
  if (Array.isArray(material)) return material.forEach((m) => disposeMaterial(m))
  if (!material) return
  const map = (material as T.SpriteMaterial).map
  if (map) map.dispose()
  material.dispose()
}

export type Tile2 = [number, number]

/**
 * Next click-to-walk displacement toward a tile-center route. Clamps each step
 * to the waypoint so the traveler lands on the center instead of cutting across
 * a blocked corner tile; the final goal may stop within `stopRadius`.
 */
export function followRouteStep(
  pos: { x: number; z: number },
  route: Tile2[],
  goal: Tile2,
  maxStep: number,
  stopRadius = 0.85,
): { dx: number; dz: number; stop: boolean } {
  while (route.length && Math.hypot(pos.x - route[0]![0], pos.z - route[0]![1]) < 0.02)
    route.shift()
  const wp = route[0] ?? goal
  const dx = wp[0] - pos.x
  const dz = wp[1] - pos.z
  const dist = Math.hypot(dx, dz)
  if (!route.length && dist < stopRadius) return { dx: 0, dz: 0, stop: true }
  if (dist <= maxStep || dist === 0) return { dx, dz, stop: false }
  return { dx: (dx / dist) * maxStep, dz: (dz / dist) * maxStep, stop: false }
}

/** Chunk containing a world tile (floor division by 32). */
export function tileToChunk(tileX: number, tileZ: number): Tile2 {
  return [
    Math.floor(tileX / CHUNK_SIZE),
    Math.floor(tileZ / CHUNK_SIZE),
  ]
}

/** Tile offset inside its chunk, in `0 .. size - 1` (negative tiles wrap). */
export function chunkLocal(tile: number, size = CHUNK_SIZE): number {
  return ((Math.floor(tile) % size) + size) % size
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`
}

/** Chunk coordinates in a square window, nearest first. */
export function chunkWindow(cx: number, cz: number, radius: number): Tile2[] {
  const r = Math.max(0, Math.floor(radius))
  const out: Tile2[] = []
  for (let dz = -r; dz <= r; dz++)
    for (let dx = -r; dx <= r; dx++) out.push([cx + dx, cz + dz])
  out.sort(
    (a, b) =>
      (a[0] - cx) ** 2 + (a[1] - cz) ** 2 -
        ((b[0] - cx) ** 2 + (b[1] - cz) ** 2) ||
      a[1] - b[1] ||
      a[0] - b[0],
  )
  return out
}

/** Terrain height in world units from loaded chunk halo heights (missing -> 0). */
export function sampleHeightAt(
  chunks: ReadonlyMap<string, StreamChunkData>,
  x: number,
  z: number,
): number {
  const tx = Math.floor(x)
  const tz = Math.floor(z)
  const cx = Math.floor(tx / CHUNK_SIZE)
  const cz = Math.floor(tz / CHUNK_SIZE)
  const chunk = chunks.get(chunkKey(cx, cz))
  if (!chunk) return 0
  const size = chunk.size
  const lx = chunkLocal(tx, size)
  const lz = chunkLocal(tz, size)
  const raw = chunk.heights[lz * (size + 1) + lx]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw / 8 : 0
}

export function createStreamRenderer(
  canvas: HTMLCanvasElement,
  engine: WorldEngine,
  change: () => void,
  stream: RenderStream,
): WorldRenderer {
  let strata=false
  const queue=new SurfaceQueue()
  const releaseModels=retainStrataModels()
  const context={lost:0,restored:0,active:false}
  const metrics={requests:0,droppedChunks:0,entityChanges:0,frames:0,staleLoads:0}
  let blocked=new Set<string>()
  let designs:SceneView['game']['designs']={}
  const entityIndexCache=new WeakMap<StreamChunkData,Map<string,StreamEntity>>()
  const extraCache=new Map<string,StreamEntity[]>()
  const details=new Map<string,Detail>()
  const crowd=new StrataCrowd()
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(48, 1, 0.055, 400)
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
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

  scene.background = new T.Color(0x8ed8f3)
  let lighting:LightPreset='Day'
  const skyTint={value:new T.Vector3(1,1,1)}
  const sky = new T.Mesh(
    new T.SphereGeometry(190, 32, 16),
    new T.ShaderMaterial({
      uniforms:{skyTint},
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `
        uniform vec3 skyTint;
        varying vec3 v;
        float puff(vec2 p, vec2 offset, float radius) {
          vec2 q = abs(p - offset);
          return max(max(q.x, q.y), dot(q, vec2(.707))) - radius;
        }
        void main() {
          vec3 d = normalize(v);
          vec3 horizon = vec3(.902, .914, .851);
          vec3 sky = mix(vec3(.42, .794, .935), vec3(.125, .48, .78), smoothstep(.11, .65, d.y));
          float sun = max(0., dot(d, normalize(vec3(-.73, .155, -1.))));
          sky += vec3(.49, .12, .01) * pow(sun, 24.);
          sky = mix(sky, vec3(1., .99, .84), smoothstep(.9985, .9988, sun));

          // One bank per angular sector. Keep the silhouettes clear of sector edges.
          if (d.y > 0. && d.y < .36) {
            float sector = atan(d.x, d.z) * (12. / 6.2831853) + 6.;
            float seed = fract(floor(sector) * .618);
            vec2 p = vec2(fract(sector) - .5, d.y - .047 - .145 * seed);
            p.x *= .46 + .55 * seed;
            p.y *= 1.4;
            float edge = min(puff(p, vec2(-.097, .0), .065),
                         min(puff(p, vec2(-.02, .025), .094),
                         min(puff(p, vec2(.066, .005), .069),
                             puff(p, vec2(.138, -.008), .043))));
            edge = max(edge, -.025 - p.y);
            vec3 cloud = mix(vec3(.88, .916, .937), vec3(1., .99, .927), smoothstep(-.01, .036, p.y));
            sky = mix(sky, cloud, .84 * (1. - smoothstep(-.002, .002, edge)));
          }
          gl_FragColor = vec4(skyTint*mix(horizon, sky, smoothstep(0., .13, d.y)), 1.);
        }`,
    }),
  )
  sky.frustumCulled = false
  sky.renderOrder = 10
  scene.add(sky)
  scene.fog = new T.FogExp2(0xe6e9d9, 0.014)
  const light = new T.DirectionalLight(0xffedc2, 2.15)
  light.castShadow = true
  light.shadow.mapSize.set(quality.config.shadowSize, quality.config.shadowSize)
  Object.assign(light.shadow.camera, {
    left: -18,
    right: 18,
    top: 18,
    bottom: -18,
    near: 0.2,
    far: 90,
  })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.bias = -0.00045
  light.shadow.normalBias = 0.021
  light.shadow.radius = 2
  const fill=new T.HemisphereLight(0xfffaff,0xc4d7db,1.67)
  scene.add(light,light.target,fill)
  function setLighting(value:LightPreset){
    if(!Object.hasOwn(sunlight,value))return
    lighting=value
    const [haze,tint,power,ambient]=sunlight[value]
    scene.fog?.color.setHex(haze)
    light.color.setHex(tint)
    light.intensity=power
    fill.intensity=ambient
    const color=new T.Color(haze).convertLinearToSRGB()
    skyTint.value.set(color.r/.902,color.g/.914,color.b/.851)
    sunOffset=[value==='Dusk'?10:-10,value==='Day'?18:7,8]
  }
  const sea = new T.Mesh(
    new T.PlaneGeometry(1200, 1200),
    new T.MeshStandardMaterial({
      color: 0x159ba9,
      roughness: 0.53,
      flatShading: true,
    }),
  )
  // Shade the existing plane in world space so ripples stay put as the plane
  // follows the player. Keep the standard lighting, shadows and fog passes.
  const tide = { value: 0 }
  sea.material.onBeforeCompile = (shader) => {
    shader.uniforms.tide = tide
    shader.fragmentShader = 'uniform float tide;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
        vec3 toSea = -vViewPosition * mat3(viewMatrix);
        vec2 p = cameraPosition.xz + toSea.xz;
        float wave = sin(3.4 * p.y + .92 * p.x + tide + sin(p.x * 1.65 + .47 * tide));
        float swell = sin(1.73 * p.y - .65 * p.x - .66 * tide);
        float ripple = sin(p.y * 9.7 + p.x * 2.13 + tide * 1.28 + wave);
        float nearSea = 1. - smoothstep(22., 64., length(toSea));
        float crest = smoothstep(2.45, 2.79, wave + swell + ripple);
        float glint = pow(max(0., dot(normalize(toSea.xz + vec2(.0001)), normalize(vec2(-.73, -1.)))), 24.);
        diffuseColor.rgb += vec3(.025, .12, .074) * (.5 + .5 * swell);
        diffuseColor.rgb *= 1. + nearSea * (.065 * wave + .04 * ripple);
        diffuseColor.rgb += nearSea * crest * (vec3(.32, .47, .46) + glint * vec3(.85, .62, .17));`,
    )
  }
  sea.rotation.x = -Math.PI / 2
  sea.receiveShadow = true
  scene.add(sea)

  const original=traveller()
  const sculpted=strataTraveller()
  let hero=original
  scene.add(crowd.group)
  const heroTag = nameTag()
  hero.add(heroTag)
  scene.add(hero)
  const chunkRoot = new T.Group()
  chunkRoot.name = 'stream-chunks'
  scene.add(chunkRoot)
  const buildingGroup = new T.Group()
  buildingGroup.name = 'stream-buildings'
  scene.add(buildingGroup)
  const siteGroup = new T.Group()
  siteGroup.name = 'stream-sites'
  scene.add(siteGroup)
  const landmarks = new LandmarkQueries(engine)
  const landmarkStore = new LandmarkModelStore()
  const siteMeshes = new Map<string, T.Mesh>()
  let activeSites: SiteDescriptorLike[] = []
  let siteKey = ''
  let siteStyle = ''

  const pos = new T.Vector3()
  const stick = { x: 0, z: 0 }
  const chunkData = new Map<string, StreamChunkData>()
  const chunkGroups = new Map<string, T.Group>()

  function extraEntities(chunk: StreamChunkData): StreamEntity[] {
    const key=chunkKey(chunk.cx,chunk.cz)
    const cached=extraCache.get(key)
    if(cached)return cached
    let out:StreamEntity[]=[]
    try{
      const response=engine('resources',{cx:chunk.cx,cz:chunk.cz}) as {
        resources?: Array<{id:string;template:number;x:number;z:number}>
      }
      if(response&&Array.isArray(response.resources)){
        const n=chunk.size
        for(const r of response.resources){
          const lx=((r.x%n)+n)%n
          const lz=((r.z%n)+n)%n
          const y=chunk.heights[lz*(n+1)+lx]??0
          out.push({id:r.id,template:r.template,x:r.x*8,y,z:r.z*8,rot:0,scale:1024})
        }
      }
    }catch{out=[]}
    extraCache.set(key,out)
    return out
  }
  function wildlifeFor(chunk: StreamChunkData): WildlifeDescriptorLike[] {
    try {
      return landmarks.wildlifeInChunk(chunk.cx, chunk.cz)
    } catch {
      return []
    }
  }
  function visibleWildlife(): WildlifeDescriptorLike[] {
    const lists: WildlifeDescriptorLike[][] = []
    for (const chunk of chunkData.values()) lists.push(wildlifeFor(chunk))
    return mergeWildlife(lists, MAX_WILDLIFE_TOTAL)
  }
  function clearSiteMarkers(): void {
    siteMeshes.clear()
    siteGroup.clear()
    activeSites = []
    siteKey = ''
    siteStyle = ''
  }
  function updateSites(force = false): void {
    const pcx = Math.floor(pos.x / CHUNK_SIZE)
    const pcz = Math.floor(pos.z / CHUNK_SIZE)
    const key = chunkKey(pcx, pcz)
    const style = strata ? 'strata' : 'original'
    if (!force && key === siteKey && style === siteStyle) return
    siteKey = key
    siteStyle = style
    let raw: SiteDescriptorLike[] = []
    try {
      raw = landmarks.sitesNear(
        pcx * CHUNK_SIZE + CHUNK_SIZE / 2,
        pcz * CHUNK_SIZE + CHUNK_SIZE / 2,
        SITE_RENDER_RADIUS,
      )
    } catch {
      raw = []
    }
    const planned = planSites(raw, pos.x, pos.z, MAX_SITE_MARKERS)
    activeSites = planned
    const live = new Set<string>()
    for (const site of planned) {
      live.add(site.id)
      const signature = `${style}:${site.template_id}:${site.template}:${site.x},${site.y},${site.z}:${site.footprint_radius ?? 2}`
      const existing = siteMeshes.get(site.id)
      if (existing && existing.userData.signature === signature) continue
      if (existing) {
        siteGroup.remove(existing)
        siteMeshes.delete(site.id)
      }
      const mesh = buildSiteMarker(site, landmarkStore, style, 0)
      mesh.userData.signature = signature
      siteGroup.add(mesh)
      siteMeshes.set(site.id, mesh)
    }
    for (const [id, mesh] of siteMeshes) {
      if (live.has(id)) continue
      siteGroup.remove(mesh)
      siteMeshes.delete(id)
    }
  }
  function entityIndex(chunk: StreamChunkData): Map<string, StreamEntity> {
    let index=entityIndexCache.get(chunk)
    if(index)return index
    index=new Map()
    for(const e of extraEntities(chunk)){
      index.set(e.x/8+','+e.z/8,e)
    }
    for(const e of chunk.entities){
      if(e.x%8!==0||e.z%8!==0)continue
      index.set(e.x/8+','+e.z/8,e)
    }
    entityIndexCache.set(chunk,index)
    return index
  }
  function entityAt(x:number,z:number): StreamEntity|undefined {
    const chunk=chunkData.get(chunkKey(...tileToChunk(x,z)))
    return chunk?entityIndex(chunk).get(x+','+z):undefined
  }
  function resourceAt(x:number,z:number): number {
    const e=entityAt(x,z)
    return e?entityResource(e.template):0
  }
  function unblockedResourceAt(x:number,z:number): number {
    return blocked.has(x+','+z)?0:resourceAt(x,z)
  }
  const SOLID_BUILDINGS=new Set(['hut','hall','mill','tent','fence','chest','workbench','furnace','campfire'])
  function tileHeightEighth(x:number,z:number): number|null {
    const chunk=chunkData.get(chunkKey(...tileToChunk(x,z)))
    if(!chunk)return null
    const lx=chunkLocal(x,chunk.size),lz=chunkLocal(z,chunk.size)
    const h=chunk.heights[lz*(chunk.size+1)+lx]
    return typeof h==='number'?h:null
  }
  function solidBuildingAt(x:number,z:number): boolean {
    const b=realm?.buildings?.[`${x},${z}`]
    return !!b&&SOLID_BUILDINGS.has(String(b.kind))
  }
  function tileBlockedForMove(x:number,z:number): boolean {
    if(!chunkData.has(chunkKey(...tileToChunk(x,z))))return true
    if(solidBuildingAt(x,z))return true
    return unblockedResourceAt(x,z)>0
  }
  function stepTo(nx:number,nz:number): boolean {
    const from={x:Math.round(pos.x*100),z:Math.round(pos.z*100)}
    const to={x:Math.round(nx*100),z:Math.round(nz*100)}
    if(from.x===to.x&&from.z===to.z)return true
    const start=positionToTile(from)
    const query:CollisionQuery={
      heightAt:(x,z)=>tileHeightEighth(x,z)??0,
      isBlocked:(t)=>(t.x===start.x&&t.z===start.z)?false:tileBlockedForMove(t.x,t.z),
    }
    try{
      const res=validateSweptSegment(query,from,to)
      pos.x=res.end.x/100
      pos.z=res.end.z/100
      return true
    }catch{return false}
  }
  function setDestination(next:Tile2,walkThreshold=2.1): void {
    target=next
    manual=true
    dir=Math.atan2(pos.x-target[0],pos.z-target[1])
    route=[]
    path=null
    if(Math.hypot(pos.x-target[0],pos.z-target[1])<=walkThreshold)return
    const start=positionToTile({x:Math.round(pos.x*100),z:Math.round(pos.z*100)})
    const goal={x:target[0],z:target[1]}
    const nav:NavQuery={
      cellState:(x,z)=>{
        if(!chunkData.has(chunkKey(...tileToChunk(x,z))))return 'unloaded'
        if(x===goal.x&&z===goal.z)return 'walkable'
        return tileBlockedForMove(x,z)?'blocked':'walkable'
      },
    }
    const found=findNavPath(nav,start,goal)
    if(!found.ok){
      if(found.error==='UNLOADED_CHUNK'){path=target;route=[]}
      return
    }
    route=found.path.slice(1).map(t=>[t.x,t.z] as Tile2)
    path=target
  }
  const inFlight = new Map<string, object>()
  const failedAt = new Map<string, number>()
  const others: Record<string, T.Group> = {}
  const peerSeen = new Map<string, { when: number; at: number; peer: Peer }>()

  let realm: SceneView['game']['realms'][string] | undefined
  let realmId: string | undefined
  let realmSeed: unknown
  let pk: string | undefined
  let hasSet = false
  let visitors: SceneView['visitors'] = {}
  let names: SceneView['game']['players'] = {}
  let cleared = new Set<string>()
  let home: Readonly<Tile2> = [0, 8]
  const placed=new Map<string,T.Mesh>()
  const buildingModels = new Map<string, T.BufferGeometry>()
  let buildingMat: T.MeshStandardMaterial | null = null

  let turn = 0.42
  let tilt = 0.205
  let dist = 6.2
  let keys: Record<string, boolean> = {}
  let keymap = new Keymap()
  let path: Tile2 | null = null
  let route: Tile2[] = []
  let dir = 0
  let target: Tile2 = [0, 7]
  let manual = false
  let pace = 0
  let lift = 0
  let vy = 0
  let sunOffset: SunOffset = [-10, 18, 8]
  let lastCcx = NaN
  let lastCcz = NaN
  let lastRefreshCheck = 0
  let lastMapChange = 0
  let last = 0
  let buildingHeightsDirty = false
  let disposed = false


  const floorAt = (x: number, z: number): number =>
    sampleHeightAt(chunkData, x, z)
  function visualAt(x:number,z:number){
    const chunk=chunkData.get(chunkKey(...tileToChunk(x,z)))
    return strata&&chunk?surfaceAt(chunk,x,z):floorAt(x,z)
  }
  function enqueue(key:string,data:StreamChunkData,lod:Detail){
    details.set(key,lod)
    queue.put(key,{chunk:data,lod,strata,apply(surface){
      const wildlife=wildlifeFor(data)
      const group=strata?buildSurface(data,lod,surface,tide):buildStreamedChunkGroup(data,blocked,extraEntities(data))
      if(strata){
        const instances=new T.Group()
        instances.name='anchors'
        metrics.entityChanges+=reconcileEntities(instances,data,lod,blocked,extraEntities(data))
        group.add(instances)
        const wild=buildWildlifeGroup(data,blocked,wildlife,'strata',landmarkStore,lod)
        if(wild.children.length)group.add(wild)
        maskCover(group,blocked,resourceAt)
      }else{
        const wild=buildWildlifeGroup(data,blocked,wildlife,'original',landmarkStore,0)
        if(wild.children.length)group.add(wild)
      }
      const previous=chunkGroups.get(key)
      if(previous){chunkRoot.remove(previous);disposeObject(previous)}
      chunkGroups.set(key,group)
      chunkRoot.add(group)
      buildingHeightsDirty=true
    }})
  }
  function detail(data:StreamChunkData):Detail{
    if(!strata)return 0
    const d=Math.max(Math.abs(data.cx-Math.floor(pos.x/32)),Math.abs(data.cz-Math.floor(pos.z/32)))
    return d>2||d>=2&&quality.level>=3?2:d>1||quality.level===5&&d>0?1:0
  }
  function updateDetail(force=false){
    for(const [key,data] of chunkData){
      const lod=detail(data)
      if(force||details.get(key)!==lod)enqueue(key,data,lod)
    }
  }
  function install(data:StreamChunkData){
    validateSurface(data)
    if(data.size!==CHUNK_SIZE)throw RangeError('Unexpected chunk size')
    const {cx,cz}=data
    chunkData.set(chunkKey(cx,cz),data)
    for(const x of [cx,cx-1])for(const z of [cz,cz-1]){
      const key=chunkKey(x,z)
      const prior=chunkData.get(key)
      if(!prior)continue
      const next=withHalo(prior,chunkData)
      if(prior!==next||prior===data){
        chunkData.set(key,next)
        enqueue(key,next,detail(next))
      }
    }
  }
  const unsubscribe=stream.subscribe?.((data)=>{
    const key=chunkKey(data.cx,data.cz)
    if(disposed||(!chunkData.has(key)&&!inFlight.has(key)))return
    try{install(data);inFlight.delete(key);failedAt.delete(key)}
    catch{failedAt.set(key,Date.now())}
  })
  listeners.on(canvas,'webglcontextlost',event=>{
    event.preventDefault()
    context.active=true;context.lost++;last=0;change()
  })
  listeners.on(canvas,'webglcontextrestored',()=>{
    context.active=false;context.restored++;last=0
    resize();updateDetail(true)
  })

  function replaceWildlife(group: T.Group, data: StreamChunkData, lod: Detail): void {
    const previous = group.children.find((c) => c.userData.wildlife !== undefined)
    if (previous) {
      group.remove(previous)
      disposeObject(previous)
    }
    const wild = buildWildlifeGroup(
      data,
      blocked,
      wildlifeFor(data),
      strata ? 'strata' : 'original',
      landmarkStore,
      strata ? lod : 0,
    )
    if (wild.children.length) group.add(wild)
  }

  function disposeObject(group: T.Object3D): void {
    group.traverse((o) => {
      const mesh = o as T.Mesh
      const instanced = o as T.InstancedMesh
      if (instanced.isInstancedMesh) instanced.dispose()
      const geometry = mesh.geometry
      if (geometry && !geometry.userData.shared && !sharedGeometries.has(geometry)) geometry.dispose()
      const material = mesh.material
      if (Array.isArray(material)) {
        material.forEach((m) => {
          if (!sharedMaterials.has(m)) m.dispose()
        })
      } else if (material && !sharedMaterials.has(material))
        material.dispose()
    })
  }

  function disposeActor(group: T.Object3D): void {
    group.traverse((o) => {
      const material = (o as T.Mesh).material
      if (Array.isArray(material)) material.forEach((m) => {
        if (!sharedMaterials.has(m)) disposeMaterial(m)
      })
      else if (material && !sharedMaterials.has(material)) disposeMaterial(material)
    })
  }

  function dropChunk(key: string): void {
    details.delete(key)
    queue.drop(key)
    metrics.droppedChunks++
    const [cx, cz] = key.split(',').map(Number)
    if (Number.isFinite(cx) && Number.isFinite(cz)) landmarks.dropChunk(cx, cz)
    const group = chunkGroups.get(key)
    if (group) {
      chunkRoot.remove(group)
      disposeObject(group)
      chunkGroups.delete(key)
      buildingHeightsDirty = true
    }
    chunkData.delete(key)
  }

  function disposeChunks(): void {
    queue.clear(); for (const key of [...chunkData.keys()]) dropChunk(key)
    chunkData.clear()
    chunkRoot.clear()
    landmarks.clear()
    clearSiteMarkers()
    inFlight.clear()
    failedAt.clear()
    lastCcx = NaN
    lastCcz = NaN
    buildingHeightsDirty = true
  }

  function disposePeers(): void {
    crowd.reset()
    for (const key of Object.keys(others)) {
      const m = others[key]!
      scene.remove(m)
      disposeActor(m)
      delete others[key]
    }
  }

  function disposeBuildings(): void {
    placed.clear()
    buildingGroup.clear()
    for (const model of buildingModels.values()) model.dispose()
    buildingModels.clear()
    buildingMat?.dispose()
    buildingMat = null
  }

  function positionBuildings(): void {
    for (const child of buildingGroup.children) {
      const mesh = child as T.Mesh
      const bx = mesh.userData.bx as number
      const bz = mesh.userData.bz as number
      mesh.position.set(bx, visualAt(bx, bz), bz)
      mesh.visible=chunkData.has(chunkKey(...tileToChunk(bx,bz)))
    }
  }

  function rebuildBuildings():void{
    const buildings=realm?.buildings??{}
    const live=new Set<string>()
    const occupied=new Set(cleared)
    buildingMat??=new T.MeshStandardMaterial({vertexColors:true,roughness:1,flatShading:true})
    for(const [tile,b] of Object.entries(buildings)){
      occupied.add(tile)
      const key=JSON.stringify([b.kind,b.growth,designs?.[b.kind]?.style])
      live.add(key)
      if(placed.get(tile)?.userData.key===key)continue
      let geometry=buildingModels.get(key)
      if(!geometry){
        geometry=(strata?strataBuilding:buildingModel)(b,designs??{})
        buildingModels.set(key,geometry)
      }
      placed.get(tile)?.removeFromParent()
      const mesh=new T.Mesh(geometry,buildingMat)
      mesh.userData={key,bx:b.x,bz:b.z}
      mesh.castShadow=mesh.receiveShadow=true
      buildingGroup.add(mesh)
      placed.set(tile,mesh)
      buildingHeightsDirty=true
    }
    for(const [tile,mesh] of placed)if(!Object.hasOwn(buildings,tile)){
      mesh.removeFromParent();placed.delete(tile)
    }
    for(const [key,g] of buildingModels)if(!live.has(key)){g.dispose();buildingModels.delete(key)}
    const dirty=new Set<string>()
    for(const tile of new Set([...blocked,...occupied])){
      if(blocked.has(tile)===occupied.has(tile))continue
      const [x,z]=tile.split(',').map(Number)
      dirty.add(chunkKey(...tileToChunk(x,z)))
    }
    blocked=occupied
    for(const key of dirty){
      const data=chunkData.get(key)
      if(!data)continue
      if(strata){
        const group=chunkGroups.get(key)?.getObjectByName('anchors') as T.Group|undefined
        if(group){
          metrics.entityChanges+=reconcileEntities(group,data,detail(data),blocked,extraEntities(data))
          maskCover(chunkGroups.get(key)!,blocked,resourceAt)
        }
        const chunkGroup = chunkGroups.get(key)
        if (chunkGroup) replaceWildlife(chunkGroup, data, detail(data))
      }else{
        enqueue(key,data,detail(data))
      }
    }
  }

  function setStyle(style:'original'|'strata'){
    if(disposed||strata===(style==='strata'))return
    strata=style==='strata'
    sea.visible=!strata
    // Give tall foreground crowns more clearance until the player orbits.
    if(tilt===0.205||tilt===0.55)tilt=strata?0.55:0.205
    scene.remove(hero)
    hero=strata?sculpted:original
    hero.add(heroTag)
    scene.add(hero)
    disposePeers()
    disposeBuildings()
    rebuildBuildings()
    clearSiteMarkers()
    landmarks.clear()
    landmarkStore.dispose()
    updateDetail(true)
    updateSites(true)
    change()
  }

  function refreshChunks(): void {
    if (disposed) return
    const pcx = Math.floor(pos.x / CHUNK_SIZE)
    const pcz = Math.floor(pos.z / CHUNK_SIZE)
    for (const key of [...chunkData.keys()]) {
      const data = chunkData.get(key)!
      if (
        Math.max(Math.abs(data.cx - pcx), Math.abs(data.cz - pcz)) >
        STREAM_KEEP_RADIUS
      )
        dropChunk(key)
    }
    updateSites()
    updateDetail()
    const now = Date.now()
    for(const [key,when] of failedAt)if(now-when>=RETRY_MS)failedAt.delete(key)
    for (const [cx, cz] of chunkWindow(
      pcx,
      pcz,
      STREAM_LOAD_RADIUS,
    )) {
      if (inFlight.size >= MAX_CONCURRENT_LOADS) break
      const key = chunkKey(cx, cz)
      if (chunkData.has(key) || inFlight.has(key)) continue
      const failed = failedAt.get(key)
      if (failed !== undefined && now - failed < RETRY_MS) continue
      const token = {}
      inFlight.set(key, token)
      let request: Promise<StreamChunkData>
      try {
        metrics.requests++
        request = stream.loadChunk(cx, cz)
      } catch {
        if (inFlight.get(key) === token) inFlight.delete(key)
        failedAt.set(key, now)
        continue
      }
      request.then(
        (data) => {
          if (inFlight.get(key) !== token){metrics.staleLoads++;return}
          inFlight.delete(key)
          failedAt.delete(key)
          if (disposed) return
          try {
            const cur = Math.floor(pos.x / CHUNK_SIZE)
            const curZ = Math.floor(pos.z / CHUNK_SIZE)
            if (
              Math.max(Math.abs(data.cx - cur), Math.abs(data.cz - curZ)) >
              STREAM_KEEP_RADIUS
            ) {
              refreshChunks()
              return
            }
            if(data.cx!==cx||data.cz!==cz)throw Error('Chunk address mismatch')
            install(data)
            refreshChunks()
          } catch {
            failedAt.set(key, Date.now())
            refreshChunks()
          }
        },
        () => {
          if (inFlight.get(key) !== token){metrics.staleLoads++;return}
          inFlight.delete(key)
          failedAt.set(key, Date.now())
          refreshChunks()
        },
      )
    }
  }

  type Peer=[string,number,number,number]
  let snapshot:Peer[]=[]
  let expires=0
  function visiblePeers():Peer[]{
    const now=performance.now()
    if(now<expires)return snapshot
    expires=Infinity
    const out:Peer[]=[]
    for(const [key,sample] of Object.entries(visitors)){
      if(out.length>=2048)break
      const [stamp,id,a,b,yaw]=sample
      // Presence book stamps are "seq:idPrefix" (or a bare numeric stamp).
      const rawWhen=typeof stamp==='string'?stamp.split(':')[0]:stamp
      const when=Number(rawWhen)
      if(key===pk||realmId!==id||key.length>128||![when,a,b,yaw].every(Number.isFinite)||Math.abs(a)>104_857_500||Math.abs(b)>104_857_500||Math.abs(yaw)>360)continue
      let seen=peerSeen.get(key)
      if(!seen||seen.when<when){
        seen={when,at:now,peer:[key,a/100,b/100,yaw]}
        peerSeen.set(key,seen)
      }
      if(now-seen.at>=15000)continue
      expires=Math.min(expires,seen.at+15000)
      out.push(seen.peer)
    }
    for(const key of peerSeen.keys())if(!Object.hasOwn(visitors,key)||visitors[key][1]!==realmId)peerSeen.delete(key)
    snapshot=out
    return out
  }

  function displayPeers(dt: number, t: number): void {
    crowd.group.visible=strata
    if(strata){
      crowd.update(visiblePeers(),names,visualAt,camera,dt,t,reducedMotion)
      return
    }
    const active = new Set<string>()
    for (const [key, x, z, yaw] of visiblePeers()) {
      active.add(key)
      let m = others[key]
      if (!m) {
        m = traveller(true)
        m.userData.tag = nameTag()
        m.add(m.userData.tag)
        scene.add(m)
        others[key] = m
        m.position.set(x, floorAt(x, z), z)
      }
      const tag = m.userData.tag as NameTag
      tag.userData.setLabel(playerLabel(key, names[key]?.name))
      const d = Math.hypot(x - m.position.x, z - m.position.z)
      const lerp = Math.min(1, dt * 4)
      m.position.x += (x - m.position.x) * lerp
      m.position.z += (z - m.position.z) * lerp
      m.position.y = floorAt(m.position.x, m.position.z)
      m.rotation.y = (yaw * Math.PI) / 180
      m.userData.walk(
        reducedMotion ? 0 : t * 12,
        reducedMotion ? 0 : Math.min(d * 2, 1),
      )
    }
    for (const key of Object.keys(others))
      if (!active.has(key)) {
        const m = others[key]!
        scene.remove(m)
        disposeActor(m)
        delete others[key]
      }
  }

  function set(
    view: SceneView,
    id: string,
    me: string,
    where?: readonly number[] | null,
  ): void {
    expires=0
    visitors = view.visitors || {}
    names = view.game.players || {}
    pk = me
    heroTag.userData.setLabel(playerLabel(me, names[me]?.name))
    const nextRealm = view.game.realms[id]
    const realmChanged =
      id !== realmId || nextRealm?.seed !== realmSeed
    realm = nextRealm
    realmId = id
    realmSeed = nextRealm?.seed
    cleared = new Set(nextRealm?.cleared ?? [])
    home = names[me]?.homes?.[id] ?? [0, 8]
    if (realmChanged) {
      disposeChunks()
      disposePeers()
      peerSeen.clear()
      disposeBuildings()
    }
    if (
      (realmChanged || !hasSet) &&
      Array.isArray(where) &&
      where.length >= 2 &&
      Number.isFinite(where[0]) &&
      Number.isFinite(where[1])
    ) {
      stop()
      pos.set(where[0], 0, where[1])
      pos.y = floorAt(pos.x, pos.z)
      target = [Math.round(where[0]), Math.round(where[1]) - 1]
      manual = false
      dir = 0
    }
    hasSet = true
    if (realmChanged) refreshChunks()
    designs=view.game.designs
    rebuildBuildings()
  }

  function resize(): void {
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

  function applyQuality(
    result: ReturnType<QualityGovernor['setManual']>,
  ): void {
    if (!result) return
    if (result.changed.shadow) {
      light.shadow.mapSize.set(
        quality.config.shadowSize,
        quality.config.shadowSize,
      )
      if (light.shadow.map) {
        light.shadow.map.dispose()
        light.shadow.map = null
      }
    }
    if (result.changed.dpr) resize()
    updateDetail()
  }

  const ray = new T.Raycaster()
  const ndc = new T.Vector2()
  const groundPlane = new T.Plane(new T.Vector3(0, 1, 0), 0)
  const groundHit = new T.Vector3()
  let drag: { x: number; y: number; len: number; id: number } | null = null
  listeners.on(canvas, 'pointerdown', (e) => {
    const ev = e as PointerEvent
    canvas.setPointerCapture(ev.pointerId)
    drag = { x: ev.clientX, y: ev.clientY, len: 0, id: ev.pointerId }
  })
  listeners.on(canvas, 'pointermove', (e) => {
    const ev = e as PointerEvent
    if (drag?.id !== ev.pointerId) return
    const x = ev.clientX - drag.x
    const y = ev.clientY - drag.y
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
      const rect = canvas.getBoundingClientRect()
      const width = rect.width || canvas.width || 1
      const height = rect.height || canvas.height || 1
      ndc.set(
        ((ev.clientX - rect.left) / width) * 2 - 1,
        1 - ((ev.clientY - rect.top) / height) * 2,
      )
      ray.setFromCamera(ndc, camera)
      const hits = ray.intersectObjects([...chunkRoot.children,...buildingGroup.children.filter(b=>b.visible)], true)
      if(strata){
        const actorHit=ray.intersectObject(crowd.group,true)[0]
        if(actorHit&&actorHit.distance<(hits[0]?.distance??Infinity)){
          const key=crowd.actorAt(actorHit)
          const actor=visiblePeers().find(p=>p[0]===key)
          if(actor){
            target=[Math.round(actor[1]),Math.round(actor[2])]
            manual=true
            path=null
            drag=null
            change()
            return
          }
        }
      }
      const first = hits[0]
      let hit = first?.point ?? ray.ray.intersectPlane(groundPlane, groundHit)
      // A wide canopy can overlap adjacent tiles. Select its trunk.
      if (first?.instanceId !== undefined && first.object instanceof T.InstancedMesh) {
        const transform = new T.Matrix4()
        first.object.getMatrixAt(first.instanceId, transform)
        hit = groundHit.setFromMatrixPosition(transform).applyMatrix4(first.object.matrixWorld)
      }
      if(first?.object.parent===buildingGroup){
        const {bx,bz}=first.object.userData
        hit=groundHit.set(bx,visualAt(bx,bz),bz)
      }
      if (hit) {
        setDestination([Math.round(hit.x), Math.round(hit.z)])
        change()
      }
    }
    drag = null
  })
  listeners.on(canvas, 'pointercancel', () => {
    drag = null
  })
  listeners.on(
    canvas,
    'wheel',
    (e) => {
      dist = clamp(dist + 0.004 * (e as WheelEvent).deltaY, 3.2, 13)
    },
    { passive: true },
  )
  const moveKey = (e: Pick<KeyboardEvent, 'code' | 'repeat'>): void => {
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
  const stop = (): void => {
    keys = {}
    path = null
    route = []
    stick.x = stick.z = 0
  }
  listeners.on(window, 'blur', stop)

  function walk(dt: number, t: number): void {
    const held = (a: string) => (keys[a] ? 1 : 0)
    const u = held('strafeRight') - held('strafeLeft') + stick.x
    const v = held('moveBack') - held('moveForward') + stick.z
    turn += dt * 1.9 * (held('turnLeft') - held('turnRight'))
    let dx = u * Math.cos(turn) + v * Math.sin(turn)
    let dz = v * Math.cos(turn) - u * Math.sin(turn)
    if (u || v) {
      path = null
      route = []
      manual = false
    }
    const wet = floorAt(pos.x, pos.z) < 0
    const speed = wet ? 1.5 : held('run') ? 5.1 : 2.86
    if (path) {
      const step = followRouteStep(pos, route, path, speed * dt)
      if (step.stop) {
        dx = dz = 0
        path = null
      } else {
        dx = step.dx
        dz = step.dz
      }
    } else {
      const r = Math.hypot(dx, dz)
      if (r > 0.01) {
        dx = (dx / r) * speed * dt
        dz = (dz / r) * speed * dt
      } else {
        dx = dz = 0
      }
    }
    const r = Math.hypot(dx, dz)
    if (r > 0.01) {
      dir = Math.atan2(-dx, -dz)
      if (stepTo(pos.x + dx, pos.z + dz)) {
        pace += dt * speed * 4
        if (!manual)
          target = [
            Math.round(pos.x - Math.sin(dir)),
            Math.round(pos.z - Math.cos(dir)),
          ]
      } else if (path && chunkData.has(chunkKey(...tileToChunk(path[0], path[1])))) {
        path = null
        route = []
      }
    }
    vy -= 11 * dt
    lift = Math.max(0, lift + vy * dt)
    if (!lift) vy = 0
    pos.y =
      visualAt(pos.x, pos.z) +
      lift +
      (wet && !reducedMotion ? 0.04 * Math.sin(t * 5) : 0)
    hero.position.copy(pos)
    hero.rotation.y = dir
    hero.userData.walk(reducedMotion ? 0 : pace, r > 0.01 ? 1 : 0)
    const hdist = dist * Math.cos(tilt)
    const lookY = pos.y + 0.77 + 0.035 * dist
    const cx = pos.x + Math.sin(turn) * hdist
    const cz = pos.z + Math.cos(turn) * hdist
    camera.position.set(
      cx,
      Math.max(lookY + dist * Math.sin(tilt), visualAt(cx, cz) + 0.59),
      cz,
    )
    camera.lookAt(pos.x, lookY, pos.z)
    sky.position.copy(camera.position)
    const step=36/light.shadow.mapSize.x
    const sunX=Math.round(pos.x/step)*step,sunZ=Math.round(pos.z/step)*step
    light.position.set(
      sunX + sunOffset[0],
      pos.y + sunOffset[1],
      sunZ + sunOffset[2],
    )
    light.target.position.set(sunX, pos.y, sunZ)
    sea.position.set(pos.x, 0, pos.z)
    if (!reducedMotion) tide.value += dt
  }

  function drawMap(canvas2: HTMLCanvasElement, big = false): void {
    const c = canvas2.getContext('2d')
    if (!c) return
    const s = canvas2.width
    const span = big ? 145 : 38
    const unit = s / span
    const half = span / 2
    c.fillStyle = '#288d99'
    c.fillRect(0, 0, s, s)
    c.save()
    // The minimap follows the player; the world map stays origin-centred to match its click mapping.
    const centerX = big ? 0 : pos.x
    const centerZ = big ? 0 : pos.z
    c.translate(s / 2, s / 2)
    c.scale(unit, unit)
    c.translate(-centerX, -centerZ)
    const x0 = Math.floor(centerX - half)
    const x1 = Math.ceil(centerX + half)
    const z0 = Math.floor(centerZ - half)
    const z1 = Math.ceil(centerZ + half)
    for (let tz = z0; tz <= z1; tz++)
      for (let tx = x0; tx <= x1; tx++) {
        const [cx, cz] = tileToChunk(tx, tz)
        const chunk = chunkData.get(chunkKey(cx, cz))
        if (!chunk) continue
        const size = chunk.size
        const lx = chunkLocal(tx, size)
        const lz = chunkLocal(tz, size)
        const cell = lz * size + lx
        const h = (chunk.heights[lz * (size + 1) + lx] ?? 0) / 8
        const mat = chunk.materials[cell] ?? 2
        const wet = chunk.water[cell] !== NO_WATER || mat === 0 || h < 0
        c.fillStyle =
          cleared.has(tx + ',' + tz)
            ? '#a4b766'
            : wet
              ? MAP_COLORS[0]!
              : (MAP_COLORS[mat] ?? MAP_COLORS[2]!)
        c.fillRect(tx - 0.5, tz - 0.5, 1, 1)
      }
    for (const b of Object.values(realm?.buildings ?? {})) {
      if (b.kind === 'hall') {
        c.strokeStyle = '#fff2b1'
        c.lineWidth = 0.27
        c.strokeRect(b.x - 4.5, b.z - 4.5, 9, 9)
      }
      c.fillStyle = b.kind === 'portal' ? '#4120d9' : '#963923'
      c.fillRect(b.x - 0.68, b.z - 0.68, 1.36, 1.36)
    }
    for (const key of Object.keys(realm?.notes ?? {})) {
      const [x, z] = key.split(',').map(Number) as Tile2
      c.fillStyle = '#fff6dd'
      c.fillRect(x - 0.5, z - 0.5, 1, 1)
    }
    for (const site of activeSites) {
      const visual = siteVisual(site.template_id, site.template)
      c.fillStyle = '#' + visual.accent.toString(16).padStart(6, '0')
      c.fillRect(site.x - 0.9, site.z - 0.9, 1.8, 1.8)
      c.strokeStyle = 'rgba(23,55,60,.8)'
      c.lineWidth = 0.25
      c.strokeRect(site.x - 0.9, site.z - 0.9, 1.8, 1.8)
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
    for (const [key, x, z] of visiblePeers()) {
      c.fillStyle = '#58f8ff'
      c.strokeStyle = '#17373c'
      c.lineWidth = big ? 0.45 : 0.28
      c.beginPath()
      c.arc(x, z, big ? 1.8 : 0.83, 0, TAU)
      c.fill()
      c.stroke()
      if (big) {
        const label = playerLabel(key, names[key]?.name)
        c.font = '600 3.1px system-ui, sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'bottom'
        c.lineWidth = 0.9
        c.strokeStyle = 'rgba(23,55,60,.9)'
        c.strokeText(label, x, z - 2.5)
        c.fillStyle = '#eaffff'
        c.fillText(label, x, z - 2.5)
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

  function draw(time: number): void {
    if (disposed||context.active) return
    const previous = last
    const frameMs = previous ? time - previous : 0
    const dt = previous ? Math.min(0.095, frameMs / 1000) : 0
    last = time
    walk(dt, time / 1000)
    if (buildingHeightsDirty) {
      buildingHeightsDirty = false
      positionBuildings()
    }
    const pcx = Math.floor(pos.x / CHUNK_SIZE)
    const pcz = Math.floor(pos.z / CHUNK_SIZE)
    if (
      pcx !== lastCcx ||
      pcz !== lastCcz ||
      time - lastRefreshCheck > 2000
    ) {
      lastCcx = pcx
      lastCcz = pcz
      lastRefreshCheck = time
      refreshChunks()
    }
    queue.tick(pcx,pcz,coarse?2:3)
    displayPeers(dt, time / 1000)
    for (const chunkGroup of chunkRoot.children)
      for (const child of chunkGroup.children)
        if (child.userData.wildlife) animateWildlifeGroup(child, time / 1000, reducedMotion)
    if (time - lastMapChange > 150) {
      lastMapChange = time
      change()
    }
    if (previous && frameMs > 0) {
      frameStats.add(frameMs)
      applyQuality(quality.record(frameMs, time))
    }
    renderer.render(scene, camera)
    metrics.frames++
  }

  function qualityState(): QualityState {
    return {
      level: quality.level,
      name: quality.config.name,
      config: { ...quality.config },
      manual: quality.manual,
    }
  }

  function renderStats(): RenderStats {
    let meshCount=0,instances=0,bytes=0
    const geometries=new Set<T.BufferGeometry>()
    const materials=new Set<T.Material>()
    scene.traverse(o=>{
      const mesh=o as T.InstancedMesh
      if(!mesh.isMesh)return
      meshCount++
      if(mesh.isInstancedMesh){instances+=mesh.count;bytes+=mesh.instanceMatrix.array.byteLength}
      if(!geometries.has(mesh.geometry)){
        geometries.add(mesh.geometry)
        for(const attr of Object.values(mesh.geometry.attributes))bytes+=attr.array.byteLength
        bytes+=mesh.geometry.index?.array.byteLength??0
      }
      for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(m)
    })
    const pending=queue.size+inFlight.size
    return {
      lighting,
      style:strata?'strata':'original',
      catalogDigest,
      frame: frameStats.summary(),
      quality: {
        ...qualityState(),
        budgetMs: quality.budgetMs,
        windowCount: quality.windowCount,
        lastWindowAvg: quality.lastWindowAvg,
        lastChangeReason: quality.lastChangeReason,
      },
      chunks: {
        chunks: chunkGroups.size,
        loaded: chunkData.size,
        meshCount,pending,
        provisional:[...chunkData.values()].filter(d=>d.status!=='synced').length,
      },
      chunkStates: chunkData.size,
      pendingChunkRequests: inFlight.size,
      counters:{loadedChunks:chunkData.size,failedChunks:failedAt.size,sites:siteMeshes.size,...metrics,...queue.stats,...landmarks.stats},
      culling:strata?crowd.stats():{visible:Object.keys(others).length,culled:0},
      shadows:{refreshes:metrics.frames,dirty:renderer.shadowMap.needsUpdate,nearbyOnly:false},
      allocations:{frameBudgetUsed:queue.stats.lastSliceMs,frameBudgetMax:coarse?2:3,rejectedUnits:queue.stats.discarded},
      resources:{chunks:chunkGroups.size,buildings:placed.size,sites:siteMeshes.size,peers:visiblePeers().length,
        ...renderer.info.memory,calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,instances,materials:materials.size,bufferBytes:bytes},
      context:{...context},
      scheduler:{runs:queue.stats.submitted,steps:queue.stats.applied,busy:pending>0},
      reducedMotion,
      keys: keymap.toJSON().bindings,
    }
  }

  return {
    set,setStyle,setLighting,
    start() {
      if (disposed) return
      renderer.setAnimationLoop(draw)
    },
    moveKey,
    stop,
    stick,
    drawMap,
    info(): SceneInfo {
      const peersNow = visiblePeers()
      return {
        target: [target[0], target[1]],
        resource: unblockedResourceAt(target[0],target[1]),
        height: floorAt(target[0],target[1]),
        resourceAt: unblockedResourceAt,
        pos: [pos.x, pos.z],
        dir: Math.round((dir * 180) / Math.PI),
        yaw: Math.round(
          (360 - (T.MathUtils.radToDeg(turn) % 360)) % 360,
        ),
        peers: peersNow.map(p=>p[0]),
        travelers: peersNow.map(([key, x, z]) => [key, x, z]),
        distance: Math.hypot(pos.x - target[0], pos.z - target[1]),
        sites: activeSites.slice(),
        wildlife: visibleWildlife(),
      }
    },
    sitesNear(x: number, z: number, r = 64) {
      return landmarks.sitesNear(x, z, r)
    },
    wildlifeNear(x: number, z: number) {
      return landmarks.wildlifeNear(x, z)
    },
    goToPeer(key) {
      const peer = visiblePeers().find(([k]) => k === key)
      if (!peer) return false
      setDestination([Math.round(peer[1]), Math.round(peer[2])])
      change()
      return true
    },
    go(x, z) {
      setDestination([Math.round(x), Math.round(z)], 0)
      change()
    },
    zoom(step) {
      dist = clamp(dist + step, 3.2, 13)
    },
    goHome() {
      pos.set(home[0], floorAt(home[0], home[1]), home[1])
      stop()
      target = [home[0], Math.round(home[1] - 1)]
      manual = false
      lastCcx = NaN
      refreshChunks()
      change()
      return true
    },
    stats: renderStats,
    getQuality: qualityState,
    setQuality(value) {
      const result = quality.setManual(value, performance.now())
      applyQuality(result)
      return qualityState()
    },
    setKeymap(next: KeymapInput) {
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
    setReducedMotion(value) {
      reducedMotion = !!value
      return reducedMotion
    },
    setSun(offset: SunInput) {
      if (
        Array.isArray(offset) &&
        offset.length === 3 &&
        offset.every(Number.isFinite)
      )
        sunOffset = [offset[0], offset[1], offset[2]]
      else if (!Array.isArray(offset) && offset) {
        const point = offset as { x: number; y: number; z: number }
        if ([point.x, point.y, point.z].every(Number.isFinite))
          sunOffset = [point.x, point.y, point.z]
      }
      return [sunOffset[0], sunOffset[1], sunOffset[2]] as SunOffset
    },
    getSun: () => [sunOffset[0], sunOffset[1], sunOffset[2]] as SunOffset,
    dispose() {
      if (disposed) return
      disposed = true
      renderer.setAnimationLoop(null)
      listeners.dispose()
      disposeChunks()
      disposePeers()
      disposeBuildings()
      clearSiteMarkers()
      landmarks.clear()
      landmarkStore.dispose()
      light.shadow.map?.dispose()
      light.shadow.map = null
      sky.geometry.dispose()
      disposeMaterial(sky.material)
      sea.geometry.dispose()
      disposeMaterial(sea.material)
      unsubscribe?.()
      queue.dispose()
      releaseModels()
      crowd.dispose()
      sculpted.userData.dispose()
      heroTag.removeFromParent()
      disposeMaterial(heroTag.material)
      disposeActor(original)
      renderer.dispose()
    },
  }
}
