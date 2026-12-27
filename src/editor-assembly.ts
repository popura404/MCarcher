import {bounds,type Bounds,type Item,type Project,type World} from './model'
import {reviewMaterials} from './agent-plan'

export const linked=(o:Item)=>o.kind==='building'?!!o.assembly:o.kind==='prefab'&&!!o.binding

/** Check the actual generated materials, including rotated states and the
 * dimensions of both projections. A bad member rejects the entire edit. */
export function checkLinkedPlacement(p:Project,changes:Item[],world?:Pick<World,'minY'|'maxY'>){
 const members=changes.filter(linked)
 if(!members.length)return
 const lo=world?.minY??-64,hi=world?.maxY??319
 for(const o of members){
  const b=bounds(o)
  if(b.minY<lo||b.maxY>hi)throw Error('联动建筑超出维度高度 '+lo+' 至 '+hi+' · '+o.name)
 }
 const {problems}=reviewMaterials(members,p)
 if(problems.size)throw Error([...problems].slice(0,4).join('，'))
}

/** Pointer moves shift the selection box only. The gesture builds its new
 * members once on release and uses the same transaction as keyboard edits. */
export function movedFootprint(b:Bounds,original:Item,ghost?:Item){
 if(!ghost)return b
 if(original.kind!=='building'||!original.assembly||ghost.kind!=='building')return bounds(ghost)
 const dx=ghost.x-original.x,dy=ghost.y-original.y,dz=ghost.z-original.z
 return {minX:b.minX+dx,maxX:b.maxX+dx,minY:b.minY+dy,maxY:b.maxY+dy,minZ:b.minZ+dz,maxZ:b.maxZ+dz}
}
