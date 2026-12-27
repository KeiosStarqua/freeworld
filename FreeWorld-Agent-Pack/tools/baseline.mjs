// Run from the FreeWorld v0.1.0 root with Node >=24. No network access.
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import os from 'node:os'
const {createEngine,newIdentity,sign}=await import(pathToFileURL(path.resolve('src/core.js')))
const domain=fs.readFileSync('bin/atlas','utf8'), wasm=fs.readFileSync('bin/engine.wasm')
const digest=x=>createHash('sha256').update(x).digest('hex')
const alice=await newIdentity(),bob=await newIdentity(),rows=[]
const call=await createEngine(wasm,domain)
const sample=async(n)=>{
 const events=[];let parent='root'
 for(let i=0;i<n;i++){
  const p=await sign(alice,domain,'haven',parent,{Name:'Scout '+i})
  events.push(p);parent=digest(p.m).slice(0,32)
 }
 const measure=(fn)=>{
  const t=performance.now(),out=fn()
  const ms=performance.now()-t
  assert.equal(out.view.game.history.length,n)
  return +ms.toFixed(3)
 }
 call('reset',{events})
 const resetMs=[],hereMs=[]
 for(let i=0;i<5;i++)resetMs.push(measure(()=>call('reset',{events})))
 for(let i=0;i<11;i++){
  const p=await sign(bob,domain,'haven',String(1790000000000+i),{Here:[i,800,0]})
  hereMs.push(measure(()=>call('merge',{events:[p]})))
 }
 const median=a=>a.slice().sort((a,b)=>a-b)[Math.floor(a.length/2)]
 return {events:n,bytes:Buffer.byteLength(JSON.stringify(events)),resetMedianMs:median(resetMs),oneHereMedianMs:median(hereMs),resetMs,hereMs}
}
for(const n of [10,100,500,1000,2000])rows.push(await sample(n))
console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,parallelism:os.availableParallelism(),engine:digest(wasm),workload:'v1 linear signed Name stream. Fresh ephemeral keys. WASM round trip only. Signing and grid excluded. A warm reset, five measured resets, then eleven one-packet presence merges per size. Single process, no renderer, no network.',rows},null,2))
