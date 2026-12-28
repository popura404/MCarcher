import {positionAt} from '../../engine/graded-geometry.ts'
import {columnKey,fault,sides,type Deck,type Reach,type Site} from './structures-site'

export type Side={d:Deck,x:number,z:number,bottom:number,top:number,roof:number,portal:boolean}

/** Trace the actual discrete boundary. Offsetting the original centre line
 * leaves holes at diagonals, width changes, bends and one-block gradients.
 * Retain separate rings at a self-crossing on a different vertical level. */
export function contour(site:Site,reach:Reach,bore:boolean){
 const rim=new Map<number,Side[]>()
 const {road,from,to}=reach
 for(const d of reach.cells){
  let p:ReturnType<typeof positionAt>|undefined
  for(const [dx,dz] of sides){
   const x=d.x+dx,z=d.z+dz
   const adjacent=site.at(x,z).find(c=>Math.abs(d.y-c.y)<=1)
   const nearEnd=Math.min(d.along-from,to-d.along)<1.5
   if(adjacent){
    if(bore&&!nearEnd&&adjacent.structure!=='tunnel')
     site.fail(d,fault('ROAD_TUNNEL_OPEN','隧道侧壁被其他道路切开',{x,y:d.y,z},
      '请设置独立洞口并保留完整衬砌'))
    continue
   }
   p??=positionAt(road,d.along)
   const s=d.along+(x-p.x)*p.dx+(z-p.z)*p.dz
   if(nearEnd&&(s<from-.01||s>to+.01)){
    // Never close an exit with a transverse wall. A free-standing portal
    // also needs a clear first step outside its last painted surface.
    if(bore)site.keepExit(d,x,z)
    continue
   }
   const k=columnKey(x,z),list=rim.get(k)??[]
   const beside=list.find(r=>d.y>=r.bottom-1&&d.y<=r.top+1)
   if(!beside){
    list.push({x,z,d,bottom:d.y,top:d.y,roof:d.y+d.clearance+1,portal:nearEnd})
    rim.set(k,list)
   }else{
    beside.bottom=Math.min(beside.bottom,d.y)
    beside.top=Math.max(beside.top,d.y)
    beside.roof=Math.max(beside.roof,d.y+d.clearance+1)
    beside.portal||=nearEnd
   }
  }
 }
 return [...rim.values()].flat()
}
