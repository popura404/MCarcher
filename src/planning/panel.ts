import {$,escapeHtml as esc,errorText} from '../api'
import type {Bounds,Point,Project} from '../model'
import {itemsBounds} from '../assembly'
import {previewProposal} from '../proposal-preview'
import {btn,close,dialog,icon,modal,toast} from '../ui'
import {districtProject} from '../urban/stage'
import type {DistrictCandidate} from '../urban/types'
import type {Viewport} from '../viewport'
import {planInWorker,verifyInWorker} from './client'
import type {Stage} from './diagram'
import {planFields,planningForm,siteBounds} from './form'
import {mapControls,planningMap} from './map'
import {nextControls,planningReview,reviewDetails,stepControls} from './review'

function shell(area:Bounds){
 return `<div id="planning" data-state="draft">
  <div id="planFields">${planFields(area)}</div>
  <div id="planReview">
   ${stepControls}
   <div class="planDiagram">${mapControls}</div>
   ${reviewDetails}
  </div>
  <div class="planActions">
   <span id="planNote">${icon('ShieldCheck')} 试算不会更改工程</span>
   <button type="button" id="planIncludeAll" hidden></button>
   ${btn('close','','取消')}
   <button type="button" id="planRun" class="primary">${icon('Route')}试算街区</button>
   <button type="button" class="bordered" id="viewProposal" disabled>${icon('Eye')}在地图预览</button>
   ${nextControls}
  </div>
 </div>`
}
type Publish=(project:Project,firstId:string,extent:Bounds)=>void

export function showPlanning(vp:Viewport,selection:Bounds|undefined,center:Point,current:()=>boolean,publish:Publish){
 if(vp.original)throw Error('请先返回设计，再规划街区')
 const {project,world}=vp,area=siteBounds(vp,selection,center),serial=world?.serial
 dialog('规划街区',shell(area))
 const host=$('planning'),issues=$('planIssues'),status=$('planningStatus'),counts=$('planCounts')
 const run=$<HTMLButtonElement>('planRun'),preview=$<HTMLButtonElement>('viewProposal')
 const accept=$<HTMLButtonElement>('confirmPlan'),all=$<HTMLButtonElement>('planIncludeAll')
 const progress=$<HTMLProgressElement>('planProgress')
 let job:AbortController|undefined,candidate:DistrictCandidate|undefined
 const omitted=new Set<string>()
 const map=planningMap(host,vp,{
  move:(i,p)=>form.move(i,p),
  block:b=>form.block(b),
  pick:id=>review.pick(id)
 })
 const form=planningForm(vp,area,map,invalidate)
 const review=planningReview(map,id=>{
  if(omitted.has(id))omitted.delete(id)
  else omitted.add(id)
  void calculate(review.step,id)
 })
 const live=()=>host.isConnected&&modal.open
 const check=()=>{
  if(!live()||!current()||project!==vp.project||world!==vp.world||serial!==vp.world?.serial||vp.original)
   throw Error('工程、底图或选区已变化，请关闭窗口后重新规划')
 }
 function report(e:unknown){
  host.dataset.state='error'
  status.textContent='请检查规划条件'
  issues.innerHTML='<div class="warn" role="alert">'+esc(errorText(e))+'</div>'
 }
 function verifying(v:boolean){
  // Prevent edits between the explicit click and the revision check. The
  // close and cancel buttons remain live, even during a lengthy re-read.
  for(const item of host.querySelectorAll<HTMLElement>('#planFields,#planReview,.planActions>button:not([data-do=close])'))item.inert=v
 }
 function invalidate(){
  job?.abort();job=undefined;candidate=undefined
  verifying(false);host.dataset.state='draft'
  progress.hidden=true;run.disabled=false
  all.hidden=!omitted.size
  all.textContent='恢复全部地块 ('+omitted.size+')'
  review.clear()
  status.textContent='参数已更新，请重新试算'
 }
 function start(state:'running'|'verifying'){
  const controller=job=new AbortController()
  if(state==='verifying')verifying(true)
  run.disabled=true;progress.hidden=false;progress.removeAttribute('value')
  host.dataset.state=state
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
   release(){
    if(job===controller){job=undefined;run.disabled=false;progress.hidden=true;verifying(false)}
   }
  }
 }
 async function calculate(step:Stage='roads',id=''){
  invalidate()
  const task=start('running')
  try{
   check()
   const spec=form.read([...omitted])
   const c=await planInWorker(vp,spec,task)
   if(!task.active())return
   check()
   review.show(c,step,id)
   host.dataset.state=c.ready?'ready':'blocked'
   candidate=c
  }catch(e){
   if(task.active())report(e)
  }finally{task.release()}
 }
 run.onclick=()=>void calculate()
 all.onclick=()=>{omitted.clear();void calculate('lots')}
 preview.onclick=()=>{
  if(!candidate||job)return
  try{
   check()
   const items=review.step==='buildings'?candidate.items:candidate.items.filter(o=>o.kind==='road')
   previewProposal(vp,project,[...project.objects,...items],{district:true})
  }catch(e){invalidate();report(e)}
 }
 // A candidate is never regenerated here. Only the current, displayed
 // snapshot can cross this boundary, after a fresh read of the source world.
 accept.onclick=async()=>{
  const c=candidate
  if(!c?.ready||review.step!=='buildings'||job)return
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
   if(task.active()){invalidate();report(e)}
  }finally{task.release()}
 }
 function release(){
  if(live())return
  job?.abort();map.dispose()
  modal.removeEventListener('close',release)
 }
 modal.addEventListener('close',release)
}
