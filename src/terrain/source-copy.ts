import type {Point} from '../model'
import {AIR} from '../../engine/model.ts'
import {isAir} from '../../engine/states.ts'
import {containsCell} from './store'
import {groundMaterial,materialResolver,waterloggedProperty} from './properties'
import type {SnapshotSource,SourceReport} from './source-types'
import type {TerrainGrid,TerrainSink} from './types'

/** No interpolation in the exact path: even air variants and unsupported
 * IDs retain the original state. Never copy inventorial or private NBT. */
export function copyColumns(input:SnapshotSource,source:TerrainGrid,target:TerrainGrid,sink:TerrainSink,report:SourceReport){
 const {bounds:b,offset={x:0,y:0,z:0},lossless=false}=input
 const {area:a}=target
 const material=materialResolver(source.catalog?.blocks)
 const exact=input.kind==='snapshot'
 const loss=(why:string,p:Point,count=1)=>{
  report.losses[why]=(report.losses[why]??0)+count
  report.first[why]??=p
  if(lossless)sink.issue('要求无损复制，'+why,p)
 }
 if(b.minY<source.minY||b.maxY>source.maxY)throw Error('读取范围超出来源维度高度')
 if(b.minX+offset.x<a.minX||b.maxX+offset.x>a.maxX||b.minY+offset.y<a.minY||b.maxY+offset.y>a.maxY||
    b.minZ+offset.z<a.minZ||b.maxZ+offset.z>a.maxZ)throw Error('存档落点超出目标选区，请调整偏移或扩大目标范围')
 for(let z=b.minZ;z<=b.maxZ;z++){
  sink.check()
  for(let x=b.minX;x<=b.maxX;x++){
   const X=x+offset.x,Z=z+offset.z,c=source.column(x,z)
   if(c.artificial)report.artificial++
   if(c.vegetation)report.vegetation++
   if(c.unknown&&source.block(x,b.minY,z)===undefined){
    report.unknown++
    sink.issue('来源'+c.unknown,{x,y:b.minY,z})
    continue
   }
   let lo=b.minY,hi=b.maxY,clearTo=-Infinity
   if(!exact){
    if(c.unknown||c.ground===null||c.ground<b.minY||c.ground>b.maxY){
     report.unknown++
     sink.issue('来源裸地未知或超出选区，不能提取地表',{x,y:c.ground??lo,z})
     continue
    }
    const dest=target.column(X,Z)
    if(dest.unknown){report.unknown++;sink.issue(dest.unknown,{x:X,y:lo+offset.y,z:Z});continue}
    if(dest.top!==null){
     clearTo=dest.top-offset.y
     if(clearTo>b.maxY){
      sink.issue('目标原地表超出提取范围，无法安全移除上覆物',{x:X,y:dest.top,z:Z})
      continue
     }
     if(dest.artificial&&(offset.x||offset.y||offset.z)){
      sink.issue('地表落点含人工结构，请调整偏移',{x:X,y:dest.top,z:Z})
      continue
     }
    }
    const bottom=c.ground-(input.depth??8)+1
    if(bottom>lo){
     loss('截去地下地层',{x,y:lo,z},bottom-lo)
     lo=bottom
    }
    if(c.top!==null&&c.top>hi)loss('截去选区上方覆盖物',{x,y:c.top,z},c.top-hi)
    hi=Math.min(hi,c.top??c.ground)
   }
   let previous='',start=lo,copied=0
   function flush(end:number){
    if(previous){
     sink.fill(X,Z,start+offset.y,end+offset.y,previous,input.kind)
     copied+=end-start+1
    }
   }
   for(let y=lo;y<=hi;y++){
    const raw=source.block(x,y,z)
    if(raw===undefined){
     sink.issue('来源方块未知，请补读区块',{x,y,z})
     report.unknown++
     hi=y-1
     clearTo=-Infinity
     break
    }
    const m=material(raw),entity=source.entity(x,y,z)
    let state=m.state
    if(entity||m.blockEntity){
     const reason='跳过方块实体，未复制附加数据'
     report.protected++
     loss(reason,{x,y,z})
     if(!lossless)sink.skip(reason,{x,y,z})
     state=''
    }else if(!exact){
     const waterlogged=waterloggedProperty.test(m.state)
     if(input.keepWater===false&&m.water){
      loss('排除水体',{x,y,z})
      state=waterlogged?m.state.replace(waterloggedProperty,'$1waterlogged=false'):''
     }
     if(input.keepVegetation===false&&m.vegetation){
      loss('移除植被',{x,y,z})
      state=m.water&&input.keepWater!==false?'minecraft:water[level=0]':''
     }else if(input.excludeArtificial&&!m.air&&!groundMaterial(m,source.role?.(x,y,z))&&
      (!m.water||waterlogged)&&!m.vegetation&&m.id!=='minecraft:snow'){
      loss('移除人工结构或无法判定的上覆物',{x,y,z})
      state=waterlogged&&input.keepWater!==false?'minecraft:water[level=0]':''
     }
     // Omitting the source water alone leaves flat-world soil above a
     // copied riverbed. Clear only occupied target cells inside the volume.
     if(!state&&y<=clearTo){
      const old=target.block(X,y+offset.y,Z)
      if(old===undefined)sink.issue('目标方块未知，不能移除上覆物',{x:X,y:y+offset.y,z:Z})
      else if(!isAir(old))state=AIR
     }
    }
    if(lossless){
     const reason=target.blocked(X,y+offset.y,Z)
     if(reason)sink.issue('无损复制不能跳过'+reason,{x:X,y:y+offset.y,z:Z})
    }
    if(previous!==state){flush(y-1);previous=state;start=y}
   }
   flush(hi)
   if(!exact&&clearTo>hi){
    sink.fill(X,Z,hi+1+offset.y,clearTo+offset.y,AIR,'excavate')
    copied+=clearTo-hi
   }
   if(copied){report.columns++;report.copied+=copied}
  }
 }

 if(input.copyBiomes)for(let z=b.minZ&~3;z<=b.maxZ;z+=4){
  sink.check()
  for(let x=b.minX&~3;x<=b.maxX;x+=4)for(let y=b.minY&~3;y<=b.maxY;y+=4){
   if(!containsCell(b,x,y,z)){
    loss('跳过跨越来源边界的群系单元',{x,y,z})
    if(!lossless)sink.skip('跳过跨越来源边界的群系单元',{x,y,z})
    continue
   }
   const id=source.biome(x,y,z)
   if(!id){sink.issue('来源群系未知，请补读区段',{x,y,z});continue}
   const X=x+offset.x,Y=y+offset.y,Z=z+offset.z
   if(lossless){
    let reason:string|undefined
    for(let dx=0;dx<4&&!reason;dx++)for(let dz=0;dz<4&&!reason;dz++)for(let dy=0;dy<4&&!reason;dy++)
     reason=target.blocked(X+dx,Y+dy,Z+dz)
    if(reason){sink.issue('无损复制不能跳过群系单元，'+reason,{x:X,y:Y,z:Z});continue}
   }
   sink.setBiome(X,Y,Z,id)
   report.biomes++
  }
 }
 report.coverage[input.kind]=report.columns
 if(!lossless)for(const [why,p] of Object.entries(report.first))sink.issue(why+'（'+report.losses[why]+' 格）',p,false)
}
