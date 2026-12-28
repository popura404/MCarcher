import {escapeHtml as esc,$,errorText} from '../api'
import {btn,close,dialog,get,icon,modal,select,toast} from '../ui'
import {bounds,uid,type Bounds,type Point,type Project,type Road} from '../model'
import {itemsBounds} from '../assembly'
import {checkArea} from '../terrain/archive'
import {previewProposal} from '../proposal-preview'
import {networkProject} from '../transport/stage'
import {networkInWorker,inspectInWorker,verifyInWorker} from '../planning/client'
import type {Viewport} from '../viewport'
import {editorState,fromRoad,grades,previewRoads,specFor,xyz,type Initial,type State} from './state'
import {change,operate,place} from './actions'
import {roadMap} from './map'
import {portAt} from '../../engine/graded-geometry.ts'
import {activeRoad,diagram} from './diagram'
import {form} from './form'
import {report} from './report'

type Publish=(project:Project,focus:string,extent:Bounds)=>void
function shell(){
 return '<div id="rnWorkspace"><div id="rnFields"></div><div id="rnViewer">'+
  '<div class="rnTools"><span id="rnFilters"></span><button type="button" id="rnFit" title="适应视图">'+icon('Focus')+'</button></div>'+
  '<div id="rnSheet"><canvas id="rnMap" aria-label="路网地图，可拖动控制点、右键平移和滚轮缩放"></canvas></div>'+
  '<div class="rnTools rnRead"><output id="rnPosition">右键平移 · 滚轮缩放</output><button type="button" id="rnCross" class="on">横断面</button><button type="button" id="rnLong">纵断面</button></div>'+
  '<canvas id="rnSection" aria-label="道路剖面"></canvas><div class="rnTools rnRead"><output id="rnStation"></output>'+
  '<input type="range" id="rnRange" min="0" max="1" step="1" aria-label="沿线里程"></div></div>'+
  '<div id="rnReview"></div><div class="rnActions"><output id="rnStatus" role="status"></output><progress id="rnProgress" hidden></progress>'+
  btn('close','','取消')+'<button type="button" id="rnStop" hidden>停止试算</button>'+
  '<button type="button" id="rnRun" class="primary">'+icon('Route')+'试算路网</button>'+
  '<button type="button" class="bordered" id="viewProposal" disabled>'+icon('Box')+'三维预览</button>'+
  '<button type="button" id="rnApply" disabled>确认路网</button></div></div>'
}
export function showNetwork(vp:Viewport,selection:Bounds|undefined,origin:Point,current:()=>boolean,publish:Publish,initial:Initial={}){
 if(vp.original)throw Error('请返回设计视图再进行路网试算')
 const {project,world}=vp,serial=world?.serial
 const s=editorState(project,selection,origin,initial)
 const title=initial.summary?'多级道路 · '+initial.summary:'多级道路与交通'
 dialog(title,shell())
 const host=$('rnWorkspace'),fields=$('rnFields'),stats=$('rnReview'),status=$('rnStatus')
 const progress=$<HTMLProgressElement>('rnProgress'),stop=$('rnStop'),run=$<HTMLButtonElement>('rnRun')
 const view=$<HTMLButtonElement>('viewProposal'),apply=$<HTMLButtonElement>('rnApply')
 let job:AbortController|undefined,loading:AbortController|undefined
 function live(){return host.isConnected&&modal.open}
 function check(){
  if(!live()||!current()||vp.project!==project||vp.world!==world||vp.world?.serial!==serial||vp.original)
   throw Error('工程、选区或底图已变化，请重新打开路网面板')
 }
 function note(text:string,warn=false){
  status.textContent=status.title=text;status.classList.toggle('warn',warn)
 }
 function fail(e:unknown){
  if(live()&&(!(e instanceof Error)||e.name!=='AbortError'))note(errorText(e),true)
 }
 function buttons(){
  const busy=!!job,ok=!!s.review?.ready
  fields.inert=busy;stop.hidden=progress.hidden=!busy;run.disabled=busy
  run.innerHTML=icon('Route')+(s.mode==='inspect'?'检查路网':'试算路网')
  apply.disabled=view.disabled=busy||!ok
  apply.classList.toggle('primary',ok);run.classList.toggle('primary',!ok)
  host.dataset.state=busy?'working':ok?'ready':s.review?'checked':'draft'
 }
 function invalidate(){
  s.review=undefined;s.highlight=-1
  buttons()
  note(s.tool?'请在地图上点取位置，试算前可继续调整':'试算不会修改工程或存档')
 }
 function section(){
  if(!live())return
  $('rnCross').classList.toggle('on',!s.profile);$('rnLong').classList.toggle('on',s.profile)
  diagram(s,p=>map.locate(p,false))
 }
 function showReport(){
  stats.innerHTML=report(s)
 }
 function render(){
  const expanded=[...fields.querySelectorAll('details[open]')].map(e=>e.id)
  const offset=fields.scrollTop
  fields.innerHTML=form(s)
  for(const id of expanded)if($(id))$<HTMLDetailsElement>(id).open=true
  fields.scrollTop=offset
  showReport()
  const layers=new Set(previewRoads(s).map(r=>r.network?.layer??0))
  if(s.layer!==''&&!layers.has(Number(s.layer)))s.layer=''
  $('rnFilters').innerHTML=select('grade',s.grade,{'':'全部等级',...grades,old:'未分级'})+
   select('layer',s.layer,{'':'全部层级',...Object.fromEntries([...layers].sort((a,b)=>a-b).map(i=>[i,'第 '+i+' 层']))})
  buttons();map.update();section()
 }
 const map=roadMap(s,{
  place(p,i,end){
   try{
    if(job||s.request)return
    place(s,p,i);invalidate()
    if(end)render();else{map.update(true);section()}
   }catch(e){fail(e)}
  },
  select(road){
   if(s.mode==='batch'&&!job){
    if(!s.chosen.delete(road.id))s.chosen.add(road.id)
    invalidate()
   }
   s.tab='roads';render()
   stats.querySelector('button[data-go^="road"].on')?.scrollIntoView({block:'nearest'})
  },
  diagram:section,blocked:()=>!!job
 })
 function choose(r:Road){
  s.focus=r.id;s.station=0;s.highlight=-1
  section();map.update()
 }
 function fit(){
  map.fit()
  if(!project.world&&!project.objects.some(o=>o.kind==='terrain'&&!o.hidden))return
  loading?.abort()
  const ctrl=loading=new AbortController()
  void inspectInWorker(vp,s.area,{kind:'map'},{signal:ctrl.signal}).then(r=>{
   if(live()&&!ctrl.signal.aborted)map.terrain(r.map)
  }).catch(e=>{if(!ctrl.signal.aborted)fail(e)})
 }
 function cancel(){
  job?.abort();job=undefined
  buttons()
 }
 async function task<T>(fn:(opts:{signal:AbortSignal,onProgress:(stage:string,i:number,n:number)=>void})=>Promise<T>){
  check()
  const ctl=job=new AbortController(),signal=ctl.signal
  buttons();progress.value=0
  try{
   const result=await fn({signal,onProgress(stage,i,n){
    if(job!==ctl)return
    note(stage+'　'+i.toLocaleString()+' / '+n.toLocaleString());progress.max=Math.max(1,n);progress.value=i
   }})
   signal.throwIfAborted()
   check()
   return result
  }finally{
   if(ctl===job){job=undefined;buttons()}
  }
 }
 fields.oninput=()=>{if(s.review)invalidate()}
 fields.onchange=e=>{
  const el=e.target as HTMLInputElement,k=el.dataset.field
  if(!k||s.request||job)return
  try{
   change(s,k,el);invalidate()
   if(k.startsWith('area.')){checkArea(s.area);map.terrain();map.fit()}
   if(el.type==='text'||el.type==='number'){showReport();map.update();section()}
   else render()
  }catch(e){fail(e)}
 }
 fields.onclick=e=>{
  if(job||s.request)return
  const cmd=(e.target as HTMLElement).closest<HTMLElement>('button[data-rn]')?.dataset.rn
  if(!cmd)return
  try{
   if(cmd==='fit'){checkArea(s.area);render();fit();return}
   invalidate();operate(s,cmd)
   if(cmd.startsWith('mode:')){
    s.station=0;s.focus=s.mode==='draw'?s.draft.id:''
    fields.scrollTop=0
    stats.scrollTop=0
   }
   if(s.tool)note('请在地图上点取位置')
   render()
  }catch(e){fail(e)}
 }
 stats.onclick=e=>{
  if(job)return
  const action=(e.target as HTMLElement).closest<HTMLElement>('button[data-go]')?.dataset.go
  if(!action)return
  try{
   const [k,key]=action.split(':'),i=Number(key),c=s.review
   if(k==='tab'){s.tab=key;showReport();stats.scrollTop=0;return}
   if(k==='road'||k==='edit'){
    const road=previewRoads(s)[i]
    if(k==='edit'&&!s.request){
     s.draft=fromRoad(road);s.mode='draw';s.node=s.span=0;s.tool='';s.tab='summary'
     invalidate();render();fields.scrollTop=0
    }
    choose(road)
    map.locate(road.points[0],false);showReport();return
   }
   if(!c)return
   if(k==='issue')map.locate(c.issues[i].point)
   if(k==='node'){s.focus=c.graph.nodes[i].roads[0];map.locate(c.graph.nodes[i]);section()}
   if(k==='route'){
    const r=c.routes[i];s.highlight=i;showReport()
    if(r.reachable)map.fit()
    else if(r.issues.length)map.locate(r.issues[0].point)
    map.draw()
   }
   if(k==='option'){
    const choice=c.alternatives[i]
    if(choice.point)map.locate(choice.point)
    else if(!s.request&&choice.feasible&&!choice.chosen){
     s.auto.prefer=choice.strategy;invalidate();render();run.click()
    }
   }
  }catch(e){fail(e)}
 }
 $('rnFilters').onchange=()=>{
  s.grade=get('grade').value;s.layer=get('layer').value
  s.highlight=-1
  if(s.tab!=='nodes')s.tab='roads'
  showReport();map.update();section()
 }
 $('rnRange').oninput=e=>{s.station=(e.target as HTMLInputElement).valueAsNumber;section()
  const road=activeRoad(s)
  if(road){
   const {x,y,z}=portAt(road,s.station)
   map.locate({x:Math.round(x),y:Math.round(y),z:Math.round(z)},false)
  }
 }
 $('rnCross').onclick=()=>{s.profile=false;section()}
 $('rnLong').onclick=()=>{s.profile=true;section()}
 $('rnFit').onclick=map.fit
 stop.onclick=()=>{cancel();note('已停止计算，工程未更改')}
 run.onclick=async()=>{
  if(job)return
  try{
   invalidate()
   const invalid=fields.querySelector<HTMLInputElement>('input:invalid')
   if(invalid){invalid.closest('details')?.setAttribute('open','');invalid.reportValidity();throw Error('请先修正填写的参数')}
   const spec=specFor(s)
   const result=await task(opts=>networkInWorker(vp,spec,opts))
   const errors=result.issues.filter(i=>i.level==='error')
   s.review=result;s.tab='summary';s.highlight=result.routes.length?0:-1
   s.focus=result.roads[0]?.id??s.focus
   if(result.profile.some(p=>p.kind!=='ground'))s.profile=true
   render()
   stats.scrollTop=0
   note(errors.length?errors[0].message:result.ready?'可预览三维效果，确认后可整体撤销':'路网检查完成，工程未改变',!!errors.length)
  }catch(e){fail(e)}
 }
 view.onclick=()=>{
  try{
   check()
   const c=s.review!
   const next=networkProject(project,c)
   previewProposal(vp,project,next.objects,{network:true,site:s.area})
  }catch(e){fail(e)}
 }
 apply.onclick=async()=>{
  if(job||!s.review?.ready)return
  const c=s.review
  try{
   await task(opts=>verifyInWorker(vp,c,opts))
   if(c!==s.review)return
   const next=networkProject(project,c)
   const ids=c.roads.map(r=>r.id)
   const extent=ids.length?itemsBounds(c.roads):s.area
   publish(next,ids[0]??'',extent)
   close()
   toast('已更新 '+ids.length+' 条道路，移除 '+c.remove.length+' 条 · Ctrl+Z 可整体撤销')
  }catch(e){fail(e)}
 }
 function release(){
  if(live())return
  job?.abort();loading?.abort();map.close()
  modal.removeEventListener('close',release)
 }
 modal.addEventListener('close',release)
 try{
  render()
  checkArea(s.area)
  fit()
  note('试算仅在草稿中进行，不会写入存档')
  if(initial.request||initial.inspect)run.click()
 }catch(e){fail(e)}
}
