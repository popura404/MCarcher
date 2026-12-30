import {generate} from '../../engine/index.ts'
import type {SamplingContext} from '../agent-sample'
import {proposedStreet} from '../city/revisit'
import {districtCandidate} from '../district-candidate'
import {estateAxes} from '../estate/perimeter'
import type {EstateRecord} from '../estate/types'
import {bounds,touches,type Item,type Point,type Project,type Road} from '../model'
import {stageBatches} from '../urban/stage'
import type {DistrictCandidate,PlanOptions} from '../urban/types'
import {plantStreet,slotKey} from './plant'
import {plantDigest,protectedPlant} from './plan'
import {auditTrees,treeReviewError} from './tree-review'
import type {StreetRecord} from './types'
import {auditWalkWidth} from './width'
import {profileClear} from './spec'

export type GatePlants={street:StreetRecord,others?:StreetRecord[],changed:string[],removed:string[]}

export class GateConflict extends Error{
 constructor(readonly id:string,readonly point:Point){
  super('新门位与锁定、手改或跨界绿化冲突，请另选门位 · '+id+' ('+[point.x,point.y,point.z].join(', ')+')')
 }
}

/** A gate edit owns only its immediate clearance and its connector.
 * Check actual occupied cells, never the bounding box of a whole tree. */
export async function clearGate(source:SamplingContext,project:Project,old:EstateRecord,record:EstateRecord,street:StreetRecord,
 road:Road,c:DistrictCandidate,options:PlanOptions):Promise<GatePlants|undefined>{
 const {estate,area}=record.spec,full=street.spec.allowCanopyOverWalk===false
 const changed=estate.gates.flatMap((gate,i)=>{
  if(gate.offset===old.spec.estate.gates[i].offset)return []
  const {at,outward,reach,thickness}=estateAxes(estate,gate)
  const half=Math.floor(gate.width/2)+1,t=record.targets[i]
  const a=at(gate.offset-half,reach-thickness-3),b=at(gate.offset+half,outward(t.x,t.z))
  return [{minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),minZ:Math.min(a.z,b.z),maxZ:Math.max(a.z,b.z),
   minY:project.ground,maxY:project.ground+(full?16:4)}]
 })
 if(!changed.length)return
 const byId=new Map(project.objects.map(o=>[o.id,o])),keep=new Map<string,Item>()
 // The new approach can run well past the gate apron and turn along
 // the last row of houses. Test only newly paved cells of that path.
 const linkId=record.ids['path-gate'],before=source.project.objects.find(o=>o.id===linkId),after=byId.get(linkId)
 if(before?.kind!=='prefab'||after?.kind!=='prefab')throw Error('未找到院门接驳步道')
 const approach=new Set<string>()
 generate([after],(x,_,z)=>{approach.add(x+','+z)})
 generate([before],(x,_,z)=>{approach.delete(x+','+z)})
 const path={...bounds(after),maxY:project.ground+(full?16:2)}
 const affected=new Map<string,string>()
 let budget=0
 for(const l of street.links){
  const o=byId.get(l.id)
  if(!o||o.kind!=='prefab')continue
  let conflict:Point|undefined
  const box=bounds(o)
  for(const b of [...changed,path])if(touches(b,box)){
   if((budget+=o.template.blocks.length)>4000000)throw Error('院门附近构件过多，无法复核绿化')
   generate([o],(x,y,z)=>{if(b!==path||approach.has(x+','+z))conflict??={x,y,z}},b)
   if(conflict)break
  }
  if(!conflict){keep.set(l.key,o);continue}
  if(protectedPlant(project,l,o,area))throw new GateConflict(o.id,conflict)
  affected.set(slotKey(l.key),o.id)
 }
 const relink=new Set(affected.values())
 const scene={...project,objects:project.objects.filter(o=>!relink.has(o.id)),
  estates:project.estates!.map(r=>r===old?record:r)}
 const raw=affected.size?plantStreet(scene,road,street.spec,area,keep,options.signal)
  .items.filter(o=>affected.has(slotKey(o.id))):[]
 const reuse=Object.fromEntries(raw.map(o=>[o.id,affected.get(slotKey(o.id))!]))
 const batch=await stageBatches(districtCandidate(source,scene.objects),c.spec,raw,c.issues,options,reuse)
 if(batch.items.length!==raw.length)throw Error('院门附近的绿化调整未通过施工复核')
 const next=new Map(batch.items.map(o=>[o.id,o]))
 const links=street.links.flatMap(l=>{
  if(!relink.has(l.id))return [l]
  const o=next.get(l.id)
  return o?[{id:l.id,key:raw.find(a=>reuse[a.id]===l.id)!.id,digest:plantDigest(o)}]:[]
 })
 // Preserve layer order and recheck the entire street, even for an empty planting strip.
 const removed=[...relink].filter(id=>!next.has(id))
 const final={...scene,objects:proposedStreet(project,batch.items,removed)}
 const trees=auditTrees(final,{...street,links},options.signal)
 c.issues.push(...trees.issues)
 const problem=treeReviewError(trees)
 if(problem)throw Error('移门后绿化复核未通过，'+problem)
 const yardOnly=street.links.length>0&&street.links.every(l=>l.key.includes('-yard-'))
 const width=auditWalkWidth(final,road,
  Math.max(profileClear(road),street.spec.clearWidth),options.signal,yardOnly?area:undefined)
 if(width.frontage)c.issues.push({code:'GATE_FRONTAGE',level:'warning',message:'院内绿化仅复核所接街段净宽，未穿越交叉道路'})
 if(!width.complete||!width.passed)throw Error('移门后人行道连续净宽未通过复核')
 if(!affected.size&&links.length===street.links.length)return
 c.batches.push(...batch.batches)
 c.items.push(...batch.items)
 if(removed.length)c.issues.push({level:'warning',code:'GATE_PLANTS',
  message:'新门位需移除 '+removed.length+' 件未锁定的绿化或设施，请核对明细后确认'})
 return {street:{...street,links},changed:[...next.keys()],removed}
}
