import {type FloorPlan,type DetailBox,FLOOR_HEIGHT} from '../engine/model.ts'
import {canonicalState,transformState} from '../engine/states.ts'
import {floorLayout} from '../engine/buildings.ts'
import {valid,type Project,type Item,type Building} from './model'
import {groupItems,updateGroup} from './assembly'
import {checkLinkedPlacement,linked} from './editor-assembly'
import {facades,crowns,uses,finishes,recipes,defaultTrim,copyLabels,applyRecipe,changeFloor,copyLevels,type Recipe,type CopyPart} from './architecture'
import {type BuildingAudit} from './building-audit'
import {type BuildingDrawing,type Side} from './building-drawing'
import {paintDrawing,locate,type Sheet,type Fit} from './building-canvas'
import {dropAt,placementIssue,shiftPiece,type Grab} from './fitout-edit'
import {previewProposal,isPreviewing} from './proposal-preview'
import type {Viewport} from './viewport'
import {baseBlocks,stateResolver} from './registry'
import {$,escapeHtml as esc} from './api'
import {icon,modal,dialog,select,pair,input,field,number,check,badge,fail,materials,section,buildingAngle,bindBuildingAngle,angleValue} from './ui'

type Pane='base'|'level'|'details'
type Layout='both'|'elevation'|'plan'|'roof'|'audit'
const sheets:Sheet[]=['elevation','plan','roof']
const captions={elevation:'立面',plan:'平面',roof:'屋顶'}
const apartmentUses={auto:uses.auto,apartment:uses.apartment}
const sides={front:'正立面',right:'右立面',back:'背立面',left:'左立面'}
const viewModes={both:'双图',elevation:'立面',plan:'楼层平面',roof:'屋顶',audit:'通行检查'}
const tabs={base:'整栋',level:'本层',details:'摆件'}
const button=(cmd:string,text:string,ic='',cls='',disabled=false)=>
 '<button type="button" data-arch="'+esc(cmd)+'" class="'+cls+'" '+(disabled?'disabled':'')+'>'+(ic?icon(ic):'')+esc(text)+'</button>'
const bar=(prefix:string,group:Record<string,string>,active:string)=>Object.entries(group)
 .map(([key,title])=>button(prefix+':'+key,title,'',active===key?'on':'')).join('')
function mat(k:string,label:string,s:string,placeholder:string){
 return field(label,'<span class="archMat">'+badge(s||placeholder||'minecraft:stone')+
  input(k,s,'text','list="archMaterials" placeholder="'+esc(placeholder||'随配色')+'" maxlength="256" spellcheck="false" title="'+esc(s||placeholder||'自动')+'"')+'</span>')
}
function count(k:string,label:string,n:number,min:number,max:number){
 return field(label,number(k,n,min,max))
}
const compact=(s:string)=>materials[s]||materials[s.split('[')[0]]||s.split('[')[0].split(':').pop()||s
const stateOf=(v:string)=>v==='yes'?true:v==='no'?false:v===''?undefined:v
const fitting=(v?:boolean)=>v===undefined?'':v?'yes':'no'
const control=(k:string)=>$('archStudio').querySelector<HTMLInputElement>('[data-field="'+k+'"]')!
const numberAt=(k:string)=>{
 const input=control(k)
 if(!input.checkValidity()||!Number.isSafeInteger(input.valueAsNumber))throw Error('请输入 '+input.min+' 至 '+input.max+' 的整数')
 return input.valueAsNumber
}
const program=(b:Building,i:number)=>{
 const use=b.floorPlans?.[i]?.use??b.use??'auto'
 if(use!=='auto')return uses[use]
 if(b.style==='warehouse')return i?'办公翼':'仓储大厅'
 if(b.style==='residential')return '住宅'
 return i?'商铺上层':'商铺'
}
function auditPanel(a:BuildingAudit){
 const list=a.complete?'<table><thead><tr><th>楼层</th><th>地板 Y</th><th>可达 / 净空</th><th>通行内门</th><th>上行梯道</th><th>窗材</th><th>灯具</th></tr></thead><tbody>'+
  a.levels.map(l=>'<tr><td>'+button('jump:'+l.index,(l.index+1)+'F','Layers2')+'</td><td>'+l.y+'</td><td>'+l.reachable+' / '+l.walkable+'</td><td>'+
    (l.doors?l.reachableDoors+' / '+l.doors:'—')+'</td><td>'+(l.stairs?l.reachableStairs+' / '+l.stairs:'—')+'</td><td>'+l.windows+'</td><td>'+l.lights+'</td></tr>').join('')+'</tbody></table>':''
 return '<h3>从主入口检查全楼</h3><p>'+esc(a.scope)+'</p>'+
  a.checks.map(c=>'<div class="archCheck '+(c.pass?'':'warn')+'">'+icon(c.pass?'Check':'CircleHelp')+'<b>'+esc(c.title)+'</b><span>'+esc(c.detail)+'</span></div>').join('')+list+
  (a.issues.length?'<h3>需要查看的位置</h3>'+a.issues.slice(0,20).map(i=>'<div class="archIssue">'+button('jump:'+i.index,(i.index+1)+' 层','LocateFixed')+'<span>('+[i.at.x,i.at.y,i.at.z].join(', ')+')　'+esc(i.detail)+'</span></div>').join(''):'')
}

function whole(b:Building){
 const shop=b.assembly?.recipe==='shop-house'
 return (shop?section('联动商住楼','<p>图纸展示住宅主体。请在地图预览中查看四铺门面、阳台和屋檐。解除关联后可更换整楼方案。</p>'):
  section('整楼方案','<div class="row">'+select('recipe','exchange',recipes)+button('recipe','套用','','bordered')+'</div>'+
   '<small>替换外观、配色、分层与摆件，保留占地和层数。可撤销。</small>'))+
  section('地图朝向',buildingAngle(b.rotation,shop)+'<small>图纸按正门朝下绘制。点“在地图预览”查看旋转后的实际方块。</small>')+
  section('立面与屋顶',field('窗型',select('facade',b.facade??'classic',facades))+
   count('bay','开间',b.bay??5,3,9)+field('屋顶',select('crown',b.crown??'classic',crowns))+
   mat('wall','外墙',b.wall,'')+mat('trim','收边',b.trim??'',defaultTrim)+mat('glass','窗材',b.glass,'')+mat('roof','屋面',b.roof,''))+
  section('标准层',field('用途',select('use',b.use??'auto',shop?apartmentUses:uses))+field('配色',select('finish',b.finish??'auto',finishes))+
   mat('floor','地板',b.floor,'')+mat('partition','隔墙',b.partition??'','')+
   pair(field('自动陈设',check('furnished',b.furnished)),field('隔断',check('split',b.split)))+
   '<small>单独设置的楼层优先。'+(b.style==='warehouse'?'仓库只为办公翼分层，主厅保持挑空。':'')+'</small>')
}
function local(b:Building,i:number){
 const a=floorLayout(b,i),q=b.floorPlans?.[i]??{}
 const inherit=(fallback:string,options:Record<string,string>)=>({'':'整栋 · '+fallback,...options})
 const yn=(fallback:boolean)=>inherit(fallback?'开启':'关闭',{yes:'开启',no:'关闭'})
 const splits=b.split&&(i>0||b.style==='residential')
 const shop=b.assembly?.recipe==='shop-house',retail=shop&&i===0
 const first=shop?2:1
 return section('第 '+(i+1)+' 层 · Y '+(b.y+i*FLOOR_HEIGHT),
  (retail?'<p>首层固定为零售商铺，保留四铺门洞和住宅入口，关闭自动陈设与隔断。</p>':field('用途',select('use',q.use??'',inherit(uses[b.use??'auto'],shop?apartmentUses:uses))))+
  field('配色',select('finish',q.finish??'',inherit(finishes[b.finish??'auto'],finishes)))+
  field('窗型',select('facade',q.facade??'',inherit(facades[b.facade??'classic'],facades)))+
  mat('floor','地板',q.floor??'',b.floor)+mat('partition','隔墙',q.partition??'',b.partition??'')+
  (retail?'':field('自动陈设',select('furnished',fitting(q.furnished),yn(b.furnished)))+
  (a.kind!=='none'?field('隔断',select('split',fitting(q.split),yn(splits))):'<p>进深不足 13 格，保留开放空间。</p>'))+
  (a.split?pair(count('partitionOffset','墙偏移',a.partitionOffset,...a.partitionRange),count('doorOffset','门偏移',a.doorOffset,...a.doorRange)):'')+
  '<small>材质留空会沿用整栋设置。手工摆件独立保留。</small>'+
  (retail?'':button('inherit','恢复本层默认 · 含手工摆件','Undo2','wide bordered',!Object.keys(q).length)))+
  (b.floors>first&&!retail?section('把本层复制到',field('范围',select('copyMode','all',copyLabels))+
    pair(count('from','从',i===b.floors-1?first:i+2,first,b.floors),count('to','至',i===b.floors-1?i:b.floors,first,b.floors))+
    '<p>批量替换所选内容，含起止楼层，跳过来源层。继承项仍随整楼变化。</p>'+
    button('repeat','批量复制','Copy','wide bordered')):'')
}

function objects(b:Building,i:number,selected:number,tool:string,pen:string,y:number,Y:number){
 const boxes=b.floorPlans?.[i]?.details||[],item=boxes[selected]
 return section('本层手工摆件 · '+boxes.length+' / 128',
  '<div class="row">'+bar('tool',{select:'选择',paint:'放置',...(item?{copy:'复制放置'}:{})},tool)+'</div>'+
  mat('pen','方块',pen,'')+pair(count('low','底高',y,1,4),count('high','顶高',Y,1,4))+
  '<p>'+(tool==='copy'?'点目标区域左上角放下副本。按 Esc 取消复制。':tool==='paint'?'单击放置一格，拖出矩形批量放置。高度相对本层地板。':'拖动摆件或用方向键移动。Alt 拖动复制，Shift 拖动锁定横向或纵向。')+'</p>'+
  '<div class="row">'+button('turn','旋转朝向','RotateCw','bordered')+button('applyItem','更新所选','Check','bordered',!item)+'</div>')+
  (item?section('摆件 '+(selected+1)+' · 局部位置',
   pair(count('minx','X₁',item[0],1,b.width-2),count('minz','Z₁',item[2],1,b.depth-2))+
   pair(count('maxx','X₂',item[3],1,b.width-2),count('maxz','Z₂',item[5],1,b.depth-2))+
   button('delete','删除所选摆件','Trash2','wide bordered danger')):'')+
  section('摆件列表',boxes.map((a,i)=>'<button class="archPiece '+(i===selected?'on':'')+'" data-arch="piece:'+i+'"><span>'+badge(a[6])+esc(compact(a[6]))+'</span><small>'+a.slice(0,3).join(', ')+'</small></button>').join('')||
    '<p>本层还没有手工摆件。自动生成的家具可在本层设置中关闭。</p>')
}
export function designBuilding(vp:Viewport,project:Project,original:Building,start:number,commit:(next:Building)=>void){
 let b=original,level=Math.max(0,Math.min(start,b.floors-1)),selected=-1,tool='select'
 let pane:Pane='base',mode:Layout='both',side:Side='front',pen='minecraft:bookshelf',low=1,high=1
 let result:BuildingDrawing|undefined,report:BuildingAudit|undefined,requested=0,version=0
 const fit:Partial<Record<Sheet,Fit>>={}
 let tracking:Grab|undefined,running=false
 let queued:()=>void=()=>{}
 const back:Building[]=[],next:Building[]=[]
 const catalog=project.catalog?.blocks||[]
 const registered=new Map([...baseBlocks,...catalog].map(a=>[a.id,a]))
 const resolve=stateResolver(catalog)
 const blockIds=Object.keys(materials)
 const worker=new Worker('building-worker.js')
 const sheet=(kind:Sheet)=>'<section class="archPage" data-page="'+kind+'"><div><b id="title-'+kind+'"></b>'+
  (kind==='elevation'?select('side',side,sides):'<small id="hint-'+kind+'"></small>')+
  '</div><canvas id="draw-'+kind+'" aria-label="'+captions[kind]+'"></canvas>'+(kind==='plan'?'<span hidden id="archGhost"></span>':'')+'</section>'
 dialog('整楼设计 · '+original.name.slice(0,50),
  '<div id="archStudio"><div class="archLevels"><h3>楼层<span id="levelTotal"></span></h3><div id="floorStack" class="scroll"></div><small>圆点标记单独设置的楼层</small></div>'+
  '<div class="archCenter"><div class="archStrip"><div id="drawingTabs"></div><span class="row" id="draftHistory"></span></div>'+
  '<div id="drawingArea">'+sheets.map(sheet).join('')+'<div class="scroll" id="archAudit" hidden></div></div>'+
  '<div class="archHint"><span id="archReadout"></span><span id="archResult"></span></div></div>'+
  '<div class="archOptions"><div id="editTabs" class="tabs"></div><div id="archFields" class="scroll"></div><datalist id="archMaterials"></datalist></div></div>',
  '应用设计',()=>{if(b!==original)commit(b)},
  '<span id="archNotice">修改仅在本窗口内生效，应用后可整体撤销。</span>'+button('preview','在地图预览','Eye','bordered'))
 const ghost=$('archGhost')
 const studio=$('archStudio'),right=$('archFields'),stack=$('floorStack')
 const accept=modal.querySelector<HTMLButtonElement>('[data-do=accept]')!
 const abort=new AbortController(),listen={signal:abort.signal}
 const focusKey=(k:string)=>modal.querySelector<HTMLButtonElement>('[data-arch="'+k+'"]')!
 const stage=(kind:Sheet)=>$<HTMLCanvasElement>('draw-'+kind)
 function note(s='修改仅在本窗口内生效，应用后可整体撤销。'){
  $('archNotice').textContent=s
 }
 function showError(err:unknown){
  fail(err)
  accept.disabled=true
 }
 function clearError(){$('dialogError').textContent='';accept.disabled=b===original}
 function material(s:string){
  const state=canonicalState(s)
  const id=state.split('[')[0]
  if(!Object.hasOwn(materials,id))throw Error('找不到 '+id+'，请先在素材中导入')
  if(registered.get(id)?.blockEntity)throw Error('此方块含方块实体，请换用普通方块')
  if(/^minecraft:(air|cave_air|void_air|structure_block|structure_void|(?:chain_|repeating_)?command_block|jigsaw)$/.test(id))throw Error('建筑需要可施工的非空气材料')
  resolve(state)
  return state
 }
 function suggestions(q:string){
  const rows=[]
  const query=q.trim().toLowerCase()
  for(const id of blockIds){
   const name=materials[id]
   if(query&&!id.includes(query)&&!name.toLowerCase().includes(query)||registered.get(id)?.blockEntity)continue
   rows.push('<option value="'+esc(id)+'">'+esc(name)+'</option>')
   if(rows.length>=54)break
  }
  $('archMaterials').innerHTML=rows.join('')
 }
 function draw(){
  if(!result||isPreviewing())return
  for(const k of sheets){
   if(mode===k||mode==='both'&&k!=='roof')fit[k]=paintDrawing(stage(k),result,b,k,selected)
  }
 }
 function defaultStatus(){
  $('archReadout').textContent=mode==='audit'?'检查当前建筑，不含原存档与周围物体':
   pane==='details'&&tool==='paint'?'在平面拖出摆件范围 · 局部 Y '+low+' 至 '+high:
   pane==='details'&&tool==='copy'?'复制摆件 · 点击放置 · Esc 取消':
   pane==='details'&&selected>=0?'拖动移动 · Alt 拖动复制 · 方向键微调 · 金线表示方块朝向':
   '局部坐标 · 正门在图下方 · 悬停查看方块'
 }
 function updateChecks(){
  const r=report
  if(!r)return
  const n=r.checks.filter(c=>c.pass).length
  const label=r.complete?'通达 '+r.reachableFloors+' / '+b.floors+' 层 · 检查 '+n+' / '+r.checks.length:'体量较大 · 查看范围'
  $('archResult').innerHTML=button('view:audit',label,n===r.checks.length?'ShieldCheck':'CircleHelp',n===r.checks.length?'ok':'warn')
  $('archAudit').innerHTML=auditPanel(r)
 }
 function display(){
  const layer=b.floorPlans?.[level]
  $('drawingTabs').innerHTML=bar('view',viewModes,mode)
  $('drawingArea').dataset.mode=mode
  $('archAudit').hidden=mode!=='audit'
  $('draftHistory').innerHTML=button('undo','撤销','Undo2','',!back.length)+button('redo','重做','Redo2','',!next.length)
  for(const kind of sheets)stage(kind).parentElement!.hidden=mode!==kind&&(mode!=='both'||kind==='roof')
  $('title-elevation').textContent=facades[layer?.facade??b.facade??'classic']
  $('title-plan').textContent=(level+1)+'F · '+program(b,level)
  $('hint-plan').textContent=b.width+' × '+b.depth+' 格 · 地板 Y '+(b.y+level*5)
  $('title-roof').textContent=crowns[b.crown??'classic']
  $('hint-roof').textContent='顶面 · 高度范围 '+(b.y+b.floors*5)+' 至 '+(b.y+b.floors*5+2)
  ghost.hidden=true
  stage('plan').style.cursor=pane==='details'&&tool!=='select'?'crosshair':'pointer'
  defaultStatus()
  draw()
 }
 function refresh(){
  studio.setAttribute('aria-busy','true')
  $('archResult').textContent='正在更新图纸…'
  $('archAudit').textContent='正在检查建筑…'
  const input={b,index:level,version,side,roof:mode==='roof',serial:++requested}
  // Holding an arrow key on a large building never queues dozens of audits.
  queued=()=>{running=true;worker.postMessage(input)}
  if(!running)queued()
 }
 worker.onmessage=({data})=>{
  running=false
  if(!studio.isConnected||abort.signal.aborted)return
  if(requested!==data.serial){queued();return}
  studio.setAttribute('aria-busy','false')
  if(data.error){showError(data.error);return}
  result=data.out;report=data.audit
  draw();updateChecks()
 }
 worker.onerror=()=>showError('图纸计算失败，请关闭后重新打开')
 function renderFields(top=false){
  const y=top?0:right.scrollTop
  $('editTabs').innerHTML=bar('pane',tabs,pane)
  right.innerHTML=pane==='base'?whole(b):pane==='level'?local(b,level):objects(b,level,selected,tool,pen,low,high)
  bindBuildingAngle(right)
  right.scrollTop=y
 }
 const floor=()=>b.floorPlans?.[level]??{}
 const pieces=()=>floor().details??[]
 function renderAll(top=false){
  $('levelTotal').textContent=b.floors+' 层'
  stack.innerHTML=Array.from({length:b.floors},(_,n)=>{
   const i=b.floors-1-n
   return '<button type="button" data-arch="floor:'+i+'" class="archLevel'+(i===level?' on':'')+'" aria-pressed="'+(i===level)+'">'+
    '<b>'+(i+1)+'F</b><span>'+esc(program(b,i))+'</span>'+(Object.keys(b.floorPlans?.[i]??{}).length?'<i></i>':'')+'</button>'
  }).join('')
  focusKey('floor:'+level).scrollIntoView({block:'nearest'})
  result=undefined;report=undefined
  renderFields(top);display();refresh()
 }
 function write(value:Building,message?:string){
  valid(value)
  back.push(b)
  if(back.length>64)back.shift()
  next.length=0;b=value;version++
  if(selected>=pieces().length)selected=-1
  clearError();note(message);renderAll()
 }
 function changeLevel(value:FloorPlan,message?:string){
  write(changeFloor(b,level,value),message)
 }
 function updatePiece(a:DetailBox,slot:number){
  const items=pieces().slice()
  if(slot<0)slot=items.length
  items[slot]=a
  const dst=changeFloor(b,level,{...floor(),details:items})
  valid(dst)
  selected=slot;pen=a[6];low=a[1];high=a[4]
  if(tool==='copy')tool='select'
  write(dst,'已更新第 '+(level+1)+' 层的手工摆件')
 }
 function undo(redo=false){
  const from=redo?next:back,to=redo?back:next,value=from.pop()
  if(value){
   to.push(b);b=value;version++;selected=-1;tool='select'
   clearError();note(redo?'已重做本窗修改':'已撤销本窗修改')
   renderAll()
  }
 }
 function choosePiece(index:number){
  const a=pieces()[index]
  if(!a)return
  selected=index;pen=a[6];low=a[1];high=a[4];tool='select';pane='details'
  renderFields(true);display()
 }
 function go(i:number,jump=false){
  if(!Number.isSafeInteger(i)||i<0||i>=b.floors)return
  if(jump||mode==='audit'||mode==='roof')mode='plan'
  level=i;selected=-1;tool='select';pane='level'
  clearError();note();renderAll(true)
 }
 function changed(input:HTMLInputElement){
  if(!input.dataset.field)return
  const k=input.dataset.field
  if(k==='rotation'){write({...b,rotation:angleValue(input)});return}
  if(k==='side'){side=input.value as Side;refresh();return}
  if(['copyMode','from','to','recipe','minx','minz','maxx','maxz'].includes(k))return
  if(pane==='details'){
   if(k==='pen')pen=material(input.value)
   else if(k==='low')low=numberAt(k)
   else if(k==='high')high=numberAt(k)
   if(input.value&&k==='pen')input.previousElementSibling?.remove(),input.insertAdjacentHTML('beforebegin',badge(pen))
   defaultStatus()
   return
  }
  const value=input.type==='checkbox'?input.checked:input.type==='number'?numberAt(k):
    input.type==='text'?(input.value.trim()?material(input.value):undefined):stateOf(input.value)
  if(pane==='base'){
   if(value===undefined&&!['trim','partition'].includes(k))throw Error('请选择建筑材料')
   const changed={...b,[k]:value}
   if(k==='use'||k==='finish')delete changed.autoLayout
   write(changed)
  }else changeLevel({...floor(),[k]:value})
 }
 function command(raw:string){
  clearError()
  const [key,arg]=raw.split(':')
  if(key==='floor'||key==='jump')return go(Number(arg),key==='jump')
  if(key==='view'){
   mode=arg as Layout
   display()
   if(mode==='roof'&&!result?.roof)refresh()
  }else if(key==='pane'){
   pane=arg as Pane
   if(pane!=='details')selected=-1
   if(pane==='details'&&mode!=='both')mode='plan'
   tool=pane==='details'&&selected<0?'paint':'select'
   renderFields(true);display()
  }else if(key==='undo'||key==='redo')undo(key==='redo')
  else if(key==='tool'){
   tool=arg
   if(tool==='paint')selected=-1
   if(mode!=='both')mode='plan'
   renderFields();display()
  }else if(key==='piece'){
   if(mode!=='both')mode='plan'
   choosePiece(Number(arg))
  }else if(key==='delete'&&selected>=0){
   const items=pieces().filter((_,i)=>i!==selected)
   selected=-1;tool='select'
   changeLevel({...floor(),details:items.length||b.assembly?.recipe==='shop-house'?items:undefined})
  }else if(key==='turn'){
   pen=transformState(material(control('pen').value),90)
   control('pen').value=pen
   note('已转动待放方块。修改现有摆件请点“更新所选”。')
  }else if(key==='applyItem'&&selected>=0){
   updatePiece([numberAt('minx'),numberAt('low'),numberAt('minz'),numberAt('maxx'),numberAt('high'),numberAt('maxz'),material(control('pen').value)],selected)
  }else if(key==='inherit')changeLevel({},'已恢复第 '+(level+1)+' 层默认设置')
  else if(key==='recipe'){
   const recipe=control('recipe').value as Recipe
   write(applyRecipe(b,recipe),'已套用'+recipes[recipe]+'，尚未写入工程')
   control('recipe').value=recipe
  }else if(key==='repeat'){
   const a=numberAt('from'),z=numberAt('to'),part=control('copyMode').value as CopyPart
   if(a===level+1&&a===z)throw Error('请选择来源层之外的目标楼层')
   write(copyLevels(b,level,a-1,z-1,part),'已复制至第 '+a+' 至 '+z+' 层 · '+copyLabels[part])
  }else if(key==='preview'){
   if(vp.project!==project)throw Error('工程已经改变，请重新打开整楼设计')
   const show={...b,hidden:false}
   const objects:Item[]=updateGroup(project,show)
   if(linked(show))checkLinkedPlacement(project,groupItems(objects,show),vp.world)
   previewProposal(vp,project,objects,{building:true,cut:pane!=='base'&&mode!=='roof'?b.y+level*5+4:undefined})
  }
 }
 modal.addEventListener('click',ev=>{
  const target=(ev.target as HTMLElement).closest<HTMLButtonElement>('[data-arch]')
  if(!target||isPreviewing())return
  try{command(target.dataset.arch!)}catch(e){fail(e)}
 },listen)
 studio.onchange=e=>{try{clearError();changed(e.target as HTMLInputElement)}catch(err){showError(err);renderFields()}}
 right.oninput=e=>{
  const el=e.target as HTMLInputElement
  if(el.type==='text')suggestions(el.value)
 }
 right.addEventListener('focusin',e=>{
  const el=e.target as HTMLInputElement
  if(el.type==='text'){el.select();suggestions('')}
 },listen)
 function cancelDrag(){
  tracking=undefined;ghost.hidden=true
  stage('plan').style.cursor=pane==='details'&&tool!=='select'?'crosshair':'pointer'
  defaultStatus()
 }
 function feedback(a:DetailBox,action:Grab['action']){
  const info=fit.plan
  if(!info)return
  const [x,,z,X,,Z]=a,cv=stage('plan'),{left,top,scale}=info,problem=placementIssue(b,level,a)
  ghost.hidden=false
  ghost.className=problem?'invalid':''
  ghost.style.left=(cv.offsetLeft+left+x*scale)+'px'
  ghost.style.top=(cv.offsetTop+top+z*scale)+'px'
  ghost.style.width=((X-x+1)*scale-1)+'px'
  ghost.style.height=((Z-z+1)*scale-1)+'px'
  $('archReadout').textContent=(problem||((action==='paint'?'放置':action==='move'?'移动':'复制')+' '+(X-x+1)+' × '+(Z-z+1)+' 格'))+' · X '+x+'  Z '+z
 }
 modal.onkeydown=e=>{
  if(isPreviewing()||e.isComposing)return
  if(e.target instanceof HTMLInputElement){
   if(e.key==='Enter'){e.preventDefault();e.target.blur()}
   return
  }
  if(e.target instanceof HTMLSelectElement)return
  const ctrl=e.ctrlKey||e.metaKey,k=e.key.toLowerCase()
  if(k==='escape'&&(tracking||tool==='copy')){
   e.preventDefault()
   cancelDrag()
   if(tool==='copy')command('tool:select')
   return
  }
  if(tracking)return
  if(ctrl&&(k==='z'||k==='y')){
   e.preventDefault();undo(e.shiftKey||k==='y')
  }else if(e.key==='PageUp'||e.key==='PageDown'){
   e.preventDefault();go(level+(e.key==='PageUp'?1:-1))
  }else if(pane==='details'&&selected>=0&&pieces()[selected]){
   const step=e.shiftKey?5:1
   const dx=k==='arrowleft'?-step:k==='arrowright'?step:0
   const dz=k==='arrowup'?-step:k==='arrowdown'?step:0
   try{
    if(ctrl&&k==='d'){
     e.preventDefault();command('tool:copy')
    }else if(k==='delete'){
     e.preventDefault();command('delete')
    }else if((dx||dz)&&!ctrl&&!e.altKey){
     e.preventDefault()
     const moved=shiftPiece(pieces()[selected],dx,dz)
     const problem=placementIssue(b,level,moved)
     if(problem)throw Error(problem)
     tool='select'
     updatePiece(moved,selected)
    }
   }catch(err){fail(err)}
  }
 }
 for(const k of sheets){
  const cv=stage(k)
  const at=(e:PointerEvent)=>fit[k]&&result?.[k]&&studio.getAttribute('aria-busy')==='false'?locate(fit[k]!,cv,e):undefined
  cv.tabIndex=-1
  cv.onpointerleave=()=>{ghost.hidden=true;if(!tracking)defaultStatus()}
  cv.onpointermove=e=>{
   const cell=at(e),plane=result?.[k]
   if(!cell||!result||!plane){ghost.hidden=true;if(!tracking)defaultStatus();return}
   const {x,z}=cell,n=z*plane.width+x
   if(k==='plan'&&tracking&&e.pointerId===tracking.id){
    feedback(dropAt(tracking,cell,e.shiftKey),tracking.action)
    return
   }
   if(k==='plan'&&pane==='details'&&tool==='copy'&&pieces()[selected]){
    feedback(dropAt({from:cell,box:pieces()[selected],action:'paste',id:e.pointerId},cell),'paste')
    return
   }
   const pos=k==='elevation'?'第 '+(x+1)+' 列 · Y '+(b.y+plane.height-1-z):
    '局部 X '+x+'  Z '+z+' · Y '+(b.y+(k==='roof'?b.floors:level)*5+plane.depths[n])
   const state=result.palette[plane.blocks[n]]
   $('archReadout').textContent=pos+' · '+compact(state)
   cv.title=state
  }
  cv.onpointerdown=e=>{
   const from=at(e)
   if(e.button||!from||!result||tracking)return
   if(k==='elevation'){
    const index=Math.floor((result.elevation.height-1-from.z)/5)
    if(index>=b.floors){mode='roof';display();refresh()}else go(index)
   }
   if(k!=='plan')return
   // Keep the whole gesture on the plan. Avoid a native drag or selection
   // after rapid clicks, and take keyboard focus away from numeric fields.
   e.preventDefault()
   cv.focus({preventScroll:true})
   if(!result||!studio.isConnected)return
   if(pane==='details'&&tool==='paint'){
    try{
     const box:DetailBox=[from.x,numberAt('low'),from.z,from.x,numberAt('high'),from.z,material(control('pen').value)]
     tracking={from,id:e.pointerId,action:'paint',box}
    }catch(err){fail(err);return}
   }else if(pane==='details'&&tool==='copy'&&pieces()[selected]){
    tracking={from,id:e.pointerId,action:'paste',box:pieces()[selected]}
   }else{
    const i=pieces().findLastIndex(([x,,z,X,,Z])=>from.x>=x&&from.z>=z&&from.x<=X&&from.z<=Z)
    if(i<0){selected=-1;pane='level';renderFields(true);display();return}
    choosePiece(i)
    tracking={from,id:e.pointerId,action:e.altKey?'duplicate':'move',box:pieces()[i]}
    cv.style.cursor=e.altKey?'copy':'grabbing'
   }
   clearError()
   cv.setPointerCapture(e.pointerId)
   feedback(dropAt(tracking,from),tracking.action)
  }
  cv.onpointercancel=e=>{
   if(tracking?.id!==e.pointerId)return
   cancelDrag();note('操作已取消，摆件位置未改变。')
  }
  cv.onlostpointercapture=e=>{
   if(tracking?.id!==e.pointerId||cv.hasPointerCapture(e.pointerId))return
   cancelDrag();note('拖动中断，摆件位置未改变。')
  }
  cv.onpointerup=e=>{
   if(!tracking||tracking.id!==e.pointerId)return
   const target=at(e),grab=tracking
   cancelDrag()
   if(!target){note('请在楼层平面内松开鼠标。已取消本次操作。');return}
   const a=dropAt(grab,target,e.shiftKey)
   if(grab.action!=='paint'&&a[0]===grab.box[0]&&a[2]===grab.box[2])return
   try{
    const problem=placementIssue(b,level,a)
    if(problem)throw Error(problem)
    updatePiece(a,grab.action==='move'?selected:-1)
   }catch(err){fail(err)}
  }
 }
 const resize=new ResizeObserver(draw)
 for(const name of sheets)resize.observe(stage(name))
 modal.addEventListener('close',()=>{
  abort.abort();worker.terminate();resize.disconnect();modal.onkeydown=null
  // The dialog body remains in the DOM after native Escape, so detach
  // controls and canvases as soon as the isolated editing session closes.
  if(studio.isConnected)studio.remove()
 },{once:true})
 clearError();renderAll(true)
}
