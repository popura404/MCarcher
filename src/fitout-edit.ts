import type {Building,DetailBox} from '../engine/model.ts'
import {validateFitout} from './architecture'
type Cell={x:number,z:number}
export type Grab={from:Cell,box:DetailBox,action:'paint'|'move'|'duplicate'|'paste',id:number}
// Work in the original floor grid. The structure generator rotates all
// attached cuboids and directional states together when the building turns.
export function shiftPiece(a:DetailBox,dx:number,dz:number):DetailBox{
 return [a[0]+dx,a[1],a[2]+dz,a[3]+dx,a[4],a[5]+dz,a[6]]
}
export function dropAt({from,action,box}:Grab,to:Cell,axisLock=false):DetailBox{
 let dx=to.x-from.x,dz=to.z-from.z
 if(action==='paste')return shiftPiece(box,to.x-box[0],to.z-box[2])
 if(axisLock){
  if(Math.abs(dx)>Math.abs(dz))dz=0
  else dx=0
 }
 if(action==='paint')return [from.x+Math.min(0,dx),box[1],from.z+Math.min(0,dz),from.x+Math.max(0,dx),box[4],from.z+Math.max(0,dz),box[6]]
 return shiftPiece(box,dx,dz)
}
// A cheap per-pointer check. Validate only the pending cuboid while
// dragging, then validate the entire snapshot once at commit time.
export function placementIssue(b:Building,i:number,a:DetailBox){
 if(a[0]<1||a[2]<1||a[3]>b.width-2||a[5]>b.depth-2)return '超出室内边界'
 if(a[1]>a[4])return '底高不能高于顶高'
 try{validateFitout({...b,floorPlans:{[i]:{...b.floorPlans?.[i],details:[a]}}})}
 catch(e){return (e as Error).message.replace(/^第 \d+ 层摆件 1 /,'')}
 return ''
}
