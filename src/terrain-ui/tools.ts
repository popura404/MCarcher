import {escapeHtml as esc,$} from '../api'
import {field,check,get,icon,input,number,num,pair,select,val} from '../ui'
import {biomeIndex} from '../registry'
import {biomeColor} from '../terrain/tint'
import {toolNames,type NatureRequest} from '../terrain/plan'
import {validateNatureTool,type NatureTool,type RiverPoint,type ShoreSettings,type Outlet,type Stroke} from '../terrain/tools'
import type {Recipe,MaterialMix} from '../terrain/recipe-types'
import type {Project} from '../model'
import type {MapHandlers,Pair} from './map'
import {f,row,button,extent} from './form'

export const actions={brush:'地形与材质笔刷',river:'弯曲河道 · 逐点配方',lake:'封闭湖泊',coast:'海湾与入海口',shore:'沿岸铺设',plants:'植被与林地',biome:'三维群系'}
const modeNames={raise:'抬升',lower:'降低',smooth:'平滑',flatten:'定高整平',grade:'两端定坡',noise:'种子噪声',paint:'涂绘材质'}
type Mode=keyof typeof modeNames
const decimal=(key:string,label:string,n:number,min=0,max=1)=>field(label,input('nt'+key,n,'number','min="'+min+'" max="'+max+'" step="any"'))
function readDecimal(key:string){
 const el=get('nt'+key)
 if(!el.checkValidity()||!Number.isFinite(el.valueAsNumber))throw Error('请核对数值或范围')
 return el.valueAsNumber
}
const yes=(key:string,label:string,v:boolean)=>field(label,check('nt'+key,v))
const flag=(key:string)=>get('nt'+key).checked
const text=(key:string,label:string,v:string)=>field(label,input('nt'+key,v))
const toText=(m?:MaterialMix)=>m?.map(t=>t.state+' @ '+t.weight).join(' | ')??''
const materials=(id:string,label:string,m?:MaterialMix)=>field(label,input('nt'+id,toText(m),'text','placeholder="minecraft:sand @ 1"'),true)
const mix=(id:string):MaterialMix=>val('nt'+id).split('|').map(entry=>{
 const [state,weight='1',...invalid]=entry.split('@').map(s=>s.trim())
 if(!state||invalid.length)throw Error('混合材料请输入 方块 @ 权重，以 | 分隔')
 return {state,weight:Number(weight)}
})
const detail=(name:string,fields:string,open=false)=>'<details'+(open?' open':'')+'><summary>'+name+'</summary>'+fields+'</details>'
const titles=(p:Pair)=>[p.x,p.z].join(' / ')
const states=(id:string,name:string,s:string)=>field(name,input('nt'+id,s),true)
type Start=NatureTool|undefined
type Control=Pair&Partial<Pick<RiverPoint,'width'|'depth'|'bankSlope'|'drop'|'level'>>
function strand(settings?:ShoreSettings,side=true){
 const s=settings
 return pair(f('BankW','岸宽',s?.width??6,1,128),f('BankThick','厚度',s?.thickness??2,1,64))+
  decimal('BankGrade','缓岸上限 °',s?.maxSlope??35,0,90)+
  (side?pair(field('岸侧',select('ntSide',s?.side??'both',{both:'两岸',left:'左岸',right:'右岸'})),
   field('河弯',select('ntBend',s?.bend??'both',{both:'全部',inner:'内弯',outer:'外弯'}))):'')+
  materials('material','缓岸 · 留空使用配方',s?.material)+
  detail('陡岸与浅滩',materials('steep','陡岸 · 留空保留原地貌',s?.steep)+
   (side?materials('inner','内弯',s?.inner)+materials('outer','外弯',s?.outer):'')+
   materials('shallows','浅滩',s?.shallows)+f('Shallow','浅滩水深',s?.shallowDepth??1,1,64))
}

function readShore():ShoreSettings{
 const s:ShoreSettings={width:num('ntBankW'),thickness:num('ntBankThick'),maxSlope:readDecimal('BankGrade'),
  shallowDepth:num('ntShallow'),side:get('ntSide')?val('ntSide') as ShoreSettings['side']:'both',
  bend:get('ntBend')?val('ntBend') as ShoreSettings['bend']:'both'}
 for(const k of ['material','inner','outer','steep','shallows'] as const)if(get('nt'+k)&&val('nt'+k))s[k]=mix(k)
 return s
}
function filter(s?:Extract<NatureTool,{kind:'brush'|'plants'}>){
 return detail('限制高程、坡度与原材料',yes('FilterH','限制高程',!!s?.elevation)+
  pair(f('MinHeight','最低 Y',s?.elevation?.[0]??48,-2048,2047),f('MaxHeight','最高 Y',s?.elevation?.[1]??112,-2048,2047))+
  yes('FilterS','限制坡度',!!s?.slope)+pair(f('MinSlope','最小 °',s?.slope?.[0]??0,0,90),f('MaxSlope','最大 °',s?.slope?.[1]??35,0,90))+
  states('FilterM','原方块 · 多种用 | 分隔',s?.original?.join(' | ')??''))
}
function limits(){
 return {...(flag('FilterH')?{elevation:[num('ntMinHeight'),num('ntMaxHeight')]}:{}),
  ...(flag('FilterS')?{slope:[num('ntMinSlope'),num('ntMaxSlope')]}:{}),
  ...(val('ntFilterM')?{original:val('ntFilterM').split('|').map(t=>t.trim())}:{})}
}
function pointsOf(s:Start):Control[]{
 if(!s)return []
 const points=s.kind==='river'?s.points:s.kind==='brush'?s.path:s.kind==='shore'?s.line:
   s.kind==='lake'||s.kind==='coast'?s.boundary:'stroke' in s?s.stroke?.path:undefined
 return points?.map(p=>({...p}))??[]
}
const pointsInfo='单击添加控制点，拖动移动。按住 Shift 点击可取样。'
type ToolHooks={draw:()=>void;change:()=>void;notice:(s:string)=>void;recipe:()=>Recipe;sample:()=>string|undefined;
 run:(work:()=>Promise<unknown>)=>void;preview:()=>Promise<void>;reviewOnly:boolean}
export function toolForm(project:Project,s:Start,hooks:ToolHooks){
 const form=$('ntToolForm')
 let kind='',nodes:Control[]=[],index=-1,origin:Pair|undefined,active=-1
 let painting=false,cross:Pair|undefined,awaitOrigin=false
 const ids=[...biomeIndex(project.catalog?.biomes)]
 function biome(id='minecraft:river'){
  return field('群系 ID',input('ntQuart',id,'text','list="ntBiomeIDs" spellcheck="false"'),true)+
   '<datalist id="ntBiomeIDs">'+ids.map(id=>'<option value="'+esc(id)+'"></option>').join('')+'</datalist>'+
   '<span id="ntChip"></span>'
 }
 const mode=()=>val('ntMode')
 const brush=()=>kind==='brush'||(kind==='plants'||kind==='biome')&&flag('Local')
 const basin=()=>kind==='lake'||kind==='coast'
 function start(name:string){
  if(!Object.hasOwn(actions,name)){form.innerHTML='';form.hidden=true;kind='';return}
  form.hidden=false;kind=name
  const initial=s?.kind===kind?s:undefined
  const a=extent(),ground=project.ground
  nodes=pointsOf(initial);index=nodes.length-1;active=-1;cross=undefined;awaitOrigin=false
  const seeded=kind==='biome'?'':f('Seed','随机种子',initial&&'seed' in initial?initial.seed??1997:1997,-2147483648,2147483647)
  const stroke=initial?.kind==='brush'?initial:initial&&'stroke' in initial?initial.stroke:undefined
  const region=kind==='brush'?'':yes('Local','仅沿笔触',!!stroke)
  const shape=region+'<div id="ntShape">'+pair(decimal('Radius','半径',stroke?.radius??6,0,256),
   field('形状',select('ntBrushShape',stroke?.shape??'circle',{circle:'圆形',square:'方形'})))+'</div>'
  const points='<div id="ntPoints"></div>'
  let fields=''
  if(kind==='brush'){
   const p=initial?.kind==='brush'?initial:undefined
   fields=field('操作',select('ntMode',p?.mode??'raise',modeNames))+shape+
    pair(decimal('Power','强度',p?.strength??1),decimal('Hard','硬度',p?.hardness??.5))+
    field('衰减',select('ntFalloff',p?.falloff??'smooth',{smooth:'平滑',linear:'线性'}))+
    '<div id="ntMove">'+decimal('Amount','高差',p?.amount??4,0,512)+'</div>'+
    '<div id="ntNoise">'+decimal('Freq','噪声尺度',p?.noiseScale??8,1,512)+'</div>'+
    '<div id="ntFlatten">'+f('TargetY','整平 Y',p?.targetY??ground,-2048,2047)+'</div>'+
    '<div id="ntGrade">'+pair(text('StartY','起点 Y',String(p?.startY??'')),text('EndY','终点 Y',String(p?.endY??'')))+'<p>拖动起终点，留空则取实际高程。</p></div>'+
    '<div id="ntPaint">'+pair(f('Thick','厚度',p?.thickness??1,1,128),f('Offset','下移',p?.offset??0,0,256))+'</div>'+
    materials('PaintMix','混合材料 · 留空沿用原地层',p?.material)+button('Eyedrop','使用当前取样','MapPin')+
    '<p>按住左键绘制一笔，松开试算。Shift 点击取样。混合写法为 minecraft:sand @ 2 | minecraft:gravel @ 1。</p>'+
    points+filter(p)
  }else if(kind==='biome'){
   const p=initial?.kind==='biome'?initial:undefined
   fields=biome(p?.id)+button('TakeBiome','从当前列吸取','MapPin')+
    field('垂直范围',select('ntMode',p?.mode??'surface',{surface:'贴近地表',band:'指定高度带',column:'选区整列'}))+
    '<div id="ntBand">'+pair(f('Bottom','最低 Y',p?.minY??a.minY,-2048,2047),f('Top','最高 Y',p?.maxY??a.maxY,-2048,2047))+'</div>'+
    shape+yes('Required','要求完整覆盖',!!p?.required)+
    '<p>吸附至 4 × 4 × 4 单元，跨选区或保护区跳过。颜色为近似示意，结果按 ID 核验。</p>'+points
  }else if(kind==='plants'){
   const p=initial?.kind==='plants'?initial:undefined
   fields=field('种植',select('ntMode',p?.mode??'tree',{tree:'乔木',shrub:'灌木',grass:'草丛',erase:'擦除',reseed:'局部重种'}))+
    shape+pair(decimal('Density','密度',p?.density??.15),f('Space','间距',p?.spacing??5,1,128))+
    pair(f('Hlow','树高从',p?.height?.[0]??4,2,48),f('Hhigh','至',p?.height?.[1]??6,2,48))+
    f('Crown','树冠半径',p?.crown??2,1,6)+
    states('Trunk','树干',p?.trunk??'minecraft:oak_log[axis=y]')+
    states('Leaves','树冠',p?.leaves??'minecraft:oak_leaves[persistent=true]')+
    materials('Grass','地被混合',p?.grass??[{state:'minecraft:grass',weight:1}])+
    '<p>擦除和重种只处理编辑器种下的植被。可沿笔触限制范围。</p>'+points+filter(p)
  }else if(kind==='shore'){
   const p=initial?.kind==='shore'?initial:undefined
   fields=strand(p)+yes('UseRecipe','使用配方',!!p?.recipe)+
    '<p>单岸或内外弯需在地图上沿水流方向添加参考线。'+pointsInfo+'</p>'+points
  }else{
   const p=initial&&'level' in initial?initial:undefined
   const q=p&&'origin' in p?p:undefined
   origin=q?.origin??{x:Math.floor((a.maxX+a.minX)/2),z:Math.floor((a.maxZ+a.minZ)/2)}
   fields=f('WaterY','水面 Y',p?.level??ground-1,-2048,2047)+
    (basin()?pair(f('LakeD','水深',q?.depth??4,1,128),decimal('Slope','岸坡',q?.bankSlope??1,.05,16))+
     yes('Existing','仅填现有洼地',!!q&&q.depth===undefined)+button('Origin','设置种子点','MapPin'):'')+
    '<p>'+(basin()?'边界自动闭合。':'沿水流方向布点。分段河道与独立护岸请用左侧「河流与水系」。')+pointsInfo+'</p>'+points+
    (kind==='lake'?'':states('Outlet','开放边界 · 例如 east 0 15',p?.outlets?.map(t=>[t.edge,t.min,t.max].join(' ')).join(' | ')??''))+
    yes('Fill','注入源水',p?.fillWater!==false)+materials('Bed','河床材料 · 留空使用配方或黏土',p?.bed)+
    yes('UseRecipe','使用配方',!!p?.recipe)+yes('Bank','铺设岸带',!!p?.shore)+
    '<div id="ntStrand">'+strand(p?.shore,kind==='river')+'</div>'+
    yes('DrawBiome','修改地表群系',!!p?.biome)+'<div id="ntWaterBiome">'+biome(p?.biome)+'</div>'
  }
  form.innerHTML=row(toolNames[kind],fields+seeded)
  function toggle(){
   if(kind==='brush'){
    const m=mode()
    $('ntMove').hidden=!['raise','lower','noise'].includes(m)
    for(const [id,value] of [['Noise','noise'],['Flatten','flatten'],['Grade','grade'],['Paint','paint']])$('nt'+id).hidden=m!==value
   }
   if(kind==='biome')$('ntBand').hidden=mode()!=='band'
   if(kind==='plants'||kind==='biome')$('ntShape').hidden=!flag('Local')
   if(basin()||kind==='river'){
    $('ntStrand').hidden=!flag('Bank')
    $('ntWaterBiome').hidden=!flag('DrawBiome')
   }
   if(get('ntQuart')){
    const id=val('ntQuart')
    $('ntChip').textContent=ids.includes(id)?'目录已注册 · 预览近似色':'目录未知，请导入目标环境'
    $('ntChip').style.setProperty('--chip','#'+biomeColor(id).toString(16).padStart(6,'0'))
   }
   hooks.draw()
  }
  form.oninput=toggle
  for(const key of ['ntMode','ntLocal'])if(get(key))get(key).onchange=()=>{
   if(key==='ntLocal'&&!flag('Local')){nodes=[];index=-1}
   if(key==='ntMode'&&kind==='brush'&&mode()==='grade'&&nodes.length>2){
    nodes=[nodes[0],nodes.at(-1)!];index=1
   }
   showPoints();toggle()
  }
  if(kind==='brush')$('ntEyedrop').onclick=()=>{
   const state=hooks.sample()
   if(!state){hooks.notice('请按住 Shift 点击地图，再从右侧选取材料');return}
   get('ntPaintMix').value=state+' @ 1';hooks.change()
  }
  if(kind==='biome')$('ntTakeBiome').onclick=()=>{
   const id=$('ntProbe').querySelector<HTMLButtonElement>('button.on')?.dataset.biome
   if(!id){hooks.notice('请点击地图，再从右侧选取群系所在高度');return}
   get('ntQuart').value=id;hooks.change();toggle()
  }
  if(basin())$('ntOrigin').onclick=()=>{
   awaitOrigin=true;hooks.notice('在水体内部点击种子点')
  }
  showPoints();toggle()
 }
 function showPoints(){
  const holder=$('ntPoints')
  if(!holder)return
  const p=nodes[index],river=kind==='river'
  const vertices=kind==='shore'||basin()||river||kind==='brush'&&mode()==='grade'
  holder.innerHTML=(basin()?'<p>种子点 '+titles(origin!)+'</p>':'')+
   (p&&vertices?field('控制点',select('ntPoint',index,Object.fromEntries(nodes.map((q,i)=>[i,(i+1)+' · '+titles(q)]))))+
    pair(f('PointX','X',p.x),f('PointZ','Z',p.z))+
    (river?pair(decimal('WidthAt','宽度',p.width??12,2,512),f('DepthAt','水深',p.depth??4,1,128))+
      decimal('SlopeAt','岸坡',p.bankSlope??1,.05,16)+yes('Drop','设置跌水口',!!p.drop)+
      f('LevelAt','下游 Y',p.level??Number(get('ntWaterY').value),-2048,2047):''):'')+
   (nodes.length?pair(button('RemovePoint',vertices?'移除该点':'退一步','Minus'),button('ClearPath','清空路径','Trash2')):'')
  if(get('ntPoint')){
   get('ntPoint').onchange=()=>{index=Number(val('ntPoint'));showPoints();hooks.draw()}
   for(const [k,v] of Object.entries({PointX:'x',PointZ:'z',WidthAt:'width',DepthAt:'depth',LevelAt:'level',SlopeAt:'bankSlope'})){
    const el=get('nt'+k)
    if(el)el.oninput=()=>{if(el.checkValidity()&&Number.isFinite(el.valueAsNumber))Object.assign(p,{[v]:el.valueAsNumber})}
   }
   if(river)get('ntDrop').onchange=()=>{p.drop=flag('Drop');p.level=num('ntLevelAt');hooks.draw()}
  }
  if(nodes.length){
   $('ntRemovePoint').onclick=()=>{nodes.splice(index,1);index=Math.min(index,nodes.length-1);showPoints();hooks.change()}
   $('ntClearPath').onclick=()=>{nodes=[];index=-1;showPoints();hooks.change()}
  }
 }
 function read(){
  if(!kind)throw Error('未选择工具')
  const bad=form.querySelector<HTMLInputElement>('input:invalid')
  if(bad){bad.reportValidity();throw Error('工具参数越界，请核对数值')}
  const path=nodes.map(({x,z})=>({x,z}))
  const stroke=brush()?{path,radius:readDecimal('Radius'),shape:val('ntBrushShape')}:undefined
  if(stroke&&!path.length)throw Error('请先在图上绘制一笔')
  const seed=get('ntSeed')?num('ntSeed'):1997
  const data:Record<string,unknown>={kind}
  if(kind==='brush'){
   Object.assign(data,stroke,{mode:mode(),seed,strength:readDecimal('Power'),hardness:readDecimal('Hard'),falloff:val('ntFalloff')},limits())
   if(['raise','lower','noise'].includes(mode()))data.amount=readDecimal('Amount')
   if(mode()==='noise')data.noiseScale=readDecimal('Freq')
   if(mode()==='flatten')data.targetY=num('ntTargetY')
   if(mode()==='grade'){
    if(val('ntStartY'))data.startY=Number(val('ntStartY'))
    if(val('ntEndY'))data.endY=Number(val('ntEndY'))
   }
   if(mode()==='paint')Object.assign(data,{offset:num('ntOffset'),thickness:num('ntThick')})
   if(val('ntPaintMix'))data.material=mix('PaintMix')
  }else if(kind==='plants'){
   Object.assign(data,{mode:mode(),seed,density:readDecimal('Density'),spacing:num('ntSpace'),
    height:[num('ntHlow'),num('ntHhigh')],crown:num('ntCrown'),trunk:val('ntTrunk'),
    leaves:val('ntLeaves'),grass:mix('Grass'),stroke},limits())
  }else if(kind==='biome'){
   Object.assign(data,{mode:mode(),id:val('ntQuart'),stroke,required:flag('Required')})
   if(mode()==='band')Object.assign(data,{minY:num('ntBottom'),maxY:num('ntTop')})
  }else{
   data.seed=seed
   if(flag('UseRecipe'))data.recipe=hooks.recipe()
   if(kind==='shore')Object.assign(data,readShore(),path.length?{line:path}:{})
   else{
    data.level=num('ntWaterY');data.fillWater=flag('Fill')
    if(flag('Bank'))data.shore=readShore()
    if(flag('DrawBiome'))data.biome=val('ntQuart')
    if(val('ntBed'))data.bed=mix('Bed')
    if(kind!=='lake'&&val('ntOutlet'))data.outlets=val('ntOutlet').split('|').map(entry=>{
     const [edge,min,max,...extra]=entry.trim().split(/[,，\s]+/)
     if(extra.length)throw Error('出口需依次填写边界、起点和终点')
     return {edge,min:Number(min),max:Number(max)}
    })
    if(basin()){
     Object.assign(data,{origin,boundary:path,bankSlope:readDecimal('Slope')})
     if(!flag('Existing'))data.depth=num('ntLakeD')
    }else data.points=nodes.map(({level,...p})=>p.drop?{...p,level}:p)
   }
  }
  return {area:extent(),spec:validateNatureTool(data,project.catalog)}
 }
 let scale=1
 const paint:MapHandlers['paint']=(p,phase,e)=>{
  if(!kind||hooks.reviewOnly||phase==='start'&&e.shiftKey)return false
  const free=brush()
  if(!free&&(kind==='biome'||kind==='plants'))return false
  if(phase==='start'){
   hooks.change()
   if(awaitOrigin){origin=p;awaitOrigin=false;showPoints();hooks.draw();return true}
   if(free){
    nodes=[p];index=0;painting=true;cross=p
   }else{
    const prev=nodes[index]
    const found=nodes.findIndex(q=>Math.hypot(q.x-p.x,q.z-p.z)*scale<=10)
    if(found>=0)index=found
    else{
     const next=kind==='river'?{...p,width:prev?.width??12,depth:prev?.depth??4,bankSlope:prev?.bankSlope??1}:p
     nodes.push(next);index=nodes.length-1
    }
    active=index
   }
   showPoints()
  }else if(phase==='move'){
   if(active>=0){Object.assign(nodes[active],p);showPoints()}
   else if(painting){
    cross=p
    if(kind==='brush'&&mode()==='grade'){nodes[1]=p;index=1}
    else if((p.x!==nodes[index]?.x||p.z!==nodes[index]?.z)&&nodes.length<2048){nodes.push(p);index++}
   }
  }else{
   const auto=painting;active=-1;painting=false
   if(auto){
    cross=undefined
    if(Number.isFinite(p.x)&&p.x!==undefined&&(p.x!==nodes[index].x||p.z!==nodes[index].z)){
     if(kind==='brush'&&mode()==='grade'){nodes[1]=p;index=1}
     else if(nodes.length<2048){nodes.push(p);index++}
    }
    showPoints();hooks.run(hooks.preview)
   }
  }
  return true
 }
 const overlay:MapHandlers['overlay']=(g,m)=>{
  if(!kind)return
  scale=m.k
  const {r,x,y,k}=m
  const project=(p:Pair)=>[x+(p.x-r.area.minX+.5)*k,y+(p.z-r.area.minZ+.5)*k] as const
  g.save()
  g.beginPath();g.rect(x,y,r.width*k,r.depth*k);g.clip()
  g.lineJoin='round';g.lineCap='round'
  const free=brush()
  if(nodes.length&&!free){
   g.beginPath()
   nodes.forEach((p,i)=>i?g.lineTo(...project(p)):g.moveTo(...project(p)))
   if(basin())g.closePath()
   g.lineWidth=4;g.strokeStyle='#18212d';g.stroke()
   g.lineWidth=2;g.strokeStyle='#dcefff';g.stroke()
   g.font='bold 11px "Segoe UI"';g.textAlign='center'
   nodes.forEach((p,i)=>{
    const [x,y]=project(p)
    g.beginPath();g.arc(x,y,9,0,2*Math.PI)
    g.fillStyle=i===index?'#ffe08d':'#d6eaff';g.fill()
    g.strokeStyle='#18222e';g.lineWidth=1.5;g.stroke()
    g.fillStyle='#192637';g.fillText(String(i+1),x,y+4)
   })
  }
  if(basin()&&origin){
   const [cx,cy]=project(origin)
   g.lineWidth=3;g.strokeStyle='#ffe08d'
   g.beginPath();g.moveTo(cx-6,cy);g.lineTo(cx+6,cy);g.moveTo(cx,cy-6);g.lineTo(cx,cy+6);g.stroke()
  }
  if(free&&nodes.length){
   const radius=Number(get('ntRadius').value),square=val('ntBrushShape')==='square'
   const path=()=>{g.beginPath();g.moveTo(...project(nodes[0]));for(const p of nodes)g.lineTo(...project(p))}
   if(painting){
    path();g.strokeStyle='#79c4ff66';g.lineWidth=Math.max(1,(radius*2+1)*k)
    if(square)g.lineCap='square'
    g.stroke()
   }
   path();g.strokeStyle='#f2e5aa';g.lineWidth=1.5;g.stroke()
   if(cross){
    const [u,v]=project(cross),d=(radius+.5)*k
    g.beginPath()
    if(square)g.rect(u-d,v-d,d*2,d*2)
    else g.arc(u,v,d,0,Math.PI*2)
    g.lineWidth=3;g.strokeStyle='#172433';g.stroke()
    g.lineWidth=1.5;g.strokeStyle='#ffe98a';g.stroke()
   }
  }
  g.restore()
 }
 return {start,read,paint,overlay}
}
