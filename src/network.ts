import {snapPort} from '../engine/graded-geometry.ts'
import {valid,limit,type Item,type Point,type Road} from './model'
const same=(a:Point,b:Point)=>a.x===b.x&&a.z===b.z&&a.y===b.y
export type Join={point:Point,road:string,segment?:number}
function projection(q:Point,a:Point,b:Point,graded=false){
 const dx=b.x-a.x,dz=b.z-a.z
 const u=limit(((q.x-a.x)*dx+(q.z-a.z)*dz)/(dx*dx+dz*dz||1),0,1)
 if(graded)return snapPort(a,b,u)
 return {x:Math.round(a.x+u*dx),y:a.y+Math.round(u*(b.y-a.y)),z:Math.round(a.z+u*dz)}
}
/** Prefer a nearby control point to a new connection on the middle of a lane. */
export function nearestJoin(items:Item[],q:Point,radius:number,ignore=''):Join|undefined{
 let best:Join|undefined,closest=radius
 const roads=items.filter(o=>o.kind==='road'&&!o.hidden&&o.id!==ignore) as Road[]
 for(const o of roads)for(const t of o.points){
  if(o.network&&t.y!==q.y)continue
  const d=Math.hypot(t.x-q.x,t.z-q.z)
  if(d<=closest){best={point:t,road:o.id};closest=d}
 }
 if(best)return best
 for(const o of roads)for(let i=1;i<o.points.length;i++){
  const a=o.points[i-1],b=o.points[i],p=projection(q,a,b,!!o.network)
  if(o.network&&p.y!==q.y)continue
  const d=Math.hypot(p.x-q.x,p.z-q.z)
  if(d<closest&&!same(p,a)&&!same(p,b)){closest=d;best={point:p,road:o.id,segment:i-1}}
 }
 return best
}
/** Only subdivide explicitly snapped edges. Preserve unrelated overpasses. */
export function connect(items:Item[],links:Join[]):Item[]{
 const groups=new Map<string,Join[]>()
 for(const j of links){
  if(j.segment===undefined)continue
  if(!groups.has(j.road))groups.set(j.road,[])
  groups.get(j.road)!.push(j)
 }
 if(!groups.size)return items
 return items.map(o=>{
  if(o.kind!=='road'||o.network||o.locked||!groups.has(o.id))return o
  const next=[o.points[0]],links=groups.get(o.id)!
  for(let i=1;i<o.points.length;i++){
   const a=o.points[i-1],b=o.points[i]
   const dist=(p:Point)=>Math.hypot(p.x-a.x,p.z-a.z)
   for(const {point} of links.filter(j=>j.segment===i-1).sort((l,r)=>dist(l.point)-dist(r.point))){
    if(!same(point,next.at(-1)!)&&!same(point,b)&&same(projection(point,a,b),point))next.push(point)
   }
   next.push(b)
  }
  return valid({...o,points:next})
 })
}
/** Atomic junction move across roads sharing exactly the same XYZ control point. */
export function moveJunction(items:Item[],road:Road,index:number,p:Point,sync=true):Item[]{
 const before=road.points[index]
 if(!before)throw Error('找不到选中路点')
 return items.map(o=>{
  if(o.kind!=='road'||o.hidden||(o.id!==road.id&&!sync))return o
  if(o.id!==road.id&&!o.points.some(t=>same(t,before)))return o
  if(o.network)throw Error('分级道路须在多级道路面板中调整接点')
  if(o.locked)throw Error('交会道路已锁定。按 Alt 拖动可只移动当前路点')
  const points=o.points.map((t,i)=>o.id===road.id?(i===index||sync&&same(t,before)?p:t):same(t,before)?p:t)
  return valid({...o,points})
 })
}
