import {roadPath,type Point} from '../../engine/model.ts'
import {normals} from '../district-walk'
import type {Building} from '../model'
import {carries,xyz} from './graph-access'
import {buildingAccess,nearDoor,waypoint,type Landing} from './graph-entry'
import {fault,suitable,type RouteSite} from './graph-site'
import {drive,finishDirection,sameLayer,sidewalk,turn,type Step} from './graph-movement'
import type {Issue,RouteReport,RouteRequest} from './types'

type State=Step&{parent?:State,start?:Landing}
function success(request:RouteRequest,state:State,last:Landing):RouteReport{
 const path:Point[]=[],roads:string[]=[]
 let first=state
 const append=(id:string)=>{if(roads.at(-1)!==id)roads.push(id)}
 append(last.roadId)
 for(let s:State|undefined=state;s;s=s.parent){
  path.push(xyz(s.cell));append(s.roadId);first=s
 }
 const full=[...first.start!.path,...path.reverse(),...last.path.slice().reverse()]
 return {id:request.id,mode:request.mode,reachable:true,roads:roads.reverse(),path:full,length:full.length-1,issues:[]}
}
const dist=(a:Point,b:Point)=>Math.abs(a.x-b.x)+Math.abs(a.z-b.z)+Math.abs(a.y-b.y)
export function search(site:RouteSite,request:RouteRequest):RouteReport{
 const {id,mode,from,to,fromRoad,toRoad,building}=request
 const walk=mode==='walk'
 function fail(issue:Issue):RouteReport{
  return {id,mode,reachable:false,roads:[],path:[],length:0,issues:[{...issue,
   ...(request.required===false?{level:'warning' as const}:{}),...(building?{objectId:building}:{})}]}
 }
 const b=building?site.project.objects.find((o):o is Building=>o.kind==='building'&&o.id===building&&!o.hidden):undefined
 if(building&&!b)return fail(fault('BUILDING_NOT_FOUND','找不到指定的可见主入口',from))
 if(b&&!walk&&b.style!=='warehouse')return fail(fault('FREIGHT_GATE','仅仓库装卸口可直接接入车道',from))
 const startAtDoor=!!b&&nearDoor(b,from),finish=!!b&&!startAtDoor&&nearDoor(b,to)
 if(b&&!startAtDoor&&!finish)
  return fail(fault('ENTRY_MISMATCH','路线两端均不在指定建筑的入口，请核对门口位置和标高',from))
 const starts=b&&!finish?buildingAccess(site,b,mode,fromRoad):waypoint(site,from,mode,fromRoad)
 if(starts.issue)return fail(starts.issue)
 const ends=b&&finish?buildingAccess(site,b,mode,toRoad):waypoint(site,to,mode,toRoad)
 if(ends.issue)return fail(ends.issue)
 const goals=new Map(ends.choices.map(t=>[t.cell.index,t]))
 const queue:State[]=[],seen=new Set<string|number>()
 let reason:Issue|undefined,score=Infinity,priority=Infinity,boundary:Issue|undefined
 const area=site.grid.area
 const target=ends.choices[0].cell
 let nearest=starts.choices[0].cell,remaining=dist(nearest,target)
 function reject(i:Issue,rank:number){
  const d=dist(i.point,target)
  if(rank<priority||rank===priority&&d<score){reason=i;score=d;priority=rank}
 }
 function push(s:State){
  const key=walk?s.cell.index:s.cell.index+':'+s.roadId+':'+s.dir+':'+(s.origin?.index??-1)
  if(seen.has(key))return
  seen.add(key);queue.push(s)
 }
 for(const t of starts.choices)push({cell:t.cell,roadId:t.roadId,dir:0,start:t,origin:t.cell.zone?t.cell:undefined})
 for(let head=0;head<queue.length;head++){
  const state=queue[head],c=state.cell,goal=goals.get(c.index)
  if(head>=640000)return fail(fault('ROUTE_LIMIT','路线检查已达搜索上限，请拆分长路线',c,c.roadId))
  if(goal&&!walk&&!finishDirection(site,state,goal.roadId)){
   reject(fault('ROAD_DIRECTION','路口内的接点不能逆向通行',c,goal.roadId),1)
  }else if(goal){
   if(walk||state.roadId===goal.roadId)return success(request,state,goal)
   if(c.zone){
    const blocked=turn(site,state.roadId,goal.roadId,c.zone,mode)
    if(!blocked)return success(request,state,goal)
    reject(blocked,1)
   }
  }
  const d=dist(c,target)
  if(d<remaining){nearest=c;remaining=d}
  if(!boundary&&(c.x===area.minX||c.x===area.maxX||c.z===area.minZ||c.z===area.maxZ)){
   const b=roadPath(c.road.points).bounds
   if(c.x===area.minX&&b.minX<c.x||c.x===area.maxX&&b.maxX>c.x||
      c.z===area.minZ&&b.minZ<c.z||c.z===area.maxZ&&b.maxZ>c.z)
    boundary=fault('ROUTE_BOUNDS','道路延伸到复核范围外，请扩大选区后重新检查',c,c.roadId)
  }
  for(const [dx,dz] of normals)for(const dy of [0,-1,1]){
   const x=c.x+dx,y=c.y+dy,z=c.z+dz
   const next=site.at.get(x+','+y+','+z)
   if(!next||walk&&seen.has(next.index))continue
   if(!suitable(next,mode)){
    if(walk&&['lane','cycle','median'].includes(next.kind)&&!next.crossing&&sameLayer(site,c,next)){
     const node=next.zone
     const crossing=node&&node.roads.some(id=>site.roads.get(id)?.network?.grade==='L7')
     reject(fault('NO_CROSSING','此处没有可用过街点，不能借用车道',crossing?node:next,next.roadId),crossing?4:5)
    }
    else if(mode==='freight'&&(next.kind==='lane'||next.kind==='shared')&&!carries(next.road,mode))
     reject(fault('FREIGHT_FORBIDDEN','该段不允许货运通行',next,next.roadId),2)
    continue
   }
   const step=walk?(sidewalk(site,c,next)?{cell:next,roadId:next.roadId,dir:0}:undefined):drive(site,state,next,mode)
   if(!step)continue
   if('code' in step){reject(step,1);continue}
   const obstruction=site.verify(next,mode)
   if(obstruction){
    if(!next.lamp)reject(obstruction,next.crossing?0:obstruction.code==='CLEARANCE'?3:2)
    continue
   }
   if(dy){
    const low=dy===1?c:next
    const high=site.clear(low.x,low.y+(mode==='freight'?4:3),low.z,low.roadId)
    if(high){reject(high,2);continue}
   }
   push({...step,parent:state})
  }
 }
 for(const i of site.graph.issues){
  if(i.code==='ACCESS_FORBIDDEN'&&i.roadId&&i.objectId&&
    [i.roadId,i.objectId].includes(starts.choices[0].roadId)&&[i.roadId,i.objectId].includes(ends.choices[0].roadId))reject(i,1)
 }
 if(boundary&&priority>4)return fail(boundary)
 if(reason)return fail(reason)
 const wrong=!walk&&starts.choices[0].roadId===ends.choices[0].roadId
 return fail(fault(wrong?'ROAD_DIRECTION':'ROAD_DISCONNECTED',wrong?'单行方向或隔离带阻止通行':
  walk?'同层步行路面在此中断，请补接步道或过街点':'有向车道在此中断，请核对接点标高、转向及匝道方向',nearest,nearest.roadId))
}
