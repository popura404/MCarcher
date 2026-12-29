import {paintBiomes} from './biomes'
import {groundMaterial,materialResolver} from './properties'
import {compileRecipe,pickMaterial} from './recipes'
import {applyShore} from './shore'
import type {BasinTool,NatureReport,Outlet,RiverTool} from './tool-types'
import type {TerrainGrid,TerrainSink} from './types'
import {blockedSpan,inside,neighbours,raster} from './tool-geometry'
import {basinShape,riverShape,type WaterMap} from './water-shape'
import {riverLayout} from './river-layout'
import {buildRiverBanks,type BuiltBanks} from './river-banks'
import {buildRiverFacilities} from './river-facilities'

type WaterTool=RiverTool|BasinTool

/** Inspect every face exposed to the proposed source blocks, not just
 * the 2-D silhouette. A tunnel may drain an apparently well-sealed bank. */
function containment(grid:TerrainGrid,sink:TerrainSink,spec:WaterTool,wet:WaterMap,banks?:BuiltBanks){
 const {area}=grid,{index,point}=raster(area),resolve=materialResolver(grid.catalog?.blocks)
 const outlets=spec.outlets??[],connected=new Set<Outlet>()
 // At a right-angle joint the inside corner is a diagonal away from
 // the center. Restrict a drop to its local junction and upstream level.
 const drops=spec.kind==='river'?spec.points.flatMap((p,i)=>p.drop?[{
  ...p,upstream:spec.segments?spec.points[i-1].level:undefined,
  radius:spec.segments?Math.hypot(p.width,spec.segments[i-1].width)/2+2:p.width/2+2
 }]:[]):[]
 const joined=new Set<typeof drops[number]>()
 let inspected=0
 for(const [i,c] of wet){
  if(!(inspected++%256))sink.check()
  const {x,z}=point(i)
  for(const [dx,dz] of neighbours){
   const u=x+dx,v=z+dz,insideArea=inside(area,u,v)
   const next=insideArea?wet.get(index(u,v)):undefined
   if(next&&next.level!==c.level){
    const drop=drops.find(p=>p.level===Math.min(c.level,next.level)&&
     (p.upstream===undefined||p.upstream===Math.max(c.level,next.level))&&Math.hypot(x-p.x,z-p.z)<=p.radius)
    if(drop)joined.add(drop)
    else sink.issue('不同水位相邻，缺少对应跌水口',{x,y:c.level,z})
   }
   let outlet:Outlet|undefined
   if(!insideArea){
    const edge=dx?(dx<0?'west':'east'):(dz<0?'north':'south'),along=dx?z:x
    outlet=outlets.find(o=>o.edge===edge&&o.min<=along&&along<=o.max)
    if(outlet)connected.add(outlet)
   }
   if(next&&next.bed<=c.bed)continue
   const hi=next?Math.min(c.level,next.bed-1):c.level
   const wall=insideArea&&banks?.get(index(u,v))
   for(let y=c.bed+1;y<=hi;y++){
    // Test the finished wall, including space cleared above a lowered
    // crest. A low bank may be safe only after the new wall is built.
    if(wall&&wall.base<=y&&y<=wall.top)continue
    const raw=wall&&y>wall.top?'minecraft:air':grid.block(u,y,v),at={x:u,y,z:v}
    if(raw===undefined){sink.issue('水体邻区块缺失，外泄风险未知',at);break}
    const m=resolve(raw)
    if(m.support===true&&!m.blockEntity)continue
    if(outlet&&(m.air||m.water))continue
    const other=grid.column(u,v)
    if(other.unknown){sink.issue('水体邻区块缺失，外泄风险未知',at);break}
    if(other.ground!==null&&other.ground>=y)sink.issue('地下孔洞可能导致外泄',at)
    else sink.issue(insideArea?'未指定低岸有外泄风险':'未指定跨界出口，有外泄风险',at)
    break
   }
   // A river crossing a clipped edge still needs an explicit outlet when
   // its current neighbour is a temporary solid wall.
   if(!insideArea&&!outlet&&spec.kind==='river')
    sink.issue('河段触及选区边界，须指定出口',{x,y:c.level,z})
  }
 }
 for(const o of outlets)if(!connected.has(o)){
  const {edge}=o
  const x=edge==='west'?area.minX:edge==='east'?area.maxX:o.min
  const z=edge==='north'?area.minZ:edge==='south'?area.maxZ:o.min
  sink.issue('指定出口未与水体连通',{x,y:spec.level,z})
 }
 for(const p of drops)if(!joined.has(p))sink.issue('跌水口未连接上下游',{x:p.x,y:p.level!,z:p.z})
 if(!wet.size)return
 const pending=new Set(wet.keys()),queue=[pending.values().next().value!]
 pending.delete(queue[0])
 for(let k=0;k<queue.length;k++){
  const {x,z}=point(queue[k])
  for(const [dx,dz] of neighbours){
   const u=x+dx,v=z+dz,i=index(u,v)
   if(inside(area,u,v)&&pending.delete(i))queue.push(i)
  }
 }
 if(pending.size){
  const i=pending.values().next().value!
  sink.issue('水面存在不连通的分支',{...point(i),y:wet.get(i)!.level})
 }
}

export function applyWater(grid:TerrainGrid,sink:TerrainSink,spec:WaterTool):NatureReport{
 const {area,catalog}=grid,{point,index}=raster(area)
 const resolve=materialResolver(catalog?.blocks),seed=spec.seed??1997
 const segments=spec.kind==='river'?spec.segments:undefined
 const layout=spec.kind==='river'&&segments?riverLayout(area,spec,sink.check):undefined
 const wet=spec.kind==='river'?riverShape(grid,sink,spec,layout):basinShape(grid,sink,spec)
 const banks=segments&&layout?buildRiverBanks(grid,sink,segments,layout.banks,seed):undefined
 const shoreline=banks?.size
 if(spec.kind==='river'&&spec.segments&&layout&&banks){
  if(banks.size===layout.banks.size)buildRiverFacilities(grid,sink,spec,layout,banks)
  // Islands are solid hydraulic boundaries too. Keep them out of the
  // bank fixtures and the shoreline statistic.
  if(layout.bars.size){
   const bars=buildRiverBanks(grid,sink,spec.segments,layout.bars,seed)
   for(const [i,wall] of bars)banks.set(i,wall)
  }
 }
 const recipe=spec.recipe&&compileRecipe(spec.recipe,catalog?.blocks)
 const fluid=spec.fluid??'minecraft:water[level=0]',fill=spec.fillWater!==false
 const at=(x:number,z:number)=>inside(area,x,z)?wet.get(index(x,z)):undefined
 if(fill)containment(grid,sink,spec,wet,banks)
 let maxDepth=0,seen=0
 for(const [i,{bed,level}] of wet){
  if(!(seen++%256))sink.check()
  const {x,z}=point(i),old=grid.column(x,z)
  const fail=(reason:string,y=bed)=>sink.issue(reason,{x,y,z})
  maxDepth=Math.max(maxDepth,level-bed)
  if(old.unknown||old.ground===null){fail(old.unknown??'水体缺少河床支撑');continue}
  if(bed<area.minY||Math.max(level,old.top??bed)>area.maxY){fail('水体挖填超出选区高度');continue}
  if(old.artificial||old.vegetation){fail('水体穿过人工结构或现存植被',old.top??bed);continue}
  const top=Math.max(old.top??bed,level)
  const blocked=blockedSpan(grid,x,z,Math.min(bed,old.ground),top)
  if(blocked){sink.issue('水体被截断 · '+blocked.reason,blocked.point);continue}
  if(old.ground<bed){fail('现有地表低于设计河床，须先填实地基',old.ground);continue}
  const below=grid.block(x,bed-1,z)
  if(!below||!resolve(below).support){fail('河床下方有地下孔洞或支撑未知',bed-1);continue}
  let usable=true
  for(let y=bed;y<=top;y++){
   const raw=grid.block(x,y,z)
   if(!raw){fail('未读取水体所在区块',y);usable=false;break}
   const m=resolve(raw)
   if(y<=old.ground&&m.air){fail('开挖遇地下孔洞，存在外泄风险',y);usable=false;break}
   if(m.blockEntity||m.id==='minecraft:bedrock'||!groundMaterial(m,grid.role?.(x,y,z))&&!m.air&&!m.water&&!m.replaceable){
    fail('开挖遇不可改写的地层或结构 '+raw,y);usable=false;break
   }
  }
  if(!usable)continue
  const ground=(u:number,v:number)=>at(u,v)?.bed??grid.column(u,v).ground??bed
  const dx=(ground(x+1,z)-ground(x-1,z))/2,dz=(ground(x,z+1)-ground(x,z-1))/2
  const strata=recipe?.layers({x,z,elevation:bed,depth:level-bed,distance:0,original:grid.block(x,old.ground,z),
   biome:grid.biome(x,bed,z),slope:Math.atan(Math.hypot(dx,dz))*180/Math.PI,
   aspect:(360+Math.atan2(-dx,dz)*180/Math.PI)%360},area.minY)??[]
  const segment=layout&&segments?.[layout.wet.get(i)!.segment]
  const bedLayer=strata.find(s=>s.role==='bed'),mix=segment?.bed??spec.bed??bedLayer?.material
  const bedId=spec.bed?'water-bed':bedLayer?.id??'water-bed'
  let lo=bedLayer&&!spec.bed?Math.max(area.minY,bed-(bedLayer.hi-bedLayer.lo)):bed
  // Clad the exposed risers too. On a steep concrete channel, painting
  // only the horizontal tread would leave strips of bare soil underwater.
  if(segment&&segment.preset!=='natural'){
   for(const [dx,dz] of neighbours)lo=Math.min(lo,at(x+dx,z+dz)?.bed??bed)
   if(lo<bed){
    const footing=grid.block(x,lo-1,z)
    if(lo<area.minY||!footing||!resolve(footing).support){fail('河床衬砌下方支撑未知或超出选区',lo-1);continue}
   }
  }
  for(let y=lo;y<=bed;y++){
   const state=mix?pickMaterial(mix,seed,bedId,x,y,z):
    spec.kind!=='river'&&spec.depth===undefined?grid.block(x,y,z)!:'minecraft:clay'
   const m=resolve(state),oldState=grid.block(x,y,z)
   if(!m.support||m.fluid||m.attached||m.blockEntity){fail('河床材料支撑未知或不稳定 '+state,y);continue}
   if(!oldState||!groundMaterial(resolve(oldState),grid.role?.(x,y,z))||resolve(oldState).id==='minecraft:bedrock'||grid.blocked(x,y,z)){
    fail('河床厚度与原地层、孔洞或保护范围冲突',y)
    continue
   }
   sink.set(x,y,z,state,bedId)
  }
  if(fill){
   const sources=strata.filter(s=>s.role==='water')
   if(sources.some(s=>s.material.some(m=>m.weight>0&&m.state!==fluid)))fail('水体配方只允许静止源水',level)
   sink.fill(x,z,bed+1,level,fluid,sources[0]?.id??'water-source')
  }
  const clear=(fill?level:bed)+1
  if((old.top??bed)>=clear)sink.fill(x,z,clear,old.top!,'minecraft:air','water-excavate')
 }
 const report:NatureReport={wetColumns:wet.size,maxDepth}
 if(shoreline!==undefined)report.shoreline=shoreline
 if(spec.shore)Object.assign(report,applyShore(grid,sink,{...spec.shore,kind:'shore',seed,
  line:spec.kind==='river'?spec.points:undefined,recipe:spec.recipe},wet))
 if(spec.biome)Object.assign(report,paintBiomes(grid,sink,{kind:'biome',id:spec.biome,mode:'surface'},
  (x,z)=>at(x,z)?.level))
 return report
}
