import type {SamplingContext} from '../agent-sample'
import {baseItems,objectDigest,proposedStreet} from '../city/revisit'
import {checkRange} from '../design-limits'
import {districtCandidate} from '../district-candidate'
import {auditEstate} from '../estate/audit'
import {bounds,touches,type Bounds,type Item,type Project} from '../model'
import {compareDistricts} from '../urban/revision'
import {sourceStamp} from '../urban/snapshot'
import {districtProject,reviewKey,stageBatches} from '../urban/stage'
import {surveySite} from '../urban/survey'
import type {DistrictCandidate,PlanOptions} from '../urban/types'
import {plantStreet,slotKey} from './plant'
import {streetRoad,streetRecord} from './spec'
import type {StreetDistrict,StreetLink,StreetRecord} from './types'
import {auditWalkWidth} from './width'

export function containsBox(a:Bounds,b:Bounds){
 return a.minX<=b.minX&&a.minY<=b.minY&&a.minZ<=b.minZ&&a.maxX>=b.maxX&&a.maxY>=b.maxY&&a.maxZ>=b.maxZ
}
export function plantDigest(o:Item){
 const {hidden,locked,...body}=o
 return objectDigest(body)
}
export function protectedPlant(p:Project,link:StreetLink,o:Item,area:Bounds){
 return o.kind!=='prefab'||o.locked||o.hidden||!!o.manual||plantDigest(o)!==link.digest||
  !containsBox(area,bounds(o))||p.zones.some(z=>touches(bounds(o),z))
}
const roadKey='street-road'
export async function computeStreet(source:SamplingContext,input:StreetDistrict,options:PlanOptions,previous?:DistrictCandidate){
 const {project}=source,{signal,onProgress}=options
 signal?.throwIfAborted()
 if(project.world||source.world)throw Error('街道绿化仅支持未关联存档的平地工程')
 const stamp=sourceStamp(project)
 const {area,street:{roadId,paving,pavingOnly,...settings}}=input
 const spec={...input,area:previous?.spec.area??area}
 const original=streetRoad(project,roadId),published=streetRecord(project,roadId)
 if(!published&&(project.streets?.length??0)>=256)throw Error('工程最多保存 256 条街道绿化记录')
 // A revision may cover only part of an unaccepted candidate. Keep the
 // rest in a private scene. Re-stage its delta against the real project.
 const working=previous?districtProject(project,previous):project
 const prior=streetRecord(working,roadId),road=streetRoad(working,roadId)
 if(road.points.some(p=>p.y!==project.ground))throw Error('请选择与工程地面同高的普通道路')
 if(!touches(area,bounds(road))&&!working.estates?.some(r=>r.spec.estate.gates[0].targetRoadIds[0]===roadId&&touches(r.spec.area,area)))
  throw Error('范围内没有目标道路或相连的院落')
 const paved=paving?{...road,sidewalkMaterial:'minecraft:'+paving}:road
 const paint=paved.sidewalkMaterial!==original.sidewalkMaterial
 if(paint){
  if(original.locked||original.manual)throw Error('道路已锁定或拆分，不能更换人行道铺装')
  checkRange(paved,project,area)
 }
 const zero={warehouse:0,residential:0,shop:0}
 const c:DistrictCandidate={spec,issues:[],items:[],ids:{},marks:[],batches:[],evidence:[],ready:false,
  lots:[],placed:zero,shortfall:{...zero},survey:{water:0,unknown:0,available:0,buffer:0,reserved:0,chunks:0,protected:0},
  network:{roads:[{id:roadKey,role:'main',road:paved,dependsOn:[],grade:0}],connected:false,issues:[],joins:[],deadEnds:[]},
  access:{buildings:[],checked:0,passed:0,unknown:0,failed:0,incomplete:0,notApplicable:0}}
 const check=()=>{
  signal?.throwIfAborted()
  if(source.project!==project||sourceStamp(project)!==stamp)throw Error('工程已更改，请重新规划街道')
 }
 const before=new Map(project.objects.map(o=>[o.id,o])),objects=new Map(working.objects.map(o=>[o.id,o]))
 const priorIds=new Map(prior?.links.map(l=>[slotKey(l.key),l.id]))
 const keep=new Map<string,Item>(),saved=new Map<string,StreetLink>()
 const owned=new Set<string>()
 for(const l of prior?.links??[]){
  const old=objects.get(l.id)
  if(!old)continue
  if(old.kind!=='prefab')throw Error('绿化物件归属已变化，请核对 '+l.id)
  owned.add(l.id)
  if(pavingOnly||!settings.yard&&l.key.includes('-yard-')||protectedPlant(working,l,old,area)){
   keep.set(l.key,old)
   saved.set(l.key,l)
  }else checkRange(old,project,area)
 }
 const fixed=working.objects.filter(o=>!owned.has(o.id)).map(o=>o.id===roadId?paved:o)
 const scene={...working,objects:[...fixed,...keep.values()]}
 const survey=await surveySite(districtCandidate(source,scene.objects),input,options)
 c.survey=survey.stats
 options.onSurvey?.(survey)
 c.issues.push(...survey.issues)
 onProgress?.('按路缘与院落安排绿化',0,1)
 const config={...settings,roadId}
 const result=pavingOnly?{items:[],trees:0,shrubs:0,target:0,furniture:0,skipped:[]}:plantStreet(scene,paved,config,area,keep,signal)
 check()
 onProgress?.('按路缘与院落安排绿化',1,1)
 const reuse:Record<string,string>={[roadKey]:roadId},retained:Item[]=[],raw:Item[]=[]
 function put(key:string,o:Item,id?:string){
  if(id){
   reuse[key]=id
   const real=before.get(id)
   if(real&&objectDigest({...o,id})===objectDigest(real)){
    retained.push(real)
    return
   }
  }
  raw.push({...o,id:key})
 }
 put(roadKey,paved,roadId)
 for(const [key,o] of keep)put(key,o,o.id)
 for(const o of result.items)put(o.id,o,priorIds.get(slotKey(o.id)))
 const ctx=districtCandidate(source,[...baseItems(project,spec),...retained])
 const trial=await stageBatches(ctx,spec,raw,c.issues,options,reuse)
 if(trial.items.length!==raw.length)return c
 c.batches=trial.batches
 c.ids={...reuse,...trial.ids}
 c.items=[...trial.items,...retained]
 const next=new Map(c.items.map(o=>[o.id,o]))
 const links:StreetLink[]=Array.from(saved.values())
 for(const {id:key} of result.items){
  const id=c.ids[key]
  links.push({key,id,digest:plantDigest(next.get(id)!)})
 }
 const record:StreetRecord=pavingOnly&&prior?{...prior,links}:{version:1,spec:config,area:spec.area,links}
 const removed=published?.links.filter(l=>before.has(l.id)&&!next.has(l.id)).map(l=>l.id)??[]
 const totals={trees:0,shrubs:0,furniture:0}
 for(const l of links)if(!next.get(l.id)?.hidden)
  totals[l.key.startsWith('tree-')?'trees':l.key.startsWith('bush-')?'shrubs':'furniture']++
 const skippedCount=result.skipped.length
 if(removed.length&&result.skipped.some(s=>s.reason.includes('上限')))
  c.issues.push({code:'STREET_BUDGET',level:'error',message:'已达本轮绿化数量上限。请缩小范围分区重种，避免遗漏旧物件'})
 const target=result.target+totals.trees-result.trees
 const proposal={...project,objects:proposedStreet(project,c.items,removed)}
 onProgress?.('核对人行道连续净宽',0,1)
 const width=auditWalkWidth(proposal,paved,config.clearWidth,signal)
 c.street={record,width,...totals,target,skippedCount,skipped:result.skipped.slice(0,32),removed,retained:retained.map(o=>o.id)}
 c.network.connected=width.complete&&width.passed
 for(const side of width.sides)if(!side.passed)c.issues.push({code:'SIDEWALK_WIDTH',level:'error',point:side.point,
  message:(side.side==='left'?'左':'右')+'侧净宽 '+side.minimum+' 格，要求 '+width.required+' 格。'+(side.reason??'请移开障碍或调整道路')})
 if(!width.complete)c.issues.push({code:'SIDEWALK_UNKNOWN',level:'error',message:'未能完成整条路的净宽复核，请检查道路或缩小范围'})
 if(totals.trees<config.minimumTrees)c.issues.push({code:'TREE_MINIMUM',level:'error',
  message:'实际 '+totals.trees+' 棵，最低要求 '+config.minimumTrees+' 棵，还差 '+(config.minimumTrees-totals.trees)+' 棵'})
 else if(target>totals.trees)c.issues.push({code:'TREE_TARGET',level:'warning',
  message:'目标 '+target+' 棵，实际 '+totals.trees+' 棵。其余 '+(target-totals.trees)+' 个位置改种灌木或留空'})
 for(const r of project.estates??[]){
  if(r.spec.estate.gates[0].targetRoadIds[0]!==roadId&&!touches(r.spec.area,spec.area))continue
  const audit=await auditEstate(proposal,r,signal)
  for(const k of ['passed','checked','unknown','failed','incomplete'] as const)c.access[k]+=audit.access[k]
  c.issues.push(...audit.issues)
  if(!audit.complete||audit.access.passed!==r.spec.counts.residential)c.network.connected=false
 }
 const originalItems=project.objects.filter(o=>o.id===roadId||published?.links.some(l=>l.id===o.id))
 c.diff=compareDistricts(previous??{...c,items:originalItems},c,[])
 if(!previous)c.diff.changed=c.diff.changed.filter(id=>!c.street!.retained.includes(id))
 if(c.issues.some(i=>i.level==='error')||!c.network.connected)return c
 onProgress?.('核对人行道连续净宽',1,1)
 check()
 c.ready=true
 c.reviewKey=reviewKey(project,c,stamp)
 return c
}
