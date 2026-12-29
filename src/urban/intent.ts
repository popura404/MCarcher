import type {Project} from '../model'
import type {SamplingContext} from '../agent-sample'
import {checkWaterway} from '../city/intent'
import {createGrid} from '../terrain/grid'
import {readGrid} from '../terrain/inspect'
import type {DistrictCandidate,DistrictRevision,DistrictSpec,PlanOptions} from './types'
import {contacts,intentSite} from './intent-site'
import {instructions,readReply} from './intent-reply'
import {understand,wantsFill} from './intent-language'
import {wantsEstate} from '../estate/intent'
import {wantsStreet} from '../streets/intent'

export type DistrictUnderstanding={
 source:'local'|'model'
 summary:string
 defaults?:string[]
 questions:string[]
 spec?:DistrictSpec
 edit?:DistrictRevision
}

/** Context is an explicit projection, never an editor or world snapshot. */
export function districtModelRequest(project:Project,prompt:string,base?:Partial<DistrictSpec>,previous?:DistrictCandidate):
 {system:string,prompt:string,context:object}{
 const site=intentSite(project,prompt,base,previous)
 if(wantsFill(site))throw Error('街区自动填充请使用本地理解或手动填写参数')
 if(wantsEstate(site))throw Error('住宅小区请使用本地理解或手动填写参数')
 if(wantsStreet(site))throw Error('街道绿化请使用本地理解或手动填写参数')
 contacts(site,site.spec,[])
 return {system:instructions,prompt:site.prompt,context:site.context}
}

/** The assistant may suggest parameters. Only local code may resolve
 * references and determine geometry. No candidate is created in this step. */
function resolve(project:Project,prompt:string,base?:Partial<DistrictSpec>,previous?:DistrictCandidate,reply?:string):DistrictUnderstanding{
 const source=reply===undefined?'local':'model'
 function ask(questions:string[]):DistrictUnderstanding{
  return {source,questions,summary:'请先补充或核对规划要求'}
 }
 try{
  const site=intentSite(project,prompt,base,previous)
  const model=reply===undefined?undefined:readReply(site,reply)
  if(model?.mode==='clarify')return ask(model.questions)
  return {source,questions:[],...understand(site,model)}
 }catch(e){
  return ask([e instanceof Error?e.message:'规划要求无法识别，请检查选区、接点和风格'])
 }
}

function waterArea(answer:DistrictUnderstanding,previous?:DistrictCandidate){
 if(answer.spec?.city?.water==='existing')return answer.spec.area
 if(answer.edit?.city?.params?.water==='existing')return previous?.spec.area
}
function unresolved(answer:DistrictUnderstanding,e:unknown):DistrictUnderstanding{
 return {source:answer.source,questions:[e instanceof Error?e.message:'无法核实河流，请重新选择完整河段'],summary:'请先核对现有水系'}
}

export function interpretDistrict(project:Project,prompt:string,base?:Partial<DistrictSpec>,previous?:DistrictCandidate,reply?:string):DistrictUnderstanding{
 const answer=resolve(project,prompt,base,previous,reply)
 const area=waterArea(answer,previous)
 if(!area)return answer
 try{
  if(project.world)throw Error('请先关联并勘测底图，再确认沿用现有河道')
  checkWaterway(createGrid(project,area))
  return answer
 }catch(e){return unresolved(answer,e)}
}

/** Linked worlds can only be checked through the host sampler. No
 * chunk data, file paths or model-supplied coordinates enter a reply. */
export async function interpretDistrictAt(ctx:SamplingContext,prompt:string,base?:Partial<DistrictSpec>,
 previous?:DistrictCandidate,reply?:string,options:PlanOptions={}):Promise<DistrictUnderstanding>{
 options.signal?.throwIfAborted()
 const answer=resolve(ctx.project,prompt,base,previous,reply)
 const area=waterArea(answer,previous)
 if(!area)return answer
 let grid
 try{
  grid=await readGrid(ctx,area,options)
 }catch{
  options.signal?.throwIfAborted()
  return unresolved(answer,new Error('无法读取关联底图，请重新关联并复核所选河段'))
 }
 try{checkWaterway(grid,options);return answer}
 catch(e){
  options.signal?.throwIfAborted()
  return unresolved(answer,e)
 }
}
