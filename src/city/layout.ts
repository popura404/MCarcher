import type {SamplingContext} from '../agent-sample'
import {within} from '../baseline'
import {districtEntries} from '../district-audit'
import {bounds,touches,type Building,type Road} from '../model'
import {SceneIndex} from '../spatial'
import {readGrid} from '../terrain/inspect'
import {buildGraph} from '../transport/graph'
import {buildStructures} from '../transport/structures'
import type {Issue} from '../transport/types'
import {planLots,reviseLots} from '../urban/lots'
import {surveySite} from '../urban/survey'
import type {DistrictLot,PlanIssue,PlanOptions,RoadNetwork,Survey} from '../urban/types'
import type {CityDistrict,CityRevision,LayoutResult} from './types'
import type {cityStreets} from './layout-grid'
import {alignedStreets} from './layout-axis'
import {problem} from './layout-corridor'
import {revisedStreets} from './layout-revision'

type Network=NonNullable<ReturnType<typeof cityStreets>>

/** An edited road may join an old route. The latter participates in the
 * physical merge but its original footprint, support and locks are not
 * regenerated. A planning-only reserve must not erase the terrain below. */
async function structures(ctx:SamplingContext,spec:CityDistrict,network:Network,options:PlanOptions){
 const {project}=ctx,{area,keepIds,noBuild}=spec
 const keep=new Set(keepIds)
 const all=project.objects.map(o=>keep.has(o.id)?{...o,locked:true}:o)
 const old=all.filter((o):o is Road=>o.kind==='road'&&!o.hidden&&touches(bounds(o),area))
 const objects=all.filter(o=>o.kind!=='road'||o.hidden)
 const grid=await readGrid(ctx,area,options,2,{...project,objects})
 const active=new Set(network.roads.map(r=>r.id))
 const input=[...old,...network.roads]
 const base=noBuild.length?{...grid,blocked:(x:number,y:number,z:number)=>
  noBuild.some(b=>within(b,x,y,z))?'联合规划禁建地':grid.blocked(x,y,z)}:grid
 const result=buildStructures(input,base,options,active)
 const graph=buildGraph(input)
 const relevant=graph.issues.filter(q=>q.code!=='OPEN_END'&&
  (q.roadId&&active.has(q.roadId)||q.objectId&&active.has(q.objectId)))
 function notice(q:Issue):PlanIssue{
  return {stage:'network',level:q.level,code:q.code,id:q.roadId??q.objectId,point:q.point,
   message:q.message+(q.count&&q.count>1?'（'+q.count+' 处）':''),suggestion:q.suggestion}
 }
 const {cut,fill,piers}=result
 return {roads:result.roads.filter(r=>active.has(r.id)),issues:[...result.issues,...relevant].map(notice),cut,fill,piers}
}

function buildingTrips(network:Network,lots:DistrictLot[],buildings:Building[],issues:PlanIssue[]){
 const {fronts,routes,spine,walkway}=network
 const sites=new Map(lots.filter(l=>l.buildingId).map(l=>[l.buildingId,l]))
 const distribution=new Set<string>()
 for(const b of buildings){
  const lot=sites.get(b.id)!
  const from={...districtEntries(b)[0].door,y:b.y}
  const front=fronts.get(lot.roadId)
  if(!front){
   issues.push(problem('CITY_FRONTAGE','调整后的街道无法继续承担原有临街入口',from,
    '请恢复临街道路或调整对应地块',b.id))
   continue
  }
  const trip={id:'entry-'+b.id,building:b.id,from,fromRoad:lot.roadId}
  if(b.style==='warehouse'){
   const {landing,main}=front
   routes.push({...trip,mode:'freight',to:landing,toRoad:spine})
   if(!main&&!distribution.has(lot.roadId)){
    distribution.add(lot.roadId)
    routes.push({id:'freight-'+lot.roadId,mode:'freight',from:landing,fromRoad:spine,to:network.hub,toRoad:spine})
   }
  }else routes.push({...trip,mode:'walk',...walkway})
 }
}

/** Reuse the district parcel allocator. Only slow local roads can offer
 * frontages. All other streets remain present in the physical mask used
 * for merged sidewalks, occupied space and setbacks. */
export async function cityLayout(ctx:SamplingContext,spec:CityDistrict,variant:number,
 options:PlanOptions={},revision?:CityRevision,prepared?:Survey):Promise<LayoutResult>{
 options.signal?.throwIfAborted()
 const survey=prepared??await surveySite(ctx,spec,options)
 const issues:PlanIssue[]=[]
 const result:LayoutResult={roads:[],lots:[],buildings:[],issues,routes:[],
  cut:0,fill:0,piers:0,placed:{warehouse:0,residential:0,shop:0}}
 const network=await alignedStreets(ctx,spec,survey,variant,issues,options,revision)
 if(!network)return result
 const previous=revision&&revisedStreets(ctx.project,network,revision,result)
 const checked=await structures(ctx,spec,network,options)
 issues.push(...checked.issues)
 const {roads,cut,fill,piers}=checked
 const {fronts,routes}=network
 Object.assign(result,{roads,routes,cut,fill,piers})
 if(issues.some(q=>q.level==='error'))return result
 const objects=[...ctx.project.objects,...roads.filter(r=>!fronts.has(r.id))]
 const next={...ctx,project:{...ctx.project,objects},index:new SceneIndex(objects)}
 const local:RoadNetwork={connected:true,joins:[],deadEnds:[],issues:[],
  roads:roads.filter(r=>fronts.has(r.id)).map(road=>({id:road.id,road,
   role:fronts.get(road.id)!.main?'main':'branch',grade:0,dependsOn:[]}))}
 // A road-only revision can rehouse a lost frontage on a reviewed vacant
 // parcel. Existing occupants stay in place unless explicitly selected.
 const edit=revision?.edit
 const relocating=edit?.rebuildAffected&&edit.removeRoadIds?.length
 const lots=edit&&previous?await reviseLots(next,spec,survey,local,previous,relocating?edit:{...edit,removeRoadIds:[]},options):
  await planLots(next,spec,survey,local,options)
 if(relocating&&previous&&!lots.issues.some(i=>i.level==='error')){
  // Advisory targets may have an existing deficit. Removing a street
  // must never turn a verified entrance into a new shortfall.
  const lost=new Set(edit.removeRoadIds)
  const failed=new Set<string>()
  for(const l of previous.lots){
   const use=l.use
   if(!use||!l.buildingId||!lost.has(l.roadId)||failed.has(use))continue
   const keep=spec.counts[use]<previous.spec.counts[use]?Math.min(spec.counts[use],previous.placed[use]):previous.placed[use]
   if(lots.placed[use]>=keep)continue
   failed.add(use)
   issues.push({...problem('ROAD_DEPENDENCY','移除临街支路后，仍有 '+(keep-lots.placed[use])+' 栋同用途建筑缺少替代地块',
    l.entry,'请恢复支路或扩大可重排范围，给失去接路的建筑保留位置',l.roadId),stage:'lots'})
  }
 }
 for(const q of lots.issues)issues.push({...q,stage:'lots',
  level:spec.city.required&&['LOT_SHORTFALL','LOT_RETAINED'].includes(q.code)?'error':q.level})
 buildingTrips(network,lots.lots,lots.buildings,issues)
 return {...result,lots:lots.lots,buildings:lots.buildings,placed:lots.placed,
  retainedLotIds:lots.retainedLotIds,repaintLotIds:lots.repaintLotIds}
}
