import {prepareSurface} from '../terrain/prepare.ts'

self.onmessage=({data:{chunk,lod}})=>{
 const start=performance.now()
 const surface=prepareSurface(chunk,lod)
 const buffers=new Set<ArrayBuffer>()
 for(const layer of Object.values(surface))for(const array of Object.values(layer)){
 if(ArrayBuffer.isView(array))buffers.add(array.buffer as ArrayBuffer)
 }
 self.postMessage({surface,ms:performance.now()-start},{transfer:[...buffers]})
}
