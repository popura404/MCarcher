import type {Bounds} from '../model'
import type {NatureReport,BiomeTool} from './tool-types'
import type {TerrainGrid,TerrainSink} from './types'
import {raster,strokeDistance} from './tool-geometry'

/** A biome is stored once per 4³ cell. Never infer the other 63 blocks'
 * availability or protection status from just the cell's origin. */
export function paintBiomes(grid:TerrainGrid,sink:TerrainSink,spec:BiomeTool,
 surface?:(x:number,z:number)=>number|undefined):NatureReport{
 const {area}=grid,{index}=raster(area)
 const stroke=spec.stroke&&strokeDistance(area,spec.stroke,sink)
 const q=(n:number)=>Math.floor(n/4)*4
 let quartBounds:Bounds|undefined,quartSkipped=0,quartChanged=0
 function apply(x:number,y:number,z:number){
  const b={minX:x,minY:y,minZ:z,maxX:x+3,maxY:y+3,maxZ:z+3}
  const point={x,y,z}
  function skip(reason:string){
   quartSkipped++
   if(spec.required)sink.issue('必要群系覆盖不完整 · '+reason,point)
   else sink.skip(reason,point)
  }
  if(x<area.minX||b.maxX>area.maxX||z<area.minZ||b.maxZ>area.maxZ||y<area.minY||b.maxY>area.maxY)
   return skip('跳过跨界群系单元')
  if(grid.blockedBox){
   const why=grid.blockedBox(b)
   if(why)return skip(why)
  }else for(let u=x;u<=b.maxX;u++)for(let v=z;v<=b.maxZ;v++)for(let h=y;h<=b.maxY;h++){
   const why=grid.blocked(u,h,v)
   if(why)return skip(why)
  }
  const old=grid.biome(x,y,z)
  if(old===undefined){sink.issue('原群系未知，请先补读区段',point);return}
  if(old===spec.id)return
  sink.setBiome(x,y,z,spec.id)
  quartChanged++
  if(!quartBounds)quartBounds=b
  else{
   quartBounds.minX=Math.min(x,quartBounds.minX)
   quartBounds.minY=Math.min(y,quartBounds.minY)
   quartBounds.minZ=Math.min(z,quartBounds.minZ)
   quartBounds.maxX=Math.max(b.maxX,quartBounds.maxX)
   quartBounds.maxY=Math.max(b.maxY,quartBounds.maxY)
   quartBounds.maxZ=Math.max(b.maxZ,quartBounds.maxZ)
  }
 }
 for(let z=q(area.minZ);z<=area.maxZ;z+=4){
  sink.check()
  for(let x=q(area.minX);x<=area.maxX;x+=4){
   let matched=false
   const ys=new Set<number>()
   for(let v=Math.max(z,area.minZ);v<=Math.min(z+3,area.maxZ);v++)
    for(let u=Math.max(x,area.minX);u<=Math.min(x+3,area.maxX);u++){
     if(stroke&&!Number.isFinite(stroke[index(u,v)]))continue
     matched=true
     if(spec.mode!=='surface')continue
     if(surface){
      const h=surface(u,v)
      if(h!==undefined)ys.add(q(h))
     }else{
      const c=grid.column(u,v),h=c.water??c.ground
      if(c.unknown||h===null){sink.issue(c.unknown??'无法定位地表群系',{x:u,y:area.minY,z:v});continue}
      ys.add(q(h))
     }
    }
   if(!matched)continue
   if(spec.mode==='surface')for(const h of ys)apply(x,h,z)
   else{
    const lo=spec.mode==='band'?spec.minY!:area.minY,hi=spec.mode==='band'?spec.maxY!:area.maxY
    for(let h=q(lo);h<=hi;h+=4)apply(x,h,z)
   }
  }
 }
 return {quartSkipped,quartChanged,...quartBounds?{quartBounds}:{}}
}
