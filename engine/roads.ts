import { AIR, limitInt, roadPath } from './model.ts'
import type { Clip, Emit, Road, Point } from './model.ts'
import { canonicalState } from './states.ts'
import {drains,sidewalkAllowance,sidewalkBlock,validateSidewalk,validateSidewalkDetail} from './sidewalk.ts'
import { gatherCells, generateNetworks } from './graded-cells.ts'

/** Uniform bins only along each swept segment, never the rectangular extent
 * of an entire road. One scratch tile is recycled for all occupied bins. */
const SIZE=64
interface Paint {
  id:string
  detail:Road['sidewalkDetail']; extra:number
  profile:ReturnType<typeof validateSidewalk>
  lane:number; side:number; lamps:boolean; marking:boolean; spacing:number
  ground:string; edge:string; stripe:string; lamp:string; pole:string; plinth:string
  clearance:number; foundation:number
}
interface Segment {
  road:Paint
  idx:number
  x:number; y:number; z:number
  dx:number; dy:number; dz:number
  len:number; inv:number; arc:number
  nx:number; nz:number
  r:number; laneSq:number
  straightSq:number; turnIn:boolean; turnOut:boolean
}
interface Tile { x0:number; z0:number; segments:Segment[] }
interface Cell {
  seg:Segment; y:number; distSq:number; side:boolean
  along:number; mark:boolean; junction:boolean; lamp:boolean
  below?:Cell
}

// Rounding the X/Z position of a freestanding lamp can move its center by up
// to sqrt(2)/2 in the transverse direction, even though each axis moves <= .5.
const cullRadius=(s:Segment)=>s.r+(s.road.lamps&&!s.road.side?Math.SQRT1_2-.5:0)

function prepare(r:Road):Paint {
  validateSidewalkDetail(r)
  return {
    id:r.id,
    detail:r.sidewalkDetail,extra:sidewalkAllowance(r.sidewalkDetail,r.sidewalk),
    lane:limitInt(r.width,1,255,7)/2,
    side:r.sidewalk,profile:validateSidewalk(r.sidewalkProfile,r.sidewalk),
    lamps:!!r.lamps,marking:!!r.markings,spacing:limitInt(r.lampSpacing,4,1024,12),
    ground:canonicalState(r.material),edge:canonicalState(r.sidewalkMaterial),
    stripe:canonicalState(r.markingMaterial),
    lamp:canonicalState(r.lampMaterial??'minecraft:sea_lantern'),
    pole:canonicalState(r.poleMaterial??'minecraft:polished_basalt[axis=y]'),
    plinth:canonicalState(r.plinthMaterial??'minecraft:polished_andesite'),
    clearance:limitInt(r.clearance,0,64),foundation:limitInt(r.foundation,0,64)
  }
}
function segment(road:Paint,from:Point,to:Point,arc:number,idx:number,turnIn=false,turnOut=false):Segment {
  const dx=to.x-from.x,dz=to.z-from.z
  const len=Math.hypot(dx,dz),inv=len?1/len:0
  const alongX=Math.abs(dx)>=Math.abs(dz)
  const nx=-dz*inv,nz=dx*inv
  // Even widths straddle half cells. Reversing direction doesn't move them.
  const shift=Number.isInteger(road.lane) ? .5 : 0
  // A 1-wide diagonal includes cells touched by the line so steps are connected.
  const width=road.lane===.5&&len?Math.max(.5,(Math.abs(nx)+Math.abs(nz))/2+1e-8):road.lane
  const pad=road.extra?Math.ceil(road.side*(Math.abs(nx)+Math.abs(nz)-1)-1e-8):0
  return {
    road,idx,x:from.x+(alongX?0:shift),z:from.z+(alongX?shift:0),y:from.y,
    dx,dy:to.y-from.y,dz,len,inv,arc,nx,nz,
    r:Math.max(road.lane+Math.max(road.lamps?1:0,road.side+road.extra),width),laneSq:width*width,
    straightSq:(road.lane+road.side+pad)**2,turnIn,turnOut
  }
}

function indexSegment(groups:Map<number,Tile>,s:Segment,minX:number,minZ:number,maxX:number,maxZ:number) {
  const xMajor=Math.abs(s.dx)>=Math.abs(s.dz)
  const u=xMajor?s.x:s.z,v=xMajor?s.z:s.x,du=xMajor?s.dx:s.dz,dv=xMajor?s.dz:s.dx
  const slope=du?dv/du:0,span=cullRadius(s)*Math.sqrt(1+slope*slope)
  const a0=Math.max(xMajor?minX:minZ,Math.ceil(Math.min(u,u+du)-s.r))
  const a1=Math.min(xMajor?maxX:maxZ,Math.floor(Math.max(u,u+du)+s.r))
  const b0=Math.max(xMajor?minZ:minX,Math.ceil(Math.min(v,v+dv)-s.r))
  const b1=Math.min(xMajor?maxZ:maxX,Math.floor(Math.max(v,v+dv)+s.r))
  if(a1<a0||b1<b0)return
  for(let a=Math.floor(a0/SIZE);a<=Math.floor(a1/SIZE);a++){
    const start=v+(Math.max(a*SIZE,a0)-u)*slope
    const end=v+(Math.min((a+1)*SIZE-1,a1)-u)*slope
    const lo=Math.max(b0,Math.ceil(Math.min(start,end)-span-1e-7))
    const hi=Math.min(b1,Math.floor(Math.max(start,end)+span+1e-7))
    if(lo>hi)continue
    for(let b=Math.floor(lo/SIZE);b<=Math.floor(hi/SIZE);b++){
      const tx=xMajor?a:b,tz=xMajor?b:a,key=tx*2097152+tz
      const t=groups.get(key)
      if(t)t.segments.push(s)
      else groups.set(key,{x0:tx*SIZE,z0:tz*SIZE,segments:[s]})
    }
  }
}

function merge(cells:(Cell|undefined)[],key:number,s:Segment,y:number,d2:number,along:number,mark:boolean){
  const side=d2>=s.laneSq
  let prev:Cell|undefined,old=cells[key]
  while(old&&y<old.y-1){prev=old;old=old.below}
  if (old&&Math.abs(old.y-y)<=1) {
    const cross=Math.abs(old.seg.nx*s.nz-old.seg.nz*s.nx)>.16
    // Don't paint across a junction or place a lamp on another carriageway.
    const sameTurn=old.seg.road===s.road&&Math.abs(old.seg.idx-s.idx)===1
    if(!sameTurn&&cross)old.junction=true
    // Extra corner paving never takes a neighbouring road's normal band.
    const apron=s.road.extra&&d2>=(s.road.lane+s.road.side)**2
    const covered=old.seg.road.extra&&old.distSq>=(old.seg.road.lane+old.seg.road.side)**2
    if(old.seg.road!==s.road&&!!apron!==!!covered){
      if(apron)return
    }else if((side&&!old.side)||(side===old.side&&d2>=old.distSq))return
    old.seg=s;old.y=y;old.distSq=d2;old.side=side;old.along=along;old.mark=mark
    return
  }
  const fresh:Cell={seg:s,y,distSq:d2,along,side,mark,lamp:false,junction:false,below:old}
  if(prev)prev.below=fresh
  else cells[key]=fresh
}

function fill(s:Segment,t:Tile,cells:(Cell|undefined)[],minX:number,minZ:number,maxX:number,maxZ:number) {
  const {x,z,dx,dz,r}=s
  const x0=Math.max(minX,Math.ceil(Math.min(x,x+dx)-r))
  const z0=Math.max(minZ,Math.ceil(Math.min(z,z+dz)-r))
  const x1=Math.min(maxX,Math.floor(Math.max(x,x+dx)+r))
  const z1=Math.min(maxZ,Math.floor(Math.max(z,z+dz)+r))
  const r2=r*r,sqLen=dx*dx+dz*dz || 1
  const slope=dz?dx/dz:0,span=dz?r*Math.sqrt(1+slope*slope)+1e-7:Infinity
  for(let bz=z0;bz<=z1;bz++){
    const line=x+(bz-z)*slope
    const from=Math.max(x0,Math.ceil(line-span)),until=Math.min(x1,Math.floor(line+span))
    let key=(bz-t.z0)*SIZE+from-t.x0
    for(let bx=from;bx<=until;bx++,key++){
      const ax=bx-x,az=bz-z
      const dot=Math.max(0,Math.min(sqLen,ax*dx+az*dz))
      const p=dot/sqLen
      const rx=ax-p*dx,rz=az-p*dz,d2=rx*rx+rz*rz
      if(d2>=r2||(!s.road.side&&d2>=s.laneSq))continue
      // Multiply before division: at half-height ties a reciprocal rounded
      // slightly down would move the same step when a road is reversed.
      const y=s.y+Math.round(s.dy*dot/sqLen)
      const along=p*s.len
      if(s.road.extra&&d2>=s.straightSq&&!(s.turnIn&&along<=r||s.turnOut&&s.len-along<=r))continue
      const sign=(Math.abs(dx)>=Math.abs(dz)?Math.sign(dx):-Math.sign(dz))*(ax*s.nx+az*s.nz)
      const mark=s.road.marking&&s.road.lane>=1.5&&d2<=.50000001&&sign>=-.5&&sign<.5&&
        Math.floor(s.arc+along+1e-7)%6<3
      merge(cells,key,s,y,d2,along,mark)
    }
  }
}

function addLamps(s:Segment,t:Tile,cells:(Cell|undefined)[],minX:number,minZ:number,maxX:number,maxZ:number){
  if(!s.road.lamps||!s.len)return
  const offset=s.r-s.road.extra-.5
  const {spacing}=s.road
  const center=((minX+maxX)*.5-s.x)*s.dx*s.inv+((minZ+maxZ)*.5-s.z)*s.dz*s.inv
  const limit=(Math.abs(s.dx)*(maxX-minX+1)+Math.abs(s.dz)*(maxZ-minZ+1))*.5*s.inv+1
  const start=Math.ceil((s.arc+Math.max(0,center-limit))/spacing-.5)
  const end=Math.floor((s.arc+Math.min(s.len,center+limit))/spacing-.5)
  for(let i=start;i<=end;i++){
    const p=((i+.5)*spacing-s.arc)*s.inv
    if(p<0||p>1)continue
    for(let sign=-1;sign<=1;sign+=2){
      const x=Math.round(s.x+s.dx*p+sign*s.nx*offset)
      const z=Math.round(s.z+s.dz*p+sign*s.nz*offset)
      if(x<minX||x>maxX||z<minZ||z>maxZ)continue
      const key=(z-t.z0)*SIZE+x-t.x0
      // With no sidewalk, create just the supporting block under each lamp.
      // merge() still gives priority to an intersecting carriageway.
      if(!s.road.side){
        const y=s.y+Math.round(p*s.dy)
        merge(cells,key,s,y,offset*offset,p*s.len,false)
      }
      let c=cells[key]
      while(c){
        if(c.seg===s&&c.side&&!c.junction)c.lamp=true
        c=c.below
      }
    }
  }
}


function crosses(s:Segment,x0:number,z0:number,x1:number,z1:number):boolean{
  if(x0>Math.max(s.x,s.x+s.dx)+s.r||z0>Math.max(s.z,s.z+s.dz)+s.r||
     x1<Math.min(s.x,s.x+s.dx)-s.r||z1<Math.min(s.z,s.z+s.dz)-s.r)return false
  if(!Number.isFinite(x0+x1+z0+z1))return true
  const distance=Math.abs((x0+x1-2*s.x)*s.nx+(z0+z1-2*s.z)*s.nz)
  const span=(x1-x0)*Math.abs(s.nx)+(z1-z0)*Math.abs(s.nz)+2*cullRadius(s)
  return distance<=span+1e-6
}

export function generateRoads(roads:readonly Road[],emit:Emit,bounds:Clip={}):void{
  if(roads.some(r=>r.network))return generateNetworks(roads,emit,bounds,legacyRoads)
  return legacyRoads(roads,emit,bounds)
}

export function gradedCells(roads:readonly Road[],clip:Clip={}){
  return gatherCells(roads,clip,legacyRoads)
}

function legacyRoads(roads:readonly Road[],emit:Emit,bounds:Clip):void{
  let minX=Math.ceil(bounds.minX??-Infinity),minZ=Math.ceil(bounds.minZ??-Infinity)
  let maxX=Math.floor(bounds.maxX??Infinity),maxZ=Math.floor(bounds.maxZ??Infinity)
  const minY=Math.ceil(bounds.minY??-Infinity),maxY=Math.floor(bounds.maxY??Infinity)
  if(minX>maxX||minZ>maxZ||minY>maxY)return
  const segments:Segment[]=[]
  let lowX=Infinity,highX=-Infinity,lowZ=Infinity,highZ=-Infinity
  function add(s:Segment){
    if(!crosses(s,minX,minZ,maxX,maxZ))return
    segments.push(s)
    lowX=Math.min(lowX,Math.min(s.x,s.x+s.dx)-s.r)
    highX=Math.max(highX,Math.max(s.x,s.x+s.dx)+s.r)
    lowZ=Math.min(lowZ,Math.min(s.z,s.z+s.dz)-s.r)
    highZ=Math.max(highZ,Math.max(s.z,s.z+s.dz)+s.r)
  }
  for(const road of roads){
    if(!road.points.length)continue
    const paint=prepare(road),path=roadPath(road.points)
    if(path.vertical)throw new Error('同一路段的两端不能垂直重叠')
    const r=Math.ceil(paint.lane+Math.max(paint.lamps?1:0,paint.side+paint.extra)+.5)
    for(const run of path.runs){
      if(run.maxX+r<minX||run.minX-r>maxX||run.maxZ+r<minZ||run.minZ-r>maxZ)continue
      let arc=run.arc
      for(let i=run.start;i<=run.end;i++){
        const from=path.points[i-1],to=path.points[i]
        if(from.x===to.x&&from.z===to.z)continue
        const bend=(p?:Point)=>!!p&&(p.x-from.x)*(to.z-from.z)!==(p.z-from.z)*(to.x-from.x)
        const s=segment(paint,from,to,arc,i,bend(path.points[i-2]),bend(path.points[i+1]))
        add(s)
        arc+=s.len
      }
    }
    if(!path.length)add(segment(paint,path.points[0],path.points[0],0,0))
  }
  if(!segments.length)return
  minX=Math.max(minX,Math.ceil(lowX));maxX=Math.min(maxX,Math.floor(highX))
  minZ=Math.max(minZ,Math.ceil(lowZ));maxZ=Math.min(maxZ,Math.floor(highZ))
  const cells=new Array<Cell|undefined>(SIZE*Math.min(SIZE,maxZ-minZ+1))
  function render(t:Tile,x0:number,z0:number,x1:number,z1:number){
    for(const s of t.segments)fill(s,t,cells,x0,z0,x1,z1)
    for(const s of t.segments)addLamps(s,t,cells,x0,z0,x1,z1)
    for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
      const key=(z-t.z0)*SIZE+x-t.x0
      let c=cells[key],ceiling=Infinity
      if(c)cells[key]=undefined
      while(c){
        const {y,seg}=c,r=seg.road
        if(c.side&&!r.side&&!c.lamp){c=c.below;continue}
        emit.source?.(r.id)
        const base=Math.max(y-r.foundation,c.below?c.below.y+1:-Infinity)
        const offset=c.side?Math.sqrt(c.distSq)-r.lane:0
        const station=seg.arc+c.along,detail=c.side&&!c.junction&&!c.lamp&&r.detail
        // The channel stays inside the existing road foundation. A lower
        // crossing or a junction interrupts it with intact bearing blocks.
        const drain=!!detail&&drains(detail)&&offset<Math.SQRT2&&base<=y-2
        for(let i=Math.max(base,minY);i<y&&i<=maxY;i++)
          emit(x,i,z,drain&&i===y-1?AIR:drain&&i===y-2?'minecraft:stone_bricks':'minecraft:stone')
        if(y>=minY&&y<=maxY){
          const guide=(detail==='guide'||detail==='full')&&Math.abs(offset-(detail==='guide'?1.5:2.25))<.84
          const edge=drain?(Math.floor(station+1e-7)%8?'minecraft:polished_deepslate':'minecraft:iron_block'):
            guide?'minecraft:yellow_concrete':c.side&&r.profile&&!c.junction?
            sidewalkBlock(r.profile,r.edge,r.side,offset,station):r.edge
          emit(x,y,z,c.side?edge:c.mark&&!c.junction?r.stripe:r.ground)
          emit.roadSurface?.({x,y,z,roadId:r.id,kind:!c.side?'lane':r.side?'sidewalk':'lamp_base',...(drain?{drain:true as const}:{})})
        }
        const lamp=c.lamp&&ceiling>y+5
        const top=Math.min(ceiling-1,maxY,y+Math.max(lamp?5:0,r.clearance))
        for(let i=Math.max(y+1,minY);i<=top;i++){
          const d=i-y
          emit(x,i,z,lamp&&d<=5?(d===1?r.plinth:d===5?r.lamp:r.pole):AIR)
        }
        ceiling=base
        c=c.below
      }
    }
  }

  // A single giant, unbounded road must still stream its first results
  // without allocating a tile table proportional to world dimensions.
  function visit(active:Segment[],x0:number,z0:number,x1:number,z1:number):void{
    if(!active.length||x0>x1||z0>z1)return
    if(x1-x0<SIZE&&z1-z0<SIZE){
      render({x0,z0,segments:active},x0,z0,x1,z1)
      return
    }
    const bins=(1+Math.floor(x1/SIZE)-Math.floor(x0/SIZE))*(1+Math.floor(z1/SIZE)-Math.floor(z0/SIZE))
    if(bins>1024||bins*active.length>131072){
      if(x1-x0>=z1-z0){
        const m=Math.floor((x0+x1)/2)
        visit(active.filter(s=>crosses(s,x0,z0,m,z1)),x0,z0,m,z1)
        visit(active.filter(s=>crosses(s,m+1,z0,x1,z1)),m+1,z0,x1,z1)
      }else{
        const m=Math.floor((z0+z1)/2)
        visit(active.filter(s=>crosses(s,x0,z0,x1,m)),x0,z0,x1,m)
        visit(active.filter(s=>crosses(s,x0,m+1,x1,z1)),x0,m+1,x1,z1)
      }
      return
    }
    const groups=new Map<number,Tile>()
    for(const s of active)indexSegment(groups,s,x0,z0,x1,z1)
    for(const t of groups.values())
      render(t,Math.max(t.x0,x0),Math.max(t.z0,z0),Math.min(t.x0+SIZE-1,x1),Math.min(t.z0+SIZE-1,z1))
  }
  visit(segments,minX,minZ,maxX,maxZ)
}
