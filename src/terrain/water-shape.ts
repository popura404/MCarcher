import {shoreDistances} from './factors'
import type {TerrainGrid,TerrainSink} from './types'
import type {BasinTool,RiverTool,XZ} from './tool-types'
import {cross,inside,lerp,neighbours,projection,raster} from './tool-geometry'

/** A water column occupies (bed, level] and always has a real bottom.
 * Coordinates are local array offsets, never hashes of rounded X/Z. */
export interface WetColumn {bed:number,level:number}
export type WaterMap=Map<number,WetColumn>

function validBoundary(points:XZ[]){
 let area=0
 const n=points.length
 for(let i=0;i<n;i++){
  const a=points[i],b=points[(i+1)%n]
  area+=a.x*b.z-a.z*b.x
  for(let k=i+2;k<n;k++){
   if(i===0&&k===n-1)continue
   const c=points[k],d=points[(k+1)%n]
   if(Math.max(a.x,b.x)<Math.min(c.x,d.x)||Math.min(a.x,b.x)>Math.max(c.x,d.x)||
      Math.max(a.z,b.z)<Math.min(c.z,d.z)||Math.min(a.z,b.z)>Math.max(c.z,d.z))continue
   if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)throw Error('水体边界不能自交或重叠')
  }
 }
 if(!area)throw Error('水体边界不能退化为直线')
}

/** Fill the closed polygon by integer rows, then walk only the connected
 * wettable component of the seed. A second depression remains untouched. */
export function basinShape(grid:TerrainGrid,sink:TerrainSink,spec:BasinTool):WaterMap{
 const {area}=grid,{boundary:p,origin,depth,level}=spec
 const r=raster(area),{index,point}=r
 validBoundary(p)
 if(!inside(area,origin.x,origin.z))throw Error('水体种子点须位于选区中')
 const halo=raster({...area,minX:area.minX-1,maxX:area.maxX+1,minZ:area.minZ-1,maxZ:area.maxZ+1})
 const outside=new Uint8Array(halo.size).fill(1)
 // A one-cell halo avoids inventing a shallow strip at a clipped outlet.
 for(let z=area.minZ-1;z<=area.maxZ+1;z++){
  sink.check()
  const xs:number[]=[]
  const fill=(a:number,b:number)=>{
   const lo=Math.max(area.minX-1,Math.ceil(a-1e-8)),hi=Math.min(area.maxX+1,Math.floor(b+1e-8))
   if(lo<=hi)outside.fill(0,halo.index(lo,z),halo.index(hi,z)+1)
  }
  for(let i=0;i<p.length;i++){
   const a=p[i],b=p[(i+1)%p.length]
   if(a.z===z)fill(a.x,a.x)
   if(a.z===z&&b.z===z)fill(Math.min(a.x,b.x),Math.max(a.x,b.x))
   if((a.z<=z)!==(b.z<=z))xs.push(lerp(a.x,b.x,(z-a.z)/(b.z-a.z)))
  }
  xs.sort((a,b)=>a-b)
  for(let i=0;i<xs.length;i+=2)fill(xs[i],xs[i+1])
 }
 const distance=depth&&shoreDistances(outside,halo.width,halo.depth)
 const seen=new Uint8Array(r.size),wet:WaterMap=new Map()
 const queue=[index(origin.x,origin.z)]
 seen[queue[0]]=1
 for(let k=0;k<queue.length;k++){
  if(!(k%1024))sink.check()
  const i=queue[k],{x,z}=point(i),h=halo.index(x,z)
  if(outside[h])continue
  const c=grid.column(x,z)
  if(c.unknown||c.ground===null){
   sink.issue(c.unknown??'水体下方无可核实的地层',{x,y:level,z})
   continue
  }
  const bed=depth&&distance?level-Math.min(depth,Math.max(1,Math.ceil(distance[h]*spec.bankSlope!))):c.ground
  if(bed>=level)continue
  wet.set(i,{bed,level})
  for(const [dx,dz] of neighbours){
   const u=x+dx,v=z+dz,j=index(u,v)
   if(!inside(area,u,v)||seen[j])continue
   queue.push(j)
   seen[j]=1
  }
 }
 if(!wet.size)sink.issue('种子点不在边界内的可注水低地',{...origin,y:level})
 return wet
}

/** Hermite interpolation with limited tangents prevents an overshoot
 * outside a straight reach or a local extremum at a control point. */
function interpolate(values:number[],i:number,t:number){
 const a=values[i],b=values[i+1],s=b-a
 const tangent=(l:number,r:number)=>l*r>0?2*l*r/(l+r):0
 const m=i?tangent(a-values[i-1],s):s
 const n=i+2<values.length?tangent(s,values[i+2]-b):s
 return lerp(a,b,t*t*(3-2*t))+t*(1-t)*((1-t)*m-t*n)
}
export function riverShape(grid:TerrainGrid,sink:TerrainSink,spec:RiverTool):WaterMap{
 const {area}=grid,{points}=spec,{size,index}=raster(area)
 const distances=new Float64Array(size).fill(Infinity),wet:WaterMap=new Map()
 const xs=points.map(p=>p.x),zs=points.map(p=>p.z)
 let checks=0
 for(let i=0;i<points.length-1;i++){
  const a=points[i],b=points[i+1],radius=Math.max(a.width,b.width)/2
  const steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/Math.max(3,Math.min(12,radius))))
  if(steps>4096)throw Error('河流控制点跨度过大，请将河段移至选区附近')
  let start:XZ=a
  for(let k=0;k<steps;k++){
   sink.check()
   const t=(k+1)/steps
   const end={x:interpolate(xs,i,t),z:interpolate(zs,i,t)}
   const loX=Math.max(area.minX,Math.ceil(Math.min(start.x,end.x)-radius))
   const hiX=Math.min(area.maxX,Math.floor(Math.max(start.x,end.x)+radius))
   const loZ=Math.max(area.minZ,Math.ceil(Math.min(start.z,end.z)-radius))
   const hiZ=Math.min(area.maxZ,Math.floor(Math.max(start.z,end.z)+radius))
   if((checks+=Math.max(0,hiX-loX+1)*Math.max(0,hiZ-loZ+1))>64_000_000)throw Error('河段重叠过多，请分段或缩小宽度')
   for(let z=loZ;z<=hiZ;z++)for(let x=loX;x<=hiX;x++){
    const f=projection(start,end,x,z),q=(k+f)/steps
    const d=Math.hypot(x-lerp(start.x,end.x,f),z-lerp(start.z,end.z,f)),id=index(x,z)
    if(d>distances[id]+1e-8)continue
    const inset=lerp(a.width,b.width,q)/2-d
    if(inset< -1e-8||Math.abs(inset)<1e-8&&cross(start,end,{x,z})>0)continue
    const level=q>=1?b.level!:a.level!
    const depth=Math.max(1,Math.min(Math.round(lerp(a.depth,b.depth,q)),Math.ceil(inset*lerp(a.bankSlope!,b.bankSlope!,q))))
    distances[id]=d
    wet.set(id,{bed:level-depth,level})
   }
   start=end
  }
 }
 if(!wet.size)sink.issue('河流没有经过选区',{...points[0],y:spec.level})
 return wet
}
