import {gradedCells} from '../../engine/graded.ts'
import {buildGraph,checkRoutes,affectedEntrancesByRoad} from './graph'
import {buildStructures} from './structures'
import {type Point,type Road} from '../../engine/model.ts'
import type {SamplingContext} from '../agent-sample'
import {validateAssemblies,projectFormat} from '../assembly-data'
import {cost} from '../design-limits'
import {districtEntries} from '../district-audit'
import {reviewEstateRoads} from '../estate/road-review'
import {reviewGreenery} from '../streets/guard'
import {buildingGroundY,entranceReach} from '../../engine/entrance.ts'
import {bounds,center,hit,limit,touches,type Project,type Bounds} from '../model'
import {readGrid} from '../terrain/inspect'
import type {TerrainGrid} from '../terrain/types'
import {checkChangedAccess} from '../urban/access'
import {watchSite} from '../urban/evidence'
import {expand} from '../urban/lots-fronts'
import type {PlanIssue,PlanOptions} from '../urban/types'
import {draftRoad,replaceRoads,totalWidth} from './edit'
import {autoNetwork} from './auto'
import {NETWORK_ALGORITHM,request,type NetworkSpec,type NetworkReview} from './request'
import {reviewRoadBatches,reviewStamp} from './stage'
import type {Issue,NetworkGraph,RouteRequest,StructureResult} from './types'
export {networkProject} from './stage'
export {verifySite} from '../urban/evidence'
export {request,type NetworkReview,type NetworkSpec} from './request'

function nearby(p:Project,area:Bounds){
 const b=expand(area,2)
 return p.objects.filter((o):o is Road=>o.kind==='road'&&!o.hidden&&touches(bounds(o),b))
}
const point=(p:Point)=>({x:p.x,y:p.y,z:p.z})
function impacts(current:Project,grid:TerrainGrid,review:NetworkReview,routes:RouteRequest[]){
 const {roads,remove,graph}=review
 const changed=[...remove,...roads.map(o=>o.id)]
 const old=nearby(current,grid.area)
 const before=buildGraph(old)
 const edits=changed.filter(id=>old.some(r=>r.id===id))
 const entries=affectedEntrancesByRoad(current,grid,edits,routes)
 const invalid=new Map<string,Set<string>>()
 for(const node of before.nodes){
  if(!node.roads.some(id=>changed.includes(id)))continue
  const still=graph.nodes.some(other=>node.x===other.x&&node.y===other.y&&node.z===other.z&&node.layer===other.layer&&
   node.roads.every(id=>other.roads.includes(id))&&node.kind===other.kind)
  if(!still)for(const id of node.roads){
   const set=invalid.get(id)??new Set<string>();set.add(node.id);invalid.set(id,set)
  }
 }
 for(const id of changed){
  const a=old.find(r=>r.id===id),b=roads.find(r=>r.id===id)
  const linked=current.estates?.flatMap(r=>r.spec.estate.gates.some(g=>g.targetRoadIds[0]===id)?r.groups.flat():[])??[]
  const nearbyHomes=current.objects.filter(o=>o.kind==='building'&&[a,b].some(r=>r&&touches(expand(bounds(r),16),bounds(o)))).map(o=>o.id)
  const buildings=[...new Set([...nearbyHomes,...linked])]
  const entrances=[...new Set([...linked,...(entries.get(id)??[]),...routes.flatMap(r=>
   r.building&&(r.fromRoad===id||r.toRoad===id)?[r.building]:[])])]
  const lost=a?.network?.crossings.filter(q=>!b?.network?.crossings.some(c=>c.id===q.id)).map(q=>q.id)??[]
  review.changes.push({id,from:a?a.network?.grade??'未分级':'新建',to:b?b.network?.grade??'未分级':'移除',
   before:totalWidth(a),after:totalWidth(b),invalidated:[...new Set([...invalid.get(id)??[],...lost])],buildings,entrances})
 }
}

function report(e:unknown,point:Point,code='NETWORK'):Issue{
 return {level:'error',code,point,message:e instanceof Error?e.message:'道路复核未完成'}
}
function checkExisting(p:Project,spec:NetworkSpec,ids:Set<string>){
 const changes:Road[]=[]
 for(const o of p.objects)if(o.kind==='road'&&!ids.has(o.id)&&o.network){
  const turns=o.network.turns.filter(t=>!spec.remove?.includes(t.to))
  if(turns.length===o.network.turns.length)continue
  if(o.locked||o.hidden)throw Error('「'+o.name+'」仍引用此路的转向，须先显示并解锁')
  changes.push({...o,network:{...o.network,turns}})
 }
 return changes
}

function topology(review:NetworkReview,network:NetworkGraph,active:Set<string>){
 review.graph=network
 for(const issue of network.issues){
  const editing=active.has(issue.roadId??'')||active.has(issue.objectId??'')
  // An unrelated old junction is visible in the inspection report. Only
  // errors at a changed connection may veto a new design elsewhere.
  const level=editing&&issue.code==='TURN_TARGET'?'error':active.size&&!editing?'warning':issue.level
  review.issues.push({...issue,level})
 }
}
function attach(review:NetworkReview,struct:StructureResult,active:Set<string>){
 const {roads,profile,cut,fill,piers,works,issues}=struct
 const byId=new Map(roads.map(r=>[r.id,r]))
 review.roads=review.roads.map(r=>byId.get(r.id)??r)
 Object.assign(review,{cut,fill,piers,works})
 review.issues.push(...issues)
 // Keep one representative row per station plus any local minimum in
 // clearance. The construction snapshot retains every generated column.
 const stations=new Map<string,typeof profile[number]>()
 for(const q of profile){
  if(active.size&&!active.has(q.roadId))continue
  const k=q.roadId+'/'+Math.round(q.along)
  const old=stations.get(k)
  if(!old||q.clearance<old.clearance||q.cut+q.fill>old.cut+old.fill||
    q.support&&!old.support)stations.set(k,q)
 }
 review.profile=[...stations.values()].sort((a,b)=>a.roadId.localeCompare(b.roadId)||a.along-b.along)
}

/** Removing or narrowing a dominant deck can expose an obscured road.
 * Recheck the specific surfaces that now supply clearance and bearing. */
function exposedDecks(before:Road[],after:Road[],changed:Set<string>,area:Bounds){
 const exposed=new Set<string>()
 if(!before.some(r=>changed.has(r.id))||!after.some(r=>!changed.has(r.id)&&r.network))return exposed
 const at=(p:Point)=>p.x+','+p.y+','+p.z
 const occupied=new Set<string>()
 for(const c of gradedCells(before,area))if(changed.has(c.roadId))occupied.add(at(c))
 const remaining=new Set(after.filter(r=>!changed.has(r.id)&&r.network).map(r=>r.id))
 for(const c of gradedCells(after,area))if(remaining.has(c.roadId)&&occupied.has(at(c)))exposed.add(c.roadId)
 return exposed
}
function doorConflicts(p:Project,roads:Road[],issues:Issue[]){
 const express=roads.filter(o=>o.network?.grade==='L1')
 if(!express.length)return
 const doors=new Map<string,{at:Point,id:string}>()
 const key=(x:number,y:number,z:number)=>x+','+y+','+z
 for(const o of p.objects)if(o.kind==='building'&&!o.hidden){
  for(const {door,outside:q} of districtEntries(o))for(let d=1;d<=entranceReach(o);d++){
   const x=door.x+d*(q.x-door.x),z=door.z+d*(q.z-door.z)
   doors.set(key(x,buildingGroundY(o),z),{at:point(q),id:o.id})
  }
 }
 if(!doors.size)return
 const seen=new Set<string>()
 for(const r of express)for(const c of gradedCells([r])){
  const h=doors.get(key(c.x,c.y,c.z))
  if(h&&!seen.has(h.id)){
   seen.add(h.id)
   issues.push({point:h.at,objectId:h.id,roadId:r.id,level:'error',code:'EXPRESS_DOOR',
    message:'快速路禁止沿线直接开门，请设置支路和步行接驳'})
  }
 }
}

export async function previewNetwork(source:SamplingContext,input:NetworkSpec,options:PlanOptions={}):Promise<NetworkReview>{
 const spec=request(input),{area,auto}=spec
 const {ctx,check,evidence}=watchSite(source,options.signal)
 check()
 const original=ctx.project,at=center(area),remove=spec.remove??[]
 const retain=new Set(spec.keepIds)
 for(const id of retain)if(!original.objects.some(o=>o.id===id))throw Error('找不到保留对象 '+id)
 const p:Project=retain.size||spec.noBuild?.length?{...original,
  objects:original.objects.map(o=>retain.has(o.id)?{...o,locked:true}:o),
  zones:[...original.zones,...(spec.noBuild??[]).map((b,i)=>({...b,name:'规划禁建区 '+(i+1),id:'plan-ban-'+i}))]}:original
 const c:NetworkReview={algorithm:NETWORK_ALGORITHM,spec,roads:[],remove,changes:[],issues:[],graph:{nodes:[],edges:[],issues:[]},
  routes:[],alternatives:[],profile:[],cut:0,fill:0,piers:0,works:0,batches:[],ready:false,evidence:[],stamp:''}
 const {issues}=c
 const {onProgress}=options
 const routes=[...spec.routes??[]]
 const active=new Set<string>()
 try{
  onProgress?.('核对控制点与横断面',0,1)
  for(const id of remove){
   const r=p.objects.find(v=>v.id===id)
   if(r?.kind!=='road'||r.locked||r.hidden)throw Error('请先显示并解锁待移除的道路 '+id)
  }
  for(const draft of spec.roads??[]){
   try{c.roads.push(draftRoad(p,draft))}
   catch(e){issues.push({...report(e,draft.controls?.[0]??at,'ROAD_DRAFT'),roadId:draft.id})}
  }
  if(issues.length)return c
  const ids=new Set([...remove,...c.roads.map(o=>o.id)])
  c.roads.push(...checkExisting(p,spec,ids))
  const base=replaceRoads(p,c.roads,remove)
  const peers=nearby(base,area)
  const local=new Set(peers.map(o=>o.id))
  const site={...p,objects:p.objects.filter(o=>o.kind!=='road'||!local.has(o.id)&&!ids.has(o.id))}
  // Existing roads are supplied to the geometry pass. Keep buildings,
  // protected sites, hidden reserves and manual blocks in the terrain grid.
  const grid=await readGrid(ctx,area,options,2,site,false)
  check()
  if(auto){
   const result=await autoNetwork(base,grid,auto,options)
   c.roads.push(...result.roads);c.alternatives=result.alternatives
   issues.push(...result.issues);routes.push(...result.routes)
  }
  for(const r of c.roads){
   if(cost(r)>1_000_000)throw Error('单条道路 '+r.id+' 超过 100 万预估格，请分段设计')
   active.add(r.id)
  }
  const candidate=replaceRoads(p,c.roads,remove)
  const visible=nearby(candidate,area)
  if(c.roads.some(o=>!visible.includes(o)))throw Error('道路必须位于选区内')
  validateAssemblies(candidate.objects,projectFormat(candidate.objects,candidate.patches))
  onProgress?.('复核分层接点与接入规则',0,1)
  const inspecting=!active.size&&!remove.length&&!auto&&!spec.roads?.length
  topology(c,buildGraph(visible),active)
  if(inspecting){
   for(let i=issues.length-1;i>=0;i--){
    const q=issues[i].point
    if(!hit(area,q.x,q.z)||q.y<area.minY||q.y>area.maxY)issues.splice(i,1)
   }
  }
  if(active.size||remove.length)impacts(p,grid,c,routes)
  check()
  const exposed=inspecting?new Set<string>():exposedDecks(nearby(p,area),visible,new Set([...remove,...active]),area)
  if(active.size||inspecting||exposed.size){
   onProgress?.('核对桥台、洞口与地下风险',0,visible.length)
   // In read-only mode a boundary road contributes its local surface,
   // support reservations and graph, without re-engineering distant piers.
   const inspectIds=new Set<string>()
   if(inspecting)for(const road of visible)if(road.network){
    const b=bounds(road)
    if(b.minX>=area.minX&&b.maxX<=area.maxX&&b.minZ>=area.minZ&&b.maxZ<=area.maxZ&&
      b.minY>=area.minY&&b.maxY<=area.maxY)inspectIds.add(road.id)
    else if(touches(b,area)){
     const q=road.points.find(q=>hit(area,q.x,q.z))??road.points[0]
     issues.push({level:'warning',code:'PARTIAL_ROAD',roadId:road.id,
      point:{x:limit(q.x,area.minX,area.maxX),y:limit(q.y,area.minY,area.maxY),z:limit(q.z,area.minZ,area.maxZ)},
      message:'「'+road.name+'」跨出巡检范围，已保留局部路面与接点',suggestion:'如需复核整条桥隧和支撑，请扩大范围'})
    }
   }
   if(inspecting&&inspectIds.size){
    // A ramp and a through deck can share abutments. Rebuilding just the
    // ramp would classify the unselected half of this joint as an obstacle.
    const byId=new Map(visible.map(r=>[r.id,r]))
    const joints=new Map<string,Set<string>>()
    for(const {roads} of c.graph.nodes)for(const id of roads){
     const neighbors=joints.get(id)??new Set<string>()
     for(const neighbor of roads)if(neighbor!==id)neighbors.add(neighbor)
     joints.set(id,neighbors)
    }
    const queue=visible.filter(r=>r.network&&!inspectIds.has(r.id)).map(r=>r.id)
    for(const id of queue)for(const neighbor of joints.get(id)??[]){
     if(!inspectIds.delete(neighbor))continue
     queue.push(neighbor)
     const road=byId.get(neighbor)!
     issues.push({level:'warning',code:'PARTIAL_JOINT',roadId:neighbor,point:point(road.points[0]),
      message:'「'+road.name+'」与跨界道路共用接点',suggestion:'请覆盖相连的道路后复核支撑与净空'})
    }
   }
   const checked=inspecting?inspectIds:new Set([...active,...exposed])
   const built=buildStructures(visible,grid,options,checked)
   attach(c,built,active)
   // Do not repair an unchanged or locked neighbour behind the author's
   // back. Require a bounded edit if its supporting works must change.
   if(exposed.size&&!built.issues.length)for(const r of built.roads)if(exposed.has(r.id)){
    const before=visible.find(o=>o.id===r.id)!
    if(JSON.stringify(before.network?.works??[])!==JSON.stringify(r.network?.works??[]))
     issues.push({level:'error',code:'SHARED_WORKS',roadId:r.id,point:point(r.points[0]),
      message:'「'+r.name+'」的共用路基或净空需要调整',suggestion:'保留原道路，或将相连道路一同纳入试算'})
   }
   doorConflicts(p,inspecting?visible:c.roads,issues)
  }
  check()
  const next=replaceRoads(p,c.roads,remove)
  if(routes.length){
   onProgress?.('逐格检查车行与步行',0,routes.length)
   c.routes=checkRoutes(next,grid,routes,c.graph)
   for(const [i,r] of c.routes.entries()){
    for(const issue of r.issues)issues.push({...issue,level:routes[i].required===false?'warning':issue.level})
    if(!r.reachable&&!r.issues.length)issues.push({point:routes[i].from,code:'UNREACHABLE',level:routes[i].required===false?'warning':'error',message:'路线 '+r.id+' 不通'})
   }
  }
  if(active.size||remove.length){
   check()
   const feedback:PlanIssue[]=[]
   c.access=await checkChangedAccess(ctx,next.objects,feedback,options)
   const estates=await reviewEstateRoads(original,next.objects,options.signal)
   const green=reviewGreenery(original,next,options.signal)
   for(const issue of green?.streets?.issues??[])issues.push({...issue,level:'error',point:issue.point??at})
   for(const issue of green?.trees?.issues??[])issues.push({code:issue.code,level:issue.level==='error'?'error':'warning',
    message:issue.message,objectId:issue.id,point:issue.point??at})
   for(const i of estates?.issues??[])issues.push({
    code:i.code,level:i.level==='error'?'error':'warning',point:i.point,message:i.message,roadId:i.roadId,objectId:i.id})
   for(const b of c.access.buildings)for(const q of c.changes){
    if(q.buildings.includes(b.id)&&!q.entrances.includes(b.id))q.entrances.push(b.id)
   }
   for(const issue of feedback)if(issue.level!=='info'){
    const old=p.objects.find(o=>o.id===issue.id)
    const removing=remove.length&&!old?.locked&&c.changes.some(r=>remove.includes(r.id)&&r.entrances.includes(issue.id??''))
    const level=removing&&issue.code!=='ENTRY_NARROWED'&&issue.code!=='INCOMPLETE'?'warning':issue.level
    issues.push({code:issue.code,level,point:issue.point??at,message:issue.message,objectId:issue.id})
   }
   if(!issues.some(i=>i.level==='error')){
    onProgress?.('核算预估格与试写次数',0,1)
    c.batches=reviewRoadBatches(p,area,c.roads,remove,options)
    c.ready=c.batches.length>0
   }
  }
 }catch(e){
  check()
  issues.push(report(e,c.roads[0]?.points[0]??at))
 }
 check()
 c.evidence=evidence()
 c.stamp=reviewStamp(original,c)
 onProgress?.('路网复核完成',1,1)
 return c
}
