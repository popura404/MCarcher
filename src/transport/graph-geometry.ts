import type {Point,Road} from '../../engine/model.ts'
import {projectOn,sampledPort} from '../../engine/graded-geometry.ts'
import {closed,level,position,ramp,same,tip,xyz} from './graph-access'

type Segment={
 road:Road,index:number,a:Point,b:Point,dx:number,dz:number,len:number,along:number,
 minX:number,minZ:number,maxX:number,maxZ:number
}
type Box=Pick<Segment,'minX'|'minZ'|'maxX'|'maxZ'>
type Index=Box&{left?:Index,right?:Index,items?:Segment[]}
export type Stop={road:Road,along:number,angles:number[],port?:string,crossing?:string}
export type Contact={p:Point,layer:number,stops:Stop[]}
export const distance=(a:Point,b:Point)=>Math.hypot(b.x-a.x,b.z-a.z)
const overlap=(a:Box,b:Box)=>a.minX<=b.maxX&&b.minX<=a.maxX&&a.minZ<=b.maxZ&&b.minZ<=a.maxZ
// Match both rasterisers at the actual integer cell. In particular,
// 11 * (45 / 66) rounds down whereas the painted (11 * 45) / 66 is 7.5.
function roadY(s:Segment,x:number,z:number){
 const {a,b,dx,dz,road}=s,sq=dx*dx+dz*dz
 const shift=!road.network&&road.width%2===0 ? .5 : 0
 const dot=(x-a.x)*dx+(z-a.z)*dz-shift*(Math.abs(dx)>=Math.abs(dz)?dz:dx)
 return a.y+Math.round((b.y-a.y)*Math.max(0,Math.min(sq,dot))/sq)
}

// Sparse bounding boxes, independent of world extent. A world-spanning
// straight segment costs exactly as much space as a one-block stub.
function tree(items:Segment[]):Index{
 let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity
 for(const s of items){
  minX=Math.min(minX,s.minX);minZ=Math.min(minZ,s.minZ)
  maxX=Math.max(maxX,s.maxX);maxZ=Math.max(maxZ,s.maxZ)
 }
 const b={minX,minZ,maxX,maxZ}
 if(items.length<=8)return {...b,items}
 const x=maxX-minX>=maxZ-minZ,m=items.length>>1
 items.sort((a,b)=>x?a.minX+a.maxX-b.minX-b.maxX:a.minZ+a.maxZ-b.minZ-b.maxZ)
 return {...b,left:tree(items.slice(0,m)),right:tree(items.slice(m))}
}
function pairs(root:Index,fn:(a:Segment,b:Segment)=>void){
 let tests=0
 function visit(u:Index,v:Index){
  if(!overlap(u,v))return
  if(u.items&&v.items){
   for(const a of u.items)for(const b of v.items){
    if(u===v&&u.items.indexOf(a)>=u.items.indexOf(b)||!overlap(a,b))continue
    if(++tests>2_000_000)throw Error('重叠路段过多，请缩小路网复核范围')
    if(a.road===b.road){
     const d=Math.abs(a.index-b.index)
     if(d<2||d===a.road.points.length-2&&closed(a.road))continue
    }
    fn(a,b)
   }
  }else if(u===v){
   visit(u.left!,u.left!);visit(u.right!,u.right!);visit(u.left!,u.right!)
  }else if(u.items){visit(u,v.left!);visit(u,v.right!)}
  else{visit(u.left!,v);visit(u.right!,v)}
 }
 visit(root,root)
}

export function contacts(roads:readonly Road[]){
 const points=new Map<string,Contact>(),segments:Segment[]=[],lengths=new Map<Road,number>()
 const crossings=new Map<Road,Segment[]>()
 function add(s:Segment,p:Point,t:number,layer=level(s.road,p)){
  const k=position(p)+'@'+layer,road=s.road,along=s.along+t*s.len
  let at=points.get(k)
  if(!at){at={p:xyz(p),layer,stops:[]};points.set(k,at)}
  let stop=at.stops.find(n=>n.road===road&&Math.abs(n.along-along)<1e-7)
  if(!stop){
   const port=road.network?.ports.find(q=>same(p,q))
   stop={road,along,angles:[],...(port?{port:port.id}:{})}
   at.stops.push(stop)
  }
  if(t>1e-8)stop.angles.push(Math.atan2(-s.dz,-s.dx))
  if(t<1-1e-8)stop.angles.push(Math.atan2(s.dz,s.dx))
  return stop
 }
 for(const road of roads){
  let along=0
  for(let i=1;i<road.points.length;i++){
   const a=road.points[i-1],b=road.points[i],len=distance(a,b)
   if(!len)throw Error('同一 XZ 不能垂直变层，请补充匝道长度')
   const s={road,index:i,a,b,along,len,dx:b.x-a.x,dz:b.z-a.z,
    minX:Math.min(a.x,b.x),minZ:Math.min(a.z,b.z),maxX:Math.max(a.x,b.x),maxZ:Math.max(a.z,b.z)}
   segments.push(s);along+=len
   if(i===1)add(s,a,0)
   if(i===road.points.length-1)add(s,b,1)
  }
  lengths.set(road,along)
  if(road.network?.crossings.length)crossings.set(road,segments.slice(1-road.points.length))
 }

 type EndJoin={link:Segment,other:Segment,t:number,u:number,p:Point,layer:number}
 const rampEnds=new Map<string,EndJoin[]>()
 function recordEnd(link:Segment,other:Segment,t:number,u:number,p:Point){
  const r=link.road
  if(!ramp(r)||!tip(r,p)||r.points[0].y===r.points.at(-1)!.y||level(r,p)!==r.network!.layer)return
  const key=position(p)+'@'+level(r,p),choices=rampEnds.get(key)??[]
  choices.push({link,other,t,u,p,layer:level(other.road,p)})
  rampEnds.set(key,choices)
 }
 function join(a:Segment,b:Segment,t:number,u:number,p:Point){
  if(p.y!==roadY(b,p.x,p.z))return
  // A connector can finish on another deck by assigning that layer to
  // its terminal port. Equal XYZ alone cannot override an explicit layer.
  const layer=level(a.road,p)
  if(layer!==level(b.road,p)){
   recordEnd(a,b,t,u,p);recordEnd(b,a,u,t,p)
   return
  }
  add(a,p,t,layer);add(b,p,u,layer)
 }
 const spatial=tree(segments)
 pairs(spatial,(a,b)=>{
  const dx=b.a.x-a.a.x,dz=b.a.z-a.a.z,det=a.dx*b.dz-a.dz*b.dx
  if(det){
   const numerator=dx*b.dz-dz*b.dx,t=numerator/det,u=(dx*a.dz-dz*a.dx)/det
   if(t>=0&&t<=1&&u>=0&&u<=1){
    const x=a.a.x+Math.round(numerator*a.dx/det),z=a.a.z+Math.round(numerator*a.dz/det)
    join(a,b,t,u,{x,y:roadY(a,x,z),z})
    return
   }
  }
  // Endpoints explicitly snapped to an integer sample on a diagonal may
  // miss the mathematical centre line by part of a cell.
  function snap(s:Segment,o:Segment){
   for(const v of [0,1]){
    if(v===0&&s.index>1||v===1&&s.index<s.road.points.length-1)continue
    const p=v?s.b:s.a,t=sampledPort(o.a,o.b,p)
    if(t!==undefined)join(s,o,v,t,p)
   }
  }
  snap(a,b);snap(b,a)
 })
 // A sloping ramp with default port layers may meet a single unambiguous
 // receiving deck. Never choose between coincident decks or override a
 // declared destination layer. The stored port itself remains immutable.
 for(const [key,choices] of rampEnds){
  const original=points.get(key)
  if(original?.stops.length!==1||new Set(choices.map(c=>c.layer)).size!==1)continue
  points.delete(key)
  for(const {link,other,t,u,p,layer} of choices){
   add(link,p,t,layer);add(other,p,u,layer)
  }
 }
 // An explicit crossing is a pedestrian waypoint even when there is no
 // second road intersecting the centreline there.
 function locate(index:Index,road:Road,p:Point){
  if(p.x<index.minX||p.x>index.maxX||p.z<index.minZ||p.z>index.maxZ)return
  if(index.items){
   for(const s of index.items)if(s.road===road){
    const t=sampledPort(s.a,s.b,p)
    if(t!==undefined)add(s,p,t)
   }
  }else{locate(index.left!,road,p);locate(index.right!,road,p)}
 }
 for(const road of roads){
  for(const p of road.network?.ports??[]){
   if(!same(p,road.points[0])&&!same(p,road.points.at(-1)!))locate(spatial,road,p)
  }
  for(const p of road.network?.crossings??[]){
   // A crossing may have been picked on the outer curb. The painted
   // stripes and pedestrian graph must use its projected chainage.
   const find=(q:Point)=>points.get(position(q)+'@'+level(road,q))?.stops.find(s=>s.road===road)
   let stop=find(p)
   if(!stop){locate(spatial,road,p);stop=find(p)}
   if(!stop){
    const along=projectOn(road,p),parts=crossings.get(road)!
    const seg=parts.find(s=>along<=s.along+s.len)??parts.at(-1)!
    const t=Math.min(1,Math.max(0,(along-seg.along)/seg.len))
    const x=seg.a.x+Math.round(seg.dx*t),z=seg.a.z+Math.round(seg.dz*t)
    const q={x,y:roadY(seg,x,z),z}
    stop=find(q)??add(seg,q,t)
   }
   stop.crossing??=p.id
  }
 }
 return {points:[...points.values()],lengths}
}
