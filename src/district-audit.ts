import {buildingGroundY,inBounds} from '../engine/index.ts'
import {bounds,dims,touches,type Bounds,type Building,type Item,type Point} from './model'
import type {SamplingContext} from './agent-sample'
import {districtSampler,SearchLimit,type DistrictCell,type DistrictGrid} from './district-sample'
import {turns,uncertain,walkers,type Obstruction} from './district-walk'
import {checkLane,checkSupport,entryGroups,measureLanes,type EntryGroup} from './district-entry'
import {supportBox,supportLimit,supportMessage} from './entrance-support'
export {districtEntries,entryGroups} from './district-entry'

const hints={
 ENTRY_BLOCKED:'检查主门上下半扇、朝向及门内外两格净空。',
 ENTRY_PARTIAL:'部分门道受阻，请检查剩余通行宽度。',
 ENTRY_UNSUPPORTED:'脚下缺少稳固支撑，请检查入口平台与地坪高度。',
 OBJECT_OVERWRITE:'核对原对象与后写对象在入口的方块。',
 SIDEWALK_OCCUPIED:'检查人行道路面归属及其上方两格净空。',
 NO_WALKABLE_PATH:'可达区域被封闭，请检查围墙、绕行缺口和高差。',
 UNKNOWN_CHUNK:'部分区块缺失或数据不完整，请补读存档后复查。',
 UNKNOWN_COLLISION:'形状或碰撞不确定，请在游戏中核对该方块。',
 UNKNOWN_ROAD:'缺少路面归属或交汇道路信息，请刷新道路数据后复查。',
 SEARCH_LIMIT:'搜索到达边界或预算上限，请调整半径、检查高差或分批巡检。',
 NO_SIDEWALK_TARGET:'范围内没有可识别的人行道，请检查道路对象、路缘宽度与搜索范围。',
 NO_ENTRY_METADATA:'没有参数化主入口信息，请手工核对出入口。'
}
type Code=keyof typeof hints
type Status='pass'|'fail'|'unknown'|'not_applicable'
export interface DistrictIssue {
 code:Code
 severity:'error'|'warning'|'info'
 buildingId:string
 entryKey?:string
 blockerId:string|null
 previousId?:string
 roadId?:string
 at:Point|null
 state:string|null
 source:DistrictCell['source']|null
 protected?:boolean
 blockEntity?:boolean
 baseUnknown?:boolean
 hint:string
}
interface EntryResult {
 status:Status
 entry:Point|null
 entryWidth:number
 openWidth:number
 start:Point|null
 target:Point|null
 roadId:string|null
 distance:number|null
 bounds:Bounds|null
 path?:Point[]
 pathTruncated?:boolean
}
export interface DistrictBuilding extends EntryResult {
 id:string
 supportIssue?:string
 entries?:(EntryResult&{key:string,role:string,required:boolean,minWidth:number})[]
}
export interface DistrictReport {
 entryOnly:boolean
 complete:boolean
 truncated:boolean
 summary:Record<Status,number>
 buildings:DistrictBuilding[]
 issueCount:number
 issues:DistrictIssue[]
 stats:ReturnType<typeof districtSampler>['stats']
}

function windowFor(lanes:EntryGroup['lanes'],radius:number,entryOnly:boolean,o:Item):Bounds|null{
 if(!lanes.length)return null
 const points=entryOnly?lanes.flatMap(l=>[...l.aisle,...l.run]):lanes.map(l=>l.outside)
 const xs=points.map(p=>p.x),zs=points.map(p=>p.z),r=entryOnly?0:radius
 // The sampled band supports four steps above and below the threshold.
 const y=points[0].y,pad=entryOnly?1:5
 return {minX:Math.min(...xs)-r,maxX:Math.max(...xs)+r,minZ:Math.min(...zs)-r,maxZ:Math.max(...zs)+r,
  minY:o.kind==='building'&&o.entranceDesign?.porch?Math.min(y-pad,buildingGroundY(o)-1):y-pad,maxY:y+pad}
}

// A narrow exterior search must not crop a shop's own reserved aisle.
// The extra interior cells never enlarge any entrance's search window.
function sampleWindow(lanes:EntryGroup['lanes'],radius:number,entryOnly:boolean,o:Item){
 const box=windowFor(lanes,radius,entryOnly,o)
 if(!entryOnly&&box&&o.kind==='building'&&o.assembly?.recipe==='shop-house'){
  for(const lane of lanes)for(const p of lane.aisle){
   box.minX=Math.min(box.minX,p.x);box.maxX=Math.max(box.maxX,p.x)
   box.minZ=Math.min(box.minZ,p.z);box.maxZ=Math.max(box.maxZ,p.z)
  }
 }
 return box
}

function selection(ctx:SamplingContext,args:unknown){
 const a=args as Record<string,unknown>
 if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).some(k=>!['ids','area','radius','includePath'].includes(k)))
  throw Error('街区巡检仅接受 ids、area、radius 和 includePath')
 const radius=a.radius===undefined?16:a.radius
 if(typeof radius!=='number'||!Number.isInteger(radius)||radius<4||radius>64)throw Error('radius 须为 4 至 64 的整数')
 if(a.includePath!==undefined&&typeof a.includePath!=='boolean')throw Error('includePath 须为布尔值')
 if((a.ids===undefined)===(a.area===undefined))throw Error('请提供 ids 或 area 二者之一')
 const selected=new Set<Item>()
 if(a.ids!==undefined){
  if(!Array.isArray(a.ids)||!a.ids.length||a.ids.length>32||a.ids.some(id=>typeof id!=='string'||!id||id.length>128))
   throw Error('ids 须包含 1 至 32 个对象编号')
  const find=(id:string)=>{
   const o=ctx.project.objects.find(o=>!o.hidden&&o.id===id)
   if(!o)throw Error('对象不存在或已隐藏')
   return o
  }
  for(const id of a.ids){
   const o=find(id)
   selected.add(o.kind==='prefab'&&o.binding?find(o.binding.parentId):o)
  }
 }else{
  const box=a.area as Bounds,keys=['minX','minY','minZ','maxX','maxY','maxZ'] as const
  if(!box||typeof box!=='object'||Object.keys(box).length!==6||keys.some(k=>!Number.isSafeInteger(box[k])||
     Math.abs(box[k])>(k.endsWith('Y')?4096:29999983))||dims(box).some(n=>n<1))throw Error('area 须为有效世界坐标闭区间')
  // A selection may contain only the external landing, one block beyond
  // the building's indexed footprint.
  const hits=ctx.index.query({minX:box.minX-1,maxX:box.maxX+1,minZ:box.minZ-1,maxZ:box.maxZ+1})
  const includes=(p:Point)=>inBounds(box,p.x,p.y,p.z)
  function append(o:Item){
   if(selected.size>=32)throw Error('区域内巡检对象超过 32 个，请缩小范围或分批巡检')
   selected.add(o)
  }
  for(const o of hits)if(!o.hidden&&o.kind==='building'&&entryGroups(o).some(e=>
   e.lanes.some(l=>includes(l.door)||l.run.some(includes))))append(o)
  if(!selected.size)for(const o of hits)if(!o.hidden&&o.kind==='prefab'&&!o.binding&&touches(bounds(o),box))append(o)
 }
 return {items:[...selected],radius,includePath:!!a.includePath}
}

type AddIssue=(code:Code,at:Point|null,severity?:DistrictIssue['severity'],roadId?:string)=>void
async function inspect(g:DistrictGrid,b:Building,entry:EntryGroup,result:EntryResult,
 report:DistrictReport,includePath:boolean,add:AddIssue,pause:()=>Promise<void>):Promise<Status>{
 const walk=walkers(g),{stand,search}=walk
 const checks=entry.lanes.map(l=>checkLane(g,walk,b,l))
 const blocked=checks.find(f=>f&&!uncertain(f)),doubt=checks.find(f=>f&&uncertain(f))
 const {max,open}=measureLanes(entry,checks)
 const maxPotential=doubt?measureLanes(entry,checks,true).max:max
 result.openWidth=max
 if(blocked){
  const {at,code,roadId}=blocked
  if(maxPotential>=entry.minWidth)add('ENTRY_PARTIAL',at,'warning',roadId)
  else add(code,at,'error',roadId)
  if(g.get(at.x,at.y,at.z).previousId)add('OBJECT_OVERWRITE',at)
 }
 if(doubt){add(doubt.code,doubt.at,'warning',doubt.roadId);if(entry.required)report.complete=false}
 if(!open.length)return maxPotential>=entry.minWidth?'unknown':'fail'
 result.entry=open[0].door
 result.start=open[0].outside
 if(report.entryOnly)return 'pass'

 // Without a consistent road snapshot we cannot establish the nearest
 // sidewalk or even its absence. Ignore superseded or protected surfaces.
 if(doubt?.code==='UNKNOWN_ROAD')return 'unknown'
 for(const {x,y,z,roadId} of g.unverifiedRoads){
  if(!inBounds(result.bounds!,x,y,z))continue
  const index=g.index(x,y,z)
  if(y+2>g.box.maxY||g.cells[index].objectId!==roadId)continue
  add('UNKNOWN_ROAD',{x,y,z},'warning',g.restricted.get(index)?.id)
  return 'unknown'
 }

 // A sidewalk is a goal only if the final support still belongs to that
 // road and the player can actually occupy the space above it.
 const goals=new Map<number,string>(),occupied=new Set<string>()
 let surfaces=0,unverified:Obstruction|undefined
 for(const s of g.sidewalks){
  const {x,y,z,roadId}=s
  if(!inBounds(result.bounds!,x,y,z))continue
  if(y+2>g.box.maxY)continue
  if(!(surfaces++%512))await pause()
  const base=g.get(x,y,z),feet={x,y:y+1,z},index=g.index(x,y+1,z)
  const check=stand(feet)
  if(base.objectId===roadId&&!g.interior[index]&&!('code' in check)){
   goals.set(index,roadId)
   continue
  }
  if('code' in check&&uncertain(check)){unverified??=check;continue}
  const at=base.objectId!==roadId?{x,y,z}:'code' in check?check.at:feet
  // Planned lampposts occupy cells but are not third-party obstructions.
  if((g.get(at.x,at.y,at.z).objectId===roadId&&at.y>y)||occupied.has(roadId))continue
  occupied.add(roadId)
  add('SIDEWALK_OCCUPIED',at,'warning',roadId)
 }
 if(!surfaces){add('NO_SIDEWALK_TARGET',result.start,'info');return 'not_applicable'}
 const runs=open.map(l=>l.run).sort((a,b)=>a.length-b.length)
 const path=await search(runs,goals,report.stats,pause,result.bounds!,b.entranceDesign?b.id:undefined)
 if(path.found){
  const corners=turns(path.found),start=corners[0]
  result.entry=open.find(l=>l.outside===start)!.door
  result.start=start;result.distance=path.found.distance;result.target=path.found.at;result.roadId=path.roadId
  if(includePath){
   result.path=corners.length>64?[...corners.slice(0,63),path.found.at]:corners
   if(corners.length>64){report.truncated=true;result.pathTruncated=true}
  }
  return 'pass'
 }
 const why=doubt??path.doubt??unverified
 if(why){
  if(why!==doubt)add(why.code,why.at)
  return 'unknown'
 }
 add('NO_WALKABLE_PATH',path.obstacle?.at??result.start,'error')
 return 'fail'
}

/** Read-only on both real and proposed snapshots. Entry-only checks do not
 * request surrounding chunks or assert that any street can be reached. */
export async function auditDistrict(ctx:SamplingContext,args:unknown,signal?:AbortSignal,entryOnly=false):Promise<DistrictReport>{
 const sampler=districtSampler(ctx,signal)
 const {items,radius,includePath}=selection(ctx,args)
 const summary={pass:0,fail:0,unknown:0,not_applicable:0}
 const report:DistrictReport={entryOnly,complete:true,truncated:false,summary,buildings:[],issues:[],issueCount:0,stats:sampler.stats}
 const groups=items.map(o=>o.kind==='building'?entryGroups(o):[])
 const lanes=groups.map(entries=>entries.flatMap(e=>e.lanes))
 const windows=lanes.map((l,i)=>sampleWindow(l,radius,entryOnly,items[i]))
 // Reuse the walk sample where possible. Otherwise add a thin slab in
 // the same chunk batch, without enlarging the walk search or its bounds.
 const slabs=items.map((o,i)=>{
  if(o.kind!=='building'||!o.entranceDesign)return null
  const w=windows[i],b=supportBox(o)
  return w&&inBounds(w,b.minX,b.minY,b.minZ)&&inBounds(w,b.maxX,b.maxY,b.maxZ)?null:b
 })
 const grids=await sampler.sample([...windows,...slabs])
 for(const [i,o] of items.entries()){
  await sampler.pause()
  const g=grids[i],slab=slabs[i]?grids[i+items.length]:g,doors=lanes[i]
  grids[i]=grids[i+items.length]=undefined
  const result:DistrictBuilding={id:o.id,status:'unknown',entry:doors[0]?.door??null,entryWidth:doors.length,
   openWidth:0,start:null,target:null,roadId:null,distance:null,bounds:g?.box??null}
  let current:EntryGroup|undefined,source=g
  const add:AddIssue=(code,at,severity='warning',roadId)=>{
   const cell=code==='SEARCH_LIMIT'||code==='NO_SIDEWALK_TARGET'?null:at&&source?.get(at.x,at.y,at.z)
   const hint=roadId&&(code==='ENTRY_BLOCKED'||code==='ENTRY_PARTIAL')?
    roadId===cell?.objectId?'入口脚下路面禁止步行，请检查道路等级与过街设置。':'同层交汇的道路等级不允许直接步行接入，请检查道路分层或改道。':hints[code]
   report.issues.push({code,severity:current&&!current.required&&severity==='error'?'warning':severity,
    buildingId:o.id,blockerId:cell?.objectId??null,at,...(current?{entryKey:current.key}:{}),
    state:cell?.state??null,source:cell?.source??null,hint,
    ...(cell?.previousId?{previousId:cell.previousId}:{}),...(roadId?{roadId}:{}),
    ...(cell?.protected?{protected:true}:{}),...(cell?.blockEntity?{blockEntity:true}:{}),
    ...(cell?.baseUnknown?{baseUnknown:true}:{})})
  }
  if(o.kind!=='building'){
   result.status='not_applicable'
   add('NO_ENTRY_METADATA',null,'info')
  }else{
   const entries:NonNullable<DistrictBuilding['entries']>=groups[i].map(({key,role,required,minWidth,lanes})=>({
    key,role,required,minWidth,status:'unknown',entry:lanes[0]?.door??null,entryWidth:lanes.length,
    openWidth:0,start:null,target:null,roadId:null,distance:null,bounds:g?windowFor(lanes,radius,entryOnly,o):null
   }))
   let checked=0,supportPending=!!o.entranceDesign
   try{
    if(!g||!slab)throw new SearchLimit()
    if(slab!==g)await sampler.overlay(slab)
    await sampler.overlay(g)
    const defect=checkSupport(slab,o)
    supportPending=false
    if(defect){
     result.supportIssue=supportMessage(defect)
     source=slab
     current=groups[i].find(e=>e.key==='main'&&e.required)
     add(defect.code,defect.at,uncertain(defect)?'warning':'error')
     source=g
     for(const entry of entries)entry.status=uncertain(defect)?'unknown':'fail'
    }else for(const [index,group] of groups[i].entries()){
     current=group
     entries[index].status=await inspect(g,o,group,entries[index],report,includePath,add,sampler.pause)
     checked++
    }
    // A fully proven path may coexist with an incomplete surrounding
    // sample. Explain the gap without blaming the last door inspected.
    if(g.incomplete){
     report.complete=false
     current=undefined
     const reported=(code:Code)=>report.issues.some(i=>i.buildingId===o.id&&i.code===code)
     if(g.missingAt&&!reported('UNKNOWN_CHUNK'))add('UNKNOWN_CHUNK',g.missingAt)
     if(g.unverifiedRoads.length&&!reported('UNKNOWN_ROAD')){
      const {x,y,z,roadId}=g.unverifiedRoads[0]
      add('UNKNOWN_ROAD',{x,y,z},'warning',g.restricted.get(g.index(x,y,z))?.id??roadId)
     }
    }
   }catch(e){
    if(!(e instanceof SearchLimit))throw e
    if(supportPending)result.supportIssue=supportLimit
    for(const group of groups[i].slice(checked)){
     current=group
     add('SEARCH_LIMIT',group.lanes[0]?.door??result.entry)
    }
   }
   const required=entries.filter(e=>e.required)
   if(required.some(e=>e.status==='unknown'))report.complete=false
   const pick=required.find(e=>e.status==='fail')??required.find(e=>e.status==='unknown')??
    required.find(e=>e.status==='not_applicable')??required.find(e=>e.key==='main')??required[0]
   if(pick){
    const {key,role,required:needed,minWidth,...representative}=pick
    Object.assign(result,representative)
    result.entryWidth=required.reduce((sum,e)=>sum+e.entryWidth,0)
    result.openWidth=required.reduce((sum,e)=>sum+e.openWidth,0)
   }
   if(entries.length>1||o.entranceDesign)result.entries=entries
  }
  if(result.status==='unknown')report.complete=false
  summary[result.status]++
  report.buildings.push(result)
 }
 if(!items.length)report.issues.push({code:'NO_ENTRY_METADATA',severity:'info',buildingId:'',blockerId:null,at:null,
  state:null,source:null,hint:'所选区域未找到可见主入口，请扩大范围或按建筑编号查询。'})
 const rank={error:0,warning:1,info:2}
 report.issues.sort((a,b)=>rank[a.severity]-rank[b.severity])
 report.issueCount=report.issues.length
 if(report.issueCount>32){report.truncated=true;report.issues.length=32}
 sampler.check()
 return report
}
