import {design,key,type Bounds,type Item,type HistoryPatch} from './model'
import {within,type CellMap} from './baseline'
import {SceneIndex} from './spatial'
import {roadBudget} from './agent-sample'
import type {Emit} from '../engine/model.ts'

// Single-object patches must leave other objects' cells and history to their
// owners or a whole-project export. An explicit air write also owns a cell.
export function otherOwners(scene:Item[],coords:CellMap,owners:Map<string,number>,old:HistoryPatch[],area?:Bounds){
 if(!scene.some(o=>!o.hidden&&!owners.has(o.id)))return
 const index=new SceneIndex(scene),clips=new Map<string,Bounds>()
 const previous=new Set<string>(),claimed=new Set<string>()
 function include(x:number,y:number,z:number){
  const k=key(x>>4,z>>4),b=clips.get(k)
  if(!b)clips.set(k,{minX:x,maxX:x,minY:y,maxY:y,minZ:z,maxZ:z})
  else{
   b.minX=Math.min(b.minX,x);b.maxX=Math.max(b.maxX,x)
   b.minY=Math.min(b.minY,y);b.maxY=Math.max(b.maxY,y)
   b.minZ=Math.min(b.minZ,z);b.maxZ=Math.max(b.maxZ,z)
  }
 }
 for(const [x,y,z] of coords.values())include(x,y,z)
 for(const batch of old)for(const row of batch.changes){
  const [x,y,z]=row
  if(!owners.has(batch.ids[row[6]??0])||area&&!within(area,x,y,z))continue
  previous.add([x,y,z].join())
  include(x,y,z)
 }
 const charge=roadBudget(4800000)
 let writes=0,selected=false
 const observe:Emit=(x,y,z)=>{
  if(++writes>4800000)throw Error('施工范围内重叠对象过多，请按选区分段导出')
  const k=[x,y,z].join()
  if(selected)claimed.delete(k)
  else if(coords.has(k)||previous.has(k))claimed.add(k)
 }
 observe.source=id=>{selected=owners.has(id)}
 for(const clip of clips.values()){
  const local=index.query(clip)
  if(!local.some(o=>!o.hidden&&!owners.has(o.id)))continue
  charge(local,clip)
  design(local,observe,clip)
 }
 return claimed
}
