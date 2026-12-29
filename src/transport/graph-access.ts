import type {Point,Road} from '../../engine/model.ts'
import type {GradedCell,RoadGrade} from '../../engine/road-types.ts'
import type {RouteMode} from './types'

export type AccessRule='ramp'|'junction'|'walk'|'forbidden'
const R='ramp',J='junction',P='walk',X='forbidden'
// Each row is the incoming class. Columns are the outgoing class L1 to L7.
// A ramp entry still needs an actual connector end. A pedestrian entry never
// creates a motor turn, nor does it authorize crossing the carriageway.
export const ACCESS_MATRIX:Readonly<Record<RoadGrade,readonly AccessRule[]>>={
 L1:[R,R,R,X,X,X,X],
 L2:[R,J,J,J,X,X,P],
 L3:[R,J,J,J,J,X,P],
 L4:[X,J,J,J,J,J,P],
 L5:[X,X,J,J,J,J,P],
 L6:[X,X,X,J,J,J,P],
 L7:[X,P,P,P,P,P,P]
}
export function accessRule(from:RoadGrade,to:RoadGrade):AccessRule{
 return ACCESS_MATRIX[from][Number(to.slice(1))-1]
}
export const gradeAccess=(a:Road,b:Road)=>accessRule(a.network?.grade??'L4',b.network?.grade??'L4')

// A shared lane can win an entire strip across an expressway without a
// change of owner. Inspect only contributors merged on this same deck.
export type WalkConflict={id:string,code:'ACCESS_FORBIDDEN'|'UNKNOWN_ROAD'}
export function walkConflict(road:Road,cell:GradedCell,roads:ReadonlyMap<string,Road>):WalkConflict|undefined{
 if(!cell.junction)return
 let missing:string|undefined
 if(!cell.roadIds?.length)missing=road.id
 for(const id of cell.roadIds??[]){
  if(id===road.id)continue
  const other=roads.get(id)
  if(!other)missing??=id
  else if(gradeAccess(road,other)==='forbidden')return {id,code:'ACCESS_FORBIDDEN'}
 }
 if(missing!==undefined)return {id:missing,code:'UNKNOWN_ROAD'}
}
export const xyz=({x,y,z}:Point):Point=>({x,y,z})
export const same=(a:Point,b:Point)=>a.x===b.x&&a.y===b.y&&a.z===b.z
export const position=(a:Point)=>a.x+','+a.y+','+a.z
export const closed=(r:Road)=>same(r.points[0],r.points.at(-1)!)
export const ramp=(r:Road)=>r.network?.connector==='ramp'
export const tip=(r:Road,p:Point)=>!closed(r)&&(same(r.points[0],p)||same(r.points.at(-1)!,p))
export const level=(r:Road,p:Point)=>r.network?.ports.find(q=>same(p,q))?.layer??r.network?.layer??0
export const canWalk=(r:Road)=>r.network?r.network.grade!=='L1'&&r.network.pedestrians:!!r.sidewalk
export const canDrive=(r:Road)=>!r.network||r.network.grade!=='L7'&&r.network.vehicles
export const canHaul=(r:Road)=>canDrive(r)&&(r.network?.freight??true)
export const carries=(r:Road,mode:RouteMode)=>mode==='walk'?canWalk(r):mode==='freight'?canHaul(r):canDrive(r)
export const halfWidth=(r:Road)=>r.network?
 Math.max(...[r.network.section,...r.network.spans.flatMap(s=>s.section?[s.section]:[])].map(b=>b.reduce((d,x)=>d+x.width,0)))/2:
 r.width/2+r.sidewalk

export function continuation(a:Road,b:Road,p:Point){
 if(!tip(a,p)||!tip(b,p))return false
 const away=(r:Road)=>same(r.points[0],p)?r.points[1]:r.points.at(-2)!
 const u=away(a),v=away(b)
 const ax=u.x-p.x,az=u.z-p.z,bx=v.x-p.x,bz=v.z-p.z
 return ax*bz===az*bx&&ax*bx+az*bz<0
}

export function connection(a:Road,b:Road,p:Point):AccessRule{
 const x=a.network?.grade??'L4',y=b.network?.grade??'L4'
 const rule=gradeAccess(a,b)
 if(rule==='forbidden')return rule
 if(ramp(a)||ramp(b)){
  if(rule==='walk'||ramp(a)&&!tip(a,p)||ramp(b)&&!tip(b,p))return 'forbidden'
  return 'ramp'
 }
 // Two inline portions cut at a chunk boundary are one continuous road.
 if(rule==='ramp')return x===y&&continuation(a,b,p)?'junction':'forbidden'
 return rule
}

export function acceptsTurn(a:Road,b:Road,p:Point,mode:RouteMode){
 if(!carries(a,mode)||!carries(b,mode))return false
 if(a.id===b.id)return true
 if(mode==='walk')return true // exclusively on walkable voxels
 const rule=connection(a,b,p)
 if(rule==='forbidden'||rule==='walk')return false
 const turns=a.network?.turns??[]
 if(turns.some(t=>same(t.at,p)&&t.to===b.id&&!t.allow))return false
 // On a roundabout an explicit list of exits overrides the default of
 // treating each connected two-way arm as both an entrance and an exit.
 if(a.network?.shape==='roundabout'&&turns.some(t=>t.allow)&&
   !turns.some(t=>same(t.at,p)&&t.to===b.id&&t.allow))return false
 return true
}
