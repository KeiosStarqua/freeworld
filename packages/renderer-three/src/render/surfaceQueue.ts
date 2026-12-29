import type {StreamChunkData} from '../streamWorld.ts'
import {prepareSurface,type SurfaceData} from '../terrain/prepare.ts'

declare const FW_MESH_WORKER:string
export type Detail=0|1|2
interface Job {chunk:StreamChunkData; lod:Detail; apply:(surface?:SurfaceData)=>void; strata:boolean}

// The job object is a generation token. Every revision, halo, style or detail
// replacement invalidates even a result already waiting for the next animation frame.
export class SurfaceQueue {
 private jobs=new Map<string,Job>()
 private active?:Job
 private ready?:{job:Job;surface:SurfaceData}
 private worker?:Worker
 private timeout?:ReturnType<typeof setTimeout>
 readonly stats={submitted:0,applied:0,discarded:0,workerJobs:0,workerFailures:0,prepareMs:0,maxApplyMs:0,lastSliceMs:0}
 constructor(){
  if(typeof FW_MESH_WORKER==='undefined'||typeof Worker==='undefined')return
  try{
   const url=URL.createObjectURL(new Blob([FW_MESH_WORKER],{type:'text/javascript'}))
   try{this.worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
   this.worker.onerror=e=>{e.preventDefault();this.fallback()}
   this.worker.onmessage=({data})=>{
    clearTimeout(this.timeout)
    if(!this.active)return
    this.stats.prepareMs+=data.ms
    this.ready={job:this.active,surface:data.surface}
    this.active=undefined
   }
  }catch{this.fallback()}
 }
 private fallback(){
  clearTimeout(this.timeout)
  this.worker?.terminate()
  this.worker=undefined
  this.active=undefined
  this.stats.workerFailures++
 }
 get size(){return this.jobs.size}
 put(key:string,job:Job){this.jobs.set(key,job);this.stats.submitted++}
 drop(key:string){this.jobs.delete(key)}
 clear(){this.jobs.clear();this.ready=undefined}
 dispose(){this.clear();clearTimeout(this.timeout);this.worker?.terminate();this.active=undefined}
 tick(cx:number,cz:number,budget=0){
  const start=performance.now()
  do{
   this.step(cx,cz)
  }while(!this.active&&this.jobs.size&&performance.now()-start<budget)
  this.stats.lastSliceMs=performance.now()-start
 }
 private step(cx:number,cz:number){
  if(this.active)return
  const ready=this.ready
  this.ready=undefined
  let selected:Job|undefined
  let key=''
  let distance=Infinity
  for(const [k,j] of this.jobs){
   const d=(j.chunk.cx-cx)**2+(j.chunk.cz-cz)**2
   if(ready?.job===j){selected=j;key=k;break}
   if(d<distance){selected=j;key=k;distance=d}
  }
  if(ready&&selected!==ready.job){this.stats.discarded++;return}
  if(!selected)return
  const {chunk,lod,strata}=selected
  if(!ready&&strata&&this.worker){
   this.active=selected
   this.stats.workerJobs++
   this.timeout=setTimeout(()=>this.fallback(),5000)
   try{this.worker.postMessage({chunk,lod})}catch{this.fallback()}
   return
  }
  this.jobs.delete(key)
  const start=performance.now()
  const surface=ready?.surface??(strata?prepareSurface(chunk,lod):undefined)
  const before=performance.now()
  if(!ready)this.stats.prepareMs+=before-start
  selected.apply(surface)
  this.stats.maxApplyMs=Math.max(this.stats.maxApplyMs,performance.now()-before)
  this.stats.applied++
 }
}
