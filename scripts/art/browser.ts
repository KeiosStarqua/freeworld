import {chromium} from '@playwright/test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const out=(process.env.FW_OUT??'verification/evidence/strata-v1').replace(/\/?$/,'/')
fs.mkdirSync(out,{recursive:true})
const gpuMode=process.env.FW_GPU??'swiftshader'
const gpuArgs=gpuMode==='hardware-vulkan'
 ? ['--use-gl=angle','--use-angle=vulkan','--enable-gpu','--ignore-gpu-blocklist']
 : gpuMode==='hardware-gl'
 ? ['--use-gl=angle','--use-angle=gl','--enable-gpu','--ignore-gpu-blocklist']
 : ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']
const browser=await chromium.launch({channel:'chromium',args:gpuArgs})
try{
for(const mobile of [false,true]){
 const p=await browser.newPage({viewport:mobile?{width:390,height:800}:{width:960,height:540},hasTouch:mobile,reducedMotion:mobile?'reduce':'no-preference'})
 const errors:string[]=[]
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text())}})
 if(mobile)await p.addInitScript(()=>{Object.defineProperty(window,'Worker',{value:undefined})})
 await p.goto(pathToFileURL('artifacts/web/FreeWorld.html').href+'?fwtest')
 await p.locator('[data-start=solo]').click({timeout:4000}).catch(()=>{})
 await p.locator('#welcomeSkip').click({timeout:4000}).catch(()=>{})
 await p.locator('[data-testid=hud]').waitFor({timeout:60000})
 const idle=async()=>p.waitForFunction(()=>{const s=window.__fwScene?.stats();return s?.chunks.chunks===25&&!s.scheduler.busy},null,{timeout:90000})
 await p.evaluate(()=>window.__fwScene.setStyle('strata'))
 await idle()
 const stats=()=>p.evaluate(()=>window.__fwScene.stats())
 const first=await stats()
 console.log(first.counters,first.resources)
 assert.equal(first.counters.failedChunks,0)
 assert.equal(first.counters.workerJobs>0,!mobile)
 assert.equal(first.counters.workerFailures,0)
 const name=mobile?'touch':'solo'
 await p.screenshot({path:out+name+'.jpg'})
 if(mobile){
  await p.touchscreen.tap(154,342)
  assert(first.reducedMotion)
 }else{
 const start=await p.evaluate(()=>window.__fwScene.info().pos)
 for(let i=0;i<10;i++){
   await p.evaluate(i=>{window.__fwScene.setStyle(i%2?'strata':'original');window.__fwScene.setQuality(i%3?5:0)},i)
   await idle()
 }
 assert.deepEqual(await p.evaluate(()=>window.__fwScene.info().pos),start)
 assert.equal((await stats()).counters.requests,first.counters.requests)
 const lost=await p.evaluate(()=>{const gl=document.querySelector('canvas#game').getContext('webgl2');const ext=gl.getExtension('WEBGL_lose_context');if(!ext)return false;ext.loseContext();setTimeout(()=>ext.restoreContext(),400);return true})
 if(lost){await p.waitForFunction(()=>window.__fwScene.stats().context.restored>0);await idle()}
 }
 const final=await stats()
 assert.deepEqual(errors,[])
 const gpu=await p.evaluate(()=>{const c=document.querySelector('canvas');const gl=c?.getContext('webgl2');const ext=gl?.getExtension('WEBGL_debug_renderer_info');return ext&&gl?{vendor:gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),renderer:gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}:null})
 fs.writeFileSync(out+name+'.json',JSON.stringify({browser:browser.version(),gpuMode,mobile,gpu,first,final},null,2)+'\n')
 await p.close()
}
}finally{await browser.close()}
