import {proposal,describe,cleanName,summary} from './planner'
import {bounds,touches,design,type Project,type Item,type Bounds,type Point} from './model'
import {blockIndex,stateResolver} from './registry'
import {materialIndex} from './material-search'
import {previewHint} from '../world/adapters.cjs'
import {canonicalState} from '../engine/states.ts'
import type {Building} from '../engine/model.ts'
import {exercise,type SkillDoc} from './skills'
import {listSkills,readSkill} from './skill-access'
import {inspectBuilding} from './inspect-building'
import {auditBuilding} from './building-audit'
import {changedItems,groupBounds} from './assembly'
import {checkChangedSupport} from './entrance-site'
export type Args=Record<string,any>

const cliHint='请核对 MCP 启动选项 --skills。'
function sharedSkill(docs:SkillDoc[],name:string,shareHint:string){
 const doc=docs.find(d=>d.name===name)
 if(!doc)throw Error('设计文档不存在或未分享。'+shareHint)
 return doc
}
export function skillInfo(name:'list_skills'|'read_skill',a:Args,docs:SkillDoc[],isPreset:(d:SkillDoc)=>boolean,shareHint=cliHint){
 if(name==='read_skill')return readSkill(sharedSkill(docs,a.name,shareHint),a)
 const result=listSkills(docs,isPreset,a)
 return docs.length?result:{...result,hint:'尚未分享设计文档。'+shareHint}
}
export function planText(args:Args,skills:SkillDoc[],shareHint=cliHint){
 // Reject ambiguous legacy calls before resolving a document or sharing its contents.
 if(args.template!==undefined&&args.exercise!==undefined)throw Error('template 与旧参数 exercise 不可同时使用')
 const template=args.template??args.exercise
 if((args.operations!==undefined)===(template!==undefined))throw Error('请提供 operations 或 template 二者之一')
 if(template!==undefined){
  const doc=sharedSkill(skills,template,shareHint)
  if(!args.origin)throw Error('模板需要 origin，含 x、y、z 世界坐标')
  return exercise(doc,args.origin,args.variant)
 }
 if(args.variant!==undefined)throw Error('仅 template 可指定 variant')
 if(args.origin!==undefined)throw Error('只有模板使用 origin。operations 中请使用绝对世界坐标。')
 return JSON.stringify({operations:args.operations})
}
// Leave selection, area, privacy and material ranking to the shared planner.
// Bound the wire response independently of how many floors each neighbour
// overrides. Only read_object and inspect_building expand a single building.
export function mapInfo(p:Project,at:Point,area:Bounds|undefined,materials:Record<string,string>,selected:string,hint=''){
 const context=summary(p,at,area,materials,selected,hint,'none')
 return {...context,scope:context.scope+' 建筑仅列通用参数，逐层设置用 read_object 分页，单层平面与摆件用 inspect_building。'}
}
export function objectPage(p:Project,a:Args){
 const q=String(a.query||'').toLowerCase(),offset=a.offset??0,limit=a.limit??20
 const entries=[]
 let total=0
 for(const o of p.objects){
  if(o.hidden||a.kind&&a.kind!==o.kind||q&&!(cleanName(o.name)+' '+o.id).toLowerCase().includes(q))continue
  if(total++<offset||entries.length>=limit)continue
  entries.push({id:o.id,name:cleanName(o.name),kind:o.kind,locked:!!o.locked,bounds:bounds(o),
   ...(o.kind==='building'&&o.assembly?{assembly:o.assembly}:{}),
   ...(o.kind==='prefab'&&o.binding?{binding:o.binding}:{})})
 }
 return {total,offset,entries,hasMore:offset+entries.length<total}
}
export function objectInfo(p:Project,a:Args){
 const o=p.objects.find(o=>o.id===a.id&&!o.hidden)
 if(!o)throw Error('对象不存在或已隐藏')
 const offset=a.offset??0,end=offset+(a.limit??128)
 const group=(o.kind==='building'&&o.assembly||o.kind==='prefab'&&o.binding)?{groupBounds:groupBounds(p.objects,o)}:{}
 if(o.kind==='building'&&o.floorPlans){
  // Keys are validated non-negative integers, enumerated in numeric order.
  // Page by override entry, not storey number. Sparse overrides on high
  // floors remain discoverable without requesting every empty floor.
  const plans=o.floorPlans,keys=Object.keys(plans)
  const page=keys.slice(offset,offset+(a.limit??8))
  const floorPlans=Object.fromEntries(page.map(k=>[k,plans[+k]]))
  const next=offset+page.length,hasMore=next<keys.length
  return {...describe({...o,floorPlans}),...group,floorPlanCount:keys.length,offset,hasMore,...(hasMore?{nextOffset:next}:{})}
 }
 const base={...describe(o),...group}
 if(o.kind==='road')return {...base,offset,points:o.points.slice(offset,end).map(q=>[q.x,q.y,q.z]),pointsSampled:false,hasMore:end<o.points.length}
 if(o.kind==='prefab')return {...base,offset,manual:!!o.manual,palette:o.template.palette.slice(offset,end),paletteSize:o.template.palette.length,hasMore:end<o.template.palette.length,blockCount:o.template.blocks.length/2}
 return base
}
export function buildingInfo(p:Project,a:Args){
 const o=p.objects.find(o=>o.id===a.id&&!o.hidden)
 if(!o||o.kind!=='building')throw Error('未找到可见的参数化建筑，请用 list_objects 查找 building')
 return inspectBuilding(o,a.level)
}

// Keep the repeated validation/submission payload small. Detailed floor
// geometry is available separately after the proposal is accepted.
function buildingSummary(b:Building){
 const report=auditBuilding(b)
 if(!report.complete)return {complete:false,note:report.checks[0].detail}
 const failed=report.checks.filter(c=>!c.pass)
 return {complete:true,floors:report.floors,reachableFloors:report.reachableFloors,
  passed:report.checks.length-failed.length,total:report.checks.length,
  ...(failed.length?{findings:failed.slice(0,2).map(c=>c.title+'　'+c.detail)}:{})}
}

// Keep concise parameter changes and point edits. Do not echo a truncated
// JSON fragment containing arrays of custom furniture in every trial note.
function conciseNote(note:string){
 return note.replace(/([　，])floorPlans=(\{[^，]*)/g,(match,separator,data)=>
  data.length>96||data.includes('"details"')?separator+'已更新逐层设置':match)
}

function stateHint(id:string,hint?:string){
 if(!hint||hint.split('[',1)[0]!==id)return null
 try{return canonicalState(previewHint(id,hint))}catch{return null}
}
export function findMaterials(p:Project,labels:Record<string,string>,a:Args){
 const query=String(a.query||'').trim().toLowerCase().split(/\s+/)
 const index=materialIndex(cleanName)
 const offset=a.offset??0,limit=a.limit??20,dict=blockIndex(p.catalog?.blocks)
 const result=[],hits=[]
 for(const [id,raw] of Object.entries(labels)){
  const label=cleanName(raw)
  const ns=id.split(':')[0]
  if(a.namespace&&a.namespace!==ns)continue
  const b=dict.get(id)
  if(a.registeredOnly&&!b)continue
  const text=index.text(id,label,p.catalog?.terms?.[id])
  if(!index.matches(ns,text,query))continue
  hits.push({id,label,b})
 }
 if(query.length===1)hits.sort((a,b)=>Number(b.id===query[0]||b.label===query[0])-Number(a.id===query[0]||a.label===query[0]))
 let size=0
 for(const {id,label,b} of hits.slice(offset,offset+limit)){
  const item={id,label:cleanName(label),registered:!!b,blockEntity:b?.blockEntity??null,defaultState:b?.defaultState??stateHint(id,p.catalog?.hints?.[id]),properties:b?.properties??{}}
  const bytes=JSON.stringify(item).length
  if(bytes>32768){result.push({...item,properties:{},truncated:true});continue}
  if(size+bytes>65536)break
  size+=bytes;result.push(item)
 }
 return {total:hits.length,offset,matches:result,hasMore:offset+result.length<hits.length}
}

export function trial(text:string,p:Project,area:Bounds|undefined,materials:Record<string,string>,fullScene=true){
 return reviewPlan(proposal(text,p,area,materials),p,undefined,fullScene)
}
export const MAX_TRIAL_WRITES=1_250_000
export class TrialWriteLimit extends Error{}
export function reviewMaterials(changed:Item[],p:Project,visit?:(x:number,y:number,z:number)=>void){
 const registry=blockIndex(p.catalog?.blocks)
 const resolve=stateResolver(p.catalog?.blocks)
 const states=new Set<string>(),problems=new Set<string>()
 let writes=0
 // Measure writes without carrying a second map of one million cells.
 design(changed,(x,y,z,state)=>{
  if(++writes>MAX_TRIAL_WRITES)throw new TrialWriteLimit('试算超过 125 万次方块写入，请拆分提案')
  visit?.(x,y,z)
  if(states.has(state))return
  const s=resolve(state),id=s.split('[')[0],block=registry.get(id)
  if(!block)problems.add(id+' 未在当前目录注册')
  if(block?.blockEntity)problems.add(id+' 包含方块实体')
  states.add(state)
 })
 return {writes,states,problems}
}
export function reviewPlan(plan:ReturnType<typeof proposal>,p:Project,nearby?:(box:Bounds)=>Item[],fullScene=true){
 const changed=changedItems(p.objects,plan.objects)
 const b=changed.map(bounds)
 const {writes,states,problems}=reviewMaterials(changed,p)
 if(fullScene)try{checkChangedSupport(p,plan.objects)}catch(error){problems.add((error as Error).message)}
 const warnings=new Set<string>()
 const initial=new Set(changed.map(o=>o.id))
 const candidates=nearby?new Set(b.flatMap(nearby)):plan.objects
 for(const o of candidates){
  if(initial.has(o.id)||o.hidden||o.kind==='terrain')continue
  const box=bounds(o)
  if(b.some(q=>touches(q,box))){
   warnings.add('与现有对象范围相交，请复核 '+cleanName(o.name)+' ('+o.id+')')
   if(warnings.size===10)break
  }
 }
 return {valid:problems.size===0,generatedWrites:writes,uniqueStates:states.size,operations:plan.notes.map(conciseNote),
 changed:changed.map(o=>({kind:o.kind,name:cleanName(o.name),bounds:bounds(o),...(o.kind==='building'?{audit:buildingSummary(o)}:{})})),
 warnings:[...warnings],issues:[...problems].slice(0,24),
 scope:'试算设计和当前材料目录，受影响的台基按最终叠层核验。写入次数可能包含重叠或空气，原存档冲突和实际净改动需在施工前另行核对。'}
}
