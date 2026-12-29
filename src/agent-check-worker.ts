import {trial} from './agent-plan'
import type {CatalogData} from './model'
let registry:CatalogData|undefined
self.onmessage=({data:{project,area,text,materials,reuse}})=>{
 if(reuse)project.catalog=registry
 else registry=project.catalog
 try{
  // This snapshot omits unchanged prefabs. The full scene is inspected
  // by entryReview when the worker result is merged on the main thread.
  postMessage({report:trial(text,project,area,materials,false)})
 }
 catch(e){postMessage({error:(e as Error).message})}
}
