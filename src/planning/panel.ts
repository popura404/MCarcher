import {$,escapeHtml as esc,errorText} from '../api'
import type {Bounds,Point,Project} from '../model'
import {itemsBounds} from '../assembly'
import {previewProposal} from '../proposal-preview'
import {btn,close,dialog,icon,modal,toast} from '../ui'
import {districtSpec} from '../urban/spec'
import {districtProject} from '../urban/stage'
import type {DistrictCandidate,DistrictRevision,DistrictSpec} from '../urban/types'
import type {Viewport} from '../viewport'
import {assistantFields,planningAssistant,type PlanningAssistant} from './assistant'
import {planChoices} from './choices'
import {planInWorker,replanInWorker,verifyInWorker} from './client'
import type {Stage} from './diagram'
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
   ${assistantFields()}
   <div id="planFull">${planFields(area,choices.fields)}</div>
   <div id="planRevision" hidden>${revisionFields(choices)}</div>
  </div>
  <div id="planReview">
   ${stepControls}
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
 const omitted=new Set<string>()
 const live=()=>host.isConnected&&modal.open
 const check=()=>{
  if(!live()||!current()||project!==vp.project||world!==vp.world||serial!==vp.world?.serial||vp.original)
   throw Error('工程、底图或选区已变化，请关闭窗口后重新规划')
 }
 const origin=()=>candidate?.ready?candidate:previous
 const map=planningMap(host,vp,{
  move:(i,p)=>form.move(i,p),
  block:b=>local?revision.block(b):form.block(b),
  pick:id=>review.pick(id)
 })
 const network=$<HTMLButtonElement>('planNetwork')
 network.hidden=!!initial
 const form=planningForm(vp,area,map,invalidate,choices,!!selection||!!provided)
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
 const assistant=planningAssistant(project,{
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
    revision.apply(edit);edited()
   }
   status.textContent='已填入建议，请核对后试算'
  }
 },session,carryPrompt)
 function write(spec:DistrictSpec){
  form.write(spec)
  omitted.clear();spec.excludedLotIds.forEach(id=>omitted.add(id))
  buttons()
 }
 function buttons(){
  adjust.disabled=!origin()
  adjust.title=adjust.disabled?'请先试算出可用的整片方案':'锁定满意区域，只重算指定范围和用途'
  back.hidden=!previous&&!dirty
  back.textContent=dirty?'放弃调整':'恢复上个方案'
  all.hidden=!omitted.size
  all.disabled=!!job||waiting
  all.textContent='恢复全部地块 ('+omitted.size+')'
  run.disabled=!!job||waiting
  network.disabled=!!job||waiting||!!initial
  run.innerHTML=local?icon('RefreshCw')+'局部试算':candidate?icon('RefreshCw')+'重新规划':icon('Route')+'试算街区'
  run.title=waiting?'先核对理解结果，或收起后继续手动规划':local?'只重算调整的范围和用途':'按当前参数重新规划整片街区'
  review.buttons()
 }
 function mode(edit:boolean){
  const c=origin()
  if(edit&&!c)return
  local=edit;dirty=false
  assistant.mode(edit)
  $('planFull').hidden=edit;$('planRevision').hidden=!edit
  whole.classList.toggle('on',!edit);adjust.classList.toggle('on',edit)
  host.dataset.mode=edit?'local':'full'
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
  if(local){
   const source=origin()
   if(source)write(source.spec)
   if(c.ready)revision.init(c,scope)
  }
  review.show(c,step,id)
  report.show(c,previous)
  host.dataset.state=c.ready?'ready':'blocked'
  buttons()
 }
 function restore(){
  const c=dirty?origin():previous
  if(!c)return
  assistant.clear()
  if(c===previous)previous=undefined
  display(c,'buildings')
  if(!local)write(c.spec)
  status.textContent='已恢复方案'
 }
 async function calculate(step:Stage='roads',id=''){
  if(job||waiting)return
  const prior=origin()
  if(!local)invalidate()
  else assistant.clear()
  const task=start('running')
  try{
   check()
   const edit=local&&prior?revision.read([...omitted]):undefined
   const c=edit&&prior?await replanInWorker(vp,prior,edit,task)
    :await planInWorker(vp,form.read([...omitted]),task)
   if(!task.active())return
   check()
   if(local)previous=prior
   display(c,local?'buildings':step,id,edit)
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
 back.onclick=restore
 run.onclick=()=>void calculate()
 all.onclick=()=>{
  if(candidate?.diff&&!local)mode(true)
  omitted.clear();void calculate('lots')
 }
 preview.onclick=()=>{
  if(!candidate||!canAccept())return
  try{
   check()
   const full=review.step==='buildings'
   const items=full?candidate.items:candidate.items.filter(o=>o.kind==='road')
   previewProposal(vp,project,[...project.objects,...items],{district:true,
    site:full?candidate.spec.area:undefined,previous:full&&previous?[...project.objects,...previous.items]:undefined})
  }catch(e){if(local)mode(false);invalidate();fail(e)}
 }
 // Only this displayed candidate may be committed. No operation crosses
 // the boundary while a revision, a model request or the world check runs.
 accept.onclick=async()=>{
  const c=candidate
  if(!c?.ready||review.step!=='buildings'||!canAccept())return
  const task=start('verifying')
  try{
   check()
   await verifyInWorker(vp,c,task)
   if(!task.active()||c!==candidate||review.step!=='buildings')return
   check()
   publish(districtProject(project,c),c.items[0].id,itemsBounds(c.items))
   close()
   toast('已加入 '+c.items.length+' 个对象，按 Ctrl+Z 可整片撤销。')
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
