import type {SamplingContext} from '../agent-sample'
import {bounds,center,touches,type Item} from '../model'
import {districtCandidate} from '../district-candidate'
import {affectedBuildings} from '../district-plan'
import {auditDistrict,type DistrictBuilding,type DistrictIssue} from '../district-audit'
import type {DistrictAccess,DistrictSpec,PlanIssue,PlanOptions} from './types'

type Finding={building:DistrictBuilding,issues:DistrictIssue[]}
const summary={pass:'passed',fail:'failed',unknown:'unknown',not_applicable:'notApplicable'} as const
const labels={pass:'可达',fail:'入口或通路受阻',unknown:'通行情况未知',not_applicable:'未找到附近人行道'}

/** Validate the final combined blocks. Use compact groups so widely scattered
 * front doors stay under the sampler's 128-chunk and 500,000-cell ceilings. */
export async function checkAccess(ctx:SamplingContext,spec:DistrictSpec,items:Item[],issues:PlanIssue[],options:PlanOptions={}):Promise<DistrictAccess>{
 const old=ctx.project.objects,combined=[...old,...items],next=districtCandidate(ctx,combined)
 const added=new Set(items.filter(o=>o.kind==='building').map(o=>o.id))
 const affected=new Set(affectedBuildings(old,combined,16,next.index))
 const saved=new Set(spec.keepIds)
 const entries=old.filter(o=>!o.hidden&&(
  o.kind==='building'&&(affected.has(o.id)||touches(bounds(o),spec.area))||
  o.kind==='prefab'&&!o.binding&&!o.manual&&touches(bounds(o),spec.area)
 ))
 return compareAccess(ctx,next,added,entries,affected,saved,issues,options)
}

/** A palette edit cannot close the entrance to an adjacent, unselected home. */
export function checkChangedAccess(ctx:SamplingContext,objects:Item[],issues:PlanIssue[],options:PlanOptions={},scope?:Set<string>){
 const next=districtCandidate(ctx,objects)
 const affected=scope??new Set(affectedBuildings(ctx.project.objects,objects,16,next.index))
 const entries=objects.filter(o=>o.kind==='building'&&!o.hidden&&affected.has(o.id))
 return compareAccess(ctx,next,new Set(),entries,affected,new Set(),issues,options)
}

async function compareAccess(ctx:SamplingContext,next:SamplingContext,added:Set<string>,entries:Item[],
 affected:Set<string>,saved:Set<string>,issues:PlanIssue[],options:PlanOptions):Promise<DistrictAccess>{
 const {signal,onProgress}=options
 const result:DistrictAccess={buildings:[],checked:0,passed:0,failed:0,unknown:0,notApplicable:0,incomplete:0}
 const byId=new Map(next.project.objects.map(o=>[o.id,o]))
 const earlier=entries.filter(o=>o.kind==='building').map(o=>o.id)
 const auditIds=[...added,...entries.map(o=>o.id)]
 const total=earlier.length+auditIds.length
 let done=0
 async function audit(source:SamplingContext,ids:string[],stage:string){
  const findings=new Map<string,Finding>()
  async function group(part:string[]):Promise<void>{
   signal?.throwIfAborted()
   const report=await auditDistrict(source,{ids:part,radius:16,includePath:true},signal)
   if(part.length>1&&(report.truncated||report.issues.some(i=>i.code==='SEARCH_LIMIT'))){
    const at=Math.floor(part.length/2)
    await group(part.slice(0,at))
    await group(part.slice(at))
    return
   }
   for(const building of report.buildings){
    findings.set(building.id,{building,issues:report.issues.filter(i=>i.buildingId===building.id)})
   }
   done+=part.length
   onProgress?.(stage,done,total)
   signal?.throwIfAborted()
  }
  for(let i=0;i<ids.length;i+=8)await group(ids.slice(i,i+8))
  return findings
 }
 if(!total)return result
 onProgress?.('记录原有入口',0,total)
 const before=await audit(ctx,earlier,'记录原有入口')
 const after=await audit(next,auditIds,'检查人行道通路')
 for(const id of auditIds){
  const current=after.get(id),prior=before.get(id)?.building
  const o=byId.get(id)!,fresh=added.has(id)
  if(!current){
   result.incomplete++
   issues.push({level:'error',code:'INCOMPLETE',id,point:center(bounds(o)),message:o.name+' 未完成通行复核，请缩小范围重新规划'})
   continue
  }
  const {building:b,issues:details}=current
  result.checked++
  result[summary[b.status]]++
  result.buildings.push(b)
  const narrowed=prior?b.openWidth<prior.openWidth:fresh&&b.openWidth<b.entryWidth
  const lost=b.status!=='pass'&&(fresh||prior?.status==='pass')
  const unverified=b.status==='unknown'&&(affected.has(id)||saved.has(id)||o.locked)
  const failed=!!(narrowed||lost||unverified)
  if(b.status==='pass'&&!narrowed)continue
  const detail=details.find(i=>i.severity==='error')??details[0]
  if(detail?.code==='SEARCH_LIMIT')result.incomplete++
  const reason=narrowed?'入口净宽不足，剩余 '+b.openWidth+' 格':o.kind==='prefab'?'投影无主入口资料':labels[b.status]
  issues.push({level:failed?'error':'warning',code:narrowed?'ENTRY_NARROWED':detail?.code??'ACCESS',id,
   point:detail?.at??b.entry??center(bounds(o)),message:(fresh?'新建':'保留')+'「'+o.name+'」'+reason+'。'+(detail?.hint??'请检查建筑和道路位置。')})
 }
 return result
}
