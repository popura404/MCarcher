import type {SamplingContext} from '../agent-sample'
import {cityIdentifiers} from './identifiers'
import {within} from '../baseline'
import {touches,type Bounds,type Point} from '../model'
import {unit} from '../terrain/conditions'
import {readGrid} from '../terrain/inspect'
import {stageLayer} from '../terrain/stage'
import {applyNatureTool,validateNatureTool,type NatureTool,type Stroke} from '../terrain/tools'
import type {TerrainGrid} from '../terrain/types'
import type {PlanOptions} from '../urban/types'
import {channelTool,existingChannel} from './land-channel'
import type {CityDistrict,LandLayer,LandResult,XZ} from './types'

export {defaultRiver} from './land-defaults'
export {verifyWater} from './land-water'

/** Extra reservations belong to this proposal, not to the underlying
 * project. In particular they must not remove a pre-existing river from
 * the terrain sampler, as inserting a new world protection zone would. */
function reserve(grid:TerrainGrid,spec:CityDistrict,avoidWater:boolean):TerrainGrid{
 const {noBuild}=spec
 if(!noBuild.length&&!avoidWater)return grid
 const cause='联合规划禁建地'
 return {...grid,
  blocked:(x,y,z)=>noBuild.some(b=>within(b,x,y,z))?cause:grid.blocked(x,y,z),
  blockedBox(b){
   if(noBuild.some(a=>touches(a,b)))return cause
   if(avoidWater)for(let z=b.minZ;z<=b.maxZ;z++)for(let x=b.minX;x<=b.maxX;x++){
    const water=grid.column(x,z).water
    if(water!==null&&water>=b.minY&&water<=b.maxY)return '保留水面群系'
   }
   return grid.blockedBox?.(b)
  }}
}

/** Every step reads earlier layers through the normal terrain stack. Keep
 * the complete tool input so the natural environment panel can edit it. */
function layersFor(ctx:SamplingContext,spec:CityDistrict,options:PlanOptions){
 const {signal,onProgress}=options,{area,seed,keepIds}=spec
 const result:LandResult={layers:[],issues:[]}
 const keep=new Set(keepIds),objects=ctx.project.objects.map(o=>keep.has(o.id)?{...o,locked:true}:o)
 const {taken:ids,available}=cityIdentifiers(ctx.project,spec.revisit)
 const check=()=>signal?.throwIfAborted()
 const failure=()=>result.issues.some(p=>p.level==='error')
 const grid=async (bounds:Bounds,halo:number)=>readGrid(ctx,bounds,options,halo,{...ctx.project,objects})
 const problem=(code:string,id:string,message:string,point:Point,suggestion:string,stage:LandLayer['stage']='land')=>{
  result.issues.push({level:'error',code,id,message,point,suggestion,stage})
 }
 async function add(stage:LandLayer['stage'],suffix:string,name:string,raw:NatureTool,bounds=area){
  check()
  if(failure())return
  const id=available('city-'+suffix,2)
  const p='path' in raw?raw.path[0]:'points' in raw?raw.points[0]:undefined
  const at={x:p?.x??bounds.minX,y:raw.kind==='river'?raw.level:ctx.project.ground,z:p?.z??bounds.minZ}
  try{
   const halo=raw.kind==='shore'?Math.max(3,raw.width):raw.kind==='plants'?Math.max(6,raw.spacing??5):3
   const target=reserve(await grid(bounds,halo),spec,raw.kind==='biome')
   const tool=validateNatureTool(raw,target.catalog)
   const {sink,finish}=stageLayer(target,{id,name,operation:tool.kind,parameters:{...tool},seed,check,onProgress})
   onProgress?.(name,0,1)
   applyNatureTool(target,sink,tool)
   const {item,stats,ready}=finish()
   onProgress?.(name,1,1)
   check()
   for(const p of stats.problems)if(p.fatal){
    const advice=raw.kind==='river'?'请调整河道控制点、水位或深度，并避开保留范围':'请检查保护范围、目标材料及地层支撑'
    problem(raw.kind==='river'?'city-water':'city-land',id,name+' · '+p.reason+'（'+p.count+' 处）',p.point,advice,stage)
   }
   if(!ready||!item)return
   ids.add(id);objects.push(item)
   result.layers.push({stage,item,stats})
   return stats
  }catch(e){
   check()
   problem('city-land',id,name+' · '+(e instanceof Error?e.message:String(e)),at,'请检查参数、材料及选区',stage)
  }
 }
 const finish=()=>{
  check()
  return failure()?{layers:[],issues:result.issues}:result
 }
 check()
 return {grid,problem,add,finish,failure}
}

/** Two separate ridgelines leave a level 25-block north approach at 53%.
 * Keep the brush bounds tight to avoid false dependencies on southern lots. */
function ridges({area,seed}:CityDistrict){
 const width=area.maxX-area.minX+1,depth=area.maxZ-area.minZ+1
 const cut=area.minX+Math.round(width*.53)
 const radius=Math.max(2,Math.min(64,Math.floor(depth*.073),Math.floor(width*.105)))
 const ridges:{stroke:Stroke,bounds:Bounds}[]=[]
 for(const [left,right] of [[area.minX,cut-13],[cut+13,area.maxX]]){
  const lo=left+radius,hi=right-radius
  if(lo>hi)continue
  const path=Array.from({length:5},(_,k)=>{
   const x=lo+Math.round((hi-lo)*k/4)
   const z=area.minZ+Math.round(radius*(1+.46*unit(seed,'northern-crest',x,0,area.minZ)))
   return {x,z}
  })
  const maxZ=Math.min(area.maxZ,Math.max(...path.map(p=>p.z))+radius)
  ridges.push({stroke:{path,radius},bounds:{...area,minX:left,maxX:right,maxZ}})
 }
 return ridges
}

export async function cityLand(ctx:SamplingContext,spec:CityDistrict,options:PlanOptions={}):Promise<LandResult>{
 const {area,city,seed}=spec
 const {grid,problem,add,finish,failure}=layersFor(ctx,spec,options)
 let line:XZ[]=city.river
 let level=city.waterY
 const start={x:area.minX,y:city.waterY,z:area.minZ}
 if(city.water==='existing'){
  const data=existingChannel(await grid(area,1),options)
  line=data.path
  level=area.minY
  for(const c of data.wet.values())level=Math.max(level,c.level)
  if(line.length<2)problem('city-river-missing','city-river',
   data.missing?'现有河道无法核实':'选区没有贯通的现有河道',
   data.missing??start,data.missing?'请补读缺失区块或重选完整河段':'请重选河段或确认新建河道')
 }else if(city.water==='new'){
  if(line.length<2||line[0].x!==area.minX||line.at(-1)!.x!==area.maxX||
    line.some((p,i)=>p.z<area.minZ||p.z>area.maxZ||i>0&&line[i-1].x>=p.x)){
   problem('city-river-exits','city-river','河道控制点或出水口无效',start,'请由西向东设置选区内控制点，起点和终点须在西、东边界')
  }
 }
 if(failure())return finish()
 const hills=city.hills?ridges(spec):[]
 let raised=0
 for(const [index,{stroke,bounds}] of hills.entries()){
  const stat=await add('land',index?'hills-east':'hills-west',index?'东北低丘':'西北低丘',
   {kind:'brush',mode:'raise',amount:city.hills,hardness:0,falloff:'smooth',seed,...stroke},bounds)
  raised+=stat?.columns??0
 }
 if(city.hills&&!raised&&!failure())problem('city-hills','city-hills-west',
  '北侧没有可安全抬升的裸地',{...start,y:ctx.project.ground},'请检查保护范围、地层支撑或降低丘陵高度')
 if(city.water==='new')await add('land','river','弯河与河床',channelTool(spec))
 if(city.water==='new'||city.water==='existing'&&city.beach){
  const sand=[{state:'minecraft:sand',weight:1}]
  const grass=[{state:'minecraft:grass_block',weight:3},{state:'minecraft:moss_block',weight:1}]
  await add('banks','bank','河岸绿带与缓滩',{kind:'shore',line,width:city.bank,thickness:1,seed,
   material:grass,inner:city.beach?sand:grass,outer:[{state:'minecraft:gravel',weight:1},{state:'minecraft:coarse_dirt',weight:1}],
   steep:[{state:'minecraft:clay',weight:1}],maxSlope:55})
 }
 if(city.biomes){
  // Clip at a quart boundary, not just at the water block. Replaying the
  // brush in the ordinary environment editor must not repaint the river.
  const dry=city.water==='none'?area:{...area,minY:Math.max(area.minY,(level&~3)+4)}
  if(dry.minY>area.maxY)return finish()
  if(hills.length)await add('banks','biome-hill','北丘群系',{kind:'biome',id:city.hillBiome,mode:'surface',
   stroke:{path:hills.flatMap(h=>h.stroke.path),radius:hills[0].stroke.radius}},dry)
  if(city.water!=='none')await add('banks','biome-bank','滨河群系',{kind:'biome',id:city.bankBiome,mode:'surface',
   stroke:{path:line,radius:city.bank+Math.ceil(city.maxWidth/2)}},dry)
 }
 return finish()
}

/** Plant last. The shared sampler reserves constructed cells (including
 * protruding lamps), building foundations and four blocks at each door.
 * applyPlants checks every leaf column before accepting the whole tree. */
export async function cityTrees(ctx:SamplingContext,spec:CityDistrict,options:PlanOptions={}):Promise<LandResult>{
 const {city,seed}=spec,{add,finish}=layersFor(ctx,spec,options)
 if(city.trees){
  // A radius-two oak projects 21 columns. Convert a requested percentage
  // of canopy cover to candidate trees per block before spacing checks.
  const density=1-Math.pow(1-city.trees/100,1/21)
  await add('finish','trees','街区与河岸绿化',{kind:'plants',mode:'tree',spacing:5,density,
   height:[5,8],crown:2,seed})
 }
 return finish()
}
