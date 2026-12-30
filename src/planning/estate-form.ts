import {$} from '../api'
import {bounds,type Bounds,type Project} from '../model'
import {eraNames,eraDefaults,suggestBoundary,type EstateEra} from '../estate/spec'
import {listGenerators,type EstateDefaults} from '../../world/packs.cjs'
import type {DistrictSpec} from '../urban/types'
import {check,field,get,number,pair,select} from '../ui'

const n=(k:string,name:string,value:number,min?:number,max?:number)=>field(name,number('estate.'+k,value,min,max),true)
const v=(k:string)=>get('estate.'+k)
const read=(k:string)=>v(k).valueAsNumber
const gateUses={pedestrian:'步行门',mixed:'混合门',vehicle:'车行门'}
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
  field('切换年代时',select('estate.eraMode','reset',{reset:'采用新年代默认值',keep:'保留当前手填值',keepWall:'保留围墙，其余按年代'}),true)+
  '<div class="planRow"><button type="button" id="resetEra">恢复该年代默认值</button></div><small id="eraChanges" aria-live="polite"></small>'+
  pair(field('主门方向',select('estate.side','south',{south:'南侧',north:'北侧',east:'东侧',west:'西侧',auto:'自动择边'}),true),
   field('排列',select('estate.layout','rows',{rows:'行列',staggered:'错列'}),true))+
  pair(n('count','住宅栋数',6,1,32),n('floors','每栋层数',6,1,48),n('plinthHeight','台基高',2,0,4))+
  '<div class="planRow"><span id="estateTotals" aria-live="polite"></span></div>'+
  pair(n('width','面宽',17,11,31),n('depth','进深',17,11,31),n('crowding','拥挤度',45,0,100))+
  pair(n('minGap','最小净距',1,1,32),n('greenReservePercent','预留空地 %',15,0,100))+
  '<label class="planRow">'+check('estate.search',false)+'按锚点试选院界</label>'+
  '<div id="estateAnchor" hidden>'+pair(n('anchorX','锚点 X',0),n('anchorZ','锚点 Z',0))+
  '<small>仅用于新建。在施工范围内尝试多种包含锚点的院界。试算后请核对实际院界和门位。</small></div>'+
  '<div id="estateBounds"><div class="planRow"><b>院界坐标</b><button type="button" id="drawEstate">框选院界</button><button type="button" id="estateFit">按范围重填</button></div>'+
  '<small id="estateDrawing">可在俯视图点选普通道路，或框选矩形院界。</small>'+
  pair(n('minX','最小 X',0),n('maxX','最大 X',0))+pair(n('minZ','最小 Z',0),n('maxZ','最大 Z',0))+'</div>'+
  pair(field('主门用途',select('estate.use0','pedestrian',gateUses),true),
   '<label class="planRow">'+check('estate.autoGate',false)+'自动选位</label>')+
  pair(n('offset','主门偏移',48,0,1023),n('gateWidth','门净宽',7,3,15),n('height','墙高',3,2,12))+
  '<small id="autoGateHint" hidden>在可接路的门位中避开障碍。选择自动择边后将搜索四侧，试算后查看实际方向和偏移。</small>'+
  '<details id="estateAdvanced" open><summary>高级设置 · 围墙、铺装和侧门</summary>'+
  pair(n('thickness','墙厚',1,1,3),n('postEvery','墙柱间隔',6,3,12))+
  pair(field('围墙',select('estate.style','brick',wallNames),true),field('院路铺装',select('estate.surface','plain',surfaceNames),true))+
  '<label class="planRow">'+check('estate.plaques',false)+'彩色门牌（按门序红、蓝、黄、绿）</label>'+
  pair(field('主路宽',select('estate.mainWidth','3',{3:'3 格',5:'5 格',7:'7 格'}),true),n('branchWidth','支路宽',3,2,5))+
  field('其他门偏移（最多 3 个，以逗号分隔）','<input data-field="estate.more" placeholder="例如 18, 76" type="text">',true)+
  '<details id="estateGateRoads"><summary>逐门指定方向与道路</summary><p>按偏移列表顺序设置，留空沿用主门。请将各门接驳都纳入范围。</p>'+
  [1,2,3].map(i=>pair(field('侧门 '+i,select('estate.side'+i,'',{'':'同主门',south:'南',north:'北',east:'东',west:'西'}),true),
   field('用途',select('estate.use'+i,'pedestrian',gateUses),true),
   field('接入道路',select('estate.road'+i,'',{'':'同主门'}),true))).join('')+'</details>'+
  '<p>偏移从院界最小 X 或最小 Z 起算，门宽为奇数。移门请在试算通过后选择「局部重算」。</p>'+
  n('seed','随机种子',1997,0,2147483647)+'</details></div></div>'
}

export function estateForm(p:Project,area:()=>Bounds,toggle:(active:boolean)=>void,invalidate:()=>void){
 const enabled=v('enabled'),road=v('road') as unknown as HTMLSelectElement
 const roads=p.objects.filter(o=>o.kind==='road'&&!o.network&&!o.hidden&&o.sidewalk)
 if(!roads.length)road.add(new Option('请先创建带人行道的普通道路',''))
 for(const r of roads)for(const k of ['road','road1','road2','road3'])
  (v(k) as unknown as HTMLSelectElement).add(new Option(r.name+' · '+r.id,r.id))
 let base:DistrictSpec['estate']
 const packs=listGenerators().filter(g=>g.type==='estate'||g.type==='wall'||g.type==='walkway'),picker=v('pack') as unknown as HTMLSelectElement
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
 function totals(){
  const count=read('count'),extra=v('more').value.trim()
  const groups=Number.isInteger(count)&&count>=1&&count<=32?Math.ceil(count/8):'—'
  const gates=extra?extra.split(/[,，]/):[]
  const valid=gates.length<=3&&gates.every(g=>/^\d+$/.test(g.trim()))
  $('estateTotals').textContent='组团数 '+groups+'　·　院门数 '+(valid?1+gates.length:'—')
 }
 v('count').oninput=totals
 v('more').oninput=totals
 totals()
 function put(values:Record<string,string|number|boolean>){
  for(const [k,value] of Object.entries(values)){
   if(typeof value==='boolean')v(k).checked=value
   else v(k).value=String(value)
  }
  if('count' in values||'more' in values)totals()
 }
 function fit(){
  const side=v('side').value,street=roads.find(o=>o.id===road.value)
  const b=suggestBoundary(area(),side,street&&bounds(street))
  put({...b,offset:Math.floor(((side==='north'||side==='south'?b.maxX-b.minX:b.maxZ-b.minZ)+1)/2)})
  invalidate()
 }
 let lastEra=''
 function preset(loadPack:boolean,force=false){
  const selected=source()
  let d=selected?.defaults
  if(loadPack&&(selected?.type==='wall'||selected?.type==='walkway')){
   put(flatten(d?.estate))
   if(selected.type==='wall')syncPlaques()
   else if(d?.estate?.walk?.branchWidth===undefined)limitBranch()
   $('eraChanges').textContent=selected.type==='wall'?'已载入围墙参数':'已载入步道参数'
   invalidate()
   return
  }
  if(loadPack)v('era').value=d?.era??''
  else if(!force&&v('era').value===lastEra)return
  else if(!v('era').value&&d?.era){
   // An omitted era would silently reapply this pack's era at solve time.
   picker.value=''
   d=source()?.defaults
  }
  const era=v('era').value as EstateEra
  lastEra=era
  const mode=loadPack||force?'reset':v('eraMode').value
  const style=era?eraDefaults[era]:undefined,pack=loadPack?d?.estate:undefined
  const values:Record<string,string|number|boolean>={layout:'rows',crowding:45,minGap:1,greenReservePercent:15,
   width:17,depth:17,floors:6,plinthHeight:2,height:3,postEvery:6,thickness:1,style:'brick',
   mainWidth:3,branchWidth:3,surface:'plain',
   ...flatten(style),...flatten(pack),...(loadPack?{count:d?.counts?.residential??6}:{})}
  const names:Record<string,string>={layout:'排列',crowding:'拥挤度',minGap:'最小净距',greenReservePercent:'预留空地',
   width:'面宽',depth:'进深',floors:'层数',plinthHeight:'台基高',height:'墙高',postEvery:'墙柱间隔',thickness:'墙厚',
   style:'围墙',mainWidth:'主路宽',branchWidth:'支路宽',surface:'铺装',count:'栋数'}
  const changes:string[]=[]
  for(const [k,value] of Object.entries(values)){
   if(mode==='keep'||mode==='keepWall'&&['height','postEvery','thickness','style'].includes(k)){delete values[k];continue}
   if(v(k).value!==String(value))changes.push(names[k]??k)
  }
  $('eraChanges').textContent=changes.length?'已调整 '+changes.join('、'):'保留当前参数'
  put(values)
  syncPlaques()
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
 $('resetEra').onclick=()=>preset(false,true)
 v('mainWidth').onchange=limitBranch
 enabled.onchange=()=>{display();if(enabled.checked&&!base)fit()}
 v('side').onchange=()=>{
  if(v('side').value==='auto'){v('autoGate').checked=true;auto();invalidate()}
  else if(!v('search').checked)fit()
  else invalidate()
 }
 function searchMode(){
  $('estateAnchor').hidden=!v('search').checked
  $('estateBounds').hidden=v('search').checked
 }
 v('search').onchange=()=>{
  if(v('search').checked){
   put({anchorX:Math.floor((read('minX')+read('maxX'))/2),anchorZ:Math.floor((read('minZ')+read('maxZ'))/2),autoGate:true})
   auto()
  }
  searchMode()
  invalidate()
 }
 function auto(){
  v('offset').disabled=v('autoGate').checked
  $('autoGateHint').hidden=!v('autoGate').checked
 }
 function syncPlaques(){
  const box=v('plaques')
  box.disabled=v('style').value==='openHedge'
  if(box.disabled)box.checked=false
 }
 v('style').onchange=syncPlaques
 v('autoGate').onchange=auto
 $('estateFit').onclick=fit
 return {
  get active(){return enabled.checked},
  boundary(b:Bounds){
   const {minX,maxX,minZ,maxZ}=b,wide=['south','north'].includes(v('side').value)
   put({minX,maxX,minZ,maxZ,offset:Math.floor(((wide?maxX-minX:maxZ-minZ)+1)/2)})
  },
  pickRoad(id:string){
   if(!roads.some(o=>o.id===id))return
   road.value=id
   invalidate()
   $('estateDrawing').textContent='已选 '+road.selectedOptions[0].text+'。请核对院界、主门方向与偏移。'
  },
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
    version:1,key:base?.key,...(v('search').checked?{anchor:{x:read('anchorX'),z:read('anchorZ')}}:
     {boundary:{minX:read('minX'),maxX:read('maxX'),minZ:read('minZ'),maxZ:read('maxZ')}}),
    layout:v('layout').value,crowding:read('crowding'),minGap:read('minGap'),greenReservePercent:read('greenReservePercent'),
    wall:{...(v('plaques').checked?{plaques:true}:{}),height:read('height'),postEvery:read('postEvery'),thickness:read('thickness'),
     ...(era||pack||base?.wall.style||style!=='brick'?{style}:{})},
    building:{width:read('width'),depth:read('depth'),floors:read('floors'),plinthHeight:read('plinthHeight')},
    gates:[read('offset'),...positions].map((offset,i)=>({side:i?v('side'+i).value||side:side,key:base?.gates[i]?.key,
     ...(i===0&&v('autoGate').checked?{}:{offset}),
     use:v('use'+i).value,required:base?.gates[i]?.required,width:i&&base?.gates[i]?base.gates[i].width:read('gateWidth'),
     targetRoadIds:[i?v('road'+i).value||road.value:road.value]}))}}
  },
  write(spec:DistrictSpec){
   base=spec.estate
   lastEra=base?.era??''
   $('eraChanges').textContent=''
   v('search').checked=false
   v('search').disabled=!!spec.revisit
   searchMode()
   v('autoGate').checked=false
   auto()
   enabled.checked=!!base
   display()
   if(!base)return
   const gate=base.gates[0]
   for(let i=0;i<4;i++)v('use'+i).value=base.gates[i]?.use??'pedestrian'
   for(const i of [1,2,3]){
    const g=base.gates[i]
    v('side'+i).value=g&&g.side!==gate.side?g.side:''
    v('road'+i).value=g&&g.targetRoadIds[0]!==gate.targetRoadIds[0]?g.targetRoadIds[0]:''
   }
   $<HTMLDetailsElement>('estateGateRoads').open=base.gates.some((g,i)=>g.side!==gate.side||g.targetRoadIds[0]!==gate.targetRoadIds[0]||i>0&&!!g.use)
   if(base.gates.length>1||base.wall.plaques)$<HTMLDetailsElement>('estateAdvanced').open=true
   picker.value=base.generator?.ref??''
   source()
   put({era:base.era??'',style:base.wall.style??'brick',mainWidth:3,branchWidth:3,surface:'plain',...base.walk})
   const {plaques,...wall}=base.wall
   v('plaques').checked=!!plaques
   syncPlaques()
   put({...base.boundary,...base.building,...wall,side:gate.side,road:gate.targetRoadIds[0],offset:gate.offset,
    more:base.gates.slice(1).map(g=>g.offset).join(', '),
    gateWidth:gate.width,layout:base.layout,crowding:base.crowding,minGap:base.minGap??1,height:base.wall.height,
    count:spec.counts.residential,seed:spec.seed,greenReservePercent:base.greenReservePercent})
  }
 }
}
