import {sunlight} from '../../packages/renderer-three/src/render/lighting.ts'
// Development only. No session, network, identities or write adapters.
import * as T from 'three'
import wasm from '../../artifacts/wasm/worldgen.wasm'
import {WorldGenerator} from '../../packages/world-storage/src/generator.ts'
import {defaultWorld} from '../../packages/world-storage/src/ids.ts'
import {buildSurface,previewTerraces,surfaceAt} from '../../packages/renderer-three/src/terrain/index.ts'
import {buildStreamedChunkGroup} from '../../packages/renderer-three/src/streamWorld.ts'
import {reconcileEntities} from '../../packages/renderer-three/src/render/strataEntities.ts'
import {StrataCrowd} from '../../packages/renderer-three/src/render/crowd.ts'
import {LandmarkModelStore,buildWildlifeGroup} from '../../packages/renderer-three/src/streamLandmarks.ts'
import {catalogDigest,strataBuilding} from '../../packages/renderer-three/src/procedural/index.ts'
import {buildings} from '../../packages/renderer-three/src/procedural/grammar.ts'

const places:Record<string,number[]>={meadow:[-9,-52],beach:[0,13],desert:[27,-65],snow:[-36,-39],cliff:[-9,-26],settlement:[-9,-52],forest:[0,0],river:[-1,2],plaza:[0,0],town:[0,0],workshop:[0,0],wildlife:[0,0]}
const query=new URLSearchParams(location.search)
function option(title:string,items:string[]){
 const label=document.createElement('label')
 label.textContent=title+' '
 const input=document.createElement('select')
 for(const value of items)input.add(new Option(value,value))
 input.value=items.includes(query.get(title)!)?query.get(title)!:items[0]
 input.onchange=()=>{query.set(title,input.value);location.search=query.toString()}
 label.append(input)
 document.querySelector('nav')!.append(label)
 return input.value
}
const place=option('Place',Object.keys(places))
const style=option('Style',['Strata','Original','strata-terrace-1'])
const lighting=option('Light',['Day','Dawn','Dusk','Night'])
const lod=Number(option('LOD',['0','1','2'])) as 0|1|2
const seed=option('Seed',['d56b7daf01ec5e1b588878362a2cc47c','00112233445566778899aabbccddeeff'])
const debug=option('Guides',['Off','Grid'])
const n=Math.max(0,Math.min(100,Number(query.get('actors')??(place==='plaza'?100:0))))
const world=defaultWorld()
world.seed=Uint8Array.from(seed.match(/../g)!,b=>parseInt(b,16))
const [cx,cz]=places[place]
const chunk=(await WorldGenerator.fromBytes(wasm)).chunk(world,cx,cz)
const scene=new T.Scene()
const synthetic=['plaza','town','workshop','cliff','settlement','river','wildlife'].includes(place)
if(place==='river'){
 const bank=(x:number,z:number)=>Math.abs(x-16-2*Math.sin((z-16)*.34))
 for(let z=0;z<=32;z++)for(let x=0;x<=32;x++){
 chunk.heights[z*33+x]=Math.round(Math.min(12,bank(x,z)*5-10))
 if(x<32&&z<32){
 chunk.water[z*32+x]=bank(x+.5,z+.5)<4?0:-2147483648
 chunk.materials[z*32+x]=bank(x+.5,z+.5)<3?1:2
 chunk.biomes[z*32+x]=2
 }
 }
 chunk.entities=chunk.entities.filter(e=>bank(e.x/8-cx*32,e.z/8-cz*32)>4)
 for(let i=-3;i<=3;i++){
 const bridge=new T.Mesh(strataBuilding({kind:'bridge',x:i,z:0,growth:0},{}),new T.MeshStandardMaterial({vertexColors:true}))
 bridge.position.set(cx*32+16+i,.82,cz*32+16)
 bridge.rotation.y=Math.PI/2
 bridge.castShadow=true
 scene.add(bridge)
 }
}
if(place==='cliff'){
 // Stress patch. Exact eighth-unit input to exercise contours rarely exposed at spawn.
 for(let z=0;z<=32;z++)for(let x=0;x<=32;x++){
  const u=x+Math.sin(z*.42)*1.7-12
  chunk.heights[z*33+x]=Math.round(6+Math.max(0,Math.min(43,u*11))+4*Math.sin(.4*z)+2*Math.cos(.5*x))
 }
 chunk.water.fill(-2147483648)
 chunk.materials.fill(2)
}
if(place==='settlement'){
 chunk.entities=chunk.entities.filter(e=>Math.hypot(e.x/8-cx*32-16,e.z/8-cz*32-16)>10)
 for(const [i,[template,x,z]] of [[1,15,12],[2,10,16],[2,20,16],[3,21,10],[4,15,18]].entries())
 chunk.entities.push({id:'village-'+i,x:(cx*32+x)*8,z:(cz*32+z)*8,y:0,scale:1024,rot:0,template})
}
if(['plaza','town','workshop','wildlife'].includes(place)){
 chunk.heights.fill(0);chunk.materials.fill(2);chunk.biomes.fill(2);chunk.water.fill(-2147483648);chunk.entities=[]
 if(place==='town')for(let i=0;i<25;i++){
 const x=6+i%5*5,z=6+Math.floor(i/5)*5
 chunk.entities.push({id:'town-'+i,x:x*8,z:z*8,y:0,scale:1024,rot:0,template:i===12?4:i%7===0?3:i===2?1:2})
 }
 if(place==='workshop')for(const [i,kind] of buildings.entries()){
 const mesh=new T.Mesh(strataBuilding({kind,x:0,z:0,growth:3},{}),new T.MeshStandardMaterial({vertexColors:true}))
 mesh.position.set(13+i%5*1.5,0,14+Math.floor(i/5)*1.7)
 mesh.castShadow=true
 scene.add(mesh)
 }
}
const data=style==='strata-terrace-1'?previewTerraces(chunk,8):chunk
if(style==='Original')scene.add(buildStreamedChunkGroup(data))
else{
 const entities=new T.Group()
 reconcileEntities(entities,data,lod,new Set())
 scene.add(buildSurface(data,lod),entities)
}
if(place==='wildlife'){
 const store=new LandmarkModelStore()
 const ox=cx*32,oz=cz*32
 const creature=(id:string,wildlife_id:string,behavior:string,x:number,z:number)=>({id,template:1,wildlife_id,species:wildlife_id,behavior,x:ox+x,y:0,z:oz+z,chunk_x:cx,chunk_z:cz})
 const group=buildWildlifeGroup(data,new Set(),[
  creature('gallery-rabbit','rabbit','passive',10,14),
  creature('gallery-deer','deer','passive',15,17),
  creature('gallery-boar','boar','territorial',20,14),
  creature('gallery-guardian','stone_guardian','hostile',17,22),
 ],style==='Original'?'original':'strata',store,lod)
 scene.add(group)
}
const floor=(x:number,z:number)=>surfaceAt(data,x,z)
const center=new T.Vector3(cx*32+16,0,cz*32+16)
center.y=floor(center.x,center.z)
if(place==='cliff'){center.x-=3;center.y=3.3}
if(place==='river')center.y=.6
if(debug==='Grid'){
 const lines=new T.GridHelper(32,32)
 lines.position.copy(center);lines.position.y+=.03
 scene.add(lines)
}
const crowd=new StrataCrowd()
scene.add(crowd.group)
const [sky,sun,power,fill]=sunlight[lighting]
scene.background=new T.Color(sky)
scene.fog=new T.FogExp2(sky,.021)
const key=new T.DirectionalLight(sun,power)
key.position.copy(center).add(new T.Vector3(-10,lighting==='Day'?18:7,8))
key.target.position.copy(center)
key.castShadow=true
Object.assign(key.shadow.camera,{left:-18,right:18,bottom:-18,top:18})
key.shadow.camera.updateProjectionMatrix()
key.shadow.mapSize.set(1024,1024)
key.shadow.normalBias=.028
scene.add(key,key.target,new T.HemisphereLight(0xfffaff,0xc4d7db,fill))
const gl=new T.WebGLRenderer({antialias:true})
document.body.append(gl.domElement)
gl.shadowMap.enabled=lod!==2
gl.shadowMap.type=T.PCFShadowMap
const camera=new T.PerspectiveCamera(47,innerWidth/innerHeight,.05,120)
let yaw=place==='plaza'?0:place==='cliff'?-1.08:.52,pitch=place==='plaza'?.74:.54,distance=place==='workshop'?8:place==='settlement'?15:place==='town'?23:place==='plaza'?16:12
function resize(){gl.setSize(innerWidth,innerHeight);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix()}
resize()
onresize=resize
onpointermove=e=>{if(e.buttons===1){yaw-=e.movementX*.007;pitch=T.MathUtils.clamp(pitch+e.movementY*.007,.1,1.51)}}
onwheel=e=>{distance=T.MathUtils.clamp(distance+.01*e.deltaY,2,40)}
let previous=0
function frame(ms:number){
 const time=ms*.001
 const peers=Array.from({length:n},(_,i):[string,number,number,number]=>['guest'+i,11.5+i%10+.18*Math.sin(time+i),11.5+Math.floor(i/10)+.2*Math.cos(time+i),180])
 const h=distance*Math.cos(pitch)
 camera.position.set(center.x+h*Math.sin(yaw),center.y+distance*Math.sin(pitch),center.z+h*Math.cos(yaw))
 camera.lookAt(center)
 crowd.update(peers,{},floor,camera,Math.min(.1,time-previous),time,false)
 previous=time
 gl.render(scene,camera)
 window.report={place,synthetic,style,seed,catalogDigest,cx,cz,yaw,pitch,distance,lighting,lod,templates:[...new Set(chunk.entities.map(e=>e.template))],actors:crowd.stats(),calls:gl.info.render.calls,triangles:gl.info.render.triangles,...gl.info.memory}
}
gl.setAnimationLoop(frame)
