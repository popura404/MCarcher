import type {Project} from './model'
import {sceneDelta,applyDelta} from './spatial'

/** A template already saved in the library may be placed for the first
 * time in a later save. Separate postMessage calls do not share identity.
 * Resolve these links by index before serializing the worker snapshot. */
export function archiveDelta(last:Project|undefined,p:Project){
 const changes:Partial<Project>={catalog:p.catalog,world:p.world}
 for(const k of ['format','name','ground','marks','library','patches','zones','stylePresets','cityPlans','estates','streets','landscapes','fills'] as const){
  if(p[k]!==last?.[k])Object.assign(changes,{[k]:p[k]})
 }
 if(p.catalog&&p.catalog===last?.catalog)delete changes.catalog
 const patch=sceneDelta(last?.objects,p.objects)
 let links:Uint32Array|undefined
 if(last&&p.library.length&&(p.objects!==last.objects||p.library!==last.library)){
  const byTemplate=new Map(p.library.map((t,i)=>[t,i]))
  const pairs:number[]=[]
  for(let i=0;i<p.objects.length;i++){
   const item=p.objects[i]
   if(item.kind!=='prefab'||item===last.objects[i]&&p.library===last.library)continue
   const index=byTemplate.get(item.template)
   if(index!==undefined)pairs.push(i,index)
  }
  if(pairs.length)links=Uint32Array.from(pairs)
 }
 return {changes,patch,links}
}
export function archiveSnapshot(last:Project|undefined,{changes,patch,links}:ReturnType<typeof archiveDelta>):Project{
 let objects=applyDelta(last?.objects||[],patch)
 const library=changes.library??last?.library??[]
 if(links)for(let i=0;i<links.length;i+=2){
  const at=links[i],o=objects[at],template=library[links[i+1]]
  if(!template||o.kind!=='prefab')throw Error('投影引用无效')
  if(o.template===template)continue
  if(objects===last?.objects)objects=objects.slice()
  objects[at]={...o,template}
 }
 const project={...last,...changes,objects} as Project
 // An own undefined in the delta means undo/delete the last custom style.
 if(project.stylePresets===undefined)delete project.stylePresets
 if(project.cityPlans===undefined)delete project.cityPlans
 if(project.estates===undefined)delete project.estates
 if(project.streets===undefined)delete project.streets
 if(project.landscapes===undefined)delete project.landscapes
 if(project.fills===undefined)delete project.fills
 return project
}
