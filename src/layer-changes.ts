import type {Item,Project} from './model'
import {blockIndex} from './registry'

// Imports can change support and collision without changing a single
// object. A label, search alias or reordered catalog does not change them.
export function catalogPhysicsChanged(p:Project,next:Project){
 const a=p.catalog?.blocks,b=next.catalog?.blocks
 if(a===b)return false
 const before=blockIndex(a),after=blockIndex(b)
 if(before.size!==after.size)return true
 for(const [id,block] of before){
  const other=after.get(id)
  if(block===other)continue
  if(!other||block.defaultState!==other.defaultState||block.blockEntity!==other.blockEntity||
    JSON.stringify(block.properties)!==JSON.stringify(other.properties)||
    JSON.stringify(block.physics)!==JSON.stringify(other.physics))return true
 }
 return false
}

// Project objects are immutable. Most edits preserve all but one reference.
// Locks and labels do not affect the raster. Managed objects may also have
// an ownership fingerprint that includes their name.
function unchanged(a:Item,b:Item,keepName:boolean){
 if(a===b)return true
 const keys=new Set([...Object.keys(a),...Object.keys(b)])
 keys.delete('locked')
 if(!keepName)keys.delete('name')
 for(const k of keys)if(Reflect.get(a,k)!==Reflect.get(b,k))return false
 return true
}

export function changedLayers(before:Item[],after:Item[],shared?:ReadonlySet<string>){
 const old=new Map(before.map(o=>[o.id,o])),live=new Map(after.map(o=>[o.id,o]))
 // Compare only surviving IDs so insertion and deletion don't invalidate
 // every subsequent layer, but swapping two overlapping writes still does.
 const previous=[...old.keys()].filter(id=>live.has(id))
 const order=[...live.keys()].filter(id=>old.has(id))
 const changed=new Set(previous.filter((id,i)=>order[i]!==id))
 for(const [id,o] of old){
  const next=live.get(id)
  if(!next||!unchanged(o,next,!!shared?.has(id)))changed.add(id)
 }
 for(const id of live.keys())if(!old.has(id))changed.add(id)
 return {old,live,changed}
}
