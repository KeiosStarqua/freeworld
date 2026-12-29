// Disposable nodes only. Never accept a host, world or key from the command line.
import {openTransport} from '../../packages/freenet-client/src/network.ts'
import {codeHash,contractKeyBase58} from '../../packages/world-storage/src/ids.ts'
import {WorldGenerator} from '../../packages/world-storage/src/generator.ts'
import fs from 'node:fs'
import { LabCluster, assertIsolatedNetns, sleep, sha256Hex } from '../lab/cluster.ts'
import { WorldStorageNode } from '../../packages/world-storage/src/node.ts'
import { defaultWorld, gameDomain, gameParams } from '../../packages/world-storage/src/ids.ts'
import { encodeParams } from '../../packages/world-storage/src/protocol.ts'
import { createEngine, newIdentity, sign } from '../../packages/wasm-bindings/src/core.ts'

if(process.env.FW_LAB_NETNS!=='1') throw Error('Run via scripts/lab/netns.sh')
if(fs.readFileSync('/proc/net/dev','utf8').split('\n').some(line=>line.includes(':')&&line.split(':')[0].trim()!=='lo')) throw Error('Non-isolated namespace')
assertIsolatedNetns()
const cluster=new LabCluster()
const read=(name:string)=>fs.readFileSync('artifacts/wasm/world-storage-'+name+'.wasm')
const wasm=read('game')
const {worldId,epoch,owner}=defaultWorld()
const params=encodeParams(gameParams(worldId,epoch,owner))
const domain=gameDomain(worldId,epoch)
const engine=await createEngine(read('engine'),domain)
const encode=(v:unknown)=>new TextEncoder().encode(JSON.stringify(v))
function decodeEvents(bytes:Uint8Array){const state=JSON.parse(new TextDecoder().decode(bytes));return state.events??state}
const results=[]
const connected=process.argv.includes('--clients')
const sessions=[]
const urls=[]
const key=contractKeyBase58(codeHash(wasm),params)
const snapshots=new Set<string>()
const generatorBytes=fs.readFileSync('artifacts/wasm/worldgen.wasm')
const notifications=new Map<number,number>()
let errors=0
function closeSessions(){for(const client of sessions)client.close();sessions.length=0}
let restartDigest=false
let phase='topology'
async function timed<T>(p:Promise<T>):Promise<T>{
 let timer
 try{return await Promise.race([p,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('request timeout')),20000)})])}
 finally{clearTimeout(timer)}
}
try{
 const nodes=[]
 for(const name of ['A','B','C']){
 const n=name==='A'?await cluster.startGateway():await cluster.startPeer(name)
 urls.push('ws://127.0.0.1:'+n.wsPort+'/v1/contract/command')
 nodes.push(new WorldStorageNode({url:'ws://127.0.0.1:'+n.wsPort+'/v1/contract/command'}))
 }
 await cluster.waitTopology(undefined,{requireMesh:false})
 phase='PUT'
 await timed(nodes[0].put(wasm,params,encode([])))
 const actors=[]
 for(const count of [2,8,16,32,64,100]){
 phase='stage '+count
 const start=performance.now()
 const old=actors.length
 while(actors.length<count)actors.push(await newIdentity())
 if(connected){
 while(sessions.length<count){
 const i=sessions.length
 const transport=await openTransport(urls[i%3],key,{
 onError:()=>errors++,onClose:()=>errors++,
 onNotification:()=>notifications.set(i,(notifications.get(i)??0)+1)
 })
 sessions.push(transport)
 await transport.read()
 await transport.subscribe()
 const generator=await WorldGenerator.fromBytes(generatorBytes)
 snapshots.add(sha256Hex(encode(generator.chunk(defaultWorld(),0,0))))
 }
 if(snapshots.size!==1)throw Error('geography mismatch')
 }
 notifications.clear()
 const events=await Promise.all(actors.map(async(a,i)=>[
 ...(i<old?[]:[await sign(a,domain,'haven','root',{Name:'Scout '+i})]),
 await sign(a,domain,'haven',String(Date.now()),{Here:[i*4,100,0]})]))
 const expected=engine('merge',{events:events.flat()})
 if(Object.keys(expected.view.visitors).length!==count)throw Error("unexpected presence count")
 const root=sha256Hex(encode(expected.events))
 const bytes=events.map(e=>encode(e))
 const updates=[]
 if(connected){
 for(let i=0;i<count;i+=3)await Promise.all(events.slice(i,i+3).map(async(batch,j)=>{
 const sent=performance.now()
 await sessions[i+j].send(batch)
 updates.push(performance.now()-sent)
 }))
 }else for(let i=0;i<count;i+=3)await Promise.all(bytes.slice(i,i+3).map((data,k)=>timed(nodes[k].update(wasm,params,data))))
 const deadline=performance.now()+60000
 for(;;){
 const replies=await Promise.all(nodes.map(n=>timed(n.get(wasm,params))))
 if(replies.every(b=>b&&sha256Hex(encode(engine('reset',{events:decodeEvents(b)}).events))===root))break
 if(performance.now()>deadline)throw Error('convergence timeout')
 await sleep(500)
 }
 if(connected)for(let i=0;i<count;i+=4){
 const reads=await Promise.all(sessions.slice(i,i+4).map(client=>client.read()))
 for(const r of reads){
 if(sha256Hex(encode(engine('reset',{events:r.packets}).events))!==root)throw Error('client replay mismatch')
 }
 }
 updates.sort((a,b)=>a-b)
 results.push({count,root,sessions:sessions.length,errors,notified:notifications.size,updateP95:updates[Math.ceil(.95*updates.length)-1],bytes:bytes.reduce((s,b)=>s+b.length,0),ms:performance.now()-start})
 console.log(results.at(-1))
 }
 closeSessions()
 phase="restart C"
 await cluster.restartNodeFromDisk("C")
 const restored=await timed(nodes[2].get(wasm,params))
 if(!restored||sha256Hex(encode(engine("reset",{events:decodeEvents(restored)}).events))!==results.at(-1)?.root)throw Error("restart digest mismatch")
restartDigest=true
 phase="reconnect C"
 await cluster.waitTopology(undefined,{requireMesh:false,timeoutMs:90000})
 phase='finished'
} catch(error){
 console.error(phase,String(error).slice(0,220))
 process.exitCode=1
}finally{
 closeSessions()
 await cluster.cleanup()
 fs.writeFileSync('verification/evidence/strata-v1/'+(connected?'clients':'network')+'.json',JSON.stringify({phase,restartDigest,results,errors,base:[...snapshots]},null,2)+'\n')
}
