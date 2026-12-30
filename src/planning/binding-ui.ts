import type {Project} from '../model'
import {check,dialog,field,get,select} from '../ui'
import {$} from '../api'
import {changeStreetBinding} from '../streets/dependencies'
import {streetRepair} from '../streets/spec'

export function streetBindings(p:Project,selected:string,apply:(next:Project,label:string)=>void){
 const records=p.streets??[]
 if(!records.length)throw Error('当前工程没有街道绿化记录')
 const roads=p.objects.filter(o=>o.kind==='road'&&!o.hidden&&!o.network&&o.sidewalk)
 const used=new Set(records.map(r=>r.spec.roadId))
 const initial=records.find(r=>r.spec.roadId===selected||r.links.some(l=>l.id===selected))??
  records.find(r=>streetRepair(p,r.spec))??records[0]
 const source=Object.fromEntries(records.map(r=>[r.spec.roadId,(streetRepair(p,r.spec)?'待修复 · ':'')+r.spec.roadId+' · '+r.links.length+' 件']))
 const targets=Object.fromEntries(roads.filter(o=>!used.has(o.id)).map(o=>[o.id,o.name+' · '+o.id]))
 dialog('街道绿化关联',field('原道路',select('boundRoad',initial.spec.roadId,source))+
  '<p id="bindingInfo"></p>'+field('处理方式',select('newRoad','',{'':'解除关联，保留为独立物件',...targets}))+
  '<p>改绑会复核新道路的净宽、位置与树木。两种操作都不移动或删除现有物件，可整体撤销。</p>'+
  '<label>'+check('agreeBinding',false)+'确认更改所选记录</label>','确认更改',()=>{
   if(!get('agreeBinding').checked)throw Error('请核对原道路和处理方式，再确认更改。')
   const target=get('newRoad').value
   apply(changeStreetBinding(p,get('boundRoad').value,target||undefined),target?'改绑街道绿化':'解除街道绿化关联')
  })
 function display(){
  const r=records.find(r=>r.spec.roadId===get('boundRoad').value)!
  $('bindingInfo').textContent='原要求净宽 '+r.spec.clearWidth+' 格，最低 '+r.spec.minimumTrees+' 棵。'+
   '范围 X '+r.area.minX+' 至 '+r.area.maxX+'，Z '+r.area.minZ+' 至 '+r.area.maxZ+'。'+(streetRepair(p,r.spec)??'')
  get('agreeBinding').checked=false
 }
 get('boundRoad').onchange=display
 get('newRoad').onchange=display
 display()
}
