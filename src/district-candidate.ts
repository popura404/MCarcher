import {SceneIndex} from './spatial'
import {restorePreview,indexHistory} from './baseline'
import {key,type Item,type Project} from './model'
import type {SamplingContext} from './agent-sample'

/** An uncommitted plan needs its own index and hidden-owner policy.
 * Keep the live project's identity checks, including during async reads. */
export function districtCandidate(vp:SamplingContext&{original?:boolean},objects:Item[],next?:Project):SamplingContext{
 const base=vp.project,world=vp.world
 const project={...(next??base),objects}
 let index:SceneIndex|undefined,history:ReturnType<typeof indexHistory>|undefined,hidden:Set<string>|undefined
 function check(){
  if(vp.original||vp.project!==base||vp.world!==world)throw Error('视图或工程已改变，请返回设计并重新巡检')
 }
 check()
 return {
  world,
  get project(){check();return project},
  get index(){check();return index??=new SceneIndex(objects)},
  readChunks(coords,detail){check();return vp.readChunks(coords,detail)},
  restore(c){
   check()
   if(!world||!project.patches.length)return
   history??=indexHistory(project.patches)
   hidden??=new Set(objects.filter(o=>o.hidden).map(o=>o.id))
   restorePreview(c,history.get(key(c.cx,c.cz)),hidden,project.zones,world.minY)
  }
 }
}
