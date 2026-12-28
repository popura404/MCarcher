import {cityIdentifiers} from './identifiers'
import {gradedRoad} from '../../engine/graded.ts'
import type {Crossing,RoadGrade,RoadOptions} from '../../engine/road-types.ts'
import type {Point,Project,Road} from '../model'
import {applyPalette} from '../transport/edit'
import type {RouteRequest} from '../transport/types'
import type {Connection,PlanIssue,Survey} from '../urban/types'
import type {CityDistrict} from './types'
import type {StreetFrame} from './layout-axis'
import {problem,radius,settingOut} from './layout-corridor'

type Alignment=NonNullable<ReturnType<typeof settingOut>>
type Row={i:number,z:number,left:number,right:number,grade:RoadGrade}
const point=({x,y,z}:Point)=>({x,y,z})

/** Derive a usable frontage from the dry connected part of each street.
 * Only the attached interval is eligible. An isolated remnant on the far
 * side of a protected parcel cannot be sold or used to meet the quota. */
function streetRows(spec:CityDistrict,a:Alignment,variant:number){
 const {area,spacing,city}=spec,{main,axis,dry,margin}=a
 const pitch=variant?Math.max(24,spacing-5):spacing
 const rows:Row[]=[]
 function row(i:number){
  const z=main+i*pitch
  const grade=city.street,r=radius(grade)
  if(z<margin(axis)+r||z+r>area.maxZ||!dry(axis,z,r))return
  function edge(sign:number,limit:number){
   let x=axis
   for(let p=x+sign;(limit-p)*sign>=0;p+=sign){
    if(z<margin(p)+r||!dry(p,z,r))break
    x=p
   }
   return x
  }
  const pins=i?[]:a.south.map(p=>p.x)
  const left=edge(-1,Math.min(a.left,...pins)),right=edge(1,Math.max(a.right,...pins))
  if(left<axis-12||right>axis+12)rows.push({i,z,left,right,grade})
 }
 row(0)
 if(spacing){
  for(let i=-1;main+i*pitch>a.avenueZ;i--)row(i)
  for(let i=1;main+i*pitch<area.maxZ;i++)row(i)
 }
 return rows
}

function streetMaker(project:Project,spec:CityDistrict,issues:PlanIssue[],frame?:StreetFrame){
 const {taken,available}=cityIdentifiers(project,spec.revisit)
 for(const o of project.objects)if(o.kind==='road'&&o.network)
  for(const p of [...o.network.ports,...o.network.crossings])taken.add(p.id)
 function reserve(key:string){
  const id=available(key)
  taken.add(id)
  return id
 }
 const roads:Road[]=[]
 const streetKeys=new Map<string,string>()
 const contacts=frame?spec.connections.map(frame.world):spec.connections
 function street(key:string,name:string,line:Point[],grade:RoadGrade,crossings:Point[],options:RoadOptions={}){
  const id=reserve('city-'+key)
  streetKeys.set(id,key)
  const marked:Crossing[]=crossings.map((p,i)=>({...(frame?frame.world(p):p),id:reserve(id+'-cross-'+i),width:3}))
  let road=gradedRoad(id,frame?line.map(frame.world):line,grade,{name,maxSlope:1/spec.maxSlope,crossings:marked,...options})
  for(const p of road.network!.ports){
   p.id=reserve(p.id)
   p.end=contacts.some(q=>q.x===p.x&&q.y===p.y&&q.z===p.z)?'external':'end'
  }
  try{road=applyPalette(project,road,spec.styles?.road)}
  catch(e){
   issues.push(problem('CITY_ROAD_MATERIAL',e instanceof Error?e.message:'道路材料不可用',line[0],
    '请恢复道路风格所需材料或重新选择风格',id))
  }
  roads.push(road)
  return id
 }
 return {street,roads,streetKeys}
}

/** The alley lands on a local street, never on an arterial. Scan inward
 * until its full width fits between two local streets or a dry lane end. */
function residentialLane(a:Alignment,rows:Row[],spec:CityDistrict,variant:number){
 if(!spec.spacing||spec.city.street==='L3')return
 const main=rows.find(r=>!r.i)!
 const side=spec.zoning?.residential==='west'?-1:1
 const end=side<0?main.left:main.right
 const origin=Math.round(a.axis+(end-a.axis)*(variant ? .67 : .52))
 for(let x=origin;Math.abs(x-a.axis)>30;x-=side){
  const next=rows.find(r=>r.i===1&&x>r.left+6&&x<r.right-6)
  let z=main.z
  const target=next?.z??Math.min(spec.area.maxZ-4,main.z+32)
  while(z<target&&a.dry(x,z+1,2))z++
  if(z-main.z>=20)return {x,z}
 }
}

/** Link loading streets on a second axis where there is room. Trucks can
 * circulate without sharing the residential alley or making a U-turn. */
function serviceLink(a:Alignment,rows:Row[],spec:CityDistrict,variant:number,lane?:{x:number}){
 if(rows.length<2)return
 const west=spec.zoning?.warehouse!=='east'
 const edge=west?Math.max(...rows.map(q=>q.left)):Math.min(...rows.map(q=>q.right))
 const width=Math.abs(edge-a.axis)
 if(width<84)return
 const from=Math.min(...rows.map(q=>q.z)),to=Math.max(...rows.map(q=>q.z))
 const d=west?-1:1
 const r=radius('L5')
 for(let offset=Math.round(width*(variant ? .62 : .52));offset>=40;offset-=4){
  const x=a.axis+offset*d
  if(lane&&Math.abs(lane.x-x)<32||a.south.some(q=>Math.abs(q.x-x)<12))continue
  let z=from
  while(z<=to&&a.dry(x,z,r))z++
  if(z>to)return {x,from,to}
 }
}

export function cityStreets(project:Project,spec:CityDistrict,survey:Survey,variant:number,issues:PlanIssue[],frame?:StreetFrame){
 const a=settingOut(spec,survey,issues,frame)
 if(!a)return
 const {axis,y,main,crossing,walkZ,avenueZ,hub,origin}=a
 const {city}=spec
 const {street,roads,streetKeys}=streetMaker(project,spec,issues,frame)
 const rows=streetRows(spec,a,variant)
 const trunk=rows.find(r=>!r.i)
 if(!trunk){
  issues.push(problem('CITY_NO_STREET','干路无法在指定接点连续展开',hub,'请避开禁建地、水面或未知地基，重新选择接点'))
  return
 }
 const lane=residentialLane(a,rows,spec,variant)
 const service=serviceLink(a,rows,spec,variant,lane)
 const routes:RouteRequest[]=[]
 const fronts=new Map<string,{main:boolean,landing:Point}>()
 const p=(x:number,z:number)=>({x,y,z})
 const both=[-1,1],curb=radius('L3')-1
 const across=(z:number)=>both.map(d=>p(axis+d*curb,z))
 const along=(z:number,grade:RoadGrade)=>both.map(d=>p(axis,z+d*radius(grade)))
 const shared=frame?a.south.filter(pin=>pin.x===axis&&pin.y===y&&pin.z>=avenueZ):[]
 const southEnd=Math.max(...rows.map(r=>r.z),...shared.map(pin=>pin.z))
 const shoreMarks=[...(city.walk?[p(axis,walkZ)]:[]),...along(avenueZ,city.boulevard)]
 // A bridge has its own identity. Removing it leaves the collector and
 // both external approaches in place for the disconnected-route check.
 const landing=p(axis,avenueZ)
 if(crossing)street('bridge',(frame?.north??'北')+'岸跨河桥',[...crossing.points,landing],'L3',
  shoreMarks.filter(q=>q.z<=avenueZ),{spans:[crossing.span]})
 const start=crossing?landing:origin?point(origin):p(axis,city.walk?walkZ:avenueZ)
 const spine=street('collector','工业大道',[start,p(axis,southEnd)],'L3',
  [...shoreMarks.filter(q=>q.z>=start.z),...rows.flatMap(r=>along(r.z,r.grade))])
 const boulevard=street('boulevard',city.water==='none'?'北环大道':'滨河大道',a.avenue,city.boulevard,across(avenueZ))
 const promenade=city.walk?street('promenade',city.water==='none'?'林荫步道':'滨河步道',a.walk,'L7',[]):undefined
 for(const {i,z,left,right,grade} of rows){
  const line=[p(left,z),p(right,z)]
  const marks=across(z).filter(q=>q.x>=left&&q.x<=right)
  if(lane&&(z===main||z===lane.z))marks.push(p(lane.x,z))
  if(service)marks.push(...both.map(d=>p(service.x+d*radius('L5'),z)))
  const side=frame?(i*frame.side>0?'east':'west'):(i>0?'south':'north')
  const key=!i?'main':side+'-'+Math.abs(i)
  const name=!i?'厂前路':(i>0?frame?.south??'南':frame?.north??'北')+'区'+Math.abs(i)+'街'
  const id=street(key,name,line,grade,marks,{lamps:false})
  fronts.set(id,{main:!i,landing:p(axis,z)})
 }
 if(lane)street('lane','住宅里巷',[p(lane.x,main),p(lane.x,lane.z)],'L6',[])
 if(service){
  const {x,from,to}=service
  const marks=rows.flatMap(r=>both.map(d=>p(x,r.z+d*radius(r.grade)))).filter(q=>q.z>=from&&q.z<=to)
  street('yard','厂区联络道',[p(x,from),p(x,to)],'L5',marks)
 }
 function connect(pin:Connection,north:boolean,i:number){
  const base=north?point(origin):p(pin.x,main)
  if(!north&&(pin.x<trunk!.left||pin.x>trunk!.right)){
   issues.push(problem('CITY_PIN_BLOCKED','保留对象、水系或选区边缘阻挡了接入路段',point(pin),
    '请调整街区接点位置或扩大可建范围',pin.roadId))
  }else if(!shared.includes(pin)&&(pin.x!==base.x||pin.z!==base.z)){
   street('link-'+i,'外接支路 '+i,[point(pin),base],'L4',[])
  }else if(pin.y!==base.y){
   issues.push(problem('CITY_PIN_LEVEL','既有接点与设计道路不同高',point(pin),'请延长引道或调整接点',pin.roadId))
  }
  routes.push({id:'connection-'+i,mode:'vehicle',from:point(pin),fromRoad:pin.roadId,to:hub,toRoad:spine})
 }
 spec.connections.forEach((pin,i)=>connect(pin,a.north.includes(pin),i))
 const exportPin=(frame?a.south.find(q=>q.x!==axis||q.z!==main):undefined)??a.south[0]??origin
 if(exportPin&&spec.counts.warehouse)
  routes.push({id:'outbound',mode:'freight',from:hub,fromRoad:spine,to:point(exportPin),toRoad:exportPin.roadId})
 const destination=promenade?p(axis+10,walkZ):p(axis+10,avenueZ+radius(city.boulevard))
 const walkway={to:destination,toRoad:promenade??boulevard}
 return {roads,streetKeys,fronts,routes,spine,walkway,hub,boulevard}
}
