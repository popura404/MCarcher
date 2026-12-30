import type {SamplingContext} from '../agent-sample'
import {MAX_TRIAL_WRITES,reviewPlan,TrialWriteLimit} from '../agent-plan'
import {assertRoot,checkedEdit} from '../assembly'
import {cost} from '../design-limits'
import {districtCandidate} from '../district-candidate'
import {bounds,uid,type Item,type Project} from '../model'
import {MAX_OPS,MAX_POINTS} from '../planner'
import {MAX_CELLS} from '../structure'
import {box,districtSpec} from './spec'
import {baseItems,findPlan,objectDigest,proposedItems,saveRecord} from '../city/revisit'
import {reviewedItems} from '../city/batches'
import {estateId,findEstate} from '../estate/spec'
import {validateEstates} from '../estate/records'
import {validateStreets} from '../streets/spec'
import {changeTree} from '../streets/tree'
import {reviewTreeChanges,treeReviewError} from '../streets/tree-review'
import {reviewStreets,streetReviewError} from '../streets/dependencies'
import {fillStreets} from '../infill/types'
import {saveFill,validateFills} from '../infill/record'
import {sourceStamp} from './snapshot'
import type {DistrictCandidate,DistrictSpec,PlanBatch,PlanIssue,PlanOptions} from './types'

class GroupLimit extends Error{}
type Staged=Pick<DistrictCandidate,'items'|'ids'|'batches'>
const empty=():Staged=>({ids:{},items:[],batches:[]})

/** Review normal editor objects in a private draft with the same expansion,
 * range, material and write limits as a manually submitted design. */
export function stageDistrict(ctx:SamplingContext,spec:DistrictSpec,raw:Item[],issues:PlanIssue[],reuse:Record<string,string>={}):Staged{
 const ids:Record<string,string>={},items:Item[]=[],batches:PlanBatch[]=[]
 const {project,world}=ctx
 const taken=new Set(project.objects.map(o=>o.id))
 const estimated=raw.reduce((sum,o)=>sum+cost(o),0)
 if(raw.length>MAX_OPS||estimated>MAX_CELLS){
  issues.push({code:'BUDGET',level:'error',message:'方案预计 '+raw.length+' 项、'+Math.ceil(estimated)+' 格。单批最多 32 项、100 万格，请减少建筑、增大支路间距或缩小选区。'})
  return {ids,items,batches}
 }
 if(!raw.length)return {ids,items,batches}
 const budget={cells:0,volume:0,writes:0},draft={...project,objects:project.objects.slice()}
 for(const local of raw){
  assertRoot(local)
  if(Object.hasOwn(ids,local.id)||local.id==='__proto__')throw Error('候选对象编号重复 '+local.id)
  if(local.kind==='road'&&(local.network?.controls??local.points).length>MAX_POINTS)throw Error('道路超过 512 个控制点，请缩小选区')
  const stable=Object.hasOwn(reuse,local.id)
  let id=stable?reuse[local.id]:uid()
  if(!stable)while(taken.has(id))id=uid()
  ids[local.id]=id
  const part={cells:0,volume:0,writes:0}
  const members=checkedEdit(draft,{...local,id},undefined,spec.area,part)
  if(items.length+members.length>MAX_OPS)throw new GroupLimit('联动展开后超过 32 项，请减少建筑或缩小范围')
  for(const k of ['cells','volume','writes'] as const)
   if((budget[k]+=part[k])>MAX_CELLS)throw new GroupLimit('联动展开后单批预计超过 100 万格')
  for(const o of members){
   const b=bounds(o)
   if(b.minY<(world?.minY??-64)||b.maxY>(world?.maxY??319))throw Error(o.name+' 超出世界高度，请调整区域')
   if(taken.has(o.id))throw Error('工程中已有同编号对象，请重新规划')
   taken.add(o.id)
   items.push(o)
   draft.objects.push(o)
  }
 }
 const result=reviewPlan({objects:draft.objects,notes:items.map(o=>o.name),id:items[0].id},project,b=>ctx.index.query(b))
 for(const message of result.issues)issues.push({level:'error',code:'MATERIAL',message})
 for(const [i,{audit}] of result.changed.entries())if(audit){
  if(!('floors' in audit)||!audit.complete||audit.reachableFloors!==audit.floors)
   issues.push({level:'error',code:'BUILDING',message:items[i].name+' 的楼层通行未通过检查',id:items[i].id})
  if('findings' in audit)for(const message of audit.findings??[])issues.push({level:'warning',code:'INTERIOR',message,id:items[i].id})
 }
 batches.push({ids:items.map(o=>o.id),estimated:budget.cells,writes:result.generatedWrites})
 return {ids,items,batches}
}

/** Accumulate validated batches only in this private scene. Revisions reuse
 * identifiers of the same street/parcel. Never expose a partially valid
 * prefix, even when an abort arrives between the last two batches. */
export async function stageBatches(ctx:SamplingContext,spec:DistrictSpec,raw:Item[],issues:PlanIssue[],
 options:PlanOptions={},reuse:Record<string,string>={}):Promise<Staged>{
 const {signal,onProgress}=options
 signal?.throwIfAborted()
 if(options.singleBatch)return stageDistrict(ctx,spec,raw,issues,reuse)
 const roots=raw.slice().sort((a,b)=>Number(b.kind==='road')-Number(a.kind==='road'))
 const out=empty(),seen=new Set<string>()
 const groups:Item[][]=[]
 let current:Item[]=[],count=0,estimate=0
 for(const item of roots){
  if(seen.has(item.id))throw Error('候选对象编号重复 '+item.id)
  seen.add(item.id)
  const n=1+(item.kind==='building'&&item.assembly?Object.keys(item.assembly.slots).length:0)
  const size=cost(item)
  if(current.length&&(count+n>MAX_OPS||estimate+size>MAX_CELLS)){
   groups.push(current)
   current=[];count=0;estimate=0
  }
  current.push(item);count+=n;estimate+=size
 }
 if(current.length)groups.push(current)
 let scene=ctx
 for(let i=0;i<groups.length;){
  onProgress?.('分批复核',i,groups.length)
  if(i)await new Promise<void>(done=>setTimeout(done,0))
  signal?.throwIfAborted()
  const local:PlanIssue[]=[],group=groups[i]
  let trial:Staged
  try{
   trial=stageDistrict(scene,spec,group,local,reuse)
  }catch(e){
   if(e instanceof GroupLimit||e instanceof TrialWriteLimit){
    if(group.length>1){
     // Split at roots only. No dependent fixture crosses this boundary.
     const mid=group.length>>1
     groups.splice(i,1,group.slice(0,mid),group.slice(mid))
     continue
    }
   }
   signal?.throwIfAborted()
   local.push({code:'BATCH_FAILED',level:'error',message:e instanceof Error?e.message:'批次试算失败'})
   trial=empty()
  }
  const failed=local.some(o=>o.level==='error')
  for(const issue of local)issues.push(failed?{...issue,message:'第 '+(i+1)+' 批 · '+issue.message}:issue)
  if(failed)return empty()
  Object.assign(out.ids,trial.ids)
  out.items.push(...trial.items)
  out.batches.push(...trial.batches)
  scene=districtCandidate(ctx,[...ctx.project.objects,...out.items])
  i++
 }
 if(groups.length)onProgress?.('分批复核',groups.length,groups.length)
 signal?.throwIfAborted()
 return out
}

// Both hosts check the session version and the source chunks. Also compare
// the reviewed values after transferring a structured clone from the worker.
export function reviewKey(project:Project,c:DistrictCandidate,stamp=sourceStamp(project)){
 if(c.fill||c.estate||c.street||c.landscape){
  const {items,reviewKey,...review}=c
  return sourceStamp({...project,objects:items,patches:[],catalog:undefined,cityPlans:undefined,estates:undefined},[stamp,review])
 }
 if(c.city)return sourceStamp({...project,objects:c.items,patches:[],catalog:undefined,cityPlans:undefined},
  [stamp,c.layoutDefaults,c.spec,c.network,c.lots,c.ids,c.batches,c.marks,c.city,c.survey,
   c.lockLotIds,c.lockAreas,c.evidence,c.issues,c.access,c.construction,c.placed,c.shortfall,c.alternatives])
 return JSON.stringify([stamp,c.layoutDefaults,c.spec,c.network,c.lots,c.items,c.ids,c.batches,c.marks,
  c.lockLotIds,c.lockAreas,c.evidence,c.issues,c.access,c.construction,c.placed,c.shortfall,c.alternatives])
}

// Callers bind candidates to an editor session/revision and verify the linked
// world immediately before this synchronous all-or-nothing publication.
export function districtProject(project:Project,candidate:DistrictCandidate):Project{
 const next=assembleDistrict(project,candidate)
 const blocked=treeReviewError(reviewTreeChanges(project,next))??streetReviewError(reviewStreets(project,next))
 if(blocked)throw Error(blocked)
 return next
}

function assembleDistrict(project:Project,candidate:DistrictCandidate):Project{
 if(candidate.spec.fill?.mode==='replay')throw Error('整批重放仅供预览，不能覆盖原件。请使用「只补空地」另行确认新增内容')
 if(!candidate.ready||!candidate.items.length&&!candidate.landscape?.removed.length||candidate.issues.some(i=>i.level==='error'))throw Error('街区方案未通过复核，请修正问题后重试')
 const original=baseItems(project,candidate.spec)
 const ids=new Set(original.map(o=>o.id))
 for(const id of candidate.estate?.plants?.changed??[])ids.delete(id)
 for(const item of candidate.items){
  if(ids.has(item.id))throw Error('工程中已有同编号对象，请重新规划')
  ids.add(item.id)
 }
 districtSpec(project,candidate.spec)
 if(candidate.reviewKey!==reviewKey(project,candidate))throw Error('工程或规划内容已变化，请重新试算街区')
 const record=candidate.city&&saveRecord(candidate,project)
 const retained=new Set(candidate.street?.retained??candidate.landscape?.retained??candidate.estate?.retained)
 const checked=retained.size?{...candidate,items:candidate.items.filter(o=>!retained.has(o.id))}:candidate
 if(!reviewedItems(checked)||
    candidate.batches.some(b=>!b.ids.length||b.ids.length>MAX_OPS||b.estimated>MAX_CELLS||b.writes>MAX_TRIAL_WRITES))
  throw Error('街区批次与复核结果不一致，请重新规划')
 if(candidate.fill){
  const {estates,landscapes,street}=candidate.fill
  const next={...project,objects:[...project.objects,...candidate.items]}
  if(estates.length){
   next.estates=[...project.estates??[],...estates]
   validateEstates(next.estates)
  }
  if(landscapes.length)next.landscapes=[...project.landscapes??[],...landscapes]
  if(street)next.streets=[...project.streets??[],...fillStreets(candidate.fill)]
  if(next.landscapes||next.streets)validateStreets(next,box)
  next.fills=[...project.fills??[],saveFill(next,candidate)]
  validateFills(next,box)
  return next
 }
 if(candidate.street||candidate.landscape){
  const byId=new Map(project.objects.map(o=>[o.id,o]))
  const items=candidate.items.map(o=>{
   if(!retained.has(o.id))return o
   const old=byId.get(o.id)
   if(!old||objectDigest(old)!==objectDigest(o))throw Error('保留的街道对象发生变化，请重新规划')
   return old
  })
  const {tree,street,landscape}=candidate.spec
  if(tree){
   // A species change owns one palette, not the record, its ordering or
   // any other slot. Recheck against the saved tree before publishing.
   const prior=street?project.streets?.find(r=>r.spec.roadId===street.roadId):
    project.landscapes?.find(r=>r.spec.key===landscape?.key)
   const link=prior?.links.find(l=>l.id===tree.id),old=byId.get(tree.id),[next]=checked.items
   if(!old||!link||checked.items.length!==1||next.id!==tree.id||(candidate.street??candidate.landscape!).removed.length||
    objectDigest(next)!==objectDigest({...changeTree(old,link,tree.palette),id:tree.id}))
    throw Error('单棵换种必须只修改所选乔木，请重新试算')
   return {...project,objects:project.objects.map(o=>o===old?next:o)}
  }
  const pin=candidate.spec.parameterPack
  if(candidate.landscape){
   const record=pin?{...candidate.landscape.record,parameterPack:pin}:candidate.landscape.record
   const landscapes=[...project.landscapes?.filter(r=>r.spec.key!==record.spec.key)??[],record]
   return {...project,landscapes,objects:proposedItems(project,candidate,items)}
  }
  const id=candidate.street!.record.spec.roadId
  const source=pin??(street?.pavingOnly?project.streets?.find(r=>r.spec.roadId===id)?.parameterPack:undefined)
  const record=source?{...candidate.street!.record,parameterPack:source}:candidate.street!.record
  const objects=proposedItems(project,candidate,items)
  if(street?.pavingOnly&&!project.streets?.some(r=>r.spec.roadId===id)&&!record.links.length)
   return {...project,objects}
  const streets=[...project.streets?.filter(r=>r.spec.roadId!==id)??[],record]
  return {...project,streets,objects}
 }
 if(candidate.estate){
  const {record}=candidate.estate
  const prior=candidate.spec.revisit?findEstate(project,candidate.spec.revisit):undefined
  const existing=new Map(project.objects.map(o=>[o.id,o]))
  const items=candidate.items.map(o=>{
   if(!retained.has(o.id))return o
   const old=existing.get(o.id)
   if(!prior||!old||objectDigest(old)!==objectDigest(o))throw Error('小区保留项发生变化，请重新勘测')
   return old
  })
  const estates=prior?project.estates!.map(r=>estateId(r)===estateId(prior)?record:r):[...project.estates??[],record]
  validateEstates(estates)
  const plants=candidate.estate.plants
  const patches=plants?[plants.street,...plants.others??[]]:[]
  const streets=plants?project.streets!.map(s=>patches.find(p=>p.spec.roadId===s.spec.roadId)??s):undefined
  const next={...project,estates,...(streets?{streets}:{}),objects:proposedItems(project,candidate,items)}
  if(streets)validateStreets(next,box)
  return next
 }
 const previous=candidate.spec.revisit?findPlan(project,candidate.spec.revisit):undefined
 const cityPlans=previous?project.cityPlans!.map(r=>r===previous?record!:r):[...project.cityPlans??[],record!]
 return {...project,...(record?{cityPlans}:{}),objects:proposedItems(project,candidate),
  marks:previous?project.marks:[...project.marks,...candidate.marks]}
}
