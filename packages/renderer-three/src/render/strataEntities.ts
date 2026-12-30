import * as T from 'three'
import {geometries} from '../art.ts'
import type {StreamChunkData,StreamEntity} from '../streamWorld.ts'
import {strataModel,strataResource} from '../procedural/index.ts'
import {surfaceAt} from '../terrain/sampling.ts'
import type {Detail} from './surfaceQueue.ts'

/** Gameplay resource code for a canonical generator template (0 = scenery/settlement). */
export function entityResource(template: number): number {
  switch (template) {
    case 5: return 1 // pine
    case 6: return 5 // broadleaf
    case 7: // cactus
    case 9: return 3 // reed
    case 8: return 2 // rock/stone
    case 10: return 4 // crystal
    default: return 0
  }
}

/** Canonical generated vegetation sits on integer tiles (1/8-tile coordinates). */
export function entityTile(e: StreamEntity): [number, number] | null {
  if (e.x % 8 !== 0 || e.z % 8 !== 0) return null
  return [e.x / 8, e.z / 8]
}

type Anchor={id:string;x:number;z:number;y:number;scale:number;yaw:number}

/** Reconcile canonical entities by baked model. Harvest only replaces the affected bucket. */
export function reconcileEntities(
  group:T.Group,
  chunk:StreamChunkData,
  lod:Detail,
  blocked:ReadonlySet<string>,
  extra?:readonly StreamEntity[],
){
  const buckets=new Map<T.BufferGeometry,Anchor[]>()
  const {cx,cz,size}=chunk
  const ox=cx*size,oz=cz*size
  group.position.set(ox,0,oz)
  function add(model:T.BufferGeometry|undefined,id:string,x:number,z:number,scale:number,yaw:number){
    const geometry=model??geometries.box
    const list=buckets.get(geometry)??[]
    list.push({id,x:x-ox,y:surfaceAt(chunk,x,z)+(model?0:0.25),z:z-oz,scale:model?scale:0.5,yaw})
    buckets.set(geometry,list)
  }
  const seen=new Set<string>()
  for(const e of extra?[...chunk.entities,...extra]:chunk.entities){
    if(seen.has(e.id))continue
    seen.add(e.id)
    const tile=entityTile(e)
    const x=e.x/8,z=e.z/8
    if(tile&&blocked.has(tile[0]+','+tile[1]))continue
    const resource=entityResource(e.template)
    const model=resource===4
      ? strataResource(4,e.id,lod)
      : strataModel(e.template,e.id,lod)
    add(model,e.id,x,z,e.scale/1024,e.rot*Math.PI/32768)
  }
  const previous=new Map(group.children.map(c=>[(c as T.InstancedMesh).geometry,c as T.InstancedMesh]))
  const dummy=new T.Object3D()
  let changed=0
  for(const [geometry,list] of buckets){
    const signature=JSON.stringify(list)
    const old=previous.get(geometry)
    if(old?.userData.signature===signature){previous.delete(geometry);continue}
    const mesh=new T.InstancedMesh(geometry,new T.MeshLambertMaterial({vertexColors:geometry.hasAttribute('color'),color:geometry.hasAttribute('color')?0xffffff:0x999288}),list.length)
    mesh.castShadow=lod===0
    mesh.receiveShadow=true
    mesh.userData={signature,ids:list.map(e=>e.id)}
    for(const [i,a] of list.entries()){
      dummy.position.set(a.x,a.y,a.z)
      dummy.rotation.y=a.yaw
      dummy.scale.setScalar(a.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i,dummy.matrix)
    }
    mesh.computeBoundingSphere()
    group.add(mesh)
    changed++
  }
  for(const mesh of previous.values()){
    group.remove(mesh)
    mesh.dispose()
    ;(mesh.material as T.Material).dispose()
  }
  return changed+previous.size
}
