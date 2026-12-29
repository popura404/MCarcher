import {generate,type Emit} from '../../engine/index.ts'
import {roadBudget} from '../agent-sample'
import {districtRoadAccess,DistrictGrid,SearchLimit} from '../district-sample'
import {walkers} from '../district-walk'
import {groundBlock} from '../eyedropper'
import {bounds,design,touches,type Bounds,type Point,type Project,type Road} from '../model'

type Side='left'|'right'
interface Finding {point:Point;reason:string}
interface Result extends Partial<Finding> {side:Side;minimum:number;passed:boolean}
interface Stats {samples:number;writes:number;visited:number}
export interface WalkWidthAudit {
 frontage?:{axis:'x'|'z',min:number,max:number}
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
function stations(road:Road){
 const shift=road.width%2===0?0.5:0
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
  if(along< -1e-8||along>length+1e-8||!lateral)return
  return {side:lateral<0?1:2,start:along<1-1e-8,end:length-along<1-1e-8,along}
 }
}

/** At every top-left corner, compute the largest k×k square wholly in
 * the clear strip. A four-neighbour walk of these squares proves the full
 * swept area is clear, including the inside of bends. No diagonal jumps. */
function continuous(width:number,depth:number,limit:number,cells:Uint8Array,side:number,
 allowUnknown:boolean,stats:Stats,signal?:AbortSignal){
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
  for(let head=0;head<tail;head++){
   if(stats.visited>=100000)throw new SearchLimit()
   if(!(stats.visited++%512))signal?.throwIfAborted()
   const i=queue[head]
   if(touches(end,i))return true
   if(i%width)add(i-1)
   if(i%width<width-1)add(i+1)
   if(i>=width)add(i-width)
   if(i+width<cells.length)add(i+width)
  }
  return false
 }
 if(!largest||connected(largest))return largest
 let lo=0,hi=largest
 while(lo+1<hi){
  const k=(lo+hi)>>1
  if(connected(k))lo=k
  else hi=k
 }
 return lo
}

/** Synchronous, read-only ordinary-road audit on an unlinked flat project.
 * The isolated road supplies intended sides only. All occupancy and access
 * decisions use the merged scene, including manual layers and road grades. */
export function auditWalkWidth(project:Project,input:Road,required:number,signal?:AbortSignal,site?:Bounds):WalkWidthAudit{
 signal?.throwIfAborted()
 if(!Number.isInteger(required)||required<1||required>64)throw Error('人行道净宽须为 1–64 格整数')
 const stats:Stats={samples:0,writes:0,visited:0}
 const names:Side[]=['left','right']
 const unavailable=(reason:string):WalkWidthAudit=>({complete:false,passed:false,required,minimum:0,stats,
  sides:names.map(side=>({side,minimum:0,passed:false,reason}))})
 const dense='净宽检查超出采样、方块写入或寻路预算，请分段检查'
 if(project.objects.length>32768||project.zones.length>32768)return unavailable(dense)
 const road=project.objects.find(o=>o.id===input.id)
 if(!road||road.kind!=='road'||road.hidden||road.network)return unavailable('请选择可见的普通道路')
 if(project.world)return unavailable('净宽检查暂仅支持未关联存档的平地工程')
 const pts=road.points,y=pts[0]?.y
 if(pts.length>1024)return unavailable(dense)
 if(pts.length<2||pts.some(p=>p.y!==y)||!simple(pts))
  return unavailable('目前只支持同高、开放且无自交的普通路段')
 if(y< -64||y+2>319)return unavailable('道路或双格净空超出世界高度')
 if(!road.sidewalk)return {complete:true,passed:false,required,minimum:0,stats,
  sides:names.map(side=>({side,minimum:0,passed:false,reason:'道路未设人行道'}))}
 const box={...bounds(road),minY:y,maxY:y+2}
 const frontage=site&&blockFrontage(project,road,site)
 if(frontage){
  if(frontage.axis==='x'){box.minX=frontage.min;box.maxX=frontage.max}
  else{box.minZ=frontage.min;box.maxZ=frontage.max}
 }
 const {minX,minZ}=box,width=box.maxX-minX+1,depth=box.maxZ-minZ+1,n=width*depth
 if(n*3>500000)return unavailable(dense)
 const roads=new Map<string,Road>()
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
   work+=3*(Math.min(box.maxX,b.maxX)-Math.max(minX,b.minX)+1)*
    (Math.min(box.maxZ,b.maxZ)-Math.max(minZ,b.minZ)+1)
   if(work>2000000)return unavailable(dense)
  }
 }
 try{roadBudget()(project.objects,box)}catch{return unavailable(dense)}
 try{
  const grid=new DistrictGrid(box,project.catalog?.blocks),walk=walkers(grid)
  const index=(x:number,z:number)=>(z-minZ)*width+x-minX
  const locked=new Uint8Array(n),surface=new Uint8Array(n)
  stats.samples=n*3
  for(let h=0;h<3;h++)grid.cells.fill({source:'flat',state:groundBlock(project.ground,y+h)},h*n,(h+1)*n)
  for(const zone of project.zones)if(touches(zone,box)){
   const left=Math.max(minX,zone.minX),right=Math.min(box.maxX,zone.maxX)
   for(let z=Math.max(minZ,zone.minZ);z<=Math.min(box.maxZ,zone.maxZ);z++){
    if((work+=right-left+1)>2000000)throw new SearchLimit()
    locked.fill(1,index(left,z),index(right,z)+1)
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
  emit.roadSurface=s=>{
   if(s.y!==y||s.roadId!==road.id||s.kind!=='sidewalk')return
   const access=districtRoadAccess(s,roads)
   surface[index(s.x,s.z)]=access==='target'?1:typeof access==='object'&&access.code==='UNKNOWN_ROAD'?2:0
  }
  design(project.objects,emit,box)
  const station=stations(road),cells=new Uint8Array(n),progress=new Float64Array(n)
  const barriers:Finding[]=[],unknown:Finding[]=[]
  const intent:Emit=charge
  intent.roadSurface=s=>{
   if(s.kind!=='sidewalk')return
   const {x,z}=s,position=station(x,z)
   if(!position)return
   const {side}=position,i=index(x,z),base=grid.cells[i]
   const start=frontage?s[frontage.axis]===frontage.min:position.start
   const end=frontage?s[frontage.axis]===frontage.max:position.end
   progress[i]=position.along+1
   const note=(reason:string,h:number,doubt=false)=>{
    const notes=doubt?unknown:barriers
    notes[side]??={reason,point:{x,y:h,z}}
   }
   if(locked[i])return note('保护范围占用步行带',y)
   if(base.objectId!==road.id||!surface[i])return note('路面被覆盖、路口禁止步行或道路归属改变',y)
   let doubt=surface[i]===2?y:undefined
   for(let h=0;h<3;h++){
    const cell=grid.cells[h*n+i],shape=walk.classify(cell)
    if(shape==='unknown'&&!/^minecraft:[a-z_]+_leaves(?:\[|$)/.test(cell.state??'')){doubt??=y+h;continue}
    if(shape!==(h?'air':'solid'))return note(h?'步行净空受阻':'缺少完整可承重路面',y+h)
   }
   if(doubt!==undefined)note('路面准入或方块碰撞不确定',doubt,true)
   cells[i]=side|(start?4:0)|(end?8:0)|(doubt!==undefined?16:0)
  }
  generate([road],intent,{...box,maxY:y})
  // A tight switchback can weld distant sections of the same sidewalk.
  // Such a shortcut would pass even with a wall across the middle leg.
  // Allow the ordinary projection jump at a right angle (two radii).
  const jump=road.width+2*road.sidewalk+2
  for(let i=0;i<n;i++)if(cells[i]){
   const folded=(j:number)=>!!(cells[i]&cells[j]&3)&&Math.abs(progress[i]-progress[j])>jump
   if(i%width&&folded(i-1)||i>=width&&folded(i-width))
    return unavailable('折返处的人行道与远段相连，请分段检查')
  }
  let complete=true
  const sides=names.map((side,j):Result=>{
   const id=j+1
   const measure=(uncertain:boolean)=>continuous(width,depth,road.sidewalk,cells,id,uncertain,stats,signal)
   const minimum=measure(false)
   if(unknown[id]&&minimum!==measure(true)){
    complete=false
    return {side,minimum,passed:false,...unknown[id]}
   }
   if(minimum>=required)return {side,minimum,passed:true}
   return {side,minimum,passed:false,...(barriers[id]??{reason:'转角或栅格断面无法维持指定净宽'})}
  })
  const minimum=Math.min(...sides.map(s=>s.minimum))
  return {complete,passed:complete&&minimum>=required,required,minimum,sides,stats,...(frontage?{frontage}:{})}
 }catch(e){
  if(e instanceof SearchLimit)return unavailable(dense)
  throw e
 }
}
