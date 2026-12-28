import {chainage,positionAt,preset,sectionWidth} from '../../engine/graded.ts'
import {portAt,projectOn} from '../../engine/graded-geometry.ts'
import type {Point,Road} from '../../engine/model.ts'
import {GRADES,type RoadGrade,type RoadOptions} from '../../engine/road-types.ts'
import {districtEntries} from '../district-audit'
import {hit,type Project} from '../model'
import type {TerrainGrid} from '../terrain/types'
import type {PlanOptions} from '../urban/types'
import {at,chooseCorridor,distance,frame,make} from './corridors'
import {accessRule} from './graph-access'
import type {Alternative,AutoNetwork,Demand} from './request'
import type {Issue,RouteRequest} from './types'

type AutoResult={roads:Road[],routes:RouteRequest[],issues:Issue[],alternatives:Alternative[]}
const width=(g:RoadGrade)=>sectionWidth(preset(g).section)
const xyz=(p:Point)=>({x:p.x,y:p.y,z:p.z})
const snap=(p:Point)=>({x:Math.round(p.x),y:Math.round(p.y),z:Math.round(p.z)})
const coordinate=(road:Road,s:number)=>xyz(portAt(road,s))
const nearest=(r:Road,p:Point)=>coordinate(r,projectOn(r,p))
const gradeOf=(r:Road)=>r.network!.grade

function terminal(p:Project,target:Demand,grade:RoadGrade){
 if(!target.building)return {tip:xyz(target),entry:xyz(target)}
 const b=p.objects.find(o=>o.id===target.building)
 if(b?.kind!=='building'||b.hidden)throw Error('找不到可见的目标建筑 '+target.building)
 if(target.kind==='freight'&&b.style!=='warehouse')throw Error('货运接点须为仓库入口')
 const entries=districtEntries(b)
 const {door,outside}=entries[Math.floor(entries.length/2)]
 const back=Math.ceil(width(grade)/2)+2
 return {tip:{x:door.x+(outside.x-door.x)*back,z:door.z+(outside.z-door.z)*back,y:b.y},
  entry:{...door,y:b.y}}
}
function cross(road:Road,at:Point){
 const n=road.network!
 if(n.grade==='L1'||n.grade==='L7'||n.grade==='L6')return
 if(n.crossings.some(c=>distance(c,at)<3))return
 n.crossings.push({...at,id:road.id+'-cross-'+n.crossings.length,width:3})
}
function chain(grades:RoadGrade[],start:RoadGrade,last:RoadGrade,length:number){
 const through=grades.filter(g=>g>start&&g<last&&g!=='L7')
 const result:RoadGrade[]=[]
 let previous=start,remaining=length
 for(const g of through){
  const leg=(width(previous)+width(g))/2+3
  const tail=(width(g)+width(last))/2+4
  if(remaining<leg+tail&&accessRule(previous,last)!=='forbidden')continue
  if(accessRule(previous,g)!=='junction'||remaining<leg+3)continue
  result.push(g);previous=g;remaining-=leg
 }
 const rule=accessRule(previous,last)
 if(rule==='forbidden'||rule==='ramp')throw Error(previous+' 无法直连 '+last+'，请启用中间等级并留出过渡路段')
 result.push(last)
 return result
}

/** The through route is fixed first. Secondary corridors only connect to
 * an expressway via signed ramps. Short access streets are demand-driven. */
export async function autoNetwork(p:Project,grid:TerrainGrid,spec:AutoNetwork,options:PlanOptions={}):Promise<AutoResult>{
 const enabled=GRADES.filter(g=>spec.grades[g]),[first]=enabled
 const [a,b,...extra]=spec.connections,targets=spec.targets??[],f=frame(a,b)
 const occupied=new Set(p.objects.map(o=>o.id))
 let k=0
 function uid(){
  let id:string
  do{id='route-'+(spec.seed??1997)+'-'+(++k)}while(occupied.has(id))
  occupied.add(id)
  return id
 }
 const chosen=await chooseCorridor(p,grid,spec,first,uid(),options)
 const {alternatives}=chosen
 const result:AutoResult={roads:[],issues:[],routes:[],alternatives}
 const {roads,issues,routes}=result
 function fail(p:Point,message:string,suggestion?:string){
  issues.push({point:xyz(p),message,suggestion,level:'error',code:'AUTO_ACCESS'})
 }
 const main=chosen.road
 if(!main){
  const issue=alternatives.find(v=>v.strategy===spec.prefer)??alternatives[0]
  fail(issue.point??a,'外部接点间没有通过全断面复核的走廊。'+issue.reason,'查看其他路线的失败位置，调整接点或可用等级')
  return result
 }
 roads.push(main)
 function add(grade:RoadGrade,path:Point[],opts:RoadOptions={}){
  if(roads.length>=256)throw Error('候选道路超过 256 条，请增大间距或减少目标')
  const road=make(p,spec,uid(),path,grade,opts)
  for(const q of road.network!.ports)q.end='end'
  roads.push(road)
  return road
 }
 const mode=first==='L7'?'walk':'vehicle'
 routes.push({id:'external',mode,from:a,to:b,fromRoad:main.id,toRoad:main.id})
 const collectors=new Map<number,Road>()
 const served=new Map<string,{parent:Road,station:number}[]>()
 const walks:{id:string,entry:Point,start:Point,road:string,building?:string,park:boolean}[]=[]
 const spacing=(grade:RoadGrade,fallback:number)=>spec.grades[grade]?.spacing||fallback
 const sideOf=(target:Point)=>f.side(target)>=0?1:-1

 function collector(target:Point):Road{
  if(first!=='L1')return main
  const side=sideOf(target),old=collectors.get(side)
  if(old)return old
  const grade=enabled.find(g=>g==='L2'||g==='L3')
  if(!grade)throw Error('快速路需要 L2 或 L3 作为匝道接收道路')
  const offset=Math.max(Math.ceil((width(first)+width(grade))/2)+6,spacing(grade,36))
  const inset=Math.max(Math.ceil(width(grade)/2)+3,12)
  if(f.length<2*inset+36)throw Error('快速路沿线缺少布置匝道的长度，请延伸两个外部接点')
  if(Math.abs(f.side(target))<offset)throw Error('目标离快速路过近，缺少布置集散道路的空间')
  const left=f.point(inset,side*offset),right=f.point(f.length-inset,side*offset)
  if(![left,right].every(q=>hit(grid.area,q.x,q.z)))throw Error('集散道路超出规划选区，请调整间距')
  const service=add(grade,[left,right],{name:grade+' · 集散道路'})
  const rampGrade=enabled.includes('L3')?'L3':grade
  const sign=f.along(target)>=f.length/2?1:-1
  const origin=sign>0?inset+6:f.length-inset-6
  const merge=origin+sign*Math.min(offset,f.length*.35)
  const start=nearest(main,f.point(origin)),finish=nearest(service,f.point(merge,side*offset))
  const run=distance(start,finish),slope=spec.maxSlope??1/6
  add(rampGrade,[start,finish],{name:'互通匝道',direction:spec.rampDirection??'both',connector:'ramp',lamps:false,
   maxSlope:slope,spans:Math.abs(finish.y-start.y)>2?[{kind:'ramp',from:0,to:run}]:[]})
  collectors.set(side,service)
  return service
 }

 for(const [i,q] of extra.entries())try{
  const parent=collector(q),grade=gradeOf(parent),join=nearest(parent,q)
  const arm=add(grade,[join,q],{name:grade+' · 外部接线 '+(i+3)})
  arm.network!.ports.at(-1)!.end='external'
  const reverse=first==='L1'&&spec.rampDirection==='reverse'
  routes.push({id:'external-'+i,mode,from:reverse?q:a,to:reverse?a:q})
 }catch(e){fail(q,e instanceof Error?e.message:'外部接点无法接通')}

 for(const [i,target] of targets.entries()){
  options.signal?.throwIfAborted()
  options.onProgress?.('连接厂门、住宅和步行目标',i,targets.length)
  const walk=target.kind==='home'||target.kind==='park'
  try{
   const parent=collector(target),base=gradeOf(parent)
   const last=walk?enabled.find(g=>g==='L7')??enabled.find(g=>g==='L6'):
    target.kind==='freight'?enabled.slice().reverse().find(g=>g>='L3'&&g<='L5'):
    enabled.find(g=>g==='L6')??enabled.slice().reverse().find(g=>g>='L3'&&g<='L5')
   if(!last)throw Error(walk?'请启用 L7 步道或 L6 混行路':'请启用 L3–L5 之一接入厂门或院落')
   const {entry,tip}=terminal(p,target,last)
   if(!hit(grid.area,tip.x,tip.z))throw Error('门外接线超出选区')
   let start=nearest(parent,tip),source=parent
   const d=distance(start,tip)
   if(d<2)throw Error('目标与骨干路重叠，无法另设接线')
   // Where nearby lots share a feeder, attach to that feeder instead
   // of duplicating parallel junctions inside the configured spacing.
   const earlier=served.get(parent.id)??[]
   const s=projectOn(parent,start)
   const neighbor=earlier.filter(v=>Math.abs(v.station-s)<spacing(gradeOf(v.parent),0)&&
    accessRule(gradeOf(v.parent),last)!=='forbidden'&&distance(nearest(v.parent,tip),tip)<d-4)
    .sort((a,b)=>distance(nearest(a.parent,tip),tip)-distance(nearest(b.parent,tip),tip))[0]
   if(neighbor){source=neighbor.parent;start=nearest(source,tip)}
   const steps=walk?[last]:chain(enabled,gradeOf(source),last,distance(start,tip))
   if(accessRule(gradeOf(source),steps[0])==='forbidden')throw Error('所选等级不能直接接入目标，请增加过渡等级')
   const weights=steps.map(g=>Math.max(width(g)+2,spacing(g,16)))
   const total=weights.reduce((a,b)=>a+b,0)
   if(walk)cross(source,start)
   let prev=start,cumulative=0,final=source
   for(const [j,g] of steps.entries()){
    cumulative+=weights[j]
    const next=at(start,tip,cumulative/total)
    if(distance(prev,next)<1)throw Error('接线过短，请减少中间等级或调整道路间距')
    final=add(g,[prev,next],{name:g+' · '+({home:'住宅步道',park:'公园步道',freight:'货运接线',village:'乡间接线'})[target.kind]})
    earlier.push({parent:final,station:s})
    prev=next
   }
   served.set(parent.id,earlier)
   if(walk)walks.push({id:'walk-'+i,entry,start,road:final.id,building:target.building,park:target.kind==='park'})
   else{
    const reverse=first==='L1'&&spec.rampDirection==='reverse'
    routes.push({id:'gate-'+i,mode:target.kind==='freight'?'freight':'vehicle',building:target.building,
     from:reverse?entry:a,to:reverse?a:entry,fromRoad:reverse?final.id:main.id,toRoad:reverse?main.id:final.id})
   }
  }catch(e){fail(target,e instanceof Error?e.message:'目标不可达','调整启用等级、目标落点、退距或骨干路方向')}
 }

 for(const w of walks){
  const destination=!w.park?walks.find(v=>v.park):undefined
  routes.push({id:w.id,mode:'walk',from:w.entry,to:destination?.entry??w.start,building:w.building,
   fromRoad:w.road,...(destination?{toRoad:destination.road}:{})})
 }
 // Explicit spacings also lay out the side-street grid when lots have
 // not yet been drawn. Keep the centre corridor clear at the approaches.
 const parents=first==='L1'?[...collectors.values()]:[main]
 for(const road of parents)for(const g of enabled){
  const pitch=spec.grades[g]?.spacing
  if(!pitch||g<=gradeOf(road)||g>'L4'||g<'L3'||accessRule(gradeOf(road),g)!=='junction')continue
  const existing=served.get(road.id)??[],pad=Math.ceil(width(g)/2)+4
  const length=chainage(road)
  if(pitch<2*pad){fail(road.points[0],g+' 的间距不足，请至少留出 '+2*pad+' 格');continue}
  for(let s=pitch;s+pad<length;s+=pitch){
   if(existing.some(v=>Math.abs(v.station-s)<pitch*.6))continue
   const start=coordinate(road,s),q=positionAt(road,s)
   for(const side of [-1,1]){
    const limit=Math.min(pitch,128)
    let end=start
    for(let t=1;t<=limit;t++){
     const pos=snap({x:start.x-q.dz*t*side,y:start.y,z:start.z+q.dx*t*side})
     const {x,z}=pos,c=grid.column(x,z)
     if(!hit(grid.area,x-pad,z-pad)||!hit(grid.area,x+pad,z+pad)||grid.blocked(x,pos.y,z)||
       c.unknown||c.water!==null||c.ground===null||Math.abs(c.ground-pos.y)>2)break
     if(first==='L1'&&Math.abs(f.side(pos))<width(first)/2+pad)break
     end=pos
    }
    if(distance(start,end)>=width(gradeOf(road))/2+pad+4){
     const r=add(g,[start,end])
     r.network!.ports.at(-1)!.end='reserve'
    }
   }
  }
 }
 return result
}
