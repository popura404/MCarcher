import {escapeHtml as esc} from '../api'
import {facades,finishes} from '../architecture'
import type {Item} from '../model'
import type {BuildingPalette,RoadPalette,StyleDraft,StyleKind,StyleMaterialIssue,StylePreset,StyleRef} from '../styles/types'
import {badge,icon,materials} from '../ui'

export const kinds:Record<StyleKind,string>={warehouse:'仓库',residential:'住宅',shop:'商铺',road:'道路'}
export const buildingFields:Record<keyof BuildingPalette,string>={
 wall:'外墙',glass:'玻璃',roof:'屋顶',trim:'饰条',facade:'立面形式',finish:'室内配色',floor:'地板',partition:'隔墙'
}
export const roadFields:Record<keyof RoadPalette,string>={
 material:'车道',sidewalkMaterial:'人行道',markingMaterial:'道路标线',
 lampMaterial:'灯头',poleMaterial:'灯杆',plinthMaterial:'灯座'
}
export const alternatives=(field:string):Record<string,string>|undefined=>field==='facade'?facades:field==='finish'?finishes:undefined
export const reference=({id,revision}:StylePreset):StyleRef=>({id,revision})
export const styleKind=(o:Item)=>o.kind==='building'?kinds[o.style]:o.kind==='road'?'道路':o.kind==='terrain'?'地形':o.binding?'联动构件':'投影'
export const kindIcon=(o:Item)=>o.kind==='building'?'Building2':o.kind==='road'?'Route':o.kind==='terrain'?'Mountain':'Boxes'
export function materialName(state:string){
 const id=state.split('[')[0]
 return materials[id]??id.split(':').at(-1)??id
}
function showValue(k:string,value:string|undefined){
 if(!value)return '<span class="styleDefault">默认</span>'
 const options=alternatives(k)
 const text=options?options[value]:materialName(value)
 return '<span class="styleValue" title="'+esc(value)+'">'+(options?'':badge(value))+'<span>'+esc(text)+'</span></span>'
}
export function paletteStrip(p:StyleDraft){
 const values=Object.entries({...p.building,...p.road}).filter(([k,v])=>!alternatives(k)&&!!v).map(([,v])=>v)
 return '<span class="styleStrip">'+values.slice(0,7).map(badge).join('')+'</span>'
}
export function paletteView(p:StylePreset,issues:StyleMaterialIssue[]){
 const group=(name:string,symbol:string,entries:BuildingPalette|RoadPalette,keys:Record<string,string>)=>{
  const values=new Map(Object.entries(entries))
  const list=Object.entries(keys).map(([k,label])=>{
   const v=values.get(k)
   if(!v)return ''
   const issue=issues.find(i=>i.state===v)
   return '<div class="styleParam'+(issue?' warn':'')+'"><span>'+label+'</span><div>'+
    showValue(k,v)+(alternatives(k)?'':'<small title="'+esc(v)+'">'+esc(v)+'</small>')+'</div>'+
    (issue?'<span title="'+esc(issue.message)+'">'+icon('CircleHelp')+'</span>':'')+'</div>'
  }).join('')
  return '<section class="styleParams"><h3>'+icon(symbol)+name+'</h3>'+list+'</section>'
 }
 return '<p class="styleTypes">适用　'+p.appliesTo.map(k=>esc(kinds[k])).join('　')+'</p>'+
  (p.building?group('建筑外观与室内','Building2',p.building,buildingFields):'')+
  (p.road?group('路面与照明','Route',p.road,roadFields):'')+
  '<p>未列出的参数沿用原设计。楼层覆盖、手工陈设和联动构件保持原样。</p>'
}
export function materialWarnings(issues:StyleMaterialIssue[]){
 return issues.map(i=>'<div class="styleWarning">'+icon('CircleHelp')+'<span>'+esc(i.message)+'</span></div>').join('')
}
export function difference(before:Item,after:Item){
 if(before.kind!=='road'&&before.kind!=='building')return ''
 const fields=before.kind==='road'?roadFields:buildingFields
 const old=new Map<string,unknown>(Object.entries(before)),next=new Map<string,unknown>(Object.entries(after))
 return Object.entries(fields).map(([key,name])=>{
  const a=old.get(key),b=next.get(key)
  if(a===b)return ''
  return '<div class="styleDiff" data-diff="'+key+'"><span>'+name+'</span>'+
   showValue(key,typeof a==='string'?a:undefined)+icon('MoveRight')+showValue(key,typeof b==='string'?b:undefined)+'</div>'
 }).join('')
}
