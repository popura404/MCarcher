import {roadPath,type Point,type Road} from './model.ts'
import type {Shape} from './road-types.ts'

export const closedShape=(shape:Shape)=>shape==='circle'||shape==='roundabout'||shape==='loop'
export const sameXZ=(a:Point,b:Point)=>a.x===b.x&&a.z===b.z
export const samePoint=(a:Point,b:Point)=>sameXZ(a,b)&&a.y===b.y
const TAU=2*Math.PI
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.z-b.z)
const snap=(x:number)=>Math.floor(x+.5+1e-8)||0
const blend=(a:number,b:number,t:number)=>a+(b-a)*t
const angle=(p:Point,x:number,z:number)=>Math.atan2(p.z-z,p.x-x)
export function checkPoint(p:Point){
 if(!p||![p.x,p.y,p.z].every(Number.isInteger)||Math.abs(p.x)>29_999_983||Math.abs(p.z)>29_999_983||Math.abs(p.y)>4096)
  throw Error('道路控制点须为世界范围内的整格坐标')
}
export function chainage(road:Road){return roadPath(road.points).length}

/** A graph port must round back to itself on the sampled centreline.
 * Multiply before division just like the surface rasterizer. For example
 * an 11-block rise in 66 steps reaches exactly 7.5 at the 45th step. */
export function sampledPort(a:Point,b:Point,p:Point):number|undefined{
 const dx=b.x-a.x,dz=b.z-a.z,squared=dx*dx+dz*dz
 const dot=(p.x-a.x)*dx+(p.z-a.z)*dz
 if(!squared||dot<0||dot>squared)return
 if(p.x===a.x+Math.round(dx*dot/squared)&&p.z===a.z+Math.round(dz*dot/squared)&&
    p.y===a.y+Math.round((b.y-a.y)*dot/squared))return dot/squared
}

/** Snap an edit or drag to a port accepted by the graph. Rounding XYZ
 * independently can select a different deck on an incline. If the XZ
 * pair is unstable, hold the major coordinate and interpolate the other
 * coordinate at that integer station before sampling the deck height. */
export function snapPort(a:Point,b:Point,t:number):Point{
 const dx=b.x-a.x,dz=b.z-a.z,squared=dx*dx+dz*dz
 if(!squared||!Number.isFinite(t))throw Error('接点缺少有效水平路段')
 t=Math.max(0,Math.min(1,t))
 let x=Math.round(dx*t),z=Math.round(dz*t),dot=x*dx+z*dz
 if(x!==Math.round(dx*dot/squared)||z!==Math.round(dz*dot/squared)){
  if(Math.abs(dx)>=Math.abs(dz))z=Math.round(dz*x/dx)
  else x=Math.round(dx*z/dz)
  dot=x*dx+z*dz
 }
 return {x:a.x+x,z:a.z+z,y:a.y+Math.round((b.y-a.y)*dot/squared)}
}

/** Continuous horizontal position and unit tangent on the exact same
 * snapped centreline used for painting. Heights are not rounded here. */
export function positionAt(road:Road,d:number){
 const {a,b,len,t}=segmentAt(road,d)
 return {x:blend(a.x,b.x,t),y:blend(a.y,b.y,t),z:blend(a.z,b.z,t),dx:(b.x-a.x)/len,dz:(b.z-a.z)/len}
}
export function portAt(road:Road,d:number){
 const {a,b,t}=segmentAt(road,d)
 return snapPort(a,b,t)
}
function segmentAt(road:Road,d:number){
 const {points,length,runs}=roadPath(road.points)
 if(!length||!Number.isFinite(d))throw Error('道路里程无效')
 const s=Math.min(length,Math.max(0,d))
 let lo=0,hi=runs.length
 while(lo+1<hi){
  const mid=(lo+hi)>>1
  if(runs[mid].arc<=s)lo=mid
  else hi=mid
 }
 const run=runs[lo]
 let arc=run.arc
 for(let i=run.start;i<=run.end;i++){
  const a=points[i-1],b=points[i],len=distance(a,b)
  if(len&&(arc+len>=s||i===run.end)){
   const t=Math.max(0,Math.min(1,(s-arc)/len))
   return {a,b,len,t}
  }
  arc+=len
 }
 throw Error('道路里程上缺少水平路段')
}
export function projectOn(road:Road,p:Point){
 let along=0,arc=0,best=Infinity
 for(let i=1;i<road.points.length;i++){
  const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z
  const len=distance(a,b)
  if(!len)continue
  const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz)))
  const score=(a.x+dx*t-p.x)**2+(a.z+dz*t-p.z)**2+(blend(a.y,b.y,t)-p.y)**2
  if(score<best){along=arc+t*len;best=score}
  arc+=len
 }
 return along
}

/** Use a bounded chord error before snapping. Evaluate adjacent curvature
 * and tangents on the continuous geometry, not the stair steps on a grid. */
export function sampleShape(c:readonly Point[],shape:Shape,radius:number|undefined,minRadius:number){
 if(!Array.isArray(c)||c.length<2||c.length>32768)throw Error('道路需要 2 至 32768 个控制点')
 for(let i=0;i<c.length;i++){
  checkPoint(c[i])
  if(i&&sameXZ(c[i-1],c[i]))throw Error('相邻道路控制点不能重合或垂直重叠')
 }
 const out:Point[]=[]
 function push(x:number,y:number,z:number){
  const p={x:snap(x),y:snap(y),z:snap(z)}
  checkPoint(p)
  const last=out.at(-1)
  if(last&&sameXZ(last,p)){
   if(last.y!==p.y)throw Error('曲线采样产生垂直落差，请延长水平路程')
   return
  }
  if(out.length>=32768)throw Error('曲线采样超过 32768 个点，请拆分道路')
  out.push(p)
 }
 const put=(p:Point)=>push(p.x,p.y,p.z)
 function radiusCheck(r:number){
  if(!Number.isFinite(r)||r<minRadius-1e-7)throw Error('当前断面或转弯限制要求半径至少 '+minRadius+' 格，请加大半径或缩窄道路')
 }
 function arc(x:number,z:number,r:number,start:number,sweep:number,y1:number,y2:number,full=false){
  radiusCheck(r)
  const step=Math.min(Math.PI/4,4*Math.asin(Math.sqrt(.2/(2*r))))
  const n=full?4*Math.ceil(Math.abs(sweep)/(4*step)):Math.max(1,Math.ceil(Math.abs(sweep)/step))
  if(n>65536)throw Error('圆弧过长，请拆分道路')
  for(let i=0;i<=n;i++){
   const t=i/n,a=start+sweep*t
   push(x+r*Math.cos(a),blend(y1,y2,t),z+r*Math.sin(a))
  }
 }
 if(shape==='line'){
  c.forEach(put)
 }else if(shape==='circle'||shape==='roundabout'){
  if(c.length!==2||c[0].y!==c[1].y)throw Error('整圆需要同高的圆心和圆周起点')
  const [o,start]=c
  arc(o.x,o.z,radius??distance(o,start),angle(start,o.x,o.z),TAU,o.y,o.y,true)
 }else if(shape==='arc'){
  if(c.length!==3)throw Error('三点圆弧需要起点、经过点和终点')
  const [a,m,b]=c,x=m.x-a.x,z=m.z-a.z,u=b.x-a.x,v=b.z-a.z
  const den=2*(x*v-z*u),e=x*x+z*z,f=u*u+v*v
  if(!den)throw Error('圆弧的三个控制点不能共线或重合')
  const cx=a.x+(e*v-f*z)/den,cz=a.z+(x*f-u*e)/den
  const r=Math.hypot(a.x-cx,a.z-cz)
  const branch=(from:Point,to:Point)=>{
   const start=angle(from,cx,cz),delta=angle(to,cx,cz)-start
   const turn=Math.sign(den)*((TAU+Math.sign(den)*delta)%TAU)
   arc(cx,cz,r,start,turn,from.y,to.y)
  }
  branch(a,m);branch(m,b)
 }else if(shape==='rounded'){
  if(c.length<3)throw Error('切线圆角至少需要三个控制点')
  const r=radius??minRadius
  radiusCheck(r)
  put(c[0])
  let previous=0
  for(let i=1;i<c.length-1;i++){
   const a=c[i-1],b=c[i],d=c[i+1],la=distance(a,b),ld=distance(b,d)
   const ux=(b.x-a.x)/la,uz=(b.z-a.z)/la,vx=(d.x-b.x)/ld,vz=(d.z-b.z)/ld
   const turn=Math.atan2(ux*vz-uz*vx,ux*vx+uz*vz)
   if(Math.abs(turn)<1e-9){put(b);previous=0;continue}
   const trim=r*Math.tan(Math.abs(turn)/2),sign=Math.sign(turn)
   if(trim+previous>la+1e-7||trim>ld+1e-7)throw Error('第 '+(i+1)+' 个转角容不下半径 '+r+' 格，请移动切点或延长相邻直线')
   previous=trim
   const x=b.x-ux*trim,z=b.z-uz*trim,cx=x-uz*r*sign,cz=z+ux*r*sign
   const start=Math.atan2(z-cz,x-cx)
   arc(cx,cz,r,start,turn/2,blend(b.y,a.y,trim/la),b.y)
   arc(cx,cz,r,start+turn/2,turn/2,b.y,blend(b.y,d.y,trim/ld))
  }
  put(c.at(-1)!)
 }else if(shape==='smooth'||shape==='loop'){
  const loop=shape==='loop',points=loop&&samePoint(c[0],c.at(-1)!)?c.slice(0,-1):c
  const n=points.length
  if(loop&&(n<3||sameXZ(points[0],points[n-1])))throw Error('闭环至少需要三个不同位置的控制点')
  const tangent=points.map((p,i)=>{
   const a=points[i?i-1:loop?n-1:0],b=points[i<n-1?i+1:loop?0:i]
   const l=distance(a,p),h=distance(p,b)
   const x=(p.x-a.x)/(l||1)+(b.x-p.x)/(h||1),z=(p.z-a.z)/(l||1)+(b.z-p.z)/(h||1)
   const u=Math.hypot(x,z)
   if(u<1e-7)throw Error('平滑曲线不能原地掉头，请移动控制点')
   return {x:x/u,z:z/u}
  })
  put(points[0])
  for(let i=0;i<(loop?n:n-1);i++){
   const j=(i+1)%n,a=points[i],b=points[j],d=distance(a,b)
   function coeff(k:'x'|'z'){
    const l=tangent[i][k]*d,h=tangent[j][k]*d,delta=b[k]-a[k]
    return {a:l+h-2*delta,b:3*delta-2*l-h,c:l}
   }
   const X=coeff('x'),Z=coeff('z')
   function evalPoint(t:number){
    const dx=(3*X.a*t+2*X.b)*t+X.c,dz=(3*Z.a*t+2*Z.b)*t+Z.c
    const cross=Math.abs(dx*(6*Z.a*t+2*Z.b)-dz*(6*X.a*t+2*X.b))
    if(cross>1e-8)radiusCheck(Math.hypot(dx,dz)**3/cross)
    return {x:a.x+((X.a*t+X.b)*t+X.c)*t,z:a.z+((Z.a*t+Z.b)*t+Z.c)*t,y:blend(a.y,b.y,t)}
   }
   function split(left:number,right:number,last:Point,depth:number){
    const middle=(left+right)/2,mid=evalPoint(middle)
    // The norm of the second derivative is convex on a cubic. Its
    // endpoint maximum bounds chord error, even across an S inflection.
    const accel=(t:number)=>Math.hypot(6*X.a*t+2*X.b,6*Z.a*t+2*Z.b)
    if(depth<20&&Math.max(accel(left),accel(right))*(right-left)**2/8>.2){
     split(left,middle,mid,depth+1);split(middle,right,last,depth+1)
    }else put(last)
   }
   evalPoint(0)
   split(0,1,evalPoint(1),0)
  }
 }else throw Error('不支持的道路曲线类型')
 if(out.length<2||closedShape(shape)&&(out.length<4||!samePoint(out[0],out.at(-1)!)))
  throw Error('曲线取整后无法形成连续道路')
 return out
}
