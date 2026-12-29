import type {SamplingContext} from '../agent-sample'
import {bounds,type Bounds,type Project} from '../model'
import {finishNetwork} from './roads'
import {roadSite,RoadFailure} from './roads-site'
import {objectDigest} from '../city/revisit'
import {reviewKey} from './stage'
import type {DistrictCandidate,DistrictRevision,DistrictSpec,PlanIssue,PlanOptions,Survey} from './types'

const contains=(outer:Bounds,b:Bounds)=>outer.minX<=b.minX&&outer.maxX>=b.maxX&&outer.minZ<=b.minZ&&outer.maxZ>=b.maxZ
const overlap=(a:Bounds,b:Bounds)=>a.minX<=b.maxX&&a.maxX>=b.minX&&a.minZ<=b.maxZ&&a.maxZ>=b.minZ

export function assertPrevious(project:Project,c:DistrictCandidate){
 if(!c.ready||!c.items.length&&!c.landscape?.removed.length||c.issues.some(i=>i.level==='error')||c.reviewKey!==reviewKey(project,c))
  throw Error('原街区方案尚未通过复核或已经变化，请重新试算')
}

export function compareDistricts(before:DistrictCandidate,after:DistrictCandidate,affected:string[]){
 const old=new Map(before.items.map(o=>[o.id,o]))
 const added:string[]=[],changed:string[]=[],retained:string[]=[]
 for(const o of after.items){
  const previous=old.get(o.id)
  if(!previous)added.push(o.id)
  else if(o===previous||(o.kind==='terrain'?objectDigest(o)===objectDigest(previous):JSON.stringify(o)===JSON.stringify(previous)))retained.push(o.id)
  else changed.push(o.id)
  old.delete(o.id)
 }
 return {added,changed,retained,removed:[...old.keys()],affected,before:{...before.placed},
  gapBefore:before.spec.gap,gapAfter:after.spec.gap,accessBefore:before.access.passed,accessAfter:after.access.passed}
}

// The desktop posts every selected count, seed and gap even if the user
// only toggled a lock. Reassign only uses whose geometry actually changed.
// An empty list is private to the allocator: the complete current layout
// must still be sampled, staged and checked, including locked entrances.
function layoutUses(spec:DistrictSpec,base:DistrictSpec,edit:DistrictRevision){
 const uses=edit.uses??[]
 if(base.gap!==spec.gap||base.seed!==spec.seed||
    base.excludedLotIds.length!==spec.excludedLotIds.length||
    base.excludedLotIds.some((id,i)=>id!==spec.excludedLotIds[i]))return uses
 return uses.filter(k=>spec.counts[k]!==base.counts[k])
}

/** Removing a road never removes a building silently. Frontage dependencies
 * and audited sidewalk destinations may name different streets at a junction. */
export async function revisedNetwork(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,
 previous:DistrictCandidate,edit:DistrictRevision,options:PlanOptions){
 const remove=new Set(edit.removeRoadIds),affected:string[]=[],issues:PlanIssue[]=[]
 const network=structuredClone(previous.network)
 const changed=layoutUses(spec,previous.spec,edit)
 const result={network,affected,issues,source:previous,allocation:{...edit,uses:changed}}
 if(!remove.size)return result
 const locked=new Set(edit.lockLotIds)
 const lost=new Set([...remove].map(id=>previous.ids[id]))
 const oldById=new Map(previous.access.buildings.map(o=>[o.id,o]))
 for(const s of network.roads)if(remove.has(s.id)){
  const b=bounds(s.road)
  const fixed=s.role==='main'||edit.lockAreas?.some(a=>overlap(a,b))||edit.area&&!contains(edit.area,b)
  if(fixed)issues.push({code:'ROAD_REQUIRED',level:'error',point:s.road.points[0],id:s.id,
   message:s.road.name+' 属于必要主干路、锁定区或跨出重算范围，请保留或返回完整试算'})
 }
 const lots=structuredClone(previous.lots)
 for(const lot of lots){
  if(!lot.buildingId&&remove.has(lot.roadId)&&(locked.has(lot.id)||edit.lockAreas?.some(a=>overlap(a,lot.bounds))))
   issues.push({code:'ROAD_DEPENDENCY',level:'error',id:lot.id,point:lot.entry,message:'移除道路会改变锁定地块 '+lot.id+' 的临街条件，请先解除锁定或保留道路'})
  if(!lot.buildingId)continue
  const id=previous.ids[lot.buildingId]
  const access=oldById.get(id)
  if(!remove.has(lot.roadId)&&!(access?.roadId&&lost.has(access.roadId)))continue
  affected.push(id)
  const fixed=locked.has(lot.id)||edit.lockAreas?.some(a=>overlap(a,lot.bounds))||
   edit.area&&!contains(edit.area,lot.bounds)||lot.use&&!edit.uses?.includes(lot.use)
  const allowed=edit.rebuildAffected&&!fixed
  issues.push({code:'ROAD_DEPENDENCY',level:allowed?'info':'error',id,point:lot.entry,
   message:'地块 '+lot.id+' 的建筑依赖拟移除道路。'+(fixed?'请保留此路，建筑受锁定、范围或用途限制':
    allowed?'已纳入重新布置和通行检查':'请恢复道路或允许重排受影响的建筑，再重新检查')})
  if(allowed&&remove.has(lot.roadId)){
   delete lot.buildingId
   delete lot.use
   lot.status='blocked'
   lot.reason='临街道路已移除'
  }
 }
 // Existing homes must keep a reachable entrance too, even when a sidewalk
 // was only supplied by the previous preview.
 for(const o of ctx.project.objects){
  const b=oldById.get(o.id)
  if(b?.roadId&&lost.has(b.roadId))affected.push(o.id)
 }
 if(issues.some(i=>i.level==='error'))return result
 if(!changed.length){
  // A road-only edit must not reassign or renumber unrelated buildings.
  // Reserve them for this pass without turning them into user locks.
  for(const l of lots)if(l.buildingId&&!affected.includes(previous.ids[l.buildingId]))locked.add(l.id)
  result.allocation={...edit,uses:edit.uses??[],lockLotIds:[...locked]}
 }else{
  // Road removal may affect another selected use whose count did not change.
  const affectedUses=new Set(previous.lots.filter(l=>l.buildingId&&affected.includes(previous.ids[l.buildingId])).map(l=>l.use))
  result.allocation.uses=(edit.uses??[]).filter(k=>changed.includes(k)||affectedUses.has(k))
 }
 result.source={...previous,lots}
 network.roads=network.roads.filter(s=>!remove.has(s.id)).map(s=>({...s,dependsOn:[]}))
 network.issues=network.issues.filter(i=>!i.id||!remove.has(i.id))
 network.connected=false
 network.joins=[];network.deadEnds=[]
 const site=await roadSite(ctx,spec,survey,options)
 const anchors=network.roads.filter(s=>s.role==='main').flatMap(s=>[s.road.points[0],s.road.points.at(-1)!])
 try{
  finishNetwork(site,network,anchors)
 }catch(e){
  if(!(e instanceof RoadFailure))throw e
  issues.push(e.issue())
 }
 return result
}
