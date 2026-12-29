import {$} from '../api'
import {bounds,type Bounds,type Project} from '../model'
import {eraNames,eraDefaults,suggestBoundary,type EstateEra} from '../estate/spec'
import {listGenerators,type EstateDefaults} from '../../world/packs.cjs'
import type {DistrictSpec} from '../urban/types'
import {check,field,get,number,pair,select} from '../ui'

const n=(k:string,name:string,value:number,min?:number,max?:number)=>field(name,number('estate.'+k,value,min,max),true)
const v=(k:string)=>get('estate.'+k)
const read=(k:string)=>v(k).valueAsNumber
export const wallNames={brick:'实心砖墙',rail:'半墙栏杆',hedge:'绿篱',openHedge:'开放式矮绿篱'}
export const surfaceNames={plain:'素色铺装',brick:'红砖',stone:'石砖'}

export function estateFields(){
 return '<div class="planGroup"><label class="planRow">'+check('estate.enabled',false)+'普通住宅小区</label>'+
  '<div id="estateSettings" hidden>'+
  '<p>适用于空白平地。施工范围需包含院墙和院外接驳，外部人行道保留原样。</p>'+
  field('公共道路',select('estate.road','',{}),true)+
  field('建筑包',select('estate.pack','',{'':'使用内置参数'}),true)+
  '<small id="estateSource"></small>'+
  field('年代与风格',select('estate.era','',{'':'原版住宅',...eraNames}),true)+
  pair(field('主门方向',select('estate.side','south',{south:'南侧',north:'北侧',east:'东侧',west:'西侧'}),true),
   field('排列',select('estate.layout','rows',{rows:'行列',staggered:'错列'}),true))+
  pair(n('count','住宅栋数',6,1,32),n('floors','每栋层数',6,1,48),n('plinthHeight','台基高',2,0,4))+
  pair(n('width','面宽',17,11,31),n('depth','进深',17,11,31),n('crowding','拥挤度',45,0,100))+
  pair(n('minGap','最小净距',1,1,32),n('greenReservePercent','预留空地 %',15,0,100))+
  '<div class="planRow"><b>院界坐标</b><button type="button" id="estateFit">按范围重填</button></div>'+
  pair(n('minX','最小 X',0),n('maxX','最大 X',0))+pair(n('minZ','最小 Z',0),n('maxZ','最大 Z',0))+
  pair(n('offset','主门偏移',48,0,1023),n('gateWidth','门净宽',7,3,15),n('height','墙高',3,2,12))+
  pair(n('thickness','墙厚',1,1,3),n('postEvery','墙柱间隔',6,3,12))+
  pair(field('围墙',select('estate.style','brick',wallNames),true),field('院路铺装',select('estate.surface','plain',surfaceNames),true))+
  pair(field('主路宽',select('estate.mainWidth','3',{3:'3 格',5:'5 格',7:'7 格'}),true),n('branchWidth','支路宽',3,2,5))+
  field('其他门偏移（最多 3 个，以逗号分隔）','<input data-field="estate.more" placeholder="例如 18, 76" type="text">',true)+
  '<details id="estateGateRoads"><summary>逐门指定方向与道路</summary><p>按偏移列表顺序设置，留空沿用主门。请将各门接驳都纳入范围。</p>'+
  [1,2,3].map(i=>pair(field('侧门 '+i,select('estate.side'+i,'',{'':'同主门',south:'南',north:'北',east:'东',west:'西'}),true),
   field('接入道路',select('estate.road'+i,'',{'':'同主门'}),true))).join('')+'</details>'+
  '<p>偏移从院界最小 X 或最小 Z 起算，门宽为奇数。移门请在试算通过后选择「局部重算」。</p>'+
  n('seed','随机种子',1997,0,2147483647)+'</div></div>'
}

export function estateForm(p:Project,area:()=>Bounds,toggle:(active:boolean)=>void,invalidate:()=>void){
 const enabled=v('enabled'),road=v('road') as unknown as HTMLSelectElement
 const roads=p.objects.filter(o=>o.kind==='road'&&!o.network&&!o.hidden&&o.sidewalk)
 if(!roads.length)road.add(new Option('请先创建带人行道的普通道路',''))
 for(const r of roads)for(const k of ['road','road1','road2','road3'])
  (v(k) as unknown as HTMLSelectElement).add(new Option(r.name+' · '+r.id,r.id))
 let base:DistrictSpec['estate']
 const packs=listGenerators(),picker=v('pack') as unknown as HTMLSelectElement
 for(const g of packs)picker.add(new Option(g.ref+' · '+g.packVersion,g.ref))
 function source(){
  const g=packs.find(g=>g.ref===picker.value)
  $('estateSource').textContent=g?'包版本 '+g.packVersion+' · '+g.digest.slice(0,12)+'…':
   packs.length?'选择建筑包可载入预设，再调整下方参数。':'可在「扩展包」导入住宅小区生成器。'
  return g
 }
 source()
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
 function preset(loadPack:boolean){
  let d=source()?.defaults
  if(loadPack)v('era').value=d?.era??''
  else if(!v('era').value&&d?.era){
   // An omitted era would silently reapply this pack's era at solve time.
   picker.value=''
   d=source()?.defaults
  }
  const era=v('era').value as EstateEra
  const style=era?eraDefaults[era]:undefined,pack=d?.estate
  put({layout:'rows',crowding:45,minGap:1,greenReservePercent:15,
   width:17,depth:17,floors:6,plinthHeight:2,height:3,postEvery:6,thickness:1,style:'brick',
   mainWidth:3,branchWidth:3,surface:'plain',
   ...flatten(style),...flatten(pack),...(loadPack?{count:d?.counts?.residential??6}:{})})
  if(pack?.walk?.branchWidth===undefined)limitBranch()
  invalidate()
 }
 function limitBranch(){
  const width=Number(v('mainWidth').value)
  if(read('branchWidth')>width)put({branchWidth:width})
 }
 function flatten(params?:EstateDefaults['estate']|typeof eraDefaults[EstateEra]){
  const {building,wall,walk,...rest}=params??{}
  return {...rest,...building,...wall,...walk}
 }
 picker.onchange=()=>preset(true)
 v('era').onchange=()=>preset(false)
 v('mainWidth').onchange=limitBranch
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
   const pack=source(),era=v('era').value,style=v('style').value
   if(positions.length>3)throw Error('最多再设 3 扇侧门')
   const surface=v('surface').value,mainWidth=Number(v('mainWidth').value),branchWidth=read('branchWidth')
   return {counts:{residential:read('count')},seed:read('seed'),estate:{
    ...(pack?{generator:{ref:pack.ref,version:pack.packVersion,digest:pack.digest}}:{}),
    ...(era?{era}:{}),...(base?.facades?{facades:base.facades}:{}),
    ...(base?.plinths?{plinths:base.plinths}:{}),
    ...(era||pack||base?.walk||mainWidth!==3||branchWidth!==3||surface!=='plain'?{walk:{mainWidth,branchWidth,surface}}:{}),
    version:1,key:base?.key,boundary:{minX:read('minX'),maxX:read('maxX'),minZ:read('minZ'),maxZ:read('maxZ')},
    layout:v('layout').value,crowding:read('crowding'),minGap:read('minGap'),greenReservePercent:read('greenReservePercent'),
    wall:{height:read('height'),postEvery:read('postEvery'),thickness:read('thickness'),
     ...(era||pack||base?.wall.style||style!=='brick'?{style}:{})},
    building:{width:read('width'),depth:read('depth'),floors:read('floors'),plinthHeight:read('plinthHeight')},
    gates:[read('offset'),...positions].map((offset,i)=>({side:i?v('side'+i).value||side:side,key:base?.gates[i]?.key,offset,
     required:base?.gates[i]?.required,width:i&&base?.gates[i]?base.gates[i].width:read('gateWidth'),
     targetRoadIds:[i?v('road'+i).value||road.value:road.value]}))}}
  },
  write(spec:DistrictSpec){
   base=spec.estate
   enabled.checked=!!base
   display()
   if(!base)return
   const gate=base.gates[0]
   for(const i of [1,2,3]){
    const g=base.gates[i]
    v('side'+i).value=g&&g.side!==gate.side?g.side:''
    v('road'+i).value=g&&g.targetRoadIds[0]!==gate.targetRoadIds[0]?g.targetRoadIds[0]:''
   }
   $<HTMLDetailsElement>('estateGateRoads').open=base.gates.some(g=>g.side!==gate.side||g.targetRoadIds[0]!==gate.targetRoadIds[0])
   picker.value=base.generator?.ref??''
   source()
   put({era:base.era??'',style:base.wall.style??'brick',mainWidth:3,branchWidth:3,surface:'plain',...base.walk})
   put({...base.boundary,...base.building,...base.wall,side:gate.side,road:gate.targetRoadIds[0],offset:gate.offset,
    more:base.gates.slice(1).map(g=>g.offset).join(', '),
    gateWidth:gate.width,layout:base.layout,crowding:base.crowding,minGap:base.minGap??1,height:base.wall.height,
    count:spec.counts.residential,seed:spec.seed,greenReservePercent:base.greenReservePercent})
  }
 }
}
