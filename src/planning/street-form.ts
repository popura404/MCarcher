import {sidewalkProfiles} from '../../engine/index.ts'
import {$} from '../api'
import type {Project,Road} from '../model'
import {palettes,pavingNames,profileClear,streetRecord,streetSpec} from '../streets/spec'
import type {StreetInput} from '../streets/types'
import {check,field,get,number,pair,select} from '../ui'

const v=(key:string)=>get('street.'+key)
const n=(key:string,title:string,value:number,lo:number,hi:number)=>field(title,number('street.'+key,value,lo,hi),true)
export function streetFields(){
 return `<div class="planGroup"><label class="planRow">${check('street.enabled',false)}城市绿化与人行道</label>
  <div id="streetSettings" hidden>
   ${field('既有普通道路',select('street.roadId','',{}),true)}
   <p id="streetHint"></p>
   ${field('人行道主铺面',select('street.paving','',{'':'沿用原铺装',...pavingNames}),true)}
   <label class="planRow">${check('street.pavingOnly',false)}只换铺装，保留全部树木和设施</label>
   ${n('clearWidth','连续净宽下限',2,1,64)}
   <div id="streetPlants">
    ${field('树种',select('street.palette','mixed',palettes),true)}
    ${pair(n('density','种植密度 %',65,0,100),n('spacing','株距',9,7,14),n('setback','路口退让',5,5,16))}
    ${pair(n('minimumTrees','最低树数',0,0,512),n('seed','随机种子',1997,0,2147483647))}
    <label class="planRow">${check('street.yard',true)}包含相连小区的院落</label>
    <label class="planRow">${check('street.furniture',true)}布置座椅、花箱与灯</label>
   </div>
   <p>按上方范围重种。保留跨界、锁定和手改的物件。换铺装需选中整条路。试算时会检查道路两侧的连续通行带。</p>
  </div></div>`
}

export function streetForm(p:Project,update:()=>void){
 const enabled=v('enabled'),list=v('roadId') as unknown as HTMLSelectElement
 const roads=p.objects.filter((o):o is Road=>o.kind==='road'&&!o.hidden&&!o.network&&o.sidewalk>0)
 for(const r of roads)list.add(new Option(r.name+' · '+r.id,r.id))
 if(!roads.length)list.add(new Option('请先建一条带人行道的普通道路',''))
 function hint(){
  const r=roads[list.selectedIndex]
  $('streetHint').textContent=r?(r.sidewalkProfile?sidewalkProfiles[r.sidewalkProfile].name:'自定义')+
   ' · 单侧宽 '+r.sidewalk+' 格 · 最低净宽 '+profileClear(r)+' 格'+(streetRecord(p,r.id)?' · 已有绿化记录':''):'需要平地道路'
  $('streetPlants').hidden=v('pavingOnly').checked
 }
 function fill(s:StreetInput){
  for(const [k,value] of Object.entries(s))v(k).value=String(value)
  v('paving').value=s.paving??''
  for(const k of ['yard','furniture','pavingOnly'] as const)v(k).checked=!!s[k]
  hint()
 }
 function defaults(){
  const road=roads[list.selectedIndex]
  if(!road){hint();return}
  const old=streetRecord(p,road.id)?.spec
  fill(streetSpec(p,{roadId:road.id,clearWidth:Math.min(road.sidewalk,Math.max(profileClear(road),old?.clearWidth??0))}))
 }
 list.onchange=defaults
 enabled.onchange=()=>{if(enabled.checked)defaults();update()}
 v('pavingOnly').onchange=hint
 return {
  get active(){return enabled.checked},
  display(){
   $('streetSettings').hidden=!enabled.checked
   $('districtOptions').hidden=enabled.checked
   if(enabled.checked)$('cityControls').hidden=true
  },
  write(s?:StreetInput){
   enabled.checked=!!s
   if(s)fill(s)
  },
  read(){
   const numeric=Object.fromEntries(['seed','density','spacing','setback','minimumTrees','clearWidth'].map(k=>[k,v(k).valueAsNumber]))
   return {roadId:list.value,palette:v('palette').value,yard:v('yard').checked,furniture:v('furniture').checked,
    ...numeric,paving:v('paving').value||undefined,pavingOnly:v('pavingOnly').checked}
  }
 }
}
