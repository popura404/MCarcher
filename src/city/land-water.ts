import type {Emit} from '../../engine/index.ts'
import type {SamplingContext} from '../agent-sample'
import {within} from '../baseline'
import {design,touches,type Bounds,type Point} from '../model'
import {readGrid} from '../terrain/inspect'
import {materialResolver} from '../terrain/properties'
import {stageLayer} from '../terrain/stage'
import {inside,neighbours,raster} from '../terrain/tool-geometry'
import {validateNatureTool,type RiverTool} from '../terrain/tools'
import type {TerrainGrid} from '../terrain/types'
import {riverShape,type WaterMap} from '../terrain/water-shape'
import type {PlanIssue,PlanOptions} from '../urban/types'
import {channelTool,existingChannel} from './land-channel'
import type {CityDistrict} from './types'

/** The terrain sampler intentionally does not include roads, prefabs or
 * buildings. Read their actual final states in the wet volume, including
 * one block for side faces and bridge supports. The emission order is the
 * same as export, so a later manual excavation cannot be overlooked. */
function volume(ctx:SamplingContext,grid:TerrainGrid,clip:Bounds,options:PlanOptions){
 const {index}=raster(clip),{zones,objects}=ctx.project
 const key=(x:number,y:number,z:number)=>index(x,z)*4096+y+2048
 const overlay=new Map<number,{state:string,id:string}>()
 let id='',visits=0
 const emit:Emit=(x,y,z,state)=>{
  if(!(visits++%4096))options.signal?.throwIfAborted()
  if(!within(clip,x,y,z)||zones.some(b=>within(b,x,y,z)))return
  overlay.set(key(x,y,z),{state,id})
 }
 emit.source=value=>{id=value}
 design(objects.filter(o=>o.kind!=='terrain'),emit,clip)
 return (x:number,y:number,z:number)=>{
  const written=overlay.get(key(x,y,z))
  return written??{state:grid.block(x,y,z),id:''}
 }
}

function envelope(wet:WaterMap,area:Bounds):Bounds{
 const {point}=raster(area)
 let minX=area.maxX,maxX=area.minX,minZ=area.maxZ,maxZ=area.minZ,minY=area.maxY,maxY=area.minY
 for(const [i,{bed,level}] of wet){
  const {x,z}=point(i)
  minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z)
  minY=Math.min(minY,bed);maxY=Math.max(maxY,level)
 }
 return {minX:minX-1,maxX:maxX+1,minZ:minZ-1,maxZ:maxZ+1,minY:minY-1,maxY:maxY+1}
}

/** A read-back of the assembled proposal, independent of the diagnostics
 * recorded when the original river layer was staged. Never infer success
 * from the top of a road deck or an intact-looking blue line on the map. */
export async function verifyWater(before:SamplingContext,after:SamplingContext,spec:CityDistrict,
 options:PlanOptions={}):Promise<PlanIssue[]>{
 const {area,city}=spec,{signal,onProgress}=options
 const issues:PlanIssue[]=[],seen=new Set<string>()
 const fail=(code:string,message:string,point:Point,suggestion:string,id?:string)=>{
  const owner=id||'city-river',key=code+'|'+owner
  if(seen.has(key)||issues.length>=32)return
  seen.add(key)
  issues.push({level:'error',stage:'finish',code,id:owner,message,point,suggestion})
 }
 const check=()=>signal?.throwIfAborted()
 check()
 const initial=await readGrid(before,area,options,1)
 const start={x:area.minX,y:city.waterY,z:area.minZ}
 let wet:WaterMap,river:RiverTool|undefined
 if(city.water==='new'){
  if(city.river.length<2){
   fail('city-river-exits','新建河道缺少端点',start,'请确认新建河流的两端出口')
   return issues
  }
  river=validateNatureTool(channelTool(spec),initial.catalog) as RiverTool
  const {sink}=stageLayer(initial,{name:'河道复核',operation:'river',parameters:{...river},check})
  wet=riverShape(initial,sink,river)
  if(!wet.size)fail('city-river-missing','新建河流未经过选区',start,'请调整河道控制点')
 }else{
  const existing=existingChannel(initial,options)
  wet=existing.wet
  if(city.water==='existing'&&existing.path.length<2)
   fail('city-river-missing','原场地没有可核实的贯通河道',existing.missing??start,'请重新选区或确认新建河道')
 }
 if(!wet.size)return issues
 const final=await readGrid(after,area,options,1)
 const clip=envelope(wet,area)
 const original=river?undefined:volume(before,initial,clip,options)
 const read=volume(after,final,clip,options)
 const resolve=materialResolver(final.catalog?.blocks)
 const {index,point}=raster(area)
 let n=0
 for(const [i,{level,bed}] of wet){
  if(!(n++%512)){
   onProgress?.('核对河床、水源与桥台',n-1,wet.size)
   check()
  }
  const {x,z}=point(i),surface=final.column(x,z)
  if(surface.water!==level||surface.ground!==bed||surface.depth!==level-bed)
   fail('city-water-profile','水位、河深或河床与方案不符',{x,y:level,z},'请恢复原河道或重新检查地层')
  for(let y=bed;y<=level;y++){
   const {state,id}=read(x,y,z)
   const expected=original?original(x,y,z).state:y===bed?'minecraft:clay':river!.fluid
   if(!state||!expected||resolve(state).state!==resolve(expected).state)
    fail(y===bed?'city-water-bed':'city-water-source',(y===bed?'河床':'水源')+'被改动或未完整读取',{x,y,z},
     '请将桥台、路基及地基移出水系',id)
  }
  // New beds need continuous bearing support. Natural pre-existing
  // overhangs are protected by the exact state comparison above.
  const base=read(x,bed-1,z),top=read(x,level+1,z)
  if((!base.state||!resolve(base.state).support)&&(!original||base.state!==original(x,bed-1,z).state))
   fail('city-water-support','河床下方支撑缺失',{x,y:bed-1,z},'请移开开挖范围或补实地层',base.id)
  if(top.state&&resolve(top.state).water&&(!original||top.state!==original(x,level+1,z).state))
   fail('city-water-rise','水面以上出现新水源',{x,y:level+1,z},'请降低水位并检查相邻设施',top.id)
  const biome=river?river.biome:initial.biome(x,level,z)
  if(biome&&final.biome(x,level,z)!==biome){
   const b={minX:x&~3,minY:level&~3,minZ:z&~3,maxX:x|3,maxY:level|3,maxZ:z|3}
   if(!river||within(area,b.minX,b.minY,b.minZ)&&within(area,b.maxX,b.maxY,b.maxZ)&&
      !initial.blockedBox?.(b)&&!spec.noBuild.some(a=>touches(a,b)))
    fail('city-water-biome','河面群系被覆盖',{x,y:level,z},'请检查岸线笔触与群系边界')
  }
  for(const [dx,dz] of neighbours){
   const u=x+dx,v=z+dz,local=inside(area,u,v),next=local?wet.get(index(u,v)):undefined
   if(next&&next.bed<=bed&&next.level>=level)continue
   const outlet=!local&&river?.outlets?.some(o=>o.edge===(dx<0?'west':dx>0?'east':'')&&o.min<=v&&v<=o.max)
   for(let y=bed+1;y<=level;y++){
    if(next&&next.bed<y&&next.level>=y)continue
    const {state,id}=read(u,y,v)
    const m=state&&resolve(state)
    if(m&&(m.support===true&&!m.blockEntity||outlet&&(m.air||m.water)))continue
    // Existing outflows may already run down a steep bank. A pre-existing
    // face is never a licence to open another hole at a different height.
    if(original&&state&&state===original(u,y,v).state)continue
    fail('city-water-leak',state?'岸坡或地下侧壁被打通，有外泄风险':'水体邻区块缺失，无法核实外泄风险',
     {x:u,y,z:v},state?'请恢复实心岸坡或降低水位':'请补读相邻区块',id)
    break
   }
  }
 }
 onProgress?.('核对河床、水源与桥台',wet.size,wet.size)
 check()
 return issues
}
