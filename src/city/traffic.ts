import {gradedCells} from '../../engine/graded.ts'
import type {SamplingContext} from '../agent-sample'
import {within} from '../baseline'
import {bounds,center,touches,type Project,type Road} from '../model'
import {channelTool} from './land-channel'
import {raster} from '../terrain/tool-geometry'
import {stageLayer} from '../terrain/stage'
import {validateNatureTool,type RiverTool} from '../terrain/tools'
import {riverShape} from '../terrain/water-shape'
import {readGrid} from '../terrain/inspect'
import {draftRoad} from '../transport/edit'
import {buildGraph,checkRoutes} from '../transport/graph'
import {buildStructures} from '../transport/structures'
import {canDrive} from '../transport/graph-access'
import type {Issue,NetworkGraph} from '../transport/types'
import type {PlanIssue,PlanOptions,RoadNetwork} from '../urban/types'
import type {CityDistrict,CityReview,CityRevision,LayoutResult} from './types'

const problem=({code,level,message,point,suggestion,roadId,objectId}:Issue):PlanIssue=>
 ({code,level,message,point:{x:point.x,y:point.y,z:point.z},id:objectId??roadId,suggestion,stage:'network'})
const peers=(p:Project,spec:CityDistrict)=>p.objects.filter((o):o is Road=>o.kind==='road'&&!o.hidden&&touches(bounds(o),spec.area))
async function site(ctx:SamplingContext,spec:CityDistrict,options:PlanOptions){
 const {project}=ctx
 const keep=new Set(spec.keepIds)
 const objects=project.objects.filter(o=>o.kind!=='road'||o.hidden).map(o=>keep.has(o.id)?{...o,locked:true}:o)
 const grid=await readGrid(ctx,spec.area,options,2,{...project,objects},false)
 return spec.noBuild.length?{...grid,blocked:(x:number,y:number,z:number)=>
  spec.noBuild.some(b=>within(b,x,y,z))?'联合规划禁建地':grid.blocked(x,y,z)}:grid
}

/** Compare explicit edits with the previous street set. A deleted road
 * cannot silently reappear during a later change to the number of homes. */
export async function changeRoads(ctx:SamplingContext,spec:CityDistrict,layout:LayoutResult,
 revision:CityRevision,options:PlanOptions){
 const {previous,edit}=revision
 const remove=new Set(edit.removeRoadIds)
 const grades=new Map(edit.city?.grades?.map(q=>[q.id,q.grade]))
 if(!remove.size&&!grades.size)return
 const {issues}=layout
 const p={...ctx.project,objects:[...ctx.project.objects,...layout.roads]}
 const roads:Road[]=[]
 for(const r of layout.roads){
  const id=r.id,grade=grades.get(id)
  if(remove.has(id)){
   if(grade)throw Error('不能同时移除和改级同一条道路')
   const lots=previous.lots.filter(l=>l.roadId===id&&l.buildingId)
   const dependent=previous.city!.routes.filter(q=>q.roads.includes(id))
   const bridge=r.network?.spans.some(s=>s.kind==='bridge')
   const occupied=edit.rebuildAffected?layout.lots.some(l=>l.roadId===id&&l.buildingId):!!lots.length
   if(occupied||bridge&&dependent.length){
    const count=new Set([...lots.map(l=>l.buildingId),...dependent.map(q=>q.building)].filter(Boolean)).size
    issues.push({level:'error',code:'ROAD_DEPENDENCY',id,point:lots[0]?.entry??r.points[r.points.length>>1],stage:'network',
     message:'移除「'+r.name+'」会影响 '+count+' 处入口和 '+dependent.length+' 条已核实通路',
     suggestion:'恢复道路，或先提供替代接路并重新核对临街地块与通行'})
   }
   continue
  }
  roads.push(grade&&r.network?.grade!==grade?draftRoad(p,{id,grade,replace:true}):r)
 }
 const active=new Set(roads.map(r=>r.id))
 const grid=await site(ctx,spec,options)
 const built=buildStructures([...peers(ctx.project,spec),...roads],grid,options,active)
 issues.push(...built.issues.map(problem))
 layout.roads=built.roads.filter(r=>active.has(r.id))
 layout.cut=built.cut;layout.fill=built.fill;layout.piers=built.piers
}

export function networkOf(layout:LayoutResult):RoadNetwork{
 const roads=layout.roads.map(road=>({
  id:road.id,road,role:['L2','L3'].includes(road.network?.grade??'')?'main' as const:'branch' as const,
  grade:Number(road.network?.grade.slice(1)??4),dependsOn:[] as string[]
 }))
 return {roads,issues:[],joins:[],deadEnds:[],connected:false}
}

/** An empty trip list cannot prove connectivity. Trace the actual graph,
 * allowing existing streets as links but requiring only the new streets.
 * Test vehicle continuity separately so a footbridge cannot join two
 * isolated carriageways. Directed trips still verify each required turn. */
function checkComponents(graph:NetworkGraph,network:RoadNetwork){
 const isolated=new Set<string>()
 for(const motor of [true,false]){
  const roads=network.roads.filter(s=>!motor||canDrive(s.road))
  if(!roads.length)continue
  const adjacent=new Map<string,string[]>()
  function link(a:string,b:string){
   const list=adjacent.get(a)
   if(list)list.push(b)
   else adjacent.set(a,[b])
  }
  const edges=motor?graph.edges.filter(e=>e.vehicles):graph.edges
  for(const e of edges){link(e.from,e.to);link(e.to,e.from)}
  const root=edges.find(e=>e.roadId===roads[0].id)
  const seen=new Set(root?[root.from]:[])
  for(const id of seen)for(const next of adjacent.get(id)??[])seen.add(next)
  const connected=new Set(edges.filter(e=>seen.has(e.from)).map(e=>e.roadId))
  for(const {id,road} of roads){
   if(connected.has(id)||isolated.has(id))continue
   isolated.add(id)
   network.issues.push({level:'error',stage:'network',code:'CITY_DISCONNECTED',id,point:road.points[0],
    message:'「'+road.name+'」未接入'+(motor?'车行路网':'街区路网'),
    suggestion:'请恢复相连的道路，或增加同层且允许通行的接点'})
  }
 }
}

export async function auditTraffic(ctx:SamplingContext,spec:CityDistrict,network:RoadNetwork,
 layout:LayoutResult,issues:PlanIssue[],options:PlanOptions){
 const {routes}=layout
 const ids=new Set(network.roads.map(s=>s.id))
 const graph=buildGraph(peers(ctx.project,spec))
 for(const n of graph.nodes){
  if(!n.roads.some(id=>ids.has(id)))continue
  const p={x:n.x,y:n.y,z:n.z}
  if(n.roads.length>1){
   network.joins.push(p)
   for(const s of network.roads)if(n.roads.includes(s.id))for(const id of n.roads)
    if(id!==s.id&&!s.dependsOn.includes(id))s.dependsOn.push(id)
  }else if(n.arms===1)network.deadEnds.push(p)
 }
 for(const i of graph.issues)if(ids.has(i.roadId??'')||ids.has(i.objectId??''))network.issues.push(problem(i))
 checkComponents(graph,network)
 issues.push(...network.issues)
 const grid=await site(ctx,spec,options)
 options.onProgress?.('核对货运、过街与滨河步道',0,routes.length)
 options.signal?.throwIfAborted()
 const paths=checkRoutes(ctx.project,grid,routes,graph)
 const summaries:CityReview['routes']=[]
 let walkDetour=0
 for(const [i,r] of paths.entries()){
  const {building,from,to,required}=routes[i]
  const {id,mode,reachable,roads,length}=r
  summaries.push({id,mode,reachable,roads,length,...(building?{building}:{})})
  if(mode==='walk'&&reachable)walkDetour+=Math.max(0,length-Math.round(Math.hypot(from.x-to.x,from.z-to.z)))
  for(const q of r.issues)issues.push({...problem(q),id:q.objectId??q.roadId??id,level:required===false?'warning':q.level})
  if(!reachable&&!r.issues.length)issues.push({id,code:'UNREACHABLE',point:from,stage:'network',
   level:required===false?'warning':'error',message:'路线 '+id+' 不通'})
 }
 options.onProgress?.('核对货运、过街与滨河步道',routes.length,routes.length)
 options.signal?.throwIfAborted()
 const connected=network.roads.length>0&&!network.issues.some(i=>i.level==='error')&&
  paths.every((r,i)=>r.reachable||routes[i].required===false)
 network.connected=connected
 if(!connected&&!issues.some(i=>i.level==='error'))
  issues.push({code:'DISCONNECTED',level:'error',stage:'network',point:spec.connections[0]??center(spec.area),message:'外部接点未连通'})
 const cells=new Set<number>()
 let greenLoss=0
 const green=(x:number,z:number)=>{
  const n=grid.column(x,z)
  if(n.vegetation||n.ground!==null&&grid.block(x,n.ground,z)?.split('[',1)[0]==='minecraft:grass_block')greenLoss++
 }
 for(const c of gradedCells(layout.roads,spec.area)){
  if(c.structure!=='ground')continue
  const k=c.x*67108864+c.z
  if(!cells.has(k)){cells.add(k);green(c.x,c.z)}
 }
 let footprintColumns=0
 for(const o of layout.buildings){
  const b=bounds(o)
  for(let z=b.minZ;z<=b.maxZ;z++)for(let x=b.minX;x<=b.maxX;x++){footprintColumns++;green(x,z)}
 }
 return {routes:summaries,walkDetour,greenLoss,roadColumns:cells.size,footprintColumns}
}

/** Report submerged links even if the raised river also fails an earlier
 * outlet or bank check. Rasterize the requested course, including any
 * simultaneous handle edits, against the reviewed physical deck. */
export async function floodedRoads(ctx:SamplingContext,spec:CityDistrict,
 previous:CityRevision['previous'],options:PlanOptions){
 const level=spec.city.waterY
 if(spec.city.water!=='new'||level<=previous.spec.city!.waterY)return []
 const grid=await readGrid(ctx,spec.area,options)
 const river=validateNatureTool(channelTool(spec),grid.catalog) as RiverTool
 const {sink}=stageLayer(grid,{name:'复查道路水位',operation:'river',parameters:{...river},check:()=>options.signal?.throwIfAborted()})
 const wet=riverShape(grid,sink,river)
 const {index}=raster(spec.area),seen=new Set<string>(),issues:PlanIssue[]=[]
 const roads=previous.network.roads.map(s=>s.road)
 for(const {x,y,z,roadId:id} of gradedCells(roads,spec.area)){
  if(seen.has(id)||level<y||!wet.has(index(x,z)))continue
  seen.add(id)
  const r=roads.find(o=>o.id===id)!
  issues.push({code:'CITY_FLOODED_ROAD',level:'error',id,stage:'network',point:{x,y,z},
   message:'水位 Y'+level+' 将淹没「'+r.name+'」的 Y'+y+' 路面',
   suggestion:'请降低水位、调整河道，或先恢复足够的桥面高度和引桥长度'})
 }
 return issues
}
