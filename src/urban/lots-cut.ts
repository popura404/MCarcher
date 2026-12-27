import type {SamplingContext} from '../agent-sample'
import {span,type Point} from '../model'
import {expand,occupied,onRow,pavement,type FrontageGrid,type Row} from './lots-fronts'
import type {DistrictLot,DistrictSpec,PlanIssue,RoadNetwork} from './types'

export interface Parcel {
 lot:DistrictLot
 row:Row
 // Exact tangent coordinates whose sidewalk has two open cells above it.
 // Kept private to the allocator and never serialized into a project.
 doors:Set<number>
 start:number
}
const MIN=11,DEPTH=21
const feet=({x,y,z}:Point)=>({x,y:y+1,z})

export function approach(r:Row,start:number,width:number,setback:number,doors:Set<number>){
 const mid=start+Math.floor(width/2)
 let door=mid
 for(const u of doors)if(!doors.has(door)||Math.abs(u-mid)<Math.abs(door-mid))door=u
 return {entry:feet(onRow(r,door,setback+1)),sidewalk:feet(onRow(r,door,0))}
}

/** Allocate corners and setbacks once, before deciding the use of any lot.
 * Excluded parcels still own their space so retrying never fills the same
 * hole with a building facing the cross street. */
export async function cutLots(ctx:SamplingContext,spec:DistrictSpec,network:RoadNetwork,
 grid:FrontageGrid,pause:()=>Promise<void>){
 const {setback,gap,area}=spec
 const ceiling=Math.min(area.maxY,ctx.world?.maxY??319),bottom=Math.max(area.minY,ctx.world?.minY??-64)
 const excluded=new Set(spec.excludedLotIds),main=new Set(network.roads.filter(o=>o.role==='main').map(o=>o.id))
 const lots:DistrictLot[]=[],parcels:Parcel[]=[],remnants:DistrictLot[]=[]
 const reasons=new Map<string,{count:number,point:Point}>()
 function skip(reason:string,point:Point){
  const prev=reasons.get(reason)
  if(prev)prev.count++
  else if(reasons.size<24)reasons.set(reason,{count:1,point})
 }
 function parcel(r:Row,start:number,width:number,depth:number,reason?:string){
  const base=span(onRow(r,start,setback+1),onRow(r,start+width-1,setback+depth))
  base.maxY=ceiling
  const id='lot-'+r.front[0]+'-'+base.minX+'-'+base.minZ+'-'+r.y
  const doors=new Set<number>()
  for(let u=start;u<start+width;u++)if(grid.open(onRow(r,u,0),r.roadId))doors.add(u)
  if(!doors.size)reason??='临街入口被路灯或保留对象阻挡'
  const lot:DistrictLot={id,roadId:r.roadId,front:r.front,bounds:base,width,depth,y:r.y,
   ...approach(r,start,width,setback,doors),status:'available'}
  if(reason){
   skip(reason,onRow(r,start,0))
   if(remnants.length<128&&width>=3&&depth>=3)remnants.push({...lot,status:'blocked',reason})
   return
  }
  grid.reserve(expand(base,gap))
  lots.push(lot)
  if(excluded.has(id)){lot.status='excluded';lot.reason='已排除，保留为空地'}
  else parcels.push({lot,row:r,doors,start})
 }

 // For each frontage sample the full strip between it and the next obstacle.
 // When two streets face each other split the available depth fairly, leaving
 // the required free gap between the two rear walls.
 function depthAt(r:Row,u:number){
  const reach=2*DEPTH+gap
  for(let i=1;i<=setback+reach;i++){
   const why=grid.reason(onRow(r,u,i),i>setback)
   if(!why)continue
   const free=Math.max(0,i-setback-1)
   if(free<MIN)return {depth:free,why}
   const split=free>=2*MIN+gap&&why===pavement
   return {depth:Math.min(DEPTH,split?Math.floor((free-gap)/2):free)}
  }
  return {depth:DEPTH}
 }
 function divide(r:Row,from:number,depths:number[]){
  const n=depths.length
  if(!n)return
  if(n<MIN){
   parcel(r,from,n,Math.min(...depths),'尖角或临街净宽不足 11 格')
   return
  }
  // Share the remainder among the lots instead of leaving a useless sliver
  // at every intersection. The frontage number is independent of the quota.
  const count=Math.min(Math.floor((n+gap)/(MIN+gap)),Math.max(1,Math.round((n+gap)/(24+gap))))
  const free=n-gap*(count-1)
  for(let i=0;i<count;i++){
   const start=i*gap+Math.floor(i*free/count)
   const end=i*gap+Math.floor((i+1)*free/count)
   parcel(r,from+start,end-start,Math.min(...depths.slice(start,end)))
  }
 }
 const rows=grid.rows.sort((a,b)=>Number(main.has(b.roadId))-Number(main.has(a.roadId))||
  (b.to-b.from)-(a.to-a.from))
 for(const [i,r] of rows.entries()){
  if(!(i%16))await pause()
  if(r.y<bottom||r.y+7>ceiling){
   skip('地块标高或屋顶净空不足',onRow(r,r.from,0));continue
  }
  if(r.to-r.from+1<3){skip('尖角或临街净宽不足 11 格',onRow(r,r.from,0));continue}
  let start=r.from,depths:number[]=[]
  let shallow=0,minimum=MIN
  function finish(u:number){
   if(shallow>=3)parcel(r,u-shallow,shallow,minimum,'地块进深不足 11 格')
   shallow=0;minimum=MIN
  }
  for(let u=r.from;u<=r.to;u++){
   const {depth,why}=depthAt(r,u)
   if(depth>=MIN){finish(u);depths.push(depth);continue}
   divide(r,start,depths)
   if(why)skip(why,onRow(r,u,0))
   if(depth>=3){shallow++;minimum=Math.min(minimum,depth)}
   else finish(u)
   start=u+1;depths=[]
  }
  finish(r.to+1)
  divide(r,start,depths)
 }
 // Draw a few real residual strips, never on top of a parcel awarded later
 // to a crossing street. Other skips remain grouped with their locations.
 for(const l of remnants){
  const b=l.bounds
  let free=true
  for(let x=b.minX;x<=b.maxX&&free;x++)for(let z=b.minZ;z<=b.maxZ;z++)
   if(grid.reason({x,y:b.minY,z},true)){free=false;break}
  if(free){lots.push(l);grid.reserve(b)}
 }
 const issues:PlanIssue[]=[]
 if(!rows.length)issues.push({code:'LOT_NO_FRONTAGE',level:'info',point:network.roads[0]?.road.points[0],
  message:'未找到可用的人行道临街边，请检查道路层叠和隐藏道路占用。'})
 for(const [id,{count,point}] of reasons){
  if(id===occupied||id===pavement)continue
  issues.push({code:'LOT_SKIPPED',level:'info',point,message:id+'，已避开 '+count+' 处临街位置'})
 }
 return {lots,parcels,issues,main}
}
