import {entranceDesign} from '../../engine/index.ts'
import {estateSpec,estateId,estateRevision,type EstateEdit} from '../estate/spec'
import {preservedExit} from '../estate/perimeter'
import {chooseGates} from '../estate/auto-gates'
import {anchorEstate} from '../estate/anchor'
import {applyGenerator} from '../estate/generators'
import {resolveGenerator} from '../../world/packs.cjs'
import {fillSpec} from '../infill/spec'
import {findFill} from '../infill/record'
import {landscapeSpec,landscapeEdits,streetSpec,streetKeys} from '../streets/spec'
import {revisitSpec} from '../city/revisit'
import {citySpec,cityEdit} from '../city/spec'
import {EDGE} from '../design-limits'
import type {Bounds,Project} from '../model'
import {resolveStyle} from '../styles/presets'
import type {StyleRef} from '../styles/types'
import type {Connection,DistrictCandidate,DistrictRevision,DistrictSpec,DistrictStyles,Use,Zoning} from './types'

export const DEFAULT_COUNTS={warehouse:6,residential:4,shop:2}
export const SHADED_COUNTS={warehouse:0,residential:12,shop:0}
export const SHADED_DEFAULTS={spacing:0,gap:1,sidewalk:2,setback:7}

// When switching from an ordinary district, keep compatible street dimensions.
export function shadedDefaults(sidewalk:number,setback:number){
 return {...SHADED_DEFAULTS,sidewalk:Math.max(SHADED_DEFAULTS.sidewalk,sidewalk),
  setback:setback>=5?setback:SHADED_DEFAULTS.setback}
}

export const DISTRICT_DEFAULTS={seed:1997,mainWidth:7,branchWidth:5,sidewalk:2,spacing:54,maxSlope:6,setback:2,gap:3,waterBuffer:2}
export const DISTRICT_LIMIT=393216
export const MAX_DISTRICT_BUILDINGS=128

function fields(raw:unknown,keys:string[],name:string){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('请提供'+name)
 const invalid=Object.keys(raw).filter(k=>!keys.includes(k))
 if(invalid.length)throw Error(name+'含未知参数 '+invalid[0].slice(0,64))
 return raw as Record<string,unknown>
}
function integer(n:unknown,min:number,max:number,name:string,fallback?:number){
 if(n===undefined&&fallback!==undefined)return fallback
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<min||n>max)throw Error(name+'须为 '+min+' 至 '+max+' 的整数')
 return n
}
function array(raw:unknown,max:number,name:string):unknown[]{
 if(raw===undefined)return []
 if(!Array.isArray(raw)||raw.length>max)throw Error(name+'最多 '+max+' 项')
 return raw
}
export function box(raw:unknown,name:string):Bounds{
 const a=fields(raw,['minX','minY','minZ','maxX','maxY','maxZ'],name)
 const minX=integer(a.minX,-EDGE,EDGE,name+'最小 X'),minY=integer(a.minY,-2048,2047,name+'最低 Y'),minZ=integer(a.minZ,-EDGE,EDGE,name+'最小 Z')
 const maxX=integer(a.maxX,minX,EDGE,name+'最大 X'),maxY=integer(a.maxY,minY,2047,name+'最高 Y'),maxZ=integer(a.maxZ,minZ,EDGE,name+'最大 Z')
 return {minX,minY,minZ,maxX,maxY,maxZ}
}
function ids(raw:unknown,name:string){
 const unique=new Set<string>()
 for(const id of array(raw,512,name)){
  if(typeof id!=='string'||!/^[-.\w]{1,128}$/.test(id))throw Error(name+'编号无效')
  unique.add(id)
 }
 return [...unique].sort()
}

const uses:Use[]=['warehouse','residential','shop']
const directions=['any','west','east','north','south','main'] as const
function zoning(raw:unknown):Zoning{
 const input=fields(raw,uses,'用途分区'),out:Zoning={}
 for(const use of uses)if(Object.hasOwn(input,use)){
  const d=directions.find(dir=>dir===input[use])
  if(!d)throw Error('用途分区须指定东、西、南、北、主路优先或不限')
  out[use]=d
 }
 return out
}
function styles(project:Project,raw:unknown):DistrictStyles{
 const keys=[...uses,'road'] as const
 const input=fields(raw,[...keys],'街区风格'),out:DistrictStyles={}
 for(const use of keys)if(Object.hasOwn(input,use)){
  const source=fields(input[use],['id','revision'],'风格引用')
  const style=resolveStyle(project,source as StyleRef)
  if(!style.appliesTo.includes(use))throw Error('风格「'+style.name+'」不适用于指定的建筑或道路')
  out[use]={id:style.id,revision:style.revision}
 }
 return out
}

/** One wire format for the form, worker and MCP. Return a detached copy. */
export function districtSpec(project:Project,raw:unknown):DistrictSpec{
 let a=fields(raw,['area','revisit','connections','counts','noBuild','keepIds','excludedLotIds','styles','zoning','city','shaded','appearance','entranceDesign','estate','street','landscape','fill','tree','parameterPack',...Object.keys(DISTRICT_DEFAULTS)],'街区规划参数')
 if(a.parameterPack!==undefined){
  const {parameterPack,...request}=a
  const pin=fields(parameterPack,['ref','version','digest'],'参数包')
  if(typeof pin.ref!=='string')throw Error('请指定生成器编号')
  const {type,ref,packVersion:version,digest,defaults}=resolveGenerator(pin.ref)
  if(('version' in pin||'digest' in pin)&&(version!==pin.version||digest!==pin.digest))
   throw Error('参数包版本或内容已变化，请重新试算')
  const key=type==='districtStyle'?'fill':a.street!==undefined?'street':'landscape'
  const preset=type==='districtStyle'?defaults.fill:type==='planting'?defaults.planting:
   type==='streetFurniture'&&key==='street'?defaults.streetFurniture:undefined
  const input=request[key]
  if(!preset||!input||typeof input!=='object'||Array.isArray(input)||request.tree!==undefined||
    'from' in input||'mode' in input||'pavingOnly' in input&&input.pavingOnly)
   throw Error('请将生成器用于对应的整片绿化、街具或新建填充')
  // Only merge the generator's closed set of fields. Reuse all site checks
  // and keep the pin outside the expanded editing parameters.
  const expanded=districtSpec(project,{...request,[key]:{...preset,...input}})
  // An explicit opt-out must survive the next merge with this package.
  if(defaults.fill?.planting&&expanded.fill&&!expanded.fill.planting)expanded.fill.planting=false
  return {...expanded,parameterPack:{ref,version,digest}}
 }
 if(a.tree!==undefined&&a.street===undefined&&a.landscape===undefined)throw Error('单棵换种需要原街道或公共绿化方案')
 if(a.fill!==undefined){
  const {fill,area,seed,noBuild,keepIds,...other}=a
  const {from,mode,...settings}=fields(fill,['from','mode','roadId','additionalRoadIds','era','maxEstates','homesPerEstate',
   'maxFrontages','planting','maxParks','maxParking','maxActivity'],'自动填充参数')
  if(from!==undefined||mode!==undefined){
   if(typeof from!=='string'||mode!=='replay'&&mode!=='vacant')throw Error('请指定原填充记录和重放或只补空地模式')
   const record=findFill(project,from)
   const source=districtSpec(project,{area:record.area,seed:record.seed,noBuild:record.noBuild,keepIds:record.keepIds,fill:record.fill})
   const restored=districtSpec(project,{...other,area,seed:seed===undefined?record.seed:seed,
    noBuild:noBuild===undefined?record.noBuild:noBuild,keepIds:keepIds===undefined?record.keepIds:keepIds,
    fill:Object.keys(settings).length?settings:record.fill})
   if(JSON.stringify(restored)!==JSON.stringify(source))throw Error('重放或补空地必须使用已确认填充的原范围与参数')
   return {...source,fill:{...source.fill!,from,mode}}
  }
  const base=districtSpec(project,{area,seed,noBuild,keepIds,counts:{}})
  for(const [k,v] of Object.entries(other)){
   if(!Object.hasOwn(base,k)||JSON.stringify(v)!==JSON.stringify(Reflect.get(base,k)))
    throw Error('街区自动填充只接受范围、种子、禁建区、保留对象与 fill 参数')
  }
  return {...base,fill:fillSpec(project,fill)}
 }
 if(a.street!==undefined||a.landscape!==undefined){
  const mode=a.street!==undefined?'street':'landscape'
  const green=mode==='street'?{street:streetSpec(project,a.street)}:{landscape:landscapeSpec(project,a.landscape)}
  const basic=districtSpec(project,{area:a.area,counts:{},seed:(green.street??green.landscape).seed})
  for(const [k,v] of Object.entries(a)){
   if(k==='area'||k===mode||k==='tree')continue
   if(!Object.hasOwn(basic,k)||JSON.stringify(v)!==JSON.stringify(Reflect.get(basic,k)))
    throw Error('绿化只接受规划范围与 '+mode+' 参数，不能混用其他用途')
  }
  if(a.tree===undefined)return {...basic,...green}
  const {id,palette}=fields(a.tree,['id','palette'],'单棵换种')
  if(typeof id!=='string'||!/^[-.\w]{1,128}$/.test(id)||palette!=='camphor'&&palette!=='banyan'&&palette!=='flame')
   throw Error('单棵换种需要明确的乔木编号和目标树种')
  if(green.street?.paving!==undefined||green.street?.pavingOnly)throw Error('单棵换种不能同时修改铺装')
  return {...basic,...green,tree:{id,palette}}
 }
 if(a.shaded!==undefined&&typeof a.shaded!=='boolean')throw Error('请明确是否使用林荫商住街')
 if(a.shaded){
  if(a.appearance!==undefined)throw Error('林荫商住街已指定门面款式，请移除 appearance')
  if(a.city!==undefined||a.revisit!==undefined)throw Error('林荫商住街仅适用于新建的「仅街区」方案')
  a={counts:SHADED_COUNTS,...SHADED_DEFAULTS,...a}
 }
 const area=box(a.area,'规划选区')
 const revisit=a.revisit
 if(revisit!==undefined){
  if(typeof revisit!=='string'||!revisit)throw Error('需指定已确认街区的首个对象编号')
  const saved=project.estates?.find(r=>estateId(r)===revisit)
  if(saved){
   if(Object.entries(area).some(([k,v])=>saved.spec.area[k as keyof Bounds]!==v))throw Error('重新勘测须使用小区原选区')
   if(a.estate===undefined){
    if(Object.keys(a).some(k=>k!=='revisit'&&k!=='area'))throw Error('请先重新勘测小区')
    a={...saved.spec,revisit}
   }
  }else{
   const restored=revisitSpec(project,revisit,area)
   if(a.estate!==undefined)throw Error('请指定已确认的小区')
   if(a.city===undefined){
    if(Object.keys(a).some(k=>k!=='revisit'&&k!=='area'))throw Error('先重新勘测已确认街区，再进行局部重算')
    a={...restored}
   }
  }
 }
 if(a.estate!==undefined){
  a=applyGenerator(a)
  if(a.city!==undefined){
   const city=fields(a.city,['water'],'小区的水系选项')
   if(city.water!=='none')throw Error('住宅小区目前只支持无水系平地')
   a={...a,city:undefined}
  }
  if(a.counts===undefined)a={...a,counts:{residential:6}}
  if(a.shaded||a.appearance!==undefined||a.entranceDesign!==undefined||a.styles!==undefined||a.zoning!==undefined)
   throw Error('共院住宅请使用小区内的建筑参数，不能混用沿街风格')
 }
 const entrance=a.entranceDesign===undefined?undefined:entranceDesign(a.entranceDesign)
 if(entrance){
  if(entrance.base.kind!=='solid'||entrance.porch.approach||entrance.porch.canopy||entrance.porch.rails)
   throw Error('特殊台基、雨棚、栏杆、折返梯和坡道请在独立住宅的台基与入口设置')
  if(a.shaded)throw Error('林荫商住街的固定门面不支持独立台基参数')
  const min=entrance.porch.depth+entrance.base.plinthHeight+1
  if(a.setback===undefined)a={...a,setback:min}
  else integer(a.setback,min,14,'台基、平台和梯脚所需退距')
 }
 if(a.appearance!==undefined&&a.appearance!=='frontage-v1')throw Error('未知建筑外观规则，appearance 仅支持 frontage-v1')
 const w=area.maxX-area.minX+1,d=area.maxZ-area.minZ+1
 if(w>1024||d>1024||w*d>DISTRICT_LIMIT)throw Error('规划选区每边最多 1024 格，水平面积最多 393216 格，请缩小选区')
 const c=fields(a.counts===undefined?DEFAULT_COUNTS:a.counts,Object.keys(DEFAULT_COUNTS),'建筑目标')
 const counts={warehouse:integer(c.warehouse,0,128,'仓库数量',0),residential:integer(c.residential,0,128,'住宅数量',0),shop:integer(c.shop,0,128,'商铺数量',0)}
 if(counts.warehouse+counts.residential+counts.shop>MAX_DISTRICT_BUILDINGS)throw Error('每次规划最多 '+MAX_DISTRICT_BUILDINGS+' 栋建筑')
 const objects=new Map(project.objects.map(o=>[o.id,o]))
 const connections=array(a.connections,8,'道路接点').map((v,i):Connection=>{
  const name='接点 '+(i+1),p=fields(v,['x','y','z','roadId'],name)
  const point={x:integer(p.x,area.minX,area.maxX,name+' X'),y:integer(p.y,area.minY,area.maxY,name+' Y'),z:integer(p.z,area.minZ,area.maxZ,name+' Z')}
  if(p.roadId===undefined)return point
  const road=typeof p.roadId==='string'?objects.get(p.roadId):undefined
  if(!road||road.kind!=='road'||road.hidden)throw Error(name+'引用的道路不存在或已隐藏')
  return {...point,roadId:road.id}
 })
 if(new Set(connections.map(p=>[p.x,p.y,p.z].join())).size!==connections.length)throw Error('道路接点重复，请选不同位置')
 const keepIds=ids(a.keepIds,'保留对象')
 const noBuild=array(a.noBuild,64,'禁建范围').map((v,i)=>box(v,'禁建范围 '+(i+1)))
 if(a.estate!==undefined){
  if(counts.warehouse||counts.shop||counts.residential<1||counts.residential>32)
   throw Error('每个小区仅支持 1–32 栋住宅，超过 32 栋请分院规划，例如 33 栋可拆成 17 + 16 栋')
  if(connections.length||ids(a.excludedLotIds,'排除地块').length)throw Error('请在院门指定公共道路，无需提供沿街接点或地块')
 }
 function parseEstate(raw:unknown){
  const estate=estateSpec(raw,area,counts.residential,
   revisit?undefined:(e,indices,autoSides)=>chooseGates(project,area,noBuild,e,indices,autoSides))
  const prior=revisit?project.estates?.find(r=>estateId(r)===revisit):undefined
  for(const [i,gate] of estate.gates.entries()){
   const road=objects.get(gate.targetRoadIds[0])
   if((!road||road.kind==='road')&&preservedExit(prior,estate,i))continue
   if(road?.kind!=='road'||road.hidden||road.network||!road.sidewalk)throw Error('请指定一条可见、有公共人行道的普通道路 · '+gate.key)
  }
  if(project.estates?.some(r=>r.spec.estate.key===estate.key&&estateId(r)!==revisit))throw Error('小区编号重复，请重新勘测原小区或更换编号')
  return estate
 }
 for(const id of keepIds)if(!objects.has(id))throw Error('找不到保留对象 '+id)
 const n=(key:keyof typeof DISTRICT_DEFAULTS,lo:number,hi:number,label:string)=>integer(a[key],lo,hi,label,DISTRICT_DEFAULTS[key])
 const mainWidth=n('mainWidth',3,21,'主干路宽度'),branchWidth=n('branchWidth',3,21,'支路宽度')
 if(branchWidth>mainWidth)throw Error('支路宽度不能超过主干路')
 const spacing=n('spacing',0,512,'支路间距')
 if(spacing&&spacing<24)throw Error('支路间距至少 24 格。填写 0 可仅生成主干路')
 if(a.shaded){
  if(counts.warehouse||counts.shop||!counts.residential)throw Error('林荫商住街请填写住宅栋数，每栋自带四间底商，独立商铺和仓库应为 0')
  if(spacing||connections.length>2)throw Error('林荫商住街需要一条平直主路，请保留至多两个接点并将支路间距设为 0')
  n('sidewalk',2,6,'单侧人行道宽度')
  n('setback',5,12,'林荫商住楼退距')
 }
 const finish=(estate?:DistrictSpec['estate']):DistrictSpec=>({
  ...(a.shaded?{shaded:true}:{}),
  ...(entrance?{entranceDesign:entrance}:{}),
  ...(estate?{estate}:{}),
  ...(a.appearance==='frontage-v1'?{appearance:a.appearance}:{}),
  ...(revisit?{revisit}:{}),
  ...(a.city===undefined?{}:{city:citySpec(project,area,a.city)}),
  area,connections,counts,seed:n('seed',0,2147483647,'随机种子'),mainWidth,branchWidth,spacing,
  sidewalk:n('sidewalk',1,6,'人行道宽度'),maxSlope:n('maxSlope',2,32,'每升降一格的水平距离'),
  setback:n('setback',1,14,'退距'),gap:n('gap',1,32,'楼距'),waterBuffer:n('waterBuffer',0,32,'水岸退避距离'),
  noBuild,keepIds,
  excludedLotIds:ids(a.excludedLotIds,'排除地块'),
  ...(a.zoning===undefined?{}:{zoning:zoning(a.zoning)}),
  ...(a.styles===undefined?{}:{styles:styles(project,a.styles)})
 })
 if(a.estate&&typeof a.estate==='object'&&Object.hasOwn(a.estate,'anchor')){
  const {anchor,...rest}=a.estate as Record<string,unknown>
  if(revisit)throw Error('重新勘测须保持原院界，不能改用锚点')
  if(Object.hasOwn(rest,'boundary'))throw Error('院界与锚点只能指定一项')
  const point=fields(anchor,['x','z'],'小区锚点')
  const x=integer(point.x,area.minX,area.maxX,'小区锚点 X'),z=integer(point.z,area.minZ,area.maxZ,'小区锚点 Z')
  return finish(anchorEstate(project,finish(),{x,z},boundary=>parseEstate({...rest,boundary})))
 }
 return finish(a.estate===undefined?undefined:parseEstate(a.estate))
}

/** A revision cannot expand the agreed site or change road alignments,
 * water setbacks, existing objects or protections. */
export function districtRevision(project:Project,previous:DistrictCandidate,raw:unknown){
 const base=districtSpec(project,previous.spec)
 if(base.fill)throw Error('自动填充请调整上限重新试算。确认后可单独重勘小区或重种公园')
 if(base.tree)throw Error('单棵换种请从原工程重新选择乔木与目标树种')
 if(base.street||base.landscape){
  const mode=base.street?'street':'landscape'
  const input=fields(raw,[mode,'area'],'绿化调整参数')
  const keys=base.street?[...streetKeys.split(' ').slice(1),'paving','pavingOnly']:landscapeEdits.split(' ')
  const patch=fields(input[mode],keys,'绿化重算')
  const area=input.area===undefined?base.area:box(input.area,'重种范围')
  for(const k of ['X','Y','Z'] as const)if(area[`min${k}`]<base.area[`min${k}`]||area[`max${k}`]>base.area[`max${k}`])
   throw Error('重种范围超出原选区')
  const spec=districtSpec(project,{area,...(base.parameterPack?{parameterPack:base.parameterPack}:{}),[mode]:{...base[mode],...patch}})
  return {edit:{area,[mode]:patch} as DistrictRevision,spec}
 }
 if(base.estate){
  const input=fields(raw,['estate'],'小区重算参数')
  const estate=estateRevision(base.estate,input.estate,base.area,base.counts.residential)
  const change=structuredClone(input.estate as EstateEdit)
  const counts='count' in change?{...base.counts,residential:change.count}:base.counts
  const spec=districtSpec(project,{...base,counts,estate})
  if('gateOffset' in change)change.gateKey??=estate.gates[0].key
  return {edit:{estate:change} as DistrictRevision,spec}
 }
 if(base.shaded)throw Error('林荫商住街的门面与树列需随楼栋一同重排。请排除地块或整片重新规划。')
 const input=fields(raw,['area','uses','lockLotIds','lockAreas','removeRoadIds','rebuildAffected','counts','gap','seed','excludedLotIds','styles','city'],'局部重算参数')
 if(input.rebuildAffected!==undefined&&typeof input.rebuildAffected!=='boolean')throw Error('请明确是否允许重排受影响的建筑')
 if(!Object.keys(input).length)throw Error('请指定重算区域、用途或要调整的参数')
 function inside(raw:unknown){
  const a=box(raw,'局部范围'),b=base.area
  if(a.minY!==b.minY||a.maxY!==b.maxY)
   throw Error('局部重算和锁定均按整块地操作，Y 范围必须与原规划选区一致（'+b.minY+' 至 '+b.maxY+'）')
  if(a.minX<b.minX||a.maxX>b.maxX||a.minZ<b.minZ||a.maxZ>b.maxZ)
   throw Error('局部重算或锁定范围超出原规划选区')
  return a
 }
 function known(raw:unknown,name:string,all:{id:string}[]){
  const selected=ids(raw,name),available=new Set(all.map(o=>o.id))
  for(const id of selected)if(!available.has(id))throw Error(name+'编号已失效，请在原方案中重新选择')
  return selected
 }
 const requested=input.uses===undefined?uses:array(input.uses,3,'重算用途')
 const selected=uses.filter(k=>requested.includes(k))
 if(!selected.length||selected.length!==requested.length)throw Error('重算用途为空、重复或无效')
 const counts=input.counts===undefined?{}:fields(input.counts,selected,'局部数量')
 const palettes=input.styles===undefined?{}:styles(project,fields(input.styles,selected,'局部风格'))
 const joint=input.city===undefined?undefined:cityEdit(project,previous,input.city)
 const edit:DistrictRevision={
  ...(joint?{city:joint.edit}:{}),
  uses:selected,
  ...(input.area===undefined?{}:{area:inside(input.area)}),
  lockLotIds:known(input.lockLotIds??previous.lockLotIds,'锁定地块',previous.lots),
  lockAreas:array(input.lockAreas??previous.lockAreas,64,'锁定范围').map(inside),
  removeRoadIds:known(input.removeRoadIds,'移除道路',previous.network.roads),
  rebuildAffected:input.rebuildAffected===true,
  ...(input.excludedLotIds===undefined?{}:{excludedLotIds:known(input.excludedLotIds,'排除地块',previous.lots)}),
  ...(input.gap===undefined?{}:{gap:integer(input.gap,1,32,'楼距')}),
  ...(input.seed===undefined?{}:{seed:integer(input.seed,0,2147483647,'随机种子')}),
  ...(input.styles===undefined?{}:{styles:palettes})
 }
 if(edit.lockLotIds?.some(id=>edit.excludedLotIds?.includes(id)))throw Error('同一地块不能同时锁定和排除')
 // Styles belong to the edited lots only. Keep the original presets for
 // other plots of the same use and future changes outside this area.
 const spec=districtSpec(project,{
  ...base,...(joint?{city:joint.updated}:{}),counts:{...base.counts,...counts},gap:edit.gap??base.gap,seed:edit.seed??base.seed,
  excludedLotIds:edit.excludedLotIds??base.excludedLotIds
 })
 if(input.counts!==undefined)edit.counts=Object.fromEntries(Object.keys(counts).map(k=>[k,spec.counts[k as Use]]))
 return {edit,spec}
}
