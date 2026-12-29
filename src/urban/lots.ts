import {FLOOR_HEIGHT,makeBuilding} from '../../engine/index.ts'
import type {SamplingContext} from '../agent-sample'
import {cityIdentifiers} from '../city/identifiers'
import {districtEntries} from '../district-audit'
import {frontagePose} from '../frontage'
import {bounds,touches,type Building} from '../model'
import {SceneIndex} from '../spatial'
import {cutLots,type Parcel} from './lots-cut'
import {expand,frontageGrid,onRow} from './lots-fronts'
import {reuseLots} from './lot-revision'
import {variation,varyFrontages} from './lot-appearance'
import {inZone,preference,priorities,zoneCenter,zoneNames} from './lot-zoning'
import {MAX_DISTRICT_BUILDINGS} from './spec'
import type {Counts,DistrictCandidate,DistrictRevision,DistrictSpec,LotPlan,PlanOptions,RoadNetwork,Survey,Use} from './types'

const uses:Use[]=['warehouse','residential','shop']
const labels={warehouse:'仓库',residential:'住宅',shop:'商铺'}
const sizes={warehouse:{minWidth:17,minDepth:13},residential:{minWidth:13,minDepth:13},shop:{minWidth:11,minDepth:11}}

function fit(p:Parcel,style:Use,id:string,seed:number,spec:DistrictSpec,clear:(building:Building)=>boolean){
 const {lot,row,start,doors}=p
 const {setback}=spec,entranceDesign=style==='residential'?spec.entranceDesign:undefined
 const floorY=lot.y+(entranceDesign?.base.plinthHeight??0)
 const base=makeBuilding(id,0,lot.y,0,{style})
 const width=Math.min(lot.width,base.width),depth=Math.min(lot.depth,base.depth)
 if(width<sizes[style].minWidth||depth<sizes[style].minDepth)return
 const levels=style==='residential'?base.floors+Math.floor(3*variation(seed,lot.id)):base.floors
 const floors=Math.min(levels,Math.floor((lot.bounds.maxY-floorY-2)/FLOOR_HEIGHT))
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
  const b=makeBuilding(id,x,floorY,z,{style,width,depth,floors,rotation,entranceDesign})
  if(!clear(b))continue
  for(let n=0;n<=2*width;n++){
   if(n)b.doorOffset=n%2?(n+1)/2:-n/2
   const lanes=districtEntries(b)
   const entry=lanes.find(({door})=>doors.has(axis?door.x:door.z))
   if(!entry)continue
   const {door}=entry
   if(entranceDesign){
    const offset=(axis?door.x:door.z)-start-shift,r=entranceDesign.porch.width>>1
    if(offset<r||offset>=width-r)continue
   }
   const sidewalk=onRow(row,axis?door.x:door.z,0)
   return {building:b,entry:door,sidewalk:{...sidewalk,y:row.y+1}}
  }
 }
}

/** Pure proposal: no model, history, file or editor mutation. First divide
 * the fronts; only then allocate scarce large lots and materialise buildings. */
export async function planLots(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,
 network:RoadNetwork,options:PlanOptions={}):Promise<LotPlan>{
 return allocate(ctx,spec,survey,network,options)
}

export async function reviseLots(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,network:RoadNetwork,
 previous:DistrictCandidate,edit:DistrictRevision,options:PlanOptions={}):Promise<LotPlan>{
 return allocate(ctx,spec,survey,network,options,{previous,edit})
}

async function allocate(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,network:RoadNetwork,
 options:PlanOptions,revision?:{previous:DistrictCandidate,edit:DistrictRevision}):Promise<LotPlan>{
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
 if(!network.connected)return {lots:[],buildings:[],placed,shortfall,issues:[]}
 const step=revision?'核对原有地块':'切分地块'
 onProgress?.(step,0,2)
 check()
 const grid=await frontageGrid(ctx,spec,survey,network,pause)
 onProgress?.(step,1,2)
 check()
 const selected=revision?.edit.uses??uses
 const {lots,parcels,issues,main,retainedLotIds,repaintLotIds,buildings}=revision?
  await reuseLots(spec,network,grid,revision.previous,revision.edit,selected,pause):
  {...await cutLots(ctx,spec,network,grid,pause),buildings:[] as Building[],retainedLotIds:undefined,repaintLotIds:undefined}
 onProgress?.(step,2,2)
 check()
 const city=spec.city?cityIdentifiers(project,spec.revisit):undefined
 const occupied=city?.taken??new Set(objects.map(o=>o.id))
 for(const s of network.roads)occupied.add(s.id)
 for(const o of buildings)occupied.add(o.id)
 const names=new Set(buildings.map(b=>b.name))
 const index=new SceneIndex(buildings.slice())
 const defaults=revision?.previous.layoutDefaults??revision?.previous.spec??spec
 const spacing=new Map<string,number>()
 let widest=0
 function reserve(id:string,gap:number){
  widest=Math.max(widest,gap)
  spacing.set(id,gap)
 }
 for(const l of lots)if(l.use&&l.buildingId){
  const gap=l.local?.[l.use]?.gap
  if(gap)reserve(l.buildingId,gap)
 }
 function clear(building:Building,gap:number){
  // Test real rotated footprints against both the original project and
  // retained lots. Existing pairs need not retroactively satisfy a new gap.
  const b=bounds(building),margin=expand(b,gap)
  if(ctx.index.query(margin).some(o=>o.kind==='building'))return false
  for(const other of index.query(widest>gap?expand(b,widest):margin)){
   const prior=spacing.get(other.id)??0
   if(touches(prior>gap?expand(b,prior):margin,bounds(other)))return false
  }
  return true
 }
 const firstNew=buildings.length
 for(const b of buildings)placed[b.style]++
 for(const [i,use] of priorities(uses,spec).entries()){
  onProgress?.('分配建筑',i,uses.length)
  await pause()
  shortfall[use]=Math.max(0,spec.counts[use]-placed[use])
  if(placed[use]>spec.counts[use]){
   const kept=lots.find(o=>o.use===use)
   issues.push({level:'warning',code:'LOT_RETAINED',point:kept?.entry,id:kept?.id,message:
    labels[use]+'目标 '+spec.counts[use]+' 栋，已保留 '+placed[use]+' 栋。请检查锁定或重算范围。'})
  }
  if(!shortfall[use])continue
  const zone=spec.zoning?.[use]
  const prototype=makeBuilding('size',0,0,0,{style:use})
  const candidates=parcels.filter(p=>selected.includes(use)&&p.lot.status==='available'&&inZone(p.lot.bounds,spec.area,zone)).map(p=>{
   const {lot:l}=p
   const fit=Math.min(l.width,prototype.width)*Math.min(l.depth,prototype.depth)/(prototype.width*prototype.depth)
   const location=preference(spec,use,l,main)
   const settings=l.local?.[use]
   const seed=settings?.seed??defaults.seed,gap=settings?.gap??defaults.gap
   const score=fit+location+.2*variation(seed,l.id+use)
   return {p,score,seed,gap}
  }).sort((a,b)=>b.score-a.score)
  for(const [j,{p,seed,gap}] of candidates.entries()){
   if(!(j%16))await pause()
   // Locks can force the actual total above the requested count for one
   // use. Keep the reviewed buildings and count them toward the global cap.
   if(!shortfall[use]||buildings.length>=MAX_DISTRICT_BUILDINGS)break
   const {lot}=p,prefix='urban-'+lot.id
   let id=city?.available(prefix,1,use==='residential')??prefix
   for(let n=1;occupied.has(id);n++)id=prefix+'-'+n
   const match=fit(p,use,id,seed,spec,b=>clear(b,gap))
   if(!match)continue
   const {building,entry,sidewalk}=match
   occupied.add(id)
   placed[use]++
   shortfall[use]--
   let n=1
   do building.name=labels[use]+' · '+String(n++).padStart(2,'0')
   while(names.has(building.name))
   names.add(building.name)
   buildings.push(building)
   reserve(id,gap)
   index.replace(buildings.slice())
   lot.entry=entry;lot.sidewalk=sidewalk;lot.buildingId=id;lot.use=use;lot.status='built'
  }
  if(shortfall[use]){
   const {minWidth,minDepth}=sizes[use]
   const region=zone&&zone!=='main'?zoneNames[zone]:''
   const fallback=issues[0]?.point??network.roads[0]?.road.points[0]
   const point=lots.find(o=>o.status!=='built'&&inZone(o.bounds,spec.area,zone))?.entry??
    (region?zoneCenter(spec.area,fallback?.y??ground,zone):fallback)
   const why=buildings.length>=MAX_DISTRICT_BUILDINGS?
    '包含保留建筑后已达到 '+MAX_DISTRICT_BUILDINGS+' 栋上限，请调整锁定范围或减少其他用途的目标。':
    '没有更多满足退距、楼距和入口要求的 '+minWidth+' × '+minDepth+' 格平整地块，请扩大选区或调整道路间距。'
   issues.push({code:'LOT_SHORTFALL',level:'warning',point,message:
    region+labels[use]+'目标 '+spec.counts[use]+' 栋，可放置 '+placed[use]+' 栋，少建 '+shortfall[use]+' 栋。'+why})
  }
 }
 if(spec.appearance==='frontage-v1'&&buildings.length>firstNew){
  const choices=varyFrontages(project,spec,lots,buildings,firstNew,defaults.seed)
  if(!choices)issues.push({level:'info',code:'APPEARANCE_LIMIT',message:'当前方块目录不支持备用外墙材料，保留原有款式。'})
 }
 if(revision){
  // Reusing parcels visits them by spatial order. Restore the original
  // drawing order as well, so a lock change cannot reshuffle the batches.
  const {previous}=revision
  const rank=new Map(previous.items.map((o,i)=>[o.id,i]))
  const order=(o:Building)=>rank.get(previous.ids[o.id])??rank.size
  buildings.sort((a,b)=>order(a)-order(b))
 }
 const outstanding=selected.filter(k=>shortfall[k])
 for(const {lot:l} of parcels)if(l.status==='available'){
  if(!outstanding.length)l.reason='目标已满足，留作空地'
  else if(buildings.length>=MAX_DISTRICT_BUILDINGS)l.reason='保留与新增建筑合计已达上限，留作空地'
  else if(!outstanding.some(k=>inZone(l.bounds,spec.area,spec.zoning?.[k])))l.reason='不符合剩余用途的分区要求'
  else l.reason=revision?'剩余用途所需尺寸、楼距或入口条件不足':'剩余用途所需尺寸或入口条件不足'
 }
 onProgress?.('分配建筑',uses.length,uses.length)
 check()
 return {lots,buildings,placed,shortfall,issues,...(retainedLotIds?{retainedLotIds,repaintLotIds}:{})}
}
