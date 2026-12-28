import type {SamplingContext} from '../agent-sample'
import {districtEntries} from '../district-audit'
import {bounds,type Building,type Item} from '../model'
import {planShadedFrontage} from '../shaded-frontage'
import {inZone} from './lot-zoning'
import {supportLayers} from './roads-site'
import type {DistrictLot,DistrictSpec,LotPlan,PlanOptions,RoadNetwork,Survey} from './types'

// The editor's roadside tool compiles a house first, followed by its own
// apron, shop fittings, balconies and optional trees. All parts of a plot
// must pass the same surveyed ground and exclusion checks before staging.
export function shadedLots(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,
 network:RoadNetwork,options:PlanOptions):LotPlan{
 const details:Item[]=[]
 const plan:LotPlan={lots:[],buildings:[],details,issues:[],
  placed:{warehouse:0,residential:0,shop:0},shortfall:{...spec.counts}}
 const {area,gap,setback,counts}=spec
 if(!network.connected)return plan
 const {road}=network.roads[0],first=road.points[0],last=road.points.at(-1)!
 const dx=Math.sign(last.x-first.x),dz=Math.sign(last.z-first.z)
 if(network.roads.length!==1||dx*dz||road.points.some((p,i)=>p.y!==first.y||i>0&&
    (Math.sign(p.x-road.points[i-1].x)!==dx||Math.sign(p.z-road.points[i-1].z)!==dz))){
  plan.issues.push({code:'SHADED_ALIGNMENT',level:'error',message:'林荫商住街需要平坦的东西向或南北向直路，请调整接点或避开路中的障碍。'})
  return plan
 }
 const project={...ctx.project,zones:[...ctx.project.zones,...spec.noBuild.map((b,i)=>({...b,id:'reserved-'+i,name:'禁建范围'}))]}
 const length=Math.abs(last.x-first.x)+Math.abs(last.z-first.z)
 const n=Math.floor((length+1+gap)/(25+gap))
 const start=Math.max(0,Math.floor((length+1-n*(25+gap)+gap)/2))
 const available=area.maxY-first.y
 const floors=available>=33?6:5
 options.onProgress?.('沿街布置商住楼与树列',0,1)
 options.signal?.throwIfAborted()
 const row=planShadedFrontage(road,{start,gap,setback,count:Math.max(1,n*2),floors},project)
 const excluded=new Set(spec.excludedLotIds)
 function safe(item:Item){
  const b=bounds(item)
  if(b.minY<area.minY||b.maxY>area.maxY||b.minX<area.minX||b.minZ<area.minZ||b.maxX>area.maxX||b.maxZ>area.maxZ)return false
  for(let x=b.minX;x<=b.maxX;x++)for(let z=b.minZ;z<=b.maxZ;z++){
   const c=survey.at(x,z)
   if(c.blocked||c.buffer||c.water||c.y!==first.y||c.supportY===undefined||c.supportY>first.y-supportLayers)return false
  }
  return true
 }
 const blocks=new Map<Building,Item[]>()
 let current:Item[]=[]
 for(const o of row.items){
  if(o.kind==='building')blocks.set(o,current=[])
  else current.push(o)
 }
 // Start at the midpoint so a modest quota still fronts both sides of the road.
 const distance=(o:Building)=>Math.abs((dx?o.x-first.x:o.z-first.z)+12-(dx||dz)*length/2)
 const candidates=[...blocks].sort(([a],[b])=>distance(a)-distance(b))
 for(const [building,extras] of candidates){
  options.signal?.throwIfAborted()
  if(!safe(building)||!extras.every(safe))continue
  const b=bounds(building),{door:entry,outside}=districtEntries(building)[0]
  const x=outside.x-entry.x,z=outside.z-entry.z
  const front=x>0?'east':x<0?'west':z>0?'south':'north'
  const id='shaded-'+b.minX+'-'+b.minZ
  const lot:DistrictLot={id,front,bounds:b,y:building.y,width:building.width,depth:building.depth,roadId:road.id,entry,
   sidewalk:{x:entry.x+x*(setback+1),y:entry.y,z:entry.z+z*(setback+1)},status:'available'}
  plan.lots.push(lot)
  if(excluded.has(id)){lot.status='excluded';continue}
  if(!plan.shortfall.residential||!inZone(b,area,spec.zoning?.residential))continue
  lot.status='built'
  lot.use='residential'
  lot.trees=row.trees.filter(p=>x?p.x===entry.x+x*setback&&p.z>=b.minZ&&p.z<=b.maxZ:
   p.z===entry.z+z*setback&&p.x>=b.minX&&p.x<=b.maxX).map(({x,z})=>({x,z}))
  lot.buildingId=building.id='urban-'+id
  plan.buildings.push(building)
  for(const [i,o] of extras.entries()){
   o.id=building.id+'-detail-'+i
   details.push(o)
  }
  plan.placed.residential++
  plan.shortfall.residential--
 }
 if(plan.shortfall.residential)plan.issues.push({code:'LOT_SHORTFALL',level:plan.placed.residential?'warning':'error',
  message:'林荫商住楼目标 '+counts.residential+' 栋，可放置 '+plan.placed.residential+' 栋。请检查禁建范围、退距和地形，沿街每栋需 25 格宽、13 格进深及 28 格以上净高。'})
 options.onProgress?.('沿街布置商住楼与树列',1,1)
 return plan
}
