import type {Point,Road} from '../../engine/model.ts'
import type {GradedCell,RoadSpan,RoadWork} from '../../engine/road-types.ts'
import {materialResolver} from '../terrain/properties'
import {supportsTerrain} from '../terrain/foundation'
import type {TerrainGrid} from '../terrain/types'
import type {PlanOptions} from '../urban/types'
import {supportLayers} from '../urban/roads-site'
import type {Issue,ProfilePoint} from './types'

/** Coordinates are those of the occupied surface block. For a given X/Z
 * several decks (including their clear headroom) may coexist. */
export type Deck=GradedCell&{road:Road,span?:RoadSpan,profile:ProfilePoint,bearing?:boolean}
export type Reach={road:Road,from:number,to:number,cells:Deck[],sections:RoadSpan[]}
type Reservation={lo:number,hi:number,road:Road,deck?:Deck,role:string,solid:boolean,work?:RoadWork}
type Column={decks:Deck[],reserved:Reservation[]}
type Fault={code:string,message:string,point:Point,suggestion:string}
type Use='earth'|'contact'|'bridge'|'tunnel'|'halo'|'bank'|'wet'|'channel'|'exit'
export const sides=[[-1,0],[0,-1],[1,0],[0,1]] as const
// Unique at all legal X/Z coordinates, including the negative world border.
export const columnKey=(x:number,z:number)=>x*67108864+z
const point=(x:number,y:number,z:number)=>({x,y,z})
export const fault=(code:string,message:string,point:Point,suggestion:string):Fault=>({
 code,message,point:{x:point.x,y:point.y,z:point.z},suggestion
})
const survey='请补全区块和地下采样，核对现场后重新试算'
const avoid='请移动路线或调整标高，避开需要保留的位置'
const foundation='请复核逐层承重，改用连续的稳定地层或移动基础'
const headroom='请抬高上层、降低下层或移动路线，给下穿通道留足净空'

export function createSite(grid:TerrainGrid,options:PlanOptions){
 const columns=new Map<number,Column>(),works=new Map<string,RoadWork[]>(),writes=new Map<string,number>()
 const issues:Issue[]=[],groups=new Map<string,Issue>()
 const resolve=materialResolver(grid.catalog?.blocks)
 const {area}=grid
 let piers=0,steps=0
 function check(){
  if(!(++steps&2047))options.signal?.throwIfAborted()
 }
 function report(road:Road,f:Fault){
  const k=road.id+'\0'+f.code+'\0'+f.message
  const old=groups.get(k)
  if(old){old.count=(old.count??1)+1;return}
  if(issues.length>=128)return
  const problem:Issue={level:'error',...f,roadId:road.id,count:1}
  groups.set(k,problem);issues.push(problem)
 }
 function fail(d:Deck,f:Fault){
  report(d.road,f)
  d.profile.support='未通过 · '+f.message
  return false
 }
 function column(x:number,z:number){
  const key=columnKey(x,z)
  let col=columns.get(key)
  if(!col){col={decks:[],reserved:[]};columns.set(key,col)}
  return col
 }
 function xy(x:number,z:number){return columns.get(columnKey(x,z))}
 function at(x:number,z:number){return xy(x,z)?.decks??[]}
 function scope(x:number,y:number,z:number,write=true):Fault|undefined{
  if(y<grid.minY||y>grid.maxY||Math.abs(x)>29999983||Math.abs(z)>29999983||
     write&&(x<area.minX||x>area.maxX||z<area.minZ||z>area.maxZ||y<area.minY||y>area.maxY))
   return fault('ROAD_BOUNDS','路面、支撑或净空超出选区或维度',point(x,y,z),'请扩大选区、缩窄断面或调整标高')
 }
 function conflict(x:number,z:number,lo:number,hi:number,solid=false,commit=false):Fault|undefined{
  for(const r of xy(x,z)?.reserved??[]){
   if(lo>r.hi||hi<r.lo||solid&&r.solid&&r.role==='支撑')continue
   if(commit&&r.deck&&r.role==='道路'&&lo>r.deck.y)
    r.deck.profile.clearance=Math.min(r.deck.profile.clearance,lo-r.deck.y-1)
   return fault('ROAD_CLEARANCE','与「'+r.road.name+'」的'+r.role+'重叠或跨层净空不足',
    point(x,Math.max(lo,r.lo),z),headroom)
  }
 }
 function keep(road:Road,w:RoadWork){
  if(w.x<area.minX||w.x>area.maxX||w.z<area.minZ||w.z>area.maxZ)return
  const {reserved}=column(w.x,w.z)
  reserved.push({lo:w.lo,hi:w.hi,role:'既有结构',road,solid:false,work:w})
  if(w.role==='abutment'||w.role==='pier'||w.role==='foundation'||w.role==='tunnel-floor')
   reserved.push({lo:w.lo-supportLayers,hi:w.lo-1,role:'支撑',road,solid:true})
 }
 // Reconstruct a retained bridge's clear channel from the old span and
 // its physical outer ledges, without rebuilding or editing that bridge.
 function retainChannel(d:Deck){
  function retain(x:number,z:number){
   if(x<area.minX||x>area.maxX||z<area.minZ||z>area.maxZ)return
   const water=grid.column(x,z).water
   if(water===null)return
   const {reserved}=column(x,z)
   if(!reserved.some(r=>r.role==='保留水道'&&r.lo===water+1))
    reserved.push({lo:water+1,hi:water+2,role:'保留水道',road:d.road,solid:false})
  }
  retain(d.x,d.z)
  for(const [dx,dz] of sides){
   const x=d.x+dx,z=d.z+dz
   if(xy(x,z)?.reserved.some(r=>r.road===d.road&&r.work?.role==='ledge'&&d.y>r.lo&&d.y<=r.hi))retain(x,z)
  }
 }
 function reserve(d:Deck,existing=false){
  const {x,y,z}=d
  const hi=y+Math.max(d.clearance,d.lamp?5:0)
  const lo=y-(existing&&d.structure==='ground'?d.road.foundation??0:0)
  const problem=existing?undefined:conflict(x,z,lo,hi,false,true)
  if(problem)fail(d,problem)
  const col=column(x,z)
  col.decks.push(d);col.reserved.push({lo,hi,road:d.road,deck:d,role:'道路',solid:false})
  if(existing&&d.structure==='ground')
   col.reserved.push({lo:lo-supportLayers,hi:lo-1,role:'支撑',road:d.road,solid:true})
  if(existing&&d.structure!=='ground'&&d.structure!=='tunnel'&&d.span?.keepWater!==false)retainChannel(d)
 }
 function material(d:Deck,state:string,x:number,y:number,z:number,bearing=true,surface=false){
  try{
   const m=resolve(state)
   const known=m.verified||m.id.startsWith('minecraft:')
   if(known&&m.paintable&&!m.air&&(!m.gravity||surface)&&!m.fluid&&!m.attached&&(!bearing||m.support===true))return m.state
  }catch{/* Keep the location and full state in the issue. */}
  fail(d,fault('ROAD_MATERIAL','结构材料未注册、属性错误或承重不明 '+state,
   point(x,y,z),'请导入目标整合包的状态物性，换用已核实的稳定材料'))
 }

 // A missing voxel is never equivalent to air. A buried air block inside a
 // proposed bore, or just beyond the liner, indicates an unexamined void.
 function inspect(x:number,y:number,z:number,use:Use):Fault|undefined{
  check()
  const probe=use==='contact'||use==='halo'||use==='bank'||use==='channel'
  const outside=scope(x,y,z,!probe&&use!=='exit')
  if(outside)return outside
  const reason=probe?undefined:grid.blocked(x,y,z)
  const entity=grid.entity(x,y,z)
  if(entity||reason?.includes('方块实体'))return fault('ROAD_ENTITY',
   '施工或勘测位置含方块实体'+(entity?' '+entity:''),point(x,y,z),avoid)
  if(reason){
   if(/区块|未知|未完整|缺失/.test(reason))return fault('ROAD_UNKNOWN',reason,point(x,y,z),survey)
   return fault('ROAD_PROTECTED',reason+'占用施工位置',point(x,y,z),avoid)
  }
  const state=grid.block(x,y,z)
  if(!state)return fault('ROAD_UNKNOWN','缺块或地下状态未知',point(x,y,z),survey)
  let m
  try{m=resolve(state)}catch{return fault('ROAD_UNKNOWN','方块属性无法核实 '+state,point(x,y,z),survey)}
  if(!m.registered)return fault('ROAD_UNKNOWN','未注册的地层 '+state,point(x,y,z),survey)
  if(m.blockEntity)return fault('ROAD_ENTITY','存档方块实体 '+state,point(x,y,z),avoid)
  if(use==='channel'){
   if(!m.air)return fault('ROAD_WATER_CLEARANCE','保留水道净空内已有障碍物 '+state,point(x,y,z),
    '请复核两格通航净空并避开原设施')
   return
  }
  const bore=use==='tunnel'||use==='halo'||use==='exit'
  if(m.fluid){
   if(use==='wet'&&m.id==='minecraft:water')return
   return fault(bore||use==='bank'?'ROAD_SEEP':'ROAD_WATER',
    bore?'隧道边界渗水或接触流体':use==='bank'?'挖方会打通相邻水体':'施工或支撑侵入水面、液体或含水方块',
    point(x,y,z),'请避让水体或重新设计防水边界，再检查水道连通性')
  }
  if(use==='bank')return
  if(use==='exit'){
   if(!m.walkThrough)return fault('ROAD_PORTAL','洞口外的第一步缺少净空 '+state,point(x,y,z),
    '请延伸接坡，核对洞口外的净空和地层')
   return
  }
  if(m.air){
   if(use==='contact')return fault('ROAD_SUPPORT','基础下方存在空洞，缺少连续支撑',point(x,y,z),foundation)
   if(bore||use==='earth'){
    const col=grid.column(x,z)
    if(col.unknown||col.ground===null)return fault('ROAD_UNKNOWN',col.unknown??'地下未探明',point(x,y,z),survey)
    if(y<=col.ground)return fault('ROAD_CAVITY',bore?'隧道断面或衬砌外侧存在地下空腔':'路基中存在未探明的空腔',point(x,y,z),
     '请补勘并避开洞穴或加固空腔后再开挖')
   }
   return
  }
  if(m.id==='minecraft:bedrock'&&!probe)return fault('ROAD_BEDROCK','不可开挖基岩',point(x,y,z),avoid)
  if(!probe&&!m.paintable)return fault('ROAD_MATERIAL','当前状态禁止开挖或替换 '+state,point(x,y,z),avoid)
  if((use==='earth'||use==='bridge')&&m.replaceable&&m.vegetation)return
  const role=grid.role?.(x,y,z)
  if(!supportsTerrain(m,!!role&&role!=='cover')){
   if(m.ground)return fault('ROAD_SUPPORT','地层承重未核实或无法支撑 '+state,point(x,y,z),foundation)
   return fault('ROAD_FACILITY','存在人工设施或不可安全开挖的覆盖物 '+state,point(x,y,z),avoid)
  }
  if(m.gravity&&bore)return fault('ROAD_GRAVITY','隧道开挖会扰动重力材料 '+state,point(x,y,z),
   '请避开松散层，改用经核实的稳定围岩')
 }

 function range(x:number,z:number,lo:number,hi:number,use:Use){
  for(let y=lo;y<=hi;y++){
   const problem=inspect(x,y,z,use)
   if(problem)return problem
  }
 }

 function keepChannel(d:Deck,x:number,z:number,surface:number){
  const lo=surface+1,hi=surface+2
  const reserved=column(x,z).reserved
  const shared=reserved.some(r=>r.role==='保留水道'&&r.lo===lo)
  const issue=(shared?undefined:conflict(x,z,lo,hi))??range(x,z,lo,hi,'channel')
  if(issue)return fail(d,issue)
  if(!shared)reserved.push({lo,hi,road:d.road,role:'保留水道',solid:false})
  return true
 }

 // An open portal may have no adjoining road object. Reserve the actual
 // step and its clear exit first, so a later support cannot block it.
 function keepExit(d:Deck,x:number,z:number){
  const {ground,unknown,water}=grid.column(x,z)
  if(unknown||ground===null)return fail(d,fault('ROAD_UNKNOWN',unknown??'洞口外地层未知',point(x,d.y,z),survey))
  if(water!==null)return fail(d,fault('ROAD_SEEP','隧道出口与水道相接',point(x,water,z),avoid))
  if(Math.abs(ground-d.y)>1)return fail(d,fault('ROAD_PORTAL','洞口外的接坡被阻断或高差超过一格',point(x,d.y,z),
   '请延伸地面接坡，保证洞口内外路面连续'))
  const hi=Math.max(ground,d.y)+d.clearance
  const reserved=column(x,z).reserved
  if(reserved.some(r=>r.role==='洞口'&&r.lo===ground+1&&r.hi>=hi))return true
  const problem=inspect(x,ground,z,'halo')??contact(x,z,ground)??
   conflict(x,z,ground+1,hi)??range(x,z,ground+1,hi,'exit')
  if(problem)return fail(d,problem)
  reserved.push({lo:ground-supportLayers+1,hi:ground,role:'支撑',road:d.road,solid:true},
   {lo:ground+1,hi,role:'洞口',road:d.road,solid:false})
  return true
 }

 // Follow authored fill and loose sediment through to their host rock.
 // Merely checking two cells at the top would approve a floating platform.
 function contact(x:number,z:number,top:number){
  let y=top
  for(;;y--){
   const problem=inspect(x,y,z,'contact')
   if(problem)return problem
   if(y>top-supportLayers+1)continue
   const mat=resolve(grid.block(x,y,z)!)
   if(y===grid.minY){
    if(mat.gravity)return fault('ROAD_SUPPORT','松散层下缺少稳定持力层',point(x,y,z),foundation)
    break
   }
   if(!mat.gravity&&!grid.role?.(x,y,z))break
  }
  return conflict(x,z,top-supportLayers+1,top,true)
 }
 function footing(d:Deck,x:number,z:number,top:number){
  const problem=contact(x,z,top)
  if(problem)return fail(d,problem)
  column(x,z).reserved.push({lo:top-supportLayers+1,hi:top,role:'支撑',road:d.road,deck:d,solid:true})
  return true
 }

 // Group only after a complete physical check. The road object receives no
 // candidate work until every road and all their shared boundaries pass.
 function put(d:Deck,x:number,z:number,lo:number,hi:number,state:string,role:string,use:Use='earth'){
  if(lo>hi)return true
  const bearing=role!=='rail'
  const materialId=material(d,state,x,lo,z,bearing)
  if(!materialId)return false
  // The outside corner of a ramp meeting a viaduct belongs to both rims.
  // Share just this identical railing; never suppress a pier or reuse a
  // reserved work from a road outside the current transaction.
  if((role==='rail'||role==='ledge')&&xy(x,z)?.reserved.some(r=>r.role==='结构'&&r.work?.role===role&&
     r.lo===lo&&r.hi===hi&&r.work.state===materialId))return true
  const problem=conflict(x,z,lo,hi,bearing,true)??range(x,z,lo,hi,use)
  if(problem)return fail(d,problem)
  const count=(writes.get(d.roadId)??0)+hi-lo+1
  if(count>1250000)throw Error('单条道路结构超过 125 万格，请按完整桥跨或洞口分段')
  writes.set(d.roadId,count)
  const list=works.get(d.roadId)??[]
  const work={x,z,lo,hi,state:materialId,role}
  list.push(work)
  works.set(d.roadId,list)
  column(x,z).reserved.push({lo,hi,road:d.road,deck:d,role:'结构',solid:bearing,work})
  return true
 }

 return {grid,check,report,fail,at,reserve,keep,keepChannel,keepExit,material,conflict,inspect,range,contact,footing,put,resolve,issues,works,
  countPier:()=>piers++,get piers(){return piers}}
}
export type Site=ReturnType<typeof createSite>
