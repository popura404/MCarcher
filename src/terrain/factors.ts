import type {Bounds} from '../../engine/model.ts'

/** Euclidean distance to the closest wet column. A row scan gives the
 * horizontal distance. The lower envelope of the vertical parabolas then
 * gives exact squared distances in linear time, including across chunks. */
export function shoreDistances(wet:Uint8Array,width:number,depth:number):Float64Array{
 const out=new Float64Array(width*depth).fill(Infinity)
 for(let z=0;z<depth;z++){
  const k=z*width
  for(let x=0,d=Infinity;x<width;x++){
   d=wet[k+x]?0:d+1
   out[k+x]=d*d
  }
  for(let x=width-1,d=Infinity;x>=0;x--){
   d=wet[k+x]?0:d+1
   out[k+x]=Math.min(out[k+x],d*d)
  }
 }
 const values=new Float64Array(depth),intersections=new Float64Array(depth),indices=new Int32Array(depth)
 for(let x=0;x<width;x++){
  let count=0
  for(let z=0;z<depth;z++){
   const f=values[z]=out[z*width+x]
   if(!Number.isFinite(f))continue
   let start=-Infinity
   while(count){
    const i=indices[count-1]
    start=(f+z*z-values[i]-i*i)/(2*(z-i))
    if(start>intersections[count-1])break
    count--
   }
   indices[count]=z
   intersections[count]=count?start:-Infinity
   count++
  }
  if(!count)continue
  let k=0
  for(let z=0;z<depth;z++){
   while(k<count-1&&intersections[k+1]<=z)k++
   const i=indices[k]
   out[z*width+x]=Math.sqrt(values[i]+(z-i)**2)
  }
 }
 return out
}

type Rect=Pick<Bounds,'minX'|'maxX'|'minZ'|'maxZ'>
export const UNKNOWN_HEIGHT=-32768
export function relief(area:Rect){
 const {minX,maxX,minZ,maxZ}=area
 const width=maxX-minX+1,depth=maxZ-minZ+1,count=width*depth
 if(!Number.isSafeInteger(count)||count<=0||count>5_000_000)throw Error('地形采样区域过大，请缩小分区或条件范围')
 const heights=new Int16Array(count).fill(UNKNOWN_HEIGHT)
 const water=new Uint8Array(count)
 const index=(x:number,z:number)=>(z-minZ)*width+x-minX
 let distance:Float64Array|undefined
 function factors(x:number,z:number){
  const i=index(x,z),elevation=heights[i]
  function gradient(stride:number,a:number,lo:number,hi:number){
   const left=a===lo?UNKNOWN_HEIGHT:heights[i-stride],right=a===hi?UNKNOWN_HEIGHT:heights[i+stride]
   if(left===UNKNOWN_HEIGHT&&right===UNKNOWN_HEIGHT)return 0
   if(left===UNKNOWN_HEIGHT)return right-elevation
   if(right===UNKNOWN_HEIGHT)return elevation-left
   return (right-left)/2
  }
  const dx=gradient(1,x,minX,maxX),dz=gradient(width,z,minZ,maxZ)
  const slope=Math.atan(Math.hypot(dx,dz))*180/Math.PI
  const aspect=dx||dz?(360+Math.atan2(-dx,dz)*180/Math.PI)%360:0
  distance??=shoreDistances(water,width,depth)
  return {x,z,elevation,slope,aspect,distance:distance[i]}
 }
 return {heights,water,index,factors}
}
