import {bounds,center,hit,touches,type Bounds,type Item,type Point,type Project,type Terrain} from '../model'
import {regionalStreets} from './layout-lock'
import {emitBiomes,emitNature,natureBiome,natureBlock,overlapsCell} from '../terrain/store'
import type {DistrictCandidate,DistrictRevision,DistrictLot,PlanIssue} from '../urban/types'
import {compareDistricts} from '../urban/revision'
import type {CityLink,CityReview,CityStage,LayerReview} from './types'

export function cityLinks(items:Item[],lots:DistrictLot[],layers:LayerReview[],routes:CityReview['routes'],source?:string){
 const stages=new Map(layers.map(l=>[l.id,l.stage]))
 const plots=new Map(lots.filter(l=>l.buildingId).map(l=>[l.buildingId!,l]))
 const links:CityLink[]=[]
 for(const o of items){
  const area=bounds(o),lot=plots.get(o.id)
  const stage:CityStage=stages.get(o.id)??(o.kind==='road'?'network':'buildings')
  const needs=new Set<string>()
  if(source)needs.add(source)
  if(lot)needs.add(lot.roadId)
  if(o.kind==='prefab'&&o.binding)needs.add(o.binding.parentId)
  for(const r of routes)if(r.building===o.id)for(const id of r.roads)needs.add(id)
  const wide={minX:area.minX-5,maxX:area.maxX+5,minZ:area.minZ-5,maxZ:area.maxZ+5,minY:-4096,maxY:4096}
  for(const parent of links)if((stage==='finish'||parent.stage==='land'||parent.stage==='banks')&&touches(parent.area,wide))
   needs.add(parent.id)
  if(o.kind==='road')for(const rule of o.network?.turns??[])needs.add(rule.to)
  links.push({id:o.id,area,stage,needs:[...needs].sort(),...(lot?{lot:lot.id,entry:lot.entry}:{})})
 }
 return links
}

function intersects(a:Bounds,b:Bounds){
 return a.minX<=b.maxX&&a.maxX>=b.minX&&a.minZ<=b.maxZ&&a.maxZ>=b.minZ
}
function inside(a:Bounds,b:Bounds){
 return hit(a,b.minX,b.minZ)&&hit(a,b.maxX,b.maxZ)
}

/** A partially selected plot is indivisible, including its old frontage. */
export function fixedLot(l:DistrictLot,edit:DistrictRevision){
 return edit.lockLotIds?.includes(l.id)||edit.lockAreas?.some(a=>intersects(a,l.bounds))||
  edit.area&&!inside(edit.area,l.bounds)
}

/** Evaluate real writes both ways. A dry gap in the bounding rectangle of
 * a winding river or a locked quart on the far side must not be moved. */
function changedIn(o:Terrain,target:Item|undefined,locks:Bounds[],area?:Bounds){
 if(!o.nature)return
 const next=target?.kind==='terrain'?target:undefined
 let point:Point|undefined
 emitNature(o.nature,(x,y,z,state)=>{
  if(point||!(area&&!hit(area,x,z)||locks.some(b=>hit(b,x,z))))return
  if(!next||natureBlock(next,x,y,z)!==state)point={x,y,z}
 })
 emitBiomes([o],(x,y,z,biome)=>{
  if(point||!(area&&(!hit(area,x,z)||!hit(area,x+3,z+3))||locks.some(b=>overlapsCell(b,x,y,z))))return
  if(!next||natureBiome(next,x,y,z)!==biome)point={x,y,z}
 })
 return point
}

export function lockConflict(o:Item,next:Item|undefined,locks:Bounds[],area?:Bounds){
 if(!locks.length&&!area)return
 if(o.kind==='terrain')return changedIn(o,next,locks,area)
 const b=bounds(o)
 return area&&!inside(area,b)||locks.some(a=>intersects(a,b))?center(b):undefined
}

export function lockIds(previous:DistrictCandidate,edit:DistrictRevision){
 const ids=new Set(previous.city?.locks)
 for(const id of edit.city?.unlockIds??[])ids.delete(id)
 for(const id of edit.city?.lockIds??[])ids.add(id)
 return [...ids].sort()
}

export function affectedIds(links:CityLink[],roots:Set<string>){
 const affected=new Set(roots)
 // Road turning restrictions may point forward or form a cycle. Walk the
 // reverse graph to closure, independent of serialization and batch order.
 const byInput=new Map<string,string[]>()
 for(const {id,needs} of links)for(const input of needs){
  const outputs=byInput.get(input)
  if(outputs)outputs.push(id)
  else byInput.set(input,[id])
 }
 for(const input of affected)for(const id of byInput.get(input)??[])affected.add(id)
 return [...affected]
}

const samePoint=(a:Point,b:Point)=>a.x===b.x&&a.y===b.y&&a.z===b.z
function sameLot(a:DistrictLot,b:DistrictLot){
 return a.buildingId===b.buildingId&&a.roadId===b.roadId&&a.status===b.status&&a.use===b.use&&a.front===b.front&&
  a.y===b.y&&a.width===b.width&&a.depth===b.depth&&
  inside(a.bounds,b.bounds)&&inside(b.bounds,a.bounds)&&a.bounds.minY===b.bounds.minY&&a.bounds.maxY===b.bounds.maxY&&
  samePoint(a.entry,b.entry)&&samePoint(a.sidewalk,b.sidewalk)
}

export function checkRevision(result:DistrictCandidate,previous:DistrictCandidate,edit:DistrictRevision,p:Project){
 const {issues}=result
 const before=new Map(previous.items.map(o=>[o.id,o])),after=new Map(result.items.map(o=>[o.id,o]))
 const diff=result.diff=compareDistricts(previous,result,[])
 const changed=new Set([...diff.removed,...diff.changed,...diff.added])
 const locks=new Set(result.city!.locks)
 const fixed=previous.lots.filter(l=>fixedLot(l,edit))
 // A lock reserves the entire plot, including the ground below its
 // construction height. A changed river's bounding box is not a write.
 const {minY,maxY}=previous.spec.area
 const vacant=fixed.filter(l=>!l.buildingId).map(l=>({...l.bounds,minY,maxY,id:l.id}))
 const changedLand=new Set<string>()
 const regional=regionalStreets(previous,result,edit,p)
 const roadConflicts=new Set<string>()
 for(const id of changed){
  const a=before.get(id),b=after.get(id)
  const inspect=(o?:Item,next?:Item)=>o&&lockConflict(o,next,edit.lockAreas??[],edit.area)
  const point=locks.has(id)?center(bounds((a??b)!)):inspect(a,b)??inspect(b,a)
  if(point&&!locks.has(id)&&a?.kind==='road'&&b?.kind==='road'){
   const conflict=regional(a,b,point)
   if(conflict&&!roadConflicts.has(conflict.id)){
    issues.push({...locked(conflict.id,conflict.point),stage:'network'})
    roadConflicts.add(conflict.id)
   }
   continue
  }
  if(point)issues.push(locked(id,point))
  if(vacant.length&&!point){
   const write=(o?:Item,next?:Item)=>o?.kind==='terrain'?changedIn(o,next,vacant):undefined
   const p=write(a,b)??write(b,a)
   if(!p)continue
   const lot=vacant.find(l=>hit(l,p.x,p.z))??vacant.find(l=>overlapsCell(l,p.x,p.y,p.z))
   if(!lot||changedLand.has(lot.id))continue
   changedLand.add(lot.id)
   issues.push({...locked(lot.id,p),stage:'lots',message:'地形、水系或植被将改变锁定或跨界的保留空地',
    suggestion:'请将自然图层的修改移出保留空地，或先解除锁定并将整个地块纳入重算范围'})
  }
 }
 const plots=new Map(result.lots.map(l=>[l.id,l]))
 const roads=new Set(result.network.roads.map(s=>s.id))
 const lost=new Set(previous.network.roads.filter(s=>!roads.has(s.id)).map(s=>s.id))
 for(const l of fixed)if(!changedLand.has(l.id)){
  const replacement=plots.get(l.id)
  if(!replacement||lost.has(l.roadId)||!sameLot(l,replacement))
   issues.push({...locked(l.id,l.entry),stage:'lots',message:'调整将改变锁定或范围外地块的边界、用途或临街条件',
    suggestion:'请保留原临街道路和地块边界，或先解除锁定并调整重算范围'})
 }
 diff.affected=affectedIds([...previous.city!.record.links,...result.city!.record.links],changed)
 result.lockAreas=edit.lockAreas
 result.lockLotIds=edit.lockLotIds
 result.layoutDefaults=previous.layoutDefaults??{gap:previous.spec.gap,seed:previous.spec.seed}
}

export function locked(id:string,point:Point):PlanIssue{
 return {code:'CITY_LOCK',level:'error',id,point,message:'调整将改变锁定对象、保留空地或跨出局部重算范围',
  suggestion:'保留原设计，将控制点移出锁定区或重新选择重算范围'}
}
