import type {RuntimePorts} from '@freeworld/game-runtime'

declare const FW_GENERATOR_WORKER:string
type WorkerPort=NonNullable<NonNullable<RuntimePorts['ws1']>['worker']>
type Chunk=Awaited<ReturnType<WorkerPort['generate']>>
export function createWorldWorker(wasm:Uint8Array):WorkerPort|undefined{
 if(typeof Worker==='undefined'||typeof FW_GENERATOR_WORKER==='undefined')return
 const pending=new Map<number,(chunk:Chunk)=>void>()
 let sequence=0
 let worker:Worker|undefined
 function dispose(){
  worker?.terminate()
  worker=undefined
  for(const finish of pending.values())finish(undefined)
  pending.clear()
 }
 try{
 const url=URL.createObjectURL(new Blob([FW_GENERATOR_WORKER],{type:'text/javascript'}))
 try{worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
 worker.onmessage=({data})=>pending.get(data.id)?.(data.chunk)
 worker.onerror=e=>{e.preventDefault();dispose()}
 worker.postMessage({wasm})
 }catch{dispose();return}
 return {
  dispose,
  generate(world,cx,cz){
    if(!worker)return Promise.resolve(undefined)
    const id=++sequence
    return new Promise<Chunk>(resolve=>{
      const timeout=setTimeout(dispose,15000)
      pending.set(id,chunk=>{clearTimeout(timeout);pending.delete(id);resolve(chunk)})
      try{worker?.postMessage({id,world,cx,cz})}catch{dispose()}
    })
  }
 }
}
