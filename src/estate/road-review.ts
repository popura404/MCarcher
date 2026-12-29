import {checkRange} from '../design-limits'
import {entryGroups} from '../district-entry'
import {catalogPhysicsChanged,changedLayers} from '../layer-changes'
import {bounds,center,touches,type Bounds,type Item,type Point,type Project} from '../model'
import {materialResolver} from '../terrain/properties'
import {auditEstate,type EstateAudit} from './audit'
import {estateLayout} from './layout'
import {changedEstateLayer,contentDigest,interiorLayers,sameHomePlacement} from './ownership'
import {estateAxes} from './perimeter'
import type {EstateRecord} from './types'

function regions(r:EstateRecord){
 const {boundary:b,gates,walk}=r.spec.estate,minY=r.groundY-2,maxY=319
 // Include the outer landing of a possible stair or elevated bridge. Beyond
 // it examine only the connector strips, including the public sidewalk.
 const boxes=[{minX:b.minX-1,maxX:b.maxX+1,minZ:b.minZ-1,maxZ:b.maxZ+1,minY,maxY}]
 const half=(walk?.mainWidth??3)>>1
 for(const [i,gate] of gates.entries()){
  const {at,reach}=estateAxes(r.spec.estate,gate)
  const p=at(gate.offset,reach),q=r.targets[i]
  const dx=p.x===q.x?half:0,dz=p.z===q.z?half:0
  boxes.push({minX:Math.min(p.x,q.x)-dx,maxX:Math.max(p.x,q.x)+dx,
   minZ:Math.min(p.z,q.z)-dz,maxZ:Math.max(p.z,q.z)+dz,minY,maxY})
 }
 return boxes
}

function affected(project:Project,objects:Item[],next=project){
 if(!project.estates?.length)return
 const environment=next.ground!==project.ground||catalogPhysicsChanged(project,next)
 if(!environment&&objects===project.objects&&next.zones===project.zones)return
 const shared=new Set(project.estates.flatMap(r=>[...r.wallIds,...r.pathIds]))
 const {old,live,changed}=changedLayers(project.objects,objects,shared)
 const boxes:Bounds[]=[]
 for(const id of changed){
  const a=old.get(id),b=live.get(id)
  if(a&&!a.hidden)boxes.push(bounds(a))
  if(b&&!b.hidden)boxes.push(bounds(b))
 }
 const zones=next.zones!==project.zones&&JSON.stringify(next.zones)!==JSON.stringify(project.zones)
 if(zones){
  const before=new Map(project.zones.map(z=>[z.id,z])),after=new Map(next.zones.map(z=>[z.id,z]))
  for(const id of new Set([...before.keys(),...after.keys()])){
   const a=before.get(id),b=after.get(id)
   if(JSON.stringify(a)===JSON.stringify(b))continue
   if(a)boxes.push(a)
   if(b)boxes.push(b)
  }
 }
 if(!environment&&!boxes.length&&!changed.size)return
 const records=project.estates.filter(r=>{
  if(environment||Object.values(r.ids).some(id=>changed.has(id))||
   r.spec.estate.gates.some(g=>changed.has(g.targetRoadIds[0])))return true
  return regions(r).some(area=>boxes.some(b=>touches(area,b)))
 })
 if(records.length)return {records,old,live,changed,zones,environment,project}
}
type Changes=NonNullable<ReturnType<typeof affected>>

export const needsEstateRoadReview=(project:Project,objects:Item[],next?:Project)=>!!affected(project,objects,next)

type AuditIssue=EstateAudit['issues'][number]
type Finding=Omit<AuditIssue,'cause'>&{cause:AuditIssue['cause']|'MANAGED_GEOMETRY',estateKey:string,gateKey?:string,point:Point}
export interface EstateRoadReview {
 checked:number
 passed:number
 failed:number
 unknown:number
 errors:number
 affectedIds:string[]
 passedKeys:string[]
 closureKeys:string[]
 mayConfirmClosure?:true
 complete:boolean
 issues:Finding[]
 issueCount:number
}

function finding(r:EstateRecord,i:AuditIssue):Finding{
 const {key:estateKey,gates}=r.spec.estate
 const gate=gates.find(g=>g.key===i.id)
 const roadId=i.roadId??gate?.targetRoadIds[0]
 const point=i.point??r.target
 const home=r.groups.flat().indexOf(i.id??'')
 const where='小区 '+estateKey+(gate?' 院门 '+gate.key:'')+(roadId?' 指定道路 '+roadId:'')+
  (home>=0?' '+(home+1)+' 号楼 '+i.id:'')
 const message=where+' ('+[point.x,point.y,point.z].join(', ')+') '+i.message
 return {...i,estateKey,point,message,...(roadId?{roadId}:{}),...(gate?{gateKey:gate.key}:{})}
}

// The next survey must still recognise its owners, even if a different
// layer happens to provide walkable cells at the old coordinates.
function managed(scene:Project,r:EstateRecord,{old,live,changed,zones,project}:Changes):Finding|undefined{
 const estateKey=r.spec.estate.key,homes=r.groups.flat()
 function error(id:string,reason:string,at?:Point):Finding{
  const o=live.get(id)??old.get(id),home=homes.indexOf(id)
  const point=at??(o?.kind==='building'?entryGroups(o)[0]?.lanes[0]?.door??center(bounds(o)):o?center(bounds(o)):r.target)
  const who=home>=0?(home+1)+' 号楼 '+id:id
  return {id,estateKey,level:'error',code:'ESTATE_GEOMETRY',cause:'MANAGED_GEOMETRY',point,
   message:'小区 '+estateKey+' '+who+' ('+[point.x,point.y,point.z].join(', ')+') '+reason}
 }
 if(scene.ground!==r.groundY)return error(homes[0],'请恢复小区地面高度 Y '+r.groundY)
 const ids=[...homes,...r.wallIds,...r.pathIds]
 const shortened=new Set<string>()
 let designed:Item[]|undefined
 for(const [i,id] of ids.entries()){
  const o=live.get(id)
  if(!o||o.hidden||o.manual)return error(id,'请保留原住宅、围墙和步道，并保持可见。')
  if(!changed.has(id)&&!zones)continue
  if(i<homes.length){
   const previous=old.get(id)
   if(o.kind!=='building')return error(id,'不能替换小区托管的住宅。')
   if(previous?.kind==='building'&&previous.floors>o.floors)shortened.add(id)
   if(previous?.kind!=='building'||!sameHomePlacement(o,previous)){
    // Compare against the recorded layout, not a potentially damaged old
    // project. Restoring the original elevation or entrance is allowed.
    if(!designed){
     const roads=scene.objects.filter(o=>o.kind==='road').filter(o=>!o.hidden)
     const road=roads.find(o=>o.id===r.spec.estate.gates.find(g=>g.required&&g.use!=='vehicle')?.targetRoadIds[0])
     if(!road)return error(id,'请先恢复小区指定的人行道。')
     try{designed=estateLayout(r.spec,r.groundY,road,roads,r).items}
     catch{return error(id,'小区原设计无法还原，请先恢复公共道路并重新勘测。')}
    }
    const original=designed[i]
    if(original.kind!=='building'||!sameHomePlacement(o,original))
     return error(id,'不能直接改变住宅或门廊位置，请使用「局部重算 → 单栋台基」调整台基高度。')
   }
  }else if(o.kind!=='prefab'||o.binding||contentDigest(o)!==r.digests[i])
   return error(id,'不能直接改动托管院墙、步道或接驳，请使用「局部重算」。')
  try{checkRange(o,scene,r.spec.area)}
  catch(e){return error(id,e instanceof Error?e.message:'请核对小区范围及保护区。')}
 }
 const changedLayer=changedEstateLayer(scene.objects,r)
 if(changedLayer)return error(changedLayer,'请保留小区住宅、围墙与步道之间的图层顺序。')
 // An upper-floor furnishing can be above the new roof and therefore
 // invisible to a collision check against the shortened building.
 if(shortened.size){
  const retained=interiorLayers(scene,r),area={...r.spec.estate.boundary,minY:-2048,maxY:2047}
  for(const [id,home] of interiorLayers(project,r)){
   if(!shortened.has(home)||retained.has(id))continue
   const o=live.get(id)
   if(o&&!o.hidden&&touches(bounds(o),area))
    return error(home,'减层后室内构件 '+id+' 将失去所在楼层，请一并移开。',center(bounds(o)))
  }
 }
}

function passed(report:EstateAudit){
 return report.complete&&!report.access.failed&&!report.access.unknown&&report.gates.every(g=>!g.required||g.status==='pass')
}

// An acknowledgement is only an option for a new, unbound solid inside
// an actual opening. It cannot waive a separate edit or an unknown sample.
async function closure(project:Project,r:EstateRecord,changes:Changes,report:EstateAudit,signal?:AbortSignal){
 if(!report.complete||report.truncated||changes.environment||changes.zones||changes.changed.size!==1)return false
 const [id]=changes.changed,o=changes.live.get(id)
 if(!o||changes.old.has(id)||o.kind!=='prefab'||o.hidden||o.binding)return false
 const issue=report.issues.find(i=>i.level==='error')
 if(!issue||issue.code!=='NO_ESTATE_EXIT'||issue.cause!=='ENTRY_BLOCKED'||issue.blockerId!==id||
  report.issues.some(i=>i!==issue&&i.level==='error'))return false
 const e=r.spec.estate,gate=e.gates.find(g=>g.key===issue.id)
 if(!gate)return false
 const {at,reach,thickness}=estateAxes(e,gate),h=gate.width>>1
 const a=at(gate.offset-h,reach-thickness),b=at(gate.offset+h,reach-1),box=bounds(o)
 if(box.minX<Math.min(a.x,b.x)||box.maxX>Math.max(a.x,b.x)||box.minZ<Math.min(a.z,b.z)||
  box.maxZ>Math.max(a.z,b.z)||box.minY<=r.groundY||box.maxY>r.groundY+3)return false
 const resolve=materialResolver(project.catalog?.blocks)
 if(!o.template.palette.every(state=>resolve(state).support===true))return false
 return passed(await auditEstate(project,r,signal))
}

/** Review only affected estates in the merged final scene. Keep this out
 * of parsing: a damaged project must still open so it can be repaired. */
export async function reviewEstateRoads(project:Project,objects:Item[],signal?:AbortSignal,next=project){
 signal?.throwIfAborted()
 const changes=affected(project,objects,next)
 if(!changes)return
 const scene={...next,objects}
 const review:EstateRoadReview={checked:0,passed:0,failed:0,unknown:0,errors:0,affectedIds:[],
  passedKeys:[],closureKeys:[],complete:true,issues:[],issueCount:0}
 for(const r of changes.records){
  signal?.throwIfAborted()
  const problem=managed(scene,r,changes)
  const report=await auditEstate(scene,r,signal)
  signal?.throwIfAborted()
  review.checked++
  review.affectedIds.push(...r.groups.flat())
  if(problem){
   review.issues.push(problem)
   review.issueCount++
  }
  if(problem||!passed(report)){
   review.errors+=Math.max(1,report.access.failed+report.access.unknown)
   if(!report.complete){review.unknown++;review.complete=false}
   else{
    review.failed++
    if(!problem&&await closure(project,r,changes,report,signal))review.closureKeys.push(r.spec.estate.key)
   }
  }else{
   review.passed++
   review.passedKeys.push(r.spec.estate.key)
  }
  review.issueCount+=report.issueCount
  for(const i of report.issues)review.issues.push(finding(r,i))
 }
 signal?.throwIfAborted()
 review.issues.sort((a,b)=>Number(b.level==='error')-Number(a.level==='error'))
 if(review.issues.length>32)review.issues.length=32
 if(review.complete&&review.failed&&review.failed===review.closureKeys.length)review.mayConfirmClosure=true
 return review
}

export function roadReviewError(report?:Omit<EstateRoadReview,'affectedIds'>){
 if(!report||!report.failed&&!report.unknown)return
 return report.issues.find(i=>i.level==='error')?.message??'小区通行未通过复核，请检查住宅、院门和指定人行道'
}

export async function assertEstateRoads(project:Project,objects:Item[],signal?:AbortSignal,next?:Project){
 const message=roadReviewError(await reviewEstateRoads(project,objects,signal,next))
 if(message)throw Error(message)
}
