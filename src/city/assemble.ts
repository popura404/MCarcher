import type {SamplingContext} from '../agent-sample'
import {newAssembly,projectFormat,validateAssemblies} from '../assembly-data'
import {districtCandidate} from '../district-candidate'
import {landscapeSpec} from './land-defaults'
import {bounds,center,type Item,type Point} from '../model'
import {checkAccess} from '../urban/access'
import {metrics} from '../urban/alternatives'
import {districtObjects,verifyBuildingCounts} from '../urban/construction'
import {stageBatches} from '../urban/stage'
import type {Counts,DistrictCandidate,PlanIssue,PlanOptions,SurveyStats} from '../urban/types'
import {stageTiles} from './batches'
import {checkRevision,cityLinks,lockIds} from './dependencies'
import {cityTrees,verifyWater} from './land'
import {auditTraffic,networkOf} from './traffic'
import {CITY_ALGORITHM,type CityDistrict,type CityRevision,type CityScore,type CityStage,type LandLayer,type LayoutResult} from './types'

export function scene(ctx:SamplingContext,items:Item[]){
 return districtCandidate(ctx,[...ctx.project.objects,...items])
}
export const failed=(issues:PlanIssue[])=>issues.some(i=>i.level==='error')
const missing=(spec:CityDistrict,placed:Counts):Counts=>({
 warehouse:Math.max(0,spec.counts.warehouse-placed.warehouse),
 residential:Math.max(0,spec.counts.residential-placed.residential),
 shop:Math.max(0,spec.counts.shop-placed.shop)
})

const tips:Record<CityStage,string>={
 site:'请补读选区及相邻区块，核对原有接点与保护区',
 land:'请降低水位，调整河道控制点或缩小地貌修改范围',
 banks:'请核对群系注册表、岸宽与河床支撑',
 network:'请恢复接路或调整道路等级、桥位与坡度',
 lots:'请扩大可建区域，调整分区、建筑目标或间距',
 buildings:'请核对入口、联动构件和风格材料，保留足够净空',
 finish:'请为入口、过街点和树冠预留空间，再复核通行'
}
function location(q:PlanIssue,at:Point,stage:CityStage,items:Item[]){
 const o=items.find(o=>o.id===q.id)
 q.stage??=stage
 if(q.level!=='error')return
 q.id??='city-'+q.stage
 q.point??=o?center(bounds(o)):{x:at.x,y:at.y,z:at.z}
 q.suggestion??=tips[q.stage]
}
function residence(o:Item):Item{
 if(o.kind!=='building'||o.style!=='residential'||o.assembly||o.doorOffset!==0)return o
 const recipe=o.width===25&&o.depth===13?'cn-residence':o.width===17&&o.depth===17?'courtyard-residence':undefined
 if(!recipe)return o
 let part=0
 return {...o,assembly:newAssembly({recipe,version:1},()=>o.id+(part++?'-east':'-front'))}
}

export type Ground={
 comparison?:DistrictCandidate['comparison']
 original:SamplingContext
 land:SamplingContext
 before:SurveyStats
 design:import('../urban/types').Survey
 survey:SurveyStats
 layers:LandLayer[]
 issues:PlanIssue[]
}

export async function assembleCity(g:Ground,spec:CityDistrict,variant:number,layout:LayoutResult,
 options:PlanOptions,revision?:CityRevision){
 const {original,land,before,survey}=g
 const {lots,placed,piers}=layout
 const network=networkOf(layout),shortfall=missing(spec,placed)
 const issues=[...g.issues,...layout.issues].map(i=>({...i}))
 const layers=g.layers.slice()
 const focus=spec.connections[0]??center(spec.area)
 let stage:CityStage='lots'
 const clean=()=>!failed(issues)
 const note=()=>{for(const q of issues)if(!q.stage)location(q,focus,stage,items)}
 const items:Item[]=layers.map(l=>l.item)
 const batches=stageTiles(layers)
 const city:NonNullable<DistrictCandidate['city']>={
  record:{algorithm:CITY_ALGORITHM,spec,variant,links:[],
   ...(layout.omittedStreets?.length?{omittedStreets:layout.omittedStreets}:{}),
   local:lots.flatMap(l=>l.local?[{id:l.id,local:l.local}]:[])},
  layers:[],scores:[],routes:[],requests:layout.routes,before,locks:revision?lockIds(revision.previous,revision.edit):[]
 }
 const result:DistrictCandidate={city,spec,items,batches,network,issues,survey,lots,placed,shortfall,
  marks:[{name:'滨河街区 · '+spec.seed,x:focus.x,y:focus.y,z:focus.z}],
  ready:false,ids:{},evidence:[],access:{checked:0,passed:0,failed:0,unknown:0,notApplicable:0,incomplete:0,buildings:[]}}
 let greenLoss=0,walkDetour=0,roadColumns=0,footprintColumns=0
 try{
  if(clean()&&spec.city.required&&Object.values(shortfall).some(Boolean))
   issues.push({level:'error',code:'CITY_TARGET',message:'未达到约定的建筑数量，不能确认'})
  note()
  if(clean()){
   stage='buildings'
   const raw=districtObjects(land.project,spec,network,{...layout,shortfall},issues,true).map(residence)
   note()
   if(clean()){
    const zones=spec.noBuild.map((b,i)=>({...b,id:'no-build-'+i,name:'规划禁建地'}))
    const target=zones.length?{...land,project:{...land.project,zones:[...land.project.zones,...zones]}}:land
    const reuse=Object.fromEntries(raw.map(o=>[o.id,o.id]))
    const staged=await stageBatches(target,spec,raw,issues,options,reuse)
    items.push(...staged.items)
    batches.push(...staged.batches)
    if(clean())verifyBuildingCounts(spec,items,placed,shortfall,issues,revision?.previous)
    if(clean()){
     const objects=[...original.project.objects,...items]
     validateAssemblies(objects,projectFormat(objects))
    }
    note()
   }
  }
  if(clean()){
   stage='finish'
   const trees=await cityTrees(scene(original,items),landscapeSpec(spec,revision),options)
   issues.push(...trees.issues)
   items.push(...trees.layers.map(l=>l.item))
   layers.push(...trees.layers)
   batches.push(...stageTiles(trees.layers))
   note()
  }
  if(clean()){
   const final=scene(original,items)
   const traffic=await auditTraffic(final,spec,network,layout,issues,options)
   ;({greenLoss,walkDetour,roadColumns,footprintColumns}=traffic)
   city.routes=traffic.routes
   options.signal?.throwIfAborted()
   const water=await verifyWater(original,final,landscapeSpec(spec,revision),options)
   issues.push(...water.map(i=>({...i,stage:'banks' as const})))
   result.access=await checkAccess(original,spec,items,issues,options)
   note()
  }
 }catch(e){
  options.signal?.throwIfAborted()
  issues.push({level:'error',stage,code:'CITY_STAGE',message:e instanceof Error?e.message:'联合复核未完成'})
 }
 options.signal?.throwIfAborted()
 city.layers=layers.map(({item,stage,stats})=>({id:item.id,stage,stats}))
 result.ids=Object.fromEntries(items.map(o=>[o.id,o.id]))
 city.record.links=cityLinks(items,lots,city.layers,city.routes,spec.city.source?.id)
 if(revision){
  const {previous,edit}=revision
  if(clean())checkRevision(result,previous,edit,original.project)
  else if(!result.diff){
   const lost=new Set(edit.removeRoadIds)
   const affected=previous.city!.record.links.filter(q=>q.needs.some(n=>lost.has(n))).map(q=>q.id)
   result.diff={added:[],removed:[],changed:[],retained:[],affected,before:previous.placed,gapBefore:previous.spec.gap,
    gapAfter:spec.gap,accessBefore:previous.access.passed,accessAfter:result.access.passed}
  }
 }
 for(const q of issues)location(q,focus,stage,items)
 let bridge=0,tunnel=0
 for(const r of layout.roads)for(const s of r.network?.spans??[]){
  if(s.kind==='bridge'||s.kind==='viaduct')bridge+=Math.ceil(s.to-s.from)
  if(s.kind==='tunnel')tunnel+=Math.ceil(s.to-s.from)
 }
 result.construction={
  cut:layout.cut+layers.reduce((n,l)=>n+l.stats.cut,0),
  fill:layout.fill+layers.reduce((n,l)=>n+l.stats.filled,0),
  writes:batches.reduce((n,b)=>n+b.writes,0),roadColumns,footprintColumns
 }
 result.ready=network.connected&&items.length>0&&clean()
 const score:CityScore={...metrics(result),variant,walkDetour,bridge,tunnel,piers,greenLoss,
  reasons:issues.filter(q=>q.level==='error').slice(0,16)}
 return {result,score}
}
