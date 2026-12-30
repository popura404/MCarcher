import {changedItems} from './assembly'
import {reviewGreenery} from './streets/guard'
import {bounds,type Item,type Point,type Project} from './model'
import {SceneIndex} from './spatial'
import type {SamplingContext} from './agent-sample'
import {auditDistrict,entryGroups,type DistrictIssue} from './district-audit'
import {checkSupport} from './district-entry'
import {districtSampler,SearchLimit} from './district-sample'
import {affectedSupports} from './entrance-site'
import {supportBox,supportLimit,supportMessage} from './entrance-support'
import {reviewEstateRoads,type EstateRoadReview} from './estate/road-review'

// Probe the two ends of each change separately. Moving across the map
// must not invalidate every entrance in between.
export function affectedBuildings(before:Item[],after:Item[],radius=16,index?:SceneIndex,
 supports=affectedSupports(before,after)){
 const ids=new Set(supports.map(b=>b.id))
 const changes=[...changedItems(before,after),...changedItems(after,before)]
 for(const o of changes){
  if(o.hidden)continue
  const b=bounds(o),pad=radius+1
  const query={minX:b.minX-pad,minZ:b.minZ-pad,maxX:b.maxX+pad,maxZ:b.maxZ+pad}
  const near=({x,y,z}:Point)=>x>=b.minX-radius&&x<=b.maxX+radius&&z>=b.minZ-radius&&z<=b.maxZ+radius&&
   y>=b.minY-5&&y<=b.maxY+5
  index??=new SceneIndex(after)
  for(const v of index.query(query)){
   if(v.hidden||v.kind!=='building'||ids.has(v.id))continue
   if(v===o||entryGroups(v).some(group=>group.lanes.some(l=>l.run.some(near)||l.aisle.length>1&&l.aisle.some(near))))
    ids.add(v.id)
  }
 }
 return [...ids]
}

interface EntryReview {
 state:'not_run'|'partial'|'complete'
 entryOnly:boolean
 estateRoads?:Omit<EstateRoadReview,'affectedIds'>
 greenery?:ReturnType<typeof reviewGreenery>
 affectedIds:string[]
 total:number
 errors:number
 issues:DistrictIssue[]
 supportIssue?:string
 hint?:string
}
export async function assertLinkedSupport(ctx:SamplingContext,before:Item[],signal?:AbortSignal,previous?:Project){
 signal?.throwIfAborted()
 if(!ctx.project.world&&!ctx.world)return
 const sites=affectedSupports(before,ctx.project.objects,previous,ctx.project)
 if(!sites.length)return
 const sampler=districtSampler(ctx,signal)
 const grids=await sampler.sample(sites.map(supportBox))
 try{
  for(const [i,b] of sites.entries()){
   const g=grids[i]
   if(!g)throw new SearchLimit()
   await sampler.overlay(g)
   const issue=checkSupport(g,b)
   if(issue)throw Error(supportMessage(issue))
  }
  sampler.check()
 }catch(error){
  if(error instanceof SearchLimit)throw Error(supportLimit)
  throw error
 }
}
export async function entryReview(ctx:SamplingContext,before:Item[],signal?:AbortSignal):Promise<EntryReview>{
 signal?.throwIfAborted()
 const {objects}=ctx.project
 const prior={...ctx.project,objects:before}
 const greenery=reviewGreenery(prior,ctx.project,signal)
 const roads=await reviewEstateRoads(prior,objects,signal)
 const homes=roads?.affectedIds??[]
 const full=new Set(homes)
 const sites=affectedSupports(before,objects)
 const supports=new Set(sites.map(b=>b.id).filter(id=>!full.has(id)))
 const affected=affectedBuildings(before,objects,16,ctx.index,sites).filter(id=>!full.has(id))
 const ids=affected.slice(0,32)
 const review:EntryReview={state:roads?roads.complete?'complete':'partial':'not_run',entryOnly:!roads,greenery,
  affectedIds:[...homes,...ids].slice(0,32),total:homes.length+affected.length,errors:(roads?.errors??0)+(greenery?.problem?1:0),issues:[]}
 if(roads){
  const {affectedIds,...summary}=roads
  review.estateRoads=summary
  review.hint='已逐院核实指定道路和院门，其他受影响建筑仅检查台基和门内外。'
 }
 if(!ids.length)return review
 if(ctx.project.world&&!ctx.world){
  if(supports.size)review.supportIssue='当前存档离线，台基下方支撑未核实，请重新关联后巡检。'
  return {...review,state:'partial',hint:'当前存档离线，请重新关联后巡检。'}
 }
 const report=await auditDistrict(ctx,{ids},signal,true)
 const failed=report.buildings.find(b=>supports.has(b.id)&&b.supportIssue)
 if(failed)review.supportIssue=failed.supportIssue
 else if(supports.size>ids.length)review.supportIssue='需核验台基的建筑超过 32 个，请分批操作 (SEARCH_LIMIT)'
 const complete=report.complete&&roads?.complete!==false&&ids.length===affected.length
 return {...review,state:complete?'complete':'partial',errors:review.errors+report.summary.fail,issues:report.issues,
  hint:complete?review.hint??'仅检查台基和门内外，请用 inspect_district 检查到人行道的路径。':'部分入口未能确认，请分区复核并检查关联存档。'}
}
