import {buildingRegions,generate,type Emit} from '../../engine/index.ts'
import {roadBudget,type SamplingContext} from '../agent-sample'
import {baseItems,objectDigest,proposedItems,withdrawnHomes} from '../city/revisit'
import {checkRange} from '../design-limits'
import {districtCandidate} from '../district-candidate'
import {bounds,hit,touches,type Item,type Project} from '../model'
import {inspectConstruction,verifyBuildingCounts} from '../urban/construction'
import {watchSite} from '../urban/evidence'
import {compareDistricts} from '../urban/revision'
import {sourceStamp} from '../urban/snapshot'
import {reviewKey,stageBatches} from '../urban/stage'
import {surveySite} from '../urban/survey'
import type {DistrictCandidate,PlanIssue,PlanOptions,Survey} from '../urban/types'
import {auditEstate} from './audit'
import {clearGate,GateConflict,type GatePlants} from '../streets/gates'
import {estateLayout} from './layout'
import {preservedExit} from './perimeter'
import {designRecord,validateEstates} from './records'
import {findEstate} from './spec'
import type {EstateDistrict,EstateEdit,EstateLayout,EstateRecord} from './types'

function contentDigest(o:Item){
 const {locked,hidden,...data}=o
 return objectDigest(data)
}

// Returning to the initial era in a chain of previews can still reset a
// custom footprint. Only material, facade and gate changes are local.
function geometry({estate:e,counts}:EstateDistrict){
 const {width,depth,floors,plinthHeight}=e.building
 return JSON.stringify([counts.residential,e.era,e.layout,e.crowding,e.minGap,width,depth,floors,plinthHeight,e.wall.height,e.wall.thickness,
  e.wall.postEvery,e.walk?.mainWidth??3,e.walk?.branchWidth??3,e.greenReservePercent])
}

class OccupiedSite extends Error{
 constructor(readonly id:string,readonly point:{x:number,y:number,z:number},message:string){super(message)}
}

// Existing streets remain read-only, including any clearances and foundations.
// Check the actual paving columns, not the empty space of a sparse prefab.
function siteCheck(ctx:SamplingContext,spec:EstateDistrict,layout:EstateLayout,survey:Survey){
 const {area,estate}=spec,{boundary:b}=estate,{ground}=ctx.project
 const width=area.maxX-area.minX+1,index=(x:number,z:number)=>(z-area.minZ)*width+x-area.minX
 const occupied=new Set<number>()
 for(const o of ctx.index.query(b)){
  if(o.kind==='building')throw Error('院界内已有独立建筑 '+o.id+'，请调整院界以保留该楼及其入口')
  if(o.kind==='prefab')generate([o],(x,y,z)=>{
   const gate=estate.gates.find(g=>{
    const u=g.side==='north'||g.side==='south'?x-b.minX:z-b.minZ
    const v=g.side==='north'?z-b.minZ:g.side==='south'?b.maxZ-z:g.side==='west'?x-b.minX:b.maxX-x
    return v<estate.wall.thickness&&Math.abs(u-g.offset)<=Math.floor(g.width/2)
   })
   const label=gate?'院门 '+gate.key+' 受阻，请检查门洞净空':'院界内已有构件，请调整院界'
   throw new OccupiedSite(o.id,{x,y,z},label+' · '+o.id+' ('+[x,y,z].join(', ')+')')
  },b)
 }
 for(const o of layout.items){
  checkRange(o,ctx.project,area)
  if(o.kind!=='prefab')continue
  generate([o],(x,y,z)=>{
   const c=survey.at(x,z)
   if(c.blocked||c.y!==ground||c.water||c.buffer||c.supportY===undefined||c.supportY>ground-1)
    throw Error(o.name+' ('+[x,y,z].join(', ')+') '+(c.blocked??'须使用连续有支撑的平地'))
   occupied.add(index(x,z))
  })
 }
 const roads=ctx.index.query(area).filter(o=>o.kind==='road')
 const paths=new Set(roads.filter(o=>o.network?.grade==='L7').map(o=>o.id))
 if(paths.size)for(const o of layout.items)if(o.kind==='building'){
  for(const part of buildingRegions(o,true))for(let z=part.minZ;z<=part.maxZ;z++)
   for(let x=part.minX;x<=part.maxX;x++)occupied.add(index(x,z))
 }
 let writes=0,path=false
 const check:Emit=(x,y,z)=>{
  if(++writes>1250000)throw Error('现有道路采样超出预算，请缩小选区')
  if(!path&&x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ||occupied.has(index(x,z)))
   throw Error('小区与原道路重叠 ('+[x,y,z].join(', ')+')，请调整院界或接驳位置')
 }
 check.source=id=>{path=paths.has(id)}
 roadBudget()(roads,area)
 generate(roads,check,area)
}

// Newly added homes are appended after the original shared layer. A
// reduction may remove a suffix of either run. Unrelated layers may sit
// anywhere, but the surviving homes and shared objects keep their order.
function checkLayerOrder(project:Project,r:EstateRecord){
 const homes=r.groups.flat(),shared=[...r.wallIds,...r.pathIds]
 const owned=new Set([...homes,...shared])
 const order=project.objects.filter(o=>owned.has(o.id)).map(o=>o.id)
 const cut=order.indexOf(shared[0])
 const expected=[...homes.slice(0,cut),...shared,...homes.slice(cut)]
 const changed=order.find((id,i)=>id!==expected[i])
 if(cut<1||changed)throw Error('小区图层顺序已变化，请先核对住宅、围墙和步道 '+(changed??shared[0]))
}

// Compare the two generated layouts before considering live overrides.
// Unchanged slots keep the original object, including hand-edited interiors.
function retainedItems(project:Project,before:EstateLayout,layout:EstateLayout,r:EstateRecord,restyle:boolean,requested:Set<string>,issues:PlanIssue[]){
 const keep=new Map<string,Item>(),byId=new Map(project.objects.map(o=>[o.id,o]))
 const next=new Map(layout.items.map((o,i)=>[o.id,i]))
 for(const [previous,original] of before.items.entries()){
  const id=r.ids[original.id],old=byId.get(id),i=next.get(original.id)
  if(!old||old.hidden||old.manual)throw Error('小区原对象缺失、已隐藏或已拆分，请核对 '+id)
  const expected=objectDigest({...original,id})
  // A prior release included custom interiors in the saved fingerprint
  // when applying an explicit facade. Such slots have no independent
  // design fingerprint. Keep the live home and flag the discrepancy.
  const legacy=original.kind==='building'&&expected!==r.digests[previous]
  if(legacy){
   if(r.gateBindings||!r.spec.estate.facades?.some(f=>f.home===previous+1))
    throw Error('住宅设计与原记录摘要不一致，请核对楼号、层数和位置 '+id)
   issues.push({level:'warning',code:'ESTATE_FACADE_REVIEW',id,
    message:'单楼立面记录与设计摘要不一致，可能包含旧版手工装修。请确认保留的住宅 '+id})
  }
  checkRange(old,project,r.spec.area)
  if(i===undefined){
   if(old.kind!=='building'||original.kind!=='building'||old.locked||r.spec.keepIds.includes(id))
    throw Error('减少栋数会移除锁定或保留的住宅 '+id)
   if(legacy||contentDigest(old)!==expected)throw Error('减少栋数会移除已有手工调整的住宅 '+id)
   continue
  }
  const local=layout.items[i]
  let changed=objectDigest({...local,id})!==expected
  if(old.kind==='building'&&local.kind==='building'&&original.kind==='building'){
   if(old.style!=='residential'||old.assembly||old.x!==original.x||old.z!==original.z||old.y!==original.y||
     old.rotation!==original.rotation||old.width!==original.width||old.depth!==original.depth||old.doorOffset!==original.doorOffset||
     JSON.stringify(old.entranceDesign)!==JSON.stringify(original.entranceDesign))
    throw Error('住宅或门廊位置已变，未移动楼栋 '+id)
   // An explicit reset can match the saved design yet differ from the live facade.
   if(!restyle&&requested.has(id)&&old.facade!==local.facade)changed=true
   if(changed){
    if(restyle){
     if(legacy||contentDigest(old)!==expected)throw Error('住宅已有手工调整，重排会覆盖原楼或室内定制 '+id)
    }else{
     if(original.x!==local.x||original.z!==local.z)throw Error('单楼调整会移动住宅，请先调整栋数或拥挤度 '+id)
     layout.items[i]={...old,id:local.id,y:local.y,entranceDesign:local.entranceDesign,
      facade:requested.has(id)||local.facade!==original.facade?local.facade:old.facade}
    }
   }
  }else{
   if(old.kind!=='prefab'||old.binding||contentDigest(old)!==r.digests[previous])throw Error('院墙或步道存在手工修改，请先核对 '+id)
   if(expected!==r.digests[previous])throw Error('院墙、步道或接驳位置已变化，请恢复后重勘')
  }
  if(!changed)keep.set(local.id,old)
  else if(old.locked||r.spec.keepIds.includes(id))throw Error('需调整的住宅、院墙或步道已锁定 '+id)
 }
 checkLayerOrder(project,r)
 return keep
}

// Inspect both sides of a gate move after all street updates. The final
// visible block alone cannot reveal a locked plant under the resealed wall.
function checkPlantings(project:Project,record:EstateRecord,planted:Set<string>,signal?:AbortSignal){
 const {area}=record.spec,y=project.ground,byId=new Map(project.objects.map(o=>[o.id,o]))
 const volumes=record.groups.flat().flatMap(id=>{
  const o=byId.get(id)
  return o?.kind==='building'?buildingRegions(o,true):[]
 }).map(b=>({...b,maxY:b.maxY+2}))
 const fixed=new Map<number,number>()
 const index=(x:number,z:number)=>(z-area.minZ)*1024+x-area.minX
 for(const id of [...record.wallIds,...record.pathIds]){
  const o=byId.get(id)
  if(o?.kind!=='prefab')throw Error('院墙或步道已缺失 '+id)
  generate([o],(x,h,z)=>{
   const k=index(x,z)
   fixed.set(k,Math.max(fixed.get(k)??y,h===y?y+2:h))
  })
 }
 let blocks=0
 for(const id of planted){
  signal?.throwIfAborted()
  const o=byId.get(id)
  if(o?.kind!=='prefab')continue
  const box=bounds(o)
  if(!touches(area,box))continue
  const nearby=volumes.filter(b=>touches(b,box))
  if((blocks+=o.template.blocks.length)>4000000)throw Error('院内绿化过多，无法确认新楼位净空')
  generate([o],(x,h,z)=>{
   const top=fixed.get(index(x,z))
   if(top!==undefined&&h>=y-1&&h<=top||
     nearby.some(b=>hit(b,x,z)&&h>=b.minY&&h<=b.maxY))
    throw new OccupiedSite(o.id,{x,y:h,z},'住宅、围墙或园路与已有绿化冲突，请先核对 '+o.id+' ('+[x,h,z].join(', ')+')')
  },area)
 }
}

// Plant batches describe edits against the saved street. Compare previews by
// restoring the original items wherever only the other preview touched them.
function previewDiff(project:Project,previous:DistrictCandidate,current:DistrictCandidate,affected:string[]){
 const touched=new Set([previous,current].flatMap(c=>{
  const p=c.estate?.plants
  return p?[...p.changed,...p.removed]:[]
 }))
 if(!touched.size)return compareDistricts(previous,current,affected)
 const originals=project.objects.filter(o=>touched.has(o.id))
 const overlay=(c:DistrictCandidate)=>{
  const handled=new Set([...c.items.map(o=>o.id),...c.estate?.plants?.removed??[]])
  return {...c,items:[...c.items,...originals.filter(o=>!handled.has(o.id))]}
 }
 return compareDistricts(overlay(previous),overlay(current),affected)
}

export async function computeEstate(source:SamplingContext,spec:EstateDistrict,options:PlanOptions,previous?:DistrictCandidate,edit?:EstateEdit){
 const {project,world}=source,{ground}=project,{signal,onProgress}=options
 const {check}=watchSite(source,signal)
 check()
 if(world||project.world)throw Error('住宅小区 v1 仅支持未关联存档的平地工程')
 if(!spec.revisit&&(project.estates?.length??0)>=1024)throw Error('小区记录数已达上限')
 const original=spec.revisit?findEstate(project,spec.revisit):undefined
 const gate=spec.estate.gates.find(g=>g.required&&g.use!=='vehicle')!
 const links=new Set(spec.estate.gates.map(g=>g.targetRoadIds[0]))
 const streets=original?project.streets?.filter(s=>links.has(s.spec.roadId))??[]:[]
 const planted=new Set(streets.flatMap(s=>s.links.map(l=>l.id)))
 const ctx=original?districtCandidate(source,baseItems(project,spec).filter(o=>o.kind!=='prefab'||!planted.has(o.id))):source
 const stamp=sourceStamp(project)
 const roads=ctx.project.objects.filter(o=>o.kind==='road').filter(o=>!o.hidden)
 const road=roads.find(o=>o.id===gate.targetRoadIds[0])
 if(road?.kind!=='road'||road.hidden)throw Error('请恢复小区指定的公共道路')
 const survey=await surveySite(ctx,spec,options)
 check()
 options.onSurvey?.(survey)
 const zero={warehouse:0,residential:0,shop:0}
 const c:DistrictCandidate={spec,survey:survey.stats,issues:[...survey.issues],items:[],ids:{},marks:[],batches:[],
  evidence:[],ready:false,lots:[],placed:zero,shortfall:{...spec.counts},
  network:{roads:[],connected:false,issues:[],joins:[],deadEnds:[]},
  access:{buildings:[],checked:0,passed:0,unknown:0,failed:0,incomplete:0,notApplicable:0}}
 const finish=()=>{
  check()
  if(sourceStamp(project)!==stamp)throw Error('试算期间工程已变化，请重新规划小区')
  if(c.ready)c.reviewKey=reviewKey(project,c,stamp)
  return c
 }
 let layout:EstateLayout,keep:Map<string,Item>,design:Item[]
 const requested=new Set(previous?.estate?.requestedFacades)
 try{
  onProgress?.('核对院界、楼位与公共道路',0,1)
  if(original)validateEstates([original])
  layout=estateLayout(spec,ground,road,roads,original)
  // Local revisions can replace slots with live, hand-edited homes below.
  // Always retain the reproducible design for the next review.
  design=layout.items.slice()
  const restyle=!!original&&geometry(spec)!==geometry(original.spec)
  let before=layout
  if(original){
   if(restyle||JSON.stringify(original.spec.estate)!==JSON.stringify(spec.estate))before=estateLayout(original.spec,ground,road,roads,original)
   if(original.groundY!==ground||before.targets.some(({x,y,z},i)=>{
    const t=original.targets[i]
    return x!==t.x||y!==t.y||z!==t.z
   }))
    throw Error('原小区地面或人行道接驳位置不一致，请先核对工程')
  }
  siteCheck(ctx,spec,layout,survey)
  // Carry an explicit reset through later gate or paving edits without
  // replaying every saved facade override on a fresh inspection.
  if(original&&edit&&'facade' in edit&&original.ids['home-'+edit.home])requested.add(original.ids['home-'+edit.home])
  keep=original?retainedItems(project,before,layout,original,restyle,requested,c.issues):new Map()
  onProgress?.('核对院界、楼位与公共道路',1,1)
 }catch(e){
  c.issues.push({level:'error',code:'ESTATE_SITE',message:e instanceof Error?e.message:'小区排布失败',
   ...(e instanceof OccupiedSite?{id:e.id,point:e.point}:{})})
  return finish()
 }
 const raw=layout.items.filter(o=>!keep.has(o.id))
 const staged=await stageBatches(ctx,spec,raw,c.issues,options,{...previous?.ids,...original?.ids})
 if(staged.items.length!==raw.length||c.issues.some(i=>i.level==='error'))return finish()
 const ids=Object.fromEntries(layout.items.map(o=>[o.id,keep.get(o.id)?.id??staged.ids[o.id]]))
 const changed=new Map(staged.items.map(o=>[o.id,o]))
 const items=layout.items.map(o=>keep.get(o.id)??changed.get(ids[o.id])!)
 const groups=layout.groups.map(group=>group.map(k=>ids[k]))
 const {revisit,...saved}=spec
 const record:EstateRecord={algorithm:'estate-1',spec:saved,groups,ids,groundY:ground,target:layout.target,targets:layout.targets,
  wallIds:layout.wallIds.map(k=>ids[k]),pathIds:layout.pathIds.map(k=>ids[k]),
  ...designRecord(saved,original,raw.length>0,design.map(o=>objectDigest({...o,id:ids[o.id]})))}
 const b=spec.estate.boundary
 layout.metrics.floorRatio=items.reduce((sum,o)=>o.kind==='building'?sum+o.floors*o.width*o.depth:sum,0)/
  ((b.maxX-b.minX+1)*(b.maxZ-b.minZ+1))
 c.items=items;c.ids=ids;c.batches=staged.batches;c.placed={...spec.counts};c.shortfall=zero
 verifyBuildingCounts(spec,items,c.placed,zero,c.issues)
 c.construction=inspectConstruction(items,survey,spec,c.issues,c.batches)
 check()
 onProgress?.('逐门复核到公共人行道的路线',0,1)
 let plants:GatePlants|undefined
 const proposed=()=>{
  const removed=new Set(plants?.removed)
  return {...project,objects:proposedItems(project,c).filter(o=>!removed.has(o.id))}
 }
 let scene:Project
 const beforeStreets=c.issues.length
 try{
  if(original)for(const street of streets){
   const target=roads.find(r=>r.id===street.spec.roadId)
   if(!target||target.network||!target.sidewalk){
    if(spec.estate.gates.every((g,i)=>g.targetRoadIds[0]!==street.spec.roadId||preservedExit(original,spec.estate,i)))continue
    throw Error('请恢复小区指定的公共道路')
   }
   const patch=await clearGate(source,proposed(),original,record,street,target,c,options)
   if(!patch)continue
   if(!plants)plants=patch
   else{
    (plants.others??=[]).push(patch.street)
    plants.changed.push(...patch.changed)
    plants.removed.push(...patch.removed)
   }
  }
  scene=proposed()
  if(planted.size)checkPlantings(scene,record,planted,signal)
 }catch(e){
  signal?.throwIfAborted()
  c.items=[];c.batches=[];c.ids={};c.placed=zero;c.shortfall={...spec.counts}
  delete c.construction
  c.issues=c.issues.filter((issue,i)=>i<beforeStreets||issue.level==='error')
  c.issues.push({level:'error',code:'GATE_PLANTS',message:e instanceof Error?e.message:'绿化冲突',
   ...(e instanceof OccupiedSite||e instanceof GateConflict?{id:e.id,point:e.point}:{})})
  return finish()
 }
 const {access,issues,...evidence}=await auditEstate(scene,record,signal)
 const withdrawn=withdrawnHomes(project,spec)
 c.estate={record,metrics:layout.metrics,evidence,retained:[...keep.values()].map(o=>o.id),...(plants?{plants}:{}),
  ...(withdrawn.length?{removed:withdrawn}:{}),...(requested.size?{requestedFacades:[...requested]}:{})}
 c.access=access;c.issues.push(...issues)
 c.network.connected=evidence.complete&&access.passed===spec.counts.residential&&
  evidence.gates.every(g=>!g.required||g.status==='pass')
 if(!c.network.connected&&!issues.length)c.issues.push({level:'error',code:'ESTATE_ACCESS',message:'仍有入口未完成复核'})
 c.ready=c.network.connected&&!c.issues.some(i=>i.level==='error')
 if(previous){
  c.diff=previewDiff(project,previous,c,groups.flat())
  const moved=previous.spec.estate?.gates.find((g,i)=>g.offset!==spec.estate.gates[i].offset)
  if(moved&&([...c.diff.added,...c.diff.removed].some(id=>!planted.has(id))||
    c.diff.changed.some(id=>!planted.has(id)&&id!==ids['wall-'+moved.side]&&id!==ids['path-gate'])))
   throw Error('移门会改变其他楼位或主路，请选择另一处门位')
 }
 onProgress?.('逐门复核到公共人行道的路线',1,1)
 return finish()
}
