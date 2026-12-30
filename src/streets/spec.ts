import {sidewalkProfiles} from '../../engine/index.ts'
import {provenance} from '../estate/spec'
import type {Bounds,Project,Road} from '../model'
import type {LandscapeSpec,PlantOptions,StreetInput,StreetRecord,StreetSpec,Streetscape} from './types'

export const pavingNames={smooth_stone:'平滑石',stone_bricks:'石砖',polished_andesite:'磨制安山岩',
 bricks:'红砖',sandstone:'砂岩',deepslate_tiles:'深板岩瓦'}
export const palettes={mixed:'混合树种',camphor:'香樟',banyan:'榕树',flame:'凤凰木'}
const treeKeys='crownRadius heightRange avoidWindows windowSight allowCanopyOverWalk coveragePercent'
const baseStreet='roadId seed density spacing setback palette furniture yard minimumTrees clearWidth'
const baseLandscape='kind targetId key seed density spacing setback palette furniture minimumTrees clearWidth'
export const streetscapes:Record<Streetscape,string>={none:'不加建',auto:'按铺装选择',arcade:'有顶柱廊',shelter:'候车棚',railing:'沿路栏杆'}
export const streetKeys=baseStreet+' '+treeKeys+' streetscape'
export const landscapeNames={median:'中央隔离带',park:'独立公园',waterfront:'滨水绿化'}
export const landscapeEdits='seed density spacing setback palette furniture minimumTrees clearWidth '+treeKeys+' railing promenade'
const landscapeKeys='kind targetId key '+landscapeEdits
const token=(v:unknown):v is string=>typeof v==='string'&&/^[-.\w]{1,128}$/.test(v)
function shape(v:unknown,keys:string,exact:boolean|string=false){
 const list=keys.split(' ')
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!list.includes(k))||
   exact&&(typeof exact==='string'?exact.split(' ').some(k=>!Object.hasOwn(v,k)):Object.keys(v).length!==list.length))
  throw Error('街道绿化参数或记录包含无效字段')
 return v as Record<string,unknown>
}
function int(v:unknown,lo:number,hi:number,def:number,label:string){
 if(v===undefined)return def
 if(typeof v!=='number'||!Number.isInteger(v)||v<lo||v>hi)throw Error(label+' 必须为 '+lo+'–'+hi+' 的整数')
 return v
}
function advanced(o:Record<string,unknown>):PlantOptions{
 const out:PlantOptions={}
 if(o.crownRadius!==undefined)out.crownRadius=int(o.crownRadius,1,5,3,'树冠半径')
 if(o.coveragePercent!==undefined)out.coveragePercent=int(o.coveragePercent,0,100,100,'树冠覆盖率上限')
 for(const k of ['avoidWindows','windowSight','allowCanopyOverWalk'] as const)if(o[k]!==undefined){
  if(typeof o[k]!=='boolean')throw Error('请明确避窗和步道上方树冠选项')
  out[k]=o[k]
 }
 if(out.windowSight){
  if(out.avoidWindows===false)throw Error('逐窗退让与关闭避窗不能同时启用')
  out.avoidWindows=true
 }
 const h=o.heightRange
 if(h!==undefined){
  if(!Array.isArray(h)||h.length!==2||typeof h[0]!=='number'||typeof h[1]!=='number')
   throw Error('树高范围应为两个有序整数')
  const lo=int(h[0],5,14,5,'最小树高')
  out.heightRange=[lo,int(h[1],lo,14,14,'最大树高')]
 }
 return out
}
function options(o:Record<string,unknown>,defaults?:StreetSpec,clear=2):StreetSpec{
 const p={...defaults,...o}
 const {roadId,palette='mixed',yard=true,furniture=true}=p
 if(!token(roadId)||typeof palette!=='string'||!Object.hasOwn(palettes,palette)||
   typeof furniture!=='boolean'||typeof yard!=='boolean')throw Error('请检查公共道路、树种或设施选项')
 if(p.streetscape!==undefined&&(typeof p.streetscape!=='string'||!Object.hasOwn(streetscapes,p.streetscape)))
  throw Error('街景设施类型无效')
 return {roadId,seed:int(p.seed,0,2147483647,1997,'随机种子'),palette:palette as StreetSpec['palette'],
  density:int(p.density,0,100,65,'绿化密度'),spacing:int(p.spacing,7,14,9,'株距'),
  setback:int(p.setback,5,16,5,'路口退让'),minimumTrees:int(p.minimumTrees,0,512,0,'最低树数'),
  clearWidth:int(p.clearWidth,1,64,clear,'最小净宽'),furniture,yard,...advanced(p),
  ...(p.streetscape===undefined?{}:{streetscape:p.streetscape as Streetscape})}
}
export function streetRoad(p:Project,roadId:unknown){
 const road=p.objects.find(o=>o.id===roadId)
 if(!road||road.kind!=='road'||road.network||road.hidden||!road.sidewalk)
  throw Error('请指定有公共人行道的可见普通道路')
 return road
}
export const profileClear=(road:Road)=>road.sidewalkProfile?sidewalkProfiles[road.sidewalkProfile].clear:
 road.network?Math.max(1,Math.min(2,road.sidewalk||road.network.section.find(b=>b.kind==='path'||b.kind==='shared')?.width||1)):
 Math.min(2,road.sidewalk)
export function streetRepair(p:Project,s:StreetSpec){
 const road=p.objects.find(o=>o.id===s.roadId)
 if(!road||road.kind!=='road'||road.network||road.hidden||!road.sidewalk)
  return '道路 '+s.roadId+' 缺失、隐藏或没有普通人行道。请恢复道路、改绑或解除绿化关联。'
 if(road.points.some(v=>v.y!==p.ground))
  return '道路 '+s.roadId+' 不再与地面同高。请恢复原高度、改绑或解除绿化关联。'
 const min=profileClear(road)
 if(s.clearWidth<min||s.clearWidth>road.sidewalk)
  return '道路 '+s.roadId+' 已存净宽 '+s.clearWidth+' 格，当前单侧宽 '+road.sidewalk+' 格、预设下限 '+min+
   ' 格。请调整道路或在完整重种中明确设置有效净宽。'
}
export function streetSpec(p:Project,raw:unknown):StreetInput{
 const o=shape(raw,streetKeys+' paving pavingOnly'),{roadId,paving,pavingOnly}=o
 const road=streetRoad(p,roadId),min=profileClear(road)
 const prior=p.streets?.find(r=>r.spec.roadId===roadId)?.spec
 const s=options(o,prior,min)
 if(s.clearWidth<min||s.clearWidth>road.sidewalk){
  const repair=prior&&streetRepair(p,prior)
  if(repair)throw Error(repair)
  throw Error('本路段最小净宽应为 '+min+'–'+road.sidewalk+' 格，需满足所选铺装预设')
 }
 if(paving!==undefined&&(typeof paving!=='string'||!Object.hasOwn(pavingNames,paving)))throw Error('不支持此人行道铺装')
 if(pavingOnly!==undefined&&typeof pavingOnly!=='boolean'||pavingOnly&&!paving)throw Error('只换铺装时请选择人行道材料')
 return {...s,...(paving===undefined?{}:{paving}),...(pavingOnly?{pavingOnly}:{})}
}
export function streetRecord(p:Project,id:string){return p.streets?.find(r=>r.spec.roadId===id)}
export function savedStreets(p:Project){
 return p.streets?.slice(-16).map(({area,spec,links,parameterPack})=>{
  const repair=streetRepair(p,spec)
  return {area,street:spec,objects:links.length,...(parameterPack?{parameterPack}:{}),...(repair?{repair}:{})}
 })
}
export function savedLandscapes(p:Project){
 return p.landscapes?.slice(-16).map(({area,spec,links,parameterPack})=>({area,landscape:spec,objects:links.length,...(parameterPack?{parameterPack}:{})}))
}
function landscapeOptions(o:Record<string,unknown>):LandscapeSpec{
 const {kind,targetId,key,palette='mixed',furniture=kind!=='median'}=o
 if(kind!=='median'&&kind!=='park'&&kind!=='waterfront')throw Error('请选择中央隔离带、独立公园或滨水绿化')
 if(!token(key)||!token(targetId))throw Error('请指定绿化目标和规划编号，编号限 1–128 位字母、数字、点、下划线或短横线')
 if(typeof palette!=='string'||!Object.hasOwn(palettes,palette)||typeof furniture!=='boolean'||kind==='median'&&furniture)
  throw Error('请检查树种与设施选项，中央隔离带不能放置座椅或路灯')
 if(o.railing!==undefined&&(typeof o.railing!=='boolean'||o.railing&&kind!=='waterfront'))
  throw Error('仅滨水绿化可以布置岸外栏杆')
 if(o.promenade!==undefined&&(typeof o.promenade!=='boolean'||o.promenade&&kind!=='waterfront'))
  throw Error('仅滨水绿化可以新建连续滨水步道')
 return {kind,targetId,key,seed:int(o.seed,0,2147483647,1997,'随机种子'),palette:palette as LandscapeSpec['palette'],
  density:int(o.density,0,100,65,'种植密度'),spacing:int(o.spacing,7,14,9,'株距'),
  setback:int(o.setback,kind==='median'?5:1,16,kind==='park'?3:5,'退让距离'),
  minimumTrees:int(o.minimumTrees,0,512,0,'最低树数'),
  clearWidth:int(o.clearWidth,2,kind==='median'?2:4,2,'步道净宽'),furniture,...advanced(o),
  ...(o.railing===undefined?{}:{railing:o.railing}),...(o.promenade===undefined?{}:{promenade:o.promenade})}
}
export function landscapeSpec(p:Project,raw:unknown){
 const input=shape(raw,landscapeKeys),prior=p.landscapes?.find(r=>r.spec.key===input.key)
 const s=landscapeOptions({...prior?.spec,...input})
 if(prior&&(prior.spec.kind!==s.kind||prior.spec.targetId!==s.targetId))
  throw Error('该规划编号已用于其他绿化分区，请选原目标或填写新编号')
 const target=p.objects.find(o=>o.id===s.targetId)
 if(!target||target.hidden)throw Error('绿化目标不存在或已隐藏')
 if(s.kind==='median'&&(target.kind!=='road'||!target.network))throw Error('中央隔离带需要带中央绿带的分级道路')
 if(s.kind==='park'){
  const road=streetRoad(p,s.targetId)
  if(road.sidewalk<s.clearWidth)throw Error('公园入口的人行道比园路净宽窄，请加宽人行道或降低净宽')
 }
 if(s.kind==='waterfront'&&(target.kind!=='terrain'||!target.nature))throw Error('请先选择已建的河流、湖泊或岸线图层')
 return s
}
export function validateStreets(project:Project,box:(raw:unknown,label:string)=>Bounds){
 const {streets=[],landscapes=[]}=project
 if(!Array.isArray(streets)||!Array.isArray(landscapes)||streets.length>256||landscapes.length>256)throw Error('街道绿化记录过多')
 const seen=new Set<string>(),owned=new Set<string>()
 for(const o of project.objects)if(o.kind!=='prefab'||o.binding)owned.add(o.id)
 for(const r of project.estates??[])for(const id of Object.values(r.ids))owned.add(id)
 for(const r of project.cityPlans??[])for(const link of r.links)owned.add(link.id)
 const plans=new Set<string>()
 const shared=new Set(landscapes.map(r=>r?.spec?.targetId))
 for(const [group,records] of [streets,landscapes].entries())for(const r of records){
  shape(r,'version spec area links parameterPack','version spec area links')
  if(r.parameterPack!==undefined)provenance(r.parameterPack)
  if(group){
   const {key}=landscapeOptions(shape(r.spec,landscapeKeys,baseLandscape))
   if(plans.has(key))throw Error('绿化规划编号重复')
   plans.add(key)
  }else{
   const {roadId}=options(shape(r.spec,streetKeys,baseStreet))
   if(seen.has(roadId))throw Error('街道绿化归属或范围无效')
   seen.add(roadId)
  }
  const a=box(r.area,'绿化范围'),w=a.maxX-a.minX+1,d=a.maxZ-a.minZ+1
  if(r.version!==1||w>1024||d>1024||w*d>393216||!Array.isArray(r.links)||r.links.length>512)
   throw Error('街道绿化归属或范围无效')
  const keys=new Set<string>()
  const validKey=group?/^(tree|bush|seat|lamp|box|bin|path|railing)-[a-z0-9-]{1,59}$/:/^(tree|bush|seat|lamp|box|arcade|shelter|railing)-[a-z0-9-]{1,56}$/
  for(const l of r.links){
   shape(l,'key id digest',true)
   if(!token(l.id)||seen.has(l.id)||owned.has(l.id)||shared.has(l.id)||typeof l.key!=='string'||l.key.length>64||!validKey.test(l.key)||
    keys.has(slotKey(l.key))||typeof l.digest!=='string'||!/^[a-f0-9]{1,8}-[a-f0-9]{1,8}$/.test(l.digest))
    throw Error('街道绿化的对象引用、槽位或指纹无效')
   seen.add(l.id);keys.add(slotKey(l.key))
  }
 }
}

export const slotKey=(key:string)=>key.replace(/^bush-/,'tree-')
