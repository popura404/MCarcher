import type {Coord} from '../../world/index.cjs'
import {colorForBlock} from '../../world/colors.cjs'
import {key,type Bounds,type Chunk,type Project} from '../model'
import type {SamplingContext} from '../agent-sample'
import type {PlanOptions} from '../urban/types'
import {checkArea} from './archive'
import {createGrid} from './grid'
import {inspectColumn,sectionAlong,type compareTerrain} from './sources'
import {extractRecipe,type ExtractOptions} from './recipes'
import type {TerrainGrid} from './types'
import {biomeColor} from './tint'

/** Evidence is collected by the host's watchSite wrapper before any
 * historical cells are restored on a private copy. No world writes here. */
export async function readGrid(ctx:SamplingContext,area:Bounds,options:PlanOptions={},halo=0,project:Project=ctx.project,reserveEntry=true){
 checkArea(area)
 if(project.world&&!ctx.world)throw Error('关联存档离线，请先重新关联')
 const {signal,onProgress}=options
 signal?.throwIfAborted()
 if(!ctx.world)return createGrid(project,area,undefined,undefined,reserveEntry)
 const coords:Coord[]=[]
 for(let z=(area.minZ-halo)>>4;z<=(area.maxZ+halo)>>4;z++)
  for(let x=(area.minX-halo)>>4;x<=(area.maxX+halo)>>4;x++)coords.push([x,z])
 const chunks=new Map<string,Chunk>()
 for(let i=0;i<coords.length;i+=8){
  onProgress?.('精读地形与群系',i,coords.length)
  signal?.throwIfAborted()
  const group=coords.slice(i,i+8)
  const values=await ctx.readChunks(group,true)
  signal?.throwIfAborted()
  for(const [j,[cx,cz]] of group.entries()){
   const c=values[j]
   if(!c||'error' in c||c.partial||c.cx!==cx||c.cz!==cz||!c.sections)continue
   const source=project.patches.length?structuredClone(c):c
   if(source!==c)ctx.restore(source)
   chunks.set(key(cx,cz),source)
  }
 }
 onProgress?.('精读地形与群系',coords.length,coords.length)
 return createGrid(project,area,chunks,ctx.world,reserveEntry)
}

export interface TerrainRaster {
 comparison?:ReturnType<typeof compareTerrain>
 area:Bounds
 width:number
 depth:number
 heights:Int16Array
 tops:Int16Array
 levels:Int16Array
 water:Uint16Array
 colors:Uint32Array
 biomes:Uint16Array
 biomePalette:string[]
 states:Uint16Array
 palette:string[]
 flags:Uint8Array
}
export const MISSING=-8192
function code(dict:Map<string,number>,s?:string){
 if(!s)return 0
 const i=dict.get(s)
 if(i!==undefined)return i
 if(dict.size===65536)return 0
 dict.set(s,dict.size)
 return dict.size-1
}
export function raster(grid:TerrainGrid,y?:number,options:PlanOptions={}):TerrainRaster{
 const {area}=grid,width=area.maxX-area.minX+1,depth=area.maxZ-area.minZ+1,n=width*depth
 const heights=new Int16Array(n),levels=new Int16Array(n),tops=new Int16Array(n),water=new Uint16Array(n)
 const colors=new Uint32Array(n),flags=new Uint8Array(n),states=new Uint16Array(n),biomes=new Uint16Array(n)
 const ids=new Map([['',0]]),table=new Map([['',0]]),tints=new Map<string,number>()
 for(let z=area.minZ,i=0;z<=area.maxZ;z++){
  options.signal?.throwIfAborted()
  if(!(z&31))options.onProgress?.('绘制地形与等高线',z-area.minZ+1,depth)
  for(let x=area.minX;x<=area.maxX;x++,i++){
   const c=grid.column(x,z),h=c.ground??c.top??area.minY
   heights[i]=c.ground??MISSING;tops[i]=c.top??MISSING;levels[i]=c.water??MISSING;water[i]=c.depth
   flags[i]=Number(!!c.unknown)|Number(!!grid.blocked(x,h,z))<<1|Number(!!c.vegetation)<<2|Number(!!c.artificial)<<3
   const b=grid.biome(x,y??h,z),state=grid.block(x,y??c.top??h,z)
   states[i]=code(table,state);biomes[i]=code(ids,b)
   if(state){
    let tint=tints.get(state)
    if(tint===undefined){tint=Number(colorForBlock(state));tints.set(state,tint)}
    colors[i]=tint
   }
   if(c.water!==null&&y===undefined)colors[i]=biomeColor(b,'water')
  }
 }
 return {area,width,depth,heights,tops,levels,water,colors,flags,biomes,states,palette:[...table.keys()],biomePalette:[...ids.keys()]}
}
type Pair={x:number,z:number}
export type Inspection=
 |{kind:'column',at:Pair}
 |{kind:'section',start:Pair,end:Pair}
 |{kind:'extract',options?:ExtractOptions}
 |{kind:'map',y?:number}
export function inspectGrid(grid:TerrainGrid,op:Inspection,options:PlanOptions={}){
 const {area}=grid
 function point(p:Pair){
  if(!p||!Number.isInteger(p.x)||!Number.isInteger(p.z)||p.x<area.minX||p.x>area.maxX||p.z<area.minZ||p.z>area.maxZ)
   throw Error('取样坐标须在选区内')
 }
 if(op.kind==='extract')return {recipe:extractRecipe(grid,op.options,()=>options.signal?.throwIfAborted())}
 if(op.kind==='column'){point(op.at);return {column:inspectColumn(grid,op.at.x,op.at.z)}}
 if(op.kind==='section'){
  point(op.start);point(op.end)
  return {section:sectionAlong(grid,op.start,op.end)}
 }
 if(op.kind!=='map'||op.y!==undefined&&(!Number.isInteger(op.y)||op.y<grid.minY||op.y>grid.maxY))throw Error('地形检查方式或剖切高度无效')
 return {map:raster(grid,op.y,options)}
}
export type InspectionResult=ReturnType<typeof inspectGrid>
