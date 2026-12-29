import {changedItems} from './assembly'
import {bounds,type Item,type Point} from './model'
import {SceneIndex} from './spatial'
import type {SamplingContext} from './agent-sample'
import {auditDistrict,entryGroups,type DistrictIssue} from './district-audit'
import {reviewEstateRoads,type EstateRoadReview} from './estate/road-review'

// Probe the two ends of each change separately. Moving across the map
// must not invalidate every entrance in between.
export function affectedBuildings(before:Item[],after:Item[],radius=16,index?:SceneIndex){
 const ids=new Set<string>()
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
 affectedIds:string[]
 total:number
 errors:number
 issues:DistrictIssue[]
 hint?:string
}
export async function entryReview(ctx:SamplingContext,before:Item[],signal?:AbortSignal):Promise<EntryReview>{
 signal?.throwIfAborted()
 const {objects}=ctx.project
 const roads=await reviewEstateRoads({...ctx.project,objects:before},objects,signal)
 const homes=roads?.affectedIds??[]
 const full=new Set(homes)
 const affected=affectedBuildings(before,objects,16,ctx.index).filter(id=>!full.has(id))
 const ids=affected.slice(0,32)
 const review:EntryReview={state:roads?roads.complete?'complete':'partial':'not_run',entryOnly:!roads,
  affectedIds:[...homes,...ids].slice(0,32),total:homes.length+affected.length,errors:roads?.errors??0,issues:[]}
 if(roads){
  const {affectedIds,...summary}=roads
  review.estateRoads=summary
  review.hint='已逐院核实指定道路和院门，其他受影响建筑仅检查门内外。'
 }
 if(!ids.length)return review
 if(ctx.project.world&&!ctx.world)return {...review,state:'partial',hint:'当前存档离线，请重新关联后巡检。'}
 const report=await auditDistrict(ctx,{ids},signal,true)
 const complete=report.complete&&roads?.complete!==false&&ids.length===affected.length
 return {...review,state:complete?'complete':'partial',errors:review.errors+report.summary.fail,issues:report.issues,
  hint:complete?review.hint??'仅检查门内外，请用 inspect_district 检查到人行道的路径。':'部分入口未能确认，请分区复核并检查关联存档。'}
}
