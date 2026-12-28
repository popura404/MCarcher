import type {SamplingContext} from '../agent-sample'
import {reviewMaterials} from '../agent-plan'
import {checkedEdit} from '../assembly'
import {auditBuilding} from '../building-audit'
import {bounds,center,projectFormat,type Item,type Project} from '../model'
import {validateAssemblies} from '../assembly-data'
import {checkChangedAccess} from '../urban/access'
import {watchSite} from '../urban/evidence'
import type {PlanOptions} from '../urban/types'
import {paintStyle,styleMaterialIssues} from './paint'
import {resolveStyle} from './presets'
import {styleTargets} from './targets'
import type {StylePreview,StyleRequest} from './types'

function replace(project:Project,changes:Item[]){
 const byId=new Map(changes.map(o=>[o.id,o]))
 if(byId.size!==changes.length)throw Error('风格结果有重复对象')
 const objects=project.objects.map(o=>{
  const next=byId.get(o.id)
  if(!next)return o
  if(o.kind!==next.kind||o.locked||o.hidden)throw Error('目标对象已更改，请重新预览风格')
  byId.delete(o.id)
  return next
 })
 if(byId.size)throw Error('找不到风格的目标对象，请重新预览')
 return objects
}

export function styleProject(project:Project,preview:StylePreview):Project{
 if(!preview.ready||!preview.changes.length||preview.materials.length||preview.issues.some(i=>i.level==='error'))
  throw Error('风格尚未通过检查，请重新预览')
 const preset=resolveStyle(project,preview.request.ref)
 const {eligible}=styleTargets(project,preview.request,preset)
 // A worker response is a clone. Reapply the whitelist to the current
 // objects so the caller cannot overwrite geometry or edited floor plans.
 const changes=eligible.map(o=>[o,paintStyle(o,preset)] as const)
  .filter(([before,after])=>before!==after).map(([,o])=>o)
 if(changes.length!==preview.changes.length||changes.some((o,i)=>JSON.stringify(o)!==JSON.stringify(preview.changes[i])))
  throw Error('风格或目标对象已更改，请重新预览')
 return {...project,objects:replace(project,changes)}
}

/** Review an entire selection privately. Only painted roots are returned.
 * Linked fixtures are independently regenerated for validation, but their
 * immutable snapshots and hand-authored names stay on the original objects. */
export async function previewStyle(source:SamplingContext,input:StyleRequest,options:PlanOptions={}):Promise<StylePreview>{
 const {signal,onProgress}=options
 const {ctx,check,evidence}=watchSite(source,signal)
 check()
 if(!input||typeof input!=='object'||Object.keys(input).some(k=>!['ref','target','excludeIds','grade'].includes(k)))
  throw Error('请提供风格版本和套用范围')
 const request=structuredClone(input),p=ctx.project
 const preset=resolveStyle(p,request.ref)
 const {eligible,skipped,area}=styleTargets(p,request,preset)
 const used={...preset}
 if(!eligible.some(o=>o.kind==='building'))delete used.building
 if(!eligible.some(o=>o.kind==='road'))delete used.road
 const materials=styleMaterialIssues(p,used)
 const preview:StylePreview={request,skipped,changes:[],affected:[],materials,issues:[],evidence:[],ready:false}
 const {changes,issues,affected}=preview
 if(materials.length)return preview
 const chunks=new Map<string,[number,number]>()
 let slice=performance.now()
 const pause=async()=>{
  check()
  if(performance.now()-slice<12)return
  await new Promise<void>(done=>setTimeout(done,0))
  check()
  slice=performance.now()
 }
 onProgress?.('核对风格与材料',0,eligible.length)
 for(const [i,o] of eligible.entries()){
  await pause()
  try{
   const painted=paintStyle(o,preset)
   if(painted===o||Object.keys({...o,...painted}).every(k=>Reflect.get(o,k)===Reflect.get(painted,k))){
    skipped.push({id:o.id,name:o.name,reason:'当前外观已相同'})
    continue
   }
   const members=checkedEdit(p,painted,o,area)
   const review=reviewMaterials(members,p,ctx.world?(x,_y,z)=>{
    const cx=x>>4,cz=z>>4
    chunks.set(cx+','+cz,[cx,cz])
    if(chunks.size>8192)throw Error('受影响的区块超过 8192 个，请缩小套用范围')
   }:undefined)
   if(review.problems.size)throw Error([...review.problems].slice(0,4).join('、'))
   if(o.kind==='building'&&painted.kind==='building'){
    const before=auditBuilding(o),after=auditBuilding(painted)
    if(!after.complete||!before.complete)throw Error('单体建筑体积超过通行巡检上限，请排除此建筑')
    if(after.reachableFloors<before.reachableFloors||after.entryWidth!==before.entryWidth||
       after.levels.some((l,i)=>l.reachableDoors<before.levels[i].reachableDoors||l.reachableStairs<before.levels[i].reachableStairs))
     throw Error('风格会影响原有门或楼梯的通行，请更换材料')
   }
   changes.push(painted)
   affected.push(o.id)
  }catch(e){
   issues.push({level:'error',code:'STYLE_OBJECT',message:'「'+o.name+'」'+(e instanceof Error?e.message:'风格套用失败'),id:o.id,point:center(bounds(o))})
  }finally{
   if(i%8===0||i===eligible.length-1)onProgress?.('核对风格与材料',i+1,eligible.length)
  }
 }
 check()
 if(!changes.length||issues.length)return preview
 if(p.world&&!ctx.world)throw Error('请先重新关联原存档，再预览风格')
 const coords=[...chunks.values()]
 for(let i=0;i<coords.length;i+=8){
  const group=coords.slice(i,i+8)
  const data=await ctx.readChunks(group,true)
  check()
  for(const [j,[cx,cz]] of group.entries()){
   const c=data[j]
   if(!c||'error' in c||c.partial||!c.sections||c.cx!==cx||c.cz!==cz){
    issues.push({level:'error',code:'UNKNOWN_CHUNK',point:{x:cx*16,y:p.ground,z:cz*16},
     message:'无法核对区块 ('+cx+', '+cz+')，请补读或排除相关对象'})
   }
  }
  onProgress?.('读取关联底图',i+group.length,coords.length)
 }
 check()
 const objects=replace(p,changes)
 if(changes.some(o=>o.kind==='building'&&o.assembly))validateAssemblies(objects,projectFormat(objects))
 await checkChangedAccess(ctx,objects,issues,options)
 check()
 preview.evidence=evidence()
 preview.ready=!issues.some(i=>i.level==='error')
 return preview
}
