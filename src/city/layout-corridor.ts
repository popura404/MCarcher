import {preset,sectionWidth} from '../../engine/graded.ts'
import type {RoadGrade,RoadSpan} from '../../engine/road-types.ts'
import type {Point} from '../model'
import type {Connection,PlanIssue,Survey} from '../urban/types'
import type {CityDistrict} from './types'

export const radius=(grade:RoadGrade)=>Math.floor(sectionWidth(preset(grade).section)/2)
export function problem(code:string,message:string,point:Point,suggestion:string,id?:string):PlanIssue{
 return {level:'error',stage:'network',code,message,point,suggestion,id}
}

type Shore={north:number,south:number,waterY:number,bank:number}
const at=(x:number,y:number,z:number)=>({x,y,z})

/** Read the designed water and dry approaches, not the control polygon.
 * A bank reserve belongs to the channel and can displace both alignments. */
function shoreline({area,city}:CityDistrict,survey:Survey){
 const {minX,minZ,maxX,maxZ}=area
 const profile:Shore[]=[]
 const elevations=new Map<number,number>()
 for(let x=minX;x<=maxX;x++){
  let north=Infinity,south=-Infinity,waterY=-Infinity
  for(let z=minZ;z<=maxZ;z++){
   const c=survey.at(x,z)
   if(c.water&&city.water!=='none'){
    north=Math.min(north,z)
    south=z
    waterY=Math.max(waterY,c.y??city.waterY)
   }else if(c.y!==null&&!c.blocked)elevations.set(c.y,(elevations.get(c.y)??0)+1)
  }
  let bank=Number.isFinite(south)?south:minZ
  if(Number.isFinite(south)){
   for(let z=south+1;z<=Math.min(maxZ,south+36);z++){
    const c=survey.at(x,z)
    if(c.buffer||c.blocked==='保护区或禁建范围')bank=z
   }
  }
  profile.push({north,south,waterY,bank})
 }
 const y=[...elevations].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0]?.[0]
 function section(x:number,r=0){
  const a=profile.slice(Math.max(0,x-r-minX),Math.min(profile.length,x+r-minX+1))
  return {
   north:Math.min(...a.map(p=>p.north)),south:Math.max(...a.map(p=>p.south)),
   waterY:Math.max(...a.map(p=>p.waterY)),bank:Math.max(...a.map(p=>p.bank))
  }
 }
 return {section,y,wet:profile.some(p=>Number.isFinite(p.north))}
}

/** Keep both abutments and the optional piers outside the widest wet
 * cross-section under the deck. Start and end the bridge in the approaches
 * so its earthworks only need the ordinary two layers of cut/fill. */
function bridge(spec:CityDistrict,start:Connection,shore:Shore,y:number){
 const {x}=start,{north,south,waterY}=shore
 const deck=Math.max(waterY+4,y+3,start.y+3)
 const top=north-12,end=south+6
 const first=top-(deck-start.y)*spec.maxSlope,last=end+(deck-y)*spec.maxSlope
 if(first<start.z||!Number.isFinite(deck)||deck+5>spec.area.maxY)return
 const approach=Math.floor(spec.maxSlope*.8)
 const span:RoadSpan={kind:'bridge',from:top-start.z-approach,to:end-start.z+approach,pierSpacing:8,keepWater:true}
 const points=[at(x,start.y,start.z)]
 if(first>start.z)points.push(at(x,start.y,first))
 points.push(at(x,deck,top),at(x,deck,end),at(x,y,last))
 return {span,points,last}
}

export function settingOut(spec:CityDistrict,survey:Survey,issues:PlanIssue[],frame?:{north:string,south:string}){
 const {area,connections,city}=spec
 const {minX,minZ,maxX,maxZ}=area
 const {section,y,wet}=shoreline(spec,survey)
 const mid=minX+Math.floor((maxX-minX+1)/2),target=connections[0]??at(mid,city.waterY,minZ)
 if(!wet&&city.water!=='none'){
  issues.push(problem('CITY_NO_CHANNEL','设计地表没有可核实的水道',target,
   '请重新勘测河段、核对设计图层或选择不安排水系'))
  return
 }
 if(y===undefined||maxX-minX<48||maxZ-minZ<48){
  issues.push(problem('CITY_NO_GROUND','选区没有足够的可建陆地',target,'请扩大选区并确认有平坦的可建地表'))
  return
 }
 const north:Connection[]=[],south:Connection[]=[]
 for(const p of connections){
  const s=section(p.x)
  if(Number.isFinite(s.north)&&p.z<s.north||
    !wet&&p.z<minZ+(maxZ-minZ)/5&&Math.abs(p.x-mid)<(maxX-minX)/3)north.push(p)
  else south.push(p)
 }
 // A north-bank pin fixes the bridge axis. Without one, keep the
 // collector on the south bank to avoid an unnecessary bridge.
 const origin=north.sort((a,b)=>Math.abs(a.x-mid)-Math.abs(b.x-mid))[0]
 // Several contacts on one cross street can share the collector. Avoid
 // drawing a parallel access road just one block off its centreline.
 const shared=frame&&!origin?south.filter(p=>Math.abs(p.x-mid)<=radius('L3')+radius('L4')&&
  south.some(q=>q!==p&&q.x===p.x&&q.z!==p.z)).sort((a,b)=>Math.abs(a.x-mid)-Math.abs(b.x-mid))[0]:undefined
 const axis=origin?.x??shared?.x??mid
 const bank=section(axis,radius('L3')+1)
 const crossing=origin&&wet?bridge(spec,origin,bank,y):undefined
 if(origin&&wet&&!crossing){
  const side=frame?.north??'北'
  issues.push(problem('CITY_BRIDGE_APPROACH',side+'岸到接点之间没有足够的引桥长度或桥上净空',origin,
   '请下调水位、移动河道或将接点移向'+side+'侧平地',origin.roadId))
  return
 }
 const r=radius(city.boulevard),pad=Math.max(12,r+2)
 const left=minX+pad,right=maxX-pad
 if(axis-left<12||right-axis<12){
  issues.push(problem('CITY_AXIS_EDGE','接点附近没有容纳横断面与过街平台的空间',target,'请扩大选区或将接点移向中部'))
  return
 }
 const offset=city.water==='none'?4:Math.max(7,city.bank+3)
 // Sample a rolling maximum over a full road radius and half a chord.
 // Keep the crossing flat through all shoulders of the collector.
 const shoulder=(x:number)=>section(x,r+9).bank+offset
 const walkZ=Math.max(shoulder(axis),crossing?crossing.last+4:(origin?.z??minZ)+radius('L3')+2)
 const separation=r+6
 const avenueZ=Math.max(minZ+r+2,walkZ+separation)
 const entry=south.sort((a,b)=>a.x-b.x)[0]
 const main=entry?.z??Math.round((avenueZ+maxZ)/2)
 const hub=at(axis,y,main)
 if(main-avenueZ<=r+radius(city.street)+1||main>maxZ-radius(city.street)){
  issues.push(problem('CITY_STREET_SPACE','外部接点、河岸和街区之间没有足够的道路净距',entry??hub,
   '请将'+(frame?.south??'南')+'侧接点移向可建平地，或缩小岸带宽度',entry?.roadId))
  return
 }
 const plateau=11
 function pathZ(x:number){
  const d=Math.abs(x-axis)-plateau
  if(d<=0)return walkZ
  return Math.max(shoulder(x),walkZ-Math.round(d*.45))
 }
 // Keep an existing factory or reserve outside the pavement, including
 // the round caps of a terminated path. Truncate only the obstructed end.
 function dry(x:number,z:number,margin:number){
  for(let i=x-margin;i<=x+margin;i++)for(let j=z-margin;j<=z+margin;j++){
   if(i<minX||i>maxX||j<minZ||j>maxZ)return false
   const c=survey.at(i,j)
   if(c.blocked||c.water||c.y===null||Math.abs(c.y-y)>2)return false
  }
  return true
 }
 function along(sign:number){
  const out:Point[]=[]
  const limit=sign<0?left:right
  for(let x=axis+sign*plateau;;x+=sign*Math.min(16,Math.abs(limit-x))){
   const z=pathZ(x)
   if(!dry(x,z+separation,r+1)||city.walk&&!dry(x,z,2))break
   out.push(at(x,y,z))
   if(x===limit)break
  }
  return out
 }
 const west=along(-1),east=along(1)
 if(!west.length||!east.length){
  issues.push(problem('CITY_BANK_BLOCKED','滨河道路的接入平台受阻',at(axis,y,avenueZ),
   '请核对保护地与水位，调整桥位或岸带宽度'))
  return
 }
 const walk=[...west.reverse(),at(axis,y,walkZ),...east]
 const avenue=walk.map(p=>({...p,z:p.z+separation}))
 function margin(x:number){
  const i=avenue.findIndex(p=>p.x>=x)
  const a=i<0?avenue.at(-1)!:avenue[Math.max(0,i-1)],b=avenue[i]??a
  const z=b.x===a.x?a.z:Math.round(a.z+(b.z-a.z)*(x-a.x)/(b.x-a.x))
  return z+r+3
 }
 return {axis,y,left,right,origin,north,south,crossing,main,hub,walk,avenue,walkZ,avenueZ,margin,dry}
}
