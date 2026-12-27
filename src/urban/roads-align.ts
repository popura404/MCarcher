import {generate,makeRoad,roadPath,type Emit} from '../../engine/index.ts'
import {detour} from '../detour'
import {bounds,hit,type Point,type Road} from '../model'
import {analyzeRoad} from '../profile'
import {clearance,maxEarthwork,supportLayers,RoadFailure,type RoadSite} from './roads-site'

export const distance=(p:Point,q:Point)=>Math.hypot(p.x-q.x,p.z-q.z)
export const same=(p:Point,q:Point)=>p.x===q.x&&p.y===q.y&&p.z===q.z
export function stations(road:Road){
 const out:Point[]=[road.points[0]]
 for(let i=1;i<road.points.length;i++){
  const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z,n=Math.max(Math.abs(dx),Math.abs(dz))
  for(let j=1;j<=n;j++){
   const x=Math.round(a.x+j*dx/n),z=Math.round(a.z+j*dz/n)
   const dot=Math.max(0,Math.min(dx*dx+dz*dz,(x-a.x)*dx+(z-a.z)*dz))
   out.push({x,y:a.y+Math.round((b.y-a.y)*dot/(dx*dx+dz*dz)),z})
  }
 }
 return out
}
export function grade(points:Point[]){
 let peak=0
 for(let i=1;i<points.length;i++)peak=Math.max(peak,Math.abs(points[i].y-points[i-1].y)/distance(points[i],points[i-1]))
 return peak
}
export function blankRoad(site:RoadSite,id:string,name:string,width:number,a:Point,b:Point){
 return makeRoad(id,[a,b],{name,width,sidewalk:site.spec.sidewalk,lamps:true,markings:true,
  clearance,foundation:0,lampSpacing:18})
}

// Preserve an existing ramp's break points along a coincident straight
// alignment. Fitting to the soil alone may shift a step to the next block.
function controls(site:RoadSite,line:Point[]){
 const points=[line[0]]
 let budget=0
 for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i],dx=b.x-a.x,dz=b.z-a.z
  const interior:Point[]=[]
  for(const road of site.roads){
   if((budget+=road.points.length)>1_000_000)break
   for(const p of road.points){
    if(p.x<Math.min(a.x,b.x)||p.x>Math.max(a.x,b.x)||p.z<Math.min(a.z,b.z)||p.z>Math.max(a.z,b.z))continue
    if((p.x-a.x)*dz!==(p.z-a.z)*dx||!distance(a,p)||!distance(p,b))continue
    if(site.survey.at(p.x,p.z).y===p.y)interior.push(p)
   }
  }
  interior.sort((p,q)=>distance(a,p)-distance(a,q))
  for(const p of interior)if(!same(points.at(-1)!,p))points.push(p)
  points.push(b)
 }
 return points
}

/** Fit the profile, then constrain both endpoints. Integer rises are
 * limited by actual horizontal run, including each very short bend. */
async function fit(site:RoadSite,r:Road){
 const slope=1/site.spec.maxSlope
 const profile=await analyzeRoad(r,async pts=>pts.map(({x,z})=>site.survey.at(x,z).y),slope)
 const absent=profile.samples.find(p=>p.ground===null)
 if(absent)throw new RoadFailure('ROAD_UNKNOWN','道路经过未知区块',site.position(absent.x,absent.z))
 const nodes=profile.points,last=nodes.length-1
 const start=r.points[0],end=r.points.at(-1)!
 const remaining=new Int32Array(nodes.length)
 for(let i=last-1;i>=0;i--)remaining[i]=remaining[i+1]+Math.floor(distance(nodes[i],nodes[i+1])/site.spec.maxSlope)
 if(Math.abs(end.y-start.y)>remaining[0])
  throw new RoadFailure('ROAD_SLOPE','接点高差过大，当前路长无法满足纵坡限制',end)
 nodes[0].y=start.y
 for(let i=1;i<nodes.length;i++){
  const rise=remaining[i-1]-remaining[i]
  const lo=Math.max(nodes[i-1].y-rise,end.y-remaining[i])
  const hi=Math.min(nodes[i-1].y+rise,end.y+remaining[i])
  nodes[i].y=Math.max(lo,Math.min(hi,nodes[i].y))
 }
 return nodes
}

// Generate the exact curb-to-curb footprint, including the rounded caps.
// Foundation depth is uniform per road, so a fill at one end must also fit
// under the lowest deck at the opposite end.
function inspect(site:RoadSite,base:Road,points:Point[]){
 const peak=grade(points)
 if(peak>1/site.spec.maxSlope)throw new RoadFailure('ROAD_SLOPE','道路纵坡超出上限',points.at(-1)!)
 if(points.length>512)throw new RoadFailure('ROAD_POINTS','绕行超过单条道路 512 个控制点，请缩小范围',points[0])
 const road=makeRoad(base.id,points,base)
 const area=site.spec.area,b=bounds(road)
 if(!hit(area,b.minX,b.minZ)||!hit(area,b.maxX,b.maxZ))
  throw new RoadFailure('ROAD_EDGE','路缘或灯位超出选区，请将接点移向选区内部',points.find(p=>
   p.x<=area.minX+road.width||p.x>=area.maxX-road.width||p.z<=area.minZ+road.width||p.z>=area.maxZ-road.width)??points[0])
 if(b.maxY>site.high)road.lamps=false
 let fill=0,allowance=Infinity,cost=0,limit=points[0]
 let solidDepth=Infinity,shallow=limit
 let writes=0
 const emit:Emit=()=>{
  if(++writes>1_250_000)throw new RoadFailure('ROAD_BUDGET','单条道路超过试算写入上限，请缩小范围',points[0])
 }
 emit.roadSurface=({x,y,z})=>{
  const why=site.reason(x,z),{y:ground,supportY}=site.survey.at(x,z)
  if(why||ground===null)throw new RoadFailure('ROAD_BLOCKED',why??'地形未知',{x,y,z})
  if(supportY===undefined)throw new RoadFailure('ROAD_FOOTING','路基下方支撑未知',{x,y,z})
  if(y<site.low||y+clearance>site.high)
   throw new RoadFailure('ROAD_EDGE','道路净空超出选区高度',{x,y,z})
  const prior=site.draftY(x,z)
  if(prior!==undefined&&prior!==y)
   throw new RoadFailure('ROAD_LEVEL','拟建道路交叉口标高不一致',{x,y,z})
  const height=y-ground
  if(Math.abs(height)>maxEarthwork)
   throw new RoadFailure('ROAD_GRADE','路面全宽挖填超过 '+maxEarthwork+' 格',{x,y,z})
  fill=Math.max(fill,height)
  if(y-supportY-supportLayers<solidDepth){
   solidDepth=y-supportY-supportLayers
   shallow={x,y,z}
  }
  cost+=Math.abs(height)
  let available=y-site.low
  for(const deck of site.layers(x,z)){
   if(deck.y===y&&!deck.keep)continue
   if(deck.bottom>y+clearance){
    if(deck.bottom<=y+5)road.lamps=false
    continue
   }
   if(deck.top<y){available=Math.min(available,y-deck.top-1);continue}
   const detail=deck.keep?'锁定或保留道路':Math.abs(y-deck.y)<=1?'交叉道路标高不一致':'上下层道路净空不足'
   throw new RoadFailure('ROAD_LEVEL',detail,{x,y,z})
  }
  if(available<allowance){allowance=available;limit={x,y,z}}
 }
 generate([road],emit)
 if(fill>solidDepth)throw new RoadFailure('ROAD_FOOTING','路基下有空洞、液体或非自然方块，连续支撑不足',shallow)
 if(fill>allowance)throw new RoadFailure('ROAD_FOOTING','路基超出选区或占用下层道路净空',limit)
 road.foundation=fill
 let skew=0
 for(let i=1;i<points.length;i++)skew+=Math.min(Math.abs(points[i].x-points[i-1].x),Math.abs(points[i].z-points[i-1].z))
 // Prefer usable straight frontage when two routes have similar mileage.
 const score=roadPath(points).length+skew*1.5+points.length*3+cost/(road.width+road.sidewalk*2)
 return {road,grade:peak*100,score}
}

async function testLine(site:RoadSite,base:Road,line:Point[]){
 // Prefer a coincident, compliant old grade over an equally plausible fit
 // to the ground that would create two adjacent decks only one block apart.
 const pinned=controls(site,line)
 if(pinned.length>line.length){
  try{return inspect(site,base,pinned)}catch(e){if(!(e instanceof RoadFailure))throw e}
 }
 const fitted=await fit(site,{...base,points:line})
 return inspect(site,base,fitted)
}

// Fallback for irregular banks, offset junctions and heavily fragmented
// terrain that would generate too many corners for a visibility graph.
// A cell enters the queue at most once. The integral mask checks full width.
async function gridRoute(site:RoadSite,road:Road,avoid?:Point){
 const [a,b]=road.points,{minX,maxX,minZ,maxZ}=site.spec.area
 const w=maxX-minX+1,d=maxZ-minZ+1
 const free=site.corridor(road)
 if(!free(a.x,a.z)||!free(b.x,b.z))return
 const id=(x:number,z:number)=>(z-minZ)*w+x-minX
 const start=id(a.x,a.z),finish=id(b.x,b.z)
 const prev=new Int32Array(w*d).fill(-1),queue=new Int32Array(w*d)
 const sx=a.x>b.x?-1:1,sz=a.z>b.z?-w:w
 const steps=Math.abs(a.x-b.x)>=Math.abs(a.z-b.z)?[sx,sz,-sz,-sx]:[sz,sx,-sx,-sz]
 const pad=Math.floor(road.width/2)+road.sidewalk
 prev[start]=start;queue[0]=start
 let size=1
 for(let head=0;head<size&&prev[finish]===-1;head++){
  if(!(head%8192))await site.pause()
  const at=queue[head]
  for(const step of steps){
   const j=at+step
   if(prev[j]!==-1)continue
   const x=j%w+minX,z=Math.floor(j/w)+minZ
   if(!free(x,z)||avoid&&Math.abs(x-avoid.x)<=pad&&Math.abs(z-avoid.z)<=pad)continue
   prev[j]=at;queue[size++]=j
  }
 }
 if(prev[finish]===-1)return
 const line=[b]
 let dir=finish-prev[finish]
 for(let i=prev[finish];i!==start;i=prev[i]){
  if(i-prev[i]===dir)continue
  dir=i-prev[i]
  line.push(site.position(i%w+minX,Math.floor(i/w)+minZ))
  if(line.length>=512)return
 }
 line.push(a)
 return line.reverse()
}

export async function align(site:RoadSite,base:Road,allowDetour=true,rank=0){
 const [a,b]=base.points
 if(!distance(a,b))throw new RoadFailure('ROAD_LEVEL','不同标高的重叠接点不能直接相连',b)
 for(const p of [a,b]){
  const why=site.reason(p.x,p.z),y=site.survey.at(p.x,p.z).y
  if(why||y===null)throw new RoadFailure('ROAD_ENDPOINT','道路接点不可用，'+(why??'地形未知'),p)
  if(Math.abs(y-p.y)>maxEarthwork)throw new RoadFailure('ROAD_LEVEL','接点标高与地面高差过大，不自动生成桥梁或隧道',p)
 }
 let first:RoadFailure|undefined
 const choices:Awaited<ReturnType<typeof testLine>>[]=[]
 const seen=new Set<string>()
 async function attempt(path:Point[]){
  await site.pause()
  const line=path.filter((p,i)=>!i||distance(path[i-1],p)>0)
  const key=line.map(p=>p.x+','+p.z).join('/')
  if(seen.has(key))return
  seen.add(key)
  try{choices.push(await testLine(site,base,line))}
  catch(e){
   if(!(e instanceof RoadFailure))throw e
   if(seen.size===1)first=e
  }
 }
 await attempt([a,b])
 const diagonal=a.x!==b.x&&a.z!==b.z
 if(allowDetour&&diagonal){
  await attempt([a,site.position(b.x,a.z),b])
  await attempt([a,site.position(a.x,b.z),b])
 }
 if(allowDetour&&!choices.length&&first){
  let via:Point[]=[]
  try{via=detour(base,0,site.obstacles,0)}catch(e){
   if(!(e instanceof Error&&/上限|障碍|绕行路线|端点/.test(e.message)))throw e
  }
  if(via.length>2){
   await attempt(via)
   const alongX=Math.abs(a.x-b.x)>=Math.abs(a.z-b.z)
   for(const p of via.slice(1,5)){
    const {position:q}=site
    await attempt(alongX?[a,q(a.x,p.z),q(b.x,p.z),b]:[a,q(p.x,a.z),q(p.x,b.z),b])
   }
  }
  if(!choices.length){
   const line=await gridRoute(site,base,['ROAD_GRADE','ROAD_LEVEL','ROAD_FOOTING'].includes(first.code)?first.point:undefined)
   if(line)await attempt(line)
  }
 }
 if(!choices.length)throw first??new RoadFailure('ROAD_BLOCKED','未找到可用的接入路线',a)
 choices.sort((a,b)=>a.score-b.score)
 const {road,grade:peak}=choices[rank]??choices[0]
 return {road,grade:peak,detour:first?.message,obstacle:first?.point}
}
