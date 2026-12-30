import type {Project} from '../model'
import type {FillSpec} from './types'

function count(value:unknown,lo:number,hi:number,fallback:number,label:string){
 if(value===undefined)return fallback
 if(typeof value!=='number'||!Number.isInteger(value)||value<lo||value>hi)
  throw Error(label+'须为 '+lo+'–'+hi+' 的整数')
 return value
}
export function fillRoad(p:Project,id:string){
 const o=p.objects.find(o=>o.id===id)
 if(o?.kind!=='road'||o.hidden||o.network||!o.sidewalk||o.points.some(q=>q.y!==p.ground))
  throw Error('自动填充需要一条与工程地面同高、有公共人行道的可见普通道路')
 return o
}
export function fillSettings(raw:unknown):FillSpec{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>
  !['roadId','additionalRoadIds','era','maxEstates','homesPerEstate','maxFrontages','planting','maxParks','maxParking','maxActivity'].includes(k)))throw Error('自动填充参数含无效字段')
 const {roadId,additionalRoadIds:more,era,maxEstates,homesPerEstate,maxFrontages,planting,maxParks,maxParking,maxActivity}=raw as Record<string,unknown>
 if(planting!==undefined&&typeof planting!=='boolean')throw Error('请明确是否布置院内绿化')
 if(typeof roadId!=='string'||!/^[-.\w]{1,128}$/.test(roadId))throw Error('请指定自动填充的公共道路编号')
 if(era!=='factory'&&era!=='nineties'&&era!=='garden'&&era!=='tower'&&era!=='renewal')throw Error('请选择自动填充的城市年代')
 if(more!==undefined){
  if(!Array.isArray(more)||more.length>7||more.length<1||new Set([roadId,...more]).size!==more.length+1)
   throw Error('额外道路须为 1–7 条，不能重复')
  for(const id of more){
   if(typeof id!=='string'||!/^[-.\w]{1,128}$/.test(id))throw Error('额外道路编号无效')
  }
 }
 return {roadId,...(more?{additionalRoadIds:[...more]}:{}),era,maxEstates:count(maxEstates,0,4,2,'小区上限'),
  homesPerEstate:count(homesPerEstate,2,12,4,'每院栋数'),maxFrontages:count(maxFrontages,0,12,4,'沿街楼栋上限'),
  ...(maxParks===undefined?{}:{maxParks:count(maxParks,0,4,1,'公园上限')}),
  ...(maxParking===undefined?{}:{maxParking:count(maxParking,0,4,1,'停车场上限')}),
  ...(maxActivity===undefined?{}:{maxActivity:count(maxActivity,0,4,1,'活动场上限')}),
  ...(planting?{planting}:{})}
}
export function fillSpec(p:Project,raw:unknown){
 const fill=fillSettings(raw)
 for(const id of [fill.roadId,...fill.additionalRoadIds??[]])fillRoad(p,id)
 return fill
}
