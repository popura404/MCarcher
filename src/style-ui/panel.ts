import {$,errorText,escapeHtml as esc} from '../api'
import type {Bounds,Project} from '../model'
import {styleInWorker,verifyInWorker} from '../planning/client'
import {isPreviewing,previewProposal} from '../proposal-preview'
import {exampleIds} from '../styles/data'
import {styleMaterialIssues} from '../styles/paint'
import {editStyle,extractStyle,listStyles} from '../styles/presets'
import {styleProject} from '../styles/preview'
import type {StyleDraft,StyleEdit,StylePreset,StylePreview} from '../styles/types'
import {btn,close,dialog,icon,modal,toast} from '../ui'
import type {Viewport} from '../viewport'
import {districtCandidate} from '../district-candidate'
import {needsDraftReview,reviewDraft,reviewedDraft} from '../estate/draft'
import {bindEditor,editedName,editorFields,focusName,materialBrowser,nameField,readEditor} from './editor'
import {paletteStrip,paletteView,reference} from './palette'
import {styleScope} from './scope'

interface Session {project:Project,selection?:Bounds,id:string,version:number}
type Action=StyleEdit['action']|'extract'
const actions:Record<Action,string>={create:'新建风格',extract:'提取风格',copy:'复制风格',rename:'重命名风格',update:'修改风格',delete:'删除风格'}
const builtin=(p:StylePreset)=>exampleIds.some(id=>id===p.id)
const button=(id:string,label:string,image='',cls='')=>
 '<button type="button" id="'+id+'" class="'+cls+'">'+icon(image)+esc(label)+'</button>'
const shell=`<div id="styleStudio" data-state="idle">
 <div id="styleRail">
  <div class="styleRailActions">${button('styleCreate','新建','Plus','bordered')}${button('styleExtract','从对象提取','PenLine','bordered')}</div>
  <input type="search" id="styleSearch" placeholder="筛选风格" aria-label="按名称筛选风格">
  <div class="scroll" id="styleList"></div>
 </div>
 <div id="styleCenter">
  <div id="styleToolbar"></div>
  <div id="styleBody" class="scroll"></div>
 </div>
 <div id="styleRight"></div>
 <div id="styleBar">
  <div><div id="styleStatus" role="status"></div><progress id="styleProgress" hidden></progress></div>
  <div id="styleReviewButtons">
   ${btn('close','','关闭')}${button('styleCheck','检查变更','RefreshCw','primary')}
   ${button('viewProposal','在地图预览','Eye','bordered')}${button('styleApply','确认套用','Check','primary')}
  </div>
  <div id="styleEditButtons" hidden>${button('styleBack','取消编辑')}${button('savePreset','保存预设','Save','primary')}</div>
 </div>
</div>`
function cards(presets:StylePreset[],selected:StylePreset,filter:string){
 const group=(title:string,list:StylePreset[])=>{
  const items=list.filter(p=>p.name.toLowerCase().includes(filter))
  return '<h3>'+title+'<small>'+items.length+'</small></h3>'+items.map(p=>
   '<button type="button" data-preset="'+esc(p.id)+'" aria-pressed="'+(selected.id===p.id)+'" class="styleCard'+
   (p.id===selected.id?' on':'')+'" title="'+esc(p.name)+'"><span>'+esc(p.name)+'</span>'+paletteStrip(p)+'</button>').join('')
 }
 const custom=presets.filter(p=>!builtin(p))
 return group('内置风格',presets.filter(builtin))+group('工程风格',custom)+
  (custom.length?'':'<p>复制内置风格或从现有对象提取，随当前工程保存。</p>')
}

export function showStyles(vp:Viewport,snapshot:()=>Session,publish:(project:Project,label:string)=>void){
 if(vp.original)throw Error('请先返回设计，再管理风格')
 let base=snapshot(),presets=listStyles(base.project),preset=presets[0]
 const world=vp.world,serial=world?.serial
 dialog('风格管理',shell)
 const host=$('styleStudio'),rail=$('styleRail'),list=$('styleList'),search=$<HTMLInputElement>('styleSearch')
 const center=$('styleCenter'),toolbar=$('styleToolbar'),body=$('styleBody'),right=$('styleRight')
 const status=$('styleStatus'),progress=$<HTMLProgressElement>('styleProgress')
 const check=$<HTMLButtonElement>('styleCheck'),view=$<HTMLButtonElement>('viewProposal'),apply=$<HTMLButtonElement>('styleApply')
 const save=$<HTMLButtonElement>('savePreset'),extract=$<HTMLButtonElement>('styleExtract')
 const scope=styleScope(vp,base.selection,base.id,()=>invalidate())
 let mode:Action|undefined,job:AbortController|undefined,result:StylePreview|undefined
 const live=()=>host.isConnected&&modal.open
 function guard(){
  const now=snapshot()
  if(!live()||isPreviewing()||base.version!==now.version||base.project!==now.project||vp.project!==base.project||
   base.id!==now.id||base.selection!==now.selection||world!==vp.world||serial!==vp.world?.serial||vp.original)
   throw Error('工程、选区或关联存档已变化，请重新打开风格管理')
 }
 function note(text:string,tone='' as ''|'ok'|'warn'){
  status.textContent=text;status.title=text;status.className=tone
 }
 function fail(e:unknown){note(errorText(e),'warn')}
 function lock(busy:boolean){
  rail.inert=busy||!!mode;center.inert=right.inert=busy;check.inert=view.inert=apply.inert=busy
 }
 function invalidate(){
  job?.abort();job=undefined;result=undefined
  host.dataset.state='idle';progress.hidden=true
  check.disabled=!scope.canCheck;extract.disabled=!scope.source
  extract.title=scope.source?'提取「'+scope.source.name+'」的风格':'请先在单个对象中选择建筑或道路'
  apply.disabled=view.disabled=true
  check.className='primary';check.innerHTML=icon('RefreshCw')+'检查变更'
  scope.report()
  note('先检查变更，再对照原设计。')
 }
 function drawList(){list.innerHTML=cards(presets,preset,search.value.trim().toLowerCase())}
 function browse(){
  mode=undefined
  $('styleReviewButtons').hidden=false;$('styleEditButtons').hidden=true
  lock(false)
  drawList()
  const issues=styleMaterialIssues(base.project,preset)
  toolbar.innerHTML='<div class="styleTitle"><b title="'+esc(preset.name)+'">'+esc(preset.name)+'</b><small>'+
   (builtin(preset)?'内置 · 只读':'工程 · 修订 '+preset.revision)+'</small></div><div class="styleCommands">'+
   button('styleCopy','复制','Copy','bordered')+(builtin(preset)?'<small>复制到工程后可修改</small>':
   button('styleEdit','修改','Settings2')+button('styleRename','重命名')+button('styleDelete','删除','Trash2','danger'))+'</div>'
  body.innerHTML=(issues.length?'<p class="warn">含 '+issues.length+' 项材料问题，请检查标记的材质。</p>':'')+paletteView(preset,issues);body.scrollTop=0
  scope.mount();invalidate()
  if(issues.length)note('预设包含 '+issues.length+' 项材料问题，检查变更时将按适用范围复核。','warn')
 }
 function edit(action:Action){
  try{
   guard()
   const source=scope.source
   let draft:StyleDraft|undefined
   if(action==='extract'){
    if(!source)throw Error('请先选择要提取风格的建筑或道路')
    draft=extractStyle(source,(source.name.slice(0,70)||'对象')+' · 风格')
   }
   if(action==='create')draft={name:'新建风格',appliesTo:source?[source.kind==='road'?'road':source.style]:['warehouse','residential','shop']}
   if(action==='update')draft=preset
   invalidate();mode=action;lock(false)
   host.dataset.state='editing'
   $('styleReviewButtons').hidden=true;$('styleEditButtons').hidden=false
   toolbar.innerHTML='<div class="styleTitle"><b>'+actions[action]+'</b></div>'
   save.textContent=action==='delete'?'确认删除':action==='copy'?'保存副本':action==='rename'?'确认重命名':'保存预设'
   save.className=action==='delete'?'danger bordered':'primary'
   body.scrollTop=0
   if(draft){
    body.innerHTML=editorFields(draft)
    right.innerHTML=materialBrowser
    bindEditor(base.project)
   }else{
    const name=action==='copy'?preset.name.slice(0,72)+' · 副本':preset.name
    body.innerHTML=action==='delete'?'<p class="warn">确定从工程删除「'+esc(preset.name)+'」吗？已套用的对象会保留当前外观。</p>':nameField(name)
    right.innerHTML='<div class="styleReference">'+paletteView(preset,[])+'</div>'
    if(action!=='delete')focusName()
   }
   note('只更改当前工程的预设，已套用的设计不会跟随变化。')
  }catch(e){fail(e)}
 }
 function readEdit(action:Action):StyleEdit{
  const ref=reference(preset)
  if(action==='create'||action==='extract')return {action:'create',draft:readEditor()}
  if(action==='update')return {action,ref,draft:readEditor()}
  if(action==='delete')return {action,ref}
  return {action,ref,name:editedName()}
 }
 save.onclick=()=>{
  if(!mode)return
  try{
   guard()
   const edit=readEdit(mode),next=editStyle(base.project,edit)
   if(next===base.project){browse();note('参数未变化。');return}
   publish(next,actions[mode])
   base=snapshot();presets=listStyles(base.project)
   preset=edit.action==='create'||edit.action==='copy'?presets.at(-1)!:presets.find(s=>s.id===preset.id)??presets[0]
   search.value='';browse()
   list.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
   if(!status.classList.contains('warn'))note('工程预设已更新，关闭后可用 Ctrl+Z 撤销。','ok')
  }catch(e){fail(e)}
 }
 search.oninput=drawList
 list.onclick=e=>{
  const id=(e.target as Element).closest<HTMLElement>('[data-preset]')?.dataset.preset
  const value=presets.find(p=>p.id===id)
  if(value&&value!==preset){preset=value;browse()}
 }
 toolbar.onclick=e=>{
  const id=(e.target as Element).closest('button')?.id
  if(id==='styleCopy')edit('copy')
  if(id==='styleEdit')edit('update')
  if(id==='styleDelete')edit('delete')
  if(id==='styleRename')edit('rename')
 }
 $('styleCreate').onclick=()=>edit('create')
 extract.onclick=()=>edit('extract')
 $('styleBack').onclick=browse
 function start(verifying=false){
  const token=job=new AbortController()
  check.disabled=true;progress.hidden=false;progress.removeAttribute('value')
  host.dataset.state=verifying?'verifying':'checking'
  if(verifying)lock(true)
  note(verifying?'正在重新核对底图…':'正在检查变更…')
  const active=()=>job===token&&live()
  return {
   signal:token.signal,active,
   onProgress(stage:string,done:number,total:number){
    if(!active())return
    note(stage+(total?' · '+done+' / '+total:''))
    if(total>0){progress.max=total;progress.value=done}
   },
   release(){
    if(job===token){job=undefined;check.disabled=false;progress.hidden=true;lock(false)}
   }
  }
 }
 check.onclick=async()=>{
  if(mode||job)return
  invalidate()
  const task=start()
  try{
   guard()
   const review=await styleInWorker(vp,scope.request(preset),task)
   if(!task.active())return
   guard()
   result=review
   host.dataset.state=review.ready?'ready':'blocked'
   scope.report(review)
   apply.disabled=view.disabled=!review.ready
   check.className='bordered';check.innerHTML=icon('RefreshCw')+'重新检查'
   if(review.ready)note('已通过检查。可用 Q 对照原设计，确认后可整体撤销。','ok')
   else note(review.materials.length?'所选对象使用了无效或缺失的材质，请更换或排除相关对象。':
    review.issues.length?'存在冲突，请更换风格或排除冲突对象。':'没有可套用的变更，请查看跳过原因。','warn')
  }catch(e){
   if(task.active()){host.dataset.state='error';fail(e)}
  }finally{task.release()}
 }
 view.onclick=()=>{
  if(!result?.ready||job)return
  try{
   guard()
   const p=base.project,draft=styleProject(p,result)
   previewProposal(vp,p,draft.objects,{style:true,district:'area' in result.request.target})
  }catch(e){invalidate();fail(e)}
 }
 apply.onclick=async()=>{
  const review=result
  if(!review?.ready||job)return
  const task=start(true)
  try{
   guard()
   await verifyInWorker(vp,review,task)
   if(!task.active()||review!==result)return
   guard()
   const next=styleProject(base.project,review)
   const audit=needsDraftReview(base.project,next)?
    await reviewDraft(base.project,next,()=>districtCandidate(vp,next.objects),task.signal):undefined
   if(!task.active()||review!==result)return
   guard()
   publish(reviewedDraft(next,audit),'套用风格 · '+preset.name)
   close()
   toast('已套用到 '+review.affected.length+' 个对象，跳过 '+review.skipped.length+' 个。按 Ctrl+Z 整体撤销。')
  }catch(e){
   if(task.active()){lock(false);invalidate();host.dataset.state='error';fail(e)}
  }finally{task.release()}
 }
 function cancel(e:Event){
  if(live()&&mode){e.preventDefault();browse()}
 }
 function dispose(){
  if(live())return
  job?.abort()
  modal.removeEventListener('cancel',cancel)
  modal.removeEventListener('close',dispose)
 }
 modal.addEventListener('cancel',cancel)
 modal.addEventListener('close',dispose)
 browse()
}
