import {FLOOR_HEIGHT,makeBuilding} from '../../engine/index.ts'
import type {SamplingContext} from '../agent-sample'
import {districtEntries} from '../district-audit'
import {frontagePose} from '../frontage'
import {bounds,type Building} from '../model'
import {SceneIndex} from '../spatial'
import {cutLots,type Parcel} from './lots-cut'
import {expand,frontageGrid,onRow} from './lots-fronts'
import type {Counts,DistrictSpec,LotPlan,PlanOptions,RoadNetwork,Survey,Use} from './types'

const uses:Use[]=['warehouse','residential','shop']
const labels={warehouse:'仓库',residential:'住宅',shop:'商铺'}
const sizes={warehouse:{minWidth:17,minDepth:13},residential:{minWidth:13,minDepth:13},shop:{minWidth:11,minDepth:11}}

// A stable tie breaker per parcel. Excluding a parcel cannot advance a shared
// random stream and accidentally change doors or storey counts elsewhere.
function variation(seed:number,id:string){
 let n=seed
 for(let i=0;i<id.length;i++)n=Math.imul(n^id.charCodeAt(i),16777619)
 n=Math.imul(n^(n>>>16),0x7feb352d)
 return ((n^(n>>>15))>>>0)/4294967296
}

function fit(p:Parcel,style:Use,id:string,seed:number,setback:number){
 const {lot,row,start,doors}=p
 const base=makeBuilding(id,0,lot.y,0,{style})
 const width=Math.min(lot.width,base.width),depth=Math.min(lot.depth,base.depth)
 if(width<sizes[style].minWidth||depth<sizes[style].minDepth)return
 const levels=style==='residential'?base.floors+Math.floor(3*variation(seed,lot.id)):base.floors
 const floors=Math.min(levels,Math.floor((lot.bounds.maxY-lot.y-2)/FLOOR_HEIGHT))
 if(floors<1)return
 const slack=lot.width-width
 // Slide along the curb, preferring the middle. For a loading bay use its
 // actual clear opening, not the centre of the footprint or an office door.
 for(let i=0;i<=slack;i++){
  const shift=Math.floor(slack/2)+(i%2?(i+1)/2:-i/2)
  const mid=onRow(row,start+shift+(width-1)/2,0)
  const axis=row.alongX
  const {x,z,rotation}=frontagePose(mid.x,mid.z,axis?0:row.sign,axis?row.sign:0,axis,
   axis?width:depth,axis?depth:width,.5,setback)
  const b=makeBuilding(id,x,lot.y,z,{style,width,depth,floors,rotation})
  for(let n=0;n<=2*width;n++){
   if(n)b.doorOffset=n%2?(n+1)/2:-n/2
   const lanes=districtEntries(b)
   const entry=lanes.find(({door})=>doors.has(axis?door.x:door.z))
   if(!entry)continue
   const {door}=entry
   const sidewalk=onRow(row,axis?door.x:door.z,0)
   return {building:b,entry:door,sidewalk:{...sidewalk,y:door.y}}
  }
 }
}

/** Pure proposal: no model, history, file or editor mutation. First divide
 * the fronts; only then allocate scarce large lots and materialise buildings. */
export async function planLots(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,
 network:RoadNetwork,options:PlanOptions={}):Promise<LotPlan>{
 const {project,world}=ctx,{objects,zones,patches,ground,catalog}=project,serial=world?.serial
 const {onProgress,signal}=options
 function check(){
  signal?.throwIfAborted()
  if(ctx.project!==project||ctx.world!==world||world?.serial!==serial||project.objects!==objects||
    project.zones!==zones||project.patches!==patches||project.ground!==ground||project.catalog!==catalog)
   throw Error('划分地块期间工程或存档发生变化，请重新规划')
 }
 let slice=performance.now()
 async function pause(){
  check()
  if(performance.now()-slice<8)return
  await new Promise<void>(resolve=>setTimeout(resolve,0))
  check()
  slice=performance.now()
 }
 check()
 const placed:Counts={warehouse:0,residential:0,shop:0},shortfall={...spec.counts}
 const buildings:Building[]=[]
 if(!network.connected)return {lots:[],buildings,placed,shortfall,issues:[]}
 onProgress?.('切分地块',0,2)
 check()
 const grid=await frontageGrid(ctx,spec,survey,network,pause)
 onProgress?.('切分地块',1,2)
 check()
 const {lots,parcels,issues,main}=await cutLots(ctx,spec,network,grid,pause)
 onProgress?.('切分地块',2,2)
 check()
 const occupied=new Set([...objects.map(o=>o.id),...network.roads.map(s=>s.id)])
 const index=new SceneIndex()
 for(const [i,use] of uses.entries()){
  onProgress?.('分配建筑',i,uses.length)
  await pause()
  if(!shortfall[use])continue
  const prototype=makeBuilding('size',0,0,0,{style:use})
  const candidates=parcels.filter(p=>p.lot.status==='available').map(p=>{
   const {lot:l}=p
   const fit=Math.min(l.width,prototype.width)*Math.min(l.depth,prototype.depth)/(prototype.width*prototype.depth)
   const location=main.has(l.roadId)?(use==='shop'?1:use==='residential'?-.35:0):0
   const score=fit+location+.2*variation(spec.seed,l.id+use)
   return {p,score}
  }).sort((a,b)=>b.score-a.score)
  for(const [j,{p}] of candidates.entries()){
   if(!(j%16))await pause()
   if(!shortfall[use])break
   const {lot}=p,prefix='urban-'+lot.id
   let id=prefix
   for(let n=1;occupied.has(id);n++)id=prefix+'-'+n
   const match=fit(p,use,id,spec.seed,spec.setback)
   if(!match)continue
   const {building,entry,sidewalk}=match
   // Recheck the exact rotated building rather than the nominal allotment.
   // The broad phase is shared with the editor's corner/overlap queries.
   const margin=expand(bounds(building),spec.gap)
   if(index.query(margin).length||ctx.index.query(margin).some(o=>o.kind==='building'))continue
   occupied.add(id)
   placed[use]++
   shortfall[use]--
   building.name=labels[use]+' · '+String(placed[use]).padStart(2,'0')
   buildings.push(building)
   index.replace(buildings.slice())
   lot.entry=entry;lot.sidewalk=sidewalk;lot.buildingId=id;lot.use=use;lot.status='built'
  }
  if(shortfall[use]){
   const point=lots.find(o=>o.status!=='built')?.entry??issues[0]?.point??network.roads[0]?.road.points[0]
   const {minWidth,minDepth}=sizes[use]
   issues.push({code:'LOT_SHORTFALL',level:'warning',point,message:
    labels[use]+'目标 '+spec.counts[use]+' 栋，可放置 '+placed[use]+' 栋，少建 '+shortfall[use]+
    ' 栋。没有更多满足退距、楼距和入口要求的 '+minWidth+' × '+minDepth+' 格平整地块，请扩大选区或调整道路间距。'})
  }
 }
 for(const l of lots)if(l.status==='available')
  l.reason=uses.some(use=>shortfall[use])?'剩余用途所需尺寸或入口条件不足':'目标已满足，留作空地'
 onProgress?.('分配建筑',uses.length,uses.length)
 check()
 return {lots,buildings,placed,shortfall,issues}
}
