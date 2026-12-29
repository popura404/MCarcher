import type {Point,Road} from '../../engine/model.ts'
import {buildingGeometry} from '../../engine/building-geometry.ts'
import {gradedCells} from '../../engine/roads.ts'
import {projectOn} from '../../engine/graded-geometry.ts'
import {districtEntries} from '../district-audit'
import {checkLane,entryGroups,measureLanes} from '../district-entry'
import {foundationIssue,supportMessage} from '../entrance-support'
import {materialResolver} from '../terrain/properties'
import {buildingGroundY} from '../../engine/entrance.ts'
import {DistrictGrid} from '../district-sample'
import {normals,walkers} from '../district-walk'
import {bounds,hit,type Building} from '../model'
import {carries,halfWidth,position,same} from './graph-access'
import {fault,suitable,type Paving,type RouteSite} from './graph-site'
import type {Issue,RouteMode} from './types'

export type Landing={cell:Paving,roadId:string,path:Point[]}
export type Access={choices:Landing[],issue?:Issue}
const floor=({x,y,z}:Point)=>({x,y:y-1,z})
const no=(issue:Issue):Access=>({choices:[],issue})

function ownsSurface(c:Paving,road:Road,mode:RouteMode){
 if(c.roadId===road.id)return true
 const junction=c.zone?.roads.includes(road.id)
 if(c.roadIds?.includes(road.id))return mode==='walk'||junction
 if(!junction)return false
 // The turn envelope may be much wider than a side road. On a legacy
 // junction or ramp landing there may be no contributor list. Repaint
 // just this voxel to distinguish a real overlap from a nearby street.
 const {x,y,z}=c
 return gradedCells([road],{minX:x,maxX:x,minY:y,maxY:y,minZ:z,maxZ:z}).length>0
}

/** Exact walkway positions. A vehicle waypoint may use the centreline of
 * a divided road. Resolve the two flanking lanes separately so the median
 * itself is never used as a traversable cell. */
export function waypoint(site:RouteSite,p:Point,mode:RouteMode,id?:string):Access{
 const cell=site.at.get(position(p)),road=id?site.roads.get(id):cell?.road
 if(!road)return no(fault('ROAD_NOT_FOUND',id?'指定道路已隐藏、已删除或超出复核范围':'该标高没有可用路面',p,id))
 if(!carries(road,mode)){
  if(mode==='walk'&&road.network?.grade==='L1')return no(fault('EXPRESS_ENTRY','快速路不允许直接步行接入',p,road.id))
  return no(fault('MODE_FORBIDDEN','指定道路不允许该通行方式',p,road.id))
 }
 if(site.slopes.has(road.id))return no(site.slopes.get(road.id)!)
 // The rendered owner of a shared footpath pixel depends on its distance
 // to each line. The other same-level contributors remain valid waypoints.
 if(!cell||!ownsSurface(cell,road,mode))
  return no(fault('WRONG_DECK','指定接点不在该道路同层路面',p,road.id))
 const choices:Landing[]=[]
 let issue:Issue|undefined
 function add(c:Paving){
  const blocked=site.verify(c,mode)
  if(blocked){issue??=blocked;return}
  choices.push({cell:c,roadId:road!.id,path:[]})
 }
 if(suitable(cell,mode))add(cell)
 else if(mode!=='walk'&&(cell.kind==='median'||cell.kind==='green')){
  const s=projectOn(road,p),r=Math.ceil(halfWidth(road))
  const best=new Map<number,{d:number,c:Paving}>()
  for(let z=p.z-r;z<=p.z+r;z++)for(let x=p.x-r;x<=p.x+r;x++){
   const c=site.at.get(x+','+p.y+','+z)
   if(!c||c.roadId!==road.id||Math.abs(c.along-s)>1||!suitable(c,mode))continue
   const d=(x-p.x)**2+(z-p.z)**2,key=Math.sign(c.lateral)
   if(d<(best.get(key)?.d??Infinity))best.set(key,{d,c})
  }
  for(const {c} of best.values())add(c)
 }
 if(choices.length)return {choices}
 return no(issue??fault(mode==='walk'?'NO_WALKWAY':'NO_LANE',mode==='walk'?'接点须在人行道、步道或过街点上':'接点没有可用车道',p,road.id))
}

// The road request is anchored to the main door. Prove its physical
// descent before handing off to the ordinary same-level curb search.
function channels(site:RouteSite,b:Building){
 const blocks=site.grid.catalog?.blocks??site.project.catalog?.blocks
 if(b.entranceDesign){
  const problem=foundationIssue(b,materialResolver(blocks),
   (x,y,z)=>({state:site.final(x,y,z),blockEntity:!!site.grid.entity(x,y,z)}))
  if(problem)return {open:[],issue:fault(problem.code,supportMessage(problem),problem.at)}
 }
 const main=entryGroups(b).find(e=>e.key==='main')!
 const entries=main.lanes,points=entries.flatMap(e=>[e.door,...e.aisle,...e.run])
 const xs=points.map(p=>p.x),zs=points.map(p=>p.z)
 const box={minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs),
  minY:b.entranceDesign?buildingGroundY(b)-1:b.y,maxY:b.y+2}
 const g=new DistrictGrid(box,blocks)
 for(let z=box.minZ;z<=box.maxZ;z++)for(let x=box.minX;x<=box.maxX;x++)for(let y=box.minY;y<=box.maxY;y++){
  const state=site.final(x,y,z)
  if(state)g.cells[g.index(x,y,z)]={state,source:'design',objectId:site.ownerAt(x,y,z),
   protected:site.protectedAt(x,y,z),blockEntity:!!site.grid.entity(x,y,z)}
 }
 const walk=walkers(g)
 const checks=entries.map(lane=>checkLane(g,walk,b,lane))
 const {open}=measureLanes(main,checks)
 const result=checks.find(r=>r!==undefined)
 const issue=result&&fault(result.code,'主入口方向、支撑、净空或连续宽度不满足通行条件',result.at)
 return {open,issue}
}

export function buildingAccess(site:RouteSite,b:Building,mode:RouteMode,id?:string):Access{
 const start=floor(districtEntries(b)[0].door)
 const fail=(i:Issue)=>no({...i,objectId:b.id})
 if(start.y<site.grid.area.minY||start.y>site.grid.area.maxY)
  return fail(fault('ROUTE_BOUNDS','入口标高超出复核范围，请扩大选区高度后重新检查',start))
 if(id&&!site.roads.has(id))return fail(fault('ROAD_NOT_FOUND','指定接入道路已隐藏或已删除',start,id))
 const {open,issue}=channels(site,b)
 if(!open.length)return fail(issue??fault('ENTRY_BLOCKED','主入口受阻',start))
 const choices:Landing[]=[]
 let reason:Issue|undefined
 const record=(i:Issue)=>{reason??=i}
 const valid=(p:Point)=>{
  const {x,y,z}=p
  const obstruction=site.support(p)??site.clear(x,y+1,z)??site.clear(x,y+2,z)??(mode==='freight'?site.clear(x,y+3,z):undefined)
  if(obstruction)record(obstruction)
  return !obstruction
 }
 if(mode!=='walk'){
  if(b.style!=='warehouse')return fail(fault('FREIGHT_GATE','仅仓库装卸口可直接接入车道',start))
  // A loading apron crosses its own curb perpendicularly. Do not let a
  // truck use that sidewalk to get to some other street.
  next:for(const {door,outside} of open){
   const p=floor(door),dx=outside.x-door.x,dz=outside.z-door.z,path=[p]
   if(!valid(p))continue
   let owner:string|undefined
   for(let j=1;j<=16;j++){
    const q={x:p.x+dx*j,y:p.y,z:p.z+dz*j}
    const c=site.at.get(position(q))
    if(c){
     const grade=c.road.network?.grade
     if(owner&&owner!==c.roadId||id&&id!==c.roadId||grade&&(!['L3','L4','L5'].includes(grade)||!carries(c.road,mode))){
      record(fault('FREIGHT_GATE','该道路不允许仓库直接装卸接入',q,c.roadId));continue next
     }
     owner=c.roadId
     if(suitable(c,mode)){
      const blocked=site.verify(c,mode)
      if(blocked)record(blocked)
      else choices.push({cell:c,roadId:c.roadId,path})
      continue next
     }
     if(c.kind!=='sidewalk'&&c.kind!=='cycle')continue next
    }else if(owner||site.columns.has(q.x*67108864+q.z))continue next
    if(!valid(q))continue next
    path.push(q)
   }
  }
 }else{
  // Search only for the first curb. Once there, all further movement is
  // confined to the walk network. Plain terrain is never a detour around
  // a blocked crossing, median or a bridge on another level.
  const queue=open.map(e=>({p:floor(e.run.at(-1)!),path:[floor(e.door),...e.run.slice(0,-1).map(floor)]})),seen=new Set<string>()
  const buildings=site.project.objects.flatMap(o=>o.kind==='building'&&!o.hidden?
   [{box:bounds(o),shape:buildingGeometry(o),x:o.x,z:o.z}]:[])
  let nearest=16
  for(let i=0;i<queue.length;i++){
   const {p,path}=queue[i],k=position(p)
   if(path.length>nearest||seen.has(k))continue
   seen.add(k)
   if(buildings.some(({box,shape,x,z})=>p.y>=box.minY&&p.y<=box.maxY&&hit(box,p.x,p.z)&&
     shape.contains(p.x-x,p.z-z)))continue
   const c=site.at.get(k)
   if(c){
    if(c.road.network?.grade==='L1'){record(fault('EXPRESS_ENTRY','快速路禁止沿街建筑直接开门',p,c.roadId));continue}
    if(!suitable(c,mode)||id&&c.roadId!==id)continue
    const blocked=site.verify(c,mode)
    if(blocked){record(blocked);continue}
    nearest=path.length
    choices.push({cell:c,roadId:c.roadId,path})
    continue
   }
   if(site.columns.has(p.x*67108864+p.z)||!valid(p)||path.length===nearest)continue
   for(const [dx,dz] of normals)queue.push({p:{x:p.x+dx,y:p.y,z:p.z+dz},path:[...path,p]})
  }
 }
 return choices.length?{choices}:fail(reason??fault(mode==='walk'?'NO_WALKWAY':'FREIGHT_GATE',
  mode==='walk'?'门外 16 格内没有可用的同层人行道或步道':'装卸口前方 16 格内没有可用的货运车行接点',start,id))
}

export function nearDoor(b:Building,p:Point){
 return districtEntries(b).some(e=>[e.door,e.outside,e.inside].some(q=>same(p,floor(q))||same(p,q)))
}
