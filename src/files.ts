import type {Project,View} from './model'
import {archiveDelta} from './archive'
let last:Project|undefined
let worker:Worker|undefined
let sequence=0
const pending=new Map<number,{resolve:(v:any)=>void,reject:(e:Error)=>void}>()
function send(message:object){
 if(!worker){
  worker=new Worker('file-worker.js')
  worker.onerror=e=>{
   for(const t of pending.values())t.reject(Error(e.message))
   pending.clear();worker?.terminate();worker=undefined;last=undefined
  }
  worker.onmessage=({data})=>{
   const task=pending.get(data.id);if(!task)return
   pending.delete(data.id)
   if(data.error)task.reject(Error(data.error));else task.resolve(data)
  }
 }
 const id=++sequence
 return new Promise<any>((resolve,reject)=>{
  pending.set(id,{resolve,reject})
  try{worker!.postMessage({...message,id})}catch(e){pending.delete(id);reject(e)}
 })
}
export function releaseProject(){
 last=undefined
 if(!pending.size){worker?.terminate();worker=undefined}
}
export async function decodeFile(text:string):Promise<Project&{view:View}>{
 return (await send({text})).project
}
export async function encodeFile(p:Project,view:View):Promise<Uint8Array>{
 const future=send({...archiveDelta(last,p),view})
 last=p
 try{return (await future).bytes}catch(e){last=undefined;throw e}
}
