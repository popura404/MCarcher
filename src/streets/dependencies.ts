import {generate,type Emit} from '../../engine/index.ts'
import {drains} from '../../engine/sidewalk.ts'
import {roadBudget} from '../agent-sample'
import {catalogPhysicsChanged,changedLayers} from '../layer-changes'
import {bounds,design,touches,type Bounds,type Point,type Project,type Road} from '../model'
import {streetRecord,streetRepair,streetRoad} from './spec'
import {auditTrees,treeReviewError} from './tree-review'
import type {StreetRecord} from './types'
import {auditBoundWidth} from './width'

interface Issue {
 code:'STREET_BINDING'|'SIDEWALK_WIDTH'|'SIDEWALK_UNKNOWN'|'DRAIN_CONFLICT'
 roadId:string
 message:string
 point?:Point
}
export interface StreetDependencyReview {checked:number,issues:Issue[]}

function affected(before:Project,next:Project){
 const streets=next.streets??[]
 const channels=next.objects.filter((o):o is Road=>o.kind==='road'&&!o.hidden&&drains(o.sidewalkDetail))
 if(!streets.length&&!channels.length)return
 if(before.ground!==next.ground||before.world!==next.world||catalogPhysicsChanged(before,next))return {streets,channels}
 const {old,live,changed}=changedLayers(before.objects,next.objects)
 const boxes:Bounds[]=[]
 for(const id of changed){
  for(const item of [old.get(id),live.get(id)])if(item&&!item.hidden)boxes.push(bounds(item))
 }
 if(before.zones!==next.zones){
  const prior=new Set(before.zones),current=new Set(next.zones)
  for(const z of prior)if(!current.has(z))boxes.push(z)
  for(const z of current)if(!prior.has(z))boxes.push(z)
 }
 const records=new Set(before.streets)
 const checks=streets.filter(r=>{
  const id=r.spec.roadId
  if(!records.has(r)||changed.has(id))return true
  const road=live.get(id)
  if(road?.kind!=='road'||road.hidden)return false
  const walk={...bounds(road),minY:road.points[0].y,maxY:road.points[0].y+2}
  return boxes.some(b=>touches(b,walk))
 })
 const digs=channels.filter(r=>{
  if(changed.has(r.id))return true
  const y=r.points[0].y,bed={...bounds(r),minY:y-2,maxY:y-1}
  return boxes.some(b=>touches(b,bed))
 })
 if(checks.length||digs.length)return {streets:checks,channels:digs}
}

export const needsStreetReview=(before:Project,next:Project)=>!!affected(before,next)

// A channel is a cut in the road's own foundation. Do not infer that an
// occupied cellar, protected space or terrain is free from its final cover.
function inspectChannel(p:Project,road:Road,signal?:AbortSignal):Issue|undefined{
 const y=road.points[0].y,bed={...bounds(road),minY:y-2,maxY:y-1}
 const error=(why:string,point?:Point):Issue=>({code:'DRAIN_CONFLICT',roadId:road.id,point,
  message:'道路 '+road.id+' 的边沟'+why+(point?' ('+[point.x,point.y,point.z].join(', ')+')':'')+'。请调整路段或取消边沟。'})
 if(p.world||y< -62||y>319)return error('无法核实地下空间')
 const w=bed.maxX-bed.minX+1,n=w*(bed.maxZ-bed.minZ+1)
 const dense=error('检查超出预算')
 if(n*3>500000||p.objects.length>32768||p.zones.length>32768)return dense
 const others=p.objects.filter(o=>o.id!==road.id&&!o.hidden&&touches(bounds(o),bed))
 const zones=p.zones.filter(z=>touches(z,bed))
 if(!others.length&&!zones.length)return
 const channel=new Uint8Array(n),index=(x:number,z:number)=>(z-bed.minZ)*w+x-bed.minX
 let work=0,point:Point|undefined
 try{
  const top={...bed,minY:y,maxY:y}
  const charge=roadBudget()
  charge([road],top)
  charge(others,bed)
  const read:Emit=()=>{}
  read.roadSurface=s=>{if(s.drain)channel[index(s.x,s.z)]=1}
  generate([road],read,top)
  for(const b of [...zones,...others.map(bounds)]){
   const x0=Math.max(b.minX,bed.minX),x1=Math.min(b.maxX,bed.maxX)
   const z0=Math.max(b.minZ,bed.minZ),z1=Math.min(b.maxZ,bed.maxZ)
   if((work+=(x1-x0+1)*(z1-z0+1))>1000000)return dense
  }
  for(const b of zones)for(let z=Math.max(b.minZ,bed.minZ);z<=Math.min(b.maxZ,bed.maxZ);z++)
   for(let x=Math.max(b.minX,bed.minX);x<=Math.min(b.maxX,bed.maxX);x++)
    if(channel[index(x,z)])return error('经过地下保护区',{x,y:Math.max(bed.minY,b.minY),z})
  const check:Emit=(x,h,z)=>{
   if(!(work++%512))signal?.throwIfAborted()
   if(work>3000000)throw Error()
   if(!point&&channel[index(x,z)])point={x,y:h,z}
  }
  design(others,check,bed)
  if(point)return error('与地下结构重叠',point)
 }catch{
  signal?.throwIfAborted()
  return dense
 }
}

function location(p:Project,r:StreetRecord,road:Road){
 if(touches(r.area,bounds(road)))return true
 return p.estates?.some(e=>e.spec.estate.gates[0].targetRoadIds[0]===road.id&&touches(e.spec.area,r.area))
}

function inspect(p:Project,r:StreetRecord,signal?:AbortSignal):Issue|undefined{
 const {roadId,clearWidth}=r.spec
 const repair=streetRepair(p,r.spec)
 if(repair)return {code:'STREET_BINDING',roadId,message:repair}
 const road=streetRoad(p,roadId)
 if(!location(p,r,road))return {code:'STREET_BINDING',roadId,point:road.points[0],
  message:'道路 '+roadId+' 已离开登记范围及关联院落。请恢复道路、改绑或解除绿化关联。'}
 const width=auditBoundWidth(p,road,r,clearWidth,signal)
 if(width.passed)return
 const issue=width.sides.find(a=>!a.passed&&a.minimum===width.minimum)??width.sides.find(a=>!a.passed)
 const point=issue?.point
 const where=point?' ('+[point.x,point.y,point.z].join(', ')+')':''
 const side=issue?.side==='right'?'右':'左'
 const why=width.complete?side+'侧净宽 '+width.minimum+' 格，要求 '+clearWidth+' 格':'净宽未能核实'
 return {code:width.complete?'SIDEWALK_WIDTH':'SIDEWALK_UNKNOWN',roadId,point,
  message:'道路 '+roadId+' '+why+where+'。'+(issue?.reason??'请加宽人行道或移开障碍。')}
}

// Run once on the final ordered scene: a replacement in the same edit can
// restore a clear path. Old, unrelated or orphaned records remain editable.
export function reviewStreets(before:Project,next:Project,signal?:AbortSignal):StreetDependencyReview|undefined{
 signal?.throwIfAborted()
 const records=affected(before,next)
 if(!records)return
 const review:StreetDependencyReview={checked:0,issues:[]}
 for(const road of records.channels){
  signal?.throwIfAborted()
  const issue=inspectChannel(next,road,signal)
  review.checked++
  if(issue)review.issues.push(issue)
  if(review.issues.length>=32)return review
 }
 for(const r of records.streets){
  signal?.throwIfAborted()
  const issue=inspect(next,r,signal)
  review.checked++
  if(issue)review.issues.push(issue)
  if(review.issues.length>=32)break
 }
 return review
}
export const streetReviewError=(review?:StreetDependencyReview)=>review?.issues[0]?.message

/** Ownership only. Neither detachment nor rebinding removes, moves, unlocks
 * or repaints an object. Existing IDs, manual layers and digests survive. */
export function changeStreetBinding(p:Project,roadId:string,targetRoadId?:string,signal?:AbortSignal):Project{
 signal?.throwIfAborted()
 const r=streetRecord(p,roadId)
 if(!r)throw Error('未找到道路 '+roadId+' 的街道绿化记录')
 if(targetRoadId===undefined){
  const streets=p.streets!.filter(v=>v!==r)
  if(streets.length)return {...p,streets}
  const {streets:removed,...rest}=p
  return rest
 }
 if(streetRecord(p,targetRoadId))throw Error('目标道路已有绿化记录，请选择其他道路')
 streetRoad(p,targetRoadId)
 const replacement={...r,spec:{...r.spec,roadId:targetRoadId}}
 const next={...p,streets:p.streets!.map(v=>v===r?replacement:v)}
 const issue=inspect(next,replacement,signal)
 if(issue)throw Error(issue.message)
 const problem=treeReviewError(auditTrees(next,replacement,signal))
 if(problem)throw Error(problem)
 return next
}
