import {GRADES,type EndType,type RoadGrade,type RoadOptions} from '../../engine/road-types.ts'
import {hit,type Point,type Bounds} from '../model'
import type {StyleRef} from '../styles/types'
import type {DistrictCandidate,DistrictAccess,PlanBatch} from '../urban/types'
import {checkArea} from '../terrain/archive'
import type {Issue,NetworkGraph,ProfilePoint,RouteReport,RouteRequest} from './types'
import type {Road} from '../../engine/model.ts'

export const NETWORK_ALGORITHM='corridors-1'
export type RoadDraft={
 id:string,grade:RoadGrade,controls?:Point[],replace?:boolean,reset?:boolean,
 options?:Omit<RoadOptions,'width'|'sidewalk'>,ends?:[EndType,EndType],endLayers?:[number,number]
}
export type Demand=Point&{kind:'freight'|'home'|'park'|'village',building?:string}
export type GradeSettings={spacing?:number,style?:StyleRef}
export type Strategy='direct'|'detour'|'bridge'|'tunnel'
export type AutoNetwork={
 connections:Point[],targets?:Demand[],grades:Partial<Record<RoadGrade,GradeSettings>>,
 seed?:number,prefer?:Strategy,keepWater?:boolean,rampDirection?:'forward'|'reverse'|'both',maxSlope?:number
}
export type NetworkSpec={
 area:Bounds,noBuild?:Bounds[],keepIds?:string[],roads?:RoadDraft[],remove?:string[],auto?:AutoNetwork,routes?:RouteRequest[]
}
export type Alternative={
 strategy:Strategy,feasible:boolean,length:number,cut:number,fill:number,piers:number,
 structures:number,cost:number,reason?:string,point?:Point,chosen?:boolean
}
export type Change={
 id:string,from:string,to:string,before:number,after:number,invalidated:string[],buildings:string[],entrances:string[]
}
export type NetworkReview={
 algorithm:string,spec:NetworkSpec,roads:Road[],remove:string[],changes:Change[],graph:NetworkGraph,
 issues:Issue[],routes:RouteReport[],alternatives:Alternative[],profile:ProfilePoint[],
 cut:number,fill:number,piers:number,works:number,access?:DistrictAccess,batches:PlanBatch[],
 ready:boolean,evidence:DistrictCandidate['evidence'],stamp:string
}
export function fields(value:unknown,list:string,name:string){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error(name+'须为对象')
 const allowed=list.split(' ')
 for(const k of Object.keys(value))if(!allowed.includes(k))throw Error(name+'包含未知字段 '+k.slice(0,64))
}
export function list(value:unknown,max:number,name:string,min=0){
 if(!Array.isArray(value)||value.length>max||value.length<min)throw Error(name+'须为 '+min+' 至 '+max+' 项')
}
export function identifier(id:unknown){
 if(typeof id!=='string'||!/^[-.\w]{1,96}$/.test(id)||Object.hasOwn(Object.prototype,id))throw Error('编号须使用 1–96 个字母、数字、点、横线或下划线')
}
export function flag(v:unknown){
 if(v!==undefined&&typeof v!=='boolean')throw Error('开关须用 true 或 false')
}
export function inArea(p:Point,a:Bounds,extra=''){
 fields(p,'x y z'+extra,'坐标')
 if(![p.x,p.y,p.z].every(Number.isSafeInteger)||!hit(a,p.x,p.z)||p.y<a.minY||p.y>a.maxY)throw Error('道路坐标须为选区内的整数方块')
}
const strategies:Strategy[]=['direct','detour','bridge','tunnel']
function checkAuto(a:AutoNetwork,area:Bounds){
 fields(a,'connections targets grades seed prefer keepWater rampDirection maxSlope','自动路网')
 list(a.connections,8,'外部接点',2)
 for(const p of a.connections)inArea(p,area)
 if(new Set(a.connections.map(p=>p.x+','+p.z)).size!==a.connections.length)throw Error('外部接点重复')
 if(a.targets!==undefined)list(a.targets,128,'服务目标')
 for(const p of a.targets??[]){
  inArea(p,area,' kind building')
  if(!['freight','home','park','village'].includes(p.kind))throw Error('服务目标类型无效')
  if(p.building!==undefined)identifier(p.building)
 }
 if(a.seed!==undefined&&(!Number.isSafeInteger(a.seed)||Math.abs(a.seed)>2147483647))throw Error('种子须为 32 位整数')
 if(a.prefer!==undefined&&!strategies.includes(a.prefer))throw Error('路线偏好无效')
 if(a.rampDirection!==undefined&&!['both','forward','reverse'].includes(a.rampDirection))throw Error('匝道方向无效')
 if(a.maxSlope!==undefined&&!(Number.isFinite(a.maxSlope)&&a.maxSlope>=1/256&&a.maxSlope<=1))throw Error('最大坡度须为 1/256 至 1 的比值')
 flag(a.keepWater)
 fields(a.grades,GRADES.join(' '),'启用等级')
 if(!Object.keys(a.grades).length)throw Error('请启用至少一个道路等级')
 for(const value of Object.values(a.grades)){
  fields(value,'spacing style','等级参数')
  const d=value.spacing
  if(d!==undefined&&(!Number.isSafeInteger(d)||d<0||d>1024))throw Error('道路间距须为 0–1024 格')
 }
}
export function request(input:NetworkSpec){
 fields(input,'area noBuild keepIds roads remove auto routes','路网试算')
 const {area,roads=[],remove=[],routes=[],auto,noBuild=[],keepIds=[]}=input
 list(noBuild,64,'禁建范围')
 for(const b of noBuild)checkArea(b)
 list(keepIds,4096,'保留对象')
 for(const id of keepIds)identifier(id)
 checkArea(area)
 list(roads,128,'道路'); list(remove,128,'删除列表'); list(routes,256,'路线')
 const seen=new Set<string>()
 for(const id of remove){identifier(id);if(seen.has(id))throw Error('删除编号重复');seen.add(id)}
 for(const r of roads){
  fields(r,'id grade controls replace reset options ends endLayers','分级道路')
  identifier(r.id)
  if(seen.has(r.id))throw Error('同一条路不可重复编辑或删除')
  seen.add(r.id)
  if(!GRADES.includes(r.grade))throw Error('道路等级须为 L1 至 L7')
  flag(r.replace);flag(r.reset)
  if(!r.replace||r.controls!==undefined)list(r.controls,512,'道路控制点',2)
  for(const p of r.controls??[])inArea(p,area)
  if(r.options!==undefined)fields(r.options,'name material sidewalkMaterial markingMaterial lampMaterial poleMaterial plinthMaterial markings lamps lampSpacing clearance foundation shape radius layer direction ports crossings turns section spans minRadius maxSlope vehicles pedestrians freight connector style','道路选项')
  if(r.ends!==undefined)list(r.ends,2,'端点类型',2)
  if(r.endLayers!==undefined)list(r.endLayers,2,'端点层号',2)
 }
 const ids=new Set<string>()
 for(const r of routes){
  fields(r,'id mode from to fromRoad toRoad building required','路线检查')
  identifier(r.id)
  if(ids.has(r.id))throw Error('路线编号重复')
  ids.add(r.id)
  if(!['vehicle','walk','freight'].includes(r.mode))throw Error('通行方式无效')
  inArea(r.from,area);inArea(r.to,area)
  for(const k of [r.fromRoad,r.toRoad,r.building])if(k!==undefined)identifier(k)
  flag(r.required)
 }
 if(auto!==undefined)checkAuto(auto,area)
 return structuredClone(input)
}
