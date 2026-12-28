import {inBounds,type Emit,type Point,type RoadSurface} from '../../engine/model.ts'
import {positionAt,projectOn} from '../../engine/graded-geometry.ts'
import type {GradedCell} from '../../engine/road-types.ts'
import {normals} from '../district-walk'
import {design,type Project,type Road} from '../model'
import {materialResolver} from '../terrain/properties'
import type {TerrainGrid} from '../terrain/types'
import {supportLayers} from '../urban/roads-site'
import {carries,closed,gradeAccess,position,xyz} from './graph-access'
import {overlay,type Written} from './graph-overlay'
import type {Issue,Junction,NetworkGraph,RouteMode} from './types'

export type Paving=GradedCell&{road:Road,index:number,zone?:Junction}

export function fault(code:string,message:string,p:Point,roadId?:string):Issue{
 return {code,level:'error',message,point:xyz(p),...(roadId?{roadId}:{})}
}

function legacy(r:Road,s:RoadSurface):GradedCell{
 const along=projectOn(r,s),p=positionAt(r,along)
 return {...s,kind:s.kind==='lamp_base'?'shoulder':s.kind,along,lateral:p.dx*(s.z-p.z)-p.dz*(s.x-p.x),
  layer:0,structure:'ground',state:s.kind==='lane'?r.material:r.sidewalkMaterial,clearance:r.clearance??0,
  edge:false,crossing:false,junction:false,lamp:s.kind==='lamp_base'}
}

export function suitable(c:Paving,mode:RouteMode){
 if(!carries(c.road,mode))return false
 return mode==='walk'?c.kind==='path'||c.kind==='shared'||c.kind==='sidewalk'||c.crossing:
  c.kind==='lane'||c.kind==='shared'
}

/** The terrain grid excludes the proposed roads. Paint the real merged road
 * surfaces and all subsequent building, prefab and manual writes once. */
export function routeSite(project:Project,grid:TerrainGrid,graph:NetworkGraph){
 const clip={...grid.area,minY:grid.minY,maxY:grid.maxY}
 const items=project.objects.filter(o=>!o.hidden&&o.kind!=='terrain')
 const roads=new Map(items.filter((o):o is Road=>o.kind==='road').map(r=>[r.id,r]))
 const ringEntries=new Map<string,Set<string>>()
 for(const road of roads.values())for(const t of road.network?.turns??[]){
  if(!t.allow||roads.get(t.to)?.network?.shape!=='roundabout')continue
  const entries=ringEntries.get(t.to)??new Set<string>()
  entries.add(road.id+'@'+position(t.at))
  ringEntries.set(t.to,entries)
 }
 const lengths=new Map<string,number>()
 for(const r of roads.values())if(closed(r)){
  let length=0
  for(let i=1;i<r.points.length;i++)length+=Math.hypot(r.points[i].x-r.points[i-1].x,r.points[i].z-r.points[i-1].z)
  lengths.set(r.id,length)
 }
 const resolve=materialResolver(grid.catalog?.blocks??project.catalog?.blocks)
 const cells:Paving[]=[],at=new Map<string,Paving>(),columns=new Map<number,Paving|null>()
 const written=overlay(clip),states=new Map<string,Written>()
 const protectedAt=(x:number,y:number,z:number)=>project.zones.some(b=>inBounds(b,x,y,z))
 let owner=''
 const emit:Emit=(x,y,z,state)=>{
  if(protectedAt(x,y,z))return
  let value=states.get(state)
  if(!value||value.owner!==owner){value={owner,state};states.set(state,value)}
  written.put(x,y,z,value)
 }
 emit.source=id=>{owner=id}
 emit.roadSurface=s=>{
  const road=roads.get(s.roadId)
  if(!road)return
  const c:Paving={...(s.cell??legacy(road,s)),road,index:cells.length}
  cells.push(c);at.set(position(c),c)
  const k=c.x*67108864+c.z
  columns.set(k,columns.has(k)?null:c)
 }
 design(items,emit,clip)

 // During a manoeuvre the winning pavement ID may change several times.
 // Keep the incoming road until leaving the same junction's physical area.
 const zones=new Map<string,Junction[]>()
 for(const n of graph.nodes)if(n.roads.length>1&&n.kind!=='sidewalk'){
  for(const id of n.roads){
   const a=zones.get(id)??[]
   a.push(n);zones.set(id,a)
  }
 }
 const radius=new Map(graph.nodes.map(n=>[n,Math.max(0,...n.roads.map(id=>{
  const road=roads.get(id)
  if(!road)return 0
  const s=road.network?.section
  return s?s.reduce((w,b)=>w+(['lane','median','shared'].includes(b.kind)?b.width:0),0)/2:road.width/2
 }))]))
 for(const c of cells){
  if(c.kind!=='lane'&&c.kind!=='shared')continue
  let best=Infinity
  for(const n of zones.get(c.roadId)??[]){
   if(Math.abs(c.y-n.y)>1)continue
   const r=radius.get(n)!+1,d=Math.max(Math.abs(n.x-c.x),Math.abs(n.z-c.z))
   const overlap=c.roadIds?.some(id=>id!==c.roadId&&n.roads.includes(id))
   if(d<best&&(d<=r||overlap&&d<=r*3)){c.zone=n;best=d}
  }
 }
 const slopes=new Map(graph.issues.filter(i=>i.code==='RAMP_SLOPE'||i.code==='ROAD_SLOPE').map(i=>[i.roadId,i]))
 function final(x:number,y:number,z:number){
  if(!inBounds(clip,x,y,z))return
  const raw=grid.block(x,y,z)
  if(raw===undefined)return
  return written.get(x,y,z)?.state??raw
 }
 function clear(x:number,y:number,z:number,roadId?:string){
  const state=final(x,y,z)
  if(!state)return fault('UNKNOWN_CHUNK','区块不完整或净空超出复核范围',{x,y,z},roadId)
  const m=resolve(state)
  if(!m.registered)return fault('UNKNOWN_COLLISION','净空方块碰撞性质未知 '+state,{x,y,z},roadId)
  if(!m.walkThrough||grid.entity(x,y,z))return fault('CLEARANCE','净空被 '+state+' 占用',{x,y,z},roadId)
 }
 function support(p:Point,roadId?:string){
  const {x,y,z}=p,state=final(x,y,z)
  if(!state)return fault('UNKNOWN_CHUNK','区块不完整或支撑超出复核范围',p,roadId)
  const m=resolve(state)
  if(!m.registered||m.support===undefined)return fault('UNKNOWN_SUPPORT','承重性质未知 '+state,p,roadId)
  if(!m.support||m.fluid||m.attached||m.blockEntity||grid.entity(x,y,z))return fault('NO_SUPPORT','脚下或路基缺少连续支撑 '+state,p,roadId)
 }
 function inspect(c:Paving,mode:RouteMode){
  const {x,y,z,roadId,road}=c
  // Load the full column for foundations and overhead obstructions, but
  // do not let a detour travel on decks outside the requested Y interval.
  if(y<grid.area.minY||y>grid.area.maxY)
   return fault('ROUTE_BOUNDS','道路标高超出复核范围，请扩大选区高度后重新检查',c,roadId)
  const slope=slopes.get(roadId)
  if(slope)return slope
  // An inadmissible shared lane can win an entire strip through a divided
  // road. A same-owner walk across it would never trigger a road transition.
  if(mode==='walk'&&c.junction)for(const id of c.roadIds??[]){
   const other=roads.get(id)
   if(other&&id!==roadId&&gradeAccess(road,other)==='forbidden')
    return {...fault('ACCESS_FORBIDDEN','此处道路等级不允许直接步行接入',c,roadId),objectId:id}
  }
  const actual=written.get(x,y,z)
  if(actual?.owner!==roadId)return fault('OVERWRITE',actual?'路面已被 '+actual.owner+' 覆盖':'受保护或缺少设计路面',c,roadId)
  const base=support(c,roadId)
  if(base)return base
  const h=mode==='walk'?2:Math.max(mode==='freight'?3:2,c.clearance)
  for(let j=1;j<=h;j++){
   const obstruction=clear(x,y+j,z,roadId)
   if(obstruction)return obstruction
  }
  if(c.structure!=='ground')return
  // Probe through a designed fill to the two continuous bearing layers.
  // Bridge decks, ramps and linings have a separate full-section audit.
  const top=grid.block(x,y,z)
  if(top){
   const m=resolve(top)
   if(!m.registered||m.support===undefined&&!m.replaceable)return fault('UNKNOWN_SUPPORT','原地层承重性质未知 '+top,c,roadId)
  }
  let depth=0
  for(let j=y-1;j>=grid.minY;j--){
   const problem=support({x,y:j,z},roadId)
   if(problem)return problem
   if(written.get(x,j,z)?.owner===roadId){depth=0;continue}
   if(++depth>=supportLayers&&!resolve(final(x,j,z)!).gravity&&!grid.role?.(x,j,z))break
  }
  if(depth<supportLayers)return fault('NO_SUPPORT','地基未到达连续承重层',c,roadId)
 }
 const memo=new Map<RouteMode,(Issue|null|undefined)[]>()
 function verify(c:Paving,mode:RouteMode){
  // Vehicle and freight clearance coincide on roads already requiring
  // three or more free blocks. Lower profiles still need separate tests.
  const key=mode==='freight'&&c.clearance>=3?'vehicle':mode
  let checked=memo.get(key)
  if(!checked){checked=[];memo.set(key,checked)}
  if(checked[c.index]===undefined)checked[c.index]=inspect(c,mode)??null
  return checked[c.index]??undefined
 }
 // A district can have 128 doors using the same arteries. Reuse the
 // ordered geometric neighbours only for this painted snapshot. Lane
 // direction, turns, grade eligibility and clearance remain per search.
 const adjacent:(Paving[]|undefined)[]=[]
 function neighbours(c:Paving){
  const known=adjacent[c.index]
  if(known)return known
  const out:Paving[]=[]
  for(const [dx,dz] of normals){
   const x=c.x+dx,z=c.z+dz
   const single=columns.get(x*67108864+z)
   if(single){
    if(Math.abs(single.y-c.y)<=1)out.push(single)
   }else if(single===null){
    // Multiple decks in one column need exact lookup in the original
    // order (same height, down, up), including same-voxel overwrites.
    for(const dy of [0,-1,1]){
     const next=at.get(x+','+(c.y+dy)+','+z)
     if(next)out.push(next)
    }
   }
  }
  adjacent[c.index]=out
  return out
 }
 return {project,grid,graph,roads,slopes,cells,at,columns,final,support,clear,verify,neighbours,lengths,ringEntries,zones}
}
export type RouteSite=ReturnType<typeof routeSite>
