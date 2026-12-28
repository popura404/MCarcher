import {GRADES} from '../../engine/road-types.ts'
import {groupItems} from '../assembly'
import {checkRange,cleanName} from '../design-limits'
import {bounds,touches,type Item,type Project} from '../model'
import {box} from '../urban/spec'
import type {StylePreset,StyleRequest,StylePreview} from './types'

function list(value:unknown){
 if(!Array.isArray(value)||value.length>4096||value.some(id=>typeof id!=='string'||!/^[-.\w]{1,128}$/.test(id)))
  throw Error('排除对象须为工程编号列表，最多 4096 项')
 return [...new Set<string>(value)]
}

export function styleTargets(project:Project,request:StyleRequest,preset:StylePreset){
 const {target}=request
 if(!target||typeof target!=='object'||Object.keys(target).length!==1||!('id' in target||'area' in target))throw Error('请选择一个对象或一个选区')
 const area='area' in target?box(target.area,'风格选区'):undefined
 const grade=request.grade
 if(grade!==undefined&&(!area||grade!=='old'&&!GRADES.includes(grade)))throw Error('按道路等级套用时须提供选区和有效等级')
 const excluded=new Set(request.excludeIds===undefined?[]:list(request.excludeIds))
 const skipped:StylePreview['skipped']=[]
 const eligible:Item[]=[]
 const skip=(o:Item,reason:string)=>skipped.push({id:o.id,name:cleanName(o.name),reason})
 const selected=area?project.objects.filter(o=>touches(bounds(o),area)&&
   (!grade||o.kind==='road'&&(o.network?.grade??'old')===grade)):
  project.objects.filter(o=>'id' in target&&o.id===target.id)
 if(!area&&!selected.length)throw Error('风格目标不存在，请重新选择对象')
 if(selected.length>4096)throw Error('本次选区涉及超过 4096 个对象，请缩小范围后重试')
 for(const o of selected){
  if(excluded.has(o.id)){skip(o,'本次已排除');continue}
  if(o.hidden){skip(o,'对象已隐藏');continue}
  if(o.locked){skip(o,'对象已锁定');continue}
  if(o.kind==='prefab'){skip(o,o.binding?'联动附件由主体管理，保留固定配色':'投影保留原始配色');continue}
  if(o.kind==='terrain'){skip(o,'地形不适用建筑或道路风格');continue}
  const kind=o.kind==='road'?'road':o.style
  if(!preset.appliesTo.includes(kind)){skip(o,'风格不适用于此类型');continue}
  const members=groupItems(project.objects,o)
  if(members.some(v=>v.hidden||v.locked||excluded.has(v.id))){skip(o,'联动组中有隐藏、锁定或已排除的对象');continue}
  // A boundary crossing can cover another neighborhood. Never style only
  // half a road, a single storey, or one attachment of a linked building.
  try{
   for(const v of members)checkRange(v,project,area)
  }catch(e){
   const message=e instanceof Error?e.message:''
   if(!/保护区|超出选区/.test(message))throw e
   skip(o,message.includes('保护区')?message:'选区未完整覆盖对象或其联动组')
   continue
  }
  eligible.push(o)
 }
 return {eligible,skipped,area}
}
