import {generate,type Emit} from '../../engine/index.ts'
import type {SamplingContext} from '../agent-sample'
import type {Point,Road} from '../model'
import {connect,nearestJoin,type Join} from '../network'
import {align,blankRoad,distance,same,stations} from './roads-align'
import {branches} from './roads-branches'
import {roadSite,RoadFailure,type RoadSite} from './roads-site'
import type {Connection,DistrictSpec,PlanIssue,PlanOptions,RoadNetwork,Street,Survey} from './types'

const xyz=({x,y,z}:Point)=>({x,y,z})
const key=(p:Point)=>[p.x,p.y,p.z].join(',')
const unique=(points:Point[])=>[...new Map(points.map(p=>[key(p),xyz(p)])).values()]

function anchor(site:RoadSite,p:Connection,issues:PlanIssue[]){
 if(!p.roadId)return xyz(p)
 const road=site.roads.find(o=>o.id===p.roadId)
 if(road?.network&&(road.network.grade==='L1'||!road.network.vehicles||road.network.connector))
  throw new RoadFailure('ROAD_GRADE','请先用分级路网设置合法接驳。不能直接接入快速路、匝道或步道',xyz(p))
 const active=site.layers(p.x,p.z).find(c=>c.id===p.roadId&&c.y===p.y&&c.lane)
 if(!road||!active)throw new RoadFailure('ROAD_JOIN','指定接点未落在目标道路相同标高的车道上',xyz(p))
 if(active.keep)throw new RoadFailure('ROAD_LOCKED','接入道路已锁定或需要保留，请另选接点',xyz(p))
 const join=nearestJoin([road],p,.5)??nearestJoin([road],p,road.width/2)
 if(!join||join.point.y!==p.y)throw new RoadFailure('ROAD_JOIN','找不到同标高道路接点',xyz(p))
 if(!same(p,join.point))issues.push({level:'info',code:'ROAD_SNAPPED',point:xyz(join.point),id:road.id,
  message:'已将接点吸附至同标高的道路中心线'})
 return xyz(join.point)
}

// With fewer than two explicit anchors choose a corridor on the long axis.
// Start near its midpoint. Prefer maximum usable length over proximity alone.
function endpoints(site:RoadSite,issues:PlanIssue[]){
 const {spec}=site
 const fixed=spec.connections.map(c=>anchor(site,c,issues))
 if(unique(fixed).length!==fixed.length)throw new RoadFailure('ROAD_JOIN','吸附后的道路接点重合，请调整接点',fixed[0])
 if(fixed.length>=2)return fixed
 const {minX,maxX,minZ,maxZ}=spec.area
 const xMajor=maxX-minX>=maxZ-minZ
 const center=site.position(Math.floor((minX+maxX)/2),Math.floor((minZ+maxZ)/2))
 const proto=blankRoad(site,'axis','主路',spec.mainWidth,center,center)
 const free=site.corridor(proto)
 let pair:Point[]|undefined,best=-Infinity
 for(const alongX of [xMajor,!xMajor]){
  const u=alongX?minX:minZ,U=alongX?maxX:maxZ,v=alongX?minZ:minX,V=alongX?maxZ:maxX
  const preferred=alongX?(fixed[0]??center).z:(fixed[0]??center).x
  for(let j=v;j<=V;j++){
   const clear=(i:number)=>alongX?free(i,j):free(j,i)
   const point=(i:number)=>alongX?site.position(i,j):site.position(j,i)
   let l=u,r=U
   while(l<=U&&!clear(l))l++
   while(r>=l&&!clear(r))r--
   if(r<l)continue
   const a=point(l),b=point(r),start=fixed[0]??a
   const end=fixed.length&&distance(a,start)>distance(b,start)?a:b
   const span=distance(start,end),score=span-1.5*Math.abs(j-preferred)
   if(span<spec.mainWidth+2*spec.sidewalk||score<=best)continue
   pair=[start,end];best=score
  }
 }
 if(!pair)throw new RoadFailure('ROAD_SPACE','选区内没有能容纳完整路面和人行道的接入走廊',fixed[0]??center)
 return pair
}

export {stations}

// Insert only exact XYZ control points. In particular, subdivision at a
// rounded step would change a previously reviewed slope on one side.
function insertJunctions(road:Road,points:Point[]){
 const links:Join[]=[]
 for(const p of unique(points)){
  const join=nearestJoin([road],p,.5)
  if(join?.segment===undefined||!same(p,join.point))continue
  const a=road.points[join.segment],b=road.points[join.segment+1]
  const dx=b.x-a.x,dz=b.z-a.z,dy=b.y-a.y
  if((p.x-a.x)*dz!==(p.z-a.z)*dx||(p.y-a.y)*dx!==(p.x-a.x)*dy||(p.y-a.y)*dz!==(p.z-a.z)*dy)continue
  links.push({...join,point:p})
 }
 if(!links.length||road.points.length+links.length>512)return road
 return connect([road],links)[0] as Road
}

/** Record one junction per continuous existing crossing, not one per voxel.
 * An upper road sharing XZ contributes neither a dependency nor a join. */
function existingJoins(site:RoadSite,street:Street,points:Point[],joins:Point[]){
 const active=new Map<string,Point[]>()
 const byId=new Map(site.roads.map(o=>[o.id,o]))
 function flush(id:string,run:Point[]){
  if(!street.dependsOn.includes(id))street.dependsOn.push(id)
  // Endpoints are registered by finishNetwork. The overlapping lane cap
  // belongs to the same junction, not another one two blocks farther in.
  if(run[0]!==points[0]&&run.at(-1)!==points.at(-1)){
   const middle=Math.floor(run.length/2)
   let point=run[middle]
   // An even carriageway is shifted half a cell to the positive side.
   // Choose its actual centre line, irrespective of traversal direction.
   const road=byId.get(id)
   if(road&&road.width%2===0&&run.length%2===0){
    const other=run[middle-1],join=nearestJoin([road],other,.5)
    if(join&&same(other,join.point))point=other
   }
   joins.push(point)
  }
  active.delete(id)
 }
 for(const p of points){
  const here=new Set<string>()
  for(const deck of site.layers(p.x,p.z)){
   if(!deck.lane||deck.keep||deck.y!==p.y)continue
   here.add(deck.id)
   if(!active.has(deck.id))active.set(deck.id,[])
   active.get(deck.id)!.push(p)
  }
  for(const [id,run] of active)if(!here.has(id))flush(id,run)
 }
 for(const [id,run] of active)flush(id,run)
}

export function finishNetwork(site:RoadSite,network:RoadNetwork,anchors:Point[]){
 const all=new Map<string,string[]>(),tips:Point[]=[]
 for(const street of network.roads){
  const ps=stations(street.road)
  existingJoins(site,street,ps,network.joins)
  for(const p of ps){
   const k=key(p),ids=all.get(k)??[]
   if(ids.includes(street.id))continue
   if(ids.length){
    network.joins.push(p)
    for(const id of ids)if(!street.dependsOn.includes(id))street.dependsOn.push(id)
   }
   ids.push(street.id);all.set(k,ids)
  }
  tips.push(ps[0],ps.at(-1)!)
 }
 for(const p of tips){
  const connected=(all.get(key(p))?.length??0)>1||site.layers(p.x,p.z).some(c=>c.lane&&c.y===p.y&&!c.keep)
  if(connected)network.joins.push(p)
  else network.deadEnds.push(p)
 }
 // An explicit waypoint can already lie on the trunk. Keep a selectable
 // node without adding a second road on top of the first.
 for(const p of anchors)if(!tips.some(q=>same(q,p)))network.joins.push(p)
 network.joins=unique(network.joins)
 network.deadEnds=unique(network.deadEnds)
 for(const s of network.roads)s.road=insertJunctions(s.road,network.joins)

 // Final four-neighbour traversability proof on the merged carriageways.
 // No proxy connections through sidewalks or vertical edges.
 const {area}=site.spec,w=area.maxX-area.minX+1,d=area.maxZ-area.minZ+1
 const index=(p:Point)=>(p.z-area.minZ)*w+p.x-area.minX
 const none=-32768,lanes=new Int16Array(w*d).fill(none)
 const emit:Emit=()=>{}
 emit.roadSurface=p=>{
  if(p.kind!=='lane')return
  const i=index(p)
  if(lanes[i]!==none&&lanes[i]!==p.y)throw new RoadFailure('ROAD_LEVEL','新路出现不同标高的重叠车道',xyz(p))
  lanes[i]=p.y
 }
 generate(network.roads.map(s=>s.road),emit,area)
 const queue=new Int32Array(w*d),seen=new Uint8Array(w*d)
 queue[0]=index(anchors[0]);seen[queue[0]]=1
 let size=1
 for(let head=0;head<size;head++){
  const i=queue[head]
  for(const j of [i-1,i+1,i-w,i+w]){
   if(j<0||j>=w*d||seen[j]||lanes[j]===none||Math.abs(lanes[j]-lanes[i])>1)continue
   if(Math.abs(j%w-i%w)>1)continue
   seen[j]=1;queue[size++]=j
  }
 }
 for(const p of [...anchors,...tips])if(!seen[index(p)]||lanes[index(p)]!==p.y)
  throw new RoadFailure('ROAD_DISCONNECTED','合并路口后车道未贯通，请调整接点或坡度',xyz(p))
 network.connected=true
}

export function streetId(ctx:SamplingContext,prefix:string,index:number){
 const id='urban-'+prefix+'-'+(index+1)
 let out=id
 const occupied=new Set(ctx.project.objects.map(o=>o.id))
 for(let n=1;occupied.has(out);n++)out=id+'-'+n
 return out
}

export async function planRoads(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,options:PlanOptions={},variant:0|1|2=0):Promise<RoadNetwork>{
 const network:RoadNetwork={roads:[],issues:[],joins:[],deadEnds:[],connected:false}
 const {roads,issues}=network
 const progress=(done:number)=>options.onProgress?.('规划主干路',done,Math.max(1,spec.connections.length-1))
 options.signal?.throwIfAborted()
 progress(0)
 const site=await roadSite(ctx,spec,survey,options)
 try{
  const anchors=endpoints(site,issues)
  let start=anchors[0],end=anchors[1]
  for(const [i,a] of anchors.entries())for(const b of anchors.slice(i+1))
   if(distance(a,b)>distance(start,end)){start=a;end=b}

  async function route(a:Point,b:Point){
   const id=streetId(ctx,'main',roads.length)
   const road=blankRoad(site,id,'主干路 '+(roads.length+1),spec.mainWidth,a,b)
   const result=await align(site,road,true,roads.length?0:variant)
   const {grade,detour}=result
   if(detour)issues.push({level:'info',code:'ROAD_DETOUR',message:road.name+' 已绕行，原因是'+detour,
    point:result.obstacle,id})
   roads.push({id,role:'main',road:result.road,dependsOn:[],grade,...(detour?{detour}:{})})
   site.reserve(result.road)
  }

  await route(start,end)
  progress(1);site.check()
  const rest=anchors.filter(p=>p!==start&&p!==end)
  // Connect each remaining explicit anchor to the nearest compatible station
  // in the draft tree. No edits to the existing road or its locked nodes.
  while(rest.length){
   await site.pause()
   const targets=roads.flatMap(s=>stations(s.road))
   const score=(a:Point,b:Point)=>distance(a,b)+Math.max(0,Math.abs(a.y-b.y)*spec.maxSlope-distance(a,b))*4
   let from=rest[0],nearest=Infinity
   for(const p of rest)for(const q of targets){
    const cost=score(p,q)
    if(cost<nearest){nearest=cost;from=p}
   }
   const choices=targets.sort((a,b)=>score(from,a)-score(from,b))
   if(!same(from,choices[0])){
    let failure:RoadFailure|undefined
    const tried:Point[]=[]
    for(const to of choices){
     if(tried.some(p=>distance(p,to)<spec.mainWidth))continue
     tried.push(to)
     try{await route(from,to);failure=undefined;break}
     catch(e){if(!(e instanceof RoadFailure))throw e;failure??=e}
     if(tried.length>=4)break
    }
    if(failure)throw failure
   }
   rest.splice(rest.indexOf(from),1)
   progress(anchors.length-rest.length-1);site.check()
  }
  if(spec.spacing)await branches(site,network,options,n=>streetId(ctx,'branch',n),variant===2?-1:variant)
  finishNetwork(site,network,anchors)
  site.check()
  return network
 }catch(e){
  site.check()
  if(!(e instanceof RoadFailure))throw e
  return {roads:[],joins:[],deadEnds:[],connected:false,issues:[e.issue()]}
 }
}
