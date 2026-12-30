import {$,escapeHtml as esc,errorText,invoke} from '../api'
import type {Bounds,Point,Project} from '../model'
import {itemsBounds} from '../assembly'
import {previewProposal} from '../proposal-preview'
import {btn,close,dialog,get,icon,modal,toast} from '../ui'
import {proposedItems} from '../city/revisit'
import {estateId} from '../estate/spec'
import {treeSpecies} from '../streets/tree'
import {districtSpec} from '../urban/spec'
import {districtProject} from '../urban/stage'
import type {DistrictCandidate,DistrictRevision,DistrictSpec} from '../urban/types'
import type {Viewport} from '../viewport'
import {assistantFields,planningAssistant,type PlanningAssistant} from './assistant'
import {planChoices} from './choices'
import {planInWorker,replanInWorker,verifyInWorker} from './client'
import {lastStage,titles,type Stage} from './diagram'
import {cityFields,cityForm} from './city-form'
import {layersBar} from './city-map'
import {showNetwork} from '../transport-ui/panel'
import {planFields,planningForm,siteBounds} from './form'
import {mapControls,planningMap} from './map'
import {planningReport,reportFields} from './report'
import {planningRevision,revisionFields} from './revision'
import {nextControls,planningReview,reviewDetails,stepControls} from './review'

function shell(area:Bounds,choices:ReturnType<typeof planChoices>){
 return `<div id="planning" data-state="draft">
  <div id="planFields">
   <div id="planTabs">
    <button type="button" id="planWhole" class="on">整片规划</button>
    <button type="button" id="planAdjust" disabled>局部重算</button>
   </div>
   <button type="button" id="changeSelectedTree" class="bordered" hidden>单棵换种</button>
   <section class="planGroup" id="savedPlan" hidden>
    <div class="planRow"><b>已确认街区</b><button type="button" id="revisitPlan" class="bordered">重新勘测</button></div>
    <select id="savedPlanArea" aria-label="已确认街区"></select>
    <p>读取当前工程和底图，复核后可局部调整。</p>
   </section>
   <section class="planGroup" id="savedFill" hidden>
    <b>已确认的自动填充</b><select id="fillHistory" aria-label="已确认的自动填充"></select>
    <div class="planRow"><button type="button" id="replayFill">只读重放</button><button type="button" id="extendFill">只补空地</button></div>
    <small>重放按保存参数重新试算。补空地保留现有物件，确认后新增一批。</small>
    <button type="button" id="newFill" hidden>沿用参数新建填充</button>
   </section>
   ${assistantFields()}
   ${cityFields()}
   <div id="planFull">${planFields(area,choices.fields)}</div>
   <div id="planRevision" hidden>${revisionFields(choices)}</div>
  </div>
  <div id="planReview">
   ${stepControls}
   ${layersBar}
   <div class="planDiagram">${mapControls}</div>
   ${reportFields}
   ${reviewDetails}
  </div>
  <div class="planActions">
   <span id="planNote">${icon('ShieldCheck')} 试算不会更改工程</span>
   <button type="button" id="planPrevious" hidden></button>
   <button type="button" id="planIncludeAll" hidden></button>
   ${btn('close','','取消')}
   <button type="button" id="planStop" hidden>停止试算</button>
   <button type="button" id="planRun" class="primary">${icon('Route')}试算街区</button>
   <button type="button" class="bordered" id="viewProposal" disabled>${icon('Eye')}在地图预览</button>
   ${nextControls}
  </div>
 </div>`
}
type Publish=(project:Project,firstId:string,extent:Bounds)=>void
type Initial={spec:DistrictSpec,summary:string}

export function showPlanning(vp:Viewport,selection:Bounds|undefined,center:Point,current:()=>boolean,publish:Publish,
 initial?:Initial,session:PlanningAssistant={url:'http://127.0.0.1:11434/v1/chat/completions',model:'',key:''},carryPrompt=false){
 if(vp.original)throw Error('请先返回设计，再规划街区')
 const {project,world}=vp,serial=world?.serial,choices=planChoices(project)
 const provided=initial&&districtSpec(project,initial.spec)
 const area=provided?.area??siteBounds(vp,selection,center)
 dialog('规划街区',shell(area,choices))
 const host=$('planning'),issues=$('planIssues'),status=$('planningStatus'),counts=$('planCounts')
 const run=$<HTMLButtonElement>('planRun'),preview=$<HTMLButtonElement>('viewProposal')
 const accept=$<HTMLButtonElement>('confirmPlan'),all=$<HTMLButtonElement>('planIncludeAll')
 const adjust=$<HTMLButtonElement>('planAdjust'),whole=$('planWhole'),back=$('planPrevious')
 const progress=$<HTMLProgressElement>('planProgress'),stop=$('planStop')
 let job:AbortController|undefined,candidate:DistrictCandidate|undefined,previous:DistrictCandidate|undefined
 let local=false,dirty=false,waiting=false
 const selected=project.objects.find(o=>o.id===vp.view.selected)
 const single=$<HTMLButtonElement>('changeSelectedTree')
 const tree=selected&&!selected.hidden&&treeSpecies(selected)
 const planting=tree&&[...project.streets??[],...project.landscapes??[]].find(r=>
  r.links.some(l=>l.id===selected!.id&&l.key.startsWith('tree-')))
 const saved=[...project.cityPlans?.filter(r=>r.digests&&r.parcels).map(r=>({spec:r.spec,id:r.links[0].id,label:'街区',
   match:r.links.some(l=>l.id===selected?.id)}))??[],
  ...project.estates?.map(r=>{
   const match=!!selected&&Object.values(r.ids).includes(selected.id)
   const group=r.groups.findIndex(g=>g.includes(selected?.id??''))
   const label=(r.pendingClosure?'待修复 · ':'')+'小区 · '+r.spec.counts.residential+' 栋'+(match&&group>=0?' · 第 '+(group+1)+' 组':'')
   return {spec:r.spec,id:estateId(r),label,match}
  })??[]]
 const resume=$<HTMLButtonElement>('revisitPlan'),savedArea=$<HTMLSelectElement>('savedPlanArea')
 const history=$<HTMLSelectElement>('fillHistory')
 for(const r of project.fills??[]){
  history.add(new Option(r.fill.roadId+' · '+r.ids.length+' 项 · X '+r.area.minX+'　Z '+r.area.minZ))
 }
 history.selectedIndex=(project.fills?.length??0)-1
 for(const [id,mode] of [['replayFill','replay'],['extendFill','vacant']] as const){
  $(id).onclick=()=>{
   const r=project.fills?.[history.selectedIndex]
   if(!r||job||local||waiting||initial)return
   try{
    check()
    const spec=districtSpec(project,{area:r.area,fill:{from:r.ids[0],mode}})
    invalidate();write(spec)
    void calculate('site','',spec)
   }catch(e){fail(e)}
  }
 }
 for(const {spec,label} of saved){
  const a=spec.area
  savedArea.add(new Option(label+' · '+(a.maxX-a.minX+1)+' × '+(a.maxZ-a.minZ+1)+' 格 · X '+a.minX+'　Z '+a.minZ))
 }
 const owner=saved.findIndex(r=>r.match)
 savedArea.selectedIndex=owner<0?saved.length-1:owner
 single.onclick=()=>{
  if(!selected||!planting||!tree||job||waiting||local||initial)return
  try{
   check()
   const {spec,area}=planting
   const next=districtSpec(project,{area,...('roadId' in spec?{street:spec}:{landscape:spec}),
    tree:{id:selected.id,palette:tree==='camphor'?'banyan':'camphor'}})
   invalidate();write(next)
   get('street.species').focus()
   status.textContent='已选中原树，请核对目标树种后试算'
  }catch(e){invalidate();fail(e)}
 }
 const external=provided?.revisit?provided:undefined
 const omitted=new Set<string>()
 const live=()=>host.isConnected&&modal.open
 const check=()=>{
  if(!live()||!current()||project!==vp.project||world!==vp.world||serial!==vp.world?.serial||vp.original)
   throw Error('工程、底图或选区已变化，请关闭窗口后重新规划')
 }
 const origin=()=>candidate?.ready?candidate:previous
 const fallback=()=>candidate?.city&&!candidate.ready&&!candidate.items.length?previous:undefined
 const map=planningMap(host,vp,{
  pickRoad:id=>{if(!initial&&!local)form.pickRoad(id)},
  move:(i,p)=>form.move(i,p),
  moveRiver:(i,p)=>city.move(i,p),
  block:b=>local?revision.block(b):form.block(b),
  pick:id=>review.pick(id)
 })
 const network=$<HTMLButtonElement>('planNetwork')
 network.hidden=!!initial
 const city=cityForm(project,area,map,()=>local?edited():invalidate())
 const form=planningForm(vp,area,map,invalidate,choices,!!selection||!!provided,city)
 const newFill=$<HTMLButtonElement>('newFill')
 history.onchange=newFill.onclick=()=>{
  if(!form.fillMode||job||waiting||initial)return
  form.leaveFillHistory()
  invalidate()
  status.textContent='已退出历史方案，可修改参数后新建填充'
 }
 const revision=planningRevision(map,choices,edited)
 const report=planningReport(map,project.objects)
 const canAccept=()=>!job&&!dirty&&!waiting
 const review=planningReview(map,{
  canAccept,
  locked:id=>local?revision.locked(id):!!candidate?.lockLotIds?.includes(id),
  lock(id){
   if(!local)mode(true)
   revision.lock(id)
  },
  exclude(id){
   if(!local&&candidate?.diff)mode(true)
   if(omitted.has(id))omitted.delete(id)
   else omitted.add(id)
   void calculate(review.step,id)
  }
 })
 const assistant=planningAssistant(vp,{
  check,
  waiting(block){waiting=block;if(live())buttons()},
  params(){
   const old=origin()
   return {base:local&&old?old.spec:form.base([...omitted]),previous:old}
  },
  apply({spec,edit}){
   if(spec){invalidate();write(spec)}
   if(edit){
    if(!local){mode(true);review.stage('buildings')}
    revision.apply(edit);city.apply(edit.city);edited()
   }
   status.textContent='已填入建议，请核对后试算'
  }
 },session,carryPrompt)
 for(const field of ['estate.enabled','street.enabled','street.kind','fill.enabled'])get(field).addEventListener('change',assistant.hint)
 function write(spec:DistrictSpec){
  form.write(spec)
  assistant.hint()
  omitted.clear();spec.excludedLotIds.forEach(id=>omitted.add(id))
  buttons()
 }
 function buttons(){
  adjust.disabled=!origin()||!!origin()?.spec.shaded||!!origin()?.spec.street||!!origin()?.spec.landscape||!!origin()?.spec.fill
  adjust.title=origin()?.spec.fill?'确认后可单独重勘小区或重种公园':origin()?.spec.shaded?'林荫商住街可排除地块或整片重排':adjust.disabled?'请先试算出可用的整片方案':'锁定满意区域，只重算指定范围和用途'
  back.hidden=!previous&&!dirty
  back.textContent=dirty?'放弃调整':'恢复上个方案'
  all.hidden=!omitted.size
  all.disabled=!!job||waiting
  all.textContent='恢复全部地块 ('+omitted.size+')'
  run.disabled=!!job||waiting
  network.disabled=!!job||waiting||!!initial
  resume.disabled=!!job||waiting
  single.hidden=!!initial||local||!planting
  single.disabled=!!job||waiting||!!selected?.locked
  if(planting)single.textContent='单棵换种 · '+selected!.name+(selected!.locked?'（已锁定）':'')
  $('savedPlan').hidden=local||!!initial||!saved.length
  $('savedFill').hidden=local||!!initial||!project.fills?.length
  newFill.hidden=!form.fillMode
  $('planFull').inert=$('cityControls').inert=$('planAssistant').inert=!!form.fillMode||!!external&&!local
  run.innerHTML=local?icon('RefreshCw')+'局部试算':external?icon('RefreshCw')+'重新勘测':candidate?icon('RefreshCw')+'重新规划':icon('Route')+'试算街区'
  run.title=waiting?'先核对理解结果，或收起后继续手动规划':local?'只重算调整的范围和用途':'按当前参数重新规划整片街区'
  review.buttons()
 }
 function mode(edit:boolean){
  const c=origin()
  if(edit&&(!c||c.spec.shaded||c.spec.street||c.spec.landscape||c.spec.fill))return
  local=edit;dirty=false
  assistant.mode(edit)
  $('planFull').hidden=edit;$('planRevision').hidden=!edit
  whole.classList.toggle('on',!edit);adjust.classList.toggle('on',edit)
  host.dataset.mode=edit?'local':'full'
  city.mode(edit?c:undefined)
  if(!edit)form.display()
  if(edit&&c)revision.init(c)
  else revision.close()
  $('planFields').scrollTop=0
  buttons()
 }
 function fail(e:unknown){
  host.dataset.state='error'
  status.textContent='请检查规划条件'
  issues.hidden=false
  issues.innerHTML='<div class="warn" role="alert">'+esc(errorText(e))+'</div>'
 }
 function busy(value:boolean){
  for(const item of host.querySelectorAll<HTMLElement>('#planFields,#planReview,.planActions>button:not([data-do=close],#planStop)'))item.inert=value
  stop.hidden=!value
  progress.hidden=!value
  buttons()
 }
 function invalidate(){
  assistant.clear()
  job?.abort();job=undefined;candidate=previous=undefined;dirty=false
  host.dataset.state='draft'
  report.clear();review.clear();busy(false)
  status.textContent='参数已更新，请重新试算'
 }
 function edited(){
  assistant.clear()
  dirty=true
  host.dataset.state='draft'
  status.textContent='调整待试算 · 图中为上次结果'
  const c=origin()
  if(c?.city)report.pending(c,()=>({...revision.read([...omitted]),city:city.edit()}))
  buttons()
 }
 function start(state:'running'|'verifying'){
  const controller=job=new AbortController()
  busy(true);progress.removeAttribute('value')
  host.dataset.state=state
  stop.textContent=state==='running'?'停止试算':'停止复核'
  status.textContent=state==='running'?'正在分析选区…':'正在核对底图…'
  return {
   signal:controller.signal,
   onProgress(stage:string,done:number,total:number){
    if(job!==controller||!live())return
    status.textContent=stage
    if(total>0){progress.max=total;progress.value=done;counts.textContent=done+' / '+total}
   },
   onMask(data:Uint8Array){if(job===controller&&live())map.survey(data)},
   active:()=>job===controller&&live(),
   release(){if(job===controller&&live()){job=undefined;busy(false)}}
  }
 }
 function display(c:DistrictCandidate,step:Stage,id='',scope?:DistrictRevision){
  candidate=c;dirty=false
  const offset=c.spec.estate?.gates[0]?.offset
  if(!local&&offset!==undefined&&get('estate.autoGate').checked)get('estate.offset').value=String(offset)
  if(local){
   const source=origin()
   // A rejected water level or control line stays editable. Restoring the
   // last valid proposal is an explicit action, separate from inspecting it.
   if(source&&(c.ready||!c.city))write(source.spec)
   if(c.ready){revision.init(c,scope);city.mode(c)}
  }
  const last=fallback()
  review.show(last?{...last,ready:false,issues:c.issues,diff:c.diff}:c,step,id,!!last)
  report.show(c,previous)
  host.dataset.state=c.ready?'ready':'blocked'
  buttons()
 }
 function restore(){
  const c=dirty?origin():previous
  if(!c)return
  assistant.clear()
  if(c===previous)previous=undefined
  display(c,lastStage(c))
  if(!local)write(c.spec)
  status.textContent='已恢复方案'
 }
 async function calculate(step:Stage='roads',id='',savedSpec?:DistrictSpec){
  if(job||waiting)return
  const prior=origin()
  if(!local)invalidate()
  else assistant.clear()
  const task=start('running')
  try{
   check()
   const edit=local&&prior?revision.read([...omitted]):undefined
   if(edit&&prior?.city)edit.city=city.edit()
   const c=edit&&prior?await replanInWorker(vp,prior,edit,task)
    :await planInWorker(vp,savedSpec??external??form.read([...omitted]),task)
   if(!task.active())return
   check()
   if(local)previous=prior
   const reopening=!local&&!!c.spec.revisit&&c.ready
   if(reopening){candidate=c;mode(true)}
   display(c,reopening?'site':local?lastStage(c):c.city&&step==='roads'?'site':step,id,edit)
  }catch(e){
   if(task.active()){if(local)dirty=true;fail(e)}
  }finally{task.release()}
 }
 stop.onclick=()=>{
  job?.abort();job=undefined
  if(local&&origin()){dirty=true;restore()}
  else if(candidate)display(candidate,review.step)
  else invalidate()
  busy(false);status.textContent='已停止，工程未改动'
 }
 whole.onclick=()=>{if(local){if(dirty||!candidate?.ready)restore();mode(false)}}
 adjust.onclick=()=>{
  if(local)return
  mode(true)
  if(review.step==='roads')review.stage('buildings')
 }
 resume.onclick=()=>{
  if(job||waiting||initial||local)return
  try{
   check()
   const r=saved[savedArea.selectedIndex]
   const spec=districtSpec(project,{area:r.spec.area,revisit:r.id})
   invalidate();write(spec)
   void calculate('site',r.match&&spec.estate&&selected?.kind==='building'?selected.id:'',spec)
  }catch(e){invalidate();fail(e)}
 }
 back.onclick=restore
 run.onclick=()=>void calculate()
 all.onclick=()=>{
  if(candidate?.diff&&!local)mode(true)
  omitted.clear();void calculate('lots')
 }
 preview.onclick=()=>{
  const last=fallback(),shown=last??candidate
  if(!shown||!canAccept()||shown.city&&!shown.ready&&!shown.items.length)return
  try{
   check()
   const full=review.step===lastStage(shown)
   const items=shown.city?map.visible(shown):full?shown.items:shown.items.filter(o=>o.kind==='road')
   previewProposal(vp,project,proposedItems(project,shown,items),{district:true,
    cityStage:shown.city?(last?'上个方案 · ':'')+titles[review.step]:undefined,
    site:full||shown.city?shown.spec.area:undefined,previous:full&&previous&&!last?proposedItems(project,previous):undefined})
  }catch(e){if(local)mode(false);invalidate();fail(e)}
 }
 // Only this displayed candidate may be committed. No operation crosses
 // the boundary while a revision, a model request or the world check runs.
 accept.onclick=async()=>{
  const c=candidate
  if(!c?.ready||c.spec.fill?.mode==='replay'||review.step!==lastStage(c)||!canAccept())return
  const task=start('verifying')
  try{
   check()
   await verifyInWorker(vp,c,task)
   if(!task.active()||c!==candidate||review.step!==lastStage(c))return
   check()
   const pin=c.spec.estate?.generator??c.spec.parameterPack
   if(pin){
    if(await invoke('verifyGenerator',pin)!==true)throw Error('小区生成器未通过复核，请重新试算')
    if(!task.active()||c!==candidate||review.step!==lastStage(c))return
    check()
   }
   publish(districtProject(project,c),c.items[0]?.id??c.spec.landscape!.targetId,c.items.length?itemsBounds(c.items):c.spec.area)
   close()
   toast(c.landscape?'已更新绿化方案，按 Ctrl+Z 可撤销。':c.street?'已更新街道绿化与人行道，按 Ctrl+Z 可撤销。':(c.spec.revisit?'已复核更新 ':'已加入 ')+c.items.length+' 个对象，按 Ctrl+Z 可整片撤销。')
  }catch(e){
   if(task.active()){if(local)mode(false);invalidate();fail(e)}
  }finally{task.release()}
 }
 function release(){
  if(live())return
  job?.abort();assistant.clear();map.dispose()
  modal.removeEventListener('close',release)
 }
 network.onclick=()=>{
  if(job||waiting||initial)return
  try{
   check()
   const {area,spacing,styles,connections,seed,maxSlope,noBuild,keepIds}=form.read([])
   if(connections.length<2)throw Error('自动路网至少需要两个外部接点')
   const style=styles?.road
   const grades={L2:{style},L3:{style},L4:{style,spacing},L5:{style},L7:{style}}
   showNetwork(vp,area,center,current,publish,{limits:{noBuild,keepIds},auto:{
    connections:connections.map(({x,y,z})=>({x,y,z})),grades,seed,maxSlope:1/maxSlope,keepWater:true,targets:[]}})
   release()
  }catch(e){fail(e)}
 }
 modal.addEventListener('close',release)
 mode(false)
 if(provided&&initial){write(provided);assistant.external(initial.summary)}
 if(carryPrompt)$('planPrompt').focus()
}
