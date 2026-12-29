import { $, escapeHtml as esc, errorText } from './api'
import {btn,field,input,number,check,pair,section,modal,get,val,num,dialog,toast,close,badge} from './ui'
import {dims,type Bounds,type Item,type Point,type Template,type World} from './model'
import type {SamplingContext} from './agent-sample'
import {editSelection,type SelectionRequest,type SelectionResult} from './selection'

export type SelectionClipboard={area:Bounds,template:Template}
type Action=SelectionRequest['action']
export const selectionActions:Record<string,Action>={
 inspectArea:'inspect',copyArea:'copy',moveArea:'move',copyClipboard:'clipboard',
 pasteArea:'paste',fill:'fill',replaceArea:'replace',eraseArea:'clear'
}
const titles:Record<Action,string>={
 inspect:'检查选区',copy:'复制到坐标',move:'移动选区',clipboard:'复制到剪贴板',
 paste:'粘贴选区',fill:'填充选区',replace:'替换方块',clear:'清空选区'
}
const count=(value:number)=>value.toLocaleString('zh-CN')
const range=(b:Bounds)=>'X '+b.minX+' … '+b.maxX+'　Y '+b.minY+' … '+b.maxY+'　Z '+b.minZ+' … '+b.maxZ
const scope=(label:string,b:Bounds)=>'<div class="selectionScope"><span>'+label+'</span><span class="code">'+range(b)+'</span></div>'
const button=(cmd:string,icon:string,text:string,hint='')=>btn(cmd,icon,text,hint,'wide bordered')
export function selectionPanel(b:Bounds,world:World|undefined,clipboard?:SelectionClipboard){
 const sizes=dims(b),volume=sizes.reduce((a,b)=>a*b)
 const coords=(k:'X'|'Y'|'Z')=>{
  const lo=k==='Y'?world?.minY??-64:undefined,hi=k==='Y'?world?.maxY??319:undefined
  return pair(field(k+'₁',number('min'+k,b[`min${k}`],lo,hi)),field(k+'₂',number('max'+k,b[`max${k}`],lo,hi)))
 }
 const clip=clipboard?dims(clipboard.area).join(' × '):''
 return '<div id="selectionPanel">'+section('矩形选区','<p class="code">'+sizes.join(' × ')+'　·　'+(Number.isSafeInteger(volume)?count(volume)+' 格':'大范围')+'</p>'+
  coords('X')+coords('Y')+coords('Z')+
  '<p>方向键微调选框，按住 Shift 每次 10 格。</p>'+
  pair(button('inspectArea','Search','检查选区'),button('focus','Focus','聚焦','聚焦选区 · F'))+
  (world?button('manageChunks','Grid2X2','区块管理'):'')+button('protect','ShieldCheck','锁定保护区'))+
 section('方块编辑',
  pair(button('copyArea','Copy','复制到…','复制到坐标 · Ctrl+D'),button('moveArea','Move','移动到…'))+
  pair(button('copyClipboard','ClipboardCopy','复制','复制到工程剪贴板 · Ctrl+C'),
   clipboard?button('pasteArea','Boxes','粘贴…','粘贴 '+clip+' 格 · Ctrl+V'):'<button type="button" class="wide bordered" disabled title="请先按 Ctrl+C 复制选区">粘贴…</button>')+
  pair(button('fill','Paintbrush','填充…'),button('replaceArea','ArrowLeftRight','替换…'))+
  btn('eraseArea','Trash2','清空方块…','预览清空选区 · Delete','wide bordered danger')+
  (clipboard?'<p>工程剪贴板　'+clip+' 格</p>':'')+
  (volume>500000?'<p class="warn">单次编辑上限 50 万格，请缩小选区。</p>':''))+
 section('复用与导出',button('capture','Boxes','提取为投影')+button('crop','PackageOpen','导出选区施工包')+button('clearArea','X','取消选区','取消选区 · Esc'))+'</div>'
}

type Controls={
 current:()=>boolean
 busy:(working:boolean)=>void
 save:(clip:SelectionClipboard)=>void
 apply:(items:Item[],label:string,area:Bounds)=>void|Promise<void>
}

function summary(s:SelectionResult['summary'],inspect:boolean){
 const metric=(label:string,value:number,attr='')=>'<div><small>'+label+'</small><b '+attr+'>'+count(value)+'</b></div>'
 const missing=s.missingIds
 return '<div class="quantities">'+metric('范围格数',s.volume)+metric('非空气',s.nonAir)+metric('方块实体',s.blockEntities)+metric('受保护',s.protected)+'</div>'+
 (inspect?'':'<div class="quantities">'+metric('实际修改',s.changed,'id="selectionChanged"')+metric('覆盖',s.overwritten)+metric('清除',s.cleared,s.cleared?'class="danger"':'')+'</div>')+
 '<div id="selectionWarnings">'+
 (missing.length?'<p class="warn">'+(s.unregistered?'源选区有 '+count(s.unregistered)+' 格未收录。':'')+'模型资源和模组安装情况需另行核对。</p><div class="code">'+missing.map(esc).join('　')+'</div>':'')+
 s.warnings.map(w=>'<p class="warn">'+esc(w)+'</p>').join('')+'</div>'
}

function materials(s:SelectionResult['summary']){
 return '<p>按数量显示最多 16 种方块状态。点击替换可直接指定对应状态。</p><div id="selectionMaterials">'+
  s.materials.map(({state,count:n},index)=>'<div>'+badge(state)+'<span class="code">'+esc(state)+'</span><span>'+count(n)+'</span>'+
   '<button type="button" data-replace="'+index+'" title="替换 '+esc(state)+'">替换…</button></div>').join('')+'</div>'
}

// A clipboard is a local immutable block snapshot. No OS clipboard, NBT or
// world path is exchanged, and changing projects discards the snapshot.
export function selectionDialog(vp:SamplingContext,action:Action,active:Bounds|undefined,cursor:Point,pen:string,clipboard:SelectionClipboard|undefined,controls:Controls,preset?:string){
 const paste=action==='paste',inspect=action==='inspect'
 const source=paste?clipboard?.area:active
 if(!source)throw Error(paste?'请先按 Ctrl+C 复制选区':'请先框选地图')
 if(vp.project.world&&!vp.world)throw Error('关联存档未连接。请重新关联后再读取地图选区。')
 const area=source,title=titles[action]
 const transport=paste||action==='copy'||action==='move'
 const configure=transport||action==='fill'||action==='replace'
 const lo=vp.world?.minY??-64,hi=vp.world?.maxY??319
 const east=area.maxX+1,west=area.minX-dims(area)[0]
 const adjacent={x:east+dims(area)[0]-1<=29999983?east:west,y:area.minY,z:area.minZ}
 const other=active&&(active.minX!==area.minX||active.minY!==area.minY||active.minZ!==area.minZ)
 const target=paste&&other&&active?{x:active.minX,y:active.minY,z:active.minZ}:
  paste&&!active?cursor:adjacent
 const req:SelectionRequest={action,area}
 if(preset)req.match=preset
 const sourceLabel=paste?'剪贴板':'选区'
 const checkCurrent=()=>{
  if(!controls.current())throw Error('工程、存档或选区已变化，请重新预览。')
 }

 function setup(){
  const pos=req.target??target
  const fields=transport?
   '<p>目标为放置后的最小角，填写绝对方块坐标。</p>'+
   pair(field('目标 X',number('targetX',pos.x),true),field('目标 Y',number('targetY',pos.y,lo,hi),true),field('目标 Z',number('targetZ',pos.z),true))+
   field('包含空气，清除目标对应格',check('includeAir',!!req.includeAir))+
   '<p>仅处理方块状态。不会搬运实体、容器内容或机器数据。</p>':
   (action==='replace'?field('要替换的方块',input('match',req.match??'','text','placeholder="minecraft:stone"'),true)+
    '<p>输入方块 ID 匹配全部状态，附带属性时匹配完整状态。</p>':'')+
   field(action==='replace'?'换成':'填充方块',input('state',req.state??pen),true)
  dialog(title,'<div id="selectionInput">'+scope(sourceLabel,area)+fields+'</div>','预览修改',()=>{
   if(transport){
    req.target={x:num('targetX'),y:num('targetY'),z:num('targetZ')}
    req.includeAir=get('includeAir').checked
    if(paste)req.template=clipboard!.template
   }else{
    req.state=val('state')
    if(action==='replace')req.match=val('match')
   }
   return preview()
  })
 }

 async function preview(){
  checkCurrent()
  const controller=new AbortController()
  const cancel=()=>{if(!modal.open)controller.abort()}
  modal.addEventListener('close',cancel)
  if(!configure)dialog(title,'<div id="selectionInput">'+scope(sourceLabel,area)+'</div>')
  const form=$('selectionInput')
  const fields=form.querySelectorAll<HTMLInputElement>('input')
  const alive=()=>form.isConnected&&modal.open&&!controller.signal.aborted
  $('dialogError').textContent=''
  const status=document.createElement('div')
  status.id='selectionStatus'
  status.setAttribute('role','status')
  status.textContent='正在核对选区和方块数据…'
  form.append(status)
  fields.forEach(f=>f.disabled=true)
  controls.busy(true)
  let result:SelectionResult
  try{
   result=await editSelection(vp,req,controller.signal)
   if(!alive())return false
   checkCurrent()
  }catch(e){
   if(alive())$('dialogError').textContent=errorText(e)
   return false
  }finally{
   modal.removeEventListener('close',cancel)
   status.remove()
   controls.busy(false)
   fields.forEach(f=>f.disabled=false)
  }
  const {summary:s,items}=result
  if(action==='clipboard'){
   if(!result.template)throw Error('选区没有生成可复制的方块数据')
   controls.save({template:result.template,area})
   close()
   toast('已复制 '+dims(area).join(' × ')+' 格　·　Ctrl+V 粘贴'+
    (s.unregistered?'　·　保留 '+count(s.unregistered)+' 格目录外方块状态':''),!!s.unregistered)
   return false
  }
  const details=scope(sourceLabel,area)+(s.destination?scope('目标',s.destination):'')+
   (transport?'<p>'+(req.includeAir?'包含空气，目标内对应方块将被清除。':'仅放置非空气方块。')+'</p>':
    req.state?'<p class="code">'+esc(req.match?req.match+' → '+req.state:req.state)+'</p>':'')
  const body='<div id="selectionReview">'+details+summary(s,inspect)+
   (inspect?materials(s):
    '<p>仅写入工程草稿，可一次撤销。原存档保持不变。</p>')+'</div>'
  if(inspect){
   dialog(title,body+'<div class="actions">'+btn('close','','完成','','primary')+'</div>')
   for(const button of $('selectionMaterials').querySelectorAll<HTMLButtonElement>('[data-replace]')){
    button.onclick=()=>{
     const state=s.materials[Number(button.dataset.replace)].state
     selectionDialog(vp,'replace',active,cursor,pen,clipboard,controls,state)
    }
   }
  }else{
   dialog(title+' · 预览',body,action==='clear'?'确认清空选区':'应用到草稿',async()=>{
    checkCurrent()
    if(!items.length||!s.changed)throw Error('没有需要修改的方块。')
    await controls.apply(items,title,s.destination??area)
    toast(title+' · 已更新 '+count(s.changed)+' 格，可按 Ctrl+Z 撤销')
   },configure?'<button type="button" id="selectionBack">修改参数</button>':'')
   if(configure)$('selectionBack').onclick=setup
  }
  return false
 }
 return configure?setup():preview()
}
