import type {Project} from '../model'
import type {DistrictCandidate,DistrictRevision,DistrictSpec} from './types'
import {contacts,intentSite} from './intent-site'
import {instructions,readReply} from './intent-reply'
import {understand} from './intent-language'

export type DistrictUnderstanding={
 source:'local'|'model'
 summary:string
 questions:string[]
 spec?:DistrictSpec
 edit?:DistrictRevision
}

/** Context is an explicit projection, never an editor or world snapshot. */
export function districtModelRequest(project:Project,prompt:string,base?:Partial<DistrictSpec>,previous?:DistrictCandidate):
 {system:string,prompt:string,context:object}{
 const site=intentSite(project,prompt,base,previous)
 contacts(site,site.spec,[])
 return {system:instructions,prompt:site.prompt,context:site.context}
}

/** The assistant may suggest parameters. Only local code may resolve
 * references and determine geometry. No candidate is created in this step. */
export function interpretDistrict(project:Project,prompt:string,base?:Partial<DistrictSpec>,previous?:DistrictCandidate,reply?:string):DistrictUnderstanding{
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
