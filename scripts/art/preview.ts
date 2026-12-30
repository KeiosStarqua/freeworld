import {build} from 'esbuild'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
const fixtures=process.argv.includes('--fixtures')
const full=process.argv.includes('--full')
const repeats=Number(process.env.FW_REPEATS??3)
const bundle=await build({entryPoints:['scripts/art/gallery.ts'],loader:{'.wasm':'binary'},write:false,bundle:true,format:'esm',minify:true})
const server=http.createServer((request,response)=>{
 if(request.url==='/gallery.js'){
 response.writeHead(200,{'Content-Type':'text/javascript'})
 response.end(bundle.outputFiles[0].contents)
 }else{
 response.writeHead(200,{'Content-Type':'text/html'})
 response.end(`<!doctype html><html lang="en"><title>FreeWorld · Strata gallery</title>
 <style>body{margin:0;background:#bcdde2}nav{position:absolute;display:flex;gap:12px;flex-wrap:wrap;align-items:center;padding:10px;background:#153736ed;color:white;font:14px system-ui} select{min-height:36px;border:0;border-radius:7px;padding:4px}canvas{display:block;touch-action:none}</style>
 <nav>FreeWorld · Local preview</nav><script type=module src="/gallery.js"></script></html>`)
 }
})
await new Promise<void>(resolve=>server.listen(fixtures?0:4177,'127.0.0.1',resolve))
const url='http://127.0.0.1:'+server.address().port+'/'
console.log(url)
if(fixtures){
const output=(process.env.FW_OUT??'verification/evidence/strata-v1').replace(/\/?$/,'/')
fs.mkdirSync(output,{recursive:true})
const gpuMode=process.env.FW_GPU??'swiftshader'
const gpuArgs=gpuMode==='hardware-vulkan'
 ? ['--use-gl=angle','--use-angle=vulkan','--enable-gpu','--ignore-gpu-blocklist']
 : gpuMode==='hardware-gl'
 ? ['--use-gl=angle','--use-angle=gl','--enable-gpu','--ignore-gpu-blocklist']
 : ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']
const browser=await chromium.launch({channel:'chromium',args:gpuArgs})
try{
const viewport={width:800,height:500}
const p=await browser.newPage({viewport})
const errors=[]
p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text())}})
const reports=[]
async function open(params:string){
 await p.goto(url+'?'+params)
 await p.waitForFunction(()=>window.report)
 await p.locator('nav').evaluate(el=>el.hidden=true)
 await p.locator('nav').evaluate(el=>el.style.display='none')
 assert.deepEqual(errors,[])
}
for(const [name,params] of Object.entries({
 forest:'Place=forest',original:'Place=forest&Style=Original',town:'Place=town&Light=Dawn',workshop:'Place=workshop',river:'Place=river&Seed=00112233445566778899aabbccddeeff',
 terraces:'Place=cliff&Style=strata-terrace-1',far:'Place=forest&LOD=2',meadow:'Place=meadow',beach:'Place=beach',desert:'Place=desert',snow:'Place=snow',cliff:'Place=cliff',settlement:'Place=settlement&Light=Dusk',
})){
 await open(params)
 const report=await p.evaluate(()=>window.report)
 console.log(name,report.templates)
 reports.push({name,...report})
 await p.screenshot({path:output+name+'.jpg',quality:90})
}
const runs=[]
for(const count of [1,8,16,32,64,100]){
 await open('Place=plaza&actors='+count)
 for(let repeat=0;repeat<(full?repeats:1);repeat++){
 await p.waitForTimeout(full?30000:400)
 const run=await p.evaluate(async duration=>{
 const samples=[]
 let start=0,previous=0
 await new Promise(resolve=>requestAnimationFrame(function measure(time){
 if(previous)samples.push(time-previous)
 else start=time
 previous=time
 if(time-start<duration||samples.length<10)requestAnimationFrame(measure)
 else resolve(null)
 }))
 samples.sort((a,b)=>a-b)
 const percentile=q=>samples[Math.ceil(q*samples.length)-1]
 return {...window.report,elapsedMs:previous-start,frames:samples.length,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99)}
 },full?120000:1400)
 console.log(count,run.actors.visible,run.p95)
 assert.equal(run.actors.visible,count)
 runs.push(run)
 }
}
await p.screenshot({path:output+'plaza.jpg',quality:90})
const gpu=await p.evaluate(()=>{const gl=document.querySelector('canvas').getContext('webgl2');const ext=gl.getExtension('WEBGL_debug_renderer_info');return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown'})
fs.writeFileSync(output+'gallery.json',JSON.stringify({viewport,dpr:1,browser:browser.version(),gpu,os:os.platform(),cpu:os.cpus()[0].model,ram:os.totalmem(),full,reports,runs},null,2)+'\n')
}finally{await browser.close();server.close()}
}
