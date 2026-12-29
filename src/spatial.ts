import {BUILD_LIMIT,limitInt,objectBounds,quarter,roadRadius} from '../engine/model.ts'
import {buildingGeometry} from '../engine/building-geometry.ts'
import type {Item,Point} from './model'

type Box={minX:number,maxX:number,minZ:number,maxZ:number}
type Road=Extract<Item,{kind:'road'}>
type Terrain=Extract<Item,{kind:'terrain'}>
type Prefab=Extract<Item,{kind:'prefab'}>

// Projects are immutable snapshots with unique IDs. Almost every edit changes
// a single slot. Keep the untouched prefix and suffix out of both diff maps.
function difference(prev:Item[],items:Item[]){
 let start=0,end=prev.length,last=items.length
 while(start<end&&start<last&&prev[start]===items[start])start++
 while(start<end&&start<last&&prev[end-1]===items[last-1]){end--;last--}
 return {start,end,last}
}
function moveTail<T>(list:T[],end:number,size:number){
 const old=list.length
 if(size===old)return
 if(size>old)list.length=size
 list.copyWithin(end+size-old,end,old)
 list.length=size
}

// Numeric coordinates are never packed into a bit field. A normal viewport
// probes a few cells. For a continental overview, seek only occupied keys.
class Axis<T> {
 readonly cells=new Map<number,T>()
 private sorted?:number[]
 put(k:number,val:T){this.cells.set(k,val);this.sorted=undefined}
 remove(k:number){this.cells.delete(k);this.sorted=undefined}
 range(lo:number,hi:number,visit:(v:T)=>void){
  if(hi-lo<32&&Number.isSafeInteger(lo)&&Number.isSafeInteger(hi)){
   for(let k=lo;k<=hi;k++){
    const v=this.cells.get(k)
    if(v!==undefined)visit(v)
   }
   return
  }
  const keys=this.sorted??=[...this.cells.keys()].sort((a,b)=>a-b)
  let l=0,r=keys.length
  while(l<r){
   const m=Math.floor((l+r)/2)
   if(keys[m]<lo)l=m+1
   else r=m
  }
  for(;l<keys.length&&keys[l]<=hi;l++)visit(this.cells.get(keys[l])!)
 }
}

type Entry={item:Item,order:number,seen:number,parts:Part[]}
type Edge={x:number,z:number,dx:number,dz:number,pad:number}
type Part=Box&{owner:Entry,grid:Grid,x:number,z:number,edge?:Edge}

// Thousands of long parallel roads can share one huge AABB bucket even
// though only a single road crosses the tile. Index the intercept b=v-m*u
// of their center lines, with the larger axis as u so |m| never exceeds 1.
// The range of b over a query rectangle and a group of slopes is bounded
// by the four products of their endpoints. Exact strip rejection follows.
class Band {
 private lo=1
 private hi=-1
 private pad=0
 private bins=new Axis<Part[]>()
 constructor(readonly alongX:boolean){}
 add(part:Part,m:number,e:Edge){
  this.lo=Math.min(this.lo,m);this.hi=Math.max(this.hi,m)
  this.pad=Math.max(this.pad,e.pad)
  const b=this.alongX?e.z-m*e.x:e.x-m*e.z
  const k=Math.floor(b/32),bin=this.bins.cells.get(k)
  if(bin)bin.push(part)
  else this.bins.put(k,[part])
 }
 visit(q:Box,check:(p:Part)=>void){
  const a=this.alongX?q.minX:q.minZ,b=this.alongX?q.maxX:q.maxZ
  const c=this.alongX?q.minZ:q.minX,d=this.alongX?q.maxZ:q.maxX
  const low=c-Math.max(a*this.lo,b*this.lo,a*this.hi,b*this.hi)-this.pad
  const high=d-Math.min(a*this.lo,b*this.lo,a*this.hi,b*this.hi)+this.pad
  this.bins.range(Math.floor(low/32),Math.floor(high/32),bin=>bin.forEach(check))
 }
}
class Bucket extends Set<Part>{
 bands?:{lines:Band[],rest:Part[]}
 private build(){
  const groups=new Map<number,Band>(),rest:Part[]=[]
  for(const part of this){
   const e=part.edge
   if(!e){rest.push(part);continue}
   const alongX=Math.abs(e.dx)>=Math.abs(e.dz),m=alongX?e.dz/e.dx:e.dx/e.dz
   const key=(alongX?0:32)+Math.floor(m*8)
   let band=groups.get(key)
   if(!band)groups.set(key,band=new Band(alongX))
   band.add(part,m,e)
  }
  return {lines:[...groups.values()],rest}
 }
 visit(q:Box,check:(p:Part)=>void){
  if(this.size<48||!Number.isFinite(q.minX+q.minZ+q.maxX+q.maxZ))return this.forEach(check)
  const {lines,rest}=this.bands??=this.build()
  for(const band of lines)band.visit(q,check)
  rest.forEach(check)
 }
}

// Each footprint lives in ONE bucket, chosen by its minimum corner. Cell
// width and depth are independent powers of two, both at least as large as
// the indexed span. One extra bucket toward -X/-Z therefore covers overlaps.
const scale=(span:number)=>span<=32?32:2**Math.ceil(Math.log2(span))
class Grid {
 readonly columns=new Axis<Axis<Bucket>>()
 constructor(readonly width:number,readonly depth:number){}
 add(p:Part){
  let column=this.columns.cells.get(p.x)
  if(!column)this.columns.put(p.x,column=new Axis())
  let bucket=column.cells.get(p.z)
  if(!bucket)column.put(p.z,bucket=new Bucket())
  bucket.bands=undefined
  bucket.add(p)
 }
 remove(p:Part){
  const column=this.columns.cells.get(p.x)!,bucket=column.cells.get(p.z)!
  bucket.bands=undefined
  bucket.delete(p)
  if(!bucket.size)column.remove(p.z)
  if(!column.cells.size)this.columns.remove(p.x)
 }
 visit(box:Box,check:(p:Part)=>void){
  const {minX,maxX,minZ,maxZ}=box
  const low=Math.floor(minZ/this.depth)-1,high=Math.floor(maxZ/this.depth)
  this.columns.range(Math.floor(minX/this.width)-1,Math.floor(maxX/this.width),column=>{
   column.range(low,high,bucket=>bucket.visit(box,check))
  })
 }
}

// Separating axis perpendicular to a long road. The AABB check handles the
// other two axes. pad includes half-block even widths and rounded lamp posts.
function misses(e:Edge,b:Box){
 const distance=Math.abs((b.minX+b.maxX-2*e.x)*e.dz-(b.minZ+b.maxZ-2*e.z)*e.dx)
 const span=(b.maxX-b.minX+e.pad)*Math.abs(e.dz)+(b.maxZ-b.minZ+e.pad)*Math.abs(e.dx)
 return distance>span
}

/** Inclusive X/Z broad phase. Roads may have multiple local candidates but
 * are returned once in project order. Hidden/locked items remain selectable
 * by the caller. Replace changed objects, point arrays and templates by value. */
export class SceneIndex {
 private grids=new Map<string,Grid>()
 private entries:Entry[]=[]
 private items:Item[]=[]
 private serial=0
 constructor(items:Item[]=[]){this.replace(items)}

 private add(owner:Entry,minX:number,maxX:number,minZ:number,maxZ:number,edge?:Edge){
  const w=scale(maxX-minX),d=scale(maxZ-minZ),key=w+','+d
  let grid=this.grids.get(key)
  if(!grid)this.grids.set(key,grid=new Grid(w,d))
  const p={minX,maxX,minZ,maxZ,owner,grid,x:Math.floor(minX/w),z:Math.floor(minZ/d),edge}
  grid.add(p)
  owner.parts.push(p)
 }

 private insert(e:Entry){
  const o=e.item
  if(o.kind!=='road'){
   // The index also serves overview coordinates outside the playable range.
   const x=Math.round(o.x),z=Math.round(o.z)
   if(o.kind==='building'){
    if(o.entranceDesign){
     const a=objectBounds(o)
     this.add(e,a.minX,a.maxX,a.minZ,a.maxZ)
     return
    }
    const {width,depth}=buildingGeometry({width:limitInt(o.width,11,BUILD_LIMIT,31),
      depth:limitInt(o.depth,11,BUILD_LIMIT,21),rotation:o.rotation})
    this.add(e,x,x+width-1,z,z+depth-1)
   }else{
    const {width:w,depth:d}=o.kind==='prefab'?o.template:o
    const swap=o.kind==='prefab'&&quarter(o.rotation)%2===1
    this.add(e,x,x+(swap?d:w)-1,z,z+(swap?w:d)-1)
   }
   return
  }
  const path=o.points
  if(!path.length)return
  const r=roadRadius(o),neg=Math.ceil(r)-1,pos=Math.floor(r)
  // Group nearby control points. Isolate long edges without enumerating
  // their traversed cells, no matter how far apart the endpoints are.
  let i=0
  do{
   const start=i,x=Math.round(path[i].x),z=Math.round(path[i].z)
   let x0=x,x1=x,z0=z,z1=z
   let edge:Edge|undefined
   while(i+1<path.length&&i-start<32){
    const u=Math.round(path[i+1].x),v=Math.round(path[i+1].z)
    const wide=u<x1-256||u>x0+256||v<z1-256||v>z0+256
    if(wide&&i>start)break
    i++
    x0=Math.min(x0,u);x1=Math.max(x1,u);z0=Math.min(z0,v);z1=Math.max(z1,v)
    if(wide){
     edge={x,z,dx:u-x,dz:v-z,pad:2*(r+1)}
     break
    }
   }
   this.add(e,x0-neg,x1+pos,z0-neg,z1+pos,edge)
  }while(i+1<path.length)
 }

 private remove(e:Entry){
  for(const part of e.parts){
   const g=part.grid
   g.remove(part)
   if(!g.columns.cells.size)this.grids.delete(g.width+','+g.depth)
  }
 }

 replace(items:Item[]):void{
  if(items===this.items)return
  const {start,end,last}=difference(this.items,items)
  const old=new Map<string,Entry>()
  for(let i=start;i<end;i++)old.set(this.entries[i].item.id,this.entries[i])
  moveTail(this.entries,end,items.length)
  if(last!==end)for(let i=last;i<items.length;i++)this.entries[i].order=i
  for(let i=start;i<last;i++){
   const item=items[i],entry=old.get(item.id)
   if(entry){
    old.delete(item.id)
    const o=entry.item
    if(o===item||(o.kind==='road'&&item.kind==='road'&&o.points===item.points&&roadRadius(o)===roadRadius(item))){
     entry.order=i;entry.item=item;this.entries[i]=entry
     continue
    }
    this.remove(entry)
   }
   const fresh:Entry={item,order:i,seen:0,parts:[]}
   this.insert(fresh)
   this.entries[i]=fresh
  }
  old.forEach(e=>this.remove(e))
  this.items=items
 }

 query(box:Box):Item[]{
  if(!(box.minX<=box.maxX&&box.minZ<=box.maxZ))return []
  const serial=++this.serial,hits:Entry[]=[]
  const check=(p:Part)=>{
   const e=p.owner
   if(e.seen===serial||p.maxX<box.minX||p.minX>box.maxX||p.maxZ<box.minZ||p.minZ>box.maxZ)return
   if(p.edge&&misses(p.edge,box))return
   e.seen=serial
   hits.push(e)
  }
  for(const grid of this.grids.values())grid.visit(box,check)
  hits.sort((a,b)=>a.order-b.order)
  return hits.map(e=>e.item)
 }
}

// All patch references address the previous worker snapshot. No transferable
// buffer is detached, and the same patch may be posted to multiple workers.
type Head=Omit<Terrain,'heights'>|Omit<Prefab,'template'>|Omit<Road,'points'>
type PointEdit={shift:Point}|{start:number,end:number,put:Point[]}|{runs:[number,Point[]][]}
type Op=[number,number]|{put:Item}|{source:number,head:Head,edit?:PointEdit}
type Patch={reset:Item[]}|{start:number,end:number,size:number,ops:Op[]}
const same=(a:Point,b:Point)=>a===b||a.x===b.x&&a.y===b.y&&a.z===b.z
function pointDelta(prev:Point[],points:Point[]):PointEdit|undefined{
 if(prev===points)return
 let start=0,end=prev.length,last=points.length
 while(start<end&&start<last&&same(prev[start],points[start]))start++
 if(start===end&&start===last)return
 if(!start&&end===last){
  const x=points[0].x-prev[0].x,y=points[0].y-prev[0].y,z=points[0].z-prev[0].z
  let i=1
  for(;i<end;i++){
   const a=prev[i],b=points[i]
   if(a.x+x!==b.x||a.y+y!==b.y||a.z+z!==b.z)break
  }
  if(i===end)return {shift:{x,y,z}}
 }
 while(end>start&&last>start&&same(prev[end-1],points[last-1])){end--;last--}
 // Multi-selection edits may touch opposite ends of a very long road. Fold
 // tiny gaps into one run but leave untouched stretches on the worker.
 if(end===last&&end-start>8){
  const runs:[number,Point[]][]=[]
  let first=start,changed=start
  for(let i=start+1;i<end;i++){
   if(same(prev[i],points[i]))continue
   if(i>changed+4){
    runs.push([first,points.slice(first,changed+1)])
    first=i
   }
   changed=i
  }
  if(runs.length){
   runs.push([first,points.slice(first,end)])
   return {runs}
  }
 }
 return {start,end,put:points.slice(start,last)}
}

/** Snapshot for the first message, then copy ranges and changed records only.
 * Point edits transmit the replacement span, whole-road moves just a vector. */
export function sceneDelta(prev:Item[]|undefined,items:Item[]):Patch{
 if(!prev)return {reset:items}
 const size=items.length,ops:Op[]=[]
 if(prev===items)return {start:0,end:0,size,ops}
 const {start,end,last}=difference(prev,items)
 let ids:Map<string,number>|undefined,assets:Map<object,number>|undefined
 const paths:number[]=[]
 function lookup(id:string){
  if(!ids){
   ids=new Map()
   for(let i=start;i<end;i++)ids.set(prev![i].id,i)
  }
  return ids.get(id)
 }
 function asset(data:object){
  if(!assets){
   assets=new Map()
   prev!.forEach((o,i)=>{
    if(o.kind==='terrain')assets!.set(o.heights,i)
    if(o.kind==='prefab')assets!.set(o.template,i)
    if(o.kind==='road'){
     assets!.set(o.points,i)
     if(o.points.length>=128)paths.push(i)
    }
   })
  }
  return assets.get(data)
 }
 // Copy and split assign a new ID. Endpoints cheaply locate a likely source
 // path, then pointDelta still verifies every reused coordinate.
 function pathSource(points:Point[]){
  const exact=asset(points)
  if(exact!==undefined||points.length<128)return exact
  const first=points[0],last=points[points.length-1]
  for(const i of paths){
   const ps=(prev![i] as Road).points,a=ps[0],b=ps[ps.length-1]
   if(ps.length===points.length){
    if(b.x-a.x===last.x-first.x&&b.z-a.z===last.z-first.z&&b.y-a.y===last.y-first.y)return i
   }else if(ps.length>points.length&&b===last&&ps[ps.length-points.length]===first)return i
  }
 }
 for(let i=start;i<last;i++){
  const item=items[i],source=prev[i]?.id===item.id?i:lookup(item.id)
  const old=source===undefined?undefined:prev[source]
  if(old===item){
   const tail=ops.at(-1)
   if(Array.isArray(tail)&&tail[1]===source)tail[1]++
   else ops.push([source!,source!+1])
   continue
  }
  if(item.kind==='terrain'){
   const {heights,...head}=item
   const j=old?.kind==='terrain'&&old.heights===heights?source:asset(heights)
   if(j!==undefined){ops.push({source:j,head});continue}
  }else if(item.kind==='prefab'){
   const {template,...head}=item
   const j=old?.kind==='prefab'&&old.template===template?source:asset(template)
   if(j!==undefined){ops.push({source:j,head});continue}
  }else if(item.kind==='road'){
   const {points,...head}=item
   const j=old?.kind==='road'?source:pathSource(points)
   if(j!==undefined){
    ops.push({source:j,head,edit:pointDelta((prev[j] as Road).points,points)})
    continue
   }
  }
  ops.push({put:item})
 }
 return {start,end,size,ops}
}

function applyPoints(prev:Point[],edit?:PointEdit){
 if(!edit)return prev
 if('shift' in edit){
  const {x,y,z}=edit.shift
  return prev.map(p=>({x:p.x+x,y:p.y+y,z:p.z+z}))
 }
 if('runs' in edit){
  const points=prev.slice()
  for(const [start,put] of edit.runs)for(let j=0;j<put.length;j++)points[start+j]=put[j]
  return points
 }
 return prev.slice(0,edit.start).concat(edit.put,prev.slice(edit.end))
}

export function applyDelta(prev:Item[],patch:ReturnType<typeof sceneDelta>):Item[]{
 if('reset' in patch)return patch.reset
 const {start,end,size,ops}=patch
 if(start===end&&!ops.length)return prev
 const result=prev.slice()
 moveTail(result,end,size)
 let i=start
 for(const op of ops){
  if(Array.isArray(op)){
   for(let j=op[0];j<op[1];j++)result[i++]=prev[j]
  }else if('put' in op)result[i++]=op.put
  else{
   const {head,source,edit}=op,old=prev[source]
   if(head.kind==='terrain'&&old.kind==='terrain')result[i++]={...head,heights:old.heights}
   else if(head.kind==='prefab'&&old.kind==='prefab')result[i++]={...head,template:old.template}
   else if(head.kind==='road'&&old.kind==='road')result[i++]={...head,points:applyPoints(old.points,edit)}
   else throw Error('场景增量与渲染快照不匹配')
  }
 }
 return result
}
