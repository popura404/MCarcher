import type {SamplingContext} from '../agent-sample'
import {reviewPlan} from '../agent-plan'
import {checkedEdit} from '../assembly'
import {cost} from '../design-limits'
import {bounds,uid,type Item,type Project} from '../model'
import {MAX_OPS,MAX_POINTS} from '../planner'
import {MAX_CELLS} from '../structure'
import type {DistrictCandidate,DistrictSpec,PlanBatch,PlanIssue} from './types'

/** Review normal editor objects in a private draft with the same expansion,
 * range, material and write limits as a manually submitted design. */
export function stageDistrict(ctx:SamplingContext,spec:DistrictSpec,raw:Item[],issues:PlanIssue[]){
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
  if(Object.hasOwn(ids,local.id))throw Error('候选对象编号重复 '+local.id)
  if(local.kind==='road'&&local.points.length>MAX_POINTS)throw Error('道路超过 512 个路点，请缩小选区')
  let id=uid()
  while(taken.has(id))id=uid()
  ids[local.id]=id
  const members=checkedEdit(draft,{...local,id},undefined,spec.area,budget)
  if(items.length+members.length>MAX_OPS)throw Error('联动展开后超过 32 项，请减少建筑或缩小范围')
  for(const o of members){
   const b=bounds(o)
   if(b.minY<(world?.minY??-64)||b.maxY>(world?.maxY??319))throw Error(o.name+' 超出世界高度，请调整区域')
   if(taken.has(o.id))throw Error('工程中已有同编号对象，请重新规划')
   taken.add(o.id)
   items.push(o)
   draft.objects.push(o)
  }
 }
 const result=reviewPlan({objects:draft.objects,notes:items.map(o=>o.name),id:items[0].id},project,false,b=>ctx.index.query(b))
 for(const message of result.issues)issues.push({level:'error',code:'MATERIAL',message})
 for(const [i,{audit}] of result.changed.entries())if(audit){
  if(!('floors' in audit)||!audit.complete||audit.reachableFloors!==audit.floors)
   issues.push({level:'error',code:'BUILDING',message:items[i].name+' 的楼层通行未通过检查',id:items[i].id})
  if('findings' in audit)for(const message of audit.findings??[])issues.push({level:'warning',code:'INTERIOR',message,id:items[i].id})
 }
 batches.push({ids:items.map(o=>o.id),estimated:budget.cells,writes:result.generatedWrites})
 return {ids,items,batches}
}

// Callers bind candidates to an editor session/revision and verify the linked
// world immediately before this synchronous all-or-nothing publication.
export function districtProject(project:Project,candidate:DistrictCandidate):Project{
 if(!candidate.ready||!candidate.items.length||candidate.issues.some(i=>i.level==='error'))throw Error('街区方案未通过复核，请修正问题后重试')
 const ids=new Set(project.objects.map(o=>o.id))
 for(const item of candidate.items){
  if(ids.has(item.id))throw Error('工程中已有同编号对象，请重新规划')
  ids.add(item.id)
 }
 return {...project,objects:[...project.objects,...candidate.items],marks:[...project.marks,...candidate.marks]}
}
