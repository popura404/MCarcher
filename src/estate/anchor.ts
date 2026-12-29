import {generate,type Emit,type Road} from '../../engine/index.ts'
import {roadBudget} from '../agent-sample'
import {checkRange} from '../design-limits'
import {bounds,touches,type Bounds,type Project} from '../model'
import type {DistrictSpec} from '../urban/types'
import {estateLayout} from './layout'
import {estateAxes} from './perimeter'
import type {EstateSpec,RectXZ} from './types'

// Starting sizes for a 17 × 17 home. Only the real layout with the
// requested buildings, clearance, green space and gates can win.
const sizes=[[2,56,48],[4,72,64],[6,96,72],[8,112,80],[12,128,112],[16,160,128],[24,192,160],[32,224,192]]
type Anchor={x:number,z:number}

/** The request is replaced by the selected fixed rectangle before review.
 * A revision or reopening never runs a search. */
export function anchorEstate(project:Project,base:DistrictSpec,{x,z}:Anchor,parse:(b:RectXZ)=>EstateSpec){
 if(project.world)throw Error('住宅小区 v1 仅支持未关联存档的平地工程')
 const {area,counts:{residential:n}}=base
 const [,width,depth]=sizes.find(([max])=>n<=max)!
 const roads:Road[]=[],charge=roadBudget(4000000)
 // Include the one read-only cell beyond each face allowed by publicWalks.
 const clip={...area,minX:area.minX-1,minZ:area.minZ-1,maxX:area.maxX+1,maxZ:area.maxZ+1}
 const stride=clip.maxX-clip.minX+1,rows=clip.maxZ-clip.minZ+1
 const index=(x:number,z:number)=>(z-clip.minZ)*stride+x-clip.minX
 const occupied=new Int32Array(stride*rows),names=['']
 let work=0,attempts=0
 function spend(cost:number){
  if((work+=cost)>4000000)throw Error('锚点选址达到采样预算，本次未找到院界，请缩小选区或指定固定院界')
 }
 // The ground survey reserves whole columns under retained objects.
 // For streets, use the real raster so bends leave their interior free.
 function reserve(b:Bounds,id:string){
  if(!touches(clip,b))return
  const first=Math.max(clip.minX,b.minX),last=Math.min(clip.maxX,b.maxX)
  const tag=names.push(id)-1
  for(let v=Math.max(clip.minZ,b.minZ);v<=Math.min(clip.maxZ,b.maxZ);v++){
   spend(last-first+1)
   occupied.fill(tag,index(first,v),index(last,v)+1)
  }
 }
 for(const zone of project.zones)reserve(zone,'保护区 '+zone.id)
 for(const box of base.noBuild)reserve(box,'禁建区')
 for(const o of project.objects){
  if(o.kind==='road'&&!o.hidden)roads.push(o)
  else reserve(bounds(o),'已有对象 '+o.id)
 }
 const tags=new Map(roads.map(o=>[o.id,names.push('已有道路 '+o.id)-1]))
 const sidewalks=new Map<number,string>()
 let tag=0
 const emit:Emit=(u,_,v)=>{
  spend(1)
  occupied[index(u,v)]||=tag
 }
 emit.source=id=>{tag=tags.get(id)!}
 emit.roadSurface=p=>{
  const i=index(p.x,p.z)
  if(p.y===project.ground&&p.kind==='sidewalk'&&occupied[i]===tags.get(p.roadId))sidewalks.set(i,p.roadId)
 }
 charge(roads,clip)
 generate(roads,emit,clip)
 const at=(u:number,v:number)=>names[occupied[index(u,v)]]
 if(at(x,z))throw Error('锚点 ('+x+', '+z+') 与'+at(x,z)+'重叠，本次未找到可用院界')

 // Every rectangle contains the anchor. The nearest blocked cells on the
 // two centre lines therefore bound its possible extent in each axis.
 let left=x,right=x,top=z,bottom=z
 while(left>area.minX&&!at(left-1,z))left--
 while(right<area.maxX&&!at(right+1,z))right++
 while(top>area.minZ&&!at(x,top-1))top--
 while(bottom<area.maxZ&&!at(x,bottom+1))bottom++
 function align(lo:number,hi:number,centre:number,size:number){
  const min=Math.max(lo,centre-size+1),max=Math.min(hi-size+1,centre)
  return [Math.max(min,Math.min(max,centre-Math.floor(size/2))),min,max]
 }
 const seen=new Set<string>(),tried=new Set<string>()
 function* candidates(){
  for(const scale of [1,1.25,1.5,2]){
   const shapes=[[width,depth],[depth,width]].map(([w,d])=>
    [Math.min(Math.ceil(w*scale),right-left+1),Math.min(Math.ceil(d*scale),bottom-top+1)])
   for(const [a,b] of shapes.sort(([w,d],[u,v])=>u*v-w*d)){
    const xs=align(left,right,x,a),zs=align(top,bottom,z,b)
    for(const [i,j] of [[0,0],[1,0],[2,0],[0,1],[0,2],[1,1],[2,1],[1,2],[2,2]]){
     const minX=xs[i],minZ=zs[j],key=[minX,minZ,a,b].join()
     if(seen.has(key))continue
     seen.add(key)
     tried.add(a+'×'+b)
     yield {minX,minZ,maxX:minX+a-1,maxZ:minZ+b-1}
    }
   }
  }
 }
 let reason=''
 search:for(const boundary of candidates()){
  const {minX,minZ,maxX,maxZ}=boundary
  for(let v=minZ;v<=maxZ;v++){
   spend(maxX-minX+1)
   for(let u=minX;u<=maxX;u++)if(at(u,v)){
    reason||=at(u,v)+' ('+u+', '+v+')'
    continue search
   }
  }
  if(attempts===32)break
  attempts++
  // Charge all attempts to one search budget. The original gate checks
  // and the final block audit keep their independent limits.
  charge(roads,area)
  spend(project.objects.length+project.zones.length+base.noBuild.length)
  try{
   const estate=parse(boundary)
   const inset=2*estate.wall.thickness
   const w=maxX-minX+1,d=maxZ-minZ+1
   const free=(w-inset)*(d-inset)-n*estate.building.width*estate.building.depth
   if(free*100<estate.greenReservePercent*w*d){
    reason='扣除围墙与住宅后无法预留 '+estate.greenReservePercent+'% 绿地'
    continue
   }
   const primary=estate.gates.find(g=>g.required&&g.use!=='vehicle')!
   const road=roads.find(o=>o.id===primary.targetRoadIds[0])!
   const layout=estateLayout({...base,estate},project.ground,road,roads)
   for(const o of layout.items)checkRange(o,project,area)
   // Check the exterior walk across its full width. The read-only
   // sidewalk itself may be one cell beyond the selection.
   const half=(estate.walk?.mainWidth??3)>>1
   for(const [i,gate] of estate.gates.entries()){
    const {at:point,reach,outward}=estateAxes(estate,gate),target=layout.targets[i]
    const end=outward(target.x,target.z)
    for(let v=reach;v<=end;v++)for(let u=gate.offset-half;u<=gate.offset+half;u++){
     const p=point(u,v)
     if(v===end&&sidewalks.get(index(p.x,p.z))===gate.targetRoadIds[0])continue
     const conflict=at(p.x,p.z)
     if(conflict)throw Error('院门 '+gate.key+' 接驳与'+conflict+'重叠 ('+p.x+', '+p.z+')')
     if(v===end)throw Error('院门 '+gate.key+' 接驳处缺少指定道路的人行道')
    }
   }
   return estate
  }catch(e){
   if(!(e instanceof Error))throw e
   reason=e.message
  }
 }
 throw Error('锚点选址本次未找到可放置 '+n+' 栋的院界，已试 '+[...tried].join('、')+'。'+reason+'。请调整锚点、扩大选区或减少栋数')
}
