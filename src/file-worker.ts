import {parseProject,serialize,type Project} from './model'
import {archiveSnapshot} from './archive'
let last:Project|undefined
const reply=(message:any,transfers:Transferable[]=[])=>{(self as unknown as Worker).postMessage(message,transfers)}
self.onmessage=async({data:d})=>{
 const {id}=d
 try{
  if(d.text!==undefined){
   const project=parseProject(d.text)
   reply({id,project})
   return
  }
  last=archiveSnapshot(last,d)
  const source=serialize(last,d.view)
  const blob=new Blob([source])
  if(blob.size>256*1024*1024)throw Error('工程解压后超过 256 MiB，请分为多个工程保存')
  const stream=blob.stream().pipeThrough(new CompressionStream('gzip'))
  const buffer=await new Response(stream).arrayBuffer()
  reply({id,bytes:new Uint8Array(buffer)},[buffer])
 }catch(e){reply({id,error:(e as Error).message})}
}
