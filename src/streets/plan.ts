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
import type {DistrictCandidate,DistrictSpec,PlanOptions} from '../urban/types'
import {plantStreet,slotKey} from './plant'
import {landscapeNames,profileClear,streetKeys,streetRoad,streetRecord,streetSpec} from './spec'
import type {LandscapeSpec,PlantResult,StreetLink,StreetRecord} from './types'
import {buildingConflict,changeTree,plantDigest} from './tree'
import {auditTrees} from './tree-review'
import {auditBoundWidth,auditWalkWidth} from './width'
import {plantMedian} from './median'
import {plantPark,auditPark} from './park'
import {plantWaterfront} from './waterfront'
import {promenadePrefix} from './promenade'

export function containsBox(a:Bounds,b:Bounds){
 return a.minX<=b.minX&&a.minY<=b.minY&&a.minZ<=b.minZ&&a.maxX>=b.maxX&&a.maxY>=b.maxY&&a.maxZ>=b.maxZ
}
export {plantDigest}
// A saved slot survives manual edits. A moved tree outside the site,
// hidden prefab or replacement without a trunk and leaves cannot meet a quota.
export function visibleTree(o:Item|undefined,site:Bounds){
 if(o?.kind!=='prefab'||o.hidden||!containsBox(site,bounds(o)))return false
 const {blocks,palette}=o.template
 let trunk=false,crown=false
 for(let i=1;i<blocks.length;i+=2){
  const state=palette[blocks[i]]
  trunk||=/_(wood|log)(\[|$)/.test(state)
  crown||=/_leaves(\[|$)/.test(state)
  if(trunk&&crown)return true
 }
 return false
}
export function protectedPlant(p:Project,link:StreetLink,o:Item,area:Bounds){
 return o.kind!=='prefab'||o.locked||o.hidden||!!o.manual||plantDigest(o)!==link.digest||
  !containsBox(area,bounds(o))||p.zones.some(z=>touches(bounds(o),z))
}
const roadKey='street-road'
const plan={median:plantMedian,waterfront:plantWaterfront}
function findRecord(p:Project,s:LandscapeSpec){return p.landscapes?.find(r=>r.spec.key===s.key)}
function streetExtent(a:Bounds,b:Bounds){
 const site={minX:Math.min(a.minX,b.minX),maxX:Math.max(a.maxX,b.maxX),
  minY:Math.min(a.minY,b.minY),maxY:Math.max(a.maxY,b.maxY),
  minZ:Math.min(a.minZ,b.minZ),maxZ:Math.max(a.maxZ,b.maxZ)}
 const w=site.maxX-site.minX+1,d=site.maxZ-site.minZ+1
 if(w>1024||d>1024||w*d>393216)throw Error('该道路累计绿化范围过大，请拆分道路后分别规划')
 return site
}

export async function computeGreenery(source:SamplingContext,input:DistrictSpec,options:PlanOptions,previous?:DistrictCandidate){
 const {project}=source,{signal,onProgress}=options
 signal?.throwIfAborted()
 if(project.world||source.world)throw Error('街道绿化仅支持未关联存档的平地工程')
 const stamp=sourceStamp(project)
 const {area,street:requested,landscape:s,tree}=input
 const {roadId,paving,pavingOnly}=requested??{}
 const published=s?findRecord(project,s):streetRecord(project,roadId!)
 if(!published&&((s?project.landscapes:project.streets)?.length??0)>=256)throw Error('同类绿化记录最多保存 256 条')
 // A revision may cover only part of an unaccepted candidate. Keep the
 // rest in a private scene. Re-stage its delta against the real project.
 const working=previous?districtProject(project,previous):project
 const prior=s?findRecord(working,s):streetRecord(working,roadId!)
 // A paving-only revision inherits the exact working record, including any
 // unconfirmed revisions. Its audit must never use a temporary lower target.
 const street=pavingOnly?streetSpec(working,{roadId,paving,pavingOnly}):requested
 const spec={...input,...(street?{street,seed:street.seed}:{}),area:previous?.spec.area??area}
 const site=prior&&(s||containsBox(prior.area,area)||pavingOnly)?prior.area:
  prior?.links.length?streetExtent(prior.area,spec.area):spec.area
 if(s&&!containsBox(site,area))throw Error('重种范围超出原绿化分区，请使用原范围或另设规划编号')
 if(tree){
  const config=street??s!
  if(previous||!prior||!containsBox(area,prior.area)||!containsBox(prior.area,area)||
   Object.keys(config).length!==Object.keys(prior.spec).length||
   Object.keys(config).some(k=>JSON.stringify(Reflect.get(config,k))!==JSON.stringify(Reflect.get(prior.spec,k))))
   throw Error('单树换种仅支持已保存的原范围与原方案，不能同时调整其他参数')
  if(!prior.links.some(l=>l.id===tree.id&&l.key.startsWith('tree-')))throw Error('这棵树不属于所选绿化方案')
 }
 const road=street?streetRoad(working,roadId):undefined
 if(road?.points.some(p=>p.y!==project.ground))throw Error('请选择与工程地面同高的普通道路')
 const paved=paving&&road?{...road,sidewalkMaterial:'minecraft:'+paving}:road
 if(paved&&paved.sidewalkMaterial!==road?.sidewalkMaterial){
  if(paved.locked||paved.manual)throw Error('道路已锁定或拆分，不能更换人行道铺装')
  checkRange(paved,project,area)
 }
 const zero={warehouse:0,residential:0,shop:0}
 const c:DistrictCandidate={spec,issues:[],items:[],ids:{},marks:[],batches:[],evidence:[],ready:false,
  lots:[],placed:zero,shortfall:{...zero},survey:{water:0,unknown:0,available:0,buffer:0,reserved:0,chunks:0,protected:0},
  network:{roads:paved?[{id:roadKey,role:'main',road:paved,dependsOn:[],grade:0}]:[],connected:false,issues:[],joins:[],deadEnds:[]},
  access:{buildings:[],checked:0,passed:0,unknown:0,failed:0,incomplete:0,notApplicable:0}}
 const check=()=>{
  signal?.throwIfAborted()
  if(source.project!==project||sourceStamp(project)!==stamp)throw Error('工程已更改，请重新规划街道')
 }
 if(pavingOnly){
  const changed=streetKeys.split(' ').filter(k=>JSON.stringify(Reflect.get(street!,k))!==JSON.stringify(Reflect.get(requested!,k)))
  if(changed.length)c.issues.push({code:'PAVING_ONLY_OPTIONS',level:'error',
   message:'只换铺装不能同时修改 '+changed.join('、')+'。沿用净宽 '+street!.clearWidth+' 格、最低树数 '+street!.minimumTrees+' 棵，请另做完整重种。'})
 }else if(street&&prior){
  const old=prior.spec
  if(street.clearWidth!==old.clearWidth||street.minimumTrees!==old.minimumTrees)
   c.issues.push({code:'STREET_CONSTRAINTS',level:'warning',message:'街道约束调整，净宽 '+old.clearWidth+' → '+street.clearWidth+
    ' 格，最低树数 '+old.minimumTrees+' → '+street.minimumTrees+' 棵。请核对重种清单。'})
 }
 const before=new Map(project.objects.map(o=>[o.id,o])),objects=new Map(working.objects.map(o=>[o.id,o]))
 const priorIds=new Map(prior?.links.map(l=>[slotKey(l.key),l.id]))
 const keep=new Map<string,Item>(),saved=new Map<string,StreetLink>()
 const replace=new Set<string>(),replay=new Set<string>()
 let claimed=false,single:Item|undefined
 for(const l of prior?.links??[]){
  const old=objects.get(l.id)
  if(tree&&!old)throw Error('原方案物件已缺失，请先核对绿化记录')
  if(!old)continue
  if(old.kind!=='prefab'||old.binding)throw Error('绿化物件归属已变化，请核对 '+l.id)
  if(containsBox(area,bounds(old)))claimed=true
  if(tree?.id===l.id){
   if(!visibleTree(old,area))throw Error('目标树木已隐藏、移出范围或缺少树干和树冠')
   checkRange(old,project,area)
   single=changeTree(old,l,tree.palette)
   saved.set(l.key,l)
   replace.add(l.id)
  }else if(tree||pavingOnly||street&&!street.yard&&l.key.includes('-yard-')||
   l.key.startsWith(promenadePrefix)&&!containsBox(area,site)||protectedPlant(working,l,old,area)){
   keep.set(l.key,old)
   saved.set(l.key,l)
  }else{
   checkRange(old,project,area)
   replace.add(l.id)
   replay.add(slotKey(l.key))
  }
 }
 if(road&&!claimed&&!touches(area,bounds(road))&&!working.estates?.some(r=>r.spec.estate.gates[0].targetRoadIds[0]===roadId&&touches(r.spec.area,area)))
  throw Error('范围内没有目标道路、已登记物件或相连的院落')
 const fixed=working.objects.filter(o=>!replace.has(o.id))
 const scene={...working,objects:fixed.map(o=>paved&&o.id===roadId?paved:o)}
 const survey=await surveySite(districtCandidate(source,scene.objects),input,options)
 c.survey=survey.stats
 options.onSurvey?.(survey)
 c.issues.push(...survey.issues)
 const task=s?'布置'+landscapeNames[s.kind]:'按路缘与院落安排绿化'
 onProgress?.(task,0,1)
 let result:PlantResult
 try{
  if(single){
   result={items:[single],trees:1,shrubs:0,target:1,furniture:0,skipped:[]}
  }else if(s){
   if(s.kind==='waterfront'&&prior&&'kind' in prior.spec&&!containsBox(area,site)&&
    (!!s.promenade!==!!prior.spec.promenade||s.promenade&&(s.clearWidth!==prior.spec.clearWidth||s.setback!==prior.spec.setback)))
    throw Error('请恢复原规划范围后再新建、移除滨水步道或调整步道净宽和退距')
   // Park paths use the original boundary. Apply the edit limit while
   // trying each individual shape, before accepting or moving a slot.
   result=s.kind==='park'?plantPark(scene,s,site,keep,signal,area):plan[s.kind](scene,s,area,keep,signal)
   if(result.items.some(o=>!containsBox(area,bounds(o))))throw Error('新增物件超过重种范围，请扩大选区')
  }else result=pavingOnly?{items:[],trees:0,shrubs:0,target:0,furniture:0,skipped:[]}:plantStreet(scene,paved!,street!,area,keep,signal,replay)
 }catch(e){
  check()
  if(!s)throw e
  c.issues.push({code:'LANDSCAPE_SITE',level:'error',message:e instanceof Error?e.message:'绿化范围无法布置'})
  return c
 }
 check()
 onProgress?.(task,1,1)
 const reuse:Record<string,string>={},retained:Item[]=[],raw:Item[]=[]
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
 if(paved)put(roadKey,paved,roadId)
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
 if(!single)for(const {id:key} of result.items){
  const id=c.ids[key]
  links.push({key,id,digest:plantDigest(next.get(id)!)})
 }
 const removed=published?.links.filter(l=>before.has(l.id)&&!next.has(l.id)).map(l=>l.id)??[]
 const totals={shrubs:0,furniture:0}
 for(const l of links){
  const o=next.get(l.id)
  if(!o||o.hidden||l.key.startsWith('path-'))continue
  if(!l.key.startsWith('tree-'))totals[l.key.startsWith('bush-')?'shrubs':'furniture']++
 }
 const skippedCount=result.skipped.length
 if(removed.length&&result.skipped.some(s=>s.reason.includes('上限')))
  c.issues.push({code:'STREET_BUDGET',level:'error',message:'已达本轮绿化数量上限。请缩小范围分区重种，避免遗漏旧物件'})
 const proposal={...project,objects:proposedStreet(project,c.items,removed)}
 if(single&&tree)keep.set(single.id,next.get(tree.id)!)
 const conflict=buildingConflict(source,keep,signal)
 if(conflict)c.issues.push(conflict)
 const verify=s?'核对绿化与通行':'核对人行道连续净宽'
 onProgress?.(verify,0,1)
 const inventory=auditTrees(proposal,s?{version:1,spec:s,area:site,links}:
  {version:1,spec:street!,area:site,links},signal,tree?.id)
 const {registered:registeredTrees,valid:trees,complete:treesComplete}=inventory
 const target=result.target+registeredTrees-result.trees
 c.issues.push(...inventory.issues)
 const summary={...totals,target,registeredTrees,trees,treesComplete,skippedCount,skipped:result.skipped.slice(0,32),removed,retained:retained.map(o=>o.id)}
 const {coverage}=result
 if(coverage&&coverage.canopy>coverage.limit)c.issues.push({code:'CANOPY_RETAINED',level:'warning',
  message:'保留树木的树冠已覆盖 '+coverage.canopy+' 格，超过本轮上限 '+coverage.limit+' 格。未移除保留树木'})
 const facility=s?.railing?'railing':!pavingOnly&&street?.streetscape
 if(facility&&facility!=='none'&&facility!=='auto'&&!links.some(l=>l.key.startsWith(facility+'-')))
  c.issues.push({code:'FACILITY_SPACE',level:'warning',message:'没有可布置所选街景设施的连续空间，请核对净空、道路边界和保护范围'})
 const cover=coverage?{coverage}:{}
 const approach=s?.kind==='park'?streetRoad(proposal,s.targetId):paved
 // A local planting cannot narrow inspection to its own footprint. A
 // whole block must pass, including any obstacle outside the edit box.
 const scope=s?.kind==='park'?site:street&&!paving&&!pavingOnly?(single?bounds(single):site):undefined
 const width=approach&&(street&&scope?auditBoundWidth(proposal,approach,{version:1,spec:street,area:scope,links},street.clearWidth,signal):
  auditWalkWidth(proposal,approach,street?.clearWidth??Math.max(profileClear(approach),s!.clearWidth),signal,scope))
 if(width?.frontage){
  const {axis,min,max}=width.frontage
  c.issues.push({code:s?'PARK_FRONTAGE':'STREET_FRONTAGE',level:'warning',message:(s?'公园':'绿化')+'两侧净宽仅核对所在街段 '+axis.toUpperCase()+
   ' '+min+' 至 '+max+'，不跨越交叉道路'})
 }
 if(s){
  const record=single?structuredClone(findRecord(project,s)!):{version:1 as const,spec:s,area:site,links}
  proposal.landscapes=[...project.landscapes?.filter(r=>r.spec.key!==s.key)??[],record]
  c.landscape={...summary,...cover,record,width,paths:links.filter(l=>l.key.startsWith('path-park-')||l.key.startsWith(promenadePrefix)).length}
  if(!links.length&&!removed.length)c.issues.push({code:'LANDSCAPE_EMPTY',level:'error',message:'此范围没有可布置的绿化，请检查目标、密度与退让距离'})
  if(s.kind==='park')try{auditPark(proposal,s,site,signal)}catch(e){
   check()
   c.issues.push({code:'PARK_ACCESS',level:'error',message:e instanceof Error?e.message:'公园通行检查失败'})
  }
 }else{
  // Keep the serialized key order of existing street projects.
  const {roadId,paving,pavingOnly,...settings}=street!
  const config={...settings,roadId}
  const priorStreet=streetRecord(working,roadId)
  const record:StreetRecord=(single||pavingOnly)&&priorStreet?{...priorStreet,links}:{version:1,spec:config,area:site,links}
  c.street={...summary,...cover,record,width:width!}
 }
 c.network.connected=!width||width.complete&&width.passed
 for(const side of width?.sides??[])if(!side.passed)c.issues.push({code:'SIDEWALK_WIDTH',level:'error',point:side.point,
  message:(side.side==='left'?'左':'右')+'侧净宽 '+side.minimum+' 格，要求 '+width!.required+' 格。'+
   (side.reason??'')+(side.point?' ('+[side.point.x,side.point.y,side.point.z].join(', ')+')':'')+'。请移开障碍或加宽人行道。'})
 if(width&&!width.complete)c.issues.push({code:'SIDEWALK_UNKNOWN',level:'error',message:'未能完成整条路的净宽复核，请检查道路或缩小范围'})
 if(treesComplete&&target>registeredTrees&&trees>=(s??street!).minimumTrees)c.issues.push({code:'TREE_TARGET',level:'warning',
  message:'目标 '+target+' 棵，有效 '+trees+' 棵。另有 '+(target-registeredTrees)+' 个位置改种灌木或留空'})
 for(const r of project.estates??[]){
  if(!r.spec.estate.gates.some(g=>g.targetRoadIds[0]===roadId)&&!touches(r.spec.area,spec.area))continue
  const audit=await auditEstate(proposal,r,signal)
  for(const k of ['passed','checked','unknown','failed','incomplete'] as const)c.access[k]+=audit.access[k]
  c.issues.push(...audit.issues)
  if(!audit.complete||audit.access.passed!==r.spec.counts.residential||
    audit.gates.some(g=>g.required&&g.status!=='pass'))c.network.connected=false
 }
 const originalItems=project.objects.filter(o=>o.id===roadId||published?.links.some(l=>l.id===o.id))
 c.diff=compareDistricts(previous??{...c,items:originalItems},c,[])
 if(!previous)c.diff.changed=c.diff.changed.filter(id=>!summary.retained.includes(id))
 if(c.issues.some(i=>i.level==='error')||!c.network.connected)return c
 onProgress?.(verify,1,1)
 check()
 c.ready=true
 c.reviewKey=reviewKey(project,c,stamp)
 return c
}
