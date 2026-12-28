import {chainage,gradedRoad,preset,sectionWidth} from '../../engine/graded.ts'
import type {RoadGrade,RoadOptions,RoadSpan} from '../../engine/road-types.ts'
import type {Bounds,Point,Road} from '../../engine/model.ts'
import {detour} from '../detour'
import {bounds,hit,touches,type Project} from '../model'
import {supportsTerrain} from '../terrain/foundation'
import {materialResolver} from '../terrain/properties'
import type {TerrainGrid} from '../terrain/types'
import type {PlanOptions} from '../urban/types'
import {applyPalette} from './edit'
import {buildGraph} from './graph-topology'
import {buildStructures} from './structures'
import type {Alternative,AutoNetwork,Strategy} from './request'

export const distance=(a:Point,b:Point)=>Math.hypot(b.x-a.x,b.z-a.z)
export const at=(a:Point,b:Point,t:number)=>({
 x:Math.round(a.x+(b.x-a.x)*t),z:Math.round(a.z+(b.z-a.z)*t),y:Math.round(a.y+(b.y-a.y)*t)
})
export function frame(a:Point,b:Point){
 const length=distance(a,b),dx=(b.x-a.x)/length,dz=(b.z-a.z)/length
 return {length,along:(q:Point)=>(q.x-a.x)*dx+(q.z-a.z)*dz,side:(q:Point)=>(q.z-a.z)*dx-(q.x-a.x)*dz,
  point:(s:number,l=0,y?:number)=>({x:Math.round(a.x+s*dx-l*dz),z:Math.round(a.z+s*dz+l*dx),
   y:y??Math.round(a.y+(b.y-a.y)*s/length)})}
}
export function make(p:Project,auto:AutoNetwork,id:string,points:Point[],grade:RoadGrade,options:RoadOptions={}){
 const name=grade+' · '+preset(grade).name
 const road=gradedRoad(id,points,grade,{name,maxSlope:auto.maxSlope,...options})
 return applyPalette(p,road,auto.grades[grade]?.style)
}
function relief(grid:TerrainGrid,a:Point,b:Point,r:number){
 const f=frame(a,b)
 let stream=Infinity,bank=-1,water=-Infinity,over=-1,mountain=Infinity
 for(let i=0;i<=Math.ceil(f.length);i++)for(let l=-r;l<=r;l++){
  const q=f.point(i,l)
  if(!hit(grid.area,q.x,q.z))continue
  const c=grid.column(q.x,q.z)
  if(c.water!==null||c.ground!==null&&q.y-c.ground>2){
   stream=Math.min(stream,i);bank=Math.max(bank,i)
   if(c.water!==null)water=Math.max(water,c.water)
  }
  if(c.ground!==null&&c.ground-q.y>2){
   mountain=Math.min(mountain,i);over=Math.max(over,i)
  }
 }
 return {f,stream,bank,water,over,mountain}
}

/** Compact the unsafe mask into maximal equal runs. Reuse the existing
 * capsule/visibility solver to test whole segments, including diagonals. */
function around(grid:TerrainGrid,road:Road,options:PlanOptions){
 const {minX,maxX,minZ,maxZ,minY,maxY}=grid.area
 const resolve=materialResolver(grid.catalog?.blocks)
 const [a,b]=road.points,f=frame(a,b)
 const horizontal:Bounds[]=[]
 let previous=new Map<string,Bounds>()
 for(let z=minZ;z<=maxZ;z++){
  options.signal?.throwIfAborted()
  if(!((z-minZ)%64))options.onProgress?.('寻找绕行走廊',z-minZ,maxZ-minZ+1)
  const next=new Map<string,Bounds>()
  let start:number|undefined
  for(let x=minX;x<=maxX+1;x++){
   if(x<=maxX){
    const c=grid.column(x,z),s=Math.max(0,Math.min(f.length,f.along({x,y:0,z})))
    const y=a.y+Math.round((b.y-a.y)*s/f.length),g=c.ground
    const bad=c.unknown||g===null||c.water!==null||Math.abs(g-y)>2||grid.blocked(x,y,z)||
     grid.blocked(x,y+2,z)||!supportsTerrain(resolve(grid.block(x,g,z)??'minecraft:air'),!!grid.role?.(x,g,z))
    if(bad){start??=x;continue}
   }
   if(start===undefined)continue
   const key=start+':'+x
   const old=previous.get(key)
   const box=old??{minX:start,maxX:x-1,minZ:z,maxZ:z,minY,maxY}
   if(old)old.maxZ=z
   else horizontal.push(box)
   next.set(key,box);start=undefined
  }
  previous=next
 }
 // Bound the visibility search to the selected site.
 const border=[
  {minX:minX-2,maxX:minX-2,minZ:minZ-2,maxZ:maxZ+2},
  {minX:maxX+2,maxX:maxX+2,minZ:minZ-2,maxZ:maxZ+2},
  {minZ:minZ-2,maxZ:minZ-2,minX:minX-2,maxX:maxX+2},
  {minZ:maxZ+2,maxZ:maxZ+2,minX:minX-2,maxX:maxX+2}
 ]
 const path=detour(road,0,horizontal.concat(border.map(r=>({...r,minY,maxY}))),1)
 if(path.length<=2)throw Error('直达走廊已畅通，无需绕行')
 if(path.length>512)throw Error('绕行折点过多，请分段或改用跨越')
 return path
}

function crossing(profile:ReturnType<typeof relief>,a:Point,b:Point,slope:number,keepWater:boolean){
 const {stream,bank,water,f}=profile
 if(bank<0)throw Error('沿线没有水道或需要跨越的低地')
 const start=stream-3,end=bank+3
 if(start<=0||end>=f.length)throw Error('两端缺少独立旱岸，请将外部接点向外延伸')
 const height=Math.max(a.y,b.y,water+4)
 const run1=Math.ceil((height-a.y)/slope),run2=Math.ceil((height-b.y)/slope)
 const shortage=Math.max(run1-start,run2-f.length+end)
 if(shortage>0)throw Error('引桥还差 '+Math.ceil(shortage)+' 格才能满足坡度，请延伸接点或抬高路面')
 const up=f.point(start,0,height),down=f.point(end,0,height)
 const points=[a,up,down,b]
 const left=distance(a,up),right=left+distance(up,down),length=right+distance(down,b)
 // Start the superstructure on dry ground before the fill allowance
 // runs out. Carry the guardrails and deck through the ramps.
 const from=Math.min(left,run1?Math.max(0,left/(height-a.y)):left)
 const to=length-Math.min(length-right,run2?Math.max(0,(length-right)/(height-b.y)):length-right)
 return {points,spans:[{from,to,kind:'bridge',pierSpacing:16,keepWater} as RoadSpan]}
}

export async function chooseCorridor(p:Project,grid:TerrainGrid,auto:AutoNetwork,grade:RoadGrade,id:string,options:PlanOptions){
 const [a,b]=auto.connections,d=preset(grade),width=sectionWidth(d.section)
 const profile=relief(grid,a,b,Math.ceil(width/2)+1)
 const strategies:Strategy[]=['direct','detour','bridge','tunnel']
 const alternatives:Alternative[]=[],available:{road:Road,option:Alternative}[]=[]
 const neighbors=p.objects.filter((o):o is Road=>o.kind==='road'&&!o.hidden&&touches(bounds(o),grid.area))
 const trunk=make(p,auto,id,[a,b],grade)
 for(const [i,strategy] of strategies.entries()){
  options.onProgress?.('比较直达、绕行、桥跨和隧道',i,strategies.length)
  await new Promise<void>(done=>setTimeout(done,0))
  options.signal?.throwIfAborted()
  const option:Alternative={strategy,feasible:false,length:0,cut:0,fill:0,piers:0,structures:0,cost:0}
  alternatives.push(option)
  try{
   let path=[a,b],spans:RoadSpan[]=[]
   if(strategy==='detour')path=around(grid,trunk,options)
   if(strategy==='bridge'){
    const cross=crossing(profile,a,b,auto.maxSlope??d.maxSlope,auto.keepWater!==false)
    path=cross.points;spans=cross.spans
   }
   if(strategy==='tunnel'){
    if(profile.over<0)throw Error('沿线没有需要开挖隧道的山体')
    const from=profile.mountain-2,to=profile.over+2
    if(from<0||to>profile.f.length)throw Error('洞口没有接坡余地，请延长两侧接线')
    spans=[{from,to,kind:'tunnel'}]
   }
   const road=make(p,auto,id,path,grade,{spans})
   for(const port of road.network!.ports)port.end='external'
   const all=[...neighbors,road]
   const structure=buildStructures(all,grid,options,new Set([id]))
   const error=structure.issues.find(i=>i.level==='error')??buildGraph(all).issues.find(i=>
    i.level==='error'&&(i.roadId===id||i.objectId===id))
   const {cut,fill,piers,works}=structure
   const length=Math.round(chainage(road)*100)/100
   const cost=Math.round(length*width+cut*1.5+fill*1.2+piers*16+works*2)
   Object.assign(option,{length,cut,fill,piers,structures:works,cost})
   if(error){option.reason=error.message;option.point=error.point;continue}
   option.feasible=true
   available.push({road,option})
  }catch(e){
   options.signal?.throwIfAborted()
   option.reason=e instanceof Error?e.message:'无可用走廊'
  }
 }
 available.sort((x,y)=>Number(y.option.strategy===auto.prefer)-Number(x.option.strategy===auto.prefer)||x.option.cost-y.option.cost)
 if(available.length)available[0].option.chosen=true
 return {road:available[0]?.road,alternatives}
}
