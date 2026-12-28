import {roadPath,type Point} from '../../engine/model.ts'
import type {Building} from '../model'
import {carries,xyz} from './graph-access'
import {buildingAccess,nearDoor,waypoint,type Landing} from './graph-entry'
import {fault,suitable,type Paving,type RouteSite} from './graph-site'
import {drive,finishDirection,sameLayer,sidewalk,turn,type Step} from './graph-movement'
import type {Issue,RouteReport,RouteRequest} from './types'

type State=Step&{parent?:State,start?:Landing}
const limit=640000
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

// Many doors share the same promenade destination. A walking state has
// no turn history, so the shortest distance to that cell can be reused.
// Keep the cache private to one immutable, merged road snapshot.
type WalkField={distance:Uint32Array,frontier:Paving[]}
const walks=new WeakMap<RouteSite,{goal:number,field?:WalkField}>()
function sharedWalk(site:RouteSite,starts:Landing[],goal:Paving){
 // The original search's visit budget must never be bypassed.
 if(site.cells.length>limit)return
 const saved=walks.get(site)
 if(saved?.goal!==goal.index){
  if(!saved?.field)walks.set(site,{goal:goal.index})
  return
 }
 function edge(a:Paving,b:Paving){
  if(!sidewalk(site,a,b))return false
  if(a.y===b.y)return true
  const low=a.y<b.y?a:b
  return !site.clear(low.x,low.y+3,low.z,low.roadId)
 }
 if(!saved.field){
  saved.field={distance:new Uint32Array(site.cells.length),frontier:[goal]}
  saved.field.distance[goal.index]=1
 }
 // Forward BFS breaks equal-length ties by starting order, then the
 // first eligible neighbour in raster order at every subsequent step.
 // Walking down the exact distances in that order reproduces its path.
 const field=saved.field,d=field.distance
 let first:Landing|undefined
 // Grow by complete levels so all equally short approaches are known.
 // A nearby second trip need not materialize the rest of the district.
 while(!first){
  for(const t of starts)if(d[t.cell.index]&&(!first||d[t.cell.index]<d[first.cell.index]))first=t
  if(first)break
  if(!field.frontier.length)return // Forward search owns all diagnostics.
  const next:Paving[]=[]
  for(const to of field.frontier)for(const from of site.neighbours(to)){
   if(d[from.index]||!suitable(from,'walk')||!edge(from,to)||site.verify(from,'walk'))continue
   d[from.index]=d[to.index]+1
   next.push(from)
  }
  field.frontier=next
 }
 let state:State={start:first,cell:first.cell,roadId:first.roadId,dir:0}
 while(state.cell!==goal){
  const c=state.cell
  const cell=site.neighbours(c).find(n=>d[n.index]===d[c.index]-1&&edge(c,n))
  if(!cell)return
  state={cell,roadId:cell.roadId,dir:0,parent:state}
 }
 return state
}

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
 if(walk&&ends.choices.length===1){
  const state=sharedWalk(site,starts.choices,ends.choices[0].cell)
  if(state)return success(request,state,ends.choices[0])
 }
 const goals=new Map(ends.choices.map(t=>[t.cell.index,t]))
 const queue:State[]=[],seen=new Set<string|number>()
 const visited=site.cells.length<=limit?new Uint8Array(site.cells.length*(walk?1:3)):undefined
 let reason:Issue|undefined,score=Infinity,priority=Infinity,boundary:Issue|undefined
 const area=site.grid.area
 const target=ends.choices[0].cell
 let nearest=starts.choices[0].cell,remaining=dist(nearest,target)
 function reject(i:Issue,rank:number){
  const d=dist(i.point,target)
  if(rank<priority||rank===priority&&d<score){reason=i;score=d;priority=rank}
 }
 function push(s:State){
  // The ordinary lane state is completely determined by its cell and
  // direction. At a junction retain the incoming road and approach.
  const key=walk?s.cell.index:!s.origin&&s.roadId===s.cell.roadId?s.cell.index*3+s.dir+1:
   s.cell.index+':'+s.roadId+':'+s.dir+':'+(s.origin?.index??-1)
  if(visited&&typeof key==='number'){
   if(visited[key])return
   visited[key]=1
  }else{
   if(seen.has(key))return
   seen.add(key)
  }
  queue.push(s)
 }
 for(const t of starts.choices)push({cell:t.cell,roadId:t.roadId,dir:0,start:t,origin:t.cell.zone?t.cell:undefined})
 for(let head=0;head<queue.length;head++){
  const state=queue[head],c=state.cell,goal=goals.get(c.index)
  if(head>=limit)return fail(fault('ROUTE_LIMIT','路线检查已达搜索上限，请拆分长路线',c,c.roadId))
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
  for(const next of site.neighbours(c)){
   if(walk&&(visited?visited[next.index]:seen.has(next.index)))continue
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
   if(c.y!==next.y){
    const low=c.y<next.y?c:next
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
