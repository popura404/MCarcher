import {generate,type Emit} from '../../engine/index.ts'
import {roadBudget,type SamplingContext} from '../agent-sample'
import {baseItems,objectDigest,proposedItems} from '../city/revisit'
import {checkRange} from '../design-limits'
import {districtCandidate} from '../district-candidate'
import type {Item,Project} from '../model'
import {inspectConstruction,verifyBuildingCounts} from '../urban/construction'
import {watchSite} from '../urban/evidence'
import {compareDistricts} from '../urban/revision'
import {sourceStamp} from '../urban/snapshot'
import {reviewKey,stageBatches} from '../urban/stage'
import {surveySite} from '../urban/survey'
import type {DistrictCandidate,PlanOptions,Survey} from '../urban/types'
import {auditEstate} from './audit'
import {clearGate} from '../streets/gates'
import {streetRecord} from '../streets/spec'
import {estateLayout} from './layout'
import {findEstate} from './spec'
import type {EstateDistrict,EstateLayout,EstateRecord} from './types'

function contentDigest(o:Item){
 const {locked,hidden,...data}=o
 return objectDigest(data)
}

// Existing streets remain read-only, including any clearances and foundations.
// Check the actual paving columns, not the empty space of a sparse prefab.
function siteCheck(ctx:SamplingContext,spec:EstateDistrict,layout:EstateLayout,survey:Survey){
 const {area,estate:{boundary:b}}=spec,{ground}=ctx.project
 const width=area.maxX-area.minX+1,index=(x:number,z:number)=>(z-area.minZ)*width+x-area.minX
 const occupied=new Set<number>()
 for(const o of ctx.index.query(b)){
  if(o.kind==='building')throw Error('院界内已有独立建筑 '+o.id+'，请调整院界以保留该楼及其入口')
  if(o.kind==='prefab')generate([o],(x,y,z)=>{
   throw Error('院界内已有构件 '+o.id+' ('+[x,y,z].join(', ')+')，请调整院界')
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
 let writes=0
 const check:Emit=(x,y,z)=>{
  if(++writes>1250000)throw Error('现有道路采样超出预算，请缩小选区')
  if(x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ||occupied.has(index(x,z)))
   throw Error('小区与原道路重叠 ('+[x,y,z].join(', ')+')，请调整院界或接驳位置')
 }
 roadBudget()(roads,area)
 generate(roads,check,area)
}

// A gate edit must not move a home or silently discard custom floors.
// Structural edits to the wall or paving need explicit repair before reuse.
function retainedItems(project:Project,layout:EstateLayout,r:EstateRecord,move:boolean){
 const keep=new Map<string,Item>(),byId=new Map(project.objects.map(o=>[o.id,o]))
 const side=r.spec.estate.gates[0].side
 for(const [i,local] of layout.items.entries()){
  const id=r.ids[local.id],old=byId.get(id)
  if(!old||old.hidden||old.manual)throw Error('小区原对象缺失、已隐藏或已拆分，请核对 '+id)
  if(old.kind==='building'&&local.kind==='building'){
   if(old.style!=='residential'||old.assembly||old.x!==local.x||old.z!==local.z||old.y!==local.y||
     old.rotation!==local.rotation||old.width!==local.width||old.depth!==local.depth||old.doorOffset!==local.doorOffset||
     JSON.stringify(old.entranceDesign)!==JSON.stringify(local.entranceDesign))
    throw Error('住宅或门廊位置已变，未移动楼栋 '+id)
   checkRange(old,project,r.spec.area)
  }else{
   if(old.kind!=='prefab'||contentDigest(old)!==r.digests[i])throw Error('院墙或步道存在手工修改，请先核对 '+id)
   if(move&&(local.id==='wall-'+side||local.id==='path-gate')){
    if(old.locked||r.spec.keepIds.includes(id))throw Error('需调整的院墙或步道已锁定 '+id)
    checkRange(old,project,r.spec.area)
    continue
   }
   if(objectDigest({...local,id})!==r.digests[i])throw Error('院墙、步道或接驳位置已变化，请恢复后重勘')
  }
  keep.set(local.id,old)
 }
 return keep
}

export async function computeEstate(source:SamplingContext,spec:EstateDistrict,options:PlanOptions,previous?:DistrictCandidate){
 const {project,world}=source,{ground}=project,{signal,onProgress}=options
 const {check}=watchSite(source,signal)
 check()
 if(world||project.world)throw Error('住宅小区 v1 仅支持未关联存档的平地工程')
 if(!spec.revisit&&(project.estates?.length??0)>=1024)throw Error('小区记录数已达上限')
 const original=spec.revisit?findEstate(project,spec.revisit):undefined
 const street=original&&streetRecord(project,spec.estate.gates[0].targetRoadIds[0])
 const planted=new Set(street?.links.map(l=>l.id))
 const ctx=original?districtCandidate(source,baseItems(project,spec).filter(o=>o.kind!=='prefab'||!planted.has(o.id))):source
 const stamp=sourceStamp(project)
 const gate=spec.estate.gates[0],road=ctx.project.objects.find(o=>o.id===gate.targetRoadIds[0])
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
 let layout:EstateLayout,keep:Map<string,Item>
 try{
  onProgress?.('核对院界、楼位与公共道路',0,1)
  layout=estateLayout(spec,ground,road)
  const move=!!original&&spec.estate.gates.some((g,i)=>original.spec.estate.gates[i].offset!==g.offset)
  if(original){
   const before=move?estateLayout(original.spec,ground,road):layout
   if(original.groundY!==ground||before.targets.some(({x,y,z},i)=>{
    const t=original.targets[i]
    return x!==t.x||y!==t.y||z!==t.z
   }))
    throw Error('原小区地面或人行道接驳位置不一致，请先核对工程')
  }
  siteCheck(ctx,spec,layout,survey)
  keep=original?retainedItems(project,layout,original,move):new Map()
  onProgress?.('核对院界、楼位与公共道路',1,1)
 }catch(e){
  c.issues.push({level:'error',code:'ESTATE_SITE',message:e instanceof Error?e.message:'小区排布失败'})
  return finish()
 }
 const raw=layout.items.filter(o=>!keep.has(o.id))
 const staged=await stageBatches(ctx,spec,raw,c.issues,options,original?.ids??previous?.ids)
 if(staged.items.length!==raw.length||c.issues.some(i=>i.level==='error'))return finish()
 const ids=original?{...original.ids}:staged.ids
 const changed=new Map(staged.items.map(o=>[o.id,o]))
 const items=layout.items.map(o=>keep.get(o.id)??changed.get(ids[o.id])!)
 const groups=layout.groups.map(group=>group.map(k=>ids[k]))
 const {revisit,...saved}=spec
 const record:EstateRecord={algorithm:'estate-1',spec:saved,groups,ids,groundY:ground,target:layout.target,targets:layout.targets,
  wallIds:layout.wallIds.map(k=>ids[k]),pathIds:layout.pathIds.map(k=>ids[k]),
  digests:items.map((o,i)=>original&&keep.has(layout.items[i].id)?original.digests[i]:contentDigest(o))}
 const b=spec.estate.boundary
 layout.metrics.floorRatio=items.reduce((sum,o)=>o.kind==='building'?sum+o.floors*o.width*o.depth:sum,0)/
  ((b.maxX-b.minX+1)*(b.maxZ-b.minZ+1))
 c.items=items;c.ids=ids;c.batches=staged.batches;c.placed={...spec.counts};c.shortfall=zero
 verifyBuildingCounts(spec,items,c.placed,zero,c.issues)
 c.construction=inspectConstruction(items,survey,spec,c.issues,c.batches)
 check()
 onProgress?.('逐门复核到公共人行道的路线',0,1)
 let plants
 if(original&&street)try{
  plants=await clearGate(source,{...project,objects:proposedItems(project,c)},original,record,street,road,c,options)
 }catch(e){
  signal?.throwIfAborted()
  c.issues.push({level:'error',code:'GATE_PLANTS',message:e instanceof Error?e.message:'绿化冲突'})
  return finish()
 }
 const removed=new Set(plants?.removed)
 const scene={...project,objects:proposedItems(project,c).filter(o=>!removed.has(o.id))}
 const {access,issues,...evidence}=await auditEstate(scene,record,signal)
 c.estate={record,metrics:layout.metrics,evidence,retained:[...keep.values()].map(o=>o.id),...(plants?{plants}:{})}
 c.access=access;c.issues.push(...issues)
 c.network.connected=evidence.complete&&access.passed===spec.counts.residential&&
  evidence.gates.every(g=>!g.required||g.status==='pass')
 if(!c.network.connected&&!issues.length)c.issues.push({level:'error',code:'ESTATE_ACCESS',message:'仍有入口未完成复核'})
 c.ready=c.network.connected&&!c.issues.some(i=>i.level==='error')
 if(previous){
  const before=street?{...previous,items:previous.items.filter(o=>!planted.has(o.id))}:previous
  c.diff=compareDistricts(before,{...c,items:c.items.filter(o=>!planted.has(o.id))},groups.flat())
  if(c.diff.added.length||c.diff.removed.length||c.diff.changed.some(id=>id!==ids['wall-'+gate.side]&&id!==ids['path-gate']))
   throw Error('移门会改变其他楼位或主路，请选择另一处门位')
  if(plants){c.diff.changed.push(...plants.changed);c.diff.removed.push(...plants.removed)}
 }
 onProgress?.('逐门复核到公共人行道的路线',1,1)
 return finish()
}
