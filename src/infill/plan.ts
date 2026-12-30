import {generate} from '../../engine/index.ts'
import type {SamplingContext} from '../agent-sample'
import {districtCandidate} from '../district-candidate'
import {GateUnavailable} from '../estate/auto-gates'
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
import type {DistrictCandidate,DistrictSpec,PlanIssue,PlanOptions} from '../urban/types'
import {auditFill} from './audit'
import {amenity,frontage,frontageSize} from './details'
import {plots,type Plot} from './site'
import {fillRoad} from './spec'
import {replaySource} from './record'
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
 if(fill.mode==='replay'){
  signal?.throwIfAborted()
  const stamp=sourceStamp(project)
  const base=replaySource(project,fill.from!),{mode,from,...settings}=fill
  const preview=await computeFill(districtCandidate(source,base.objects,base),{...spec,fill:settings},options)
  signal?.throwIfAborted()
  if(source.project!==project||sourceStamp(project)!==stamp)throw Error('重放期间工程已变化，请重新试算')
  preview.spec=spec
  preview.issues.unshift({code:'FILL_REPLAY',level:'info',message:'按已确认的参数重放整批，仅供核对，未替换原工程物件'})
  if(preview.ready)preview.reviewKey=reviewKey(project,preview,stamp)
  return preview
 }
 if((project.fills?.length??0)>=1024)throw Error('自动填充记录数量已达上限')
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
 // Count both failed and successful parcels. This is an additional
 // search budget, separate from each survey and final access audit.
 let attempts=0,columnsTried=0
 function probe(plot:Plot){
  check()
  columnsTried+=plot.width*plot.depth
  if(++attempts>96||columnsTried>1_250_000)throw Error('自动填充选址超过试算预算，请缩小范围或减少地块配额')
 }
 const noted=new Set<string>()
 function skipped(plot:Plot,code:string,reason:string){
  const id=plot.road.id,key=code+'/'+id
  if(noted.has(key))return
  noted.add(key)
  const {minX,minZ,maxX,maxZ}=plot.bounds
  issues.push({code,level:'warning',id,point:{x:minX,y,z:minZ},
   message:'道路 '+id+' 沿线 ('+minX+', '+minZ+') 至 ('+maxX+', '+maxZ+') '+reason})
 }
 // A blocked entrance only invalidates that plot. Never hide an
 // incomplete audit, broken asset, cancelled job or batch failure.
 function localFailure(problems:PlanIssue[],local:string[]){
  const errors=problems.filter(i=>i.level==='error')
  const fatal=errors.find(i=>!local.includes(i.code)||/预算|过多|上限|未能完整|SEARCH_LIMIT/.test(i.message))
  if(fatal)throw Error(fatal.code+' · '+fatal.message)
  return errors[0]?.message
 }
 onProgress?.('复核独立院门与内部步道',0,maxEstates)
 const sizes=homesPerEstate>8?[[128,116],[144,96],[119,104],[109,94]]:
  homesPerEstate>6?[[114,76],[100,71]]:homesPerEstate>4?[[96,75],[91,67],[78,64]]:
  homesPerEstate>2?[[era==='tower'?86:74,73],[70,65],[62,58],[54,55]]:[[54,56],[50,42],[36,56]]
 const walkWidth=eraDefaults[era].walk.mainWidth
 for(let i=0;i<maxEstates;i++){
  let placed=false,why=''
  function blocked(plot:Plot){
   why='没有连续 '+walkWidth+' 格可接入人行道的院门位置'
   skipped(plot,'FILL_GATE_UNAVAILABLE',why)
  }
  parcelsSearch:for(const [width,depth] of sizes){
   if(!tall){why='高度范围不足，请提高选区上限';break}
   for(const plot of site.options(width,depth,false,1,walkWidth,blocked)){
    const ctx=scene(),a=plot.at(0,5),b=plot.at(width-1,depth)
    const boundary={minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),minZ:Math.min(a.z,b.z),maxZ:Math.max(a.z,b.z)}
    const id=key(plot,'estate')
    const gate={side:plot.front,key:id+'-gate',width:7,targetRoadIds:[plot.road.id]}
    async function court(offset?:number){
     probe(plot)
     const gates=offset?[gate,{...gate,key:id+'-second',offset}]:[gate]
     let normalized:DistrictSpec
     try{
      normalized=districtSpec(ctx.project,{area:plot.bounds,counts:{residential:homesPerEstate},
       seed:Math.floor(variation(spec.seed,id)*2147483648),keepIds:spec.keepIds,noBuild:spec.noBuild,
       estate:{boundary,key:id,era,gates}})
     }catch(e){
      if(!(e instanceof GateUnavailable))throw e
      why=e.message
      return
     }
     const trial=await computeEstate(ctx,{...normalized,estate:normalized.estate!},child)
     check()
     if(trial.ready&&trial.estate)return trial
     why=localFailure(trial.issues,['ESTATE_SITE','GATE_NO_FRONTAGE','NO_ESTATE_EXIT','ENTRY_RUN_BLOCKED','BOUNDARY_LEAK'])??'院界或人行道不满足要求'
    }
    const second=(era==='garden'||era==='tower')&&width>=64?
     [20,-20,18,-18,22,-22].map(k=>Math.floor(width/2)+k).find(plot.open):undefined
    let trial=await court(second)
    if(!trial&&second){
     const problem=why
     trial=await court()
     if(trial)skipped(plot,'FILL_SINGLE_GATE','双门无法布置，已改用单门。'+problem)
    }
    if(!trial?.estate){
     skipped(plot,'FILL_SITE','此处未布置住宅。'+why)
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
    break parcelsSearch
   }
  }
  if(!placed){
   issues.push({level:'warning',code:'FILL_ESTATE',message:'可布置 '+m.estates+' 个小区。'+(why||'剩余连续临街用地不足，请扩大范围或减少沿街楼栋')})
   break
  }
 }
 check()
 onProgress?.('安排口袋公园、停车与活动空间',0,1)
 const maxParks=fill.maxParks??1,maxParking=fill.maxParking??1,maxActivity=fill.maxActivity??1
 async function tryPark(){
  for(const [w,d] of [[44,56],[42,36],[28,25]])for(const park of site.options(w,d,false,2)){
   probe(park)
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
    return true
   }
   const why=localFailure(trial.issues,['LANDSCAPE_SITE','PARK_ACCESS','LANDSCAPE_EMPTY','TREE_MINIMUM','SIDEWALK_WIDTH'])
   skipped(park,'FILL_PARK',why??'园路不通，未放置公园')
  }
  return false
 }
 // Allocate one of each kind per round. A larger park allowance should
 // not consume every parking or play space before its first attempt.
 let parkOpen=true
 for(let i=0;i<Math.max(maxParks,maxParking,maxActivity);i++){
  if(parkOpen&&i<maxParks)parkOpen=await tryPark()
  for(const kind of ['parking','activity'] as const){
   if(i>=(kind==='parking'?maxParking:maxActivity)||y+4>Math.min(319,area.maxY))continue
   const q=kind==='parking'?site.choose(25,17):site.choose(17,15)??site.choose(12,12)
   if(q&&await stage(q,kind,kind==='parking'?'临街开口与标线车位':'接入步道的小型活动场',[amenity(q,kind,y)]))m[kind]++
  }
 }
 for(const [n,max,label] of [[m.parks,maxParks,'公园'],[m.parking,maxParking,'停车场'],[m.activity,maxActivity,'活动场']] as const)
  if(n<max)issues.push({code:'FILL_SPACE',level:'info',message:label+' 布置 '+n+' / '+max+'，剩余连续临街用地、通路或净高不足'})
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
