import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { SurfaceQueue } from '../../packages/renderer-three/src/render/surfaceQueue.ts'
import { reconcileEntities } from '../../packages/renderer-three/src/render/strataEntities.ts'
import { createEngine, newIdentity, sign } from '../../packages/wasm-bindings/src/core.ts'
import {defaultWorld,gameDomain} from '../../packages/world-storage/src/ids.ts'
import {WorldGenerator} from '../../packages/world-storage/src/generator.ts'
import { readFileSync } from 'node:fs'
import {buildStreamedChunkGroup} from '../../packages/renderer-three/src/streamWorld.ts'
import {buildSurface} from '../../packages/renderer-three/src/terrain/index.ts'

const world=defaultWorld()
const generator=await WorldGenerator.fromBytes(readFileSync('artifacts/wasm/worldgen.wasm'))
const chunk=generator.chunk(world,0,0)
test('STR-01 worker reply from previous generation cannot replace a newer surface',()=>{
 let worker
 class FakeWorker {
  constructor(){worker=this}
  postMessage(){}
  terminate(){}
 }
 globalThis.Worker=FakeWorker
 globalThis.FW_MESH_WORKER='worker'
 const queue=new SurfaceQueue()
 try{
 const applied=[]
 const request=revision=>queue.put('0,0',{chunk,lod:0,strata:true,apply:()=>applied.push(revision)})
 request(1);queue.tick(0,0)
 request(2)
 worker.onmessage({data:{surface:{},ms:1}})
 queue.tick(0,0)
 assert.equal(queue.stats.discarded,1)
 queue.tick(0,0)
 worker.onmessage({data:{surface:{},ms:1}})
 queue.tick(0,0)
 request(3);queue.tick(0,0)
 queue.clear()
 worker.onmessage({data:{surface:{},ms:1}})
 queue.tick(0,0)
 assert.deepEqual(applied,[2])
 assert.equal(queue.size,0)
 }finally{queue.dispose();delete globalThis.Worker;delete globalThis.FW_MESH_WORKER}
})
test('STR-02 missing worker falls back to canonical data, queue coalesces and prioritizes nearby jobs',()=>{
 const queue=new SurfaceQueue()
 const seen=[]
 for(const cx of [-2,1,0,1])queue.put(String(cx),{chunk:{...chunk,cx},lod:1,strata:true,apply:s=>{assert(s.land.positions.length);seen.push(cx)}})
 queue.drop('-2')
 queue.tick(0,0);queue.tick(0,0)
 assert.deepEqual(seen,[0,1])
 queue.dispose()
})
test('STR-03/COMP-01 verified Gather removes only its instance bucket, rollback restores, canonical replay stays identical',async()=>{
 const domain=gameDomain(world.worldId,world.epoch)
 const engine=await createEngine(readFileSync('artifacts/wasm/world-storage-engine.wasm'),domain)
 const initial=engine('reset')
 assert.ok(initial.view)
 const rule=engine('tile',{x:2,z:7})
 assert.equal(rule.resource,1)
 const pine=chunk.entities.find(e=>e.template===5&&e.x===16&&e.z===56)
 assert(pine)
 const action=await sign(await newIdentity(),domain,'haven','root',{Gather:[2,7]})
 const accepted=engine('try',{events:[action]})
 const before=structuredClone(chunk)
 buildStreamedChunkGroup(chunk)
 for(const lod of [0,1,2] as const){
 buildSurface(chunk,lod)
 const group=new T.Group()
 const reconcile=blocked=>reconcileEntities(group,chunk,lod,new Set(blocked))
 reconcile([])
 const bucket=()=>group.children.find(m=>m.userData.ids.includes(pine.id))
 const original=bucket()
 assert(original)
 const preserved=group.children.filter(m=>m!==original)
 assert.equal(reconcile([]),0)
 reconcile(accepted.view.game.realms.haven.cleared)
 assert(!bucket())
 assert(preserved.every(m=>group.children.includes(m)))
 reconcile([])
 assert(bucket())
 assert.deepEqual(engine('reset',{events:accepted.events}),accepted)
 }
 assert.deepEqual(chunk,before)
})
