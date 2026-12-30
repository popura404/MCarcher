import {randomUUID} from 'node:crypto'
import {fillStreets} from '../src/infill/types'
import type {World} from '../world/index.cjs'
import type {Project} from '../src/model'
import {cleanName} from '../src/design-limits'
import {planDistrict,replanDistrict} from '../src/urban/plan'
import {interpretDistrictAt} from '../src/urban/intent'
import {verifySite} from '../src/urban/evidence'
import {choiceNotes} from '../src/city/comparison'
import {districtProject} from '../src/urban/stage'
import type {DistrictCandidate,DistrictRevision,DistrictSpec} from '../src/urban/types'
import {sampling} from './map'

export type Context={project:Project,world?:World,signal:AbortSignal}

export async function refresh({world,project,signal}:Context){
 signal.throwIfAborted()
 if(!world){
  if(project.world)throw Error('请重新关联原存档后再规划')
  return
 }
 const ref=project.world,{minY,maxY}=world.info
 await world.invalidate()
 signal.throwIfAborted()
 const info=world.info
 if(!ref||info.dataVersion!==3465||ref.dataVersion!==info.dataVersion||ref.name!==info.name||
    ref.dimension!==info.dimension||minY!==info.minY||maxY!==info.maxY)
  throw Error('存档名称、高度、版本或维度不匹配，请重新核对关联世界')
}

// Never put chunk contents, file names, catalogs or live candidate objects on
// the wire. Keep review identifiers in a namespace separate from planId.
function report(c:DistrictCandidate,districtId:string){
 const {spec,network,placed,shortfall,access,items,lots,batches,ready,survey,issues,ids}=c
 const {buildings,...counts}=access
 return structuredClone({
  ...(c.fill?{fill:{...(c.spec.fill?.mode==='replay'?{readOnly:true}:{}),estimate:c.fill.estimate,parcels:c.fill.parcels,yardObjects:fillStreets(c.fill).reduce((n,s)=>n+s.links.length,0),
   estates:c.fill.estates.map(r=>({key:r.spec.estate.key,revisit:r.groups[0][0],area:r.spec.area})),
   parks:c.fill.landscapes.map(r=>({key:r.spec.key,area:r.area}))}}:{}),
  ...(c.landscape?{landscape:{kind:c.landscape.record.spec.kind,key:c.landscape.record.spec.key,trees:c.landscape.trees,
   registeredTrees:c.landscape.registeredTrees,treesComplete:c.landscape.treesComplete,
   shrubs:c.landscape.shrubs,paths:c.landscape.paths,furniture:c.landscape.furniture,target:c.landscape.target,
   skippedCount:c.landscape.skippedCount,skipped:c.landscape.skipped,truncated:c.landscape.skippedCount>c.landscape.skipped.length,
   coverage:c.landscape.coverage,width:c.landscape.width,objects:c.landscape.record.links.map(({key,id})=>({key,id}))}}:{}),
  ...(c.street?{street:{trees:c.street.trees,registeredTrees:c.street.registeredTrees,treesComplete:c.street.treesComplete,
   shrubs:c.street.shrubs,furniture:c.street.furniture,target:c.street.target,
   skippedCount:c.street.skippedCount,skipped:c.street.skipped,truncated:c.street.skippedCount>c.street.skipped.length,
   coverage:c.street.coverage,width:c.street.width,objects:c.street.record.links.map(({key,id})=>({key,id}))}}:{}),
  ...(c.estate?{estate:{groups:c.estate.record.groups,metrics:c.estate.metrics,wallIds:c.estate.record.wallIds,
   pathIds:c.estate.record.pathIds,exit:c.estate.evidence,removed:c.estate.removed}}:{}),
  ...(c.city?{city:{
   algorithm:c.city.record.algorithm,variant:c.city.record.variant,locks:c.city.locks,
   before:c.city.before,scores:c.city.scores,decisions:choiceNotes(c.city.scores),stages:['site','land','banks','network','lots','buildings','finish'],
   layers:c.city.layers.map(({id,stage,stats})=>({id,stage,columns:stats.columns,changed:stats.changed,
    biomes:stats.biomes,chunks:stats.chunks,batches:stats.batches.length})),
   routeCount:c.city.routes.length,routesTruncated:c.city.routes.length>256,
   routes:c.city.routes.slice(0,256).map(r=>r.roads.length>64?
    {...r,roadCount:r.roads.length,roadsTruncated:true,roads:r.roads.slice(0,64)}:r),
   dependencyCount:c.city.record.links.length,dependenciesTruncated:c.city.record.links.length>512,
   dependencies:c.city.record.links.slice(0,512).map(({id,needs,lot,stage})=>({id,lot,stage,needs:needs.slice(0,32),total:needs.length}))
  }}:{}),
  districtId,ready,spec,survey,placed,shortfall,batches,construction:c.construction,alternatives:c.alternatives,
  ...(spec.shaded?{shadedStreet:{shopfronts:placed.residential*4,trees:lots.reduce((n,l)=>n+(l.trees?.length??0),0)}}:{}),
  diff:c.diff,lockLotIds:c.lockLotIds,lockAreas:c.lockAreas,
  connected:network.connected,joins:network.joins,deadEnds:network.deadEnds,
  roads:network.roads.map(({id,role,grade,dependsOn,detour,road})=>({
   id,objectId:ids[id],role,grade,dependsOn,detour,...(road.network?{level:road.network.grade,points:road.network.controls.slice(0,64),controls:road.network.controls.length,
    spans:road.network.spans.slice(0,32).map(s=>({from:s.from,to:s.to,kind:s.kind}))}:{points:road.points}),width:road.width,sidewalk:road.sidewalk,
   material:road.material,sidewalkMaterial:road.sidewalkMaterial,lamps:road.lamps,foundation:road.foundation
  })),
  lots:lots.map(l=>({...l,objectId:l.buildingId?ids[l.buildingId]:undefined})),
  buildings:items.filter(o=>o.kind==='building').map(o=>c.city||c.estate||c.fill?
   {id:o.id,name:cleanName(o.name),style:o.style,x:o.x,y:o.y,z:o.z,width:o.width,depth:o.depth,floors:o.floors,
    rotation:o.rotation,assembly:o.assembly,wall:o.wall,roof:o.roof,floor:o.floor}:{...o,name:cleanName(o.name)}),
  access:{...counts,buildings:buildings.map(({id,status,entry,openWidth,entryWidth,target,roadId,distance})=>
   ({id,status,entry,openWidth,entryWidth,target,roadId,distance}))},
  issueCount:issues.length,issuesTruncated:issues.length>128,issues:issues.slice().sort((a,b)=>Number(b.level==='error')-Number(a.level==='error')).slice(0,128),
  hint:'仅试算。确认前可用 inspect_district 按对象编号查看详细通路。应用只修改草稿，保存和导出须另行发起。'
 })
}

export class DistrictReviews {
 private readonly reviews=new Map<string,DistrictCandidate>()
 clear(){this.reviews.clear()}
 expirePack(ref:string){
  const prefix=ref.slice(0,ref.indexOf('/')+1)
  for(const [id,c] of this.reviews)if((c.spec.estate?.generator??c.spec.parameterPack)?.ref.startsWith(prefix))this.reviews.delete(id)
 }
 get(id:string){
  const c=this.reviews.get(id)
  if(!c)throw Error('街区候选已过期或已取消，请重新规划')
  return c
 }
 async interpret(ctx:Context,prompt:string,base?:Partial<DistrictSpec>,districtId?:string,reply?:string){
  const prev=districtId===undefined?undefined:this.get(districtId)
  if(prev&&!prev.ready)throw Error('请选取一份已通过复核的街区候选')
  if(prev&&base)throw Error('局部重算请沿用原方案的选区与接点，不要另传 base')
  return structuredClone(await interpretDistrictAt(sampling(ctx),prompt,base,prev,reply,{signal:ctx.signal}))
 }
 async revise(ctx:Context,districtId:string,edit:DistrictRevision,check:(spec:DistrictSpec)=>void){
  const previous=this.get(districtId)
  await refresh(ctx)
  const candidate=await replanDistrict(sampling(ctx),previous,edit,{signal:ctx.signal})
  ctx.signal.throwIfAborted()
  check(candidate.spec)
  if(this.get(districtId)!==previous)throw Error('原街区方案已变更，请重新试算')
  return this.store(candidate)
 }
 async preview(ctx:Context,params:unknown,check:(spec:DistrictSpec)=>void){
  await refresh(ctx)
  const candidate=await planDistrict(sampling(ctx),params,{signal:ctx.signal})
  ctx.signal.throwIfAborted()
  check(candidate.spec)
  return this.store(candidate)
 }
 private store(candidate:DistrictCandidate){
  const id=randomUUID()
  const result=report(candidate,id)
  if(this.reviews.size>=4){
   const discarded=[...this.reviews].find(([,review])=>!review.ready)
   this.reviews.delete(discarded?.[0]??this.reviews.keys().next().value!)
  }
  this.reviews.set(id,candidate)
  return result
 }
 cancel(id:string){
  this.get(id)
  this.reviews.delete(id)
  return {cancelled:true,districtId:id}
 }
 async accept(ctx:Context,id:string,confirm:unknown,check:()=>void){
  if(confirm!==true)throw Error('须复核整片街区并显式设置 confirm=true')
  const c=this.get(id)
  if(!c.ready)throw Error('街区方案未通过复核，请调整参数后重新规划')
  await refresh(ctx)
  try{await verifySite(sampling(ctx),c.evidence,{signal:ctx.signal})}
  catch(e){this.reviews.delete(id);throw e}
  ctx.signal.throwIfAborted()
  check()
  if(this.get(id)!==c)throw Error('街区候选已变更，请重新规划')
  const next=districtProject(ctx.project,c)
  const existing=new Set(ctx.project.objects.map(o=>o.id))
  const ids=new Set(next.objects.map(o=>o.id))
  return {next,result:{applied:true,districtId:id,
   objectIds:c.items.map(o=>o.id),added:c.items.filter(o=>!existing.has(o.id)).length,
   ...(c.spec.revisit||c.street||c.landscape?{reviewed:c.items.length,removed:ctx.project.objects.filter(o=>!ids.has(o.id)).length}:{}),placed:c.placed,batches:c.batches.length,saveRequired:true}}
 }
}
