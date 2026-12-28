import type {Road} from '../../engine/model.ts'
import {projectOn} from '../../engine/graded-geometry.ts'
import {acceptsTurn,connection,gradeAccess,halfWidth,position,ramp} from './graph-access'
import {fault,type Paving,type RouteSite} from './graph-site'
import type {Issue,Junction,RouteMode} from './types'

export type Step={cell:Paving,roadId:string,dir:number,origin?:Paving}
function delta(site:RouteSite,r:Road,from:number,to:number){
 const length=site.lengths.get(r.id),d=to-from
 return length&&Math.abs(d)>length/2?d-Math.sign(d)*length:d
}
function permits(c:Paving,dir:number){
 const d=c.direction??c.road.network?.direction
 return !dir||!d||d==='both'||d===(dir>0?'forward':'reverse')
}
function aligned(site:RouteSite,id:string,a:Paving|Junction,b:Paving|Junction){
 const road=site.roads.get(id)!
 const at=(p:Paving|Junction)=>'along' in p&&p.roadId===id?p.along:projectOn(road,p)
 const d=delta(site,road,at(a),at(b))
 const dir=Math.abs(d)<1e-6?0:Math.sign(d)
 const rule=road.network?.direction
 if(dir&&rule&&rule!=='both'&&rule!==(dir>0?'forward':'reverse'))return false
 for(const p of [a,b])if('along' in p&&p.roadId===id&&!permits(p,dir))return false
 return true
}
// If either waypoint falls inside an intersection there may be no ordinary
// lane step on which to check its direction. Verify that partial leg here.
export function finishDirection(site:RouteSite,s:Step,id:string){
 const n=s.cell.zone
 if(!n)return true
 if(s.roadId===id)return !s.origin||aligned(site,id,s.origin,s.cell)
 return (!s.origin||aligned(site,s.roadId,s.origin,n))&&aligned(site,id,n,s.cell)
}
export function sameLayer(site:RouteSite,a:Paving,b:Paving){
 if(a.roadId===b.roadId)return true
 if(a.y!==b.y)return false
 if(!ramp(a.road)&&!ramp(b.road))return a.layer===b.layer&&gradeAccess(a.road,b.road)!=='forbidden'
 // A ramp changes layers at a real landing. A nearby sidewalk on the
 // opposite deck must not gain access midway along the ramp.
 const reach=halfWidth(a.road)+halfWidth(b.road)+1
 return site.zones.get(a.roadId)?.some(n=>n.roads.includes(b.roadId)&&
  Math.abs(n.y-a.y)<=1&&Math.hypot(a.x-n.x,a.z-n.z)<=reach&&
  connection(a.road,b.road,n)!=='forbidden')??false
}
export function sidewalk(site:RouteSite,a:Paving,b:Paving){
 if(!sameLayer(site,a,b))return false
 // The rounded curb at a bare endpoint isn't an authorized crossing.
 return a.roadId!==b.roadId||a.crossing||b.crossing||a.kind!=='sidewalk'||b.kind!=='sidewalk'||
  Math.sign(a.lateral)===Math.sign(b.lateral)
}
export function turn(site:RouteSite,a:string,b:string,n:Junction,mode:RouteMode){
 const from=site.roads.get(a),to=site.roads.get(b)
 if(!from||!to||!n.roads.includes(a)||!n.roads.includes(b))
  return fault('ROAD_DISCONNECTED','两条路没有同层接点',n,a)
 const entries=site.ringEntries.get(b)
 if(a!==b&&entries&&!entries.has(a+'@'+position(n)))
  return {...fault('TURN_FORBIDDEN','此处未指定环岛入口',n,a),objectId:b}
 if(!acceptsTurn(from,to,n,mode)){
  const denied=connection(from,to,n)==='forbidden'
  return {...fault(denied?'ACCESS_FORBIDDEN':'TURN_FORBIDDEN',denied?'道路等级或连接方式不允许直接接入':'此处禁止转入 '+to.name,n,a),objectId:b}
 }
}

// Keep the incoming road and the direction of approach through the entire
// junction. A temporary change of winning pavement cannot bypass a turn ban
// by making two zero-length turns at the same intersection.
export function drive(site:RouteSite,s:Step,b:Paving,mode:RouteMode):Step|Issue|undefined{
 const a=s.cell,entry=a.zone,exit=b.zone
 if(a.layer!==b.layer&&!ramp(a.road)&&!ramp(b.road))return
 if(entry&&entry===exit)return {cell:b,roadId:s.roadId,dir:s.dir,origin:s.origin}
 const incoming=site.roads.get(s.roadId)!
 let dir=s.dir,d=0
 const sign=(d:number)=>Math.abs(d)>1e-6?Math.sign(d):0
 if(entry){
  if(s.origin&&s.roadId!==b.roadId&&!aligned(site,s.roadId,s.origin,entry))return
  const issue=turn(site,s.roadId,b.roadId,entry,mode)
  if(issue)return issue
  if(s.roadId!==b.roadId)dir=0
  // Two wide junctions can meet in the middle of a short connector. The
  // directed span still exists even when no unmerged lane cell survives.
  if(exit&&!site.graph.edges.some(e=>e.roadId===b.roadId&&e.from===entry.id&&e.to===exit.id&&
    (mode==='freight'?e.freight:e.vehicles)))return
  d=delta(site,b.road,projectOn(b.road,entry),exit?projectOn(b.road,exit):b.along)
 }else if(exit){
  if(!exit.roads.includes(s.roadId))return
  d=delta(site,incoming,a.along,projectOn(incoming,exit))
 }else{
  if(a.roadId!==b.roadId)return
  d=delta(site,incoming,a.along,b.along)
 }
 const travel=sign(d)
 if(travel&&dir&&travel!==dir)return
 dir=travel||dir
 if(!entry&&!permits(a,dir))return
 if((entry||!exit)&&!permits(b,dir)){
  if(entry&&ramp(b.road))return fault('ROAD_DIRECTION','匝道禁止反向驶入',entry,b.roadId)
  return
 }
 return {cell:b,roadId:exit&&!entry?s.roadId:b.roadId,dir}
}
