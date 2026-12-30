import {AIR,roadPath,roadRadius,type Clip,type Emit,type Point,type Road} from './model.ts'
import {projectOn,samePoint} from './graded-geometry.ts'
import type {Band,BandKind,GradedCell,RoadSpan,RoadWork} from './road-types.ts'
import {canonicalState} from './states.ts'

const EPS=1e-7
const drive=(k:BandKind)=>k==='lane'||k==='shared'
const key=(x:number,z:number)=>x*67108864+z
type Part=Band&{state:string,offset:number}
type Profile={parts:Part[],width:number,span?:RoadSpan}
type Paint={
 road:Road,base:Profile,profiles:Profile[],length:number,pad:number,
 stripe:string,crossings:{along:number,width:number,y:number}[],closed:boolean
}
type Segment={
 p:Paint,a:Point,dx:number,dy:number,dz:number,len:number,arc:number,nx:number,nz:number,
 end?:'circle'|'tee',terminal?:number,turnIn:boolean,turnOut:boolean
}
type Hit=GradedCell&{sq:number,seg:Segment,mark:boolean,bulb:boolean,drain?:true}
type Stack={x:number,z:number,hits:Hit[],works?:{road:Road,w:RoadWork}[]}
type Legacy=(roads:readonly Road[],emit:Emit,clip:Clip)=>void
type Box={x0:number,x1:number,z0:number,z1:number}
const material=(kind:BandKind,road:Road,span?:RoadSpan)=>{
 switch(kind){
  case 'cycle':return 'minecraft:red_terracotta'
  case 'median':return 'minecraft:light_gray_concrete'
  case 'green':return 'minecraft:moss_block'
  case 'shoulder':return 'minecraft:gray_concrete'
  case 'sidewalk':return road.sidewalkMaterial
  default:return span?.material??road.material
 }
}
function paint(road:Road):Paint{
 const network=road.network
 if(network&&(road.sidewalkProfile!==undefined||road.sidewalkDetail!==undefined))throw Error('分级道路请用横断面设置人行道')
 const legacy:Band[]=[{kind:'lane',width:road.width}]
 if(road.sidewalk){
  legacy.unshift({kind:'sidewalk',width:road.sidewalk})
  legacy.push({kind:'sidewalk',width:road.sidewalk})
 }
 function profile(span?:RoadSpan):Profile{
  let width=0
  const parts=(span?.section??network?.section??legacy).map(b=>{
   const offset=width
   width+=b.width
   return {...b,offset,state:canonicalState(b.material??material(b.kind,road,span))}
  })
  return {parts,width,span}
 }
 const path=roadPath(road.points)
 if(path.vertical||!path.length)throw Error('道路必须具有水平长度')
 const base=profile(),profiles=network?.spans.map(profile)??[]
 const width=Math.max(base.width,...profiles.map(p=>p.width))
 const crossings=(network?.crossings??[]).map(q=>({along:projectOn(road,q),width:q.width??3,y:q.y}))
 const pad=network?Math.max(1,width/2):roadRadius(road)+1
 return {road,base,profiles,pad,length:path.length,crossings,stripe:canonicalState(road.markingMaterial),
  closed:samePoint(road.points[0],road.points.at(-1)!)}
}
function at(p:Paint,s:number){
 let lo=0,hi=p.profiles.length
 while(lo<hi){
  const mid=lo+hi>>1
  if(p.profiles[mid].span!.from<=s+EPS)lo=mid+1
  else hi=mid
 }
 if(!lo)return p.base
 const q=p.profiles[lo-1],to=q.span!.to
 return s<to-EPS||s>=p.length-EPS&&to>=p.length-EPS?q:p.base
}
function segments(p:Paint,out:Segment[]){
 const {points,network}=p.road
 let arc=0
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,dy=b.y-a.y,len=Math.hypot(dx,dz)
  if(!len)continue
  const bend=(from:Point,to:Point|undefined)=>!!to&&(to.x-from.x)*dz!==(to.z-from.z)*dx
  const turnIn=bend(a,i>1?points[i-2]:p.closed?points.at(-2):undefined)
  const turnOut=bend(b,points[i+1]??(p.closed?points[1]:undefined))
  const seg={p,a,dx,dy,dz,len,arc,nx:-dz/len,nz:dx/len,turnIn,turnOut}
  out.push(seg)
  if(!p.closed&&network){
   for(const side of [0,1]){
    if(side?i!==points.length-1:i!==1)continue
    const q=side?b:a,end=network.ports.find(port=>samePoint(port,q))?.end
    if(end==='circle'||end==='tee')out.push({...seg,a:q,end,terminal:side?p.length:0})
   }
  }
  arc+=len
 }
}
function intersects(s:Segment,b:Box){
 const {a,dx,dz}=s,r=s.end?s.p.pad*2:s.p.pad
 const x=a.x+(s.end?0:dx),z=a.z+(s.end?0:dz)
 if(b.x0>Math.max(x,a.x)+r||b.x1<Math.min(x,a.x)-r||
    b.z0>Math.max(z,a.z)+r||b.z1<Math.min(z,a.z)-r)return false
 if(s.end)return true
 const d=Math.abs((b.x0+b.x1-2*a.x)*s.nx+(b.z0+b.z1-2*a.z)*s.nz)
 return d<=(b.x1-b.x0)*Math.abs(s.nx)+(b.z1-b.z0)*Math.abs(s.nz)+2*r+EPS
}

function stack(table:Map<number,Stack>,x:number,z:number){
 const k=key(x,z)
 let cell=table.get(k)
 if(!cell){cell={x,z,hits:[]};table.set(k,cell)}
 return cell
}
function sliceIndex(dx:number,dz:number,lateral:number,width:number){
 const q=lateral+width/2
 const canonical=Math.abs(dx)>=Math.abs(dz)?dx>=0:dz<0
 return canonical?Math.ceil(q-EPS)-1:Math.floor(q+EPS)
}
function put(table:Map<number,Stack>,s:Segment,x:number,z:number){
 const {p,a,dx,dz,dy,len,nx,nz,end}=s,{road}=p
 const ax=x-a.x,az=z-a.z
 const dot=ax*dx+az*dz,proj=dot/(dx*dx+dz*dz)
 const t=Math.max(0,Math.min(1,proj))
 const along=s.terminal??s.arc+t*len
 const {parts,width,span}=at(p,along)
 const y=end?a.y:a.y+Math.round(dy*Math.max(0,Math.min(dx*dx+dz*dz,dot))/(dx*dx+dz*dz))
 const normal=ax*nx+az*nz
 const sq=end?ax*ax+az*az:(ax-t*dx)**2+(az-t*dz)**2
 let lateral=normal
 let index=0,band=0
 if(end){
  const d=Math.sqrt(sq)
  if(d>width+EPS||end==='tee'&&Math.abs(dot/len)>width/2+EPS)return
  // The turning apron extends to the end of the carriageway. Preserve
  // an outer pedestrian rim instead of painting sidewalks through it.
  const rim=Math.min(width/3,parts[0].kind==='sidewalk'?parts[0].width:0)
  const border=end==='tee'?Math.min(width-d,width/2-Math.abs(dot/len)):width-d
  if(border<rim)band=normal<0?0:parts.length-1
  else band=Math.max(0,parts.findIndex(q=>drive(q.kind)||q.kind==='path'))
 }else{
  // The nearest endpoint supplies a round cap. Use the radial distance
  // there to avoid extruding the median across the entire outside bend.
  if(proj<0||proj>1){
   if(width>1&&sq>=width*width/4-EPS)return
   lateral=(normal<0?-1:1)*Math.sqrt(sq)
  }
  index=sliceIndex(dx,dz,lateral,width)
  if(width===1&&sq<=(Math.abs(nx)+Math.abs(nz))**2/4+EPS)index=0
  if(index<0||index>=width)return
  while(band+1<parts.length&&parts[band+1].offset<=index)band++
  // A one-cell curb may touch its neighbour only diagonally. Include the
  // inner corner when the lattice cuts across it. The axial width of
  // each carriageway and each one-cell curb stays unchanged.
  const side=normal<0?0:parts.length-1
  if(parts[side].kind==='sidewalk'&&parts[side].width===1&&
     parts[band].kind==='lane'&&parts[band].width>=4){
   const reach=proj<0||proj>1?Math.SQRT2:Math.abs(nx)+Math.abs(nz)
   if(Math.abs(lateral)>width/2-reach+EPS)band=side
  }
 }
 const hits=stack(table,x,z).hits
 // A snapped curve can cover a corner from several constituent segments.
 // Select nearest projection once, retaining separate decks at a true
 // self-crossing. The chainage tie-break is independent of tile order.
 let exclude=-1
 for(let i=0;i<hits.length;i++){
  const h=hits[i]
  if(h.seg.p!==p)continue
  const ds=Math.abs(h.along-along)
  if(h.y!==y&&Math.min(ds,p.closed?p.length-ds:Infinity)>p.pad*2+1)continue
  if(h.bulb!==!!end){
   // Never draw the rim of the turnaround across the incoming lanes.
   const lane=drive(parts[band].kind),previous=drive(h.kind)
   if(previous!==lane?previous:h.bulb)return
  }else if(sq>h.sq+EPS||Math.abs(sq-h.sq)<EPS&&along>=h.along)return
  exclude=i;break
 }
 const part=parts[band],kind=part.kind
 const crossing=!end&&p.crossings.some(c=>{
  const d=Math.abs(c.along-along)
  const delta=p.closed&&d>p.length/2?Math.sign(c.along-along)*(p.length-d):along-c.along
  return Math.abs(y-c.y)<=1&&delta>=-c.width/2-EPS&&delta<c.width/2-EPS
 })
 const offset=index-part.offset
 const cap=!p.closed&&(proj<0&&s.arc===0||proj>1&&s.arc+len>=p.length-EPS)
 const mark=!end&&!cap&&road.markings&&kind==='lane'&&part.width>=3&&
  offset===Math.floor((part.width-1)/2)&&Math.floor(along+EPS)%6<3
 const direction=road.network?.direction==='reverse'||road.network?.direction==='forward'?road.network.direction:part.direction??'both'
 const cell:Hit={x,y,z,roadId:road.id,kind,along,lateral,layer:road.network?.layer??0,structure:span?.kind??'ground',
  state:part.state,clearance:span?.clearance??road.clearance??0,edge:!end&&(index===0||index===width-1),
  crossing,junction:false,lamp:false,direction,band,width,sq,seg:s,mark,bulb:!!end}
 if(exclude>=0)hits[exclude]=cell
 else hits.push(cell)
}
function raster(table:Map<number,Stack>,s:Segment,b:Box){
 const {a,dx,dz}=s,pad=s.p.pad*(s.end?2:1)
 const major=Math.abs(dx)>=Math.abs(dz)
 const u=major?a.x:a.z,v=major?a.z:a.x
 const du=s.end?0:major?dx:dz,dv=s.end?0:major?dz:dx,slope=du?dv/du:0
 const lo=Math.max(major?b.x0:b.z0,Math.ceil(Math.min(u,u+du)-pad))
 const hi=Math.min(major?b.x1:b.z1,Math.floor(Math.max(u,u+du)+pad))
 const span=pad*Math.hypot(1,slope)+EPS
 for(let i=lo;i<=hi;i++){
  const mid=v+(i-u)*slope
  const left=Math.max(major?b.z0:b.x0,Math.ceil(mid-span))
  const right=Math.min(major?b.z1:b.x1,Math.floor(mid+span))
  for(let j=left;j<=right;j++)put(table,s,major?i:j,major?j:i)
 }
}

function lamps(table:Map<number,Stack>,s:Segment,b:Box){
 const {a,p,dx,dz,nx,nz,len,arc}=s,{road}=p
 if(!road.lamps||s.end)return
 const center=((b.x0+b.x1-2*a.x)*dx+(b.z0+b.z1-2*a.z)*dz)/(2*len)
 const extent=((b.x1-b.x0)*Math.abs(dx)+(b.z1-b.z0)*Math.abs(dz))/(2*len)+1.5
 // Preserve fractional progress through lamp intervals across changes of
 // spacing. Structure gaps and crossings suppress lamps without rephasing.
 let prev=0,phase=0
 function interval(stop:number,spacing:number,enabled=true){
  const first=Math.max(prev,arc,arc+center-extent),last=Math.min(stop,arc+len,arc+center+extent)
  if(enabled&&last>=first){
   const n=Math.ceil(phase+(first-prev)/spacing-.5-EPS)
   for(let i=n;;i++){
    const along=prev+(i+.5-phase)*spacing
    if(along>last+EPS||along>=stop-EPS)break
    if(along>=arc+len-EPS&&along<p.length-EPS)continue
    if(p.closed&&p.length-along<spacing/2-EPS)continue
    const t=(along-arc)/len,{width,parts}=at(p,along),offset=(width-1)/2
    for(const sign of width===1?[1]:[-1,1]){
     // Rounding both axes independently can move a post off a diagonal
     // curb. Choose the closest edge lattice point geometrically before
     // consulting the clipped table, so a tile boundary never moves a post.
     const u=a.x+t*dx+sign*nx*offset,v=a.z+t*dz+sign*nz*offset
     let x=0,z=0,score=Infinity
     for(let i=Math.ceil(u);i>=Math.floor(u);i--)for(let j=Math.ceil(v);j>=Math.floor(v);j--){
      const index=sliceIndex(dx,dz,(i-a.x)*nx+(j-a.z)*nz,width)
      const dist=(i-u)**2+(j-v)**2
      if(index!==(sign>0?width-1:0)||dist>=score-EPS)continue
      x=i;z=j;score=dist
     }
     if(!Number.isFinite(score))continue
     for(const h of table.get(key(x,z))?.hits??[]){
      if(h.seg.p!==p||h.bulb||h.structure!=='ground'||h.crossing||h.junction||!h.edge||
       h.kind==='lane'||Math.abs(h.along-along)>1.5)continue
      const curb=parts[sign<0?0:parts.length-1]
      // A post would sever the only walkable column. Flush lights also
      // keep a two-wide diagonal or short arc four-neighbour connected.
      if(h.kind==='shared'||h.kind==='path'||h.kind==='cycle'||
         curb.kind==='sidewalk'&&(curb.width===1||curb.width===2&&
         (dx&&dz||s.turnIn&&along-arc<width||s.turnOut&&arc+len-along<width))){
       h.insetLight=true;h.state=canonicalState(road.lampMaterial??'minecraft:sea_lantern')
      }else h.lamp=true
     }
    }
   }
  }
  phase+=(stop-prev)/spacing;prev=stop
 }
 const spacing=road.lampSpacing??12
 for(const q of p.profiles){
  const {from,to,kind,lampSpacing}=q.span!
  if(from>prev)interval(from,spacing)
  interval(to,lampSpacing??spacing,kind==='ground')
 }
 if(p.length>prev)interval(p.length,spacing)
}
function priority(h:Hit){
 if(drive(h.kind))return 4
 if(h.kind==='path'||h.kind==='sidewalk')return 3
 if(h.kind==='cycle')return 2
 return 1
}
function merge(hits:Hit[]){
 hits.sort((a,b)=>b.y-a.y||priority(b)-priority(a)||a.sq-b.sq||
  (a.roadId<b.roadId?-1:a.roadId>b.roadId?1:0))
 let count=0
 for(const h of hits){
  const old=count?hits[count-1]:undefined
  if(!old||h.y!==old.y){hits[count++]=h;continue}
  if(h.layer!==old.layer)continue
  old.junction=true
  old.lamp=false
  // Two divided arterials must not leave an isolated median in the
  // middle of the conflict area. Keep parallel strips and expressways.
  const a=old.seg,b=h.seg
  if(old.kind==='median'&&h.kind==='median'&&Math.abs(a.nx*b.nz-a.nz*b.nx)>EPS&&
     [a,b].every(s=>s.p.road.network?.vehicles&&s.p.road.network.grade!=='L1')){
   old.kind='lane';old.direction='both';old.state=canonicalState(a.p.road.material)
  }
  old.crossing||=h.crossing
  old.clearance=Math.max(old.clearance,h.clearance)
  const ids=old.roadIds??=[old.roadId]
  if(!ids.includes(h.roadId))ids.push(h.roadId)
 }
 hits.length=count
 for(let i=0;i<hits.length;i++){
  const h=hits[i],p=h.seg.p
  if(h.crossing){
   if(!['sidewalk','path'].includes(h.kind))h.state=Math.floor(h.lateral+h.width!/2+EPS)%2?p.stripe:canonicalState(p.road.material)
  }else if(h.mark&&!h.junction)h.state=p.stripe
 }
}
function segmentBounds(s:Segment){
 const {a,dx,dz}=s,r=s.end?s.p.pad*2:s.p.pad
 const x=a.x+(s.end?0:dx),z=a.z+(s.end?0:dz)
 return {x0:Math.floor(Math.min(a.x,x)-r),x1:Math.ceil(Math.max(a.x,x)+r),
  z0:Math.floor(Math.min(a.z,z)-r),z1:Math.ceil(Math.max(a.z,z)+r)}
}

/** Retain the old renderer's half-cell shifts, junction priorities, dashes,
 * no-sidewalk lamp bases and height ties even in a mixed-generation scene.
 * Treat only the resulting physical tops as contributors to new junctions. */
function collectLegacy(table:Map<number,Stack>,parts:Segment[],box:Box,legacy:Legacy){
 const byId=new Map<string,Segment[]>()
 for(const s of parts)if(!s.p.road.network){
  const id=s.p.road.id
  if(!byId.has(id))byId.set(id,[])
  byId.get(id)!.push(s)
 }
 if(!byId.size)return
 let previous:Hit|undefined,state=''
 const emit:Emit=(x,y,z,m)=>{
  state=m
  if(previous&&x===previous.x&&z===previous.z&&y===previous.y+1&&m!==AIR)previous.lamp=true
 }
 emit.roadSurface=({x,y,z,roadId,kind,drain})=>{
  const list=byId.get(roadId)!
  let sq=Infinity,along=0,lateral=0,seg=list[0]
  for(const s of list){
   const ax=x-s.a.x,az=z-s.a.z,t=Math.min(1,Math.max(0,(ax*s.dx+az*s.dz)/(s.len*s.len)))
   const d=(ax-s.dx*t)**2+(az-s.dz*t)**2+(y-s.a.y-s.dy*t)**2
   if(d>=sq)continue
   sq=d;along=s.arc+t*s.len;lateral=s.nx*ax+s.nz*az;seg=s
  }
  const p=seg.p,r=p.road,mark=kind==='lane'&&state===p.stripe
  previous={x,y,z,roadId,kind:kind==='lamp_base'?'shoulder':kind,along,lateral,layer:0,structure:'ground',
   ...(drain?{drain}:{}),
   state:mark?canonicalState(r.material):state,clearance:r.clearance??0,edge:kind!=='lane',crossing:false,
   junction:false,lamp:false,direction:'both',width:p.base.width,sq,seg,mark,bulb:false}
  stack(table,x,z).hits.push(previous)
 }
 legacy([...byId.values()].map(list=>list[0].p.road),emit,{minX:box.x0,maxX:box.x1,minZ:box.z0,maxZ:box.z1})
}
function visit(roads:readonly Road[],clip:Clip,works:boolean,legacy:Legacy,fn:(stack:Stack)=>void){
 let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity
 const include=(a:number,b:number,c:number,d:number)=>{
  x0=Math.min(x0,a);x1=Math.max(x1,b);z0=Math.min(z0,c);z1=Math.max(z1,d)
 }
 const all:Segment[]=[],jobs:{road:Road,w:RoadWork}[]=[]
 const bounds={x0:Math.ceil(clip.minX??-3e7),x1:Math.floor(clip.maxX??3e7),
  z0:Math.ceil(clip.minZ??-3e7),z1:Math.floor(clip.maxZ??3e7)}
 for(const road of roads){
  if(road.points.length<2)continue
  segments(paint(road),all)
  if(works)for(const w of road.network?.works??[]){
   if(w.x<bounds.x0||w.x>bounds.x1||w.z<bounds.z0||w.z>bounds.z1)continue
   jobs.push({road,w});include(w.x,w.x,w.z,w.z)
  }
 }
 const active=all.filter(s=>intersects(s,bounds))
 for(const s of active){const b=segmentBounds(s);include(b.x0,b.x1,b.z0,b.z1)}
 const b={x0:Math.max(x0,bounds.x0),x1:Math.min(x1,bounds.x1),z0:Math.max(z0,bounds.z0),z1:Math.min(z1,bounds.z1)}
 function draw(box:Box,parts:Segment[],work:typeof jobs){
  if(!parts.length&&!work.length||box.x1<box.x0||box.z1<box.z0)return
  const w=box.x1-box.x0+1,d=box.z1-box.z0+1
  if(w*d>16384){
   const x=w>=d,m=Math.floor(x?(box.x0+box.x1)/2:(box.z0+box.z1)/2)
   for(const side of [x?{x1:m}:{z1:m},x?{x0:m+1}:{z0:m+1}]){
    const q={...box,...side}
    draw(q,parts.filter(s=>intersects(s,q)),work.filter(({w})=>w.x>=q.x0&&w.x<=q.x1&&w.z>=q.z0&&w.z<=q.z1))
   }
   return
  }
  const table=new Map<number,Stack>()
  collectLegacy(table,parts,box,legacy)
  for(const s of parts)if(s.p.road.network)raster(table,s,box)
  for(const c of table.values())merge(c.hits)
  for(const s of parts)if(s.p.road.network)lamps(table,s,box)
  for(const entry of work){
   const s=stack(table,entry.w.x,entry.w.z)
   ;(s.works??=[]).push(entry)
  }
  for(const c of table.values()){
   for(let i=1;i<c.hits.length;i++){
    const h=c.hits[i]
    const above=c.hits[i-1]
    if(above.y-(above.structure==='ground'?above.seg.p.road.foundation??0:0)<=h.y+5)h.lamp=false
   }
   fn(c)
  }
 }
 draw(b,active,jobs)
}
function surface(h:Hit):GradedCell{
 const {sq,seg,mark,bulb,...cell}=h
 return cell
}
export function gatherCells(roads:readonly Road[],clip:Clip,legacy:Legacy):GradedCell[]{
 const cells:GradedCell[]=[]
 visit(roads,clip,false,legacy,c=>{
  for(const h of c.hits)if(h.y>=(clip.minY??-Infinity)&&h.y<=(clip.maxY??Infinity))cells.push(surface(h))
 })
 return cells
}

/** A single column may contain several independent decks. Resolve all work
 * and clearance intervals before emitting, even for a one-block Y slice. */
export function generateNetworks(roads:readonly Road[],emit:Emit,clip:Clip,legacy:Legacy){
 const lo=Math.ceil(clip.minY??-Infinity),hi=Math.floor(clip.maxY??Infinity)
 if(lo>hi)return
 const materials=new Map<string,string>()
 const state=(s:string)=>{
  let m=materials.get(s)
  if(!m){m=canonicalState(s);materials.set(s,m)}
  return m
 }
 visit(roads,clip,true,legacy,({x,z,hits,works})=>{
  const cells=new Map<number,{id:string,state:string}>()
  const set=(id:string,y:number,s:string)=>{if(y>=lo&&y<=hi)cells.set(y,{id,state:s})}
  for(const [i,h] of hits.entries()){
   if(h.structure!=='ground')continue
   const lower=hits[i+1]
   const base=Math.max(lower?lower.y+1:-Infinity,h.y-(h.seg.p.road.foundation??0))
   const drain=h.drain&&!h.junction&&base<=h.y-2
   for(let y=base;y<h.y;y++)set(h.roadId,y,drain&&y===h.y-1?AIR:drain&&y===h.y-2?'minecraft:stone_bricks':'minecraft:stone')
  }
  for(const {w,road} of works??[]){
   const m=state(w.state)
   for(let y=Math.max(lo,w.lo);y<=Math.min(hi,w.hi);y++)set(road.id,y,m)
  }
  let ceiling=Infinity
  for(const h of hits){
   const r=h.seg.p.road
   const top=Math.min(ceiling-1,h.y+Math.max(h.lamp?5:0,h.clearance))
   for(let y=h.y+1;y<=top;y++){
    const d=y-h.y
    set(r.id,y,!h.lamp||d>5?AIR:state(d===1?r.plinthMaterial??'minecraft:polished_andesite':
      d===5?r.lampMaterial??'minecraft:sea_lantern':r.poleMaterial??'minecraft:polished_basalt[axis=y]'))
   }
   ceiling=h.y-(h.structure==='ground'?r.foundation??0:0)
   set(r.id,h.y,h.state)
  }
  let owner=''
  for(const [y,c] of cells){
   if(c.id!==owner){emit.source?.(c.id);owner=c.id}
   emit(x,y,z,c.state)
  }
  if(emit.roadSurface)for(const h of hits)if(h.y>=lo&&h.y<=hi){
   const kind=drive(h.kind)?'lane':h.kind==='sidewalk'||h.kind==='path'?'sidewalk':'lamp_base'
   emit.source?.(h.roadId)
   emit.roadSurface({x,y:h.y,z,roadId:h.roadId,kind,cell:surface(h),...(h.drain&&!h.junction?{drain:true as const}:{})})
  }
 })
}
