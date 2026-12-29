import type {Bounds} from '../model'
import type {RiverBank,RiverSegment,RiverTool,XZ} from './tool-types'
import type {WetColumn} from './water-shape'
import {cross,inside,lerp,projection,raster} from './tool-geometry'
import {shoreDistances} from './factors'
import {erodedWidth,meander,sandbars} from './river-nature'

type ReachColumn=WetColumn&{segment:number}
export type BankColumn=ReachColumn&{
 side:'left'|'right'
 /** One-based outward row and relative crest. Omitted height follows the ground. */
 distance:number,height?:number
 /** Along-reach station and full arc length in blocks. */
 station:number,length:number
}
export type RiverLayout={wet:Map<number,ReachColumn>,banks:Map<number,BankColumn>,bars:Map<number,ReachColumn>}
const eps=1e-8

/** Hermite interpolation with limited tangents prevents an overshoot
 * outside a straight reach or a local extremum at a control point. */
export function interpolate(values:number[],i:number,t:number){
 const a=values[i],b=values[i+1],s=b-a
 const tangent=(l:number,r:number)=>l*r>0?2*l*r/(l+r):0
 const m=i?tangent(a-values[i-1],s):s
 const n=i+2<values.length?tangent(s,values[i+2]-b):s
 return lerp(a,b,t*t*(3-2*t))+t*(1-t)*((1-t)*m-t*n)
}

/** The editor and the block rasterizer follow exactly the same path. */
export function riverCenterline(spec:RiverTool,i:number):XZ[]{
 const {points:p}=spec,a=p[i],b=p[i+1]
 if(!a||!b)return []
 const s=spec.segments?.[i]
 if(s?.preset!=='natural')return [a,b]
 const length=Math.hypot(b.x-a.x,b.z-a.z)
 const bend=length>=4&&s.nature?.meander?meander(s,a,length,spec.seed??1997):undefined
 if(!bend&&p.length===2)return [a,b]
 const stride=bend?Math.max(2,Math.min(5,s.width/4)):Math.max(3,Math.min(12,s.width/2))
 const steps=Math.max(bend?5:1,Math.ceil(length/stride))
 if(steps>4096)throw Error('河流控制点跨度过大，请将河段移至选区附近')
 const xs=p.map(q=>q.x),zs=p.map(q=>q.z)
 const result:XZ[]=[a]
 for(let k=1;k<steps;k++){
  const t=k/steps
  // The first and last chords retain the authored tangent at a join.
  const shift=bend&&k>1&&k<steps-1?bend(t)/length:0
  result.push({x:interpolate(xs,i,t)-(b.z-a.z)*shift,z:interpolate(zs,i,t)+(b.x-a.x)*shift})
 }
 result.push(b)
 return result
}

/** Signed distance in blocks, positive to the right in X/Z map space.
 * Even widths use [-w/2,w/2), but the two edges must be equally deep.
 * A narrow trapezoid steepens only as needed to reach the design depth. */
export function riverDepth(segment:RiverSegment,signedOffset:number){
 const {width,depth,preset,bankSlope}=segment
 if(signedOffset < -width/2-eps||signedOffset>=width/2-eps)return 0
 if(segment.profile)return segment.profile[Math.floor(signedOffset+width/2+eps)]
 if(preset==='canal'||preset==='urban')return depth
 const run=Math.ceil(width/2)
 const inward=Math.max(1,Math.ceil(width/2-Math.abs(signedOffset+(width%2?0:.5))-eps))
 return Math.min(depth,Math.max(1,Math.ceil(inward*Math.max(bankSlope,depth/run)-eps)))
}

export function bankHeight(bank:RiverBank,distance:number):number|undefined{
 const i=Math.max(0,Math.ceil(distance)-1)
 if(bank.steps)return bank.steps[i]
 if(bank.slope!==undefined)return Math.min(32,bank.height+Math.round(i*bank.slope))
 return bank.height||undefined
}

type Piece={a:XZ,b:XZ,start:number,span:number,length:number}

/** Measure bank width from the actual wet footprint, so the outer side
 * of a bend, the end caps and a sudden change of width remain lined. */
function traceBanks(area:Bounds,segments:RiverSegment[],wet:RiverLayout['wet'],pieces:Piece[],
 owners:Int32Array,check:()=>void){
 const r=raster(area),banks:RiverLayout['banks']=new Map()
 const width=Math.max(...segments.map(s=>Math.max(s.left.width,s.right.width)))
 if(!width||!wet.size)return banks
 const depth=segments.map(s=>s.profile?Math.max(...s.profile):s.depth)
 const mask=new Uint8Array(r.size)
 for(const i of wet.keys())mask[i]=1
 const distances=shoreDistances(mask,r.width,r.depth)
 for(let i=0;i<r.size;i++){
  if(!(i%1024))check()
  const d=distances[i]
  if(!d||d>width)continue
  const {x,z}=r.point(i),square=Math.round(d*d)
  // Recover the closest owner. At a shared corner prefer the higher
  // waterline and carry the wall down to the lower of both beds.
  let winner:BankColumn|undefined
  for(let dz=-Math.floor(d);dz<=d;dz++){
   const dx=Math.sqrt(square-dz*dz)
   if(!Number.isInteger(dx))continue
   for(const u of dx?[x-dx,x+dx]:[x]){
    if(!inside(area,u,z+dz))continue
    const j=r.index(u,z+dz),c=wet.get(j)
    if(!c)continue
    const {a,b,start,span,length}=pieces[owners[j]],s=segments[c.segment]
    const side=cross(a,b,{x,z})>0?'right':'left'
    if(d>s[side].width)continue
    const bed=Math.min(c.level-depth[c.segment],winner?.bed??Infinity)
    if(!winner||c.level>winner.level||c.level===winner.level&&c.segment>winner.segment){
     const station=Math.round(start+span*projection(a,b,x,z))
     winner={segment:c.segment,side,level:c.level,bed,station,length,
      distance:Math.ceil(d),height:bankHeight(s[side],d)}
    }else winner.bed=bed
   }
  }
  if(winner)banks.set(i,winner)
 }
 return banks
}

/** Only expose bars in the interior of one pool. A clipped edge, a drop
 * or a narrow passage must never be blocked by a generated sandbar. */
function exposeBars(area:Bounds,wet:RiverLayout['wet'],pieces:Piece[],owners:Int32Array,
 shapes:ReturnType<typeof sandbars>[],check:()=>void){
 const bars:RiverLayout['bars']=new Map()
 if(!shapes.some(Boolean))return bars
 const {point,width,size}=raster(area)
 const ring=[-1,1,-width,width,-width-1,-width+1,width-1,width+1]
 let count=0
 for(const [i,c] of wet){
  if(!(count++%1024))check()
  const bar=shapes[c.segment]
  if(!bar)continue
  const p=point(i),{x,z}=p
  if(x===area.minX||x===area.maxX||z===area.minZ||z===area.maxZ)continue
  const {a,b,start,span}=pieces[owners[i]],t=projection(a,b,x,z)
  if(!bar(start+t*span,cross(a,b,p)/span))continue
  if(ring.every(d=>{
   const q=wet.get(i+d)
   return q&&q.level===c.level&&q.segment===c.segment
  }))bars.set(i,c)
 }
 if(!bars.size)return bars
 // An extreme hairpin can fold a bar back on itself. Keep the original
 // water footprint if the proposed islands would cut off any wet cells.
 const open=new Uint8Array(size),queue=new Int32Array(wet.size)
 let n=0
 for(const i of wet.keys())if(!bars.has(i)){
  if(n===0)queue[n++]=i
  else open[i]=1
 }
 function visit(j:number){
  if(open[j]){queue[n++]=j;open[j]=0}
 }
 for(let k=0;k<n;k++){
  if(!(k%1024))check()
  const i=queue[k]
  if(i%width)visit(i-1)
  if(i%width<width-1)visit(i+1)
  visit(i-width);visit(i+width)
 }
 if(!n||n+bars.size!==wet.size)bars.clear()
 else for(const i of bars.keys())wet.delete(i)
 return bars
}

/** Pure, selection-clipped geometry. No terrain or block writes are
 * needed by the plan view. Keys use row-major offsets in the selection. */
export function riverLayout(area:Bounds,spec:RiverTool,check:()=>void=()=>{}):RiverLayout{
 const {segments,points}=spec
 if(!segments?.length||segments.length!==points.length-1)throw Error('每两个相邻控制点须对应一段河道')
 const {size,index}=raster(area)
 if(!Number.isSafeInteger(size)||size<1||size>393216)throw Error('河道选区过大，请缩小范围')
 const wet:RiverLayout['wet']=new Map(),distance=new Float64Array(size).fill(Infinity)
 const owners=new Int32Array(size),pieces:Piece[]=[]
 const shapes:ReturnType<typeof sandbars>[]=[]
 const seed=spec.seed??1997
 const lines=segments.map((_,i)=>riverCenterline(spec,i))
 let level=spec.level,cost=0
 for(let i=0;i<segments.length;i++){
  const s=segments[i],line=lines[i]
  const lengths=line.slice(1).map((p,j)=>Math.hypot(p.x-line[j].x,p.z-line[j].z))
  const length=lengths.reduce((a,b)=>a+b,0)
  const widen=erodedWidth(s,points[i],length,seed)
  const radius=s.width/2+(widen?.max??0)
  shapes.push(sandbars(s,points[i],length,seed))
  let station=0
  level=points[i].level??level
  for(let k=1;k<line.length;k++){
   check()
   const a=line[k-1],b=line[k],dx=b.x-a.x,dz=b.z-a.z
   const span=lengths[k-1],start=station
   if(!span)continue
   station+=span
   const id=pieces.push({a,b,start,span,length})-1
   const prev=k===1?lines[i-1]?.at(-2):undefined,next=k===line.length-1?lines[i+1]?.[1]:undefined
   const x0=Math.max(area.minX,Math.ceil(Math.min(a.x,b.x)-radius))
   const x1=Math.min(area.maxX,Math.floor(Math.max(a.x,b.x)+radius))
   const z0=Math.max(area.minZ,Math.ceil(Math.min(a.z,b.z)-radius))
   const z1=Math.min(area.maxZ,Math.floor(Math.max(a.z,b.z)+radius))
   if((cost+=Math.max(0,x1-x0+1)*Math.max(0,z1-z0+1))>64_000_000)
    throw Error('河段重叠过多，请分段或缩小宽度')
   for(let z=z0;z<=z1;z++){
    if(!(z%64))check()
    for(let x=x0;x<=x1;x++){
     const t=projection(a,b,x,z)
     // A flat artificial end stops at its station. At a joint extend
     // only into the outside wedge, never along the adjoining reach.
     if(k===1&&t===0&&(x-a.x)*dx+(z-a.z)*dz< -eps){
      if(prev?(x-a.x)*(a.x-prev.x)+(z-a.z)*(a.z-prev.z)< -eps:s.preset!=='natural')continue
     }
     if(k===line.length-1&&t===1&&(x-b.x)*dx+(z-b.z)*dz>eps){
      if(next?(x-b.x)*(next.x-b.x)+(z-b.z)*(next.z-b.z)>eps:s.preset!=='natural')continue
     }
     const d=Math.hypot(x-lerp(a.x,b.x,t),z-lerp(a.z,b.z,t)),j=index(x,z)
     if(d>radius+eps||d>distance[j]+eps)continue
     const right=cross(a,b,{x,z})>0
     const scale=widen?1+2*widen.at(start+span*t,right)/s.width:1
     const depth=riverDepth(s,(right?d:-d)/scale)
     if(!depth)continue
     const y=t===1&&k===line.length-1&&points[i+1].drop?points[i+1].level??level:level
     distance[j]=d
     owners[j]=id
     wet.set(j,{segment:i,level:y,bed:y-depth})
    }
   }
  }
 }
 const banks=traceBanks(area,segments,wet,pieces,owners,check)
 const bars=exposeBars(area,wet,pieces,owners,shapes,check)
 return {wet,banks,bars}
}
