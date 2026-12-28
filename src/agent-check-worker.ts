import {installAdapters} from '../world/adapters.cjs'
import {trial} from './agent-plan'
import type {CatalogData} from './model'
let registry:CatalogData|undefined
self.onmessage=({data:{project,area,text,materials,lesson,reuse,adapters}})=>{
 if(reuse)project.catalog=registry
 else registry=project.catalog
 try{
  if(adapters)installAdapters(adapters)
  postMessage({report:trial(text,project,area,materials,lesson)})}
 catch(e){postMessage({error:(e as Error).message})}
}
