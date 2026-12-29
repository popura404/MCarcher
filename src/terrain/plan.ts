import type {SamplingContext} from '../agent-sample'
import {bounds,fresh,touches,type Bounds,type Item,type Project,type Terrain} from '../model'
import {watchSite,verifySite} from '../urban/evidence'
import {sourceStamp} from '../urban/snapshot'
import {checkChangedAccess} from '../urban/access'
import type {PlanIssue,PlanOptions,DistrictCandidate} from '../urban/types'
import {checkArea} from './archive'
import {object} from './spec-helpers'
import {applySource,validateSource,compareTerrain,type SourceSpec,type SourceReport} from './sources'
import {applyNatureTool,validateNatureTool,type NatureTool,type NatureReport} from './tools'
import {defaultRecipe} from './recipes'
import {readGrid,inspectGrid,raster,type Inspection} from './inspect'
import {createGrid} from './grid'
import {reviewReplacement,type ReplacementStats} from './replacement'
import {riverCoverConflict} from './river-replacement'
import {stageLayer} from './stage'
import type {NatureStats} from './types'

export interface NatureRequest {
 area:Bounds
 spec:SourceSpec|NatureTool
 name?:string
 replaceId?:string
 /** Read the current map into an independent, never-linked copy. */
 independent?:boolean
}
export interface NaturePreview {
 item?:Terrain
 stats:NatureStats
 replacement?:ReplacementStats
 report:SourceReport|NatureReport
 retained:string[]
 replaceId?:string
 independent:boolean
 ready:boolean
 stamp:string
 evidence:DistrictCandidate['evidence']
}
export const toolNames:Record<string,string>={
 snapshot:'存档三维原貌',surface:'存档地表',heightmap:'高度图地形',strata:'地层重绘',extension:'扩展来源',
 brush:'地形笔刷',river:'河流',lake:'湖泊',coast:'海湾',shore:'岸带',plants:'植被',biome:'群系'
}

export function isTerrainSource(s:SourceSpec|NatureTool):s is SourceSpec{
 return ['snapshot','surface','heightmap','strata','extension'].includes(s?.kind)
}
export function natureRequest(p:Project,raw:unknown):NatureRequest{
 const a=object(raw,['area','name','spec','replaceId','independent'],'自然环境参数')
 const area=a.area as Bounds
 checkArea(area)
 const spec=isTerrainSource(a.spec as SourceSpec)?validateSource(a.spec,p.catalog):validateNatureTool(a.spec,p.catalog)
 if(spec.kind==='heightmap'&&!spec.recipe)spec.recipe=defaultRecipe()
 const name=a.name??toolNames[spec.kind]
 if(typeof name!=='string'||!name.trim()||name.length>128)throw Error('请提供 1–128 字的图层名称')
 if(a.independent!==undefined&&typeof a.independent!=='boolean')throw Error('独立副本参数无效')
 if(a.independent&&(spec.kind!=='snapshot'&&spec.kind!=='surface'||a.replaceId!==undefined))
  throw Error('仅能把存档原貌或地表提取为独立副本')
 if(a.replaceId!==undefined){
  const old=p.objects.find(o=>o.id===a.replaceId)
  if(!old||old.kind!=='terrain'||!old.nature||old.hidden||old.locked)throw Error('请先选择可见、未锁定的自然图层')
  if(old.nature.operation!==spec.kind)throw Error('重算时不能改变图层类型')
 }
 return {area:{...area},spec,name:name.trim(),replaceId:a.replaceId as string|undefined,independent:!!a.independent}
}

function withLayer(p:Project,c:Pick<NaturePreview,'item'|'independent'|'replaceId'>):Project{
 const item=c.item!
 if(c.independent){
  const out=fresh(item.name)
  if(p.catalog)out.catalog={...p.catalog,sources:undefined}
  return {...out,objects:[item]}
 }
 const objects=c.replaceId?p.objects.map(o=>o.id===c.replaceId?item:o):[...p.objects,item]
 return {...p,objects}
}
function reviewed(p:Project,c:Omit<NaturePreview,'stamp'>){
 return JSON.stringify([sourceStamp(p),sourceStamp({...fresh(),objects:c.item?[c.item]:[]}),
  c.replaceId,c.independent,c.stats,c.replacement,c.evidence,c.ready])
}

export async function previewNature(source:SamplingContext,raw:unknown,options:PlanOptions={}):Promise<NaturePreview>{
 const watched=watchSite(source,options.signal)
 const {ctx,check}=watched,{project:p}=ctx
 check()
 const a=natureRequest(p,raw),{area,spec,replaceId,independent}=a
 const old=replaceId?p.objects.find(o=>o.id===replaceId) as Terrain:undefined
 const index=old?p.objects.indexOf(old):p.objects.length
 if(old&&p.objects.slice(index+1).some(o=>o.kind==='terrain'&&o.locked&&touches(bounds(o),bounds(old))))
  throw Error('重算范围上方有已锁定地层，请缩小修改范围或先解锁')
 const retained=old?p.objects.slice(index+1).filter(o=>touches(area,bounds(o))).map(o=>o.id):[]
 // Do not feed the previous version of the layer back into its own sampler.
 // Upper layers remain intact, including manual edits over regenerated soil.
 const input=old?{...p,objects:p.objects.filter((o,i)=>i<index||o.kind!=='terrain'&&!(o.kind==='prefab'&&o.manual&&!o.locked))}:p
 const copy=spec.kind==='surface'||spec.kind==='snapshot'
 const halo=spec.kind==='shore'?Math.max(3,spec.width):spec.kind==='plants'?Math.max(6,spec.spacing??5):
  (spec.kind==='river'||spec.kind==='lake'||spec.kind==='coast')&&spec.shore?Math.max(3,spec.shore.width):3
 const target=independent?createGrid({...fresh(),catalog:p.catalog},area):
  await readGrid(ctx,area,options,halo,input)
 const original=copy?await readGrid(ctx,spec.bounds,options,0):target
 check()
 const seed='seed' in spec?spec.seed:'recipe' in spec?spec.recipe?.seed:undefined
 const {sink,finish}=stageLayer(target,{name:a.name!,operation:spec.kind,parameters:{...spec},seed,check,
  id:old?.id,previous:old?.nature,revision:(old?.nature?.revision??0)+1,onProgress:options.onProgress,snapshot:copy||spec.kind==='heightmap'})
 options.onProgress?.('生成'+toolNames[spec.kind],0,1)
 const report=isTerrainSource(spec)?applySource(spec,original,target,sink):applyNatureTool(target,sink,spec)
 options.onProgress?.('生成'+toolNames[spec.kind],1,1)
 check()
 const result=finish()
 if(old&&result.item){
  // Removing a lower layer at an occupied site would bypass the normal
  // per-write protection checks. Reject a footprint change there.
  const b=bounds(old)
  if(['minX','maxX','minZ','maxZ','minY','maxY'].some(k=>area[k as keyof Bounds]!==b[k as keyof Bounds])&&
    p.objects.some(o=>o.kind!=='terrain'&&touches(bounds(o),b)))
   throw Error('重算范围变化会影响已有对象的地基，请保留原范围或先移动受影响对象')
  if(result.ready&&spec.kind==='river'&&spec.segments&&index+1<p.objects.length){
   const conflict=riverCoverConflict(p,p.objects.slice(index+1),target,spec,result.item,check)
   if(conflict){result.ready=false;result.stats.problems.push(conflict)}
  }
 }
 let replacement:ReplacementStats|undefined
 const replacing=old?.nature&&(spec.kind==='heightmap'||spec.kind==='strata')
 if(result.item&&!independent&&(replacing||result.stats.changed&&p.objects.some(o=>o.kind==='building'&&!o.hidden))){
  const issues:PlanIssue[]=[]
  const objects=withLayer(p,{item:result.item,replaceId,independent:false}).objects
  const delta=replacing?await reviewReplacement(ctx,objects,target,old,result.item,issues,options):undefined
  replacement=delta?.stats
  await checkChangedAccess(ctx,objects,issues,options,delta?.entries)
  for(const issue of issues){
   if(issue.level==='error')result.ready=false
   result.stats.problems.push({reason:issue.message,point:issue.point??{x:area.minX,y:area.minY,z:area.minZ},
    count:1,fatal:issue.level==='error'})
  }
 }
 check()
 const candidate={...result,report,retained,...(replacement?{replacement}:{}),replaceId,independent:!!independent,evidence:watched.evidence()}
 return {...candidate,stamp:reviewed(p,candidate)}
}

export function natureProject(p:Project,c:NaturePreview){
 if(!c.ready||!c.item||c.stats.problems.some(q=>q.fatal))throw Error('当前自然方案未通过检查，请修改后再试算')
 if(c.stamp!==reviewed(p,c))throw Error('工程、配方或自然方案已变化，请重新预览')
 if(!c.independent&&!c.replaceId&&p.objects.some(o=>o.id===c.item!.id))throw Error('自然图层编号重复')
 return withLayer(p,c)
}

export async function inspectNature(ctx:SamplingContext,area:Bounds,op:Inspection,options:PlanOptions={},candidate?:NaturePreview){
 checkArea(area)
 const p=candidate?natureProject(ctx.project,candidate):ctx.project
 const grid=candidate?.independent?createGrid(p,area):await readGrid(ctx,area,options,op.kind==='extract'?1:0,p)
 return inspectGrid(grid,op,options)
}

/** Compare the same source and destination coordinates used for the actual
 * write. In a surface reconstruction, absent subsurface data is not a match. */
export async function previewRasters(ctx:SamplingContext,input:NatureRequest,c:NaturePreview,
 options:PlanOptions,y?:number,beforeArea?:Bounds){
 const {area,spec}=input,copy=spec.kind==='snapshot'||spec.kind==='surface'
 const sourceArea=copy?spec.bounds:area
 const compare=c.ready&&isTerrainSource(spec)
 const source=beforeArea||compare?await readGrid(ctx,sourceArea,options):undefined
 const before=beforeArea&&source?raster(source,y,options):undefined
 if(!c.ready)return {before}
 const p=natureProject(ctx.project,c)
 const grid=c.independent?createGrid(p,area):await readGrid(ctx,area,options,0,p)
 const after=raster(grid,y,options)
 if(compare&&source){
  options.onProgress?.('比对高程、材料与缺失范围',0,1)
  after.comparison=compareTerrain(source,grid,sourceArea,copy?spec.offset:undefined,spec.kind==='snapshot')
  options.onProgress?.('比对高程、材料与缺失范围',1,1)
 }
 return {before,after}
}

export async function acceptNature(ctx:SamplingContext,c:NaturePreview,options:PlanOptions={}){
 await verifySite(ctx,c.evidence,options)
 options.signal?.throwIfAborted()
 return natureProject(ctx.project,c)
}
