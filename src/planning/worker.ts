import {roadBudget,type SamplingContext} from '../agent-sample'
import {gradedCells} from '../../engine/index.ts'
import {setPacks} from '../../world/packs.cjs'
import {indexHistory,restorePreview} from '../baseline'
import {previewNature,inspectNature,previewRasters} from '../terrain/plan'
import {key} from '../model'
import {SceneIndex} from '../spatial'
import {verifySite} from '../urban/evidence'
import {previewNetwork} from '../transport/plan'
import {previewStyle} from '../styles/preview'
import {planDistrict,replanDistrict} from '../urban/plan'
import type {PlanOptions} from '../urban/types'
import type {Batch,Request,Response,Start} from './protocol'

const send=(message:Response)=>postMessage(message)
const pending=new Map<number,(entries:Batch)=>void>()
let seq=0

// A worker has one active candidate at a time. Reads are routed back to
// the editor's open world, so this worker cannot open files or edit saves.
const read:SamplingContext['readChunks']=async(coords,detail)=>{
 const data:Batch=[]
 const size=detail?8:32
 for(let start=0;start<coords.length;start+=size){
  const id=++seq
  const entries=await new Promise<Batch>(resolve=>{
   pending.set(id,resolve)
   send({kind:'read',id,coords:coords.slice(start,start+size),detail})
  })
  data.push(...entries)
 }
 return data
}
async function plan({project,world,op,packs}:Start){
 setPacks(packs??[])
 const history=indexHistory(op.kind==='verify'?[]:project.patches)
 const hidden=new Set(project.objects.filter(o=>o.hidden).map(o=>o.id))
 const ctx:SamplingContext={
  project,world,index:new SceneIndex(project.objects),readChunks:read,
  restore(c){
   if(world)restorePreview(c,history.get(key(c.cx,c.cz)),hidden,project.zones,world.minY)
  }
 }
 const onProgress=(stage:string,done:number,total:number)=>send({kind:'progress',stage,done,total})
 if(op.kind==='network'){
  send({kind:'network',preview:await previewNetwork(ctx,op.spec,{onProgress})})
  return
 }
 if(op.kind==='nature'){
  const preview=await previewNature(ctx,op.request,{onProgress})
  const {before,after}=await previewRasters(ctx,op.request,preview,{onProgress},op.y,op.before)
  send({kind:'nature',preview,before,after})
  return
 }
 if(op.kind==='terrain-inspect'){
  send({kind:'terrain-inspect',view:await inspectNature(ctx,op.area,op.inspect,{onProgress},op.candidate)})
  return
 }
 if(op.kind==='verify'){
  await verifySite(ctx,op.evidence,{onProgress})
  send({kind:'verified'})
  return
 }
 if(op.kind==='style'){
  send({kind:'style',preview:await previewStyle(ctx,op.request,{onProgress})})
  return
 }
 const options:PlanOptions={
  relief:true,
  onProgress,
  onSurvey(survey){
   const {area,landscape}=op.kind==='plan'?op.spec:op.previous.spec
   const {minX,minZ,maxX,maxZ}=area
   const mask=new Uint8Array((maxX-minX+1)*(maxZ-minZ+1))
   let i=0
   for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
    const c=survey.at(x,z)
    mask[i++]=c.y===null?1:c.water?2:c.buffer?3:c.blocked?4:0
   }
   // The diagram should show the actual narrowing, interruption at
   // crossings, and the two separate carriageways of a planted median.
   if(landscape?.kind==='median'){
    const road=project.objects.find(o=>o.id===landscape.targetId)
    if(road?.kind==='road'&&road.network&&mask.length*road.network.crossings.length<=32_000_000){
     const clip={...area,minY:project.ground,maxY:project.ground}
     roadBudget(8_000_000)([road],clip)
     for(const c of gradedCells([road],clip)){
      const j=(c.z-minZ)*(maxX-minX+1)+c.x-minX
      if(mask[j]!==4)mask[j]=c.crossing?c.state.includes('white')?8:6:
       c.kind==='green'?5:c.kind==='sidewalk'||c.kind==='path'?7:6
     }
    }
   }
   send({kind:'survey',mask})
  }
 }
 const candidate=op.kind==='plan'?await planDistrict(ctx,op.spec,options):await replanDistrict(ctx,op.previous,op.edit,options)
 send({kind:'result',candidate})
}
self.onmessage=({data}:MessageEvent<Request>)=>{
 if(data.kind==='chunks'){
  pending.get(data.id)?.(data.chunks)
  pending.delete(data.id)
 }else void plan(data).catch(e=>send({kind:'error',message:(e as Error).message}))
}
