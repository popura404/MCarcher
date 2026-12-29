import {$,escapeHtml as esc,errorText} from '../api'
import {check,field,get,icon,input,materials,pair,select,val} from '../ui'
import type {Bounds,Project} from '../model'
import {biomeIndex} from '../registry'
import type {MaterialMix} from '../terrain/recipe-types'
import type {Outlet,RiverSegment,RiverTool} from '../terrain/tool-types'
import {riverNames,riverPreset} from '../terrain/river-presets'
import {bankHeight,riverCenterline,riverLayout} from '../terrain/river-layout'
import {lerp,projection,raster,same} from '../terrain/tool-geometry'
import {validateNatureTool} from '../terrain/tool-schema'
import type {MapHandlers,Pair} from './map'
import {extent,row} from './form'
import {resizeProfile,sectionEditor} from './river-section'
import {openRiverLibrary} from './river-library'

type Hooks={change:()=>void,draw:()=>void,notice:(s:string,style?:string)=>void,reviewOnly:boolean,sample:()=>string|undefined}
type Preset=RiverSegment['preset']
type Node=Pair&{level?:number,drop?:boolean}
const sides=['Left','Right'] as const
const colors={Left:'#83e0b1',Right:'#ffcd83'}
const byId=(key:string)=>get('rv'+key)
const button=(key:string,text:string,glyph='',title=text)=>
 '<button type="button" class="bordered" id="rv'+key+'" title="'+esc(title)+'">'+icon(glyph)+esc(text)+'</button>'
const number=(key:string,name:string,value:number,min=-29999983,max=29999983,step='1')=>
 field(name,input('rv'+key,value,'number','required step="'+step+'" min="'+min+'" max="'+max+'"'))
const waterY=(key:string,name:string,n:number)=>number(key,name,n,-2048,2047)
const rectangular=(s:RiverSegment)=>s.preset==='canal'||s.preset==='urban'
const profileName=(s:RiverSegment)=>s.profile?'自绘河床':rectangular(s)?'直墙平底':s.preset==='natural'?'自然缓坡':'梯形断面'
const mixText=(mix:MaterialMix)=>mix.map(m=>m.state+(m.weight===1?'':' @ '+m.weight)).join(' | ')
function readMix(el:HTMLInputElement){
 const mix=el.value.split('|').map(entry=>{
  const [state,weight='1',...rest]=entry.trim().split(/\s*@\s*/)
  return {state,weight:!weight||rest.length?NaN:Number(weight)}
 })
 const valid=mix.every(m=>m.state&&Number.isFinite(m.weight)&&m.weight>=0)&&mix.some(m=>m.weight>0)
 el.setCustomValidity(valid?'':'请填写方块 ID 或用 | 分隔多种材料，权重之和须大于 0')
 return valid?mix:undefined
}
const material=(key:string,label:string,optional=false)=>'<div class="rvMaterial">'+
 field(label,input('rv'+key,'','text',(optional?'placeholder="沿用岸材"':'required')+' spellcheck="false" list="rvMaterials"'))+
 button('Sample'+key,'','MapPin','将地图取样用作'+label)+'</div>'
const presets=Object.keys(riverNames) as Preset[]
const localNames:Record<string,string>={
 clay:'黏土',andesite:'安山岩',cracked_stone_bricks:'裂纹石砖',mossy_stone_bricks:'苔石砖',
 cobblestone:'圆石',mossy_cobblestone:'苔石'
}
function materialName(state:string){
 const id=state.split('[')[0]
 return materials[id]??(id.startsWith('minecraft:')?localNames[id.slice(10)]:undefined)??''
}
const glyph:Record<Preset,string>={
 natural:'M0 3H7L12 7H17L20 10H28L35 6H40V16H0Z',
 urban:'M0 2H7V10H33V2H40V16H0Z',
 canal:'M0 1H5V13H35V1H40V16H0Z',
 flood:'M0 2H5L13 13H27L35 2H40V16H0Z',
 irrigation:'M0 3H10L15 11H25L30 3H40V16H0Z'
}
function presetButtons(){
 return '<div class="rvPresets" role="group" aria-label="当前河段预设">'+presets.map(p=>{
  const s=riverPreset(p)
  return '<button type="button" data-rv-preset="'+p+'" title="重置当前段为'+riverNames[p]+' · 宽 '+s.width+' 深 '+s.depth+'">'+
   '<svg aria-hidden="true" viewBox="0 0 40 16"><path fill="#4c9ec7" d="M0 5H40V16H0Z"/><path fill="'+
   (p==='natural'||p==='irrigation'?'#98b888':'#a4acb8')+'" d="'+glyph[p]+'"/></svg>'+riverNames[p]+'</button>'+
   (p==='natural'?button('Library','河道预设库','BookMarked'):'')
 }).join('')+'</div>'
}

const layers={Cap:'顶部',Wall:'墙身',Base:'基座'}
const naturals={Meander:'曲折度',Erosion:'侵蚀',Bars:'沙洲密度'}
const naturalControls='<details id="rvNatural"><summary>自然河形态 · 曲折 / 侵蚀 / 沙洲</summary>'+
 Object.entries(naturals).map(([k,v])=>'<div class="rvTuning">'+field(v,input('rv'+k+'Range',0,'range','min="0" max="1" step=".01"'))+
  input('rv'+k,0,'number','min="0" max="1" step="any" required aria-label="'+v+'"')+'</div>').join('')+
 '<p>0 关闭，1 最强。高曲折度会偏离原中线，试算前请核对出口。</p></details>'
function bankControls(side:string){
 return '<details id="rv'+side+'Advanced"><summary>坡度、分层材料与沿岸设施</summary>'+
  field('向外每格抬升',input('rv'+side+'Slope','','number','step="any" min="0" max="16" placeholder="不设坡度"'))+
  '<p>从水边向外抬升，最高 32 格。手绘台阶优先。贴地铺材仅使用顶部材料。</p>'+
  Object.entries(layers).map(([k,v])=>material(side+k,v,true)).join('')+
  pair(field('步道',check('rv'+side+'Path',false)),field('栏杆',check('rv'+side+'Rail',false)))+
  ['Lamp','Tree'].map((k,i)=>'<div class="rvFacility">'+field(i?'行道树':'路灯',check('rv'+side+k,false))+
   number(side+k+'Spacing','间距',0,0,256)+'</div>').join('')+
  '<p>间距 0 关闭，灯距最小 4 格，树距最小 6 格。全套设施建议岸宽 4–6 格。</p></details>'
}

const openings=(outlets:Outlet[])=>outlets.map(o=>[o.edge,o.min,o.max].join(' ')).join(' | ')
/** Suggest only continuous, actually touched ranges. Never silently
 * authorise every column between two separated openings on one edge. */
function findOutlets(area:Bounds,spec:RiverTool){
 const {wet}=riverLayout(area,spec),{index}=raster(area),result:Outlet[]=[]
 for(const edge of ['north','south','west','east'] as const){
  const alongX=edge==='north'||edge==='south'
  const from=alongX?area.minX:area.minZ,to=alongX?area.maxX:area.maxZ
  const line=alongX?(edge==='north'?area.minZ:area.maxZ):(edge==='west'?area.minX:area.maxX)
  for(let i=from;i<=to;i++){
   if(!wet.has(alongX?index(i,line):index(line,i)))continue
   const prev=result.at(-1)
   if(prev?.edge===edge&&prev.max===i-1)prev.max=i
   else result.push({edge,min:i,max:i})
  }
 }
 return openings(result)
}

export function riverForm(project:Project,initial:RiverTool|undefined,hooks:Hooks){
 const form=$('ntToolForm'),inspector=$('rvInspector')
 const nodes:Node[]=initial?.points.map(({x,z,level,drop})=>({x,z,level,drop}))??[]
 const segments=structuredClone(initial?.segments??[])
 let draft=riverPreset('natural'),copied:RiverSegment|undefined
 let seg=0,point=nodes.length?0:-1,drag=-1,scale=1
 const active=()=>segments[seg]??draft
 const level=()=>byId('Level').valueAsNumber
 function levelAt(i:number){
  for(let j=i;j>0;j--)if(nodes[j].drop)return nodes[j].level!
  return level()
 }
 function profile(){
  const s=active()
  render(levelAt(seg),byId('Fill').checked)
  $('rvResetProfile').hidden=!s.profile
  byId('Depth').disabled=byId('Slope').disabled=hooks.reviewOnly||!!s.profile
  if(s.profile)byId('Depth').value=String(s.depth)
  $('rvSectionTitle').textContent=(segments.length?'第 '+(seg+1)+' 段':'首段')+' · '+profileName(s)
 }
 function route():RiverTool{
  let y=level()
  const points=nodes.map((p,i)=>{
   const {width,depth,bankSlope}=segments[i]??segments.at(-1)??draft
   if(p.drop)y=p.level!
   return {x:p.x,z:p.z,width,depth,bankSlope,level:y,drop:!!p.drop}
  })
  return {kind:'river',level:level(),points,segments,seed:byId('Seed').valueAsNumber}
 }
 function valid(){
  const invalid=(form.querySelector('input:invalid')??inspector.querySelector('input:invalid')) as HTMLInputElement|null
  if(!invalid)return true
  invalid.closest('details')?.setAttribute('open','')
  invalid.reportValidity()
  return false
 }
 function read(){
  if(!valid())throw Error('请检查河道参数和材料')
  if(nodes.length<2)throw Error('请在地图上顺流放置至少两个控制点')
  const spec=route()
  spec.fillWater=byId('Fill').checked
  if(byId('Biome').checked)spec.biome=val('rvBiomeId')
  if(val('rvOutlet'))spec.outlets=val('rvOutlet').split('|').map(text=>{
   const [edge,min,max,...extra]=text.trim().split(/[,，\s]+/)
   if(!min||!max||extra.length)throw Error('开放边界需填写方向、起点和终点，例如 east 0 15')
   return {edge:edge as Outlet['edge'],min:Number(min),max:Number(max)}
  })
  return {area:extent(),spec:validateNatureTool(spec,project.catalog) as RiverTool}
 }

 form.hidden=false
 form.innerHTML=row('河段与预设',
  '<div id="rvChoice"></div>'+presetButtons()+
  '<p>顺流点图布线，拖动节点改线。点中线选段，Ctrl 点击插点。新段沿用末段设置。</p>'+
  pair(number('Width','水面宽',13,2,512),number('Depth','水深',4,1,128))+
  '<div id="rvSloped">'+number('Slope','岸坡 · 向内每格加深',.7,.05,16,'any')+'</div>'+
  button('ResetProfile','恢复自动河床','RefreshCw','清除手绘河床，按最深水深和岸坡重建')+
  material('Bed','河床')+naturalControls+
  '<div class="rvActions">'+button('Copy','复制段','Copy')+button('Paste','粘贴')+button('All','应用全线','','用当前段的断面与两岸设置覆盖全线，保留控制点及跌水')+'</div>')+
  row('控制点','<div id="rvNodes"></div>'+pair(button('Insert','段中插点','Plus'),button('Remove','删除选中点','Minus')))+
  row('全线水系',pair(waterY('Level','水面 Y',initial?.level??project.ground-1),field('注入源水',check('rvFill',initial?.fillWater!==false)))+
   '<div class="rvMaterial">'+field('出口',input('rvOutlet',openings(initial?.outlets??[]),'text','placeholder="east 0 15"'))+
   button('Suggest','推算','','按现有水面更新所有开放边界，试算前请核对')+'</div>'+
   '<p>仅开放指定边界。多个范围用 | 分隔，东西岸填 Z，南北岸填 X。</p>'+
   '<details'+(initial?.biome?' open':'')+'><summary>材料种子与群系</summary>'+
   number('Seed','随机种子',initial?.seed??1997,-2147483648,2147483647)+
   field('修改地表群系',check('rvBiome',!!initial?.biome))+
   input('rvBiomeId',initial?.biome??'minecraft:river','text','list="rvBiomes"')+
   '<datalist id="rvBiomes">'+[...biomeIndex(project.catalog?.biomes)].map(n=>'<option value="'+esc(n)+'"></option>').join('')+'</datalist></details>')
 inspector.innerHTML=row('顺流横断面','<div id="rvSectionTitle"></div><div id="rvSketch"><div id="rvSection"></div></div>'+
  button('Draw','绘制横断面','PenLine','在大画板上拖绘河床和两岸台阶')+
  '<div id="rvHistory" class="pair" hidden>'+button('Undo','撤销笔画','Undo2')+button('Redo','重做笔画','Redo2')+'</div>'+
  field('在地图上显示河道设计线',check('rvGuide',true))+
  '<p>可拖绘河床和阶梯岸。试算后用剖面检查实际地形。</p>')+
  sides.map((side,i)=>row((i?'右':'左')+'岸 · 顺流看',
   pair(number(side+'Width','宽',0,0,64),number(side+'Height','高',0,0,32))+
   material(side+'Material','材料')+'<output id="rv'+side+'Hint"></output>'+
   button(side+'Reset','恢复自动岸坡','RefreshCw','清除手绘台阶，按岸高和坡度重建')+bankControls(side))).join('')+
  row('岸线设置',pair(button('ToRight','左岸 → 右岸'),button('ToLeft','右岸 → 左岸'))+
   '<p>宽 0 保留原岸。未设坡度和台阶时，高 0 贴地铺材。手绘高度 0 表示齐水面。</p>'+
   '<p>Shift 点击地图取样，按定位图标填入材料。材料可混合，如 minecraft:sand @ 3 | minecraft:gravel</p>')+
  '<datalist id="rvMaterials">'+[...new Set([...presets.flatMap(p=>{
   const s=riverPreset(p)
   return [...s.bed,...s.left.material,...s.right.material].map(m=>m.state)
  }),'minecraft:bricks','minecraft:smooth_stone','minecraft:smooth_sandstone','minecraft:stone',
   'minecraft:dirt','minecraft:grass_block','minecraft:oak_planks','minecraft:white_concrete'])]
  .map(m=>'<option value="'+esc(m)+'" label="'+esc(materialName(m))+'"></option>').join('')+'</datalist>'
 const render=sectionEditor(active,valid,()=>{
  image=undefined
  byId('Depth').value=String(active().depth)
  hooks.change()
  update()
 },hooks.reviewOnly)
 function banks(){
  for(const side of sides){
   const bank=side==='Left'?active().left:active().right
   const {width,material,steps}=bank
   const heights=Array.from({length:width},(_,i)=>bankHeight(bank,i+1)??0)
   const low=levelAt(seg)+Math.min(...heights),high=levelAt(seg)+Math.max(...heights)
   const top=bankHeight(bank,1)===undefined?'贴地铺材':(steps?'台阶':'岸顶')+' Y '+low+(low===high?'':'–'+high)
   const name=bank.cap||bank.wall||bank.base?'分层岸材':material.length===1?materialName(material[0].state):material.length+' 种材料'
   $('rv'+side+'Hint').textContent=!width?'保留原岸':top+' · 宽 '+width+' 格'+(name?' · '+name:'')
   $('rv'+side+'Reset').hidden=!steps
   byId(side+'Height').disabled=byId(side+'Slope').disabled=!!steps||hooks.reviewOnly
  }
 }
 function update(){profile();banks();hooks.draw()}
 function picker(key:string,value:number,choose:(n:number)=>void){
  const el=byId(key)
  el.oninput=e=>e.stopPropagation()
  el.onchange=e=>{
   e.stopPropagation()
   if(!valid()){el.value=String(value);return}
   choose(Number(el.value));show()
  }
 }
 function coordinates(){
  const p=nodes[point]
  if(!p)return
  const list=byId('Point') as unknown as HTMLSelectElement
  list.options[point].textContent=(point+1)+' · X '+p.x+' / Z '+p.z+(p.drop?' · 跌水':'')
  byId('Drop').disabled=point===0
  byId('LevelAt').disabled=!p.drop
 }
 function show(){
  const s=active(),p=nodes[point]
  $('rvChoice').innerHTML=segments.length?field('当前段',select('rvSegment',seg,Object.fromEntries(
   segments.map((v,i)=>[i,(i+1)+' → '+(i+2)+'　'+riverNames[v.preset]])))):'<p>先选首段预设，再点图设置起点和终点。</p>'
  if(segments.length)picker('Segment',seg,i=>{seg=i;point=i+1})
  for(const b of form.querySelectorAll<HTMLButtonElement>('[data-rv-preset]')){
   b.setAttribute('aria-pressed',String(b.dataset.rvPreset===s.preset))
  }
  byId('Width').value=String(s.width);byId('Depth').value=String(s.depth)
  $('rvSloped').hidden=rectangular(s)
  byId('Slope').value=String(s.bankSlope)
  byId('Bed').value=mixText(s.bed)
  $('rvNatural').hidden=s.preset!=='natural'
  byId('Meander').value=String(s.nature?.meander??0)
  byId('Erosion').value=String(s.nature?.erosion??0)
  byId('Bars').value=String(s.nature?.bars??0)
  for(const key of Object.keys(naturals))byId(key+'Range').value=byId(key).value
  for(const side of sides){
   const b=side==='Left'?s.left:s.right
   byId(side+'Width').value=String(b.width);byId(side+'Height').value=String(b.height)
   byId(side+'Slope').value=String(b.slope??'')
   byId(side+'Material').value=mixText(b.material)
   for(const [k,mix] of Object.entries({Cap:b.cap,Wall:b.wall,Base:b.base})){
    const el=byId(side+k)
    el.value=el.title=mix?mixText(mix):''
    el.setCustomValidity('')
   }
   byId(side+'Rail').checked=!!b.facilities?.rail
   byId(side+'Path').checked=!!b.facilities?.path
   for(const [k,n] of Object.entries({Lamp:b.facilities?.lampSpacing??0,Tree:b.facilities?.treeSpacing??0})){
    byId(side+k).checked=!!n
    byId(side+k+'Spacing').value=String(n)
   }
  }
  for(const k of ['Bed','LeftMaterial','RightMaterial'])byId(k).title=byId(k).value
  $('rvNodes').innerHTML=p?field('选中点',select('rvPoint',point,Object.fromEntries(
   nodes.map((q,i)=>[i,(i+1)+' · X '+q.x+' / Z '+q.z+(q.drop?' · 跌水':'')]))))+
   pair(number('X','X',p.x),number('Z','Z',p.z))+
   pair(field('跌水口',check('rvDrop',!!p.drop)),waterY('LevelAt','下游 Y',p.drop?p.level!:levelAt(point-1)-1)):''
  if(p){
   picker('Point',point,i=>{point=i;seg=Math.max(0,i-1)})
   coordinates()
  }
  for(const [key,disabled] of Object.entries({Paste:!copied,All:segments.length<2,Remove:!p,Insert:!segments.length||nodes.length>=512,Suggest:!segments.length})){
   $<HTMLButtonElement>('rv'+key).disabled=disabled
  }
  byId('BiomeId').disabled=!byId('Biome').checked
  if(hooks.reviewOnly)for(const host of [form,inspector]){
   for(const el of host.querySelectorAll<HTMLInputElement|HTMLButtonElement|HTMLSelectElement>('input,button,select')){
    el.disabled=!['rvPoint','rvSegment','rvGuide'].includes(el.dataset.field??'')
   }
  }
  update()
 }
 let image:HTMLCanvasElement|undefined,imageX:number,imageZ:number
 function changed(){
  image=undefined
  hooks.change()
  show()
 }
 function replace(s:RiverSegment){
  if(segments.length)segments[seg]=s
  else draft=s
  changed()
 }
 function edit(e:Event){
  const el=e.target as HTMLInputElement
  const name=el.dataset.field?.slice(2)
  if(!name||name==='Point'||name==='Segment'||name==='Guide')return
  const s=active(),p=nodes[point]
  if(el.type==='text')el.title=el.value
  if(el.type==='number'&&!el.validity.valid)return
  const n=el.valueAsNumber
  switch(name){
   case 'Width':
    if(s.profile){s.profile=resizeProfile(s.profile,n);s.depth=Math.max(...s.profile)}
    s.width=n;break
   case 'Depth':s.depth=n;break
   case 'Slope':s.bankSlope=n;break
   case 'Bed':s.bed=readMix(el)??s.bed;break
   case 'X':p.x=n;coordinates();break
   case 'Z':p.z=n;coordinates();break
   case 'LevelAt':p.level=n;break
   case 'Drop':
    p.drop=el.checked
    if(p.drop){
     p.level=levelAt(point-1)-1
     byId('LevelAt').value=String(p.level)
    }
    coordinates();break
   case 'Biome':byId('BiomeId').disabled=!el.checked;break
   default:
    for(const key of Object.keys(naturals)){
     if(name!==key&&name!==key+'Range')continue
     byId(name===key?key+'Range':key).value=el.value
     s.nature={meander:byId('Meander').valueAsNumber,erosion:byId('Erosion').valueAsNumber,bars:byId('Bars').valueAsNumber}
    }
    for(const side of sides){
     if(!name.startsWith(side))continue
     const bank=side==='Left'?s.left:s.right
     if(name===side+'Width'){
      if(!n)delete bank.steps
      else if(bank.steps)bank.steps=resizeProfile(bank.steps,n)
      bank.width=n
     }
     if(name===side+'Height')bank.height=n
     if(name===side+'Slope'){
      if(el.value==='')delete bank.slope
      else bank.slope=n
     }
     if(name===side+'Material')bank.material=readMix(el)??bank.material
     for(const layer of ['cap','wall','base'] as const)if(name.toLowerCase()===side.toLowerCase()+layer){
      if(!el.value.trim()){el.setCustomValidity('');delete bank[layer]}
      else{
       const mix=readMix(el)
       if(mix)bank[layer]=mix
      }
     }
     if(['Path','Rail','Lamp','Tree','LampSpacing','TreeSpacing'].includes(name.slice(side.length))){
      for(const k of ['Lamp','Tree']){
       const spacing=byId(side+k+'Spacing'),toggle=byId(side+k)
       if(name===side+k)spacing.value=toggle.checked?(k==='Lamp'?'16':'10'):'0'
       if(name===side+k+'Spacing')toggle.checked=n>0
      }
      bank.facilities={path:byId(side+'Path').checked,rail:byId(side+'Rail').checked,
       lampSpacing:byId(side+'LampSpacing').valueAsNumber,treeSpacing:byId(side+'TreeSpacing').valueAsNumber}
     }
    }
  }
  image=undefined
  update()
 }
 form.addEventListener('input',edit)
 inspector.addEventListener('input',edit)
 byId('Guide').oninput=e=>{e.stopPropagation();hooks.draw()}
 byId('Guide').onchange=e=>e.stopPropagation()
 for(const b of form.querySelectorAll<HTMLButtonElement>('[data-rv-preset]')){
  b.onclick=()=>{if(valid())replace(riverPreset(b.dataset.rvPreset as Preset))}
 }
 $('rvLibrary').onclick=()=>{
  if(valid()&&!hooks.reviewOnly)openRiverLibrary(()=>structuredClone(active()),value=>replace(structuredClone(value)),project.catalog)
 }
 $('rvResetProfile').onclick=()=>{if(valid()){delete active().profile;changed()}}
 for(const side of sides)$('rv'+side+'Reset').onclick=()=>{
  if(!valid())return
  const bank=side==='Left'?active().left:active().right
  delete bank.steps;changed()
 }
 for(const id of ['Bed',...sides.flatMap(side=>['Material',...Object.keys(layers)].map(k=>side+k))]){
  $('rvSample'+id).onclick=()=>{
   const sample=hooks.sample()
   if(!sample){hooks.notice('请按住 Shift 点击地图，选择需要的材料。');return}
   const el=byId(id)
   el.value=sample
   el.dispatchEvent(new Event('input',{bubbles:true}))
  }
 }
 $('rvCopy').onclick=()=>{
  if(!valid())return
  copied=structuredClone(active())
  $<HTMLButtonElement>('rvPaste').disabled=false
  hooks.notice('已复制'+riverNames[copied.preset]+'的断面和两岸设置，可选择其他河段粘贴。')
 }
 $('rvPaste').onclick=()=>{if(copied&&valid())replace(structuredClone(copied))}
 $('rvAll').onclick=()=>{
  if(!valid())return
  const s=active()
  for(let i=0;i<segments.length;i++)segments[i]=structuredClone(s)
  changed()
  hooks.notice('已将当前断面和两岸设置应用到 '+segments.length+' 个河段，保留原控制点和跌水。')
 }
 $('rvToRight').onclick=()=>{if(valid()){active().right=structuredClone(active().left);changed()}}
 $('rvToLeft').onclick=()=>{if(valid()){active().left=structuredClone(active().right);changed()}}
 $('rvSuggest').onclick=()=>{
  if(!valid())return
  try{
   const text=findOutlets(extent(),route())
   byId('Outlet').value=text
   hooks.change()
   hooks.notice(text?'已按水面接触的边界填写出口，请核对开放范围。':'当前水面未触及选区边界，出口已留空。')
  }catch(e){hooks.notice(errorText(e),'warn')}
 }
 $('rvRemove').onclick=()=>{
  if(point<0||!valid())return
  draft=structuredClone(active())
  nodes.splice(point,1)
  // When merging two reaches, keep the upstream profile.
  if(segments.length)segments.splice(Math.min(point,segments.length-1),1)
  if(nodes.length)nodes[0].drop=false
  point=Math.min(point,nodes.length-1);seg=Math.max(0,point-1)
  changed()
 }
 function insert(at:Pair){
  if(nodes.length>=512){hooks.notice('每条河道最多设置 512 个控制点。','warn');return}
  if(same(at,nodes[seg])||same(at,nodes[seg+1])){
   hooks.notice('当前段太短，请先拉开两端的控制点。','warn');return
  }
  point=seg+1
  nodes.splice(point,0,at)
  segments.splice(seg+1,0,structuredClone(active()))
  changed()
 }
 $('rvInsert').onclick=()=>{
  if(!valid())return
  try{
   const line=riverCenterline(route(),seg)
   const mid=(line.length-1)/2,a=line[Math.floor(mid)],b=line[Math.ceil(mid)]
   insert({x:Math.round((a.x+b.x)/2),z:Math.round((a.z+b.z)/2)})
  }catch(e){hooks.notice(errorText(e),'warn')}
 }

 function lines(){
  const spec=route()
  return segments.map((_,i)=>{
   try{return riverCenterline(spec,i)}
   catch{return [nodes[i],nodes[i+1]]}
  })
 }
 function segmentHit(p:Pair){
  let hit=-1,best=7
  lines().forEach((line,i)=>{
   for(let j=1;j<line.length;j++){
    const a=line[j-1],b=line[j],t=projection(a,b,p.x,p.z)
    const d=Math.hypot(lerp(a.x,b.x,t)-p.x,lerp(a.z,b.z,t)-p.z)*scale
    if(d<best){best=d;hit=i}
   }
  })
  return hit
 }
 const paint:NonNullable<MapHandlers['paint']>=(p,phase,e)=>{
  if(hooks.reviewOnly||!byId('Guide').checked||phase==='start'&&e.shiftKey)return false
  if(phase==='start'){
   drag=-1
   if(!valid())return true
   let found=-1,best=11
   nodes.forEach((q,i)=>{
    const d=Math.hypot(p.x-q.x,p.z-q.z)*scale
    if(d<best){found=i;best=d}
   })
   if(found>=0){
    drag=point=found;seg=Math.max(0,point-1);show()
   }else{
    const hit=segmentHit(p)
    if(hit>=0){
     seg=hit;point=seg+1
     if(e.ctrlKey)insert(p)
     else show()
    }else{
     if(nodes.length>=512){hooks.notice('请另建图层继续绘制，当前河道已达 512 点。','warn');return true}
     if(nodes.length)segments.push(structuredClone(segments.at(-1)??draft))
     nodes.push(p)
     drag=point=nodes.length-1;seg=Math.max(0,point-1)
     changed()
    }
   }
  }else if(drag>=0){
   if(Number.isFinite(p.x)&&Number.isFinite(p.z)&&!same(nodes[drag],p)){
    Object.assign(nodes[drag],p)
    byId('X').value=String(p.x);byId('Z').value=String(p.z)
    coordinates()
    image=undefined
    hooks.change()
   }
   if(phase==='end')drag=-1
  }
  return true
 }

 // Rasterize exact cell ownership once per edit for normal sites. The
 // centreline stays interactive while dragging and on very large sites.
 function footprint(area:Bounds){
  const {width,depth,size}=raster(area)
  if(!segments.length||drag>=0||size>100000||segments.length>100)return
  if(image&&imageX===area.minX&&imageZ===area.minZ&&image.width===width&&image.height===depth)return image
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=depth
  const g=canvas.getContext('2d')!,pixels=g.createImageData(width,depth)
  const start=performance.now()
  try{
   const {wet,banks,bars}=riverLayout(area,route(),()=>{
    if(performance.now()-start>40)throw Error('改用中心线')
   })
   const fill=byId('Fill').checked
   for(const [i,c] of wet){
    const alpha=Math.min(200,100+(c.level-c.bed)*13)
    pixels.data.set(fill?[39,153,228,alpha]:[173,110,67,alpha],i*4)
   }
   for(const [i,b] of banks)pixels.data.set(b.side==='left'?[90,222,158,145]:[248,183,91,155],i*4)
   for(const i of bars.keys())pixels.data.set([239,207,132,240],i*4)
   g.putImageData(pixels,0,0)
   image=canvas;imageX=area.minX;imageZ=area.minZ
   return canvas
  }catch{return}
 }
 const overlay:NonNullable<MapHandlers['overlay']>=(g,{r,x,y,k})=>{
  scale=k
  if(!nodes.length||!byId('Guide').checked||document.querySelector('#ntWorkspace [data-layer="original"].on'))return
  const project=(p:Pair)=>[x+(p.x-r.area.minX+.5)*k,y+(p.z-r.area.minZ+.5)*k] as const
  const path=lines()
  g.save()
  g.beginPath();g.rect(x,y,r.width*k,r.depth*k);g.clip()
  const paintLine=(line:Pair[],width:number,color:string)=>{
   g.beginPath()
   line.forEach((p,i)=>i?g.lineTo(...project(p)):g.moveTo(...project(p)))
   g.strokeStyle=color;g.lineWidth=width;g.stroke()
  }
  if(!$('ntStats').childElementCount){
   const sheet=footprint(r.area)
   if(sheet)g.drawImage(sheet,x,y,r.width*k,r.depth*k)
   else path.forEach((line,i)=>paintLine(line,segments[i].width*k,byId('Fill').checked?'#249ad986':'#ad6e4390'))
  }
  g.textAlign='center';g.textBaseline='middle';g.lineJoin='round'
  g.font='bold 11px "Microsoft YaHei UI"'
  path.forEach((line,i)=>{
   const current=seg===i
   g.lineCap=segments[i].preset==='natural'?'round':'butt'
   paintLine(line,current?5:4,'#122332dc')
   paintLine(line,current?2.5:1.5,current?'#ffd679':'#cbecff')
   const m=(line.length-1)/2,a=line[Math.floor(m-.25)],b=line[Math.ceil(m+.25)]
   const [u,v]=project({x:(a.x+b.x)/2,z:(a.z+b.z)/2}),angle=Math.atan2(b.z-a.z,b.x-a.x)
   if(Math.hypot(line[0].x-line.at(-1)!.x,line[0].z-line.at(-1)!.z)*k<40)return
   g.save();g.translate(u,v);g.rotate(angle)
   g.beginPath();g.moveTo(8,0);g.lineTo(-6,6);g.lineTo(-3,0);g.lineTo(-6,-6);g.closePath()
   g.lineWidth=3;g.strokeStyle='#122332';g.stroke();g.fillStyle=current?'#ffd679':'#e2f6ff';g.fill()
   g.restore()
   if(!current)return
   const offset=Math.max(21,Math.min(74,segments[i].width*k/2+13))
   for(const side of sides){
    const d=side==='Left'?-offset:offset
    const tx=u-Math.sin(angle)*d,ty=v+Math.cos(angle)*d
    g.fillStyle='#14212ff2';g.fillRect(tx-17,ty-10,34,20)
    g.fillStyle=colors[side];g.fillText(side==='Left'?'左岸':'右岸',tx,ty)
   }
  })
  nodes.forEach((p,i)=>{
   const [u,v]=project(p)
   g.beginPath();g.arc(u,v,i===point?10:8,0,Math.PI*2)
   g.fillStyle=i===point?'#ffda79':p.drop?'#99e2ed':'#e4f2ff'
   g.fill();g.lineWidth=1.5;g.strokeStyle='#152332';g.stroke()
   g.fillStyle='#152332';g.fillText(String(i+1),u,v,16)
  })
  g.restore()
 }
 show()
 return {paint,overlay,read}
}
