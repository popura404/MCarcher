import type {NatureRequest,NaturePreview} from '../terrain/plan'
import type {Inspection} from '../terrain/inspect'
import type {Bounds} from '../model'
import type {NetworkSpec} from '../transport/request'
import {invoke} from '../api'
import {generatorSnapshot} from '../estate/generators'
import type {Viewport} from '../viewport'
import type {DistrictCandidate,DistrictRevision,DistrictSpec,PlanOptions} from '../urban/types'
import type {StyleRequest} from '../styles/types'
import type {Completion,Operation,Request,Response} from './protocol'

type Options=Pick<PlanOptions,'signal'|'onProgress'>&{onMask?:(mask:Uint8Array)=>void}
// Only lend a successfully completed worker to local terrain requests. An
// interrupted request destroys its worker, so late messages cannot be reused.
let warm:Worker|undefined,expire=0
function acquire(local:boolean){
 if(local&&warm){
  const io=warm;warm=undefined;clearTimeout(expire)
  return io
 }
 return new Worker('planning/worker.js')
}
function release(io:Worker){
 io.onmessage=io.onerror=null
 warm?.terminate();clearTimeout(expire)
 warm=io
 expire=window.setTimeout(()=>{warm?.terminate();warm=undefined},15000)
}
async function runInWorker(vp:Viewport,op:Operation,{signal,onProgress,onMask}:Options){
 const {world,project}=vp,serial=world?.serial
 function check(){
  signal?.throwIfAborted()
  if(vp.project!==project||vp.world!==world||vp.world?.serial!==serial||vp.original)throw Error('工程或存档已变化，请重新预览')
 }
 check()
 if(project.world&&!world)throw Error('请先重新关联存档，再进行预览')
 if(world){
  onProgress?.('重新读取存档',0,1)
  const {serial,name,dimension,dataVersion,minY,maxY}=world
  await invoke('refresh',{serial,expected:{name,dimension,dataVersion,minY,maxY}})
  check()
 }
 const local=!world&&(op.kind==='nature'||op.kind==='terrain-inspect')
 const io=acquire(local)
 let success=false
 const send=(request:Request,buffers:Transferable[]=[])=>io.postMessage(request,buffers)
 try{
  const done=await new Promise<Completion>((resolve,reject)=>{
   signal?.addEventListener('abort',()=>reject(signal.reason),{once:true})
   io.onerror=e=>{e.preventDefault();reject(Error('复核线程异常，请重新预览。'+e.message))}
   io.onmessage=async({data}:MessageEvent<Response>)=>{
    try{
     check()
     if(data.kind==='error')throw Error(data.message)
     if(data.kind==='network'||data.kind==='nature'||data.kind==='terrain-inspect'||data.kind==='result'||data.kind==='verified'||data.kind==='style')return resolve(data)
     if(data.kind==='survey'){onMask?.(data.mask);return}
     if(data.kind==='progress'){onProgress?.(data.stage,data.done,data.total);return}
     if(!world||data.coords.length>(data.detail?8:32))throw Error('读取区块的请求无效')
     const chunks=await vp.readChunks(data.coords,data.detail)
     check()
     // IPC returns private copies. Transfer only these, never viewport tiles.
     const buffers=new Set<ArrayBuffer>()
     for(const c of chunks)if(c&&!('error' in c)){
      for(const a of [c.heights,c.top,c.colors,...(c.biomes??[]).map(s=>s.cells),...(c.sections??[]).map(s=>s.blocks)])
       if(a.buffer instanceof ArrayBuffer)buffers.add(a.buffer)
     }
     send({kind:'chunks',id:data.id,chunks},[...buffers])
    }catch(e){reject(e)}
   }
   // Verification reads original chunks and needs no models or patch history.
   const snapshot=op.kind==='verify'?{...project,objects:[],patches:[],catalog:undefined}:project
   const recipe=op.kind==='plan'?op.spec:op.kind==='revise'?op.previous.spec:undefined
   const pin=recipe?.estate?.generator??recipe?.parameterPack
   send({kind:'start',op,project:{...snapshot,library:[]},
    ...(pin?{packs:generatorSnapshot(pin.ref)}:{}),
    world:world&&{minY:world.minY,maxY:world.maxY,serial:world.serial}})
  })
  success=true
  return done
 }finally{if(success&&local&&!signal?.aborted)release(io);else io.terminate()}
}

export async function natureInWorker(vp:Viewport,request:NatureRequest,options:Options,y?:number,before?:Bounds){
 const result=await runInWorker(vp,{kind:'nature',request,y,before},options)
 if(result.kind!=='nature')throw Error('未收到自然图层，请重新试算')
 return result
}
export async function inspectInWorker(vp:Viewport,area:Bounds,inspect:Inspection,options:Options,candidate?:NaturePreview){
 const result=await runInWorker(vp,{kind:'terrain-inspect',area,inspect,candidate},options)
 if(result.kind!=='terrain-inspect')throw Error('未收到地形取样，请重试')
 return result.view
}
export async function networkInWorker(vp:Viewport,spec:NetworkSpec,options:Options){
 const result=await runInWorker(vp,{kind:'network',spec},options)
 if(result.kind!=='network')throw Error('未收到路网试算结果，请重试')
 return result.preview
}
export async function planInWorker(vp:Viewport,spec:DistrictSpec,options:Options){
 const result=await runInWorker(vp,{kind:'plan',spec},options)
 if(result.kind!=='result')throw Error('未收到规划结果，请重新规划')
 return result.candidate
}
export async function replanInWorker(vp:Viewport,previous:DistrictCandidate,edit:DistrictRevision,options:Options){
 const result=await runInWorker(vp,{kind:'revise',previous,edit},options)
 if(result.kind!=='result')throw Error('未收到局部重算结果，请重新试算')
 return result.candidate
}
export async function styleInWorker(vp:Viewport,request:StyleRequest,options:Options){
 const result=await runInWorker(vp,{kind:'style',request},options)
 if(result.kind!=='style')throw Error('未收到风格复核结果，请重新预览')
 return result.preview
}
export async function verifyInWorker(vp:Viewport,candidate:Pick<DistrictCandidate,'evidence'>,options:Options){
 const result=await runInWorker(vp,{kind:'verify',evidence:candidate.evidence},options)
 if(result.kind!=='verified')throw Error('底图复核异常，请重新预览')
}
