import type {Point,Road} from '../../engine/model.ts'
import {projectOn} from '../../engine/graded-geometry.ts'
import type {Issue,Junction,NetworkGraph} from './types'
import {canDrive,canHaul,canWalk,closed,connection,position,ramp,same,tip,xyz} from './graph-access'
import {contacts,distance} from './graph-geometry'
import {addCurbLinks} from './graph-sidewalk'

function armKind(a:number[]){
 if(a.length<=2)return a.length===1?'open':'join'
 const opposite=a.some((x,i)=>a.some((y,j)=>i<j&&Math.cos(x-y)<-.999))
 if(a.length===3)return opposite?'T':'Y'
 if(a.length===4)return a.every(x=>a.every(y=>Math.abs(Math.sin(2*(x-y)))<.01))?'cross':'skew'
 return 'multi'
}

function direction(r:Road,forward:boolean){
 const d=r.network?.direction
 return !d||d==='both'||d===(forward?'forward':'reverse')
}

/** Check the horizontal run, not the sum of the Manhattan steps made
 * during rasterisation. Integer steps on a curved incline are not grades. */
function slope(road:Road,length:number):Issue|undefined{
 const n=road.network
 if(!n)return
 const {controls:c,maxSlope}=n
 let missing=0,at=c.at(-1)!,required=0
 function check(a:Point,b:Point,run:number){
  const rise=Math.abs(a.y-b.y)
  if(!rise)return
  const need=maxSlope?rise/maxSlope:Infinity
  const shortage=Math.ceil(need-run-1e-7)
  if(shortage>missing){missing=shortage;required=Math.ceil(need-1e-7);at=b}
 }
 check(road.points[0],road.points.at(-1)!,length)
 if(n.shape==='line'){
  for(let i=1;i<c.length;i++)check(c[i-1],c[i],distance(c[i-1],c[i]))
 }else if(n.shape!=='circle'&&n.shape!=='roundabout'){
  // Curves round to integer heights at intermediate samples. Compare
  // original profile controls using horizontal distance along the curve.
  let cursor=0,along=0,prior=0
  for(let i=1;i<c.length;i++){
   const control=c[i]
   let s=length
   if(n.shape==='rounded')s=projectOn(road,control)
   else{
    while(cursor+1<road.points.length){
     cursor++
     along+=distance(road.points[cursor-1],road.points[cursor])
     if(same(road.points[cursor],control))break
    }
    s=along
   }
   check(c[i-1],control,s-prior)
   prior=s
  }
  if(n.shape==='loop')check(c.at(-1)!,c[0],length-prior)
 }
 if(!missing)return
 const what=ramp(road)?'匝道':'路段'
 return {code:ramp(road)?'RAMP_SLOPE':'ROAD_SLOPE',level:'error',roadId:road.id,point:xyz(at),
  message:what+(Number.isFinite(missing)?'坡度过大，水平路程至少需要 '+required+' 格，还差 '+missing+' 格':'已限制为水平，无法改变标高'),
  ...(Number.isFinite(missing)?{shortfall:missing}:{}),suggestion:'延长水平路程、调整接点标高或提前起坡'}
}

export function buildGraph(input:readonly Road[]):NetworkGraph{
 const roads=input.filter(r=>!(r as Road&{hidden?:boolean}).hidden)
 const g:NetworkGraph={nodes:[],edges:[],issues:[]}
 const {points,lengths}=contacts(roads)
 const blocked=new Set<Road>(),used=new Set<string>()
 const line=new Map<Road,{node:Junction,along:number}[]>()
 const crosswalks=new Map<Road,Set<Junction>>()
 for(const r of roads){
  line.set(r,[])
  const issue=slope(r,lengths.get(r)!)
  if(issue){blocked.add(r);g.issues.push(issue)}
 }
 for(const {p,layer,stops} of points){
  const incident=[...new Set(stops.map(s=>s.road))].sort((a,b)=>a.id.localeCompare(b.id))
  const components=incident.map((_,i)=>i)
  // Split a coincident illegal contact into separate vertices. A permitted
  // third arm still needs a real traversal between two different turns.
  for(let i=0;i<incident.length;i++)for(let j=i+1;j<incident.length;j++){
   const a=incident[i],b=incident[j]
   if(connection(a,b,p)==='forbidden'&&connection(b,a,p)==='forbidden'){
    g.issues.push({code:'ACCESS_FORBIDDEN',level:'error',roadId:a.id,objectId:b.id,point:xyz(p),
     message:a.name+' 与 '+b.name+' 不允许在此直接接入',
     suggestion:'改用允许的过渡道路、匝道端点或分层跨越'})
   }else{
    const replace=components[j]
    for(let k=0;k<components.length;k++)if(components[k]===replace)components[k]=components[i]
   }
  }
  for(const c of new Set(components)){
   const members=incident.filter((_,i)=>components[i]===c),r=members[0]
   const entries=stops.filter(s=>members.includes(s.road))
   const a:number[]=[]
   for(const s of entries)for(const t of s.angles)if(!a.some(b=>Math.cos(t-b)>1-1e-8))a.push(t)
   let kind=armKind(a)
   const port=r.network?.ports.find(q=>same(p,q))
   const crossing=members.length===1?entries.find(s=>s.crossing)?.crossing:undefined
   if(members.some(m=>m.network?.shape==='roundabout'))kind='roundabout'
   else if(members.length===1&&closed(r)&&a.length<=2)kind='loop'
   else if(members.length===1&&tip(r,p)&&a.length<=1){
    kind=port?.end??'open'
    if(kind==='open')g.issues.push({code:'OPEN_END',level:'warning',message:r.name+' 端点未连接',
     point:xyz(p),roadId:r.id,suggestion:'接入邻路，或标明外部接入、预留延伸、合法尽端及回车场'})
   }else if(crossing)kind='crossing'
   const portIds=[...new Set(entries.map(s=>s.port).filter((id):id is string=>!!id))]
   const base=portIds.length===1?portIds[0]:crossing??'J:'+position(p)+'@'+layer
   let id=base
   for(let i=2;used.has(id);i++)id=base+'#'+i
   used.add(id)
   const node:Junction={...p,layer,id,roads:members.map(r=>r.id),kind,arms:a.length}
   g.nodes.push(node)
   for(const {road,along,crossing} of entries){
    line.get(road)!.push({node,along})
    if(crossing){
     const group=crosswalks.get(road)??new Set<Junction>()
     group.add(node);crosswalks.set(road,group)
    }
   }
  }
 }
 for(const [road,stops] of line){
  stops.sort((a,b)=>a.along-b.along)
  const n=road.network
  if(n?.shape==='roundabout'&&!stops.some(s=>s.node.roads.length>1))
   g.issues.push({code:'ROUNDABOUT_ACCESS',level:'warning',roadId:road.id,point:xyz(road.points[0]),message:'环岛尚未指定出入口'})
  for(const t of n?.turns??[])if(!stops.some(s=>same(t.at,s.node)&&s.node.roads.includes(t.to)))
   g.issues.push({code:'TURN_TARGET',level:'warning',roadId:road.id,objectId:t.to,point:xyz(t.at),message:'转向目标不在同层交点，请重新选择接入道路'})
  if(blocked.has(road))continue
  for(let i=1;i<stops.length;i++){
   const a=stops[i-1],b=stops[i],length=b.along-a.along
   if(length<1e-7)continue
   for(const forward of [true,false]){
    const vehicles=direction(road,forward)&&canDrive(road),pedestrians=canWalk(road)
    if(!vehicles&&!pedestrians)continue
    g.edges.push({from:(forward?a:b).node.id,to:(forward?b:a).node.id,roadId:road.id,
     ...(n?{grade:n.grade}:{}),length,layer:n?.layer??0,vehicles,pedestrians,freight:vehicles&&canHaul(road)})
   }
  }
 }
 addCurbLinks(g,roads,crosswalks)
 return g
}
