import {inside,neighbours,raster} from '../terrain/tool-geometry'
import type {Outlet,RiverTool} from '../terrain/tools'
import type {TerrainGrid} from '../terrain/types'
import type {WaterMap} from '../terrain/water-shape'
import type {PlanIssue,PlanOptions} from '../urban/types'
import type {CityDistrict,XZ} from './types'

/** Width depends on progress across the site, independent of how many
 * extra handles an author added to a particular bend. */
export function channelTool({area,city,seed}:CityDistrict):RiverTool{
 const {river,minWidth,maxWidth,waterY:level,depth}=city
 const points=river.map(({x,z})=>{
  const t=(x-area.minX)/(area.maxX-area.minX)
  const width=minWidth+t*(maxWidth-minWidth)
  return {x,z,width,depth,bankSlope:Math.min(16,Math.max(.65,depth*2/width))}
 })
 const opening=(edge:'west'|'east',p:typeof points[number]):Outlet=>({
  edge,min:Math.max(area.minZ,Math.ceil(p.z-p.width/2)),max:Math.min(area.maxZ,Math.floor(p.z+p.width/2))
 })
 return {kind:'river',level,points,seed,outlets:[opening('west',points[0]),opening('east',points.at(-1)!)],
  ...city.biomes?{biome:city.waterBiome}:{}}
}

/** Only vertically overlapping sources can connect across a face. A pond
 * wholly within the selection is insufficient evidence of a through river. */
export function existingChannel(grid:TerrainGrid,options:PlanOptions){
 const {area}=grid,{index,point}=raster(area)
 const wet:WaterMap=new Map()
 let missing:PlanIssue['point']
 for(let z=area.minZ;z<=area.maxZ;z++){
  options.signal?.throwIfAborted()
  for(let x=area.minX;x<=area.maxX;x++){
   const c=grid.column(x,z)
   if(c.unknown)missing??={x,y:c.top??area.minY,z}
   if(c.water!==null&&c.ground!==null&&c.water>c.ground)wet.set(index(x,z),{bed:c.ground,level:c.water})
  }
 }
 const pending=new Set(wet.keys())
 let largest:number[]=[],vertical=false
 while(pending.size){
  const first=pending.values().next().value!,queue=[first]
  pending.delete(first)
  let west=false,east=false,north=false,south=false
  for(let k=0;k<queue.length;k++){
   if(!(k%1024))options.signal?.throwIfAborted()
   const i=queue[k],p=wet.get(i)!,{x,z}=point(i)
   west||=x===area.minX;east||=x===area.maxX;north||=z===area.minZ;south||=z===area.maxZ
   for(const [dx,dz] of neighbours){
    const u=x+dx,v=z+dz,j=index(u,v)
    if(!inside(area,u,v)||!pending.has(j))continue
    const q=wet.get(j)!
    if(Math.min(p.level,q.level)<=Math.max(p.bed,q.bed))continue
    pending.delete(j);queue.push(j)
   }
  }
  if(queue.length>largest.length&&(west&&east||north&&south)){
   largest=queue
   vertical=!(west&&east)
  }
 }
 const path:XZ[]=[]
 if(largest.length){
  const spans=new Map<number,[number,number]>()
  for(const i of largest){
   const {x,z}=point(i),a=vertical?z:x,b=vertical?x:z
   const span=spans.get(a)
   if(!span)spans.set(a,[b,b])
   else{span[0]=Math.min(span[0],b);span[1]=Math.max(span[1],b)}
  }
  // Keep the directional reference line within the v0.7 shore tool limit.
  const step=Math.ceil((spans.size-1)/511)
  const lo=vertical?area.minZ:area.minX,hi=vertical?area.maxZ:area.maxX
  for(let a=lo;a<=hi;a++){
   if(a!==hi&&(a-lo)%step)continue
   const [l,h]=spans.get(a)!,b=Math.round((l+h)/2)
   path.push(vertical?{x:b,z:a}:{x:a,z:b})
  }
 }
 return {wet,path,missing}
}
