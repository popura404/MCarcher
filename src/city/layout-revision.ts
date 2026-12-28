import {gradedCells} from '../../engine/graded.ts'
import type {Project,Road} from '../model'
import {draftRoad} from '../transport/edit'
import type {DistrictLot} from '../urban/types'
import type {CityRevision,LayoutResult} from './types'
import {fixedLot} from './dependencies'
import {problem} from './layout-corridor'
import type {cityStreets} from './layout-grid'

type Streets=NonNullable<ReturnType<typeof cityStreets>>
const minimum=11 // The smallest frontage and building depth admitted by cutLots.

/** Keep the back of each lot fixed. A narrower carriageway can enlarge
 * the apron, never shift a retained doorway. Sample the outermost paved
 * cell at the actual door so even-width profiles use the renderer's side. */
function newCurb(road:Road){
 const cells=gradedCells([road])
 const sides=new Map<string,number>()
 for(const c of cells)for(const front of ['north','south','east','west']){
  const alongX=front==='north'||front==='south'
  const key=front+(alongX?c.x:c.z),v=alongX?c.z:c.x
  const outer=front==='north'||front==='west'?Math.max:Math.min
  sides.set(key,outer(v,sides.get(key)??v))
 }
 return (lot:DistrictLot):DistrictLot=>{
  const {front,sidewalk}=lot
  const alongX=front==='north'||front==='south'
  const line=sides.get(front+(alongX?sidewalk.x:sidewalk.z))
  if(line===undefined)return lot
  const axis=alongX?'z':'x'
  const delta=line-sidewalk[axis]
  if(!delta)return lot
  const key={north:'minZ',south:'maxZ',east:'maxX',west:'minX'} as const
  const face=key[front]
  const bounds={...lot.bounds,[face]:lot.bounds[face]+delta}
  const depth=alongX?bounds.maxZ-bounds.minZ+1:bounds.maxX-bounds.minX+1
  // Keep the last viable outline to recheck if the grade is restored.
  if(depth<1||!lot.buildingId&&depth<minimum)
   return {...lot,status:'blocked',reason:'道路加宽后原地块可用进深不足 '+minimum+' 格'}
  return {...lot,bounds,depth,sidewalk:{...sidewalk,[axis]:line},
   entry:lot.buildingId?lot.entry:{...lot.entry,[axis]:lot.entry[axis]+delta}}
 }
}

/** Apply grade changes before the merged-pavement and frontage audit.
 * Preserve explicitly removed links even when a new water profile requires
 * a fresh alignment. A naturally absent link is free to return later. */
export function revisedStreets(project:Project,network:Streets,revision:CityRevision,result:LayoutResult){
 const {issues}=result
 const {previous,edit}=revision
 const prior=previous.network?.roads
 const omitted=new Set(previous.city?.record.omittedStreets)
 const removed=new Set(edit.removeRoadIds)
 const change=edit.city?.params??{}
 const rebuild=Object.keys(change).some(k=>
  !['trees','biomes','waterBiome','bankBiome','hillBiome','beach','required'].includes(k))
 if(prior&&!rebuild)network.roads=prior.map(s=>s.road)
 else if(omitted.size)network.roads=network.roads.filter(r=>!omitted.has(network.streetKeys.get(r.id)!))
 const ids=new Set(network.roads.map(r=>r.id))
 for(const key of network.fronts.keys())if(!ids.has(key))network.fronts.delete(key)
 for(const id of removed){
  const key=network.streetKeys.get(id)
  if(key&&ids.has(id))omitted.add(key)
  if(edit.rebuildAffected&&network.fronts.get(id)?.main)
   issues.push(problem('ROAD_REQUIRED','厂前路承担主接入功能，重排建筑不能替代必要接路',network.hub,
    '请保留厂前路，选择可替代的临街支路',id))
 }
 if(omitted.size)result.omittedStreets=[...omitted].sort()
 const grades=new Map(edit.city?.grades?.map(q=>[q.id,q.grade]))
 const p={...project,objects:[...project.objects,...network.roads]}
 const changed=new Map<string,ReturnType<typeof newCurb>>()
 network.roads=network.roads.map(road=>{
  const id=road.id,old=prior?.find(r=>r.id===id)?.road
  const isFront=network.fronts.has(id)
  const inherit=isFront&&change.street!==undefined||id===network.boulevard&&change.boulevard!==undefined?
   undefined:old?.network?.grade
  const grade=grades.get(id)??inherit
  const next=grade&&road.network?.grade!==grade?draftRoad(p,{id,grade,replace:true}):road
  if(isFront&&old&&old.network?.grade!==next.network?.grade)changed.set(id,newCurb(next))
  return next
 })
 if(!changed.size&&!removed.size&&!rebuild)return previous
 const forbidden=new Map<string,{road:Road,lot:DistrictLot,count:number}>()
 const lots=previous.lots.map((lot):DistrictLot=>{
  // Keep occupied lots for the explicit entrance dependency diagnostic.
  // Empty ones cannot be allocated on a street that is going away.
  if(!lot.buildingId&&(removed.has(lot.roadId)||!network.fronts.has(lot.roadId)))
   return lot.status==='blocked'?lot:{...lot,status:'blocked',reason:'临街道路已移除，暂不可建'}
  const curb=changed.get(lot.roadId)
  // Restoring a river course or road profile can make a former parcel
  // usable again. Retry full-sized plots only, never the original slivers.
  // The merged pavement and ground must still pass reuseLots inspection.
  if(lot.status==='blocked'&&(rebuild||curb)&&lot.width>=minimum&&lot.depth>=minimum&&!fixedLot(lot,edit)){
   const exclude=(edit.excludedLotIds??previous.spec.excludedLotIds).includes(lot.id)
   lot={...lot,status:exclude?'excluded':'available',reason:exclude?'已排除，保留为空地':'临街条件已恢复，留作空地'}
  }
  if(!curb||lot.status==='blocked')return lot
  const road=network.roads.find(r=>r.id===lot.roadId)!
  const n=road.network!
  if(lot.buildingId&&(!n.pedestrians||n.grade==='L1'||lot.use==='warehouse'&&
   (!n.freight||!n.vehicles||!['L3','L4','L5'].includes(n.grade)))){
   const q=forbidden.get(road.id)??{road,lot,count:0}
   q.count++
   forbidden.set(road.id,q)
  }
  const next=curb(lot)
  if(lot.buildingId&&next.status==='blocked')
   issues.push(problem('CITY_FRONTAGE','加宽道路将占用现有建筑地块',lot.entry,'请缩窄道路或调整建筑',road.id))
  return next
 })
 for(const {road,lot,count} of forbidden.values())
  issues.push(problem('CITY_FRONTAGE','改为 '+road.network!.grade+' 后「'+road.name+'」不允许 '+count+' 处入口直接接入',
   lot.entry,'请恢复允许沿街接入的支路等级，或先为建筑提供替代接路',road.id))
 return {...previous,lots}
}
