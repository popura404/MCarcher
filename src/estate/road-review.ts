import {bounds,touches,type Bounds,type Item,type Point,type Project} from '../model'
import {auditEstate,type EstateAudit} from './audit'
import type {EstateRecord} from './types'

type Road=Extract<Item,{kind:'road'}>
const visible=(o:Item):o is Road=>o.kind==='road'&&!o.hidden
function geometry({name,locked,...road}:Road){
 return JSON.stringify(road)
}

// A target can be outside the construction selection by one block.
// Other roads can also take ownership of a crossing or an indoor L7 link.
function affected(project:Project,objects:Item[]){
 if(!project.estates?.length||objects===project.objects)return []
 const old=new Map(project.objects.filter(visible).map(r=>[r.id,r]))
 const next=new Map(objects.filter(visible).map(r=>[r.id,r]))
 // Order affects ownership at an overlap. Only compare surviving roads
 // so an insertion or deletion does not flag every following street.
 const priorOrder=[...old.keys()].filter(id=>next.has(id))
 const order=[...next.keys()].filter(id=>old.has(id))
 const moved=new Set(priorOrder.filter((id,i)=>order[i]!==id))
 const changed=new Set<string>(),boxes:Bounds[]=[]
 for(const id of new Set([...old.keys(),...next.keys()])){
  const a=old.get(id),b=next.get(id)
  if(!moved.has(id)&&(a===b||a&&b&&geometry(a)===geometry(b)))continue
  changed.add(id)
  if(a)boxes.push(bounds(a))
  if(b)boxes.push(bounds(b))
 }
 if(!changed.size)return []
 return project.estates.filter(({spec:{estate},targets,groundY})=>{
  if(estate.gates.some(g=>changed.has(g.targetRoadIds[0])))return true
  // Include outside landings and elevated road decks that can bridge a wall.
  const b=estate.boundary
  const area={minX:b.minX-1,maxX:b.maxX+1,minZ:b.minZ-1,maxZ:b.maxZ+1,minY:groundY-1,maxY:319}
  for(const p of targets){
   area.minX=Math.min(area.minX,p.x);area.maxX=Math.max(area.maxX,p.x)
   area.minZ=Math.min(area.minZ,p.z);area.maxZ=Math.max(area.maxZ,p.z)
  }
  return boxes.some(b=>touches(area,b))
 })
}

export const needsEstateRoadReview=(project:Project,objects:Item[])=>affected(project,objects).length>0

type Finding=EstateAudit['issues'][number]&{estateKey:string,point:Point}
export interface EstateRoadReview {
 checked:number
 passed:number
 failed:number
 unknown:number
 errors:number
 affectedIds:string[]
 complete:boolean
 issues:Finding[]
 issueCount:number
}

function finding(r:EstateRecord,i:EstateAudit['issues'][number]):Finding{
 const {key:estateKey,gates}=r.spec.estate
 const gate=gates.find(g=>g.key===i.id)
 const roadId=i.roadId??gate?.targetRoadIds[0]
 const point=i.point??r.target
 const where='小区 '+estateKey+(gate?' 院门 '+gate.key:'')+(roadId?' 指定道路 '+roadId:'')
 const message=where+' ('+[point.x,point.y,point.z].join(', ')+') '+i.message
 return {...i,estateKey,point,message,...(roadId?{roadId}:{})}
}

/** Review the proposed final raster. Keep this out of project parsing:
 * a damaged saved project must still open so the road can be repaired. */
export async function reviewEstateRoads(project:Project,objects:Item[],signal?:AbortSignal){
 signal?.throwIfAborted()
 const records=affected(project,objects)
 if(!records.length)return
 const scene={...project,objects}
 const review:EstateRoadReview={checked:0,passed:0,failed:0,unknown:0,errors:0,affectedIds:[],complete:true,issues:[],issueCount:0}
 for(const r of records){
  const report=await auditEstate(scene,r,signal)
  signal?.throwIfAborted()
  review.checked++
  review.affectedIds.push(...r.groups.flat())
  if(!report.complete||report.access.failed||report.gates.some(g=>g.required&&g.status!=='pass')){
   review.errors+=Math.max(1,report.access.failed+report.access.unknown)
   if(!report.complete){review.unknown++;review.complete=false}
   else review.failed++
  }else review.passed++
  review.issueCount+=report.issueCount
  for(const i of report.issues)review.issues.push(finding(r,i))
 }
 review.issues.sort((a,b)=>Number(b.level==='error')-Number(a.level==='error'))
 if(review.issues.length>32)review.issues.length=32
 return review
}

export function roadReviewError(report?:Omit<EstateRoadReview,'affectedIds'>){
 if(!report||!report.failed&&!report.unknown)return
 return report.issues.find(i=>i.level==='error')?.message??'道路变更后的院门通行未通过复核，请恢复指定人行道'
}

export async function assertEstateRoads(project:Project,objects:Item[],signal?:AbortSignal){
 const message=roadReviewError(await reviewEstateRoads(project,objects,signal))
 if(message)throw Error(message)
}
