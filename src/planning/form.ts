import {$,escapeHtml as esc} from '../api'
import {center,hit,limit,type Bounds,type Point} from '../model'
import {check,field,get,icon,number,pair,select} from '../ui'
import {districtSpec,DISTRICT_DEFAULTS,DEFAULT_COUNTS,SHADED_COUNTS,shadedDefaults} from '../urban/spec'
import type {Connection,DistrictSpec} from '../urban/types'
import type {planChoices} from './choices'
import type {Viewport} from '../viewport'
import {pinName,planningMap} from './map'
import {preservation,preserveFields} from './preserve'
import {estateFields,estateForm} from './estate-form'
import {eraNames} from '../estate/spec'
import {streetFields,streetForm} from './street-form'
import {listGenerators} from '../../world/packs.cjs'

const axes=['X','Y','Z'] as const
const num=(key:string)=>get(key).valueAsNumber
const dimensions=(b:Bounds)=>(b.maxX-b.minX+1)+' × '+(b.maxZ-b.minZ+1)+' 格'
const xyz=(p:Point)=>[p.x,p.y,p.z].join(', ')
const setting=(k:keyof typeof DISTRICT_DEFAULTS,label:string,lo:number,hi:number)=>field(label,number(k,DISTRICT_DEFAULTS[k],lo,hi),true)
function region(b:Bounds){
 return axes.map(a=>'<div><span>'+a+'</span>'+(['min','max'] as const).map((side,i)=>{
  const key=(side+a) as keyof Bounds
  return (i?'<span>至</span>':'')+'<label title="'+a+(i?' 最大值':' 最小值')+'">'+
   (a==='Y'?number(key,b[key],-2048,2047):number(key,b[key]))+'</label>'
 }).join('')+'</div>').join('')
}
export function siteBounds(vp:Viewport,selection:Bounds|undefined,p:Point):Bounds{
 return selection??{minX:p.x-112,maxX:p.x+111,minZ:p.z-96,maxZ:p.z+95,minY:vp.world?.minY??-64,maxY:vp.world?.maxY??319}
}
export function planFields(area:Bounds,choices:string){
 return `<div class="planGroup">
  <div class="planRow"><b>规划范围</b><span id="planExtents">${dimensions(area)}</span><button id="planHeight" type="button">使用全高</button></div>
  <div id="planRegion">${region(area)}</div><p id="planHeightHint" class="warn" hidden>当前高度范围较窄，建议使用全高。</p>
  <button id="planUseBounds" type="button" class="bordered" hidden>使用此范围理解需求</button>
 </div>
 ${streetFields()}<div id="districtOptions">
 <div class="planGroup"><label class="planRow">${check('fill.enabled',false)}街区自动填充</label>
  <div id="fillSettings" hidden>
   ${field('街区风格包',select('fill.pack','',{'':'手动设置'}),true)}
   ${field('沿用道路',select('fill.roadId','',{}),true)}
   <details id="fillRoads" hidden><summary>联合填充其他道路</summary><p>可再选 7 条，共用下方数量上限。</p><div id="fillRoadList"></div></details>
   ${field('片区年代',select('fill.era','nineties',eraNames),true)}
   ${pair(field('小区上限',number('fill.maxEstates',2,0,4),true),field('每院栋数',number('fill.homesPerEstate',4,2,12),true))}
   ${pair(field('公园上限',number('fill.maxParks',1,0,4),true),field('停车场上限',number('fill.maxParking',1,0,4),true),field('活动场上限',number('fill.maxActivity',1,0,4),true))}
   ${pair(field('沿街楼上限',number('fill.maxFrontages',4,0,12),true),field('随机种子',number('fill.seed',1997,0,2147483647),true))}
   <label class="planRow">${check('fill.planting',true)}为新增院落布置绿化和设施</label>
   <p>选取公共人行道两侧的空地，保留原有建筑和保护区。先看地块分配，再检查建筑和步行通路。</p>
  </div>
 </div>
 <div id="manualDistrict">${estateFields()}
 <div id="ordinarySettings"><div class="planGroup">
  <div class="planRow"><b>接入道路</b><button id="autoConnection" type="button">自动选点</button><button id="addConnection" type="button">${icon('Plus')}添加接点</button></div>
  <div id="planConnections"></div>
  <p>拖动地图上的字母可吸附道路，按住 Alt 可自由定位。Y 为路面高度。</p>
 </div>
 <div class="planGroup">
  <div class="planRow"><b>建筑目标</b><span>单位 · 栋</span><button type="button" id="planOnlyRoads">仅规划路网</button></div>
  <label class="planRow">${check('shaded',false)}林荫商住街</label>
  ${field('沿街住宅台基',select('planPlinth','off',{off:'不设门廊',0:'平进平台',1:'1 格',2:'2 格',3:'3 格',4:'4 格'}))}
  <p id="shadedHint" hidden>住宅按商住楼计，每栋 4 间底商。请选平地，用东西向或南北向直路，退距 5–12 格。可排除整栋地块。整街为静态组合，单独编辑主体时门面保持原位。</p>
  ${pair(field('仓库',number('warehouse',DEFAULT_COUNTS.warehouse,0,128),true),field('住宅',number('residential',DEFAULT_COUNTS.residential,0,128),true),field('商铺',number('shop',DEFAULT_COUNTS.shop,0,128),true))}
  ${pair(setting('setback','临街退距',1,14),setting('gap','楼间距',1,32))}
 </div>${choices}
 <div class="planGroup">
  <div class="planRow"><b>道路参数</b><span>单位 · 格</span></div>
  ${pair(setting('mainWidth','主干路宽',3,21),setting('branchWidth','支路宽',3,21))}
  ${pair(setting('spacing','支路间距，0 为无',0,512),setting('sidewalk','单侧人行道宽',1,6))}
  ${pair(setting('maxSlope','每升一格水平距离',2,32),setting('waterBuffer','水岸退避',0,32))}
  ${field('随机种子',number('seed',DISTRICT_DEFAULTS.seed,0,2147483647))}
  <button type="button" class="bordered" id="planNetwork" title="带入范围、接点、间距、保留项、种子和风格，单独规划道路">${icon('Route')}转到分级路网</button>
 </div></div></div>${preserveFields}</div>`
}
export function planningForm(vp:Viewport,area:Bounds,map:ReturnType<typeof planningMap>,invalidate:()=>void,
 palette:ReturnType<typeof planChoices>,hasArea:boolean,city:ReturnType<typeof import('./city-form').cityForm>){
 const preserve=preservation(vp.project,map,invalidate)
 palette.init()
 const shaded=get('shaded'),water=get('city.water')
 let ordinary:Record<string,string>|undefined
 function setShaded(on:boolean){
  if(on&&!ordinary){
   const defaults={...shadedDefaults(num('sidewalk'),num('setback')),...SHADED_COUNTS}
   ordinary=Object.fromEntries(Object.keys(defaults).map(k=>[k,get(k).value]))
   for(const [k,v] of Object.entries(defaults))get(k).value=String(v)
  }else if(!on&&ordinary){
   for(const [k,v] of Object.entries(ordinary))get(k).value=v
   ordinary=undefined
  }
  shaded.checked=on
  get('planPlinth').disabled=on
  water.disabled=on
  $('shadedHint').hidden=!on
  for(const k of ['warehouse','shop','spacing','appearance','planZone.warehouse','planZone.shop','planStyle.warehouse','planStyle.shop','planStyle.residential'])
   get(k).disabled=on
  $<HTMLSelectElement>('planTheme').disabled=on
 }
 shaded.onchange=()=>setShaded(shaded.checked)
 let entrance:DistrictSpec['entranceDesign']
 const plinth=get('planPlinth')
 plinth.onchange=()=>{
  entrance=undefined
  if(plinth.value!=='off')get('setback').value=String(Math.max(num('setback'),Number(plinth.value)+3))
 }
 water.addEventListener('input',()=>{shaded.disabled=water.value!=='off'})
 const confirm=$('planUseBounds')
 confirm.hidden=hasArea
 confirm.onclick=()=>{confirm.hidden=true;invalidate()}
 const points:Connection[]=[],options:{label:string,p:Connection}[]=[]
 const estate=estateForm(vp.project,readBox,active=>map.pins(active?[]:points),invalidate)
 $('drawEstate').onclick=()=>preserve.drawBoundary(estate.boundary)
 get('estate.enabled').addEventListener('change',preserve.cancelBoundary)
 get('estate.search').addEventListener('change',preserve.cancelBoundary)
 const fill=get('fill.enabled'),road=get('fill.roadId') as unknown as HTMLSelectElement
 const styles=listGenerators().filter(g=>g.type==='districtStyle')
 const packs=get('fill.pack') as unknown as HTMLSelectElement
 for(const g of styles)packs.add(new Option(g.ref+' · '+g.packVersion,g.ref))
 packs.closest('label')!.hidden=!styles.length
 packs.onchange=()=>{
  const preset=styles.find(g=>g.ref===packs.value)?.defaults.fill
  if(preset?.era)get('fill.era').value=preset.era
  if(preset?.planting!==undefined)get('fill.planting').checked=preset.planting
  invalidate()
 }
 // The history view displays normalized fields, including optional defaults
 // absent in the saved record. Keep the exact input and road order when
 // rerunning a preview. Only an explicit new draft may drop from/mode.
 let savedFill:DistrictSpec|undefined
 for(const o of vp.project.objects)if(o.kind==='road'&&!o.hidden&&!o.network&&o.sidewalk&&o.points.every(p=>p.y===vp.project.ground))
  road.add(new Option(o.name+' · '+o.id,o.id))
 if(!road.length)road.add(new Option('请先创建带人行道的普通道路',''))
  const extra:HTMLInputElement[]=[]
  if(road.length>1){
   const group=$<HTMLDetailsElement>('fillRoads')
   group.hidden=false
   for(const option of Array.from(road.options)){
    const line=document.createElement('label'),input=document.createElement('input')
    input.type='checkbox';input.value=option.value
    line.className='planRow'
    line.append(input,option.text)
    $('fillRoadList').append(line)
    extra.push(input)
   }
  }
  function updateRoads(ids?:string[]){
   for(const input of extra){
    input.parentElement!.hidden=input.value===road.value
    input.disabled=input.value===road.value
    if(input.disabled||ids)input.checked=!input.disabled&&!!ids?.includes(input.value)
   }
  }
  updateRoads()
  road.onchange=()=>updateRoads()
 fill.onchange=display
 const street=streetForm(vp.project,display,b=>{
  for(const [k,value] of Object.entries(b))get(k).value=String(value)
  updateBox()
 })
 function display(){
  if(street.active||fill.checked)preserve.cancelBoundary()
  estate.display()
  $('fillSettings').hidden=!fill.checked
  $('manualDistrict').hidden=fill.checked
  street.display()
  if(street.active||fill.checked){map.pins([]);$('cityControls').hidden=true}
 }
 const list=$('planConnections'),add=$<HTMLButtonElement>('addConnection')
 function freePoint(x:number,z:number):Connection{
  return {x,y:limit(vp.at(x,z)??vp.project.ground,area.minY,area.maxY),z}
 }
 let manual=false
 function suggest(){
  points.length=0
  const {x,z}=center(area),dx=area.maxX-area.minX,dz=area.maxZ-area.minZ
  const horizontal=dx>=dz,margin=Math.min(12,Math.floor(Math.max(dx,dz)/4))
  if(horizontal&&dx)points.push(freePoint(area.minX+margin,z),freePoint(area.maxX-margin,z))
  else if(dz)points.push(freePoint(x,area.minZ+margin),freePoint(x,area.maxZ-margin))
 }
 function choices(i:number){
  const point=points[i]
  const name=()=>options.find(o=>o.p.roadId===point.roadId)?.label.split(' · ')[0]??'道路'
  const current=point.roadId?esc(name()+' · '+xyz(point)):'自定坐标'
  return '<option value="">'+current+'</option>'+(point.roadId?'<option value="free">取消吸附</option>':'')+
   options.map((o,i)=>'<option value="'+i+'">'+esc(o.label)+'</option>').join('')
 }
 function showConnections(){
  add.disabled=points.length>=8
  list.innerHTML=points.map((p,i)=>`<div class="planConnection" data-pin-row="${i}">
   <div class="planRow"><b>${pinName(i)}</b><select aria-label="接点 ${pinName(i)} 吸附已有道路">${choices(i)}</select>
    <button type="button" class="tiny" title="移除接点 ${pinName(i)}">${icon('X')}</button>
   </div>
   ${pair(field('X',number('connection'+i+'X',p.x)),field('Y',number('connection'+i+'Y',p.y,-2048,2047)),field('Z',number('connection'+i+'Z',p.z)))}
  </div>`).join('')||'<p>未指定接点，将自动选择主路走向。</p>'
  map.pins(estate.active||street.active||fill.checked?[]:points)
 }
 function move(i:number,q:Connection){
  manual=true
  points[i]=q
  const row=list.children[i]
  row.querySelector('select')!.innerHTML=choices(i)
  const {x,y,z}=q
  for(const [j,v] of [x,y,z].entries())get('connection'+i+axes[j]).value=String(v)
  invalidate();map.pins(points)
 }
 function refresh(b:Bounds){
  area=b
  if(!manual)suggest()
  $('planExtents').textContent=dimensions(b)
  $('planHeightHint').hidden=b.maxY-b.minY>=12
  options.length=0
  const local=map.bounds(b)
  city.bounds(b)
  preserve.refresh(b,local)
  scan:for(const o of local)if(o.kind==='road'&&!o.locked&&(!o.network||o.network.vehicles&&o.network.grade!=='L1'&&!o.network.connector)){
   for(const p of o.points)if(hit(b,p.x,p.z)&&p.y>=b.minY&&p.y<=b.maxY){
    options.push({p:{...p,roadId:o.id},label:o.name+' · '+xyz(p)})
    if(options.length===256)break scan
   }
  }
  showConnections()
 }
 function readBox():Bounds{
  return {minX:num('minX'),maxX:num('maxX'),minY:num('minY'),maxY:num('maxY'),minZ:num('minZ'),maxZ:num('maxZ')}
 }
 function updateBox(){
  confirm.hidden=true
  invalidate()
  try{refresh(districtSpec(vp.project,{area:readBox()}).area)}
  catch{$('planExtents').textContent='请检查范围'}
 }
 add.onclick=()=>{
  if(points.length>=8)return
  manual=true
  const p=center(area)
  points.push(freePoint(p.x,p.z));showConnections();invalidate()
  get('connection'+(points.length-1)+'X').focus()
 }
 $('autoConnection').onclick=()=>{manual=true;points.length=0;showConnections();invalidate()}
 $('planOnlyRoads').onclick=()=>{
  setShaded(false)
  for(const key of Object.keys(DEFAULT_COUNTS))get(key).value='0'
  invalidate()
 }
 list.onclick=e=>{
  const row=(e.target as Element).closest('button')?.closest<HTMLElement>('[data-pin-row]')
  if(row){manual=true;points.splice(Number(row.dataset.pinRow),1);showConnections();invalidate()}
 }
 list.onchange=e=>{
  if(!(e.target instanceof HTMLSelectElement))return
  const n=Number(e.target.closest<HTMLElement>('[data-pin-row]')!.dataset.pinRow)
  const v=e.target.value,p=points[n]
  if(v)move(n,v==='free'?{x:p.x,y:p.y,z:p.z}:{...options[Number(v)].p})
 }
 list.oninput=e=>{
  if(!(e.target instanceof HTMLInputElement))return
  manual=true
  const row=e.target.closest<HTMLElement>('[data-pin-row]')!,i=Number(row.dataset.pinRow)
  const [x,y,z]=axes.map(a=>get('connection'+i+a).valueAsNumber)
  if([x,y,z].every(Number.isInteger)){
   points[i]={x,y,z}
   row.querySelector('select')!.innerHTML=choices(i)
   map.pins(points)
  }
 }
 $('planFull').oninput=e=>{if((e.target as HTMLElement).id!=='planKeepObject')invalidate()}
 $('planRegion').onchange=updateBox
 $('planRegion').oninput=()=>{confirm.hidden=true}
 $('planHeight').onclick=()=>{
  get('minY').value=String(vp.world?.minY??-64)
  get('maxY').value=String(vp.world?.maxY??319);updateBox()
 }
 refresh(area)
 function read(excludedLotIds:string[]){
   if(savedFill)return districtSpec(vp.project,savedFill)
   if(street.active)return districtSpec(vp.project,{area:readBox(),...street.read()})
   if(fill.checked)return districtSpec(vp.project,{area:readBox(),...preserve.read(),seed:num('fill.seed'),
    ...(packs.value?{parameterPack:{ref:packs.value}}:{}),
    fill:{roadId:road.value,...(extra.some(i=>i.checked)?{additionalRoadIds:extra.filter(i=>i.checked).map(i=>i.value)}:{}),
     era:get('fill.era').value,maxEstates:num('fill.maxEstates'),
     maxParks:num('fill.maxParks'),maxParking:num('fill.maxParking'),maxActivity:num('fill.maxActivity'),
     homesPerEstate:num('fill.homesPerEstate'),maxFrontages:num('fill.maxFrontages'),planting:get('fill.planting').checked}})
   if(estate.active)return districtSpec(vp.project,{area:readBox(),...estate.read(),...preserve.read()})
   const connections=points.map(({roadId},i)=>{
    const [x,y,z]=axes.map(a=>num('connection'+i+a))
    return {x,y,z,...(roadId?{roadId}:{})}
   })
   const choices=palette.read()
   if(shaded.checked){
    choices.styles=choices.styles?.road?{road:choices.styles.road}:undefined
    choices.zoning=choices.zoning?.residential?{residential:choices.zoning.residential}:undefined
   }
   return districtSpec(vp.project,{
    ...(!shaded.checked&&plinth.value!=='off'?{entranceDesign:entrance??{plinthHeight:Number(plinth.value)}}:{}),
    area:readBox(),connections,counts:{warehouse:num('warehouse'),residential:num('residential'),shop:num('shop')},
    ...Object.fromEntries(Object.keys(DISTRICT_DEFAULTS).map(k=>[k,num(k)])),
    ...choices,...preserve.read(),excludedLotIds,city:city.read(),shaded:shaded.checked
   })
 }
 return {
  move,read,block:preserve.block,display,
  get fillMode(){return savedFill?.fill?.mode},
  leaveFillHistory(){savedFill=undefined},
  pickRoad(id:string){
   if(estate.active&&!street.active&&!fill.checked)estate.pickRoad(id)
  },
  base(excludedLotIds:string[]){
   const spec:Partial<DistrictSpec>=read(excludedLotIds)
   if(!manual)delete spec.connections
   if(!confirm.hidden)delete spec.area
   return spec
  },
  write(spec:DistrictSpec){
   savedFill=spec.fill?.from?spec:undefined
   entrance=spec.entranceDesign
   plinth.value=String(entrance?.base.plinthHeight??'off')
   setShaded(!!spec.shaded)
   shaded.disabled=!!spec.city
   confirm.hidden=true
   for(const [k,v] of Object.entries(spec.area))get(k).value=String(v)
   for(const k of Object.keys(DISTRICT_DEFAULTS) as (keyof typeof DISTRICT_DEFAULTS)[])get(k).value=String(spec[k])
   for(const [k,v] of Object.entries(spec.counts))get(k).value=String(v)
   palette.write(spec)
   manual=true
   points.splice(0,points.length,...spec.connections.map(p=>({...p})))
   refresh(spec.area)
   city.write(spec.city)
   fill.checked=!!spec.fill
   if(spec.fill){
    const {planting,additionalRoadIds,from,mode,...params}=spec.fill
    get('fill.planting').checked=!!planting
    for(const [k,value] of Object.entries({maxParks:1,maxParking:1,maxActivity:1,...params,seed:spec.seed}))get('fill.'+k).value=String(value)
    updateRoads(additionalRoadIds??[])
    if(extra.length)$<HTMLDetailsElement>('fillRoads').open=!!additionalRoadIds
   }
   estate.write(spec)
   packs.value=spec.fill?spec.parameterPack?.ref??'':''
   street.write(spec.street??spec.landscape,spec.tree,spec.parameterPack)
   display()
   preserve.write(spec.noBuild,spec.keepIds)
  }
 }
}
