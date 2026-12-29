import {buildingGroundY,buildingRegions,generate,type Emit} from '../../engine/index.ts'
import type {Building,Item,Project} from '../model'
import {paintStyle,styleMaterialIssues} from '../styles/paint'
import {resolveStyle} from '../styles/presets'
import {appearanceSummary} from './lot-appearance'
import type {StyleKind,StylePreset} from '../styles/types'
import {maxEarthwork,supportLayers} from './roads-site'
import type {Counts,DistrictCandidate,DistrictSpec,LotPlan,PlanIssue,RoadNetwork,Survey} from './types'

/** Check staged objects, not the surrounding site's existing buildings or
 * the linked prefab parts. A revision may retain locked lots above target. */
export function verifyBuildingCounts(spec:DistrictSpec,items:Item[],placed:Counts,shortfall:Counts,
 issues:PlanIssue[],previous?:DistrictCandidate){
 const prior=new Map(previous?.items.flatMap(o=>o.kind==='building'?[[o.id,o.style] as const]:[]))
 const actual:Counts={warehouse:0,residential:0,shop:0},kept={...actual}
 for(const o of items)if(o.kind==='building'){
  actual[o.style]++
  if(prior.get(o.id)===o.style)kept[o.style]++
 }
 const labels={warehouse:'仓库',residential:'住宅',shop:'商铺'}
 for(const k of ['warehouse','residential','shop'] as const){
  const target=spec.counts[k],n=actual[k]
  if(n===placed[k]&&shortfall[k]===Math.max(0,target-n)&&n<=Math.max(target,kept[k]))continue
  issues.push({level:'error',code:'BUILDING_COUNT',message:labels[k]+'目标 '+target+' 栋，统计 '+placed[k]+
   ' 栋，实际方案 '+n+' 栋。请核对新增数量与保留范围后重新规划。'})
 }
}

/** Paint before staging so the real geometry, material directory, entrances
 * and write budget are all reviewed together, including the last batch. */
export function districtObjects(project:Project,spec:DistrictSpec,network:RoadNetwork,
 plan:LotPlan,issues:PlanIssue[],revision:boolean){
 const fixed=new Set(plan.retainedLotIds),repaint=new Set(plan.repaintLotIds)
 const lots=new Map(plan.lots.filter(l=>l.buildingId).map(l=>[l.buildingId,l]))
 const cache=new Map<string,StylePreset>()
 function paint<T extends Building|RoadNetwork['roads'][number]['road']>(o:T):T{
  const kind:StyleKind=o.kind==='road'?'road':o.style
  const lot=lots.get(o.id)
  if(lot&&fixed.has(lot.id))return o
  const ref=(kind==='road'?undefined:lot?.local?.[kind]?.style)??spec.styles?.[kind]
  if(!ref)return o
  const key=JSON.stringify([kind,ref.id,ref.revision])
  let preset=cache.get(key)
  if(!preset){
   preset=resolveStyle(project,ref)
   const used={...preset}
   if(kind==='road')delete used.building
   else delete used.road
   for(const problem of styleMaterialIssues(project,used))
    if(!issues.some(i=>i.code==='STYLE'&&i.message.endsWith(problem.message)))
     issues.push({level:'error',code:'STYLE',message:'「'+preset.name+'」'+problem.message})
   cache.set(key,preset)
  }
  const painted=paintStyle(o,preset)
  // These are new designs. Start with the selected finish's own room
  // layout, including ceiling lights for the upper warehouse office.
  // The compatibility override applies only to pre-existing furnishings.
  if(painted!==o&&painted.kind==='building'&&!(lot&&repaint.has(lot.id)))delete painted.autoLayout
  return painted as T
 }
 if(!revision)for(const street of network.roads)street.road=paint(street.road)
 const buildings=plan.buildings.map(o=>paint(o))
 if(spec.appearance==='frontage-v1'&&buildings.length)
  issues.push({level:'info',code:'APPEARANCE',message:appearanceSummary(plan.lots,buildings,spec.gap)})
 return [...network.roads.map(s=>s.road),...buildings,...plan.details??[]]
}

/** Cross-check actual carriageway and foundation cells against the detailed
 * survey. Counts are earthwork, not promises about a linked world's patch. */
export function inspectConstruction(items:Item[],survey:Survey,spec:DistrictSpec,issues:PlanIssue[],
 batches:DistrictCandidate['batches']){
 const measures={cut:0,fill:0,roadColumns:0,footprintColumns:0,writes:batches.reduce((n,b)=>n+b.writes,0)}
 const {area}=spec,w=area.maxX-area.minX+1
 const mask=new Uint8Array(w*(area.maxZ-area.minZ+1))
 const column=(x:number,z:number)=>(z-area.minZ)*w+x-area.minX
 const failed=new Set<string>(),byId=new Map(items.map(o=>[o.id,o]))
 function issue(id:string,x:number,y:number,z:number,why:string){
  if(failed.has(id))return
  failed.add(id)
  issues.push({level:'error',id,code:'FOUNDATION',message:byId.get(id)?.name+' '+why,point:{x,y,z}})
 }
 const emit:Emit=()=>{}
 emit.roadSurface=({x,y,z,roadId:id})=>{
  const ground=survey.at(x,z),road=byId.get(id),i=column(x,z)
  if(ground.y===null||ground.blocked||ground.water||ground.buffer)return issue(id,x,y,z,ground.blocked??'地形未知或位于水岸')
  const delta=y-ground.y
  if(Math.abs(delta)>maxEarthwork||road?.kind!=='road'||delta>(road.foundation??0))
   return issue(id,x,y,z,'挖填或支撑条件不满足')
  const bottom=y-(road.foundation??0)
  if(ground.supportY===undefined||bottom-supportLayers<ground.supportY)
   return issue(id,x,bottom,z,'路基会侵入空洞、液体或非自然方块，连续支撑不足')
  if(!mask[i]){
   measures.roadColumns++
   measures.cut+=Math.max(0,-delta)
   measures.fill+=Math.max(0,delta)
  }
  mask[i]=1
 }
 generate(items.filter(o=>o.kind==='road'),emit,area)
 for(const o of items)if(o.kind==='building'){
  const y=buildingGroundY(o)
  for(const b of buildingRegions(o))for(let z=b.minZ;z<=b.maxZ;z++)for(let x=b.minX;x<=b.maxX;x++){
   const ground=survey.at(x,z),i=column(x,z)
   if(ground.y!==y||ground.blocked||ground.water||ground.buffer||mask[i])
    issue(o.id,x,y,z,mask[i]?'与其他地基或道路重叠':ground.blocked??'地基不完整或与实测地形不同高')
   else if(ground.supportY===undefined||ground.supportY>y-supportLayers)
    issue(o.id,x,y,z,'地基下方缺少连续支撑')
   mask[i]=2
   measures.footprintColumns++
  }
 }
 if(measures.cut||measures.fill)issues.push({code:'EARTHWORK',level:'info',
  message:'按路面全宽估算，挖方 '+measures.cut+' 格、填方 '+measures.fill+' 格。请复核坡道及路基'})
 if(measures.writes>500000)issues.push({code:'PATCH_REVIEW',level:'warning',
  message:'试写超过 50 万次，实际净改动以施工预检为准。关联存档单个施工包最多 50 万处'})
 return measures
}
