import type {SamplingContext} from '../agent-sample'
import {computeCity} from '../city/plan'
import {computeEstate} from '../estate/plan'
import {computeFill} from '../infill/plan'
import {computeGreenery} from '../streets/plan'
import {checkAccess} from './access'
import {chooseAlignment} from './alternatives'
import {districtObjects,inspectConstruction,verifyBuildingCounts} from './construction'
import {verifySite,watchSite} from './evidence'
import {planLots,reviseLots} from './lots'
import {shadedLots} from './shaded'
import {assertPrevious,compareDistricts,revisedNetwork} from './revision'
import {stations} from './roads'
import {districtRevision,districtSpec} from './spec'
import {reviewKey,stageBatches} from './stage'
import {surveySite} from './survey'
import {sourceStamp} from './snapshot'
import type {DistrictCandidate,DistrictRevision,DistrictSpec,PlanOptions,RoadNetwork,Survey} from './types'

export async function planDistrict(source:SamplingContext,raw:unknown,options:PlanOptions={}):Promise<DistrictCandidate>{
 const spec=districtSpec(source.project,raw)
 if(spec.fill)return computeFill(source,spec,options)
 if(spec.revisit){
  const original=districtSpec(source.project,{area:spec.area,revisit:spec.revisit})
  if(JSON.stringify(spec)!==JSON.stringify(original))throw Error('先重新勘测已确认街区，再局部重算参数')
 }
 if(spec.street||spec.landscape)return computeGreenery(source,spec,options)
 if(spec.estate){
  const estate=spec.estate,c=await computeEstate(source,{...spec,estate},options)
  // Compare two fully inspected drafts on new sites only. The alternate
  // draft never supplies objects, IDs, or batches to the selected plan.
  if(options.relief&&!spec.revisit&&spec.counts.residential>1&&c.ready){
   const layout=estate.layout==='rows'?'staggered':'rows'
   options.onProgress?.('比较行列与错列布局',0,1)
   const other=await computeEstate(source,{...spec,estate:{...estate,layout}},{signal:options.signal,singleBatch:options.singleBatch})
   options.onProgress?.('比较行列与错列布局',1,1)
   options.signal?.throwIfAborted()
   assertPrevious(source.project,c)
   c.estateComparison={layout,result:other.ready&&other.estate?{
    metrics:other.estate.metrics,passed:other.access.passed,
    longest:Math.max(0,...other.access.buildings.map(b=>b.distance??0)),
    writes:other.batches.reduce((sum,b)=>sum+b.writes,0)
   }:{reason:other.issues.find(i=>i.level==='error')?.message??'未通过复核'}}
   c.reviewKey=reviewKey(source.project,c)
  }
  return c
 }
 if(spec.city)return computeCity(source,{...spec,city:spec.city},options)
 return compute(source,spec,options)
}

export async function replanDistrict(source:SamplingContext,previous:DistrictCandidate,raw:DistrictRevision,options:PlanOptions={}):Promise<DistrictCandidate>{
 options.signal?.throwIfAborted()
 assertPrevious(source.project,previous)
 const {edit,spec}=districtRevision(source.project,previous,raw)
 if(spec.street||spec.landscape)return computeGreenery(source,spec,options,previous)
 if(spec.estate)return computeEstate(source,{...spec,estate:spec.estate},options,previous,edit.estate)
 if(spec.city)return computeCity(source,{...spec,city:spec.city},options,{previous,edit})
 return compute(source,spec,options,{previous,edit})
}

type Revision={previous:DistrictCandidate,edit:DistrictRevision}
async function compute(source:SamplingContext,spec:DistrictSpec,options:PlanOptions,revision?:Revision):Promise<DistrictCandidate>{
 const watched=watchSite(source,options.signal)
 const {ctx,check,evidence}=watched
 check()
 const stamp=sourceStamp(ctx.project)
 if(revision)await verifySite(ctx,revision.previous.evidence,options)
 check()
 const survey=await surveySite(ctx,spec,options)
 check()
 options.onSurvey?.(survey)
 const review=revision?await revisedNetwork(ctx,spec,survey,revision.previous,revision.edit,options):undefined
 const assess=(params:DistrictSpec,network:RoadNetwork)=>assemble(watched,params,survey,network,options,revision,review)
 const result=review?await assess(spec,review.network):await chooseAlignment(ctx,spec,survey,options,assess)
 check()
 if(sourceStamp(ctx.project)!==stamp)throw Error('试算期间工程已变化，请重新规划')
 result.evidence=evidence()
 if(result.ready)result.reviewKey=reviewKey(ctx.project,result,stamp)
 return result
}

async function assemble({ctx,check}:ReturnType<typeof watchSite>,spec:DistrictSpec,survey:Survey,
 network:RoadNetwork,options:PlanOptions,revision?:Revision,review?:Awaited<ReturnType<typeof revisedNetwork>>):Promise<DistrictCandidate>{
 check()
 const issues=[...survey.issues,...network.issues,...(review?.issues??[])]
 if(review&&revision&&review.issues.some(i=>i.level==='error')){
  // Show the dependencies in the last coherent layout. This result is not
  // a replacement for that layout, and cannot be accepted or branched.
  const prior=structuredClone(revision.previous)
  const diff=compareDistricts(prior,prior,review.affected)
  return {...prior,diff,ready:false,reviewKey:undefined,issues,evidence:[]}
 }
 if(!network.connected&&!issues.some(i=>i.level==='error'))issues.push({level:'error',code:'DISCONNECTED',message:'接点之间没有可用通路，请调整接点或选区'})
 const plan=spec.shaded?shadedLots(ctx,spec,survey,network,options):review?await reviseLots(ctx,spec,survey,network,review.source,review.allocation,options):
  await planLots(ctx,spec,survey,network,options)
 check()
 const {lots,placed,shortfall}=plan
 issues.push(...plan.issues)
 options.onProgress?.('复核工程对象',0,1)
 const objects=districtObjects(ctx.project,spec,network,plan,issues,!!revision)
 const staged=await stageBatches(ctx,spec,issues.some(i=>i.level==='error')?[]:objects,issues,options,revision?.previous.ids)
 check()
 if(!issues.some(i=>i.level==='error'))verifyBuildingCounts(spec,staged.items,placed,shortfall,issues,revision?.previous)
 const construction=inspectConstruction(staged.items,survey,spec,issues,staged.batches)
 const points=network.roads.length?stations(network.roads[0].road):[]
 const focus=points[Math.floor(points.length/2)]
 const marks=focus?[{...focus,name:'规划街区 · '+spec.seed}]:[]
 options.onProgress?.('复核工程对象',1,1)
 check()
 const access=await checkAccess(ctx,spec,staged.items,issues,options)
 check()
 if(revision&&review){
  const pass=new Set(access.buildings.filter(b=>b.status==='pass').map(b=>b.id))
  for(const id of review.affected)if(ctx.project.objects.some(o=>o.id===id)&&!pass.has(id))
   issues.push({level:'error',id,code:'LOST_ACCESS',message:'移除道路会让原有建筑失去通路，请恢复道路'})
 }
 const ready=network.connected&&staged.items.length>0&&!issues.some(i=>i.level==='error')
 const result:DistrictCandidate={...staged,spec,marks,network,issues,survey:survey.stats,evidence:[],
  ready,lots,access,shortfall,placed,construction}
 if(revision&&review){
  result.diff=compareDistricts(revision.previous,result,review.affected)
  result.lockLotIds=revision.edit.lockLotIds
  result.lockAreas=revision.edit.lockAreas
  result.layoutDefaults=revision.previous.layoutDefaults??{gap:revision.previous.spec.gap,seed:revision.previous.spec.seed}
 }
 return result
}
