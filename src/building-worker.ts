import {drawing,type DrawingRequest} from './building-drawing'
import {auditBuilding,type BuildingAudit} from './building-audit'
let cache:{version:number,audit:BuildingAudit}|undefined
self.onmessage=({data}:{data:DrawingRequest&{serial:number,version:number}})=>{
 try{
  const {serial,version}=data
  const out=drawing(data)
  if(cache?.version!==version)cache={version,audit:auditBuilding(data.b)}
  const transfer:Transferable[]=[]
  for(const plane of [out.plan,out.elevation,out.roof])if(plane)transfer.push(plane.blocks.buffer,plane.depths.buffer)
  postMessage({serial,out,audit:cache.audit},{transfer})
 }catch(err){postMessage({serial:data.serial,error:(err as Error).message})}
}
