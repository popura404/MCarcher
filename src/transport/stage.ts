import type {Road} from '../../engine/model.ts'
import {reviewMaterials,TrialWriteLimit,MAX_TRIAL_WRITES} from '../agent-plan'
import {validateAssemblies,projectFormat} from '../assembly-data'
import {cost,checkRange} from '../design-limits'
import {valid,type Bounds,type Project} from '../model'
import {MAX_OPS} from '../planner'
import {MAX_CELLS} from '../structure'
import {sourceStamp} from '../urban/snapshot'
import type {PlanBatch,PlanOptions} from '../urban/types'
import {replaceRoads} from './edit'
import type {NetworkReview} from './request'

/** A bridge or tunnel is one indivisible operation. First bound each
 * complete object, then account for the writes of its actual generator. */
export function reviewRoadBatches(p:Project,area:Bounds,roads:Road[],remove:string[],options:PlanOptions={}){
 const result:PlanBatch[]=[],edits=new Map(roads.map(o=>[o.id,o])),old=new Map(p.objects.map(o=>[o.id,o]))
 const sizes=new Map<string,number>()
 function review(ids:string[]){
  options.signal?.throwIfAborted()
  if(!ids.length)return
  const changes=ids.flatMap(id=>edits.get(id)??[])
  try{
   const {problems,writes}=reviewMaterials(changes,p)
   if(problems.size)throw Error([...problems].slice(0,6).join('、'))
   result.push({ids,estimated:ids.reduce((s,id)=>s+sizes.get(id)!,0),writes})
  }catch(e){
   if(!(e instanceof TrialWriteLimit))throw e
   if(ids.length<2)throw Error('单条道路 '+ids[0]+' 附属结构超过 125 万次试写，请分段设计')
   const middle=ids.length>>1
   review(ids.slice(0,middle));review(ids.slice(middle))
  }
 }
 let batch:string[]=[],size=0
 for(const id of [...remove,...edits.keys()]){
  const before=old.get(id),after=edits.get(id)
  if(before){
   if(before.kind!=='road'||before.locked||before.hidden)throw Error('无法更改隐藏、锁定或非道路对象 '+id)
   checkRange(before,p,area)
  }else if(!after)throw Error('找不到要移除的道路 '+id)
  if(after){valid(after);checkRange(after,p,area)}
  const estimate=Math.ceil(Math.max(before?cost(before):0,after?cost(after):0))
  if(estimate>MAX_CELLS)throw Error('单条道路 '+id+' 连同桥隧与净空预计 '+estimate+' 格，超过 100 万格，请缩短路段')
  if(size+estimate>MAX_CELLS||batch.length>=MAX_OPS){review(batch);batch=[];size=0}
  sizes.set(id,estimate);batch.push(id);size+=estimate
 }
 review(batch)
 if(options.singleBatch&&result.length>1)throw Error('道路超过单批预算，请减少数量或分段设计')
 return result
}

export function reviewStamp(p:Project,c:NetworkReview){
 // Fold the generated roads into the hash as normal project objects. Do
 // not transfer another copy of all terrain arrays or construction columns.
 const meta=[c.algorithm,c.spec,c.remove,c.changes,c.graph,c.issues,c.routes,c.batches,c.evidence,c.ready]
 return sourceStamp({...p,objects:p.objects.concat(c.roads)},meta)
}
/** Host checks the session and linked-world evidence before publication. */
export function networkProject(p:Project,c:NetworkReview){
 if(!c.ready||c.issues.some(i=>i.level==='error')||!c.batches.length)throw Error('路网尚未通过试算或没有编辑')
 if(c.stamp!==reviewStamp(p,c))throw Error('工程或路网内容已变化，请重新试算')
 const expected=[...c.remove,...c.roads.map(r=>r.id)]
 const actual=c.batches.flatMap(b=>b.ids)
 if(expected.length!==actual.length||expected.some((id,i)=>id!==actual[i])||
    c.batches.some(b=>!b.ids.length||b.ids.length>MAX_OPS||b.writes>MAX_TRIAL_WRITES||b.estimated>MAX_CELLS))
  throw Error('路网批次与已审核内容不一致')
 const next=replaceRoads(p,c.roads,c.remove)
 validateAssemblies(next.objects,projectFormat(next.objects,next.patches))
 return next
}
