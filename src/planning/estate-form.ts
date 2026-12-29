import {$} from '../api'
import {bounds,type Bounds,type Project} from '../model'
import {suggestBoundary} from '../estate/spec'
import type {DistrictSpec} from '../urban/types'
import {check,field,get,number,pair,select} from '../ui'

const n=(k:string,name:string,value:number,min?:number,max?:number)=>field(name,number('estate.'+k,value,min,max),true)
const v=(k:string)=>get('estate.'+k)
const read=(k:string)=>v(k).valueAsNumber

export function estateFields(){
 return '<div class="planGroup"><label class="planRow">'+check('estate.enabled',false)+'普通住宅小区</label>'+
  '<div id="estateSettings" hidden>'+
  '<p>适用于空白平地。施工范围需包含院墙和院外接驳，外部人行道保留原样。</p>'+
  field('公共道路',select('estate.road','',{}),true)+
  pair(field('主门方向',select('estate.side','south',{south:'南侧',north:'北侧',east:'东侧',west:'西侧'}),true),
   field('排列',select('estate.layout','rows',{rows:'行列',staggered:'错列'}),true))+
  pair(n('count','住宅栋数',6,1,32),n('floors','每栋层数',6,1,48),n('plinthHeight','台基高',2,0,4))+
  pair(n('width','面宽',17,11,31),n('depth','进深',17,11,31),n('crowding','拥挤度',45,0,100))+
  pair(n('minGap','最小净距',1,1,32),n('greenReservePercent','预留空地 %',15,0,100))+
  '<div class="planRow"><b>院界坐标</b><button type="button" id="estateFit">按范围重填</button></div>'+
  pair(n('minX','最小 X',0),n('maxX','最大 X',0))+pair(n('minZ','最小 Z',0),n('maxZ','最大 Z',0))+
  pair(n('offset','主门偏移',48,0,1023),n('gateWidth','门净宽',7,3,15),n('height','墙高',3,2,12))+
  pair(n('thickness','墙厚',1,1,3),n('postEvery','墙柱间隔',6,3,12))+
  field('同侧其他门偏移（最多 3 个，以逗号分隔）','<input data-field="estate.more" placeholder="例如 18, 76" type="text">',true)+
  '<p>偏移从院界最小 X 或最小 Z 起算，门宽为奇数。移门请在试算通过后选择「局部重算」。</p>'+
  n('seed','随机种子',1997,0,2147483647)+'</div></div>'
}

export function estateForm(p:Project,area:()=>Bounds,toggle:(active:boolean)=>void,invalidate:()=>void){
 const enabled=v('enabled'),road=v('road') as unknown as HTMLSelectElement
 const roads=p.objects.filter(o=>o.kind==='road'&&!o.network&&!o.hidden&&o.sidewalk)
 if(!roads.length)road.add(new Option('请先创建带人行道的普通道路',''))
 for(const r of roads)road.add(new Option(r.name+' · '+r.id,r.id))
 let base:DistrictSpec['estate']
 function display(){
  $('estateSettings').hidden=!enabled.checked
  $('ordinarySettings').hidden=enabled.checked
  $('cityControls').hidden=enabled.checked
  toggle(enabled.checked)
 }
 function put(values:Record<string,string|number>){
  for(const [k,value] of Object.entries(values))v(k).value=String(value)
 }
 function fit(){
  const side=v('side').value,street=roads.find(o=>o.id===road.value)
  const b=suggestBoundary(area(),side,street&&bounds(street))
  put({...b,offset:Math.floor(((side==='north'||side==='south'?b.maxX-b.minX:b.maxZ-b.minZ)+1)/2)})
  invalidate()
 }
 enabled.onchange=()=>{display();if(enabled.checked&&!base)fit()}
 v('side').onchange=fit
 $('estateFit').onclick=fit
 return {
  get active(){return enabled.checked},
  display,
  read(){
   const side=v('side').value
   const extra=v('more').value.trim()
   const positions=extra?extra.split(/[,，]/).map(t=>{
    if(!/^\d+$/.test(t.trim()))throw Error('其他院门请填写整数偏移，以逗号分隔')
    return Number(t)
   }):[]
   return {counts:{residential:read('count')},seed:read('seed'),estate:{
    version:1,key:base?.key,boundary:{minX:read('minX'),maxX:read('maxX'),minZ:read('minZ'),maxZ:read('maxZ')},
    layout:v('layout').value,crowding:read('crowding'),minGap:read('minGap'),greenReservePercent:read('greenReservePercent'),
    wall:{height:read('height'),postEvery:read('postEvery'),thickness:read('thickness')},
    building:{width:read('width'),depth:read('depth'),floors:read('floors'),plinthHeight:read('plinthHeight')},
    gates:[read('offset'),...positions].map((offset,i)=>({side,key:base?.gates[i]?.key,offset,
     required:base?.gates[i]?.required,width:i&&base?.gates[i]?base.gates[i].width:read('gateWidth'),targetRoadIds:[road.value]}))}}
  },
  write(spec:DistrictSpec){
   base=spec.estate
   enabled.checked=!!base
   display()
   if(!base)return
   const gate=base.gates[0]
   put({...base.boundary,...base.building,...base.wall,side:gate.side,road:gate.targetRoadIds[0],offset:gate.offset,
    more:base.gates.slice(1).map(g=>g.offset).join(', '),
    gateWidth:gate.width,layout:base.layout,crowding:base.crowding,minGap:base.minGap??1,height:base.wall.height,
    count:spec.counts.residential,seed:spec.seed,greenReservePercent:base.greenReservePercent})
  }
 }
}
