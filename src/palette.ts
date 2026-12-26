import {canonicalState} from '../engine/index.ts'
import {valid,type Project,type Item} from './model'

export type InstanceItem=Extract<Item,{kind:'prefab'}>
export function replaceSlot(p:Project,target:InstanceItem,slot:number,state:string,linked=false):Project{
 if(!p.objects.includes(target)||target.locked)throw Error('请选中已解锁的投影')
 const base=target.template
 if(!Number.isInteger(slot)||slot<0||slot>=base.palette.length)throw Error('投影材质不存在')
 const next=canonicalState(state)
 if(next===base.palette[slot])return p
 const palette=base.palette.slice();palette[slot]=next
 // A single new palette, sharing the immutable sparse block pairs. An
 // explicitly locked instance retains its original referenced asset.
 const replacement={...base,palette}
 const objects=p.objects.map(o=>{
  if(o.kind!=='prefab'||o!==target&&(!linked||o.template!==base||o.locked))return o
  return valid({...o,template:replacement})
 })
 const library=linked?p.library.map(t=>t===base?replacement:t):p.library
 return {...p,objects,library}
}
