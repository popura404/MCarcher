import {auditDistrict,type DistrictReport} from './district-audit'
import {affectedBuildings} from './district-plan'
import {districtCandidate} from './district-candidate'
import type {SamplingContext} from './agent-sample'
import {escapeHtml as esc,errorText} from './api'
import {dialog,modal,icon,fail} from './ui'
import type {Viewport} from './viewport'
import type {Item,Point,Bounds} from './model'

type Query={ids:string[]}|{area:Bounds}
const verdict={pass:'可通行',fail:'受阻',unknown:'待核实',not_applicable:'不适用'}
const where=(q:Point)=>[q.x,q.y,q.z].join(', ')
const sources={flat:'平地',design:'设计',world:'原存档',restored:'施工前原值',unknown:'未知'}

function result(report:DistrictReport,objects:Item[],skipped:number,points:Point[]){
 const {entryOnly,summary:s,stats,buildings}=report
 const names=new Map(objects.filter(o=>!o.hidden).map(o=>[o.id,o.name]))
 const name=(id:string)=>esc(names.get(id)??id)
 const locate=(p:Point|null,label:string)=>p?
  '<button type="button" data-place="'+(points.push(p)-1)+'" title="在地图定位">'+icon('MapPin')+label+' '+where(p)+'</button>':''
 const status=(entryOnly?'入口快检':'街区巡检')+' · '+(s.fail?'受阻 '+s.fail+'　':'')+
  '可通行 '+s.pass+'　待核实 '+s.unknown+'　不适用 '+s.not_applicable
 const notes=[
  entryOnly?'检查门内、门槛和门外落脚点，含已配置的平台和直梯。可继续检查到人行道的通路。':'从门外第一格起算步数。点击坐标查看该高度的方块。',
  skipped?'另有 '+skipped+' 栋超出本次上限，请分区复查。':'',
  report.complete?'':'部分范围未确认。'+(stats.missingChunks?'缺少 '+stats.missingChunks+' 个完整区块。':''),
  report.truncated?'路径或问题列表已截短。':''
 ].filter(Boolean).join(' ')
 const rows=buildings.map(b=>{
  const issues=report.issues.filter(i=>i.buildingId===b.id).map(i=>{
   const origin=[i.entryKey?esc(i.entryKey):'',i.blockerId?name(i.blockerId):i.source?sources[i.source]:'',esc(i.state),i.protected?'保护区':'',i.baseUnknown?'底图未知':''].filter(Boolean)
   return '<p class="districtIssue" data-issue="'+i.code+'">'+locate(i.at,'定位')+' '+origin.join(' · ')+'<br>'+esc(i.hint)+'</p>'
  }).join('')
  const rows=b.entries?.map(e=>'<p>'+locate(e.entry,e.key==='main'?'正门':esc(e.key))+(e.required?' · 必达 ':' · 可选 ')+verdict[e.status]+
   ' · 连续净宽 '+e.openWidth+' 格'+(e.distance!==null?' · '+e.distance+' 步':'')+' '+locate(e.target,'人行道')+'</p>').join('')
  return '<div class="districtResult" data-status="'+b.status+'"><b>'+name(b.id)+'</b> · '+verdict[b.status]+
   (rows||((b.distance!==null?' · '+b.distance+' 步':'')+' '+locate(b.entry,'正门')+locate(b.target,'人行道')))+issues+'</div>'
 }).join('')
 return '<strong class="'+(s.fail||s.unknown||skipped?'warn':'')+'">'+status+'</strong><p>'+notes+'</p>'+
  (rows?'<div class="scrollbox">'+rows+'</div>':'<p>选区内没有已知建筑入口。</p>')
}

/** One live request per review. Never retain reports after a checkbox
 * changes, even if a slow chunk read finishes after cancellation. */
export function districtPanel(vp:Viewport,host:HTMLElement,locate:(p:Point)=>void,selection?:Query){
 const base=vp.project,world=vp.world
 host.innerHTML='<div class="row"><b>街区通行</b><select aria-label="巡检半径">'+
  [4,8,16,32,64].map(n=>'<option value="'+n+'"'+(n===16?' selected':'')+'>半径 '+n+' 格</option>').join('')+'</select>'+
  '<button type="button" class="bordered" data-district="run">'+icon('Footprints')+'检查到人行道</button>'+
  '<button type="button" data-district="cancel" hidden>取消巡检</button></div><div aria-live="polite" class="districtReport"></div>'
 const radius=host.querySelector('select')!
 const run=host.querySelector<HTMLButtonElement>('[data-district=run]')!
 const cancel=host.querySelector<HTMLButtonElement>('[data-district=cancel]')!
 const out=host.querySelector<HTMLElement>('.districtReport')!
 const current=()=>modal.open&&host.isConnected&&vp.project===base&&vp.world===world&&!vp.original
 let task:AbortController|undefined,candidate:Item[]|undefined,ctx:SamplingContext|undefined
 function stop(){
  if(!task)return
  task.abort();task=undefined
  cancel.hidden=true;run.disabled=false
  out.textContent='巡检已取消'
 }
 modal.addEventListener('close',stop,{once:true})
 async function inspect(quick=false){
  stop()
  const active=task=new AbortController()
  cancel.hidden=false;run.disabled=true
  out.onclick=null
  out.textContent=quick?'正在检查受影响的入口…':'正在检查到人行道的通路…'
  try{
   if(!current()){out.textContent='请切回当前工程设计视图后重新巡检';return}
   ctx??=candidate?districtCandidate(vp,candidate):vp
   const r=Number(radius.value)
   const ids=candidate?affectedBuildings(base.objects,candidate,r,ctx.index):[]
   if(candidate&&!ids.length){
    out.textContent='在当前半径内，所选改动未涉及已知建筑入口。'
    return
   }
   const report=await auditDistrict(ctx,{...(selection??{ids:ids.slice(0,32)}),radius:r},active.signal,quick)
   if(task!==active||!current())return
   const points:Point[]=[]
   out.innerHTML=result(report,candidate??base.objects,Math.max(0,ids.length-32),points)
   out.onclick=e=>{
    const button=(e.target as Element).closest<HTMLButtonElement>('[data-place]')
    if(!button||!current())return
    try{locate(points[Number(button.dataset.place)])}catch(err){fail(err)}
   }
  }catch(e){
   if(task===active&&current())out.textContent=errorText(e)
  }finally{
   if(task===active){task=undefined;cancel.hidden=true;run.disabled=false}
  }
 }
 cancel.onclick=stop
 run.onclick=radius.onchange=()=>void inspect()
 if(selection)void inspect()
 return {
  stop,
  preview(objects?:Item[]){
   stop()
   candidate=objects
   ctx=undefined
   host.hidden=!objects
   if(objects)void inspect(true)
  }
 }
}

export function showDistrict(vp:Viewport,selection:Query,locate:(p:Point)=>void){
 if(vp.original)throw Error('请先切回设计视图')
 if(vp.project.world&&!vp.world)throw Error('请重新关联原存档后再巡检')
 dialog('街区巡检 · 当前草稿','<section id="districtPanel"></section>','完成')
 districtPanel(vp,modal.querySelector<HTMLElement>('#districtPanel')!,locate,selection)
}
