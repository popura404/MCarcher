import type {Project,Bounds,CatalogData} from './model'
import {adapterList} from '../world/adapters.cjs'
import type {trial} from './agent-plan'
import {clearDesignBounds,designSnapshot,withOverlapWarnings} from './agent-snapshot'

export type Report=ReturnType<typeof trial>
type Blocks=CatalogData['blocks']
let running:AbortController|undefined
let worker:Worker|undefined,registry:WeakRef<Blocks>|undefined
let idle:ReturnType<typeof setTimeout>|undefined

function dispose(){
 clearTimeout(idle)
 worker?.terminate()
 worker=undefined
 registry=undefined
}
export function resetDesignCheck(){
 running?.abort()
 dispose()
 clearDesignBounds()
}

export async function checkDesign(text:string,p:Project,area:Bounds|undefined,materials:Record<string,string>,lesson:boolean|string,signal?:AbortSignal):Promise<Report>{
 signal?.throwIfAborted()
 if(running)throw Error('另一个提案正在试算，请稍后重试')
 clearTimeout(idle)
 const task=running=new AbortController()
 return new Promise<Report>((resolve,reject)=>{
  const cancel=()=>task.abort()
  const timer=setTimeout(()=>task.abort(Error('试算超时，请拆分提案')),20000)
  function finish(err:unknown,report?:Report){
   if(running!==task)return
   running=undefined
   clearTimeout(timer)
   signal?.removeEventListener('abort',cancel)
   if(worker){worker.onmessage=null;worker.onerror=null}
   // Never reuse an interrupted worker. Keep at most one small registry
   // warm between closely spaced validation and submission calls.
   if(err||(p.catalog?.blocks.length??0)>20000)dispose()
   else idle=setTimeout(dispose,15000)
   if(report)resolve(report)
   else reject(err)
  }
  task.signal.addEventListener('abort',()=>finish(task.signal.reason),{once:true})
  signal?.addEventListener('abort',cancel,{once:true})
  designSnapshot(text,p,materials,!!lesson,task.signal).then(({project,materials:labels,edits})=>{
   if(task.signal.aborted)return
   const io=worker??=new Worker('agent-check-worker.js')
   const blocks=p.catalog?.blocks
   const reuse=!!blocks&&registry?.deref()===blocks
   if(!reuse&&blocks)project.catalog={names:{},blocks}
   io.onmessage=({data})=>{
    if(task.signal.aborted)return
    if(data.error){finish(Error(data.error));return}
    withOverlapWarnings(data.report,p.objects,edits,task.signal)
     .then(report=>finish(null,report),err=>finish(err))
   }
   io.onerror=()=>finish(Error('试算线程异常，请重新尝试'))
   io.postMessage({text,project,area,materials:labels,lesson,reuse,adapters:lesson?adapterList():undefined})
   registry=blocks?new WeakRef(blocks):undefined
  }).catch(err=>finish(err))
 })
}
