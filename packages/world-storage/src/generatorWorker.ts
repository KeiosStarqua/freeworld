// Worker entry. The bootstrap port provides exactly the site's pinned WASM.
import {WorldGenerator} from './generator.ts'
let generator:Promise<WorldGenerator>
self.onmessage=async({data})=>{
 if(data.wasm){generator=WorldGenerator.fromBytes(data.wasm);return}
 const {id,world,cx,cz}=data
 try{
 const chunk=(await generator).chunk(world,cx,cz)
 self.postMessage({id,chunk},{transfer:[chunk.heights.buffer,chunk.biomes.buffer,chunk.water.buffer,chunk.materials.buffer]})
 }catch{self.postMessage({id})}
}
