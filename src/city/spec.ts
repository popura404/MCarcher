import {GRADES,type RoadGrade} from '../../engine/road-types.ts'
import {bounds,limit,touches,type Bounds,type Project,type Terrain} from '../model'
import {biomeIndex} from '../registry'
import type {DistrictCandidate} from '../urban/types'
import {fields} from '../transport/request'
import type {CityEdit,CitySpec,XZ} from './types'
import {defaultRiver} from './land-defaults'

const options='water river minWidth maxWidth waterY depth hills bank beach trees biomes waterBiome bankBiome hillBiome boulevard street walk required source'
function integer(n:unknown,lo:number,hi:number,label:string,fallback?:number){
 if(n===undefined&&fallback!==undefined)n=fallback
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<lo||n>hi)throw Error(label+'应为 '+lo+' 至 '+hi+' 格的整数')
 return n
}
function flag(v:unknown,fallback:boolean){
 if(v===undefined)return fallback
 if(typeof v!=='boolean')throw Error('联合规划开关只接受 true 或 false')
 return v
}
function grade(v:unknown,allowed:readonly RoadGrade[]=GRADES):RoadGrade{
 const found=allowed.find(g=>g===v)
 if(!found)throw Error('道路等级须选 '+allowed.join('、'))
 return found
}
export function citySource(t:Terrain){
 const n=t.nature!
 const recipe=n.parameters.recipe as {id:string,revision:number}|undefined
 return {id:t.id,revision:n.revision,...(recipe?{recipeId:recipe.id,recipeRevision:recipe.revision}:{})}
}
function source(project:Project,area:Bounds,ref?:CitySpec['source']){
 if(ref!==undefined)fields(ref,'id revision recipeId recipeRevision','地层来源')
 const eligible=project.objects.filter((o):o is Terrain=>o.kind==='terrain'&&!o.hidden&&!!o.nature&&
  ['heightmap','strata'].includes(o.nature.operation)&&touches(bounds(o),area))
 if(ref===undefined)return eligible.length===1?citySource(eligible[0]):undefined
 const item=eligible.find(o=>o.id===ref.id)
 if(!item)throw Error('找不到选区内的可见高度图或地层图层，请重新选择')
 const actual=citySource(item)
 if(ref.revision!==actual.revision||ref.recipeId!==actual.recipeId||ref.recipeRevision!==actual.recipeRevision)
  throw Error('高度图或地层配方修订已变化，请重新勘测再试算')
 return actual
}
function controlLine(raw:unknown,a:Bounds):XZ[]{
 if(!Array.isArray(raw)||raw.length<2||raw.length>64)throw Error('河道须有 2 至 64 个控制点')
 const result=raw.map(p=>{
  fields(p,'x z','河道控制点')
  return {x:integer(p.x,a.minX,a.maxX,'河道 X'),z:integer(p.z,a.minZ,a.maxZ,'河道 Z')}
 })
 if(result[0].x!==a.minX||result.at(-1)!.x!==a.maxX)throw Error('新河须指定西侧入水与东侧出水边界')
 if(result.some((q,i)=>i&&q.x<=result[i-1].x))throw Error('请从西向东依次放置河道控制点')
 return result
}

/** The desktop, the model suggestion resolver and both MCP hosts bind all
 * references to local objects. A client never provides terrain buffers. */
export function citySpec(project:Project,area:Bounds,raw:unknown):CitySpec{
 fields(raw,options,'联合规划')
 const a=raw as Partial<CitySpec>
 const water=a.water
 if(!water||!['none','new','existing'].includes(water))throw Error('请明确选择新建河道、沿用现有河流或不安排水系')
 const fresh=water==='new'
 if(!fresh&&a.river!==undefined&&(!Array.isArray(a.river)||a.river.length))throw Error('沿用河流或关闭水系时不能指定新河控制点')
 const minWidth=integer(a.minWidth,2,96,'最窄河宽',12)
 const ids=biomeIndex(project.catalog?.biomes)
 function biome(id:unknown){
  if(typeof id!=='string'||!ids.has(id))throw Error('目标版本没有此群系 '+String(id).slice(0,80))
  return id
 }
 const ground=limit(project.ground-2,area.minY,area.maxY)
 const layer=source(project,area,a.source)
 return {
  water,river:fresh?controlLine(a.river===undefined?defaultRiver(area):a.river,area):[],
  minWidth,maxWidth:integer(a.maxWidth,minWidth,96,'最宽河宽',Math.max(minWidth,24)),
  waterY:integer(a.waterY,area.minY,area.maxY,'水位',ground),
  depth:integer(a.depth,1,32,'河深',4),bank:integer(a.bank,1,16,'岸宽',5),
  hills:integer(a.hills,0,64,'低丘高度',fresh?12:0),
  trees:integer(a.trees,0,100,'植被覆盖率',fresh?22:0),beach:flag(a.beach,fresh),
  biomes:flag(a.biomes,fresh),waterBiome:biome(a.waterBiome??'minecraft:river'),
  bankBiome:biome(a.bankBiome??'minecraft:meadow'),hillBiome:biome(a.hillBiome??'minecraft:forest'),
  boulevard:grade(a.boulevard??'L2',['L2','L3']),street:grade(a.street??'L4',['L3','L4','L5']),
  walk:flag(a.walk,true),required:flag(a.required,true),...(layer?{source:layer}:{})
 }
}

export function cityEdit(project:Project,previous:DistrictCandidate,raw:unknown){
 const {city,area}=previous.spec
 if(!city)throw Error('只有联合规划可重算地貌或分级道路')
 fields(raw,'params lockIds unlockIds grades','联合重算')
 const a=raw as CityEdit
 const items=new Map(previous.items.map(o=>[o.id,o]))
 function select(ids:unknown){
  if(ids===undefined)return []
  if(!Array.isArray(ids)||ids.length>4096||ids.some(id=>!items.has(id)))throw Error('锁定对象已失效或超出本次规划')
  return [...new Set<string>(ids)].sort()
 }
 const lockIds=select(a.lockIds),unlockIds=select(a.unlockIds)
 if(lockIds.some(id=>unlockIds.includes(id)))throw Error('不能同时锁定和解锁同一对象')
 if(a.grades!==undefined&&(!Array.isArray(a.grades)||a.grades.length>128))throw Error('一次最多重设 128 条道路等级')
 const changed=new Set<string>()
 const grades=(a.grades??[]).map(v=>{
  fields(v,'id grade','道路改级')
  if(items.get(v.id)?.kind!=='road'||changed.has(v.id))throw Error('路段无效或被重复指定')
  changed.add(v.id)
  return {id:v.id,grade:grade(v.grade)}
 })
 if(a.params!==undefined)fields(a.params,options,'联合重算参数')
 const params=structuredClone(a.params??{})
 if(params.water&&params.water!==city.water&&params.river===undefined)
  params.river=params.water==='new'?defaultRiver(area):[]
 const updated=citySpec(project,area,{...city,...params})
 return {edit:{params,grades,lockIds,unlockIds},updated}
}
