import {generate} from '../../engine/index.ts'
import type {SamplingContext} from '../agent-sample'
import {districtCandidate} from '../district-candidate'
import {computeEstate} from '../estate/plan'
import {eraDefaults} from '../estate/eras'
import {bounds,hit,type Bounds,type Item} from '../model'
import {plantStreet} from '../streets/plant'
import {computeGreenery,containsBox,plantDigest} from '../streets/plan'
import {slotKey,streetRecord,streetSpec} from '../streets/spec'
import {inspectConstruction} from '../urban/construction'
import {watchSite} from '../urban/evidence'
import {variation} from '../urban/lot-appearance'
import {sourceStamp} from '../urban/snapshot'
import {districtSpec} from '../urban/spec'
import {reviewKey,stageBatches} from '../urban/stage'
import {surveySite} from '../urban/survey'
import type {DistrictCandidate,DistrictSpec,PlanOptions} from '../urban/types'
import {auditFill} from './audit'
import {amenity,frontage,frontageSize} from './details'
import {plots,type Plot} from './site'
import {fillRoad} from './spec'
import {fillStreets,type FillParcel,type FillReview} from './types'

const yards={
 factory:{palette:'camphor',spacing:12,density:40,furniture:false},
 nineties:{palette:'flame',spacing:11,density:55,furniture:true},
 garden:{palette:'banyan',spacing:11,density:60,furniture:true},
 tower:{palette:'camphor',spacing:12,density:48,furniture:true},
 renewal:{palette:'mixed',spacing:12,density:42,furniture:true}
}

function emptyReview():FillReview{
 return {estates:[],landscapes:[],parcels:[],estimate:{buildings:0,frontages:0,shops:0,estates:0,parks:0,
  parking:0,activity:0,vacant:0,coverage:0,walkColumns:0,changedColumns:0,writes:0}}
}

/** The private scene grows after each successful parcel. Keep the batch
 * order and actual issued IDs, including shop attachments. No nested
 * proposal or ticket survives in the result. */
export async function computeFill(source:SamplingContext,spec:DistrictSpec,options:PlanOptions={}):Promise<DistrictCandidate>{
 const {signal,onProgress}=options,{project}=source,{area,fill}=spec
 if(!fill||project.world||source.world)throw Error('自动填充只适用于未关联存档的平地工程')
 const {ground:y}=project,{roadId,era,maxFrontages,maxEstates,homesPerEstate}=fill
 const roads=[roadId,...fill.additionalRoadIds??[]].map(id=>fillRoad(project,id)),{check}=watchSite(source,signal)
 check()
 const stamp=sourceStamp(project)
 const survey=await surveySite(source,spec,options)
 options.onSurvey?.(survey)
 check()
 const review=emptyReview(),{estimate:m,parcels,estates,landscapes}=review
 const issues=[...survey.issues],zero={residential:0,warehouse:0,shop:0}
 const c:DistrictCandidate={spec,fill:review,issues,items:[],ids:{},batches:[],evidence:[],marks:[],lots:[],
  placed:{...zero},shortfall:{...zero},survey:survey.stats,ready:false,
  access:{buildings:[],checked:0,passed:0,failed:0,unknown:0,incomplete:0,notApplicable:0},
  network:{roads:[],connected:false,joins:[],issues:[],deadEnds:[]}}
 const site=plots(project,spec,survey,roads,signal)
 const paths=new Set<string>(),child={signal}
 function scene(){
  const ctx=districtCandidate(source,[...project.objects,...c.items])
  if(estates.length)ctx.project.estates=[...project.estates??[],...estates]
  if(landscapes.length)ctx.project.landscapes=[...project.landscapes??[],...landscapes]
  if(review.street)ctx.project.streets=[...project.streets??[],...fillStreets(review)]
  return ctx
 }
 function key(q:Plot,kind:string){
  const {minX,minZ}=q.bounds
  return 'fill-'+kind+'-'+Math.floor(variation(1997,q.road.id)*4294967296).toString(36)+'-'+minX+'-'+minZ
 }
 function take(q:Plot,kind:FillParcel['kind'],reason:string,draft:Pick<DistrictCandidate,'items'|'ids'|'batches'>){
  check()
  const ids=draft.items.map(o=>o.id)
  const parcel={kind,roadId:q.road.id,bounds:q.bounds,reason,ids}
  parcels.push(parcel)
  site.claim(q)
  c.items.push(...draft.items)
  c.batches.push(...draft.batches)
  for(const [k,id] of Object.entries(draft.ids))c.ids[key(q,kind)+'-'+k]=id
  return parcel
 }
 // Bind each courtyard's fixtures immediately after its construction
 // batch. The ordinary street editor can then recognise and retain them
 // during gate revisions, without claiming the street or other estates.
 const slots=new Set<string>(),warned=new Set<string>()
 async function plant(parcel:FillParcel,b:Bounds,road:Plot['road']){
  const roadId=road.id,prior=streetRecord(project,roadId)
  const added=fillStreets(review),existing=added.find(s=>s.spec.roadId===roadId)
  if(prior||!existing&&(project.streets?.length??0)+added.length>=256){
   if(!warned.has(roadId))issues.push({code:'FILL_PLANTING',level:'warning',id:roadId,
    message:prior?'目标道路已有绿化记录，本次保留原有布置，未新增院内绿化':'街道绿化记录已达上限，未新增院内绿化'})
   warned.add(roadId)
   return
  }
  const ctx=scene(),settings=existing?.spec??streetSpec(project,{roadId,seed:spec.seed,yard:true,...yards[era]})
  const trial=plantStreet(ctx.project,road,settings,b,new Map(),signal)
  const raw=trial.items.filter(o=>o.id.includes('-yard-')&&containsBox(b,bounds(o)))
  if(raw.length+slots.size>256){
   raw.length=256-slots.size
   issues.push({code:'FILL_PLANTING',level:'warning',message:'本轮院内绿化达到 256 件上限，剩余树位留空'})
  }
  if(!raw.length)return
  const draft=await stageBatches(ctx,{...spec,area:b},raw,issues,child)
  check()
  if(draft.items.length!==raw.length)return
  const record:NonNullable<FillReview['street']>=existing??{version:1,spec:settings,area,links:[]}
  if(!existing){
   if(!review.street)review.street=record
   else (review.additionalStreets??=[]).push(record)
  }
  for(const [i,item] of draft.items.entries()){
   const key=raw[i].id,slot=slotKey(key)
   if(slots.has(slot)||item.id!==draft.ids[key])throw Error('院内绿化编号重复或批次顺序无效')
   slots.add(slot)
   record.links.push({id:item.id,key,digest:plantDigest(item)})
   parcel.ids.push(item.id)
   c.ids[key]=item.id
  }
  c.items.push(...draft.items)
  c.batches.push(...draft.batches)
 }
 async function stage(q:Plot,kind:FillParcel['kind'],reason:string,raw:Item[]){
  const draft=await stageBatches(scene(),{...spec,area:q.bounds},raw,issues,child)
  if(!draft.items.length)return false
  take(q,kind,reason,draft)
  if(draft.ids.apron)paths.add(draft.ids.apron)
  return true
 }
 onProgress?.('划分沿街用地',0,1)
 const {building}=eraDefaults[era]
 const tall=y+building.plinthHeight+5*building.floors+2<=Math.min(319,area.maxY)
 for(let i=0;tall&&i<maxFrontages;i++){
  const {width,depth,shop}=frontageSize(era,i)
  if(shop&&y+building.plinthHeight+27>Math.min(319,area.maxY))break
  const plot=site.choose(width,depth+38,true)??site.choose(width,depth,true)
  if(!plot)break
  if(!await stage(plot,'frontage',shop?'四铺一厅，五处入口朝向人行道':'住宅门廊接沿街步道',frontage(plot,era,i,y,spec.seed)))break
  m.frontages++
  if(shop)m.shops+=4
 }
 if(m.frontages<maxFrontages)issues.push({code:'FILL_FRONTAGE',level:'warning',
  message:'沿街可布置 '+m.frontages+' 栋，上限 '+maxFrontages+' 栋。请检查连续临街宽度、净高或禁建区'})
 check()
 onProgress?.('复核独立院门与内部步道',0,maxEstates)
 for(let i=0;i<maxEstates;i++){
  const sizes=homesPerEstate>6?[[114,76],[100,71]]:homesPerEstate>4?[[96,75],[91,67],[78,64]]:
   homesPerEstate>2?[[era==='tower'?86:74,73],[70,65],[62,58],[54,55]]:[[54,56],[50,42],[36,56]]
  let placed=false,why=''
  for(const [width,depth] of sizes){
   const plot=site.choose(width,depth)
   if(!plot)continue
   const ctx=scene(),a=plot.at(0,5),b=plot.at(width-1,depth)
   const boundary={minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),minZ:Math.min(a.z,b.z),maxZ:Math.max(a.z,b.z)}
   const id=key(plot,'estate')
   const gate={side:plot.front,key:id+'-gate',width:7,targetRoadIds:[plot.road.id]}
   async function court(offset?:number){
    const gates=offset?[gate,{...gate,key:id+'-second',offset}]:[gate]
    const normalized=districtSpec(ctx.project,{area:plot!.bounds,counts:{residential:homesPerEstate},
     seed:Math.floor(variation(spec.seed,id)*2147483648),keepIds:spec.keepIds,noBuild:spec.noBuild,
     estate:{boundary,key:id,era,gates}})
    return computeEstate(ctx,{...normalized,estate:normalized.estate!},child)
   }
   const second=(era==='garden'||era==='tower')&&width>=64?
    [20,-20,18,-18,22,-22].map(k=>Math.floor(width/2)+k).find(plot.open):undefined
   let trial=await court(second)
   if(second&&!trial.ready)trial=await court()
   check()
   if(!trial.ready||!trial.estate){
    why=trial.issues.find(o=>o.level==='error')?.message??'院界或人行道不满足要求'
    continue
   }
   const record=trial.estate.record
   estates.push(record)
   record.pathIds.forEach(v=>paths.add(v))
   const parcel=take(plot,'estate',homesPerEstate+' 栋共用独立院门，接入指定人行道',trial)
   if(fill.planting)await plant(parcel,{...plot.bounds,...boundary},plot.road)
   m.estates++
   placed=true
   onProgress?.('复核独立院门与内部步道',m.estates,maxEstates)
   break
  }
  if(!placed){
   issues.push({level:'warning',code:'FILL_ESTATE',message:'可布置 '+m.estates+' 个小区。'+(why||'剩余连续临街用地不足，请扩大范围或减少沿街楼栋')})
   break
  }
 }
 check()
 onProgress?.('安排口袋公园、停车与活动空间',0,1)
 const park=site.choose(44,56,false,2)??site.choose(42,36,false,2)??site.choose(28,25,false,2)
 if(park){
  const ctx=scene(),id=key(park,'park')
  const input=districtSpec(ctx.project,{area:park.bounds,landscape:{kind:'park',key:id,targetId:park.road.id,
   seed:spec.seed,palette:era==='garden'?'banyan':era==='nineties'?'flame':'camphor',density:75,minimumTrees:1}})
  const trial=await computeGreenery(ctx,input,child)
  check()
  if(trial.ready&&trial.landscape){
   issues.push(...trial.issues.filter(i=>i.code==='PARK_FRONTAGE'))
   const record=trial.landscape.record
   landscapes.push(record)
   for(const l of record.links)if(l.key.startsWith('path-park-'))paths.add(l.id)
   take(park,'park','园路连接公共人行道，留出树荫与活动面',trial)
   m.parks++
  }else issues.push({code:'FILL_PARK',level:'warning',message:trial.issues.find(o=>o.level==='error')?.message??'园路不通，未放置公园'})
 }
 for(const kind of ['parking','activity'] as const){
  const q=kind==='parking'?site.choose(25,17):site.choose(17,15)??site.choose(12,12)
  if(!q||y+4>Math.min(319,area.maxY))continue
  if(await stage(q,kind,kind==='parking'?'临街开口与标线车位':'接入步道的小型活动场',[amenity(q,kind,y)]))m[kind]++
 }
 const {total,list}=site.remnants()
 for(const road of roads)if(!parcels.some(p=>p.roadId===road.id))
  issues.push({code:'FILL_UNUSED',id:road.id,level:'warning',message:'此路沿线未分配到连续地块或已达到填充上限，保留原状'})
 parcels.push(...list)
 m.vacant=total
 if(total>list.length)issues.push({code:'FILL_TRUNCATED',level:'info',message:'共保留 '+total+' 片未施工用地，列出前 '+list.length+' 片'})
 if(!c.items.length)issues.push({code:'FILL_EMPTY',level:'error',message:'未找到可用的连续临街地块，请核对选区、禁建范围与人行道'})
 if(options.singleBatch&&c.batches.length>1)issues.push({code:'BUDGET',level:'error',message:'自动填充需要分批复核'})
 c.construction=inspectConstruction(c.items,survey,spec,issues,c.batches)
 m.writes=c.construction.writes
 const w=area.maxX-area.minX+1,columns=new Set<number>(),walk=new Set<number>()
 m.coverage=100*c.construction.footprintColumns/(w*(area.maxZ-area.minZ+1))
 for(const o of c.items){
  check()
  if(o.kind==='building')m.buildings++
  if(o.kind==='terrain')throw Error('自动填充不应更改地形')
  generate([o],(x,h,z)=>{
   const k=(z-area.minZ)*w+x-area.minX
   if(!hit(area,x,z))throw Error('填充构件超出范围')
   columns.add(k)
   if(h===y&&paths.has(o.id))walk.add(k)
  })
 }
 c.placed.residential=m.buildings
 m.walkColumns=walk.size
 m.changedColumns=columns.size
 onProgress?.('核对最终场景逐门通行',0,1)
 if(c.items.length)await auditFill(source,scene(),c,review,options)
 check()
 if(sourceStamp(project)!==stamp)throw Error('试算期间工程已变化，请重新规划')
 c.ready=c.network.connected=!issues.some(i=>i.level==='error')
 if(c.ready)c.reviewKey=reviewKey(project,c,stamp)
 return c
}
