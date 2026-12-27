import type {GroundCell} from '../urban/types'
import type {MaterialProperties,MaterialResolver} from './properties'
import type {TerrainGrid} from './types'

// A verified state may support a load without being safe to excavate in a
// linked save (e.g. a brick roof). Authored fill is allowed to use paving.
const soil=/^minecraft:(grass_block|dirt|rooted_dirt|coarse_dirt|podzol|mycelium|stone|deepslate|tuff|gravel|clay|sand|red_sand|sandstone|red_sandstone|granite|diorite|andesite|mud|calcite|moss_block|snow_block|terracotta|[a-z_]+_terracotta|netherrack|end_stone|bedrock)$/
const paving=/^minecraft:(smooth_stone|(?:mossy_)?cobblestone|(?:mossy_)?stone_bricks|bricks|blackstone|cobbled_deepslate|polished_(?:diorite|andesite|granite)|[a-z_]+_concrete)$/
export function supportsTerrain(m:MaterialProperties,authored=false){
 if(!m.registered||!m.support||m.fluid||m.attached||m.blockEntity||m.vegetation)return false
 if(m.id.startsWith('minecraft:'))return soil.test(m.id)||authored&&(paving.test(m.id)||m.natural)
 return m.verified&&m.ground
}

/** Probe the final layered voxels, not the heightfield's generic metadata.
 * Test all new fill down to the old ground in addition to the cut/fill
 * allowance. An unsupported six-block floating platform must fail too. */
export function inspectFoundation(grid:TerrainGrid,x:number,z:number,base:GroundCell,
 resolve:MaterialResolver,probeDepth:number,supportLayers:number):GroundCell{
 if(base.y===null||base.blocked==='存档中有方块实体')return base
 const c=grid.column(x,z)
 const fail=(reason:string,y=c.ground??c.top):GroundCell=>({y,water:false,buffer:false,blocked:reason})
 if(c.unknown||c.top===null)return fail(c.unknown??'地形为空或底图未知')
 if(c.water!==null)return {y:c.water,water:true,buffer:false,blocked:'水面'}
 const state=grid.block(x,c.top,z)
 if(!state)return fail('设计地形下方未知')
 const top=resolve(state)
 if(top.fluid||top.id==='minecraft:ice'||top.id==='minecraft:frosted_ice'){
  if(top.water||!top.fluid)return {y:c.top,water:true,buffer:false,blocked:'水面'}
  return fail('设计地形为液体，不能作为地基')
 }
 let y=c.ground
 const authored=(h:number)=>{
  if(grid.role)return !!grid.role(x,h,z)
  const source=grid.rule?.(x,h,z)
  return source!==undefined&&source!=='snapshot'&&source!=='surface'
 }
 if(authored(c.top)&&grid.role?.(x,c.top,z)!=='cover'&&supportsTerrain(top,true))y=c.top
 else if(y===null||c.artificial||c.top>y&&(!top.replaceable||c.top-y>3))
  return fail('设计地形含建筑、植被或未知承重材料')
 function solid(h:number){
  const raw=grid.block(x,h,z)
  if(raw===undefined||grid.entity(x,h,z))return false
  const m=resolve(raw)
  return supportsTerrain(m)||supportsTerrain(m,true)&&authored(h)
 }
 if(!solid(y))return fail('设计地形使用未知承重或不可承重材料',y)
 const stop=Math.max(grid.minY,Math.min(y-probeDepth,base.y))
 let bottom=y
 while(bottom>stop&&solid(bottom-1))bottom--
 if(bottom>y-supportLayers||bottom>base.y)return fail('地基下有空洞、液体或承重未核实，缺少连续支撑',y)
 return {y,supportY:bottom,water:false,buffer:false}
}
