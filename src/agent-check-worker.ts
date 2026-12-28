import {trial} from './agent-plan'
import type {CatalogData} from './model'
let registry:CatalogData|undefined
self.onmessage=({data:{project,area,text,materials,reuse}})=>{
 if(reuse)project.catalog=registry
 else registry=project.catalog
 try{
  postMessage({report:trial(text,project,area,materials)})
 }
 catch(e){postMessage({error:(e as Error).message})}
}
