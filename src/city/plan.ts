import type {SamplingContext} from '../agent-sample'
import {center,key,type Terrain} from '../model'
import {compareCity} from './comparison'
import {verifySite,watchSite} from '../urban/evidence'
import {sourceStamp} from '../urban/snapshot'
import {changedUses} from '../urban/lot-revision'
import {reviewKey} from '../urban/stage'
import {surveySite} from '../urban/survey'
import type {DistrictCandidate,PlanIssue,PlanOptions} from '../urban/types'
import {assembleCity,failed,scene,type Ground} from './assemble'
import {affectedIds,lockConflict,locked,lockIds} from './dependencies'
import {guardManual,revisit} from './revisit'
import {relief} from './relief'
import {landscapeSpec} from './land-defaults'
import {cityLand} from './land'
import {cityLayout} from './layout'
import {changeRoads,floodedRoads} from './traffic'
import type {CityDistrict,CityRevision,CityScore,LandLayer,LayoutResult} from './types'

/** A detailed chunk is read once per trial and the base is never restored
 * in-place. Confirmation is a separate uncached check against the world. */
function cacheSite(ctx:SamplingContext){
 if(!ctx.world)return ctx
 type Chunk=Awaited<ReturnType<SamplingContext['readChunks']>>[number]
 const chunks=new Map<string,Chunk>()
 return {...ctx,async readChunks(coords,detail){
  if(!detail)return ctx.readChunks(coords,false)
  const missing=coords.filter(([x,z])=>!chunks.has(key(x,z)))
  if(missing.length){
   const result=await ctx.readChunks(missing,true)
   missing.forEach(([x,z],i)=>chunks.set(key(x,z),result[i]??null))
  }
  const result=coords.map(([x,z])=>chunks.get(key(x,z))!)
  if(chunks.size>2048)chunks.clear()
  return result
 }} satisfies SamplingContext
}

const emptyLayout=():LayoutResult=>({lots:[],roads:[],routes:[],issues:[],cut:0,fill:0,piers:0,
 buildings:[],placed:{warehouse:0,residential:0,shop:0}})
function oldLayers(previous:DistrictCandidate):LandLayer[]{
 const items=new Map(previous.items.map(o=>[o.id,o]))
 return previous.city!.layers.filter(l=>l.stage!=='finish').map(({id,stage,stats})=>({item:items.get(id) as Terrain,stats,stage}))
}
function naturalErrors(next:LandLayer[],revision:CityRevision){
 const {previous,edit}=revision
 const before=new Map(oldLayers(previous).map(q=>[q.item.id,q.item]))
 const after=new Map(next.map(q=>[q.item.id,q.item]))
 const locks=new Set(lockIds(previous,edit))
 const issues:PlanIssue[]=[]
 for(const id of new Set([...before.keys(),...after.keys()])){
  const a=before.get(id),b=after.get(id)
  if(a===b)continue
  const inspect=(o?:Terrain,target?:Terrain)=>o&&lockConflict(o,target,
    locks.has(id)?[previous.spec.area]:edit.lockAreas??[],edit.area)
  const point=inspect(a,b)??inspect(b,a)
  if(point)issues.push({...locked(id,point),stage:'land'})
 }
 return issues
}

function scoped(spec:CityDistrict,revision?:CityRevision){
 if(!revision)return
 const {previous,edit}=revision
 const selected=edit.uses??[]
 const uses=changedUses(previous.spec,spec,selected)
 if(edit.rebuildAffected&&edit.removeRoadIds?.length){
  const removed=new Set(edit.removeRoadIds)
  for(const l of previous.lots)if(l.buildingId&&l.use&&selected.includes(l.use)&&removed.has(l.roadId)&&!uses.includes(l.use))
   uses.push(l.use)
 }
 const locked=new Set(lockIds(previous,edit))
 const fixed=previous.lots.filter(l=>l.buildingId&&locked.has(l.buildingId)).map(l=>l.id)
 return {previous,edit:{...edit,uses,lockLotIds:[...new Set([...edit.lockLotIds??[],...fixed])]}}
}

async function prepare(original:SamplingContext,spec:CityDistrict,options:PlanOptions,revision?:CityRevision):Promise<Ground>{
 const baseline=await surveySite(original,spec,options)
 const before=baseline.stats
 options.onProgress?.('复核原场地与保留范围',1,1)
 options.signal?.throwIfAborted()
 const changed=Object.keys(revision?.edit.city?.params??{}).some(k=>!['boulevard','street','walk','trees','required'].includes(k))
 const model=revision&&!revision.reopening&&!changed?{layers:oldLayers(revision.previous),issues:[] as PlanIssue[]}:
  await cityLand(original,landscapeSpec(spec,revision),options)
 const {layers,issues}=model
 if(revision){
  if(!failed(issues))issues.push(...naturalErrors(layers,revision))
  issues.push(...await floodedRoads(original,landscapeSpec(spec,revision),revision.previous,options))
 }
 const land=scene(original,layers.map(l=>l.item))
 const design=await surveySite(land,spec,options)
 options.onSurvey?.(design)
 issues.push(...design.issues.map(i=>({...i,stage:'site' as const})))
 const comparison=options.relief?{
  original:await relief(original,spec,baseline,options),design:await relief(land,spec,design,options)
 }:undefined
 return {original,comparison,land,before,design,survey:design.stats,issues,layers}
}

/** Nothing in this path mutates the visible project or a previous review.
 * The alternatives share the surveyed terrain, never their downstream edits. */
export async function computeCity(source:SamplingContext,spec:CityDistrict,options:PlanOptions,revision?:CityRevision){
 const {ctx,evidence,check}=watchSite(source,options.signal)
 check()
 const stamp=sourceStamp(ctx.project)
 if(revision)await verifySite(ctx,revision.previous.evidence,options)
 const restored=revisit(cacheSite(ctx),spec,revision)
 revision=restored.revision
 const g=await prepare(restored.original,spec,options,revision)
 check()
 const scores:CityScore[]=[]
 const variants=revision?[revision.previous.city!.record.variant]:failed(g.issues)?[0]:[0,1]
 let best:Awaited<ReturnType<typeof assembleCity>>|undefined
 for(const variant of variants){
  options.onProgress?.('比较滨河路线与街区',scores.length,variants.length)
  check()
  let layout=emptyLayout()
  if(!failed(g.issues))try{
   layout=await cityLayout(g.land,spec,variant,options,scoped(spec,revision),g.design)
   if(revision&&!failed(layout.issues))await changeRoads(g.land,spec,layout,revision,options)
  }catch(e){
   check()
   const message=e instanceof Error?e.message:'无法布置街区'
   const id=revision?.edit.removeRoadIds?.[0]??revision?.edit.city?.grades?.[0]?.id
   const road=revision?.previous.network.roads.find(s=>s.id===id)
   layout.issues.push({code:'CITY_LAYOUT',level:'error',stage:'network',id:id??'city-network',
    point:road?.road.points[0]??spec.connections[0]??center(spec.area),message,
    suggestion:/风格|材料|方块/.test(message)?'请恢复缺少的方块和风格修订，或更换材料':'请恢复接路，检查坡度、退距与可用的临街土地'})
  }
  const trial=await assembleCity(g,spec,variant,layout,options,revision)
  check()
  scores.push(trial.score)
  if(!best||compareCity(trial.score,best.score,spec.seed)<0)best=trial
 }
 const {result,score}=best!
 guardManual(result,restored.protectedItems)
 score.ready=result.ready
 if(!result.ready)score.reasons=result.issues.filter(q=>q.level==='error').slice(0,16)
 score.selected=true
 result.city!.scores=scores
 result.alternatives=scores
 if(revision&&result.diff&&!result.ready){
  const affected=affectedIds(revision.previous.city!.record.links,
   new Set([...result.diff.affected,...result.issues.flatMap(q=>q.id?[q.id]:[])]))
  result.diff.affected=affected
 }
 options.onProgress?.('核对联合方案',1,1)
 check()
 if(sourceStamp(ctx.project)!==stamp)throw Error('试算期间工程已变化，请重新规划')
 if(g.comparison)result.comparison=g.comparison
 result.evidence=evidence()
 if(result.ready)result.reviewKey=reviewKey(ctx.project,result,stamp)
 return result
}
