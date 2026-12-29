import {escapeHtml as esc,errorText,invoke,$} from '../api'
import {bounds,limit,type Project,type Point,type Bounds,type Terrain} from '../model'
import {modal,dialog,close,icon,btn,input,select,get,val,num,badge,field,toast} from '../ui'
import {natureInWorker,inspectInWorker,verifyInWorker} from '../planning/client'
import {previewProposal} from '../proposal-preview'
import {districtCandidate} from '../district-candidate'
import {needsDraftReview,reviewDraft,reviewedDraft} from '../estate/draft'
import {encodeFile} from '../files'
import {toolForm,actions} from './tools'
import {riverForm} from './river'
import {natureProject,natureRequest,isTerrainSource,toolNames,type NatureRequest,type NaturePreview} from '../terrain/plan'
import type {TerrainRaster,Inspection} from '../terrain/inspect'
import type {ExtractOptions} from '../terrain/recipe-types'
import {checkArea} from '../terrain/archive'
import type {Viewport} from '../viewport'
import {mapMarkup,terrainMap,type Column,type Pair} from './map'
import {extent,f,region,row,sourceForm,sources,button} from './form'

type Publish=(project:Project,item:Terrain)=>void
type Initial={request:NatureRequest,summary?:string,reviewOnly?:boolean}
const count=(n:number)=>n.toLocaleString('zh-CN')
const info=(label:string,value:string|number)=>'<div class="ntLine"><span>'+esc(label)+'</span><b>'+esc(typeof value==='number'?count(value):value)+'</b></div>'
function stats(c:NaturePreview){
 const s=c.stats,r=c.report,d=c.replacement
 const lines=(entries:Record<string,number>)=>Object.entries(entries).sort((a,b)=>b[1]-a[1]).slice(0,48).map(([name,n])=>info(name,n)).join('')
 const issues=s.problems.map(({reason,count,point:p,fatal},i)=>
  '<button data-issue="'+i+'" type="button" class="'+(fatal?'warn':'')+'">'+icon('MapPin')+' '+esc(reason)+' × '+count+'<small>'+[p.x,p.y,p.z].join(' / ')+'</small></button>').join('')
 return row(c.ready?'试算结果':'暂时无法确认',
  (d?info('图层修订',d.before+' → '+d.after)+
   (d.recipeBefore||d.recipeAfter?info('配方修订',(d.recipeBefore??'默认')+' → '+(d.recipeAfter??'默认')):'')+
   info('与上版不同的方块',d.changedBlocks)+info('变化列 / 含邻域',count(d.changedColumns)+' / '+count(d.neighbourhood))+
   info('地表高程变化列',d.surfaceColumns)+info('复查地基 / 入口 / 水系',d.foundations+' / '+d.entrances+' / '+d.waterways):'')+
  info(d?'相对原地层写入':'改动方块',s.changed)+info('群系单元',s.biomes)+info('覆盖列',s.columns)+
  info('填方 / 挖方',count(s.filled)+' / '+count(s.cut))+info('替换 / 跳过',count(s.replaced)+' / '+count(s.skipped))+
  info('区块 / 分批',s.chunks+' / '+s.batches.length)+
  ('unmatched' in r?info('未匹配 / 未知',r.unmatched+' / '+r.unknown)+lines(r.losses):
   (r.quartBounds?info('群系越界 / 保护',r.quartSkipped??0)+'<p>吸附范围　'+
    [r.quartBounds.minX,r.quartBounds.minY,r.quartBounds.minZ].join(' / ')+' 至 '+
    [r.quartBounds.maxX,r.quartBounds.maxY,r.quartBounds.maxZ].join(' / ')+'</p>':'')+
   (r.planted!==undefined?info('栽种 / 擦除',r.planted+' / '+r.erased):'')+
   (r.wetColumns!==undefined?info('水面列 / 最深',r.wetColumns+' / '+r.maxDepth):'')+
   (r.shoreline!==undefined?info('岸带列数',r.shoreline):'')+
   (r.samples?.length?'<details><summary>高程改动 · 前 '+r.samples.length+' 列</summary>'+
    r.samples.map(p=>info('X '+p.x+'　Z '+p.z,p.before+' → '+p.after)).join('')+'</details>':''))+
  (c.retained.length?'<p>保留 '+c.retained.length+' 个上层对象，包括手工修改。</p>':'')+
  (c.independent?'<p>另存独立工程，不改变当前草稿。</p>':'')+
  (!s.chunks?'<p>没有可用的新写入。检查范围、原值和保护设置。</p>':'')+issues)+
  (Object.keys(s.rules).length?row('命中规则 · 格数',lines(s.rules)):'')+
  (Object.keys(s.materials).length?row('材料用量 · 格数',lines(s.materials)):'')
}
function columnContent(c:Column){
 return row('地层 · X '+c.x+'  Z '+c.z,info('裸地 / 最高', (c.ground??'无')+' / '+(c.top??'无'))+
  info('水面 / 水深',(c.water??'无')+' / '+c.depth)+
  (c.unknown?'<p class="warn">'+esc(c.unknown)+'</p>':'')+
  (c.vegetation||c.artificial?'<p>'+(c.vegetation?'含植被　':'')+(c.artificial?'含人工结构':'')+'</p>':'')+
  c.runs.map((r,i)=>'<button type="button" data-run="'+i+'" data-biome="'+esc(r.biome??'')+'">'+(r.state?badge(r.state):'')+
   'Y '+r.hi+(r.hi===r.lo?'':' – '+r.lo)+' '+esc(r.state??'未知')+
   '<small>'+esc(r.biome??'群系未知')+' · '+esc(r.rule??'底图')+
   (r.entity?' · 已保护 '+esc(r.entity):'')+'</small></button>').join(''))
}
function initialArea(vp:Viewport,selection:Bounds|undefined,center:Point,river=false){
 const y=vp.world?center.y:vp.project.ground
 const minY=Math.max(vp.world?.minY??-63,y-16),maxY=Math.min(vp.world?.maxY??319,y+24)
 const w=river?80:32,d=river?56:24
 const a=selection??{minX:center.x-w,maxX:center.x+w-1,minZ:center.z-d,maxZ:center.z+d-1,minY,maxY}
 const fields={minX:a.minX,maxX:a.maxX,minY:a.minY,maxY:a.maxY,minZ:a.minZ,maxZ:a.maxZ}
 checkArea(fields)
 return fields
}

function shell(a:Bounds,kind:string,river:boolean,initial?:Initial){
 const lock=!!initial?.request.replaceId
 const options={...sources,...actions,...(kind==='extension'?{extension:'已注册扩展'}:{})}
 const name=field(river?'河道名':'图层名',input('ntName',initial?.request.name??toolNames[kind],'text','maxlength="128"'))+
  (initial?.summary?'<p>'+esc(initial.summary)+'</p>':'')
 const extentFields=region(a)+'<div class="ntScale">'+button('Reload','重新取样','RefreshCw')+
   field('剖切 Y',input('ntSlice','','number','step="1" placeholder="地表"'))+'</div>'
 const editor='<div id="ntToolForm"></div>'
 const form=river?'<section class="ntFields">'+name+'</section>'+editor+
  '<details class="ntFields" id="rvExtent"><summary>选区与剖切</summary>'+extentFields+'</details>':
  row(lock?'重算当前图层':'地形来源与工具',select('ntKind',kind,options)+name)+
  row('选区 · 包含两端',extentFields)+editor+'<div id="ntSourceForm"></div>'
 const foot='<span id="ntNote" role="status"></span><progress id="ntProgress" hidden></progress>'+btn('close','','取消')+
  '<button type="button" id="ntStop" hidden>停止计算</button>'+
  '<button type="button" id="ntRun" class="primary">'+icon('Mountain')+'试算</button>'+
  '<button type="button" id="viewProposal" class="bordered" disabled>'+icon('Box')+'三维预览</button>'+
  '<button type="button" id="ntApply" disabled>确认图层</button>'
 const review=river?'<div id="ntStats"></div><div id="rvInspector"></div><div id="ntProbe"></div>':
  '<div id="ntProbe"></div><div id="ntStats"></div>'
 return '<div id="ntWorkspace"'+(river?' class="rvWorkspace"':'')+'><div id="ntForm">'+form+'</div><div id="ntViewer">'+mapMarkup+
  '</div><div id="ntReview">'+review+'</div><div class="nt-actions">'+foot+'</div></div>'
}
export function showNature(vp:Viewport,selection:Bounds|undefined,center:Point,current:()=>boolean,publish:Publish,initial?:Initial,newRiver=false){
 if(vp.original)throw Error('请按 Q 返回设计再编辑自然环境')
 const {project,world}=vp,serial=world?.serial
 const request=initial&&natureRequest(project,initial.request)
 const start=request?.spec
 const river=newRiver||!!(start?.kind==='river'&&start.segments)
 const a=start&&(start.kind==='snapshot'||start.kind==='surface')?start.bounds:request?.area??initialArea(vp,selection,center,river)
 const first=start?.kind??(world?'snapshot':'heightmap')
 dialog(river?'河流与水系':'自然环境',shell(a,river?'river':first,river,initial))
 const host=$('ntWorkspace'),fields=$('ntForm'),note=$('ntNote'),progress=$<HTMLProgressElement>('ntProgress')
 const accept=$<HTMLButtonElement>('ntApply'),run=$<HTMLButtonElement>('ntRun'),stop=$('ntStop'),view=$<HTMLButtonElement>('viewProposal')
 const report=$('ntStats'),probe=$('ntProbe'),review=$('ntReview')
 const live=()=>modal.open&&host.isConnected
 let candidate:NaturePreview|undefined,original:TerrainRaster|undefined,design:TerrainRaster|undefined
 let worker:AbortController|undefined,query:AbortController|undefined,timer=0,sample:string|undefined,pinned=false
 function check(){
  if(!live()||!current()||project!==vp.project||world!==vp.world||serial!==vp.world?.serial||vp.original)
   throw Error('工程或底图已变化，请重新进入自然环境')
 }
 function notice(s:string,style=''){
  note.textContent=s;note.className=style
 }
 function enable(){
  progress.hidden=stop.hidden=!worker;run.disabled=!!worker
  view.disabled=accept.disabled=!!worker||!candidate?.ready
  accept.textContent=candidate?.independent?'另存独立工程':request?.replaceId?'确认重算':river?'确认河道':'确认图层'
  accept.classList.toggle('primary',!accept.disabled)
  run.classList.toggle('primary',accept.disabled)
 }
 function cancel(){
  clearTimeout(timer);query?.abort();query=undefined;worker?.abort();worker=undefined;enable()
 }
 function invalidate(){
  cancel();candidate=design=undefined
  report.innerHTML='';enable()
  $('ntTransect').hidden=true
  map.show(original)
  notice('参数有变化，请重新试算')
 }
 function safe(work:()=>Promise<unknown>){
  void work().catch(e=>{if(live()&&e?.name!=='AbortError')notice(errorText(e),'warn')})
 }
 async function task<T>(fn:(options:{signal:AbortSignal,onProgress:(stage:string,done:number,total:number)=>void})=>Promise<T>){
  cancel();check()
  const job=worker=new AbortController(),signal=job.signal
  enable()
  function onProgress(stage:string,done:number,total:number){
   if(signal.aborted||!live())return
   notice(stage+'   '+count(done)+' / '+count(total));progress.max=Math.max(1,total);progress.value=done
  }
  try{
   const result=await fn({signal,onProgress})
   signal.throwIfAborted()
   check()
   return result
  }finally{
   if(worker===job){worker=undefined;enable()}
  }
 }
 const slice=()=>({kind:'map' as const,y:val('ntSlice')?num('ntSlice'):undefined})
 let originalY:number|undefined
 async function load(){
  invalidate()
  const a=extent()
  const op=slice()
  const loading=river&&!original?[$('rvInspector'),fields]:[]
  for(const el of loading)el.inert=true
  let r
  try{r=await task(o=>inspectInWorker(vp,a,op,o))}
  finally{for(const el of loading)el.inert=false}
  if(!candidate)probe.innerHTML=''
  original=r.map;originalY=op.y;map.show(original)
  notice(river?'沿水流方向点选河道，拖动节点改线。左岸和右岸以面向下游为准。':'原图已载入。点击取样，右键平移，滚轮缩放。')
 }
 async function extract(options:ExtractOptions){
  const a=extent()
  return (await task(o=>inspectInWorker(vp,a,{kind:'extract',options},o))).recipe
 }
 async function inspect(op:Inspection,before:boolean,hover=false){
  if(worker)return
  check()
  query?.abort()
  const job=query=new AbortController()
  const current=before?undefined:candidate
  const a=current?.item?.nature?.area??original?.area??extent()
  const data=await inspectInWorker(vp,a,op,{signal:job.signal},current)
  job.signal.throwIfAborted();check()
  if(data.section){
   map.transect(data.section,a)
   notice('移至剖面查看任意高度的状态和命中规则')
  }
  if(data.column){
   const c=data.column
   probe.innerHTML=columnContent(c)
   const runs=probe.querySelectorAll<HTMLButtonElement>('[data-run]')
   const select=(i:number)=>{
    const r=c.runs[i]
    sample=r.state
    runs.forEach((el,j)=>el.classList.toggle('on',j===i))
    notice('取样 '+(sample??'未知')+' · '+(r.biome??'群系未知'))
   }
   runs.forEach((b,i)=>b.onclick=()=>select(i))
   if(!hover){
    const target=c.ground??c.top??a.maxY
    select(Math.max(0,c.runs.findIndex(r=>r.lo<=target&&r.hi>=target)))
    if(river)probe.scrollIntoView({block:'nearest'})
    else review.scrollTop=0
   }
  }
 }
 let tools:ReturnType<typeof toolForm>|ReturnType<typeof riverForm>|undefined
 const map=terrainMap({
  paint:(p,phase,e)=>tools?.paint(p,phase,e)??false,
  overlay:(g,m)=>tools?.overlay(g,m),
  pick(p,before){pinned=true;clearTimeout(timer);safe(()=>inspect({kind:'column',at:p},before))},
  hover(p,before){
   if(worker||pinned)return
   clearTimeout(timer)
   timer=window.setTimeout(()=>safe(()=>inspect({kind:'column',at:p},before,true)),350)
  },
  section(start,end,before){clearTimeout(timer);safe(()=>inspect({kind:'section',start,end},before))}
 })
 const hooks={change:invalidate,draw:map.draw,notice,sample:()=>sample,reviewOnly:!!initial?.reviewOnly}
 const form=river?undefined:sourceForm(project,request,{change:invalidate,notice,run:safe,extract,sample:hooks.sample})
 function read(){
  if(request&&initial?.reviewOnly)return request
  const kind=river?'river':val('ntKind')
  const params=Object.hasOwn(actions,kind)?tools!.read():form!.read(kind)
  return natureRequest(project,{...params,name:val('ntName'),replaceId:request?.replaceId})
 }
 async function preview(){
  invalidate()
  pinned=false;probe.innerHTML=''
  const input=read()
  const src=input.spec,{y}=slice()
  const area=src.kind==='surface'||src.kind==='snapshot'?src.bounds:input.area
  const cached=!world&&original&&originalY===y&&Object.entries(area).every(([k,v])=>original!.area[k as keyof Bounds]===v)
  const {preview:c,before,after}=await task(o=>natureInWorker(vp,input,o,y,cached?undefined:area))
  original=before??original;originalY=y;design=after;candidate=c
  const details=stats(c)
  report.innerHTML=river&&c.ready?
   '<details class="rvResult"><summary>试算通过 · '+count(c.stats.changed)+' 格改动</summary>'+details+'</details>':details
  map.show(original,design)
  report.querySelectorAll<HTMLButtonElement>('[data-issue]').forEach((b,i)=>b.onclick=()=>{
   const q=c.stats.problems[i].point;map.locate(q)
   notice('定位 '+[q.x,q.y,q.z].join(' / ')+' · '+c.stats.problems[i].reason)
  })
  review.scrollTop=0;enable()
  notice(c.ready?'已复核 '+count(c.stats.chunks)+' 个区块。确认前可切换原图、对照与剖面。':'试算未通过，请检查右侧冲突和坐标。',c.ready?'good':'warn')
 }
 async function apply(){
  check()
  const c=candidate
  if(!c?.ready||!c.item)throw Error('请重新试算')
  const next=await task(async o=>{
   await verifyInWorker(vp,c,o)
   const draft=natureProject(project,c)
   if(c.independent||!needsDraftReview(project,draft))return draft
   const audit=await reviewDraft(project,draft,()=>districtCandidate(vp,draft.objects),o.signal)
   return reviewedDraft(draft,audit)
  })
  check()
  if(c.independent){
   const b=c.item.nature!.area
   const bytes=await encodeFile(next,{...vp.view,x:(b.minX+b.maxX+1)/2,z:(b.minZ+b.maxZ+1)/2,y:(b.maxY+b.minY)/2,selected:c.item.id})
   check()
   const dst=await invoke<string|null>('project',{bytes,name:'独立地形',as:true,copy:true})
   if(!dst)return
   toast('已另存独立工程 · '+dst,false,6500)
  }else publish(next,c.item)
  close()
 }
 function view3d(){
  const c=candidate
  if(!c?.ready||!c.item)return
  check()
  const next=natureProject(project,c),a=bounds(c.item)
  let low=Infinity,high=-Infinity
  if(design)for(const v of design.tops)if(v>=a.minY&&v<=a.maxY){low=Math.min(low,v);high=Math.max(high,v)}
  const frame=low<=high?{...a,minY:Math.max(a.minY,low-5),maxY:Math.min(a.maxY,high+2)}:a
  previewProposal(vp,project,next.objects,{nature:river?'river':true,site:a,frame,independent:c.independent?next:undefined})
 }

 if(form){
  const regular=toolForm(project,start&&!isTerrainSource(start)?start:undefined,{
   ...hooks,run:safe,recipe:()=>form.recipe,preview
  })
  tools=regular
  form.showSource(first);regular.start(first)
  if(first==='biome')map.layer('biome')
  if(first==='surface'&&!request)get('ntLossless').checked=false
  get('ntKind').disabled=!!request?.replaceId
  get('ntKind').onchange=()=>{
   const kind=val('ntKind')
   form.showSource(kind);regular.start(kind)
   map.layer(kind==='biome'?'biome':'relief')
   if(!request?.replaceId)get('ntName').value=toolNames[kind]
   if(kind==='surface')get('ntLossless').checked=false
   else if(kind==='snapshot')get('ntLossless').checked=true
   fields.scrollTo({top:0})
  }
 }else{
  tools=riverForm(project,start?.kind==='river'?start:undefined,hooks)
  const inspector=$('rvInspector')
  inspector.oninput=()=>{pinned=false;invalidate()}
  if(initial?.reviewOnly){get('ntName').disabled=true;$('rvExtent').inert=true}
 }
 fields.oninput=e=>{
  pinned=false
  if((e.target as HTMLInputElement).dataset.field==='ntSlice')return
  invalidate()
 }
 get('ntSlice').onchange=()=>safe(async()=>{
  if(!candidate?.ready)return load()
  const c=candidate
  await task(async o=>{
   const op=slice()
   const before=await inspectInWorker(vp,original!.area,op,o)
   const after=await inspectInWorker(vp,c.item!.nature!.area,op,o,c)
   o.signal.throwIfAborted()
   if(after.map)after.map.comparison=design?.comparison
   original=before.map;originalY=op.y;design=after.map;map.show(original,design)
   notice('已按指定高度重新取样')
  })
 })
 if(initial?.reviewOnly&&!river)fields.inert=true
 run.onclick=()=>safe(preview)
 $('ntReload').onclick=()=>safe(load)
 stop.onclick=()=>{cancel();notice('已停止计算，工程保持不变')}
 view.onclick=()=>safe(async()=>view3d())
 accept.onclick=()=>safe(async()=>{
  accept.disabled=true
  try{await apply()}finally{if(live())enable()}
 })
 modal.addEventListener('close',()=>{cancel();map.close()},{once:true})
 safe(initial?.reviewOnly?preview:load)
}
