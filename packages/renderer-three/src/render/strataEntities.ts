import * as T from 'three'
import {geometries} from '../art.ts'
import type {StreamChunkData} from '../streamWorld.ts'
import type {Grid} from '../types.ts'
import {strataModel,strataResource} from '../procedural/index.ts'
import {surfaceAt} from '../terrain/sampling.ts'
import type {Detail} from './surfaceQueue.ts'

export function ruleTile(grid:Grid|undefined,x:number,z:number){
 return Math.abs(x)<=72&&Math.abs(z)<=72?grid?.[(z+72)*145+x+72]:undefined
}
type Anchor={id:string;x:number;z:number;y:number;scale:number;yaw:number}

/** Reconcile by baked model. A harvest only replaces the affected instance buffer. */
export function reconcileEntities(group:T.Group,chunk:StreamChunkData,lod:Detail,blocked:ReadonlySet<string>,grid?:Grid){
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
 for(const e of chunk.entities){
  const x=e.x/8,z=e.z/8
  if(Math.floor(x/size)!==cx||Math.floor(z/size)!==cz)continue
  const tx=Math.round(x),tz=Math.round(z)
  if(ruleTile(grid,tx,tz)?.[1]||blocked.has(tx+','+tz))continue
  add(strataModel(e.template,e.id,lod),e.id,x,z,e.scale/1024,e.rot*Math.PI/32768)
 }
 // Keep the signed game grid distinct from the generator's scenic population.
 // Compact resource models mark actual Gather targets even in sparse biomes.
 if(grid)for(let z=Math.max(-72,oz);z<Math.min(73,oz+size);z++)
 for(let x=Math.max(-72,ox);x<Math.min(73,ox+size);x++){
 const kind=ruleTile(grid,x,z)?.[1]
 if(!kind||blocked.has(x+','+z))continue
 const id='gather:'+x+','+z
 add(strataResource(kind,id,lod),id,x,z,kind===1||kind===5?0.36:0.72,0)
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
 if(a.id.startsWith("gather:"))mesh.setColorAt(i,new T.Color(1.32,1.18,0.88))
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
