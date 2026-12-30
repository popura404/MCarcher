import {generate,porchParts,roadRadius,type Emit,type RoadGrade,type RoadSurface} from '../../engine/index.ts'
import {roadBudget} from '../agent-sample'
import {districtRoadAccess,DistrictGrid,SearchLimit} from '../district-sample'
import {walkers} from '../district-walk'
import {groundBlock} from '../eyedropper'
import {bounds,design,touches,type Bounds,type Point,type Project,type Road} from '../model'
import {profileClear,streetRecord} from './spec'
import type {StreetRecord} from './types'

type Side='left'|'right'|'path'
interface Finding {point:Point;reason:string}
interface Result extends Partial<Finding> {side:Side;minimum:number;passed:boolean}
interface Stats {samples:number;writes:number;visited:number}
interface Headroom {
 minY:number;maxY:number;required:2
 inspected:number;blocked:number;unknown:number;steps:number
 first?:Point
}
interface RampOverlap {buildingId:string;entryKey:string;point:Point;columns:number}
export interface WalkWidthAudit {
 frontage?:{axis:'x'|'z',min:number,max:number}
 frontages?:{axis:'x'|'z',min:number,max:number}[]
 extent:'road'|'frontage'|'incomplete'
 minimumSide?:'left'|'right'|'both'
 grade?:RoadGrade
 headroom?:Headroom
 rampOverlaps?:RampOverlap[]
 presetMinimum:number
 savedWidth?:number
 meetsSavedWidth?:boolean
 complete:boolean
 passed:boolean
 required:number
 minimum:number
 sides:Result[]
 stats:Stats
}

// A local planting connects to the block between intersections. Only an existing
// perpendicular public street spanning BOTH sidewalks is a boundary. A
// driveway, wall, pier, partial overlap or sloping approach never is.
function straight(points:Point[]){
 const a=points[0],b=points.at(-1)
 if(!a||!b||a.x!==b.x&&a.z!==b.z)return false
 const axis=a.x===b.x?'z':'x',cross=axis==='x'?'z':'x'
 const sign=Math.sign(b[axis]-a[axis])
 return points.every((p,i)=>p.y===a.y&&p[cross]===a[cross]&&(!i||(p[axis]-points[i-1][axis])*sign>0))
}
function blockFrontage(project:Project,road:Road,site:Bounds):WalkWidthAudit['frontage']{
 if(!straight(road.points))return
 const a=road.points[0],b=road.points.at(-1)!
 const horizontal=a.z===b.z,axis=horizontal?'x':'z',across=horizontal?'z':'x'
 const low=horizontal?'minX':'minZ',high=horizontal?'maxX':'maxZ'
 const left=horizontal?'minZ':'minX',right=horizontal?'maxZ':'maxX'
 let min=Math.min(a[axis],b[axis]),max=Math.max(a[axis],b[axis])
 const box=bounds(road)
 if(site[low]<min||site[high]>max)return
 let changed=false
 for(const other of project.objects){
  if(other.kind!=='road'||other.id===road.id||other.hidden||other.network||!other.sidewalk||!straight(other.points))continue
  const c=other.points[0],d=other.points.at(-1)!
  if(c.y!==a.y||d.y!==a.y||c[axis]!==d[axis]||Math.min(c[across],d[across])>box[left]||
    Math.max(c[across],d[across])<box[right])continue
  const cut=bounds(other)
  if(cut[high]<min||cut[low]>max)continue
  if(cut[high]<site[low])min=cut[high]+1
  else if(cut[low]>site[high])max=cut[low]-1
  else return
  changed=true
 }
 if(changed)return {axis,min,max}
}

// Infill records can span an intersection but own only courtyard objects.
// Check every associated block, not the arbitrary bounds of a changed tree.
export function auditBoundWidth(p:Project,road:Road,r:StreetRecord,required:number,signal?:AbortSignal){
 signal?.throwIfAborted()
 if(road.network||!r.links.length||!r.links.every(l=>l.key.includes('-yard-')))
  return auditWalkWidth(p,road,required,signal,r.area)
 const yards=p.estates?.filter(e=>e.spec.estate.gates[0].targetRoadIds[0]===road.id&&touches(r.area,e.spec.area))
 if(!yards?.length)return auditWalkWidth(p,road,required,signal,r.area)
 const blocks=new Map<string,Bounds>()
 for(const e of yards){
  const site={...e.spec.area,...e.spec.estate.boundary}
  const b=blockFrontage(p,road,site)
  if(!b)return auditWalkWidth(p,road,required,signal)
  blocks.set(JSON.stringify(b),site)
 }
 const reports=Array.from(blocks.values(),site=>auditWalkWidth(p,road,required,signal,site))
 if(reports.length===1)return reports[0]
 const sides=reports[0].sides.map((_,i)=>reports.reduce((a,b)=>a.sides[i].minimum<=b.sides[i].minimum?a:b).sides[i])
 const stats={samples:0,writes:0,visited:0}
 for(const v of reports){
  stats.samples+=v.stats.samples
  stats.writes+=v.stats.writes
  stats.visited+=v.stats.visited
 }
 const first=reports.find(v=>!v.complete)??reports.reduce((a,b)=>a.minimum<=b.minimum?a:b)
 const report={...first,stats,frontages:reports.flatMap(v=>v.frontage?[v.frontage]:[])}
 if(report.complete){
  report.sides=sides
  report.minimumSide=sides[0].minimum===sides[1].minimum?'both':sides[0].minimum===report.minimum?'left':'right'
  if(reports.some(v=>v.rampOverlaps))report.rampOverlaps=reports.flatMap(v=>v.rampOverlaps??[]).slice(0,32)
 }
 return report
}

// A left/right pair of open strips has no unambiguous through-route at
// a self-intersection. Reject crossings, loops and immediate reversals.
function simple(points:Point[]){
 const turn=(a:Point,b:Point,p:Point)=>Math.sign((b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x))
 const separate=(a:number,b:number,c:number,d:number)=>
  Math.max(a,b)<Math.min(c,d)||Math.max(c,d)<Math.min(a,b)
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],prev=points[i-2]
  if(a.x===b.x&&a.z===b.z)return false
  if(prev&&!turn(prev,a,b)&&(a.x-prev.x)*(b.x-a.x)+(a.z-prev.z)*(b.z-a.z)<0)return false
  for(let j=1;j<i-1;j++){
   const c=points[j-1],d=points[j]
   if(separate(a.x,b.x,c.x,d.x)||separate(a.z,b.z,c.z,d.z))continue
   if(turn(a,b,c)*turn(a,b,d)<=0&&turn(c,d,a)*turn(c,d,b)<=0)return false
  }
 }
 return true
}

// Match the ordinary renderer's half-block shift for even carriageways.
// Positive cross product is the right side in world XZ (+Z points south).
function stations(road:Road,path=false){
 const shift=!road.network&&road.width%2===0?0.5:0
 let length=0
 const lines=road.points.slice(1).map((b,i)=>{
  const a=road.points[i],dx=b.x-a.x,dz=b.z-a.z,major=Math.abs(dx)>=Math.abs(dz)
  const len=Math.hypot(dx,dz),start=length
  length+=len
  return {x:a.x+(major?0:shift),z:a.z+(major?shift:0),dx:dx/len,dz:dz/len,len,start}
 })
 return (x:number,z:number)=>{
  let best=Infinity,along=0,lateral=0
  for(const s of lines){
   const a=x-s.x,b=z-s.z,raw=a*s.dx+b*s.dz,t=Math.max(0,Math.min(s.len,raw))
   const d=(a-t*s.dx)**2+(b-t*s.dz)**2,side=b*s.dx-a*s.dz
   if(d>best+1e-8||Math.abs(d-best)<1e-8&&Math.abs(side)<=Math.abs(lateral))continue
   best=d
   lateral=side
   // Open ends stop at the actual cross-sections, excluding round caps.
   along=s.start+(s===lines[0]&&raw<0||s===lines.at(-1)&&raw>s.len?raw:t)
  }
  if(along< -1e-8||along>length+1e-8||!path&&!lateral)return
  return {side:path||lateral<0?1:2,start:along<1-1e-8,end:length-along<1-1e-8,along}
 }
}

/** At every top-left corner, compute the largest k×k square wholly in
 * the clear strip. A four-neighbour walk of these squares proves the full
 * swept area is clear, including the inside of bends. No diagonal jumps. */
function continuous(width:number,depth:number,limit:number,cells:Uint8Array,side:number,
 allowUnknown:boolean,stats:Stats,progress:Float64Array,signal?:AbortSignal){
 const capacity=new Uint8Array(cells.length)
 const stride=width+1,start=new Uint32Array(stride*(depth+1)),end=new Uint32Array(start.length)
 let largest=0
 for(let z=depth-1;z>=0;z--)for(let x=width-1;x>=0;x--){
  const i=z*width+x,m=cells[i],j=z*stride+x
  // Bits 0–1 identify the side, 2–3 mark the terminals, 4 is uncertain.
  const ok=(m&3)===side&&(!(m&16)||allowUnknown)
  if(ok){
   const n=x===width-1||z===depth-1?1:1+Math.min(capacity[i+1],capacity[i+width],capacity[i+width+1])
   largest=Math.max(largest,capacity[i]=Math.min(limit,n))
  }
  // Integral images for the two end sections. The moving square must
  // actually touch both, not merely find some walkable patch near a bend.
  start[j]=start[j+1]+start[j+stride]-start[j+stride+1]+Number(ok&&!!(m&4))
  end[j]=end[j+1]+end[j+stride]-end[j+stride+1]+Number(ok&&!!(m&8))
 }
 const seen=new Uint8Array(cells.length),queue=new Int32Array(cells.length)
 let bottleneck=-1,blocked=Infinity
 function connected(k:number){
  signal?.throwIfAborted()
  const touches=(a:Uint32Array,i:number)=>{
   const j=i+Math.floor(i/width)
   return a[j]-a[j+k]-a[j+stride*k]+a[j+stride*k+k]>0
  }
  let tail=0
  function add(i:number){
   if(capacity[i]<k||seen[i]===k)return
   seen[i]=k
   queue[tail++]=i
  }
  for(let i=0;i<capacity.length;i++)if(capacity[i]>=k&&touches(start,i))add(i)
  let last=-1
  for(let head=0;head<tail;head++){
   if(stats.visited>=100000)throw new SearchLimit()
   if(!(stats.visited++%512))signal?.throwIfAborted()
   const i=queue[head]
   if(touches(end,i))return true
   if(last<0||progress[i]>progress[last])last=i
   if(i%width)add(i-1)
   if(i%width<width-1)add(i+1)
   if(i>=width)add(i-width)
   if(i+width<cells.length)add(i+width)
  }
  // Retain the furthest reachable square at the first width that fails.
  // Its leading edge identifies the bottleneck even when several columns
  // obstruct this side and the first drawn one is not the narrowest.
  if(k<blocked){blocked=k;bottleneck=last}
  return false
 }
 if(!largest||connected(largest))return {minimum:largest,bottleneck}
 let lo=0,hi=largest
 while(lo+1<hi){
  const k=(lo+hi)>>1
  if(connected(k))lo=k
  else hi=k
 }
 return {minimum:lo,bottleneck}
}

/** The isolated road supplies intended bands only. All occupancy and access
 * decisions use the merged scene. Vertical variation permits a headroom
 * survey, never a claim of a continuous level route. */
export function auditWalkWidth(project:Project,input:Road,required:number,signal?:AbortSignal,site?:Bounds):WalkWidthAudit{
 signal?.throwIfAborted()
 if(!Number.isInteger(required)||required<1||required>64)throw Error('人行道净宽须为 1–64 格整数')
 const stats:Stats={samples:0,writes:0,visited:0}
 const savedWidth=streetRecord(project,input.id)?.spec.clearWidth
 const grade=input.network?.grade
 const constraints={presetMinimum:profileClear(input),...(savedWidth===undefined?{}:{savedWidth}),...(grade?{grade}:{})}
 const sections=input.network?[input.network.section,...input.network.spans.flatMap(s=>s.section?[s.section]:[])]:[]
 const path=!!grade&&sections.every(bands=>bands.every(b=>b.kind==='path'||b.kind==='shared'))
 const names:Side[]=path?['path']:['left','right']
 const unavailable=(reason:string):WalkWidthAudit=>({...constraints,extent:'incomplete',complete:false,passed:false,required,minimum:0,stats,
  sides:names.map(side=>({side,minimum:0,passed:false,reason}))})
 const dense='净宽检查超出采样、方块写入或寻路预算，请分段检查'
 if(project.objects.length>32768||project.zones.length>32768)return unavailable(dense)
 const road=project.objects.find(o=>o.id===input.id)
 if(!road||road.kind!=='road'||road.hidden)return unavailable('请选择可见道路')
 if(project.world)return unavailable('净宽检查暂仅支持未关联存档的工程')
 if(road.network&&(!road.network.pedestrians||grade==='L1'))return unavailable('分级道路禁止步行')
 if(!path&&sections.some(bands=>bands.some(b=>b.kind==='shared')))return unavailable('混合共享和独立人行断面，请分段检查')
 const pts=road.points
 if(pts.length>1024)return unavailable(dense)
 if(pts.length<2||!simple(pts))return unavailable('目前只支持开放且无自交的路段')
 const low=Math.min(...pts.map(p=>p.y)),high=Math.max(...pts.map(p=>p.y))
 if(low< -64||high+2>319)return unavailable('道路或双格净空超出世界高度')
 if(!road.network&&!road.sidewalk)return {...constraints,extent:'road',minimumSide:'both',complete:true,passed:false,required,minimum:0,stats,
  sides:names.map(side=>({side,minimum:0,passed:false,reason:'道路未设人行道'}))}
 const box={...bounds(road),minY:low,maxY:high+2}
 const frontage=!grade&&site?blockFrontage(project,road,site):undefined
 if(frontage){
  if(frontage.axis==='x'){box.minX=frontage.min;box.maxX=frontage.max}
  else{box.minZ=frontage.min;box.maxZ=frontage.max}
 }
 const {minX,minZ}=box,width=box.maxX-minX+1,depth=box.maxZ-minZ+1,n=width*depth
 const layers=high-low+3
 if(n*layers>500000)return unavailable(dense)
 const roads=new Map<string,Road>()
 const ramps=new Map<string,ReturnType<typeof porchParts>>()
 let work=0,segments=0
 for(const o of project.objects)if(!o.hidden){
  if(o.kind==='road'){
   if((segments+=o.points.length+(o.network?.works?.length??0))>524288)return unavailable(dense)
   roads.set(o.id,o)
  }else{
   // Sparse templates, empty terrain and skipped air cost time even when
   // no blocks make it to emit(). Bound their clipped work separately.
   const b=bounds(o)
   if(!touches(b,box))continue
   if(o.kind==='building'&&o.entranceDesign){
    const parts=porchParts(o).filter(a=>a.surface==='slab'||a.surface==='flat')
    if(parts.length)ramps.set(o.id,parts)
   }
   work+=layers*(Math.min(box.maxX,b.maxX)-Math.max(minX,b.minX)+1)*
    (Math.min(box.maxZ,b.maxZ)-Math.max(minZ,b.minZ)+1)
   if(work>2000000)return unavailable(dense)
  }
 }
 try{roadBudget()(project.objects,box)}catch{return unavailable(dense)}
 try{
  const grid=new DistrictGrid(box,project.catalog?.blocks),walk=walkers(grid)
  const index=(x:number,z:number)=>(z-minZ)*width+x-minX
  const locked=new Uint8Array(n*layers),surface=new Uint8Array(n*layers)
  stats.samples=n*layers
  for(let h=0;h<layers;h++)grid.cells.fill({source:'flat',state:groundBlock(project.ground,low+h)},h*n,(h+1)*n)
  for(const zone of project.zones)if(touches(zone,box)){
   const left=Math.max(minX,zone.minX),right=Math.min(box.maxX,zone.maxX)
   for(let z=Math.max(minZ,zone.minZ);z<=Math.min(box.maxZ,zone.maxZ);z++){
    for(let h=Math.max(low,zone.minY);h<=Math.min(box.maxY,zone.maxY);h++){
     if((work+=right-left+1)>2000000)throw new SearchLimit()
     locked.fill(1,grid.index(left,h,z),grid.index(right,h,z)+1)
    }
   }
  }
  const charge=()=>{
   if(stats.writes>=500000)throw new SearchLimit()
   if(!(stats.writes++%512))signal?.throwIfAborted()
  }
  let owner=''
  const emit:Emit=(x,h,z,state)=>{
   charge()
   grid.cells[grid.index(x,h,z)]={source:'design',objectId:owner,state}
  }
  emit.source=id=>{owner=id}
  const walking=(s:RoadSurface)=>s.kind==='sidewalk'||s.cell?.kind==='shared'
  emit.roadSurface=s=>{
   if(s.roadId!==road.id||!walking(s))return
   const access=districtRoadAccess(s,roads)
   surface[grid.index(s.x,s.y,s.z)]=access==='target'?1:typeof access==='object'&&access.code==='UNKNOWN_ROAD'?2:0
  }
  design(project.objects,emit,box)
  const station=stations(road,path),cells=new Uint8Array(n),progress=new Float64Array(n)
  const barriers:Finding[][]=[[],[],[]],unknown:Finding[][]=[[],[],[]]
  const overlaps=new Map<string,RampOverlap>()
  const headroom:Headroom={minY:low,maxY:high,required:2,inspected:0,blocked:0,unknown:0,steps:0}
  // At a rise, a walker's head sweeps over the lower column before
  // reaching the higher one. Measure that extra space in both directions.
  const heights=new Int16Array(n).fill(-4096)
  if(low!==high){
   const survey:Emit=charge
   survey.roadSurface=s=>{
    if(!walking(s))return
    const i=index(s.x,s.z)
    heights[i]=Math.max(s.y,heights[i])
   }
   generate([road],survey,{...box,maxY:high})
  }
  const reverse=frontage&&pts[0][frontage.axis]>pts.at(-1)![frontage.axis]
  const intent:Emit=charge
  intent.roadSurface=s=>{
   if(!walking(s))return
   const {x,y,z}=s,position=station(x,z)
   if(!position)return
   const {side}=position,i=index(x,z),floor=grid.index(x,y,z),base=grid.cells[floor]
   const start=frontage?s[frontage.axis]===frontage.min:position.start
   const end=frontage?s[frontage.axis]===frontage.max:position.end
   progress[i]=(reverse?-1:1)*(position.along+1)
   const note=(reason:string,h:number,doubt=false)=>{
    const notes=doubt?unknown:barriers
    notes[side].push({reason,point:{x,y:h,z}})
   }
   const rise=low!==high?Math.max(y,i%width?heights[i-1]:y,i%width<width-1?heights[i+1]:y,
    i>=width?heights[i-width]:y,i+width<n?heights[i+width]:y)-y:0
   headroom.inspected++
   if(rise)headroom.steps++
   let blocked:number|undefined,doubt:number|undefined
   for(let h=1;h<=2+rise;h++){
    const cell=grid.cells[floor+h*n],shape=walk.classify(cell)
    if(shape==='unknown'&&!/^minecraft:[a-z_]+_leaves(?:\[|$)/.test(cell.state??''))doubt??=y+h
    else if(shape!=='air'){blocked=y+h;break}
   }
   if(blocked!==undefined){
    headroom.blocked++
    headroom.first??={x,y:blocked,z}
   }else if(doubt!==undefined)headroom.unknown++
   if(ramps.size)for(let h=0;h<=2;h++){
    const buildingId=grid.cells[floor+h*n].objectId
    if(!buildingId)continue
    const a=ramps.get(buildingId)?.find(b=>b.minX<=x&&x<=b.maxX&&b.minZ<=z&&z<=b.maxZ&&b.minY<=y+h&&y+h<=b.maxY)
    if(!a)continue
    const key=buildingId+':'+a.key
    const prior=overlaps.get(key)
    if(prior)prior.columns++
    else if(overlaps.size<32)overlaps.set(key,{buildingId,entryKey:a.key,point:{x,y:y+h,z},columns:1})
    return note('入口坡道侵占人行道，请后移建筑或调整入口朝向',y+h)
   }
   for(let h=0;h<3;h++)if(locked[floor+h*n])return note('保护范围占用步行带',y+h)
   if(base.objectId!==road.id||!surface[floor])return note('路面被覆盖、路口禁止步行或道路归属改变',y)
   if(blocked!==undefined)return note('步行净空受阻',blocked)
   if(surface[floor]===2)doubt=y
   const shape=walk.classify(base)
   if(shape==='unknown'&&!/^minecraft:[a-z_]+_leaves(?:\[|$)/.test(base.state??''))doubt=y
   else if(shape!=='solid')return note('缺少完整可承重路面',y)
   if(doubt!==undefined)note('路面准入或方块碰撞不确定',doubt,true)
   cells[i]=side|(start?4:0)|(end?8:0)|(doubt!==undefined?16:0)
  }
  generate([road],intent,{...box,maxY:high})
  const diagnostics={...(overlaps.size?{rampOverlaps:[...overlaps.values()]}:{}),
   ...(low!==high||grade?{headroom}:{})}
  if(low!==high){
   const result=unavailable('路面存在高差，只能核实逐格净空，无法确认连续净宽')
   for(const [j,side] of result.sides.entries()){
    const issue=barriers[j+1][0]??unknown[j+1][0]
    if(issue){side.point=issue.point;side.reason=issue.reason+'。'+side.reason}
   }
   return {...result,...diagnostics}
  }
  // A tight switchback can weld distant sections of the same sidewalk.
  // Such a shortcut would pass even with a wall across the middle leg.
  // Allow the ordinary projection jump at a right angle (two radii).
  const jump=2*roadRadius(road)+2
  for(let i=0;i<n;i++)if(cells[i]){
   const folded=(j:number)=>!!(cells[i]&cells[j]&3)&&Math.abs(progress[i]-progress[j])>jump
   if(i%width&&folded(i-1)||i>=width&&folded(i-width))
    return unavailable('折返处的人行道与远段相连，请分段检查')
  }
  let complete=true
  const limit=grade?Math.min(64,Math.max(...sections.map(bands=>bands.reduce((sum,b)=>
   sum+(['path','sidewalk','shared'].includes(b.kind)?b.width:0),0)))):road.sidewalk
  const sides=names.map((side,j):Result=>{
   const id=j+1
   const measure=(uncertain:boolean)=>continuous(width,depth,limit,cells,id,uncertain,stats,progress,signal)
   const {minimum,bottleneck}=measure(false)
   const point=(i:number)=>({x:minX+i%width,y:low,z:minZ+Math.floor(i/width)})
   const closest=(notes:Finding[])=>{
    if(bottleneck<0)return notes[0]
    const {x,z}=point(bottleneck),d=minimum/2
    const distance=(p:Point)=>(p.x-x-d)**2+(p.z-z-d)**2
    return notes.reduce((a,b)=>distance(a.point)<=distance(b.point)?a:b)
   }
   if(unknown[id].length&&minimum!==measure(true).minimum){
    complete=false
    return {side,minimum,passed:false,...closest(unknown[id])}
   }
   const passed=minimum>=required
   if(minimum===limit&&passed||grade&&passed&&bottleneck<0&&!barriers[id].length)return {side,minimum,passed}
   const location=barriers[id].length?closest(barriers[id]):{
    point:bottleneck<0?pts[0]:point(bottleneck),reason:'转角或栅格断面无法维持指定净宽'}
   return {side,minimum,passed,...(passed?{point:location.point}:location)}
  })
  const minimum=Math.min(...sides.map(s=>s.minimum))
  const minimumSide=path?undefined:sides[0].minimum===sides[1].minimum?'both':sides[0].minimum===minimum?'left':'right'
  return {...constraints,...diagnostics,complete,passed:complete&&minimum>=required,required,minimum,sides,stats,
   extent:!complete?'incomplete':frontage?'frontage':'road',...(complete&&minimumSide?{minimumSide}:{}),
   ...(savedWidth===undefined?{}:{meetsSavedWidth:complete&&minimum>=savedWidth}),...(frontage?{frontage}:{})}
 }catch(e){
  if(e instanceof SearchLimit)return unavailable(dense)
  throw e
 }
}
