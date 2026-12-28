import {roadPath,type Road} from '../../engine/model.ts'
import {positionAt,projectOn} from '../../engine/graded-geometry.ts'
import {canWalk,halfWidth,position,ramp,tip} from './graph-access'
import type {Junction,NetworkGraph} from './types'

type Curb={side:number,along:number,offset:number,node:Junction}

/** A footpath can stop at the kerb, well short of a street centreline.
 * Keep opposite sidewalks independent. Only a marked crossing acts as
 * an anchor on both sides. Final reachability still requires every voxel. */
export function addCurbLinks(g:NetworkGraph,roads:readonly Road[],crosswalks:Map<Road,Set<Junction>>){
 const byId=new Map(roads.map(r=>[r.id,r]))
 const streets=roads.filter(r=>canWalk(r)&&!ramp(r)&&r.network?.grade!=='L7').map(r=>{
  const {bounds:b}=roadPath(r.points)
  return {road:r,b,pad:halfWidth(r)}
 })
 const links=new Map<Road,Curb[]>(),resolved=new Set<string>()
 for(const node of g.nodes){
  const path=byId.get(node.roads[0])!
  if(node.roads.length!==1||path.network?.grade!=='L7'||!canWalk(path)||!tip(path,node))continue
  for(const {road,b,pad} of streets){
   if(node.layer!==(road.network?.layer??0)||node.y<b.minY||node.y>b.maxY||
      node.x<b.minX-pad||node.x>b.maxX+pad||node.z<b.minZ-pad||node.z>b.maxZ+pad)continue
   const along=projectOn(road,node),p=positionAt(road,along)
   if(Math.round(p.y)!==node.y)continue
   const dx=node.x-p.x,dz=node.z-p.z
   if(Math.abs(dx*p.dx+dz*p.dz)>.71)continue
   const lateral=dz*p.dx-dx*p.dz,side=Math.sign(lateral)
   const section=road.network?.spans.find(s=>along>=s.from&&along<s.to)?.section??road.network?.section
   const band=side>0?section?.at(-1):section?.[0]
   const sidewalk=band?band.kind==='sidewalk'?band.width:0:road.sidewalk
   const radius=section?section.reduce((w,v)=>w+v.width,0)/2:pad
   if(!sidewalk||Math.abs(lateral)>radius||Math.abs(lateral)<radius-sidewalk)continue
   const line=links.get(road)??[]
   line.push({side,along,offset:0,node})
   links.set(road,line)
   node.roads.push(road.id)
   node.kind='sidewalk'
   node.arms=3
   resolved.add(path.id+'@'+position(node))
  }
 }
 if(!links.size)return
 g.issues=g.issues.filter(i=>i.code!=='OPEN_END'||!resolved.has(i.roadId+'@'+position(i.point)))
 for(const [road,stops] of links){
  for(const n of crosswalks.get(road)??[]){
   stops.push({side:0,along:projectOn(road,n),offset:halfWidth(road)-.5,node:n})
  }
  for(const side of [-1,1]){
   const row=stops.filter(t=>!t.side||t.side===side).sort((a,b)=>a.along-b.along)
   for(let i=1;i<row.length;i++){
    const a=row[i-1],b=row[i]
    if(!a.side&&!b.side)continue
    const length=b.along-a.along+a.offset+b.offset
    for(const [from,to] of [[a,b],[b,a]])g.edges.push({
     from:from.node.id,to:to.node.id,roadId:road.id,...(road.network?{grade:road.network.grade}:{}),
     layer:from.node.layer,length,vehicles:false,pedestrians:true,freight:false
    })
   }
  }
 }
}
