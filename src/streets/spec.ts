import {sidewalkProfiles} from '../../engine/index.ts'
import type {Bounds,Project,Road} from '../model'
import type {StreetInput,StreetRecord,StreetSpec} from './types'

export const pavingNames={smooth_stone:'平滑石',stone_bricks:'石砖',polished_andesite:'磨制安山岩',
 bricks:'红砖',sandstone:'砂岩',deepslate_tiles:'深板岩瓦'}
export const palettes={mixed:'混合树种',camphor:'香樟',banyan:'榕树',flame:'凤凰木'}
export const streetKeys='roadId seed density spacing setback palette furniture yard minimumTrees clearWidth'
const token=(v:unknown):v is string=>typeof v==='string'&&/^[-.\w]{1,128}$/.test(v)
function shape(v:unknown,keys:string,exact=false){
 const list=keys.split(' ')
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!list.includes(k))||
   exact&&Object.keys(v).length!==list.length)throw Error('街道绿化参数或记录包含无效字段')
 return v as Record<string,unknown>
}
function int(v:unknown,lo:number,hi:number,def:number,label:string){
 if(v===undefined)return def
 if(typeof v!=='number'||!Number.isInteger(v)||v<lo||v>hi)throw Error(label+' 必须为 '+lo+'–'+hi+' 的整数')
 return v
}
function options(o:Record<string,unknown>,defaults?:StreetSpec,clear=2):StreetSpec{
 const p={...defaults,...o}
 const {roadId,palette='mixed',yard=true,furniture=true}=p
 if(!token(roadId)||typeof palette!=='string'||!Object.hasOwn(palettes,palette)||
   typeof furniture!=='boolean'||typeof yard!=='boolean')throw Error('请检查公共道路、树种或设施选项')
 return {roadId,seed:int(p.seed,0,2147483647,1997,'随机种子'),palette:palette as StreetSpec['palette'],
  density:int(p.density,0,100,65,'绿化密度'),spacing:int(p.spacing,7,14,9,'株距'),
  setback:int(p.setback,5,16,5,'路口退让'),minimumTrees:int(p.minimumTrees,0,512,0,'最低树数'),
  clearWidth:int(p.clearWidth,1,64,clear,'最小净宽'),furniture,yard}
}
export function streetRoad(p:Project,roadId:unknown){
 const road=p.objects.find(o=>o.id===roadId)
 if(!road||road.kind!=='road'||road.network||road.hidden||!road.sidewalk)
  throw Error('请指定有公共人行道的可见普通道路')
 return road
}
export const profileClear=(road:Road)=>road.sidewalkProfile?sidewalkProfiles[road.sidewalkProfile].clear:Math.min(2,road.sidewalk)
export function streetSpec(p:Project,raw:unknown):StreetInput{
 const o=shape(raw,streetKeys+' paving pavingOnly'),{roadId,paving,pavingOnly}=o
 const road=streetRoad(p,roadId),min=profileClear(road)
 const prior=p.streets?.find(r=>r.spec.roadId===roadId)?.spec
 const s=options(o,prior,min)
 if(s.clearWidth<min||s.clearWidth>road.sidewalk)
  throw Error('本路段最小净宽应为 '+min+'–'+road.sidewalk+' 格，需满足所选铺装预设')
 if(paving!==undefined&&(typeof paving!=='string'||!Object.hasOwn(pavingNames,paving)))throw Error('不支持此人行道铺装')
 if(pavingOnly!==undefined&&typeof pavingOnly!=='boolean'||pavingOnly&&!paving)throw Error('只换铺装时请选择人行道材料')
 return {...s,...(paving===undefined?{}:{paving}),...(pavingOnly?{pavingOnly}:{})}
}
export function streetRecord(p:Project,id:string){return p.streets?.find(r=>r.spec.roadId===id)}
export function savedStreets(p:Project){
 return p.streets?.slice(-16).map(({area,spec,links})=>({area,street:spec,objects:links.length}))
}
export function validateStreets(project:Project,box:(raw:unknown,label:string)=>Bounds){
 const records=project.streets
 if(!Array.isArray(records)||records.length>256)throw Error('街道绿化记录过多')
 const seen=new Set<string>(),owned=new Set<string>()
 for(const r of project.estates??[])for(const id of Object.values(r.ids))owned.add(id)
 for(const r of project.cityPlans??[])for(const link of r.links)owned.add(link.id)
 for(const r of records){
  shape(r,'version spec area links',true)
  const s=options(shape(r.spec,streetKeys,true))
  const a=box(r.area,'绿化范围'),w=a.maxX-a.minX+1,d=a.maxZ-a.minZ+1
  if(r.version!==1||seen.has(s.roadId)||w>1024||d>1024||w*d>393216||!Array.isArray(r.links)||r.links.length>512)
   throw Error('街道绿化归属或范围无效')
  seen.add(s.roadId)
  const keys=new Set<string>()
  for(const l of r.links){
   shape(l,'key id digest',true)
   if(!token(l.id)||seen.has(l.id)||owned.has(l.id)||typeof l.key!=='string'||!/^(tree|bush|seat|lamp|box)-[a-z0-9-]{1,56}$/.test(l.key)||
    keys.has(slotKey(l.key))||typeof l.digest!=='string'||!/^[a-f0-9]{1,8}-[a-f0-9]{1,8}$/.test(l.digest))
    throw Error('街道绿化的对象引用、槽位或指纹无效')
   seen.add(l.id);keys.add(slotKey(l.key))
  }
 }
}

export const slotKey=(key:string)=>key.replace(/^bush-/,'tree-')
