import type {Bounds} from '../model'
import type {TerrainGrid,TerrainSink} from './types'
import type {Stroke,XZ} from './tool-types'

export const neighbours=[[1,0],[0,1],[-1,0],[0,-1]]
export const cross=(a:XZ,b:XZ,p:XZ)=>(b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x)
export const inside=(b:Bounds,x:number,z:number)=>x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ
export const same=(a:XZ,b:XZ)=>a.x===b.x&&a.z===b.z
export const clamp=(t:number)=>Math.max(0,Math.min(1,t))
export const lerp=(a:number,b:number,t:number)=>a+(b-a)*t
export function projection(a:XZ,b:XZ,x:number,z:number){
 const u=b.x-a.x,v=b.z-a.z
 return clamp(((x-a.x)*u+(z-a.z)*v)/(u*u+v*v||1))
}
export function raster(area:Bounds){
 const {minX,minZ}=area,width=area.maxX-minX+1,depth=area.maxZ-minZ+1,size=width*depth
 const index=(x:number,z:number)=>(z-minZ)*width+x-minX
 const point=(i:number)=>({x:i%width+minX,z:Math.floor(i/width)+minZ})
 return {width,depth,size,index,point}
}
/** Sweep equal-length subsegments, including both endpoints of every
 * segment. Taking the exact minimum distance to a swept segment avoids
 * pinholes and makes a straight stroke independent of input event rate. */
export function strokeDistance(area:Bounds,stroke:Stroke,sink:TerrainSink){
 const {path,radius,shape}=stroke,{size,index}=raster(area)
 const result=new Float64Array(size).fill(Infinity)
 let cost=0
 for(let k=0;k<Math.max(1,path.length-1);k++){
  const a=path[k],b=path[k+1]??a
  const length=Math.hypot(b.x-a.x,b.z-a.z)
  const steps=Math.max(1,Math.ceil(length/Math.max(1,radius)))
  const u=(b.x-a.x)/steps,v=(b.z-a.z)/steps
  if(steps>32768)throw Error('笔触跨度过大，请在目标附近落笔')
  for(let j=0;j<steps;j++){
   if(!(j%128))sink.check()
   const x0=a.x+u*j,z0=a.z+v*j
   const pad=radius+.5
   const x1=Math.max(area.minX,Math.ceil(Math.min(x0,x0+u)-pad)),x2=Math.min(area.maxX,Math.floor(Math.max(x0,x0+u)+pad))
   const z1=Math.max(area.minZ,Math.ceil(Math.min(z0,z0+v)-pad)),z2=Math.min(area.maxZ,Math.floor(Math.max(z0,z0+v)+pad))
   if(x1>x2||z1>z2)continue
   if((cost+=(x2-x1+1)*(z2-z1+1))>64_000_000)throw Error('笔触重叠过多，请减少节点或缩小半径')
   for(let z=z1;z<=z2;z++)for(let x=x1;x<=x2;x++){
    const i=index(x,z),dx=x-x0,dz=z-z0
    if(result[i]===0)continue
    let d:number
    if(shape==='square'){
     // The maximum of two absolute linear functions has a minimum at
     // an endpoint or where the two active functions meet.
     const dist=(t:number)=>Math.max(Math.abs(dx-u*t),Math.abs(dz-v*t))
     d=Math.min(dist(0),dist(1))
     if(u!==v)d=Math.min(d,dist(clamp((dx-dz)/(u-v))))
     if(u!==-v)d=Math.min(d,dist(clamp((dx+dz)/(u+v))))
    }else{
     const t=clamp((dx*u+dz*v)/(u*u+v*v||1))
     d=Math.hypot(dx-u*t,dz-v*t)
    }
    if(d<=radius+1e-8||radius===0&&d<=Math.SQRT1_2)d=Math.min(d,radius)
    else continue
    result[i]=Math.min(result[i],d)
   }
  }
 }
 return result
}

export function blockedSpan(grid:TerrainGrid,x:number,z:number,lo:number,hi:number){
 for(let y=lo;y<=hi;y++){
  const why=grid.blocked(x,y,z)
  if(why)return {reason:why,point:{x,y,z}}
 }
}

/** Read a frozen neighbourhood; never consult the in-progress output. */
export function slopeAt(grid:TerrainGrid,x:number,z:number){
 const y=(x:number,z:number)=>grid.column(x,z).ground
 const west=y(x-1,z),east=y(x+1,z),north=y(x,z-1),south=y(x,z+1)
 if(west===null||east===null||north===null||south===null)return
 return Math.atan(Math.hypot(east-west,south-north)/2)*180/Math.PI
}
