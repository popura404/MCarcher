import {BUILD_LIMIT,MAX_FLOORS,FLOOR_HEIGHT,buildingPlan,buildingGeometry,buildingEntrances,makeBuilding,makePrefab,
 roadPath,roadRadius,validateTemplate,entranceDesign,type BuildingStyle,type EntranceDesign} from '../engine/index.ts'
import {checkEntranceSite} from './entrance-site'
import {checkRange} from './design-limits'
import {transformXZ} from '../engine/states.ts'
import {bounds,touches,uid,valid,type Bounds,type Item,type Project,type Road,type Template} from './model'
import {SceneIndex} from './spatial'

export interface FrontageOptions {
 style?:BuildingStyle|Template
 width?:number
 depth?:number
 floors?:number
 entranceDesign?:EntranceDesign|{plinthHeight:number}
 /** Relative to the direction in which the road was drawn. */
 side?:'left'|'right'|'both'
 /** Free blocks beyond the sidewalk / outer lamp line. */
 setback?:number
 gap?:number
 /** Horizontal mileage to the leading edge of the first slot. */
 start?:number
 /** Total placements across both sides. */
 count?:number
 /** Follow the local street chord with a parametric building. */
 alignToRoad?:boolean
 /** Original entrance direction, clockwise from north. */
 templateFront?:0|90|180|270
}
export interface FrontageResult {items:Item[],skipped:number,warnings:string[]}

const EDGE=29_999_983,MAX_ITEMS=100,MAX_SLOTS=1024,MAX_CHECKS=2_000_000
type Path=ReturnType<typeof roadPath>
type Oriented={cx:number,cz:number,fx:number,fz:number,w:number,d:number}
type Lot=Bounds&{side:number,rect?:Oriented}
function oriented(b:{x:number,z:number,width:number,depth:number,rotation:number}):Oriented{
 const g=buildingGeometry(b),[fx,fz]=g.forward,[x,z]=g.project((b.width-1)/2,(b.depth-1)/2)
 return {cx:b.x+x,cz:b.z+z,fx,fz,w:b.width,d:b.depth}
}
function axisBox(b:Bounds):Oriented{
 return {cx:(b.minX+b.maxX)/2,cz:(b.minZ+b.maxZ)/2,fx:0,fz:1,w:b.maxX-b.minX+1,d:b.maxZ-b.minZ+1}
}
// Separating axes of the two rectangles. An empty AABB corner beside a
// sloping wall may contain a protected cell, sidewalk or neighbouring lot.
const extent=(r:Oriented,x:number,z:number)=>Math.abs(r.fz*x-r.fx*z)*r.w+Math.abs(r.fx*x+r.fz*z)*r.d
function separated(a:Oriented,b:Oriented,gap=0){
 const apart=(x:number,z:number)=>2*Math.abs((a.cx-b.cx)*x+(a.cz-b.cz)*z)>=extent(a,x,z)+extent(b,x,z)+2*gap-1e-8
 return apart(a.fx,a.fz)||apart(a.fz,-a.fx)||apart(b.fx,b.fz)||apart(b.fz,-b.fx)
}
const integer=(n:number,label:string,min=0,max=Number.MAX_SAFE_INTEGER)=>{
 if(!Number.isSafeInteger(n)||n<min||n>max)throw Error(label+'须为'+(max===Number.MAX_SAFE_INTEGER?'不小于 '+min:min+'–'+max)+' 的整数')
 return n
}
function buildingShape(style:BuildingStyle,options:FrontageOptions){
 if(!['warehouse','residential','shop'].includes(style))throw Error('请选择有效的建筑样式')
 const b=makeBuilding('seed',0,0,0,{style})
 b.width=integer(options.width??b.width,'建筑宽度',11,BUILD_LIMIT)
 b.depth=integer(options.depth??b.depth,'建筑进深',11,BUILD_LIMIT)
 b.floors=integer(options.floors??b.floors,'建筑层数',1,MAX_FLOORS)
 return b
}

// Prefix lengths let the user start millions of blocks into a route without
// stepping through every preceding block. Tiny collinear handles do not break
// a row of buildings into many unusable pieces.
function stations(path:Path){
 const p=path.points,dist=new Float64Array(p.length)
 for(let i=1;i<p.length;i++)dist[i]=dist[i-1]+Math.hypot(p[i].x-p[i-1].x,p[i].z-p[i-1].z)
 return (s:number)=>{
  let l=0,h=p.length-1
  while(h-l>1){
   const m=(l+h)>>1
   if(dist[m]<=s)l=m
   else h=m
  }
  const a=p[l],b=p[h],dx=b.x-a.x,dz=b.z-a.z,len=dist[h]-dist[l]
  const run=Math.max(0,Math.min(len,s-dist[l]))
  // Multiply before dividing, as in the road rasterizer. Otherwise an
  // exact half-step such as 50 × 29 / 100 can be rounded down by one.
  return {x:a.x+dx*run/len,y:a.y+Math.round((b.y-a.y)*run/len),
   z:a.z+dz*run/len,tx:dx/len,tz:dz/len}
 }
}

// Align to a chord spanning the frontage, rather than whichever individual
// control segment happens to contain the center. Use the projection of the
// whole axis-aligned footprint when spacing lots along an oblique street.
function slot(at:ReturnType<typeof stations>,s:number,length:number,front:number,depth:number,gap:number,align:boolean){
 const a=at(s)
 let {tx,tz}=a
 const span=()=>align?front-1:Math.max(Math.abs(tx),Math.abs(tz))*(front-1)+Math.min(Math.abs(tx),Math.abs(tz))*(depth-1)
 let fold=false
 for(let pass=0;pass<2;pass++){
  const run=Math.min(span(),length-s)
  if(run<1e-7)break
  const b=at(s+run),dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz)
  if(len<run*.55){fold=true;break}
  tx=dx/len;tz=dz/len
 }
 const ax=Math.abs(tx),az=Math.abs(tz),alongX=ax+1e-8>=az
 const w=alongX?front:depth,d=alongX?depth:front
 const reach=span(),mid=s+reach/2,center=at(mid)
 const step=align&&ax*az>0?front+gap+Math.SQRT2:Math.max(w*ax+d*az+gap,Math.min((w+gap)/ax,(d+gap)/az))
 return {tx,tz,alongX,w,d,reach,mid,center,step,fold}
}

// Check the swept strip against the candidate's closed block-center box.
// End caps are conservative. The half-cell shift and free-standing lamp
// margin match the road rasterizer. No raster of either road is required.
function roadConflict(o:Road,path:Path,b:Lot,margin:number,budget:{checks:number}){
 const radius=roadRadius(o)
 const r=margin+Math.max(radius+(o.lamps&&!o.sidewalk?Math.SQRT1_2-.5:0),Math.SQRT1_2+1e-8)
 const half=o.width%2?0:.5,p=path.points
 for(const run of path.runs){
  if(++budget.checks>MAX_CHECKS)return true
  if(run.maxX+r+half<b.minX||run.minX-r>b.maxX||run.maxZ+r+half<b.minZ||run.minZ-r>b.maxZ)continue
  for(let i=run.start;i<=run.end;i++){
   if(++budget.checks>MAX_CHECKS)return true
   const a=p[i-1],dx=p[i].x-a.x,dz=p[i].z-a.z,ax=Math.abs(dx),az=Math.abs(dz)
   const x=a.x+(ax<az?half:0),z=a.z+(ax>=az?half:0)
   if(x+Math.max(0,dx)+r<b.minX||x+Math.min(0,dx)-r>b.maxX||
      z+Math.max(0,dz)+r<b.minZ||z+Math.min(0,dz)-r>b.maxZ)continue
   const cross=b.rect?2*((b.rect.cx-x)*dz-(b.rect.cz-z)*dx):(b.minX+b.maxX-2*x)*dz-(b.minZ+b.maxZ-2*z)*dx
   const width=(b.rect?extent(b.rect,dz,-dx):(b.maxX-b.minX)*az+(b.maxZ-b.minZ)*ax)+2*r*Math.hypot(dx,dz)
   if(Math.abs(cross)<=width+1e-6)return true
  }
 }
 return false
}

function conflicts(road:Road,path:Path,project:Project,placed:Lot[],gap:number,setback:number,budget:{checks:number}){
 const index=new SceneIndex(project.objects.filter(o=>!o.hidden&&o.kind!=='terrain'&&(o.kind!=='road'||o.id!==road.id)))
 const paths=new Map<Road,Path>()
 return (b:Lot)=>{
  if(b.minX< -EDGE||b.minZ< -EDGE||b.maxX>EDGE||b.maxZ>EDGE||b.minY< -2048||b.maxY>2047)return '超出世界范围'
  for(const zone of project.zones){
   if(++budget.checks>MAX_CHECKS)return '预算耗尽'
   if(touches(b,zone)&&(!b.rect||!separated(b.rect,axisBox(zone))))return '保护区'
  }
  for(const prev of placed){
   const clear=prev.side===b.side?gap:0
   if(b.maxX+clear>=prev.minX&&b.minX-clear<=prev.maxX&&b.maxZ+clear>=prev.minZ&&b.minZ-clear<=prev.maxZ&&
      (!(b.rect||prev.rect)||!separated(b.rect??axisBox(b),prev.rect??axisBox(prev),clear)))return '栋间距不足'
  }
  for(const other of index.query(b)){
   if(++budget.checks>MAX_CHECKS)return '预算耗尽'
   if(other.kind==='road'){
    let data=paths.get(other)
    if(!data)paths.set(other,data=roadPath(other.points))
    if(roadConflict(other,data,b,0,budget))return '其他道路'
   }else if(touches(b,bounds(other))){
    const rect=other.kind==='building'&&other.rotation%90?oriented(other):undefined
    if(!(rect||b.rect)||!separated(b.rect??axisBox(b),rect??axisBox(bounds(other))))return '已有建筑或投影'
   }
  }
  if(roadConflict(road,path,b,setback,budget))return '道路转弯或退让不足'
 }
}

// Round away from the centerline so even widths and diagonal corner cells
// never round back into the reserved setback.
function outward(n:number,normal:number){
 if(Math.abs(normal)<1e-10)return Math.round(n)||0
 return (normal>0?Math.ceil(n-1e-8):Math.floor(n+1e-8))||0
}

/** Orient a world-axis footprint back toward the road. nx,nz point away
 * from it. A caller using the centre of the last paved block passes radius .5. */
export function frontagePose(cx:number,cz:number,nx:number,nz:number,alongX:boolean,
 w:number,d:number,radius:number,setback:number,base=180){
 const facing=alongX?(nz>0?0:180):(nx>0?270:90)
 const rotation=(facing-base+360)%360
 const distance=radius+setback+.5+(Math.abs(nx)*(w-1)+Math.abs(nz)*(d-1))/2
 const x=outward(cx+nx*distance-(w-1)/2,nx)
 const z=outward(cz+nz*distance-(d-1)/2,nz)
 return {facing,rotation,x,z}
}

/** A preview only. The caller decides whether to append the returned objects.
 * All templates are shared with the library. No world reads or project edits. */
export function planFrontage(road:Road,options:FrontageOptions,project:Project):FrontageResult{
 valid(road)
 if(road.network&&(road.network.grade==='L1'||!road.network.pedestrians))
  throw Error('此道路禁止沿线开门，请先接入人行道或步道')
 const {style='residential',side='both',templateFront=0,start=0}=options
 if(!['left','right','both'].includes(side))throw Error('请选择道路左侧、右侧或双侧')
 if(!Number.isFinite(start)||start<0)throw Error('起始里程不能为负数')
 const entrance=options.entranceDesign===undefined?undefined:entranceDesign(options.entranceDesign)
 if(entrance&&entrance.base.kind!=='solid')throw Error('地形台基仅支持独立住宅，请单独勘测各地基')
 const rise=entrance?.base.plinthHeight??0
 const reach=entrance?entrance.porch.depth+rise+1:0
 if(entrance&&(typeof style!=='string'||options.alignToRoad))throw Error('台基与门廊仅适用于四向建筑')
 const setback=integer(options.setback??Math.max(2,reach),'退让',reach),gap=integer(options.gap??3,'间距')
 const requested=integer(options.count??20,'栋数',1),count=Math.min(requested,MAX_ITEMS)
 const warnings:string[]=[],items:Item[]=[],placed:Lot[]=[]
 if(requested>count)warnings.push('一次最多布置 '+MAX_ITEMS+' 栋，已按此上限规划。')
 const template=typeof style==='string'?undefined:style
 if(typeof style!=='string'){
  validateTemplate(style)
  if(![0,90,180,270].includes(templateFront))throw Error('投影入口方向须为 0、90、180 或 270 度')
 }
 const building=typeof style==='string'?buildingShape(style,options):undefined
 const align=!!building&&options.alignToRoad===true
 const shape=template??building!,base=template?templateFront:180
 const front=base%180?shape.depth:shape.width,depth=base%180?shape.width:shape.depth
 const height=template?template.height:building!.floors*FLOOR_HEIGHT+3+rise
 const door=building?buildingPlan(building):undefined
 const path=roadPath(road.points),at=stations(path)
 const budget={checks:0},occupied=conflicts(road,path,project,placed,gap,setback,budget)
 const ids=new Set(project.objects.map(o=>o.id))
 ids.add(road.id)
 const sides=side==='both'?[1,-1]:[side==='left'?1:-1]
 const reasons=new Map<string,number>()
 let pos=start,skipped=0,attempts=0,stopped=false,sloping=false
 function skip(reason:string){
  skipped++
  reasons.set(reason,(reasons.get(reason)??0)+1)
 }
 slots:while(pos<=path.length+1e-7&&items.length<count){
  const {tx,tz,alongX,w,d,reach,mid,center,step,fold}=slot(at,pos,path.length,front,depth,gap,align)
  if(pos+reach>path.length+1e-7)break
  for(const sign of sides){
   if(items.length===count)break slots
   if(++attempts>MAX_SLOTS){stopped=true;break slots}
   if(fold){skip('急转弯');continue}
   const nx=sign*tz,nz=-sign*tx
   const shift=road.width%2?0:.5,localX=Math.abs(center.tx)>=Math.abs(center.tz)
   const cx=center.x+(localX?0:shift),cz=center.z+(localX?shift:0)
   const pose=frontagePose(cx,cz,nx,nz,alongX,w,d,roadRadius(road),setback,base)
   const facing=pose.facing
   let {rotation,x,z}=pose,rect:Oriented|undefined,bw=w,bd=d
   let threshold:number|undefined
   if(align&&building&&Math.abs(tx*tz)>1e-10){
    rotation=Math.atan2(nx,-nz)*180/Math.PI
    const seed={...building,rotation},geo=buildingGeometry(seed)
    const [ox,oz]=geo.project((front-1)/2,(depth-1)/2)
    const distance=roadRadius(road)+setback+depth/2+.5
    x=outward(cx+nx*distance-ox,nx)
    z=outward(cz+nz*distance-oz,nz)
    bw=geo.width;bd=geo.depth
    const located={...seed,x,z}
    rect=oriented(located)
    const lanes=buildingEntrances(located)
    if(!lanes.length){skip('入口净宽不足');continue}
    threshold=lanes.reduce((sum,p)=>sum+(p.x-cx)*tx+(p.z-cz)*tz,0)/lanes.length
   }
   // For warehouses, use the actual loading bay rather than the middle of
   // the lot. For templates the designated entrance is centered on its face.
   const [u,v]=threshold!==undefined?[0,0]:door?transformXZ(door.doorX+(door.doorWidth-1)/2,door.depth-1,
    door.width,door.depth,rotation/90,false):
    [facing===90?w-1:facing===270?0:(w-1)/2,facing===0?0:facing===180?d-1:(d-1)/2]
   const station=mid+(threshold??((x+u-cx)*tx+(z+v-cz)*tz))
   const y=at(Math.max(pos,Math.min(pos+reach,station))).y
   const b={minX:x,minY:y,minZ:z,maxX:x+bw-1,maxY:y+height-1,maxZ:z+bd-1,side:sign,rect}
   const reason=occupied(b)
   if(budget.checks>MAX_CHECKS){stopped=true;break slots}
   if(reason){skip(reason);continue}
   let id=uid()
   while(ids.has(id))id+='x'
   ids.add(id)
   const name=shape.name+' · '+(sign>0?'左':'右')+(items.length+1)
   const item=template?makePrefab(id,x,y,z,template,{rotation,name}):
    makeBuilding(id,x,y+rise,z,{...building,rotation,name,entranceDesign:entrance})
   if(item.kind==='building'&&entrance){
    try{
     checkRange(item,project)
     checkEntranceSite({...project,objects:[...project.objects,...items,road]},item)
    }catch(error){skip((error as Error).message.split(' (')[0]);continue}
   }
   placed.push(b)
   items.push(item)
   if(at(pos).y!==at(pos+reach).y)sloping=true
  }
  pos+=step
 }
 if(skipped)warnings.push('已跳过 '+skipped+' 个位置（'+[...reasons].map(([why,n])=>why+' '+n+' 处').join('，')+'）。')
 if(stopped)warnings.push('已达到单次计算上限，可从约 '+Math.ceil(pos)+' 格处继续规划。')
 else if(items.length<count)warnings.push('剩余路长不足或可用位置有限，本次可布置 '+items.length+' 栋。')
 if(sloping)warnings.push('首层按入口附近的路面标高放置，坡道旁请复核台阶和地基。')
 if(project.world)warnings.push('仅核对工程内的对象和保护区，未检查原存档方块。')
 return {items,skipped,warnings}
}
