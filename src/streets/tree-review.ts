import {generate,type Emit} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import {roadBudget} from '../agent-sample'
import {groundBlock} from '../eyedropper'
import {catalogPhysicsChanged,changedLayers} from '../layer-changes'
import {bounds,design,touches,type Item,type Point,type Project} from '../model'
import {SceneIndex} from '../spatial'
import {materialResolver} from '../terrain/properties'
import type {PlanIssue} from '../urban/types'
import type {LandscapeRecord,StreetRecord} from './types'
import {sightBox,windowRays} from './windows'
import {auditPromenade,promenadePrefix} from './promenade'

type RecordOfTrees=StreetRecord|LandscapeRecord
type TreeIssue=PlanIssue&{blockerId?:string}
export interface TreeAudit {
 registered:number
 valid:number
 complete:boolean
 issues:TreeIssue[]
}

const leaf=/_leaves(\[|$)/,stem=/_(wood|log)(\[|$)/
const records=(p:Project):RecordOfTrees[]=>[...p.streets??[],...p.landscapes??[]]
const keyOf=(r:RecordOfTrees)=>'roadId' in r.spec?r.spec.roadId:r.spec.key
const isTree=(link:{key:string})=>link.key.startsWith('tree-')

class TreeLimit extends Error{}

// Use the same ordered raster as the editor, including explicit air and
// the final manual layer. Only materialize one tree and its support cells
// at a time. An earlier road can still be a bridge through the crown.
function inspector(p:Project,signal?:AbortSignal){
 const objects=new Map(p.objects.map(o=>[o.id,o])),index=new SceneIndex(p.objects)
 const treeIds=new Set(records(p).flatMap(r=>r.links.filter(isTree).map(l=>l.id)))
 const resolve=materialResolver(p.catalog?.blocks),chargeRoads=roadBudget(8_000_000)
 let work=0
 function charge(n=1){
  if((work>>10)!==((work+n)>>10))signal?.throwIfAborted()
  if((work+=n)>8_000_000)throw new TreeLimit()
 }
 function inspect(record:RecordOfTrees,id:string):TreeIssue|undefined{
  const o=objects.get(id),{area,spec}=record
  const fail=(reason:string,point?:Point,blockerId?:string,code='TREE_SITE'):TreeIssue=>({
   level:'warning',code,id,point,blockerId,
   message:'乔木 '+id+' '+reason+(blockerId?' · '+blockerId:'')+
    (point?' ('+[point.x,point.y,point.z].join(', ')+')':'')
  })
  if(o?.kind!=='prefab'||o.binding)return fail('原物件缺失或归属改变')
  const b=bounds(o),origin={x:b.minX,y:b.minY,z:b.minZ}
  if(o.hidden)return fail('已隐藏，未计入有效树数',origin)
  if(b.minX<area.minX||b.minY<area.minY||b.minZ<area.minZ||
    b.maxX>area.maxX||b.maxY>area.maxY||b.maxZ>area.maxZ)return fail('已移出绿化范围',origin)
  if(o.template.blocks.length>16000||Math.max(o.template.width,o.template.depth,o.template.height)>24)
   throw new TreeLimit()
  const median='kind' in spec&&spec.kind==='median'
  const bank='kind' in spec&&spec.kind==='waterfront'
  const box={...b,minY:b.minY-(bank?2:1)}
  const width=b.maxX-b.minX+1,slice=width*(b.maxZ-b.minZ+1)
  const at=(x:number,y:number,z:number)=>(y-box.minY)*slice+(z-b.minZ)*width+x-b.minX
  const positions:{x:number,y:number,z:number,i:number,leaves:boolean}[]=[]
  const expected=new Map<number,boolean>()
  let trunk=false,root=false
  generate([o],(x,y,z,state)=>{
   if(isAir(state))return
   const i=at(x,y,z),leaves=leaf.test(state)
   expected.set(i,leaves)
   positions.push({x,y,z,i,leaves})
   trunk||=stem.test(state)
   if(y===b.minY&&(median||bank||state==='minecraft:rooted_dirt'))root=true
  })
  if(!trunk||!root||!positions.some(q=>q.leaves))return fail('缺少根部、树干或树冠',origin)
  if(spec.windowSight)for(const home of index.query(sightBox(b))){
   if(home.kind!=='building')continue
   let point:Point|undefined
   windowRays(home,b,charge,(x,y,z)=>{if(expected.has(at(x,y,z)))point??={x,y,z}})
   if(point)return fail('占用外窗前方的视线空间',point,home.id)
  }
  const near=index.query(box).filter(v=>!v.hidden&&touches(bounds(v),box))
  charge(near.length+positions.length)
  for(const item of near)if(item.kind==='prefab')charge(item.template.blocks.length/2)
  try{chargeRoads(near,box)}catch{throw new TreeLimit()}
  const green=new Set<number>(),owners=new Map<number,string>(),states=new Map<number,string>()
  let owner='',obstacle:TreeIssue|undefined
  const emit:Emit=(x,y,z,state)=>{
   charge()
   const i=at(x,y,z)
   if(y>=b.minY){
    if(!expected.has(i))return
    if(owner!==id&&!obstacle&&!isAir(state)&&!(expected.get(i)&&treeIds.has(owner)&&leaf.test(state)))
     obstacle=fail('树干或树冠与既有物件相交',{x,y,z},owner)
   }
   owners.set(i,owner)
   states.set(i,state)
  }
  emit.source=key=>{owner=key}
  if(median)emit.roadSurface=({x,y,z,roadId,cell})=>{
   if(y===b.minY-1&&roadId===spec.targetId&&cell?.kind==='green'&&cell.structure==='ground'&&
    !cell.junction&&!cell.crossing&&!cell.lamp)green.add(at(x,y,z))
  }
  design(near,emit,box)
  let crown=false,overlap:TreeIssue|undefined
  for(const {x,y,z,i,leaves} of positions){
   const by=owners.get(i)
   if(by!==id){
    // Only another registered crown may share a leaf. Both trees must
    // retain their own stem, base and at least one leaf after composition.
    if(leaves&&by&&treeIds.has(by)&&leaf.test(states.get(i)!)){
     overlap??=fail('树冠被邻树完全覆盖',{x,y,z},by)
    }else return fail('最终方块被覆盖',{x,y,z},by)
   }else if(leaves)crown=true
   if(median){
    const k=at(x,b.minY-1,z)
    if(!green.has(k)||owners.get(k)!==spec.targetId)
     return fail('已离开原道路的有效中央绿带',{x,y:b.minY-1,z},owners.get(k))
   }
   if(y===b.minY)for(let h=y-1;h>=box.minY;h--){
    const k=at(x,h,z),m=resolve(states.get(k)??groundBlock(p.ground,h))
    if(m.blockEntity||m.fluid||m.support===false)return fail('树木下方缺少支撑',{x,y:h,z},owners.get(k))
    if(!m.support)return fail('支撑材质未核实',{x,y:h,z},owners.get(k),'TREE_INCOMPLETE')
   }
  }
  return obstacle??(!crown?overlap:undefined)
 }
 return (record:RecordOfTrees,requiredId?:string)=>{
  const links=record.links.filter(isTree)
  for(const {id} of links)treeIds.add(id)
  const audit:TreeAudit={registered:links.length,valid:0,complete:true,issues:[]}
  if('kind' in record.spec&&record.spec.promenade)try{
   const issue=auditPromenade(p,record as LandscapeRecord,charge)
   if(issue)audit.issues.push(issue)
  }catch(e){
   if(!(e instanceof TreeLimit))throw e
   audit.complete=false
   audit.issues.push({code:'WATERFRONT_PATH',level:'error',message:'滨水步道复核超出预算，请缩小范围'})
   return audit
  }
  for(const {id} of links){
   signal?.throwIfAborted()
   try{
    const issue=inspect(record,id)
    if(!issue){audit.valid++;continue}
    if(issue.code==='TREE_INCOMPLETE')audit.complete=false
    if(id===requiredId||issue.code==='TREE_INCOMPLETE')issue.level='error'
    audit.issues.push(issue)
   }catch(e){
    if(!(e instanceof TreeLimit))throw e
    audit.complete=false
    audit.issues.push({code:'TREE_BUDGET',level:'error',id,message:'乔木 '+id+' 的叠层或支撑复核超出预算，请缩小范围或检查树形'})
    break
   }
  }
  const minimum=record.spec.minimumTrees
  if(audit.complete&&audit.valid<minimum){
   const first=audit.issues.find(i=>i.code==='TREE_SITE')
   audit.issues.unshift({code:'TREE_MINIMUM',level:'error',id:first?.id,point:first?.point,blockerId:first?.blockerId,
    message:keyOf(record)+' 最低树数 '+minimum+' 棵，登记 '+audit.registered+' 棵，有效 '+audit.valid+' 棵，还差 '+
     (minimum-audit.valid)+' 棵'+(first?'。'+first.message:'')})
  }
  return audit
 }
}

export function auditTrees(p:Project,record:RecordOfTrees,signal?:AbortSignal,requiredId?:string){
 signal?.throwIfAborted()
 return inspector(p,signal)(record,requiredId)
}

function affected(p:Project,next:Project){
 const plans=records(next)
 if(!plans.length)return []
 if(p.ground!==next.ground||catalogPhysicsChanged(p,next))return plans
 const prior=new Set(records(p))
 const {old,live,changed}=changedLayers(p.objects,next.objects)
 const edits=new SceneIndex([...changed].flatMap(id=>[old.get(id),live.get(id)].filter((o):o is Item=>!!o&&!o.hidden)))
 return plans.filter(r=>!prior.has(r)||'kind' in r.spec&&r.spec.promenade&&changed.has(r.spec.targetId)||r.links.some(l=>{
  const path=l.key.startsWith(promenadePrefix)
  if(!isTree(l)&&!path)return false
  if(changed.has(l.id))return true
  const tree=live.get(l.id)
  if(!tree||tree.hidden)return false
  const b=bounds(tree),box=path?{...b,minY:b.minY-1,maxY:b.maxY+2}:
   {...r.spec.windowSight?sightBox(b):b,minY:b.minY-('kind' in r.spec&&r.spec.kind==='waterfront'?2:1)}
  return edits.query(box).some(o=>touches(bounds(o),box))
 }))
}
export const needsTreeReview=(p:Project,next:Project)=>!!affected(p,next).length
export function reviewTreeChanges(p:Project,next:Project,signal?:AbortSignal):TreeAudit|undefined{
 signal?.throwIfAborted()
 const plans=affected(p,next)
 if(!plans.length)return
 const review=inspector(next,signal),out:TreeAudit={registered:0,valid:0,complete:true,issues:[]}
 for(const r of plans){
  const audit=review(r)
  out.registered+=audit.registered
  out.valid+=audit.valid
  out.complete&&=audit.complete
  out.issues.push(...audit.issues)
  if(!out.complete)break
 }
 out.issues.sort((a,b)=>Number(b.level==='error')-Number(a.level==='error'))
 if(out.issues.length>32)out.issues.length=32
 return out
}
export const treeReviewError=(audit?:TreeAudit)=>audit?.issues.find(i=>i.level==='error')?.message
