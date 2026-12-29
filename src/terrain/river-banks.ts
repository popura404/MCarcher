import type {RiverLayout} from './river-layout'
import type {RiverSegment} from './tool-types'
import type {TerrainGrid,TerrainSink} from './types'
import type {MaterialMix} from './recipe-types'
import {groundMaterial,materialResolver} from './properties'
import {pickMaterial} from './recipes'
import {blockedSpan,raster} from './tool-geometry'

export type BuiltBanks=Map<number,{base:number,top:number}>
const sand:MaterialMix=[{state:'minecraft:sand',weight:1}]

/** Banks are part of the hydraulic boundary. A requested wall must be
 * built completely or the entire preview must fail. Only return spans
 * whose materials, bearing surface and permissions were all checked. */
export function buildRiverBanks(grid:TerrainGrid,sink:TerrainSink,segments:RiverSegment[],
 banks:RiverLayout['banks']|RiverLayout['bars'],seed:number):BuiltBanks{
 const {area}=grid,{point}=raster(area),built:BuiltBanks=new Map()
 const resolve=materialResolver(grid.catalog?.blocks)
 let count=0
 for(const [i,c] of banks){
  if(!(count++%256))sink.check()
  const {x,z}=point(i),old=grid.column(x,z)
  const bank='side' in c?segments[c.segment][c.side]:undefined
  const height='side' in c?c.height:1
  const side='side' in c?c.side==='left'?'左岸':'右岸':'沙洲'
  const fail=(reason:string,y=c.level)=>sink.issue(side+' · '+reason,{x,y,z})
  if(old.unknown||old.ground===null){fail(old.unknown??'岸基缺少支撑');continue}
  const top=height!==undefined?c.level+height:old.ground
  const base=height!==undefined?Math.min(c.bed,old.ground):old.ground
  const high=Math.max(top,old.top??old.ground)
  if(base<area.minY||high>area.maxY){fail('护岸挖填超出选区高度',base<area.minY?base:high);continue}
  const blocked=blockedSpan(grid,x,z,base,high)
  if(blocked){fail('护岸被截断 · '+blocked.reason,blocked.point.y);continue}
  if(old.artificial||old.vegetation){fail('护岸穿过人工结构或现存植被',old.top??top);continue}
  if(old.water!==null){fail('护岸覆盖现有水体，请调整路线或岸宽',old.water);continue}
  const below=grid.block(x,base-1,z)
  if(!below||!resolve(below).support){fail('岸基下方有地下孔洞或支撑未知',base-1);continue}
  const rule='shore-'+('side' in c?c.side:'sandbar')
  const states:string[]=[]
  let valid=true
  for(let y=base;y<=high;y++){
   const raw=grid.block(x,y,z)
   if(!raw){fail('未读取护岸所在区块',y);valid=false;break}
   const m=resolve(raw)
   if(m.blockEntity||m.id==='minecraft:bedrock'||!(groundMaterial(m,grid.role?.(x,y,z))||
     y>old.ground&&(m.air||m.replaceable))){
    fail('护岸遇不可改写的地层、结构或孔洞 '+raw,y);valid=false;break
   }
   if(y>top)continue
   const layer=y===top?'cap':y===base?'base':'wall'
   const material=bank?.[layer]??bank?.material??sand
   const state=pickMaterial(material,seed,rule,x,y,z),wall=resolve(state)
   if(!wall.support||wall.fluid||wall.attached||wall.blockEntity){
    fail('护岸材料支撑未知或不稳定 '+state,y);valid=false;break
   }
   states.push(state)
  }
  if(!valid)continue
  for(let k=0;k<states.length;k++)sink.set(x,base+k,z,states[k],rule)
  if(high>top)sink.fill(x,z,top+1,high,'minecraft:air','water-excavate')
  built.set(i,{base,top})
 }
 return built
}
