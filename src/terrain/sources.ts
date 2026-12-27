import type {Bounds,Point} from '../model'
import {groundMaterial,materialResolver,waterloggedProperty,type MaterialResolver} from './properties'
import type {LayerRole} from './recipe-types'
import {sourceAlgorithms,validateSource} from './source-spec'
import {applyImage} from './source-image'
import {copyColumns} from './source-copy'
import type {SourceReport,SourceSpec} from './source-types'
import type {GroundColumn,TerrainGrid,TerrainSink} from './types'
export type * from './source-types'
export {validateSource,type SourceAlgorithm} from './source-spec'
export const registerSource=sourceAlgorithms.register
export const sourceDefinitions=sourceAlgorithms.definitions

const plain=materialResolver()
/** Walk through canopy, overburden, roofs, and the water column, stopping
 * at the first natural surface. Overhangs and caves remain in block(). */
export function describeColumn(read:(y:number)=>string|undefined,minY:number,maxY:number,topHint=maxY,
 resolve:MaterialResolver=plain,roleAt?:(y:number)=>LayerRole|undefined):GroundColumn{
 const out:GroundColumn={top:null,ground:null,water:null,depth:0}
 let submerged=false
 for(let y=Math.min(maxY,topHint);y>=minY;y--){
  const raw=read(y)
  if(raw===undefined){out.unknown='区块缺失或方块数据不完整';break}
  const m=resolve(raw)
  if(m.air){submerged=false;continue}
  if(out.top===null)out.top=y
  if(!m.registered){
   out.unknown='无法识别的方块 '+m.id
   out.cover??=m.state
   break
  }
  const role=roleAt?.(y)
  if(groundMaterial(m,role)){
   out.ground=y
   break
  }
  if(m.vegetation)out.vegetation=true
  if((m.water||role==='water'&&m.fluid&&m.id!=='minecraft:lava')&&!waterloggedProperty.test(m.state)){
   if(out.water===null){out.water=y;submerged=true}
   if(submerged)out.depth++
   if(!m.vegetation)continue
  }else submerged=false
  out.cover??=m.state
  if(!m.vegetation&&role!=='cover'&&m.id!=='minecraft:snow')out.artificial=true
 }
 return out
}

export function applySource(raw:SourceSpec,sourceGrid:TerrainGrid,target:TerrainGrid,sink:TerrainSink):SourceReport{
 sink.check()
 const input=validateSource(raw,target.catalog)
 const report:SourceReport={columns:0,copied:0,unknown:0,protected:0,unmatched:0,artificial:0,vegetation:0,biomes:0,
  losses:{},first:{},coverage:Object.create(null)}
 if(input.kind==='extension'){
  const {area}=target,width=area.maxX-area.minX+1
  const seen=new Set<number>()
  // Keep the same coverage and volume report for a developer source. The
  // normal sink still enforces bounds, protection and actual write counts.
  const note=(x:number,z:number,lo:number,hi:number)=>{
   if(x<area.minX||x>area.maxX||z<area.minZ||z>area.maxZ||lo>hi||lo<area.minY||hi>area.maxY)return
   seen.add((z-area.minZ)*width+x-area.minX)
   report.copied+=hi-lo+1
  }
  sourceAlgorithms.resolve(input.id,input.version).apply(input.params,sourceGrid,target,{
   ...sink,
   set(x,y,z,s,rule){sink.set(x,y,z,s,rule);note(x,z,y,y)},
   fill(x,z,lo,hi,s,rule){sink.fill(x,z,lo,hi,s,rule);note(x,z,lo,hi)},
   setBiome(x,y,z,id){sink.setBiome(x,y,z,id);report.biomes++}
  })
  report.coverage[input.id]=report.columns=seen.size
 }else if(input.kind==='heightmap'||input.kind==='strata')applyImage(input,target,sink,report)
 else copyColumns(input,sourceGrid,target,sink,report)
 sink.check()
 return report
}

/** A vertical eyedropper and a compact cross section use the same grid that
 * feeds the compiler. Unknown intervals remain visible between known ones. */
export function inspectColumn(grid:TerrainGrid,x:number,z:number,minY=grid.area.minY,maxY=grid.area.maxY){
 const runs:{lo:number,hi:number,state?:string,rule?:string,biome?:string,entity?:string}[]=[]
 if(![x,z,minY,maxY].every(Number.isSafeInteger)||maxY<minY||maxY-minY>=8192)throw Error('剖面坐标无效')
 for(let y=maxY;y>=minY;y--){
  const state=grid.block(x,y,z),rule=grid.rule?.(x,y,z),biome=grid.biome(x,y,z),entity=grid.entity(x,y,z)
  const prev=runs.at(-1)
  if(prev&&prev.state===state&&prev.rule===rule&&prev.biome===biome&&!entity&&!prev.entity)prev.lo=y
  else runs.push({lo:y,hi:y,state,rule,biome,entity})
 }
 return {x,z,...grid.column(x,z),runs}
}

export function sectionAlong(grid:TerrainGrid,start:Pick<Point,'x'|'z'>,end:Pick<Point,'x'|'z'>){
 const n=Math.max(Math.abs(end.x-start.x),Math.abs(end.z-start.z))
 if(![start.x,start.z,end.x,end.z].every(Number.isSafeInteger)||n>4096)throw Error('剖面路径过长或坐标无效')
 return Array.from({length:n+1},(_,i)=>inspectColumn(grid,
  start.x+Math.round((end.x-start.x)*i/(n||1)),start.z+Math.round((end.z-start.z)*i/(n||1))))
}
/** Per-column flags: 1 elevation, 2 material, 4 underground not supplied,
 * 8 unresolved. Compare signed heights apart from original block states. */
export function compareTerrain(source:TerrainGrid,design:TerrainGrid,area:Bounds=source.area,
 offset:Point={x:0,y:0,z:0},underground=false){
 const width=area.maxX-area.minX+1,depth=area.maxZ-area.minZ+1
 if(width<=0||depth<=0||width>1024||depth>1024||width*depth>393216)throw Error('对照选区过大')
 const flags=new Uint8Array(width*depth),delta=new Int16Array(width*depth)
 const left=materialResolver(source.catalog?.blocks),right=materialResolver(design.catalog?.blocks)
 let changed=0,unknown=0,elevation=0,material=0,missing=0,cells=0
 let first:{point:Point,expected?:string,actual?:string}|undefined
 for(let z=area.minZ,i=0;z<=area.maxZ;z++)for(let x=area.minX;x<=area.maxX;x++,i++){
  const X=x+offset.x,Z=z+offset.z,a=source.column(x,z),b=design.column(X,Z)
  if(a.unknown||b.unknown||a.ground===null||b.ground===null){
   flags[i]|=8
  }else{
   delta[i]=b.ground-a.ground-offset.y
   if(delta[i]){flags[i]|=1;elevation++}
   const s=source.block(x,a.ground,z),t=design.block(X,b.ground,Z)
   if(s===undefined||t===undefined)flags[i]|=8
   else if(left(s).state!==right(t).state){flags[i]|=2;material++}
   if(!underground&&area.minY<a.ground){flags[i]|=4;missing++}
  }
  if(underground)for(let y=area.minY;y<=area.maxY;y++){
   const s=source.block(x,y,z),t=design.block(X,y+offset.y,Z)
   if(s===undefined||t===undefined){
    flags[i]|=8
    continue
   }
   const old=left(s),next=right(t)
   if(!old.registered||!next.registered)flags[i]|=8
   const expected=old.state,actual=next.state
   cells++
   if(expected!==actual){
    first??={point:{x,y,z},expected,actual}
    changed++
    if(!(flags[i]&2)){flags[i]|=2;material++}
   }
  }
  if(flags[i]&8)unknown++
 }
 return {width,depth,flags,delta,cells,changed,unknown,elevation,material,missing,first}
}
